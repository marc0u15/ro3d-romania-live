"""
RO3D // România Live — Milestone 1 Blender 3D Topographic Relief Builder
Builds a museum-grade 3D topographic relief maquette of Romania from real
public-domain geographic data (geoBoundaries ROU ADM0 + NASA SRTM / Mapzen Terrarium DEM).

Outputs:
  - blender/RomaniaRelief.blend
  - public/models/romania_relief.glb (< 45,000 tris, < 1.5 MB)

Named clean sub-meshes:
  1. Romania_Terrain       (sculpted Carpathians, Transylvania, plains, carved Danube, clean UVs & smooth normals)
  2. Romania_Plinth        (beveled obsidian architectural plinth Z=0..-0.45 with closed base)
  3. Romania_BorderRim     (thin crisp glowing perimeter outline)
  4. Romania_Danube        (sleek extruded river ribbon along Danube + 3 Delta arms)
  5. Romania_BlackSeaShelf (recessed coastal water shelf along SE Dobrogea & Delta shoreline)
"""

import json
import math
import os
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

# ==============================================================================
# 1. CANONICAL PROJECTION CONSTANTS (MUST MATCH src/data/projection.ts EXACTLY)
# ==============================================================================
LAT_MIN = 43.62
LAT_MAX = 48.27
LON_MIN = 20.26
LON_MAX = 29.72

HALF_W = 6.0   # X in [-6.0, +6.0]
HALF_H = 4.2   # Y in [-4.2, +4.2]

BASE_ELEV_Z = 0.035
RELIEF_AMP_Z = 1.115
MAX_ELEV_M = 2544.0  # Vârful Moldoveanu
PLINTH_BOTTOM_Z = -0.45

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) if "__file__" in globals() else os.getcwd()
GEOJSON_PATH = os.path.join(PROJECT_ROOT, "blender", "data", "romania_adm0.geojson")
DEM_DIR = os.path.join(PROJECT_ROOT, "blender", "data", "dem_z7")
BLEND_OUT = os.path.join(PROJECT_ROOT, "blender", "RomaniaRelief.blend")
GLB_OUT = os.path.join(PROJECT_ROOT, "public", "models", "romania_relief.glb")

TILE_Z = 7
TILE_X_MIN, TILE_X_MAX = 71, 74
TILE_Y_MIN, TILE_Y_MAX = 44, 47


def lat_lon_to_xy(lat: float, lon: float) -> tuple[float, float]:
    u = (lon - LON_MIN) / (LON_MAX - LON_MIN)
    v = (lat - LAT_MIN) / (LAT_MAX - LAT_MIN)
    return ((u - 0.5) * (HALF_W * 2.0), (v - 0.5) * (HALF_H * 2.0))


def xy_to_lat_lon(x: float, y: float) -> tuple[float, float]:
    u = x / (HALF_W * 2.0) + 0.5
    v = y / (HALF_H * 2.0) + 0.5
    return (LAT_MIN + v * (LAT_MAX - LAT_MIN), LON_MIN + u * (LON_MAX - LON_MIN))


def elevation_m_to_blender_z(elev_m: float) -> float:
    h = max(0.0, min(elev_m / MAX_ELEV_M, 1.0))
    sculpted = 0.45 * (h ** 0.78) + 0.55 * (h ** 1.25)
    return BASE_ELEV_Z + RELIEF_AMP_Z * sculpted


# ==============================================================================
# 2. REAL SRTM / TERRARIUM DEM LOADER
# ==============================================================================
class TerrariumDEM:
    def __init__(self, dem_dir: str):
        nx = TILE_X_MAX - TILE_X_MIN + 1
        ny = TILE_Y_MAX - TILE_Y_MIN + 1
        self.width = nx * 256
        self.height = ny * 256
        self.grid = np.zeros((self.height, self.width), dtype=np.float32)

        for tx in range(TILE_X_MIN, TILE_X_MAX + 1):
            for ty in range(TILE_Y_MIN, TILE_Y_MAX + 1):
                path = os.path.join(dem_dir, f"{TILE_Z}_{tx}_{ty}.png")
                img = bpy.data.images.load(path, check_existing=False)
                img.colorspace_settings.name = "Non-Color"
                w, h = img.size[0], img.size[1]
                arr = np.empty(w * h * 4, dtype=np.float32)
                img.pixels.foreach_get(arr)
                bpy.data.images.remove(img)

                rgba = arr.reshape((h, w, 4))
                # Blender pixel row 0 is south (bottom), flip vertically so row 0 is north (top)
                rgba = rgba[::-1, :, :]
                r = np.round(rgba[:, :, 0] * 255.0)
                g = np.round(rgba[:, :, 1] * 255.0)
                b = np.round(rgba[:, :, 2] * 255.0)
                elev = (r * 256.0 + g + b / 256.0) - 32768.0

                ox = (tx - TILE_X_MIN) * 256
                oy = (ty - TILE_Y_MIN) * 256
                self.grid[oy : oy + 256, ox : ox + 256] = elev

    def sample_m(self, lat: float, lon: float) -> float:
        n = float(1 << TILE_Z)
        lat_rad = math.radians(lat)
        tile_x = (lon + 180.0) / 360.0 * n
        tile_y = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) * 0.5 * n

        px = (tile_x - TILE_X_MIN) * 256.0 - 0.5
        py = (tile_y - TILE_Y_MIN) * 256.0 - 0.5

        px = max(0.0, min(px, self.width - 1.001))
        py = max(0.0, min(py, self.height - 1.001))

        x0 = int(px)
        y0 = int(py)
        fx = px - x0
        fy = py - y0

        e00 = self.grid[y0, x0]
        e10 = self.grid[y0, x0 + 1]
        e01 = self.grid[y0 + 1, x0]
        e11 = self.grid[y0 + 1, x0 + 1]

        e0 = e00 * (1.0 - fx) + e10 * fx
        e1 = e01 * (1.0 - fx) + e11 * fx
        return float(e0 * (1.0 - fy) + e1 * fy)


# ==============================================================================
# 3. GEOMETRY & POLYGON UTILITIES
# ==============================================================================
def polygon_signed_area(pts: list[tuple[float, float]]) -> float:
    area = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        area += x1 * y2 - x2 * y1
    return 0.5 * area


def point_seg_dist_sq(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    dx = bx - ax
    dy = by - ay
    len_sq = dx * dx + dy * dy
    if len_sq < 1e-12:
        return (px - ax) ** 2 + (py - ay) ** 2
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / len_sq))
    cx = ax + t * dx
    cy = ay + t * dy
    return (px - cx) ** 2 + (py - cy) ** 2


def rdp_simplify(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    if len(pts) < 3:
        return pts
    ax, ay = pts[0]
    bx, by = pts[-1]
    max_d2 = -1.0
    idx = 0
    for i in range(1, len(pts) - 1):
        d2 = point_seg_dist_sq(pts[i][0], pts[i][1], ax, ay, bx, by)
        if d2 > max_d2:
            max_d2 = d2
            idx = i
    if max_d2 > eps * eps:
        left = rdp_simplify(pts[: idx + 1], eps)
        right = rdp_simplify(pts[idx:], eps)
        return left[:-1] + right
    return [pts[0], pts[-1]]


def clean_closed_ring(pts: list[tuple[float, float]], eps: float = 0.016, min_edge: float = 0.045, max_edge: float = 0.14) -> list[tuple[float, float]]:
    # Remove duplicate closing vertex
    if math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 1e-6:
        pts = pts[:-1]

    # Ensure CCW winding
    if polygon_signed_area(pts) < 0:
        pts = list(reversed(pts))

    # Split into two halves for closed-loop RDP
    half = len(pts) // 2
    s1 = rdp_simplify(pts[: half + 1], eps)
    s2 = rdp_simplify(pts[half:] + [pts[0]], eps)
    simplified = s1[:-1] + s2[:-1]

    # Collapse overly short segments
    filtered = [simplified[0]]
    for p in simplified[1:]:
        if math.hypot(p[0] - filtered[-1][0], p[1] - filtered[-1][1]) >= min_edge:
            filtered.append(p)
    if len(filtered) > 3 and math.hypot(filtered[0][0] - filtered[-1][0], filtered[0][1] - filtered[-1][1]) < min_edge:
        filtered.pop()

    # Subdivide overly long segments for smooth border & clean triangulation
    resampled: list[tuple[float, float]] = []
    n = len(filtered)
    for i in range(n):
        p0 = filtered[i]
        p1 = filtered[(i + 1) % n]
        dist = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        steps = max(1, int(math.ceil(dist / max_edge)))
        for s in range(steps):
            t = s / steps
            resampled.append((p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t))

    return resampled


def points_in_polygon_mask(px: np.ndarray, py: np.ndarray, poly: list[tuple[float, float]]) -> np.ndarray:
    n = len(poly)
    inside = np.zeros(len(px), dtype=bool)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        cond = ((yi > py) != (yj > py)) & (px < (xj - xi) * (py - yi) / ((yj - yi) + 1e-12) + xi)
        inside ^= cond
        j = i
    return inside


def min_dist_to_polyline(px: float, py: float, poly: list[tuple[float, float]], closed: bool = True) -> float:
    n = len(poly)
    end = n if closed else n - 1
    best = 1e18
    for i in range(end):
        ax, ay = poly[i]
        bx, by = poly[(i + 1) % n]
        d2 = point_seg_dist_sq(px, py, ax, ay, bx, by)
        if d2 < best:
            best = d2
    return math.sqrt(best)


def catmull_rom_spline(pts: list[tuple[float, float]], samples_per_seg: int = 8) -> list[tuple[float, float]]:
    if len(pts) < 2:
        return pts
    ext = [pts[0]] + pts + [pts[-1]]
    out: list[tuple[float, float]] = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for s in range(samples_per_seg):
            t = s / samples_per_seg
            t2 = t * t
            t3 = t2 * t
            x = 0.5 * (
                (2.0 * p1[0])
                + (-p0[0] + p2[0]) * t
                + (2.0 * p0[0] - 5.0 * p1[0] + 4.0 * p2[0] - p3[0]) * t2
                + (-p0[0] + 3.0 * p1[0] - 3.0 * p2[0] + p3[0]) * t3
            )
            y = 0.5 * (
                (2.0 * p1[1])
                + (-p0[1] + p2[1]) * t
                + (2.0 * p0[1] - 5.0 * p1[1] + 4.0 * p2[1] - p3[1]) * t2
                + (-p0[1] + 3.0 * p1[1] - 3.0 * p2[1] + p3[1]) * t3
            )
            out.append((x, y))
    out.append(pts[-1])
    return out


def compute_outward_normals_ccw(ring: list[tuple[float, float]]) -> list[tuple[float, float]]:
    n = len(ring)
    raw = []
    for i in range(n):
        prev_p = ring[(i - 1) % n]
        curr_p = ring[i]
        next_p = ring[(i + 1) % n]

        e1 = Vector((curr_p[0] - prev_p[0], curr_p[1] - prev_p[1]))
        e2 = Vector((next_p[0] - curr_p[0], next_p[1] - curr_p[1]))
        if e1.length > 1e-8:
            e1.normalize()
        if e2.length > 1e-8:
            e2.normalize()

        # For CCW polygon, outward normal of edge (dx, dy) is (dy, -dx)
        n1 = Vector((e1.y, -e1.x))
        n2 = Vector((e2.y, -e2.x))
        avg = n1 + n2
        if avg.length < 1e-6:
            avg = n1
        else:
            avg.normalize()
        raw.append(avg)

    # Light angular smoothing to avoid sharp miter overlaps on tight border bends
    smoothed = list(raw)
    for _ in range(2):
        nxt = []
        for i in range(n):
            v = smoothed[(i - 1) % n] * 0.25 + smoothed[i] * 0.5 + smoothed[(i + 1) % n] * 0.25
            if v.length > 1e-6:
                v.normalize()
            nxt.append(v)
        smoothed = nxt
    return [(v.x, v.y) for v in smoothed]


# ==============================================================================
# 4. DANUBE PATHS (REAL WGS84 COORDINATES: BAZIAȘ -> IRON GATES -> DELTA)
# ==============================================================================
DANUBE_MAIN_LATLON = [
    (44.815, 21.390),  # Baziaș entry
    (44.715, 21.620),  # Moldova Nouă
    (44.630, 22.020),  # Berzasca
    (44.575, 22.240),  # Dubova / Cazanele Dunării
    (44.718, 22.400),  # Orșova
    (44.635, 22.580),  # Iron Gates / Porțile de Fier
    (44.620, 22.655),  # Drobeta-Turnu Severin
    (44.430, 22.660),  # Hinova / Ostrovu Mare
    (44.270, 22.705),  # Gruia
    (44.115, 22.745),  # Cetate
    (43.995, 22.935),  # Calafat
    (43.835, 23.225),  # Rast
    (43.780, 23.620),  # Bistreț
    (43.760, 23.960),  # Bechet
    (43.760, 24.300),  # Dăbuleni
    (43.765, 24.510),  # Corabia
    (43.735, 24.870),  # Turnu Măgurele
    (43.675, 25.365),  # Zimnicea
    (43.790, 25.760),  # Pietroșani
    (43.895, 25.970),  # Giurgiu
    (44.075, 26.635),  # Oltenița
    (44.175, 27.335),  # Călărași
    (44.250, 27.720),  # Ostrov / Borcea bend
    (44.345, 28.020),  # Cernavodă
    (44.520, 28.045),  # Topalu
    (44.685, 27.945),  # Hârșova
    (44.890, 27.870),  # Giurgeni / Balta Brăilei
    (45.130, 27.975),  # Gropeni
    (45.275, 27.985),  # Brăila
    (45.430, 28.060),  # Galați
    (45.280, 28.460),  # Isaccea
    (45.185, 28.805),  # Tulcea (Delta apex)
]

DANUBE_DELTA_CHILIA = [
    (45.185, 28.805),
    (45.280, 28.950),
    (45.405, 29.180),
    (45.410, 29.420),
    (45.390, 29.620),
]

DANUBE_DELTA_SULINA = [
    (45.185, 28.805),
    (45.175, 29.060),
    (45.165, 29.360),
    (45.158, 29.665),  # Sulina mouth
]

DANUBE_DELTA_SF_GHEORGHE = [
    (45.185, 28.805),
    (45.100, 29.040),
    (45.015, 29.310),
    (44.895, 29.605),  # Sfântu Gheorghe mouth
]


# ==============================================================================
# 5. MATERIAL BUILDERS (CINEMATIC NIGHT PALETTE)
# ==============================================================================
def make_terrain_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_Romania_Terrain")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    vcol = nt.nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "ElevationColor"

    bsdf.inputs["Roughness"].default_value = 0.76
    bsdf.inputs["Metallic"].default_value = 0.12
    bsdf.inputs["Specular IOR Level"].default_value = 0.42

    nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def make_plinth_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_Romania_Plinth")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.016, 0.022, 0.036, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.42
    bsdf.inputs["Roughness"].default_value = 0.30
    return mat


def make_emissive_material(name: str, rgba: tuple[float, float, float, float], strength: float) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = 0.25
    bsdf.inputs["Metallic"].default_value = 0.1
    bsdf.inputs["Emission Color"].default_value = rgba
    bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def make_black_sea_material() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_Romania_BlackSeaShelf")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.007, 0.028, 0.055, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.28
    bsdf.inputs["Roughness"].default_value = 0.12
    bsdf.inputs["Emission Color"].default_value = (0.03, 0.20, 0.30, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.18
    return mat


# ==============================================================================
# 6. BUILD SUB-MESHES
# ==============================================================================
def clear_scene_safely():
    """Clear objects and orphan data-blocks without resetting addons/MCP server."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat)
    for light in list(bpy.data.lights):
        bpy.data.lights.remove(light)
    for cam in list(bpy.data.cameras):
        bpy.data.cameras.remove(cam)
    for world in list(bpy.data.worlds):
        if world.users == 0:
            bpy.data.worlds.remove(world)


def build_scene():
    # Clean scene safely without killing live Blender MCP addon
    clear_scene_safely()
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"

    # Dark obsidian world lighting for Blender preview
    world = bpy.data.worlds.new("RO3D_NightWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.008, 0.012, 0.022, 1.0)
        bg.inputs["Strength"].default_value = 0.55

    # Load DEM
    dem = TerrariumDEM(DEM_DIR)
    print("DEM sanity checks (real meters):")
    for label, la, lo in [
        ("Moldoveanu", 45.600, 24.736),
        ("Omu", 45.446, 25.456),
        ("Cluj", 46.771, 23.623),
        ("Brasov", 45.658, 25.601),
        ("Bucharest", 44.427, 26.103),
        ("Timisoara", 45.749, 21.209),
        ("Constanta", 44.173, 28.638),
    ]:
        em = dem.sample_m(la, lo)
        print(f"  {label:12s}: {em:7.1f} m -> Z={elevation_m_to_blender_z(em):.3f}")

    # Load and clean Romania ADM0 border polygon
    with open(GEOJSON_PATH, "r", encoding="utf-8") as f:
        gj = json.load(f)
    geom = gj["features"][0]["geometry"]
    rings = [geom["coordinates"][0]] if geom["type"] == "Polygon" else [p[0] for p in geom["coordinates"]]
    main_ring_lonlat = max(rings, key=len)
    raw_xy = [lat_lon_to_xy(lat, lon) for lon, lat in main_ring_lonlat]
    border = clean_closed_ring(raw_xy, eps=0.015, min_edge=0.045, max_edge=0.13)
    n_border = len(border)
    print(f"Border cleaned to {n_border} vertices (CCW area={polygon_signed_area(border):.2f})")

    # Build Danube splines in XY
    danube_main_xy = catmull_rom_spline([lat_lon_to_xy(la, lo) for la, lo in DANUBE_MAIN_LATLON], samples_per_seg=5)
    delta_arms_xy = [
        catmull_rom_spline([lat_lon_to_xy(la, lo) for la, lo in arm], samples_per_seg=5)
        for arm in (DANUBE_DELTA_CHILIA, DANUBE_DELTA_SULINA, DANUBE_DELTA_SF_GHEORGHE)
    ]

    # Ensure Danube points sit cleanly inside Romania with subtle clearance from the border rim
    def nudge_inside(pts: list[tuple[float, float]], min_clearance_border: float = 0.052) -> list[tuple[float, float]]:
        xs = np.array([p[0] for p in pts], dtype=np.float64)
        ys = np.array([p[1] for p in pts], dtype=np.float64)
        mask = points_in_polygon_mask(xs, ys, border)
        cx, cy = 0.0, 0.35  # interior center of Romania
        out = []
        for idx, (x, y) in enumerate(pts):
            d_edge = min_dist_to_polyline(x, y, border, closed=True)
            if mask[idx] and d_edge >= min_clearance_border:
                out.append((x, y))
            else:
                vx, vy = cx - x, cy - y
                mag = math.hypot(vx, vy) + 1e-9
                ux, uy = vx / mag, vy / mag
                nx, ny = x, y
                for step_i in range(1, 45):
                    tx = x + ux * (step_i * 0.015)
                    ty = y + uy * (step_i * 0.015)
                    if (
                        points_in_polygon_mask(np.array([tx]), np.array([ty]), border)[0]
                        and min_dist_to_polyline(tx, ty, border, closed=True) >= min_clearance_border
                    ):
                        nx, ny = tx, ty
                        break
                out.append((nx, ny))
        return out

    danube_main_xy = nudge_inside(danube_main_xy, 0.055)
    delta_arms_xy = [nudge_inside(arm, 0.040) for arm in delta_arms_xy]
    all_danube_polylines = [danube_main_xy] + delta_arms_xy

    # ==========================================================================
    # SUB-MESH 1: Romania_Terrain (Hexagonal interior grid + CDT)
    # ==========================================================================
    hex_step = 0.069  # Targets ~29,000–31,000 tris for ultra-crisp Carpathian relief
    dy = hex_step * math.sqrt(3.0) * 0.5

    cand_x = []
    cand_y = []
    row = 0
    y_val = -HALF_H - 0.1
    while y_val <= HALF_H + 0.1:
        x_off = (hex_step * 0.5) if (row % 2 == 1) else 0.0
        x_val = -HALF_W - 0.1 + x_off
        while x_val <= HALF_W + 0.1:
            cand_x.append(x_val)
            cand_y.append(y_val)
            x_val += hex_step
        y_val += dy
        row += 1

    cand_x_np = np.array(cand_x, dtype=np.float64)
    cand_y_np = np.array(cand_y, dtype=np.float64)
    in_mask = points_in_polygon_mask(cand_x_np, cand_y_np, border)

    # Keep interior points with clearance from border to guarantee sliver-free triangles
    min_clearance = hex_step * 0.56
    interior_pts: list[tuple[float, float]] = []
    for x, y in zip(cand_x_np[in_mask], cand_y_np[in_mask]):
        if min_dist_to_polyline(float(x), float(y), border, closed=True) >= min_clearance:
            interior_pts.append((float(x), float(y)))

    cdt_verts_2d = [Vector(p) for p in border] + [Vector(p) for p in interior_pts]
    cdt_edges = [(i, (i + 1) % n_border) for i in range(n_border)]

    res_verts, _res_edges, res_faces, _ov, _oe, _of = delaunay_2d_cdt(cdt_verts_2d, cdt_edges, [], 2, 1e-5)

    # Filter faces strictly inside Romania polygon via centroid test
    centroids_x = []
    centroids_y = []
    for face in res_faces:
        cx = sum(res_verts[vi].x for vi in face) / len(face)
        cy = sum(res_verts[vi].y for vi in face) / len(face)
        centroids_x.append(cx)
        centroids_y.append(cy)

    face_in = points_in_polygon_mask(
        np.array(centroids_x, dtype=np.float64),
        np.array(centroids_y, dtype=np.float64),
        border,
    )
    kept_faces = [res_faces[i] for i in range(len(res_faces)) if face_in[i]]

    # Sample real SRTM elevation + Danube channel carving for every vertex
    # Precompute fast bounding boxes for Danube polylines
    vert_z = []
    vert_elev_m = []
    for v in res_verts:
        lat, lon = xy_to_lat_lon(v.x, v.y)
        em = max(0.0, dem.sample_m(lat, lon))
        z = elevation_m_to_blender_z(em)

        # Carve recessed Danube valley groove smoothly
        d_river = 1e9
        for poly in all_danube_polylines:
            d = min_dist_to_polyline(v.x, v.y, poly, closed=False)
            if d < d_river:
                d_river = d
        if d_river < 0.14:
            t = 1.0 - d_river / 0.14
            carve = (t * t * (3.0 - 2.0 * t)) * 0.024
            z = max(0.012, z - carve)

        vert_z.append(z)
        vert_elev_m.append(em)

    # Build adjacency for 1 gentle smoothing pass (removes 256px DEM staircase while keeping sharp Carpathian crests!)
    adj: list[set[int]] = [set() for _ in range(len(res_verts))]
    for f in kept_faces:
        m = len(f)
        for k in range(m):
            a, b = f[k], f[(k + 1) % m]
            adj[a].add(b)
            adj[b].add(a)

    # Identify boundary vertices (indices with distance < 1e-4 to border)
    is_boundary = [False] * len(res_verts)
    for i, v in enumerate(res_verts):
        if min_dist_to_polyline(v.x, v.y, border, closed=True) < 1e-3:
            is_boundary[i] = True

    smoothed_z = list(vert_z)
    for _pass in range(2):
        nxt_z = list(smoothed_z)
        for i in range(len(res_verts)):
            if not adj[i]:
                continue
            avg_nb = sum(smoothed_z[nb] for nb in adj[i]) / len(adj[i])
            # Stronger smoothing on flat plains, lighter on alpine ridges to keep crisp peaks
            alpha = 0.16 if smoothed_z[i] > 0.45 else 0.34
            if is_boundary[i]:
                alpha = 0.30
            nxt_z[i] = smoothed_z[i] * (1.0 - alpha) + avg_nb * alpha
        smoothed_z = nxt_z

    # Normalize peak gracefully so Moldoveanu / Făgăraș hits ~1.15 cleanly
    max_z_now = max(smoothed_z)
    if max_z_now > BASE_ELEV_Z + 0.1:
        scale_peak = (1.15 - BASE_ELEV_Z) / (max_z_now - BASE_ELEV_Z)
        # Only slight calibration so peaks hit 1.15 cleanly without distorting plains
        scale_peak = max(0.92, min(scale_peak, 1.25))
        smoothed_z = [
            BASE_ELEV_Z + (z - BASE_ELEV_Z) * scale_peak if z > BASE_ELEV_Z else z
            for z in smoothed_z
        ]
    print(f"Terrain Z range: [{min(smoothed_z):.3f}, {max(smoothed_z):.3f}]")

    # Build Romania_Terrain mesh via BMesh
    bm_terr = bmesh.new()
    uv_layer = bm_terr.loops.layers.uv.new("UVMap")
    col_layer = bm_terr.loops.layers.color.new("ElevationColor")

    bm_verts = [bm_terr.verts.new((res_verts[i].x, res_verts[i].y, smoothed_z[i])) for i in range(len(res_verts))]
    bm_terr.verts.ensure_lookup_table()

    for f in kept_faces:
        try:
            bm_terr.faces.new([bm_verts[vi] for vi in f])
        except ValueError:
            pass

    # Remove unused vertices if any
    for v in list(bm_terr.verts):
        if not v.link_faces:
            bm_terr.verts.remove(v)

    bmesh.ops.recalc_face_normals(bm_terr, faces=list(bm_terr.faces))

    # Assign clean UVs + cinematic dark nighttime topographic vertex color ramp
    def elev_to_night_rgba(z: float) -> tuple[float, float, float, float]:
        t = max(0.0, min((z - BASE_ELEV_Z) / (1.15 - BASE_ELEV_Z), 1.0))
        # Deep slate-navy plains -> steel indigo plateau -> slate-blue Carpathian ridges -> frost-silver peaks
        if t < 0.22:
            k = t / 0.22
            c = (
                0.016 + k * (0.028 - 0.016),
                0.028 + k * (0.048 - 0.028),
                0.056 + k * (0.095 - 0.056),
            )
        elif t < 0.62:
            k = (t - 0.22) / 0.40
            c = (
                0.028 + k * (0.068 - 0.028),
                0.048 + k * (0.115 - 0.048),
                0.095 + k * (0.195 - 0.095),
            )
        else:
            k = (t - 0.62) / 0.38
            c = (
                0.068 + k * (0.170 - 0.068),
                0.115 + k * (0.255 - 0.115),
                0.195 + k * (0.370 - 0.195),
            )
        return (c[0], c[1], c[2], 1.0)

    for face in bm_terr.faces:
        face.smooth = True
        for loop in face.loops:
            co = loop.vert.co
            loop[uv_layer].uv = ((co.x + HALF_W) / (HALF_W * 2.0), (co.y + HALF_H) / (HALF_H * 2.0))
            loop[col_layer] = elev_to_night_rgba(co.z)

    mesh_terr = bpy.data.meshes.new("Romania_Terrain_Mesh")
    bm_terr.to_mesh(mesh_terr)
    bm_terr.free()

    obj_terr = bpy.data.objects.new("Romania_Terrain", mesh_terr)
    scene.collection.objects.link(obj_terr)
    obj_terr.data.materials.append(make_terrain_material())

    # Helper to sample exact terrain Z at any (x, y) by matching border or nearest terrain vertex
    # Build border Z lookup matching exact border vertices
    border_z = []
    for bx, by in border:
        best_z = BASE_ELEV_Z
        best_d2 = 1e9
        for i in range(len(res_verts)):
            d2 = (res_verts[i].x - bx) ** 2 + (res_verts[i].y - by) ** 2
            if d2 < best_d2:
                best_d2 = d2
                best_z = smoothed_z[i]
                if d2 < 1e-8:
                    break
        border_z.append(best_z)

    # ==========================================================================
    # SUB-MESH 2: Romania_Plinth (Beveled obsidian architectural plinth Z=border_z..-0.45)
    # ==========================================================================
    out_normals = compute_outward_normals_ccw(border)

    # Multi-tier chamfer profile:
    # 0: exact top seam under terrain
    # 1: subtle recessed shadow groove / rim lip
    # 2: crisp outer shoulder bevel
    # 3: obsidian vertical wall lower edge
    # 4: tapered floating underside chamfer at Z = -0.45
    ring_0 = [(border[i][0], border[i][1], border_z[i]) for i in range(n_border)]
    ring_1 = [(border[i][0] + out_normals[i][0] * 0.022, border[i][1] + out_normals[i][1] * 0.022, border_z[i] - 0.025) for i in range(n_border)]
    ring_2 = [(border[i][0] + out_normals[i][0] * 0.034, border[i][1] + out_normals[i][1] * 0.034, -0.045) for i in range(n_border)]
    ring_3 = [(border[i][0] + out_normals[i][0] * 0.034, border[i][1] + out_normals[i][1] * 0.034, -0.365) for i in range(n_border)]
    ring_4 = [(border[i][0] - out_normals[i][0] * 0.042, border[i][1] - out_normals[i][1] * 0.042, PLINTH_BOTTOM_Z) for i in range(n_border)]

    rings_3d = [ring_0, ring_1, ring_2, ring_3, ring_4]

    bm_plinth = bmesh.new()
    # Create separate vertex strips per vertical band so horizontal bevel breaks stay razor-sharp!
    for band in range(len(rings_3d) - 1):
        top_r = [bm_plinth.verts.new(p) for p in rings_3d[band]]
        bot_r = [bm_plinth.verts.new(p) for p in rings_3d[band + 1]]
        for i in range(n_border):
            j = (i + 1) % n_border
            # Outward winding for CCW border looking from outside
            f = bm_plinth.faces.new((top_r[i], bot_r[i], bot_r[j], top_r[j]))
            f.smooth = True

    # Closed bottom cap at Z = -0.45 using CDT on ring_4
    cap_2d = [Vector((p[0], p[1])) for p in ring_4]
    cap_edges = [(i, (i + 1) % n_border) for i in range(n_border)]
    cv, _ce, cf, _a, _b, _c = delaunay_2d_cdt(cap_2d, cap_edges, [], 2, 1e-5)
    cap_poly_2d = [(p[0], p[1]) for p in ring_4]
    c_cx = [sum(cv[vi].x for vi in face) / len(face) for face in cf]
    c_cy = [sum(cv[vi].y for vi in face) / len(face) for face in cf]
    cap_in = points_in_polygon_mask(np.array(c_cx), np.array(c_cy), cap_poly_2d)

    cap_bm_verts = [bm_plinth.verts.new((v.x, v.y, PLINTH_BOTTOM_Z)) for v in cv]
    for idx, face in enumerate(cf):
        if not cap_in[idx]:
            continue
        try:
            # Reverse order so bottom cap normal points downward (-Z)
            f = bm_plinth.faces.new([cap_bm_verts[vi] for vi in reversed(face)])
            f.smooth = False
        except ValueError:
            pass

    for v in list(bm_plinth.verts):
        if not v.link_faces:
            bm_plinth.verts.remove(v)

    # Planar UVs on plinth
    plinth_uv = bm_plinth.loops.layers.uv.new("UVMap")
    for face in bm_plinth.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[plinth_uv].uv = ((co.x + HALF_W) / (HALF_W * 2.0), (co.y + HALF_H) / (HALF_H * 2.0))

    bmesh.ops.triangulate(bm_plinth, faces=list(bm_plinth.faces))
    mesh_plinth = bpy.data.meshes.new("Romania_Plinth_Mesh")
    bm_plinth.to_mesh(mesh_plinth)
    bm_plinth.free()

    obj_plinth = bpy.data.objects.new("Romania_Plinth", mesh_plinth)
    scene.collection.objects.link(obj_plinth)
    obj_plinth.data.materials.append(make_plinth_material())

    # ==========================================================================
    # SUB-MESH 3: Romania_BorderRim (Thin crisp glowing perimeter outline)
    # ==========================================================================
    bm_rim = bmesh.new()
    hw = 0.010  # razor-fine architectural hairline
    z_up = 0.014
    z_dn = -0.004

    # 4-corner crisp beveled profile swept around closed border
    rim_profile = [
        (0.0, z_up),      # top crest
        (hw, 0.005),      # outer edge
        (0.0, z_dn),      # bottom keel
        (-hw, 0.005),     # inner edge
    ]
    rim_rings = []
    for i in range(n_border):
        bx, by = border[i]
        bz = border_z[i]
        nx, ny = out_normals[i]
        ring_verts = [
            bm_rim.verts.new((bx + nx * off_n, by + ny * off_n, bz + off_z))
            for off_n, off_z in rim_profile
        ]
        rim_rings.append(ring_verts)

    for i in range(n_border):
        j = (i + 1) % n_border
        r0 = rim_rings[i]
        r1 = rim_rings[j]
        for k in range(4):
            kn = (k + 1) % 4
            f = bm_rim.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
            f.smooth = True

    bmesh.ops.recalc_face_normals(bm_rim, faces=list(bm_rim.faces))
    rim_uv = bm_rim.loops.layers.uv.new("UVMap")
    for face in bm_rim.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[rim_uv].uv = ((co.x + HALF_W) / (HALF_W * 2.0), (co.y + HALF_H) / (HALF_H * 2.0))

    bmesh.ops.triangulate(bm_rim, faces=list(bm_rim.faces))
    mesh_rim = bpy.data.meshes.new("Romania_BorderRim_Mesh")
    bm_rim.to_mesh(mesh_rim)
    bm_rim.free()

    obj_rim = bpy.data.objects.new("Romania_BorderRim", mesh_rim)
    scene.collection.objects.link(obj_rim)
    obj_rim.data.materials.append(make_emissive_material("Mat_Romania_BorderRim", (0.26, 0.72, 0.88, 1.0), 1.85))

    # ==========================================================================
    # SUB-MESH 4: Romania_Danube (Sleek extruded river ribbon + 3 Delta arms)
    # ==========================================================================
    # Fast terrain Z sampler using KDTree of terrain vertices
    from mathutils.kdtree import KDTree
    kd = KDTree(len(res_verts))
    for i, v in enumerate(res_verts):
        kd.insert((v.x, v.y, 0.0), i)
    kd.balance()

    def sample_terrain_z(x: float, y: float) -> float:
        near = kd.find_n((x, y, 0.0), 4)
        wsum = 0.0
        zsum = 0.0
        for _co, idx, dist in near:
            w = 1.0 / (dist + 1e-4)
            wsum += w
            zsum += smoothed_z[idx] * w
        return zsum / wsum

    bm_danube = bmesh.new()

    def add_river_ribbon(pts: list[tuple[float, float]], w_start: float, w_end: float):
        n_pts = len(pts)
        # Smooth heights along the river so it flows gently downhill without jitter
        raw_z = [sample_terrain_z(p[0], p[1]) + 0.011 for p in pts]
        for _ in range(3):
            raw_z = [
                raw_z[i] if (i == 0 or i == n_pts - 1) else (raw_z[i - 1] * 0.25 + raw_z[i] * 0.5 + raw_z[i + 1] * 0.25)
                for i in range(n_pts)
            ]

        strips = []
        for i in range(n_pts):
            t = i / max(1, n_pts - 1)
            half_w = (w_start + (w_end - w_start) * t) * 0.5

            p_prev = pts[max(0, i - 1)]
            p_next = pts[min(n_pts - 1, i + 1)]
            tx = p_next[0] - p_prev[0]
            ty = p_next[1] - p_prev[1]
            mag = math.hypot(tx, ty) + 1e-9
            # Left perpendicular
            nx, ny = -ty / mag, tx / mag
            px, py = pts[i]
            pz = raw_z[i]

            # 4-vertex beveled ribbon cross-section (top-left, top-right, bot-right, bot-left)
            v_tl = bm_danube.verts.new((px + nx * half_w, py + ny * half_w, pz + 0.007))
            v_tr = bm_danube.verts.new((px - nx * half_w, py - ny * half_w, pz + 0.007))
            v_br = bm_danube.verts.new((px - nx * half_w * 1.15, py - ny * half_w * 1.15, pz - 0.008))
            v_bl = bm_danube.verts.new((px + nx * half_w * 1.15, py + ny * half_w * 1.15, pz - 0.008))
            strips.append((v_tl, v_tr, v_br, v_bl))

        for i in range(n_pts - 1):
            a = strips[i]
            b = strips[i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                f = bm_danube.faces.new((a[k], a[kn], b[kn], b[k]))
                f.smooth = True

        # Cap start & end
        bm_danube.faces.new((strips[0][0], strips[0][3], strips[0][2], strips[0][1]))
        bm_danube.faces.new((strips[-1][0], strips[-1][1], strips[-1][2], strips[-1][3]))

    add_river_ribbon(danube_main_xy, 0.036, 0.068)
    add_river_ribbon(delta_arms_xy[0], 0.030, 0.015)  # Chilia
    add_river_ribbon(delta_arms_xy[1], 0.036, 0.020)  # Sulina
    add_river_ribbon(delta_arms_xy[2], 0.030, 0.016)  # Sfântu Gheorghe

    bmesh.ops.recalc_face_normals(bm_danube, faces=list(bm_danube.faces))
    danube_uv = bm_danube.loops.layers.uv.new("UVMap")
    for face in bm_danube.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[danube_uv].uv = ((co.x + HALF_W) / (HALF_W * 2.0), (co.y + HALF_H) / (HALF_H * 2.0))

    bmesh.ops.triangulate(bm_danube, faces=list(bm_danube.faces))
    mesh_danube = bpy.data.meshes.new("Romania_Danube_Mesh")
    bm_danube.to_mesh(mesh_danube)
    bm_danube.free()

    obj_danube = bpy.data.objects.new("Romania_Danube", mesh_danube)
    scene.collection.objects.link(obj_danube)
    obj_danube.data.materials.append(make_emissive_material("Mat_Romania_Danube", (0.08, 0.90, 1.0, 1.0), 3.6))

    # ==========================================================================
    # SUB-MESH 5: Romania_BlackSeaShelf (Sleek recessed coastal water shelf on SE edge)
    # ==========================================================================
    se_lat_min, se_lat_max = 43.72, 45.30
    se_lon_min = 28.54

    coast_indices = []
    for i, (bx, by) in enumerate(border):
        la, lo = xy_to_lat_lon(bx, by)
        if se_lat_min <= la <= se_lat_max and lo >= se_lon_min:
            coast_indices.append(i)

    if coast_indices:
        runs = []
        cur = [coast_indices[0]]
        for idx in coast_indices[1:]:
            if idx == cur[-1] + 1:
                cur.append(idx)
            else:
                runs.append(cur)
                cur = [idx]
        runs.append(cur)
        if len(runs) > 1 and runs[0][0] == 0 and runs[-1][-1] == n_border - 1:
            runs[0] = runs[-1] + runs[0]
            runs.pop()
        coast_run = max(runs, key=len)
    else:
        coast_run = []

    print(f"Black Sea coastal vertices extracted: {len(coast_run)}")

    coast_pts = [border[i] for i in coast_run]
    if coast_pts[0][1] > coast_pts[-1][1]:
        coast_pts = list(reversed(coast_pts))

    # Build a graceful tapered continental-shelf arc echoing the real coastline
    # Tapers cleanly at north Delta tip and south Vama Veche tip (no blocky wedge!)
    outer_arc = []
    n_coast = len(coast_pts)
    sample_steps = 28
    for k in range(sample_steps + 1):
        # Traverse from north (t=0) down to south (t=1)
        t = k / sample_steps
        c_idx = int(round((1.0 - t) * (n_coast - 1)))
        cx_p, cy_p = coast_pts[c_idx]
        # Smooth bell-curve shelf width: 0.14 at ends, peaking ~0.68 off Constanta/Delta
        taper = math.pow(math.sin(t * math.pi), 0.65)
        sea_offset = 0.14 + 0.56 * taper
        outer_arc.append((cx_p + sea_offset, cy_p - 0.04 * taper))

    # Smooth the outer arc for museum-grade architectural curvature
    for _ in range(4):
        outer_arc = [
            outer_arc[i]
            if (i == 0 or i == len(outer_arc) - 1)
            else (
                outer_arc[i - 1][0] * 0.25 + outer_arc[i][0] * 0.5 + outer_arc[i + 1][0] * 0.25,
                outer_arc[i - 1][1] * 0.25 + outer_arc[i][1] * 0.5 + outer_arc[i + 1][1] * 0.25,
            )
            for i in range(len(outer_arc))
        ]

    shelf_poly = list(coast_pts) + outer_arc
    if polygon_signed_area(shelf_poly) < 0:
        shelf_poly = list(reversed(shelf_poly))

    n_sh = len(shelf_poly)
    sh_2d = [Vector(p) for p in shelf_poly]
    sh_edges = [(i, (i + 1) % n_sh) for i in range(n_sh)]
    sv, _se, sf, _a, _b, _c = delaunay_2d_cdt(sh_2d, sh_edges, [], 2, 1e-5)

    sh_cx = [sum(sv[vi].x for vi in face) / len(face) for face in sf]
    sh_cy = [sum(sv[vi].y for vi in face) / len(face) for face in sf]
    sh_in = points_in_polygon_mask(np.array(sh_cx), np.array(sh_cy), shelf_poly)

    shelf_top_z = -0.055
    shelf_mid_z = -0.375
    shelf_bot_z = PLINTH_BOTTOM_Z
    shelf_normals = compute_outward_normals_ccw(shelf_poly)

    bm_sea = bmesh.new()
    top_v = [bm_sea.verts.new((v.x, v.y, shelf_top_z)) for v in sv]
    bot_v = [bm_sea.verts.new((v.x, v.y, shelf_bot_z)) for v in sv]

    for idx, face in enumerate(sf):
        if not sh_in[idx]:
            continue
        try:
            f_top = bm_sea.faces.new([top_v[vi] for vi in face])
            f_top.smooth = True
            f_bot = bm_sea.faces.new([bot_v[vi] for vi in reversed(face)])
            f_bot.smooth = False
        except ValueError:
            pass

    # Beveled outer architectural walls matching the main plinth bottom chamfer
    sh_r0 = [bm_sea.verts.new((p[0], p[1], shelf_top_z)) for p in shelf_poly]
    sh_r1 = [bm_sea.verts.new((p[0], p[1], shelf_mid_z)) for p in shelf_poly]
    sh_r2 = [
        bm_sea.verts.new((shelf_poly[i][0] - shelf_normals[i][0] * 0.035, shelf_poly[i][1] - shelf_normals[i][1] * 0.035, shelf_bot_z))
        for i in range(n_sh)
    ]
    for i in range(n_sh):
        j = (i + 1) % n_sh
        f1 = bm_sea.faces.new((sh_r0[i], sh_r1[i], sh_r1[j], sh_r0[j]))
        f1.smooth = True
        f2 = bm_sea.faces.new((sh_r1[i], sh_r2[i], sh_r2[j], sh_r1[j]))
        f2.smooth = True

    for v in list(bm_sea.verts):
        if not v.link_faces:
            bm_sea.verts.remove(v)

    bmesh.ops.recalc_face_normals(bm_sea, faces=list(bm_sea.faces))
    sea_uv = bm_sea.loops.layers.uv.new("UVMap")
    for face in bm_sea.faces:
        for loop in face.loops:
            co = loop.vert.co
            loop[sea_uv].uv = ((co.x + HALF_W) / (HALF_W * 2.0), (co.y + HALF_H) / (HALF_H * 2.0))

    bmesh.ops.triangulate(bm_sea, faces=list(bm_sea.faces))
    mesh_sea = bpy.data.meshes.new("Romania_BlackSeaShelf_Mesh")
    bm_sea.to_mesh(mesh_sea)
    bm_sea.free()

    obj_sea = bpy.data.objects.new("Romania_BlackSeaShelf", mesh_sea)
    scene.collection.objects.link(obj_sea)
    obj_sea.data.materials.append(make_black_sea_material())

    # ==========================================================================
    # 7. NIGHTTIME PREVIEW LIGHTING & CAMERA (EXCLUDED FROM GLB EXPORT)
    # ==========================================================================
    # Key moonlight grazing from NW to dramatically sculpt the Carpathian arc
    key_data = bpy.data.lights.new("Preview_MoonKey", type="SUN")
    key_data.energy = 3.2
    key_data.color = (0.76, 0.87, 1.0)
    key_data.angle = math.radians(8.0)
    key_obj = bpy.data.objects.new("Preview_MoonKey", key_data)
    key_obj.rotation_euler = (math.radians(52), math.radians(12), math.radians(-135))
    scene.collection.objects.link(key_obj)

    # Cool phosphor-cyan rim light from SE / Black Sea
    rim_data = bpy.data.lights.new("Preview_CyanRim", type="AREA")
    rim_data.energy = 340.0
    rim_data.size = 6.0
    rim_data.color = (0.13, 0.83, 0.93)
    rim_obj = bpy.data.objects.new("Preview_CyanRim", rim_data)
    rim_obj.location = (8.5, -5.5, 4.2)
    direction = Vector((0.0, 0.0, 0.2)) - rim_obj.location
    rim_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(rim_obj)

    # Warm amber subtle fill from SW
    fill_data = bpy.data.lights.new("Preview_AmberFill", type="AREA")
    fill_data.energy = 160.0
    fill_data.size = 8.0
    fill_data.color = (0.96, 0.72, 0.26)
    fill_obj = bpy.data.objects.new("Preview_AmberFill", fill_data)
    fill_obj.location = (-7.5, -6.0, 3.8)
    direction2 = Vector((0.0, 0.0, 0.2)) - fill_obj.location
    fill_obj.rotation_euler = direction2.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(fill_obj)

    # Hero preview camera
    cam_data = bpy.data.cameras.new("Preview_Camera")
    cam_data.lens = 42.0
    cam_obj = bpy.data.objects.new("Preview_Camera", cam_data)
    cam_obj.location = (0.0, -13.5, 9.2)
    cam_dir = Vector((0.0, 0.0, 0.1)) - cam_obj.location
    cam_obj.rotation_euler = cam_dir.to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    # ==========================================================================
    # 8. TRIANGLE AUDIT & SAVE .blend
    # ==========================================================================
    export_objs = [obj_terr, obj_plinth, obj_rim, obj_danube, obj_sea]
    total_tris = 0
    print("\n=== RO3D Mesh Audit ===")
    for obj in export_objs:
        me = obj.data
        me.calc_loop_triangles()
        tris = len(me.loop_triangles)
        total_tris += tris
        bb = [obj.matrix_world @ Vector(c) for c in obj.bound_box]
        xs = [v.x for v in bb]
        ys = [v.y for v in bb]
        zs = [v.z for v in bb]
        print(
            f"  {obj.name:24s} | {tris:6d} tris | "
            f"X:[{min(xs):+.2f},{max(xs):+.2f}] Y:[{min(ys):+.2f},{max(ys):+.2f}] Z:[{min(zs):+.2f},{max(zs):+.2f}]"
        )
    print(f"  TOTAL TRIANGLES          | {total_tris:6d} tris (budget < 45,000)")

    # Save .blend file
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"\nSaved Blender scene: {BLEND_OUT}")

    # Export clean GLB containing ONLY the 5 named sub-meshes (no preview lights/camera)
    export_glb(export_objs)


def export_glb(export_objs: list[bpy.types.Object]):
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in export_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = export_objs[0]

    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_extras=False,
    )
    size_bytes = os.path.getsize(GLB_OUT)
    print(f"Exported GLB: {GLB_OUT} ({size_bytes:,} bytes / {size_bytes / (1024 * 1024):.2f} MB)")


if __name__ == "__main__":
    build_scene()
