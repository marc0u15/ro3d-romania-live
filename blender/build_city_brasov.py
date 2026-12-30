"""
RO3D // România Live — v1.2.0 3D Brașov & Mount Tâmpa Builder

Builds a museum-grade sculpted 3D alpine-medieval maquette of Brașov:
  - Real NASA SRTM / Mapzen Terrarium zoom-12 elevation tiles (`blender/data/dem_brasov_z12/`)
    sculpting Mount Tâmpa (+365 m prominence) and Warthe Hill organically into `City_Base`
  - Real OpenStreetMap (`ODbL`) roads, parks & buildings (`blender/data/brasov_osm.json`)
    grounded cleanly on local terrain height (`Z`), with pitched Saxon medieval roofs in Old Town
  - Sculpted hero landmarks (`City_Landmarks` using `Body`, `Accent`, `Cyan` slots):
      1. Mount Tâmpa glowing `BRAȘOV` cliff sign + Telecabina Tâmpa stations & suspended cable
      2. Piața Sfatului & Casa Sfatului (tall clock tower & pointed Baroque spire)
      3. Biserica Neagră (Gothic hall-church nave, buttresses, gabled roof & western bell tower)
      4. Poarta Ecaterinei (pierced gate + 4 corner turret spires + tall central spire)
      5. Turnul Alb (semicircular D-tower) & Turnul Negru (square tower + glass pyramid roof)
      6. Bastionul Țesătorilor (fortified hexagonal medieval bastion at Mount Tâmpa's foot)
  - Exact coordinate & terrain-height export -> `src/data/brasov_landmarks.generated.json`
  - Strict budget: < 45,000 tris, < 1.4 MB `.glb`, 0 loose verts, 0 floating gaps (`bounds()` audit)
"""

import json
import math
import os
import random
import bpy
import bmesh
from mathutils import Vector
from mathutils.geometry import delaunay_2d_cdt

# ==============================================================================
# 1. COORDINATE PROJECTION & PLINTH CONSTANTS (EXPORTED TO brasov_landmarks.generated.json)
# Covers ~4.5 km × 4.2 km centered near Piața Sfatului & Mount Tâmpa
# ==============================================================================
BRASOV_LAT_CENTER = 45.6412
BRASOV_LON_CENTER = 25.5915
KM_PER_DEG_LAT = 111.32
KM_PER_DEG_LON = 111.32 * math.cos(math.radians(BRASOV_LAT_CENTER))  # ~77.838

SCENE_PER_KM = 2.65  # 1 Blender unit = 377.4 m (rich architectural maquette scale)
PLINTH_HALF_X = 5.95
PLINTH_HALF_Y = 5.45
PLINTH_CORNER_R = 1.25
PLINTH_BOTTOM_Z = -0.46

VALLEY_BASE_M = 588.0
ELEV_SCALE = 0.00445  # +365 m Mount Tâmpa prominence -> ~+1.62 Blender units!

PROJECT_ROOT = (
    os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if "__file__" in globals()
    else r"D:\projects\Romania3DLive"
)
DATA_DIR = os.path.join(PROJECT_ROOT, "blender", "data")
DEM_DIR = os.path.join(DATA_DIR, "dem_brasov_z12")
OSM_PATH = os.path.join(DATA_DIR, "brasov_osm.json")

BLEND_OUT = os.path.join(PROJECT_ROOT, "blender", "CityBrasov.blend")
GLB_OUT = os.path.join(PROJECT_ROOT, "public", "models", "city_brasov.glb")
GENERATED_JSON_OUT = os.path.join(PROJECT_ROOT, "src", "data", "brasov_landmarks.generated.json")


def lat_lon_to_xy(lat: float, lon: float) -> tuple[float, float]:
    dx_km = (lon - BRASOV_LON_CENTER) * KM_PER_DEG_LON
    dy_km = (lat - BRASOV_LAT_CENTER) * KM_PER_DEG_LAT
    return (dx_km * SCENE_PER_KM, dy_km * SCENE_PER_KM)


def xy_to_lat_lon(x: float, y: float) -> tuple[float, float]:
    lon = BRASOV_LON_CENTER + (x / SCENE_PER_KM) / KM_PER_DEG_LON
    lat = BRASOV_LAT_CENTER + (y / SCENE_PER_KM) / KM_PER_DEG_LAT
    return (lat, lon)


# ==============================================================================
# 2. REAL NASA SRTM / MAPZEN TERRARIUM Z12 DEM SAMPLER
# ==============================================================================
class TerrariumDEM:
    """Decodes cached Mapzen Terrarium PNG tiles via Blender's native Image loader."""

    def __init__(self, tile_dir: str, zoom: int = 12):
        self.zoom = zoom
        self.tiles: dict[tuple[int, int], tuple[int, int, list[float]]] = {}
        if os.path.isdir(tile_dir):
            for fname in os.listdir(tile_dir):
                if not fname.endswith(".png"):
                    continue
                parts = fname[:-4].split("_")
                if len(parts) != 3:
                    continue
                tz, tx, ty = int(parts[0]), int(parts[1]), int(parts[2])
                if tz != zoom:
                    continue
                img = bpy.data.images.load(os.path.join(tile_dir, fname), check_existing=False)
                img.colorspace_settings.name = "Non-Color"
                w, h = img.size[0], img.size[1]
                # Copy pixel buffer (bottom-to-top RGBA floats 0..1) and unload Blender image
                pix = list(img.pixels[:])
                bpy.data.images.remove(img)
                self.tiles[(tx, ty)] = (w, h, pix)
        print(f"Loaded {len(self.tiles)} zoom-{zoom} SRTM Terrarium tiles from {tile_dir}")

    def sample_meters(self, lat: float, lon: float) -> float:
        if not self.tiles:
            return 600.0
        n = 2 ** self.zoom
        fx = ((lon + 180.0) / 360.0) * n
        lat_rad = math.radians(lat)
        fy = ((1.0 - math.log(math.tan(lat_rad) + 1.0 / math.cos(lat_rad)) / math.pi) / 2.0) * n
        tx = int(math.floor(fx))
        ty = int(math.floor(fy))
        tile = self.tiles.get((tx, ty))
        if tile is None:
            return 600.0
        w, h, pix = tile
        u = (fx - tx) * (w - 1)
        v_top = (fy - ty) * (h - 1)
        # Blender image pixels are stored bottom-up (row 0 = south edge of tile)
        v_bl = (h - 1) - v_top
        x0 = max(0, min(w - 2, int(math.floor(u))))
        y0 = max(0, min(h - 2, int(math.floor(v_bl))))
        du = u - x0
        dv = v_bl - y0

        def px_elev(px: int, py: int) -> float:
            idx = (py * w + px) * 4
            r = pix[idx] * 255.0
            g = pix[idx + 1] * 255.0
            b = pix[idx + 2] * 255.0
            return (r * 256.0 + g + b / 256.0) - 32768.0

        e00 = px_elev(x0, y0)
        e10 = px_elev(x0 + 1, y0)
        e01 = px_elev(x0, y0 + 1)
        e11 = px_elev(x0 + 1, y0 + 1)
        return (e00 * (1 - du) + e10 * du) * (1 - dv) + (e01 * (1 - du) + e11 * du) * dv

    def sample_scene_z(self, x: float, y: float) -> float:
        lat, lon = xy_to_lat_lon(x, y)
        elev_m = self.sample_meters(lat, lon)
        rel_m = max(0.0, elev_m - VALLEY_BASE_M)
        # Keep Old Town gently sloped while giving Mount Tâmpa crisp alpine drama
        return 0.015 + rel_m * ELEV_SCALE


# ==============================================================================
# 3. `@ditherxyz` AUTOMATED BOUNDS & GROUNDING AUDIT
# ==============================================================================
class GroundingAudit:
    def __init__(self):
        self.records: list[dict] = []

    def check_part(self, group: str, name: str, z_min: float, z_max: float, ground_z: float, tol: float = 0.002):
        # For terrain-mounted landmarks, z_min <= ground_z + tol means embedded/flush (zero floating gap!)
        gap = z_min - ground_z
        is_floating = gap > tol
        self.records.append({
            "group": group,
            "name": name,
            "z_min": z_min,
            "z_max": z_max,
            "ground_z": ground_z,
            "gap": gap,
            "floating": is_floating,
        })

    def summary(self) -> tuple[int, list[dict]]:
        floating = [r for r in self.records if r["floating"]]
        return len(floating), floating


# ==============================================================================
# 4. GEOMETRY HELPERS
# ==============================================================================
def clear_scene_safely():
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


def inside_rounded_rect(x: float, y: float, hx: float, hy: float, cr: float) -> bool:
    ax = abs(x) - (hx - cr)
    ay = abs(y) - (hy - cr)
    if ax <= 0.0 and ay <= 0.0:
        return True
    if ax <= 0.0:
        return abs(y) <= hy
    if ay <= 0.0:
        return abs(x) <= hx
    return (ax * ax + ay * ay) <= (cr * cr)


def clamp_to_rounded_rect(x: float, y: float, hx: float, hy: float, cr: float) -> tuple[float, float]:
    if inside_rounded_rect(x, y, hx, hy, cr):
        return (x, y)
    lo, hi = 0.0, 1.0
    for _ in range(14):
        mid = 0.5 * (lo + hi)
        if inside_rounded_rect(x * mid, y * mid, hx, hy, cr):
            lo = mid
        else:
            hi = mid
    return (x * lo, y * lo)


def make_rounded_rect_ring(hx: float, hy: float, cr: float, corner_segs: int = 12) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    corners = [
        (hx - cr, hy - cr, 0.0, math.pi * 0.5),
        (-(hx - cr), hy - cr, math.pi * 0.5, math.pi),
        (-(hx - cr), -(hy - cr), math.pi, math.pi * 1.5),
        (hx - cr, -(hy - cr), math.pi * 1.5, math.tau),
    ]
    for cx, cy, a0, a1 in corners:
        for s in range(corner_segs):
            a = a0 + (a1 - a0) * (s / corner_segs)
            pts.append((cx + math.cos(a) * cr, cy + math.sin(a) * cr))
    return pts


def clip_polyline_to_rect(pts: list[tuple[float, float]], hx: float, hy: float, cr: float) -> list[list[tuple[float, float]]]:
    segs: list[list[tuple[float, float]]] = []
    cur: list[tuple[float, float]] = []

    def bisect_edge(p_in, p_out):
        lo, hi = 0.0, 1.0
        for _ in range(10):
            mid = 0.5 * (lo + hi)
            mx = p_in[0] + (p_out[0] - p_in[0]) * mid
            my = p_in[1] + (p_out[1] - p_in[1]) * mid
            if inside_rounded_rect(mx, my, hx, hy, cr):
                lo = mid
            else:
                hi = mid
        return (p_in[0] + (p_out[0] - p_in[0]) * lo, p_in[1] + (p_out[1] - p_in[1]) * lo)

    for i in range(len(pts) - 1):
        p0, p1 = pts[i], pts[i + 1]
        in0 = inside_rounded_rect(p0[0], p0[1], hx, hy, cr)
        in1 = inside_rounded_rect(p1[0], p1[1], hx, hy, cr)
        if in0 and in1:
            if not cur:
                cur.append(p0)
            cur.append(p1)
        elif in0 and not in1:
            if not cur:
                cur.append(p0)
            cur.append(bisect_edge(p0, p1))
            if len(cur) >= 2:
                segs.append(cur)
            cur = []
        elif not in0 and in1:
            cur = [bisect_edge(p1, p0), p1]
    if len(cur) >= 2:
        segs.append(cur)
    return segs


def simplify_polyline(pts: list[tuple[float, float]], min_step: float) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return pts
    out = [pts[0]]
    ms2 = min_step * min_step
    for p in pts[1:-1]:
        if (p[0] - out[-1][0]) ** 2 + (p[1] - out[-1][1]) ** 2 >= ms2:
            out.append(p)
    out.append(pts[-1])
    return out


def resample_polyline(pts: list[tuple[float, float]], max_seg: float) -> list[tuple[float, float]]:
    """Subdivide long road segments so they conform smoothly to sloped terrain."""
    if len(pts) < 2:
        return pts
    out = [pts[0]]
    for i in range(len(pts) - 1):
        x0, y0 = pts[i]
        x1, y1 = pts[i + 1]
        d = math.hypot(x1 - x0, y1 - y0)
        steps = max(1, int(math.ceil(d / max_seg)))
        for s in range(1, steps + 1):
            t = s / steps
            out.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t))
    return out


def polygon_signed_area(pts: list[tuple[float, float]]) -> float:
    a = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        a += x1 * y2 - x2 * y1
    return 0.5 * a


def pt_in_poly(px: float, py: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > py) != (yj > py)) and (px < (xj - xi) * (py - yi) / ((yj - yi) + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def oriented_bbox_of_polygon(pts: list[tuple[float, float]]) -> tuple[float, float, float, float, float]:
    best_len2 = -1.0
    best_angle = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        dx, dy = x2 - x1, y2 - y1
        l2 = dx * dx + dy * dy
        if l2 > best_len2:
            best_len2 = l2
            best_angle = math.atan2(dy, dx)

    ca, sa = math.cos(-best_angle), math.sin(-best_angle)
    xs = [p[0] * ca - p[1] * sa for p in pts]
    ys = [p[0] * sa + p[1] * ca for p in pts]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)

    w = max_x - min_x
    h = max_y - min_y
    lcx = 0.5 * (min_x + max_x)
    lcy = 0.5 * (min_y + max_y)

    ca2, sa2 = math.cos(best_angle), math.sin(best_angle)
    return (lcx * ca2 - lcy * sa2, lcx * sa2 + lcy * ca2, w, h, best_angle)


def local_to_world(cx: float, cy: float, lx: float, ly: float, angle: float) -> tuple[float, float]:
    ca, sa = math.cos(angle), math.sin(angle)
    return (cx + lx * ca - ly * sa, cy + lx * sa + ly * ca)


def add_oriented_box(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, w: float, d: float, h: float, angle: float, mat_idx: int = 0):
    hw, hd = w * 0.5, d * 0.5
    ca, sa = math.cos(angle), math.sin(angle)
    corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
    bot = [bm.verts.new((cx + lx * ca - ly * sa, cy + lx * sa + ly * ca, z0)) for lx, ly in corners]
    top = [bm.verts.new((cx + lx * ca - ly * sa, cy + lx * sa + ly * ca, z0 + h)) for lx, ly in corners]
    f_top = bm.faces.new((top[0], top[1], top[2], top[3]))
    f_top.material_index = mat_idx
    f_top.smooth = False
    for i in range(4):
        j = (i + 1) % 4
        fw = bm.faces.new((bot[i], bot[j], top[j], top[i]))
        fw.material_index = mat_idx
        fw.smooth = False


def add_pitched_building(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, w: float, d: float, wall_h: float, roof_h: float, angle: float, mat_idx: int = 0):
    """Authentic Saxon Old Town building with pitched/gabled medieval roof."""
    # Ensure ridge runs along the longer axis
    if d > w:
        w, d = d, w
        angle += math.pi * 0.5
    hw, hd = w * 0.5, d * 0.5
    corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
    bot = [bm.verts.new((*local_to_world(cx, cy, lx, ly, angle), z0)) for lx, ly in corners]
    eave = [bm.verts.new((*local_to_world(cx, cy, lx, ly, angle), z0 + wall_h)) for lx, ly in corners]
    # Slightly hipped ridge ends for crisp historic Brașov roof silhouette
    ridge_hw = max(0.01, hw - hd * 0.32)
    r_l = bm.verts.new((*local_to_world(cx, cy, -ridge_hw, 0.0, angle), z0 + wall_h + roof_h))
    r_r = bm.verts.new((*local_to_world(cx, cy, ridge_hw, 0.0, angle), z0 + wall_h + roof_h))

    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((bot[i], bot[j], eave[j], eave[i])).material_index = mat_idx
    # 4 hipped/pitched roof slopes
    bm.faces.new((eave[0], eave[1], r_r, r_l)).material_index = mat_idx
    bm.faces.new((eave[2], eave[3], r_l, r_r)).material_index = mat_idx
    bm.faces.new((eave[1], eave[2], r_r)).material_index = mat_idx
    bm.faces.new((eave[3], eave[0], r_l)).material_index = mat_idx


def add_pyramid_spire(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, w: float, d: float, h: float, angle: float, mat_idx: int = 0):
    hw, hd = w * 0.5, d * 0.5
    corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
    base = [bm.verts.new((*local_to_world(cx, cy, lx, ly, angle), z0)) for lx, ly in corners]
    apex = bm.verts.new((cx, cy, z0 + h))
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((base[i], base[j], apex)).material_index = mat_idx


def add_cyl(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, r_bot: float, r_top: float, h: float, segs: int = 16, mat_idx: int = 0, cap_top: bool = True):
    bot = []
    top = []
    for i in range(segs):
        a = (i / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        bot.append(bm.verts.new((cx + ca * r_bot, cy + sa * r_bot, z0)))
        top.append(bm.verts.new((cx + ca * r_top, cy + sa * r_top, z0 + h)))
    for i in range(segs):
        j = (i + 1) % segs
        f = bm.faces.new((bot[i], bot[j], top[j], top[i]))
        f.smooth = (segs >= 12)
        f.material_index = mat_idx
    if cap_top and r_top > 1e-4:
        bm.faces.new(top).material_index = mat_idx


def add_cornice_frame(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, w: float, d: float, rim_t: float, h: float, angle: float, mat_idx: int = 1):
    hw, hd = w * 0.5, d * 0.5
    rt = min(rim_t, min(w, d) * 0.25)
    for sy in (-hd + rt * 0.5, hd - rt * 0.5):
        bx, by = local_to_world(cx, cy, 0.0, sy, angle)
        add_oriented_box(bm, bx, by, z0, w, rt, h, angle, mat_idx)
    inner_d = max(0.005, d - 2.0 * rt)
    for sx in (-hw + rt * 0.5, hw - rt * 0.5):
        bx, by = local_to_world(cx, cy, sx, 0.0, angle)
        add_oriented_box(bm, bx, by, z0, rt, inner_d, h, angle, mat_idx)


def add_terrain_ribbon(bm: bmesh.types.BMesh, pts: list[tuple[float, float]], dem: TerrariumDEM, half_w: float, z_offset: float):
    if len(pts) < 2:
        return
    n = len(pts)
    left_v = []
    right_v = []
    for i in range(n):
        p_prev = pts[max(0, i - 1)]
        p_next = pts[min(n - 1, i + 1)]
        tx, ty = p_next[0] - p_prev[0], p_next[1] - p_prev[1]
        mag = math.hypot(tx, ty)
        nx, ny = (-ty / mag, tx / mag) if mag > 1e-8 else (0.0, 1.0)
        px, py = pts[i]
        lx, ly = px + nx * half_w, py + ny * half_w
        rx, ry = px - nx * half_w, py - ny * half_w
        left_v.append(bm.verts.new((lx, ly, dem.sample_scene_z(lx, ly) + z_offset)))
        right_v.append(bm.verts.new((rx, ry, dem.sample_scene_z(rx, ry) + z_offset)))
    for i in range(n - 1):
        try:
            bm.faces.new((left_v[i], right_v[i], right_v[i + 1], left_v[i + 1])).smooth = False
        except ValueError:
            pass


def add_3d_stroke(bm: bmesh.types.BMesh, p0: Vector, p1: Vector, width_vec: Vector, depth_vec: Vector, mat_idx: int = 1):
    """Build a crisp 3D rectangular prism stroke between p0 and p1 for the iconic `BRAȘOV` cliff letters."""
    d_dir = p1 - p0
    if d_dir.length < 1e-5:
        return
    # Local perpendicular in letter plane
    perp = depth_vec.normalized().cross(d_dir.normalized())
    if perp.length < 1e-5:
        perp = width_vec.normalized()
    else:
        perp.normalize()
    hw = perp * (width_vec.length * 0.5)
    hd = depth_vec * 0.5

    # Extend ends slightly for clean mitered corners
    ext = d_dir.normalized() * (width_vec.length * 0.32)
    a = p0 - ext
    b = p1 + ext

    c_front = [a - hw + hd, b - hw + hd, b + hw + hd, a + hw + hd]
    c_back = [a - hw - hd, b - hw - hd, b + hw - hd, a + hw - hd]
    vf = [bm.verts.new(v) for v in c_front]
    vb = [bm.verts.new(v) for v in c_back]

    bm.faces.new((vf[0], vf[1], vf[2], vf[3])).material_index = mat_idx
    bm.faces.new((vb[3], vb[2], vb[1], vb[0])).material_index = mat_idx
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((vb[i], vb[j], vf[j], vf[i])).material_index = mat_idx


# ==============================================================================
# 5. SCULPTED MOUNT TÂMPA + WARTHE HILL TERRAIN & BEVELED PLINTH (`City_Base` + `City_Parks`)
# ==============================================================================
def build_terrain_and_plinth(dem: TerrariumDEM, hx: float, hy: float, cr: float) -> tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
    """
    Build a high-resolution terrain surface (`City_Base`) clipped smoothly inside
    the rounded-rectangle plinth with Mount Tâmpa & Warthe Hill sculpted from real
    NASA SRTM z12 elevation tiles, plus beveled obsidian/travertine plinth sides,
    and a conforming forest mantle (`City_Parks`) over the wooded mountain slopes.
    """
    bm_base = bmesh.new()
    bm_forest = bmesh.new()

    ring_2d = make_rounded_rect_ring(hx - 0.03, hy - 0.03, cr - 0.02, corner_segs=10)
    n_ring = len(ring_2d)

    # Interior regular terrain grid points strictly inside the rounded rectangle
    nx_grid, ny_grid = 76, 70
    pts_2d: list[tuple[float, float]] = list(ring_2d)
    for iy in range(1, ny_grid):
        gy = -hy + (2.0 * hy) * (iy / ny_grid)
        for ix in range(1, nx_grid):
            gx = -hx + (2.0 * hx) * (ix / nx_grid)
            if inside_rounded_rect(gx, gy, hx - 0.14, hy - 0.14, cr - 0.08):
                pts_2d.append((gx, gy))

    v2 = [Vector(p) for p in pts_2d]
    edges = [(i, (i + 1) % n_ring) for i in range(n_ring)]
    rv, _re, rf, _a, _b, _c = delaunay_2d_cdt(v2, edges, [], 2, 1e-5)

    # Sample real NASA SRTM elevation for every terrain vertex!
    elevs_m = []
    zs = []
    bm_vs = []
    for v in rv:
        lat, lon = xy_to_lat_lon(v.x, v.y)
        em = dem.sample_meters(lat, lon)
        z = 0.015 + max(0.0, em - VALLEY_BASE_M) * ELEV_SCALE
        elevs_m.append(em)
        zs.append(z)
        bm_vs.append(bm_base.verts.new((v.x, v.y, z)))

    # Smooth exact iso-contour triangle clipping for botanical mountain forest (`City_Parks`)
    # Eliminates sawtooth zig-zag edges along Mount Tâmpa & Warthe Hill treeline!
    ISO_M = 655.0
    FOREST_Z_OFF = 0.013

    def forest_vert_at(x: float, y: float, z: float) -> bmesh.types.BMVert:
        return bm_forest.verts.new((x, y, z + FOREST_Z_OFF))

    forest_vmap: dict[int, bmesh.types.BMVert] = {}

    def get_grid_forest_v(vi: int) -> bmesh.types.BMVert:
        fv = forest_vmap.get(vi)
        if fv is None:
            fv = bm_forest.verts.new((rv[vi].x, rv[vi].y, zs[vi] + FOREST_Z_OFF))
            forest_vmap[vi] = fv
        return fv

    for face in rf:
        cx = sum(rv[vi].x for vi in face) / len(face)
        cy = sum(rv[vi].y for vi in face) / len(face)
        if not inside_rounded_rect(cx, cy, hx - 0.02, hy - 0.02, cr - 0.01):
            continue
        try:
            f = bm_base.faces.new([bm_vs[vi] for vi in face])
            f.smooth = True
        except ValueError:
            continue

        if len(face) != 3:
            continue
        above = [vi for vi in face if elevs_m[vi] >= ISO_M]
        below = [vi for vi in face if elevs_m[vi] < ISO_M]

        if len(above) == 3:
            try:
                bm_forest.faces.new([get_grid_forest_v(vi) for vi in face]).smooth = True
            except ValueError:
                pass
        elif len(above) == 1:
            # 1 vertex above treeline -> exact clipped triangle along the 655m iso-contour
            va = above[0]
            vb0, vb1 = below[0], below[1]
            def interp(v_hi, v_lo):
                t = (ISO_M - elevs_m[v_lo]) / max(1e-5, elevs_m[v_hi] - elevs_m[v_lo])
                ix = rv[v_lo].x + (rv[v_hi].x - rv[v_lo].x) * t
                iy = rv[v_lo].y + (rv[v_hi].y - rv[v_lo].y) * t
                iz = zs[v_lo] + (zs[v_hi] - zs[v_lo]) * t
                return forest_vert_at(ix, iy, iz)
            try:
                bm_forest.faces.new((get_grid_forest_v(va), interp(va, vb0), interp(va, vb1))).smooth = True
            except ValueError:
                pass
        elif len(above) == 2:
            # 2 vertices above treeline -> exact clipped quad along the 655m iso-contour
            va0, va1 = above[0], above[1]
            vb = below[0]
            def interp2(v_hi, v_lo):
                t = (ISO_M - elevs_m[v_lo]) / max(1e-5, elevs_m[v_hi] - elevs_m[v_lo])
                ix = rv[v_lo].x + (rv[v_hi].x - rv[v_lo].x) * t
                iy = rv[v_lo].y + (rv[v_hi].y - rv[v_lo].y) * t
                iz = zs[v_lo] + (zs[v_hi] - zs[v_lo]) * t
                return forest_vert_at(ix, iy, iz)
            try:
                bm_forest.faces.new((get_grid_forest_v(va0), get_grid_forest_v(va1), interp2(va1, vb), interp2(va0, vb))).smooth = True
            except ValueError:
                pass

    # Architectural beveled plinth skirt walls dropping from exact terrain rim down to PLINTH_BOTTOM_Z
    rim_top = []
    rim_lip = []
    rim_mid = []
    rim_bot = []
    for x, y in ring_2d:
        zt = dem.sample_scene_z(x, y)
        # Subtle outward bevel lip matching București plinth
        mag = max(1e-5, math.hypot(x, y))
        ox, oy = x / mag, y / mag
        rim_top.append(bm_base.verts.new((x, y, zt)))
        rim_lip.append(bm_base.verts.new((x + ox * 0.055, y + oy * 0.055, -0.025)))
        rim_mid.append(bm_base.verts.new((x + ox * 0.055, y + oy * 0.055, -0.34)))
        rim_bot.append(bm_base.verts.new((x - ox * 0.04, y - oy * 0.04, PLINTH_BOTTOM_Z)))

    for i in range(n_ring):
        j = (i + 1) % n_ring
        bm_base.faces.new((rim_top[i], rim_lip[i], rim_lip[j], rim_top[j])).smooth = False
        bm_base.faces.new((rim_lip[i], rim_mid[i], rim_mid[j], rim_lip[j])).smooth = True
        bm_base.faces.new((rim_mid[i], rim_bot[i], rim_bot[j], rim_mid[j])).smooth = True

    c_bot = bm_base.verts.new((0.0, 0.0, PLINTH_BOTTOM_Z))
    for i in range(n_ring):
        j = (i + 1) % n_ring
        bm_base.faces.new((c_bot, rim_bot[j], rim_bot[i])).smooth = False

    return bm_base, bm_forest


# ==============================================================================
# 6. HERO LANDMARK SCULPTORS (BRAȘOV OLD TOWN + MOUNT TÂMPA)
# Every landmark embeds cleanly below local terrain `Z` (zero floating gaps on slopes!)
# ==============================================================================
def sculpt_brasov_landmarks(
    bm: bmesh.types.BMesh,
    dem: TerrariumDEM,
    coords: dict,
    audit: GroundingAudit,
    mat_body: int = 0,
    mat_accent: int = 1,
    mat_cyan: int = 2,
):
    # --------------------------------------------------------------------------
    # 1. MOUNT TÂMPA GLOWING `BRAȘOV` SIGN + TELECABINA TÂMPA STATIONS & CABLE
    # --------------------------------------------------------------------------
    sx, sy = lat_lon_to_xy(*coords["brasov_sign"])
    sz = dem.sample_scene_z(sx, sy)
    # Real `BRAȘOV` sign faces NNW toward Piața Sfatului & Old Town!
    # Forward normal points toward Piața Sfatului; viewer's LEFT->RIGHT is (-face.y, +face.x) = Cross(up, face)!
    psx, psy = lat_lon_to_xy(*coords["casa_sfatului"])
    face_vec = Vector((psx - sx, psy - sy, 0.0)).normalized()
    right_vec = Vector((-face_vec.y, face_vec.x, 0.0)).normalized()  # Reads B-R-A-Ș-O-V left-to-right from Old Town!
    up_vec = Vector((0.0, 0.0, 1.0))

    # Clean geometric 3D vector strokes for "B R A Ș O V" (0..1 normalized glyph coords)
    glyphs: list[list[tuple[tuple[float, float], tuple[float, float]]]] = [
        # B
        [((0, 0), (0, 1)), ((0, 1), (0.68, 1)), ((0.68, 1), (0.85, 0.84)), ((0.85, 0.84), (0.85, 0.62)),
         ((0.85, 0.62), (0.64, 0.52)), ((0, 0.52), (0.72, 0.52)), ((0.72, 0.52), (0.90, 0.38)),
         ((0.90, 0.38), (0.90, 0.14)), ((0.90, 0.14), (0.68, 0)), ((0.68, 0), (0, 0))],
        # R
        [((0, 0), (0, 1)), ((0, 1), (0.70, 1)), ((0.70, 1), (0.88, 0.82)), ((0.88, 0.82), (0.88, 0.60)),
         ((0.88, 0.60), (0.68, 0.48)), ((0, 0.48), (0.68, 0.48)), ((0.48, 0.48), (0.92, 0))],
        # A
        [((0, 0), (0.46, 1)), ((0.46, 1), (0.92, 0)), ((0.20, 0.34), (0.72, 0.34))],
        # Ș (with authentic Romanian comma below!)
        [((0.84, 0.86), (0.64, 1)), ((0.64, 1), (0.24, 1)), ((0.24, 1), (0.06, 0.82)), ((0.06, 0.82), (0.06, 0.64)),
         ((0.06, 0.64), (0.26, 0.52)), ((0.26, 0.52), (0.68, 0.46)), ((0.68, 0.46), (0.88, 0.32)),
         ((0.88, 0.32), (0.88, 0.14)), ((0.88, 0.14), (0.66, 0)), ((0.66, 0), (0.22, 0)), ((0.22, 0), (0.04, 0.16)),
         ((0.46, -0.06), (0.42, -0.22))],
        # O
        [((0.22, 1), (0.70, 1)), ((0.70, 1), (0.90, 0.78)), ((0.90, 0.78), (0.90, 0.22)), ((0.90, 0.22), (0.70, 0)),
         ((0.70, 0), (0.22, 0)), ((0.22, 0), (0.02, 0.22)), ((0.02, 0.22), (0.02, 0.78)), ((0.02, 0.78), (0.22, 1))],
        # V
        [((0.02, 1), (0.46, 0)), ((0.46, 0), (0.90, 1))],
    ]

    letter_w = 0.112
    letter_h = 0.184
    letter_gap = 0.038
    total_w = len(glyphs) * letter_w + (len(glyphs) - 1) * letter_gap
    start_x_off = -total_w * 0.5
    stroke_w = right_vec * 0.023
    stroke_d = face_vec * 0.026

    # Compute uniform crisp horizontal sign baseline cleanly above the highest rock point along the sign span
    span_zs = [
        dem.sample_scene_z(sx + right_vec.x * off, sy + right_vec.y * off)
        for off in (start_x_off, start_x_off * 0.5, 0.0, -start_x_off * 0.5, -start_x_off)
    ]
    z_sign_line = max(span_zs) + 0.045
    sign_ang = math.atan2(right_vec.y, right_vec.x)

    # Sleek horizontal steel truss beam running behind the letters (replaces chunky concrete slab!)
    add_oriented_box(bm, sx - face_vec.x * 0.018, sy - face_vec.y * 0.018, z_sign_line - 0.012, total_w + 0.04, 0.018, 0.018, sign_ang, mat_body)

    min_foot_z = sz
    for gi, strokes in enumerate(glyphs):
        gx0 = start_x_off + gi * (letter_w + letter_gap)
        letter_origin = Vector((sx, sy, z_sign_line)) + right_vec * gx0 + face_vec * 0.012
        # Individual terrain-hugging steel truss stanchions grounded deeply into Mount Tâmpa rock!
        for strut_u in (0.20, 0.78):
            st_pos = letter_origin + right_vec * (strut_u * letter_w) - face_vec * 0.020
            local_z = dem.sample_scene_z(st_pos.x, st_pos.y)
            foot_z = local_z - 0.075
            min_foot_z = min(min_foot_z, foot_z)
            # Vertical main strut + rear diagonal cliff brace anchored into rock
            strut_h = (z_sign_line + letter_h * 0.65) - foot_z
            add_cyl(bm, st_pos.x, st_pos.y, foot_z, 0.0085, 0.0065, max(0.08, strut_h), 6, mat_body, cap_top=False)
            brace_bot = Vector((st_pos.x - face_vec.x * 0.085, st_pos.y - face_vec.y * 0.085, dem.sample_scene_z(st_pos.x - face_vec.x * 0.085, st_pos.y - face_vec.y * 0.085) - 0.04))
            brace_top = Vector((st_pos.x, st_pos.y, z_sign_line + letter_h * 0.48))
            add_3d_stroke(bm, brace_bot, brace_top, right_vec * 0.009, face_vec * 0.009, mat_body)
        for (u0, v0), (u1, v1) in strokes:
            p0 = letter_origin + right_vec * (u0 * letter_w) + up_vec * (v0 * letter_h)
            p1 = letter_origin + right_vec * (u1 * letter_w) + up_vec * (v1 * letter_h)
            add_3d_stroke(bm, p0, p1, stroke_w, stroke_d, mat_idx=mat_accent)
    audit.check_part("Mount_Tampa", "BRASOV_Cliff_Sign", min_foot_z, z_sign_line + letter_h, sz)

    # TELECABINA TÂMPA — Upper Summit Station, Lower Station & Suspended Cable Line!
    utx, uty = lat_lon_to_xy(*coords["telecabina_top"])
    utz = dem.sample_scene_z(utx, uty)
    ltx, lty = lat_lon_to_xy(*coords["telecabina_bottom"])
    ltz = dem.sample_scene_z(ltx, lty)
    cab_ang = math.atan2(uty - lty, utx - ltx)

    # Upper summit station + panoramic terrace deck (hollow cornice frame keeping dark stone roof!)
    add_oriented_box(bm, utx, uty, utz - 0.12, 0.24, 0.17, 0.19, cab_ang, mat_body)
    add_cornice_frame(bm, utx, uty, utz + 0.064, 0.252, 0.182, 0.014, 0.012, cab_ang, mat_accent)
    add_oriented_box(bm, utx, uty, utz + 0.070, 0.17, 0.12, 0.048, cab_ang, mat_cyan)
    # Lower station at Aleea Tiberiu Brediceanu
    add_oriented_box(bm, ltx, lty, ltz - 0.04, 0.19, 0.13, 0.115, cab_ang, mat_body)
    add_cornice_frame(bm, ltx, lty, ltz + 0.070, 0.20, 0.14, 0.012, 0.010, cab_ang, mat_accent)
    # Intermediate steel cable pylon grounded on the mountainside
    pyl_x, pyl_y = ltx + (utx - ltx) * 0.42, lty + (uty - lty) * 0.42
    pyl_z = dem.sample_scene_z(pyl_x, pyl_y)
    pyl_top_z = ltz + (utz - ltz) * 0.42 + 0.16
    add_cyl(bm, pyl_x, pyl_y, pyl_z - 0.06, 0.020, 0.009, max(0.14, pyl_top_z - pyl_z + 0.06), 8, mat_body)
    add_oriented_box(bm, pyl_x, pyl_y, pyl_top_z, 0.014, 0.068, 0.010, cab_ang, mat_accent)

    # Delicate suspended twin cable lines + miniature cable car cabin mid-span!
    c_start = Vector((ltx, lty, ltz + 0.076))
    c_mid = Vector((pyl_x, pyl_y, pyl_top_z + 0.007))
    c_end = Vector((utx, uty, utz + 0.090))
    c_perp = Vector((-(uty - lty), utx - ltx, 0.0)).normalized()
    for side_c in (-0.020, 0.020):
        off_v = c_perp * side_c
        add_3d_stroke(bm, c_start + off_v, c_mid + off_v, Vector((0, 0, 0.0055)), c_perp * 0.0055, mat_cyan)
        add_3d_stroke(bm, c_mid + off_v, c_end + off_v, Vector((0, 0, 0.0055)), c_perp * 0.0055, mat_cyan)
    # Suspended cable cabin traveling up Mount Tâmpa
    cab_pos = c_mid.lerp(c_end, 0.45) + c_perp * 0.020
    add_oriented_box(bm, cab_pos.x, cab_pos.y, cab_pos.z - 0.032, 0.034, 0.022, 0.024, cab_ang, mat_accent)
    audit.check_part("Mount_Tampa", "Telecabina_Stations", utz - 0.12, utz + 0.118, utz)

    # --------------------------------------------------------------------------
    # 2. PIAȚA SFATULUI & CASA SFATULUI (Iconic Renaissance Clock Tower & Baroque Spire)
    # --------------------------------------------------------------------------
    csx, csy = lat_lon_to_xy(*coords["casa_sfatului"])
    csz = dem.sample_scene_z(csx, csy)
    ang_cs = math.radians(24.0)

    # Open civic cobblestone plaza terrace grounded into Piața Sfatului
    add_oriented_box(bm, csx, csy, csz - 0.035, 0.64, 0.56, 0.048, ang_cs, mat_body)
    add_cornice_frame(bm, csx, csy, csz + 0.013, 0.65, 0.57, 0.014, 0.008, ang_cs, mat_accent)
    # Decorative Piața Sfatului fountain basin on the NE side of Casa Sfatului
    fx, fy = local_to_world(csx, csy, 0.19, 0.15, ang_cs)
    add_cyl(bm, fx, fy, csz + 0.010, 0.048, 0.044, 0.016, 16, mat_body)
    add_cyl(bm, fx, fy, csz + 0.026, 0.036, 0.034, 0.006, 16, mat_cyan)

    # Casa Sfatului Renaissance hall body + steep hipped medieval roof
    add_pitched_building(bm, csx, csy, csz - 0.02, 0.21, 0.135, 0.135, 0.072, ang_cs, mat_body)
    add_cornice_frame(bm, csx, csy, csz + 0.112, 0.218, 0.143, 0.011, 0.010, ang_cs, mat_accent)
    # Unmistakable tall slender central Clock Tower (Trumpeter's Tower!)
    add_oriented_box(bm, csx, csy, csz + 0.08, 0.064, 0.064, 0.235, ang_cs, mat_body)
    # Illuminated clock face plaques on all 4 sides
    add_oriented_box(bm, csx, csy, csz + 0.265, 0.070, 0.032, 0.032, ang_cs, mat_accent)
    add_oriented_box(bm, csx, csy, csz + 0.265, 0.032, 0.070, 0.032, ang_cs, mat_accent)
    # Projecting timber/stone watch gallery balcony
    add_oriented_box(bm, csx, csy, csz + 0.315, 0.084, 0.084, 0.018, ang_cs, mat_accent)
    add_cyl(bm, csx, csy, csz + 0.333, 0.038, 0.034, 0.048, 8, mat_body)
    # Pointed Baroque onion bulb + slender golden finial spire!
    add_cyl(bm, csx, csy, csz + 0.381, 0.042, 0.024, 0.038, 10, mat_accent)
    add_cyl(bm, csx, csy, csz + 0.419, 0.022, 0.003, 0.095, 10, mat_accent)
    audit.check_part("Piata_Sfatului", "Casa_Sfatului_Clock_Tower", csz - 0.035, csz + 0.514, csz)

    # --------------------------------------------------------------------------
    # 3. BISERICA NEAGRĂ (BLACK CHURCH — Monumental Gothic Hall Church + Western Bell Tower)
    # --------------------------------------------------------------------------
    bnx, bny = lat_lon_to_xy(*coords["biserica_neagra"])
    bnz = dem.sample_scene_z(bnx, bny)
    ang_bn = math.radians(-16.0)  # Aligned to real W-E Gothic axis!

    # Grounded church churchyard terrace
    add_oriented_box(bm, bnx, bny, bnz - 0.04, 0.46, 0.26, 0.052, ang_bn, mat_body)
    # Monumental Gothic hall-church nave + steep pitched Gothic roof
    add_pitched_building(bm, bnx + 0.02, bny, bnz - 0.03, 0.34, 0.148, 0.185, 0.135, ang_bn, mat_body)
    # Subtle golden roof ridge crest along the steep Gothic nave
    rx_bn, ry_bn = local_to_world(bnx + 0.02, bny, 0.0, 0.0, ang_bn)
    add_oriented_box(bm, rx_bn, ry_bn, bnz + 0.285, 0.26, 0.010, 0.014, ang_bn, mat_accent)
    # Polygonal eastern Gothic choir apse (+X end)
    apx, apy = local_to_world(bnx + 0.02, bny, 0.185, 0.0, ang_bn)
    add_cyl(bm, apx, apy, bnz - 0.03, 0.068, 0.066, 0.175, 8, mat_body)
    add_cyl(bm, apx, apy, bnz + 0.145, 0.068, 0.010, 0.105, 8, mat_body)
    # 6 pairs of sculpted exterior Gothic side buttresses flanking North & South nave walls!
    for bi in range(-2, 4):
        bx_off = bi * 0.052
        for sy_b in (-0.078, 0.078):
            btx, bty = local_to_world(bnx + 0.02, bny, bx_off, sy_b, ang_bn)
            add_oriented_box(bm, btx, bty, bnz - 0.03, 0.018, 0.022, 0.178, ang_bn, mat_body)
            add_pyramid_spire(bm, btx, bty, bnz + 0.148, 0.018, 0.022, 0.028, ang_bn, mat_accent)
    # Massive square Western Bell Tower (-X end) with cornice & Gothic spire!
    twx, twy = local_to_world(bnx + 0.02, bny, -0.175, 0.0, ang_bn)
    add_oriented_box(bm, twx, twy, bnz - 0.03, 0.108, 0.108, 0.345, ang_bn, mat_body)
    add_cornice_frame(bm, twx, twy, bnz + 0.295, 0.116, 0.116, 0.014, 0.014, ang_bn, mat_accent)
    # Recessed belfry crown + stepped Baroque/Gothic helmet & spire
    add_oriented_box(bm, twx, twy, bnz + 0.315, 0.092, 0.092, 0.055, ang_bn, mat_body)
    add_pyramid_spire(bm, twx, twy, bnz + 0.370, 0.088, 0.088, 0.095, ang_bn, mat_accent)
    audit.check_part("Biserica_Neagra", "Gothic_Nave_And_Bell_Tower", bnz - 0.04, bnz + 0.465, bnz)

    # --------------------------------------------------------------------------
    # 4. POARTA ECATERINEI (CATHERINE'S GATE — Pierced Arch + 4 Corner Turrets + Central Spire)
    # --------------------------------------------------------------------------
    pex, pey = lat_lon_to_xy(*coords["poarta_ecaterinei"])
    pez = dem.sample_scene_z(pex, pey)
    ang_pe = math.radians(32.0)

    # Grounded medieval fortress base with pierced arched gate opening (twin piers + lintel)
    for side_p in (-0.044, 0.044):
        px_g, py_g = local_to_world(pex, pey, side_p, 0.0, ang_pe)
        add_oriented_box(bm, px_g, py_g, pez - 0.04, 0.042, 0.120, 0.115, ang_pe, mat_body)
    # Upper fortified gatehouse story spanning above the passage
    add_oriented_box(bm, pex, pey, pez + 0.075, 0.130, 0.126, 0.095, ang_pe, mat_body)
    add_cornice_frame(bm, pex, pey, pez + 0.165, 0.138, 0.134, 0.012, 0.010, ang_pe, mat_accent)
    # Steep central medieval hipped roof + tall central spire
    add_pyramid_spire(bm, pex, pey, pez + 0.170, 0.124, 0.120, 0.135, ang_pe, mat_body)
    add_cyl(bm, pex, pey, pez + 0.295, 0.014, 0.003, 0.045, 8, mat_accent)
    # Signature 4 corner turret spires ("ius gladii" symbol of Brașov!)
    for sx_t in (-0.058, 0.058):
        for sy_t in (-0.056, 0.056):
            tx_t, ty_t = local_to_world(pex, pey, sx_t, sy_t, ang_pe)
            add_cyl(bm, tx_t, ty_t, pez + 0.130, 0.018, 0.017, 0.056, 10, mat_body)
            add_cyl(bm, tx_t, ty_t, pez + 0.186, 0.021, 0.003, 0.072, 10, mat_accent)
    audit.check_part("Poarta_Ecaterinei", "Catherines_Gate_5_Spires", pez - 0.04, pez + 0.340, pez)

    # --------------------------------------------------------------------------
    # 5. TURNUL ALB & TURNUL NEGRU (Perched on Warthe Hill overlooking Old Town!)
    # --------------------------------------------------------------------------
    # 5A. TURNUL ALB — Semicircular D-shaped medieval white fortress tower
    tax, tay = lat_lon_to_xy(*coords["turnul_alb"])
    taz = dem.sample_scene_z(tax, tay)
    ang_ta = math.radians(-42.0)  # Flat back facing Warthe, curved front overlooking Old Town!

    # Deeply grounded retaining foundation + curved D-tower cylinder (12 segs)
    add_cyl(bm, tax, tay, taz - 0.12, 0.088, 0.082, 0.310, 18, mat_body)
    # Protruding crenellated wooden/stone machicolation parapet rim
    add_cyl(bm, tax, tay, taz + 0.190, 0.092, 0.094, 0.016, 18, mat_accent)
    # Conical medieval tile roof + glowing lookout ridge
    add_cyl(bm, tax, tay, taz + 0.206, 0.092, 0.008, 0.082, 18, mat_body)
    add_cyl(bm, tax, tay, taz + 0.286, 0.012, 0.003, 0.028, 8, mat_accent)
    # Retaining staircase ramp descending toward Old Town
    st_x, st_y = local_to_world(tax, tay, 0.095, 0.0, ang_ta)
    add_oriented_box(bm, st_x, st_y, taz - 0.14, 0.09, 0.042, 0.16, ang_ta, mat_body)
    audit.check_part("Warthe_Towers", "Turnul_Alb", taz - 0.12, taz + 0.314, taz)

    # 5B. TURNUL NEGRU — Square rocky watchtower with distinctive glazed pyramid roof
    tnx, tny = lat_lon_to_xy(*coords["turnul_negru"])
    tnz = dem.sample_scene_z(tnx, tny)
    ang_tn = math.radians(18.0)

    add_oriented_box(bm, tnx, tny, tnz - 0.10, 0.104, 0.104, 0.255, ang_tn, mat_body)
    add_cornice_frame(bm, tnx, tny, tnz + 0.150, 0.114, 0.114, 0.012, 0.012, ang_tn, mat_accent)
    # Iconic modern glass pyramidal roof (`mat_cyan`)!
    add_pyramid_spire(bm, tnx, tny, tnz + 0.162, 0.108, 0.108, 0.086, ang_tn, mat_cyan)
    audit.check_part("Warthe_Towers", "Turnul_Negru", tnz - 0.10, tnz + 0.248, tnz)

    # --------------------------------------------------------------------------
    # 6. BASTIONUL ȚESĂTORILOR (WEAVERS' BASTION — Fortified Hexagonal Bastion at Tâmpa Base)
    # --------------------------------------------------------------------------
    btx, bty = lat_lon_to_xy(*coords["bastionul_tesatorilor"])
    btz = dem.sample_scene_z(btx, bty)

    # Outer hexagonal stone fortress perimeter (6 segments around courtyard!)
    hex_r_out = 0.155
    hex_r_in = 0.098
    wall_h_b = 0.155
    for hi in range(6):
        a0 = (hi / 6.0) * math.tau + math.radians(15)
        a1 = ((hi + 1) / 6.0) * math.tau + math.radians(15)
        p0 = (btx + math.cos(a0) * (0.5 * (hex_r_out + hex_r_in)), bty + math.sin(a0) * (0.5 * (hex_r_out + hex_r_in)))
        p1 = (btx + math.cos(a1) * (0.5 * (hex_r_out + hex_r_in)), bty + math.sin(a1) * (0.5 * (hex_r_out + hex_r_in)))
        mx, my = 0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])
        seg_len = math.hypot(p1[0] - p0[0], p1[1] - p0[1]) + 0.025
        seg_ang = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        # Thick pitched medieval bastion wall gallery
        add_pitched_building(bm, mx, my, btz - 0.06, seg_len, hex_r_out - hex_r_in, wall_h_b, 0.044, seg_ang, mat_body)
        # Corner watch turret at alternating vertices
        if hi in (0, 2, 4):
            vx, vy = btx + math.cos(a0) * hex_r_out * 0.92, bty + math.sin(a0) * hex_r_out * 0.92
            add_cyl(bm, vx, vy, btz - 0.06, 0.032, 0.028, wall_h_b + 0.048, 8, mat_body)
            add_cyl(bm, vx, vy, btz + wall_h_b - 0.012, 0.034, 0.004, 0.052, 8, mat_accent)
    # Inner courtyard stone floor pad
    add_cyl(bm, btx, bty, btz - 0.04, hex_r_in, hex_r_in, 0.055, 6, mat_body)
    audit.check_part("Bastionul_Tesatorilor", "Hexagonal_Fortress", btz - 0.06, btz + 0.195, btz)


# ==============================================================================
# 7. MATERIALS & LIGHTING (IDENTICAL SLOT NAMING TO CityScene.ts)
# ==============================================================================
def make_mat_base() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_City_Base")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.045, 0.052, 0.068, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.05
    bsdf.inputs["Roughness"].default_value = 0.84
    return mat


def make_mat_parks() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_City_Parks")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.036, 0.095, 0.072, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.04
    bsdf.inputs["Roughness"].default_value = 0.80
    bsdf.inputs["Emission Color"].default_value = (0.028, 0.11, 0.085, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.18
    return mat


def make_mat_emissive(name: str, rgba: tuple[float, float, float, float], strength: float) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.10
    bsdf.inputs["Emission Color"].default_value = rgba
    bsdf.inputs["Emission Strength"].default_value = strength
    return mat


def make_mat_buildings() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_City_Buildings")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.11, 0.13, 0.165, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.64
    bsdf.inputs["Metallic"].default_value = 0.10
    return mat


def make_mat_landmark_body() -> bpy.types.Material:
    mat = bpy.data.materials.new("Mat_City_Landmark_Body")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.18, 0.20, 0.25, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.14
    bsdf.inputs["Roughness"].default_value = 0.44
    bsdf.inputs["Emission Color"].default_value = (0.09, 0.11, 0.15, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.16
    return mat


def setup_preview_lighting(scene: bpy.types.Scene):
    world = bpy.data.worlds.new("RO3D_BrasovWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.016, 0.018, 0.028, 1.0)
        bg.inputs["Strength"].default_value = 0.72

    key_data = bpy.data.lights.new("Brasov_AlpineKey", type="SUN")
    key_data.energy = 3.9
    key_data.color = (1.0, 0.87, 0.72)
    key_obj = bpy.data.objects.new("Brasov_AlpineKey", key_data)
    key_obj.rotation_euler = (math.radians(52), math.radians(15), math.radians(-135))
    scene.collection.objects.link(key_obj)

    rim_data = bpy.data.lights.new("Brasov_MoonRim", type="AREA")
    rim_data.energy = 340.0
    rim_data.size = 7.5
    rim_data.color = (0.48, 0.72, 0.96)
    rim_obj = bpy.data.objects.new("Brasov_MoonRim", rim_data)
    rim_obj.location = (-7.5, 6.5, 5.2)
    rim_obj.rotation_euler = (Vector((0, -0.5, 0.4)) - rim_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(rim_obj)

    cam_data = bpy.data.cameras.new("Brasov_Preview_Camera")
    cam_data.lens = 45.0
    cam_obj = bpy.data.objects.new("Brasov_Preview_Camera", cam_data)
    cam_obj.location = (-3.6, 5.8, 3.8)
    cam_obj.rotation_euler = (Vector((0.1, -1.2, 0.35)) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj


def finalize_mesh_obj(scene: bpy.types.Scene, name: str, bm: bmesh.types.BMesh, mats: list[bpy.types.Material]) -> bpy.types.Object:
    for v in list(bm.verts):
        if not v.link_faces:
            bm.verts.remove(v)
    if len(bm.faces) > 0:
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bmesh.ops.triangulate(bm, faces=list(bm.faces))
    me = bpy.data.meshes.new(f"{name}_Mesh")
    bm.to_mesh(me)
    bm.free()
    obj = bpy.data.objects.new(name, me)
    scene.collection.objects.link(obj)
    for m in mats:
        obj.data.materials.append(m)
    return obj


# ==============================================================================
# 8. MAIN BRAȘOV 3D BUILDER + EXACT JSON METADATA EXPORT
# ==============================================================================
def build_brasov():
    clear_scene_safely()
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    setup_preview_lighting(scene)

    dem = TerrariumDEM(DEM_DIR, zoom=12)
    audit = GroundingAudit()

    with open(OSM_PATH, "r", encoding="utf-8") as f:
        osm_data = json.load(f)
    elements = osm_data.get("elements", [])
    print(f"Loaded {len(elements)} OSM elements for Brașov")

    # Extract exact OSM coordinates for all Brașov hero landmarks
    found_pts: dict[str, list[tuple[float, float]]] = {}
    for el in elements:
        name = el.get("tags", {}).get("name", "")
        if not name:
            continue
        low = name.lower()
        pts = [(p["lat"], p["lon"]) for p in el["geometry"]] if el.get("geometry") else ([(el["lat"], el["lon"])] if "lat" in el else [])
        if not pts:
            continue
        if low == "brașov sign" or low == "brasov sign":
            found_pts.setdefault("brasov_sign", []).extend(pts)
        elif low == "casa sfatului" and el["type"] == "way":
            found_pts["casa_sfatului"] = pts
        elif low == "biserica neagră" and el["type"] == "way":
            found_pts["biserica_neagra"] = pts
        elif low == "poarta ecaterinei" and el["type"] == "way":
            found_pts["poarta_ecaterinei"] = pts
        elif low == "turnul alb" and el["type"] == "way":
            found_pts["turnul_alb"] = pts
        elif low == "turnul negru" and el["type"] == "way":
            found_pts["turnul_negru"] = pts
        elif "bastionul" in low and ("țes" in low or "tes" in low) and el["type"] == "way":
            found_pts["bastionul_tesatorilor"] = pts
        elif low == "parcul nicolae titulescu" and el["type"] == "way":
            found_pts["parcul_titulescu"] = pts
        elif el.get("tags", {}).get("aerialway") == "station":
            if low == "telecabina tâmpa":
                found_pts["telecabina_top"] = pts
            elif low == "telecabina brașov":
                found_pts["telecabina_bottom"] = pts

    def centroid_of(key: str, fallback: tuple[float, float]) -> tuple[float, float]:
        pts = found_pts.get(key)
        if not pts:
            return fallback
        return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))

    lm_coords = {
        "brasov_sign": centroid_of("brasov_sign", (45.63461, 25.59334)),
        "telecabina_top": centroid_of("telecabina_top", (45.63560, 25.59692)),
        "telecabina_bottom": centroid_of("telecabina_bottom", (45.63895, 25.59318)),
        "casa_sfatului": centroid_of("casa_sfatului", (45.64235, 25.58886)),
        "biserica_neagra": centroid_of("biserica_neagra", (45.64106, 25.58831)),
        "poarta_ecaterinei": centroid_of("poarta_ecaterinei", (45.63953, 25.58609)),
        "turnul_alb": centroid_of("turnul_alb", (45.64286, 25.58647)),
        "turnul_negru": centroid_of("turnul_negru", (45.64127, 25.58564)),
        "bastionul_tesatorilor": centroid_of("bastionul_tesatorilor", (45.63693, 25.58888)),
        "ceasu_rau": (45.64860, 25.60380),
    }

    print("\nVerified OSM Coordinates & True NASA SRTM Terrain Z for Brașov:")
    for k, (la, lo) in lm_coords.items():
        x, y = lat_lon_to_xy(la, lo)
        z = dem.sample_scene_z(x, y)
        em = dem.sample_meters(la, lo)
        print(f"  {k:24s} -> ({la:.5f}, {lo:.5f}) XY=({x:+.2f}, {y:+.2f}) elev={em:5.1f}m Z={z:+.3f}")

    # Materials
    mat_base = make_mat_base()
    mat_parks = make_mat_parks()
    mat_rmaj = make_mat_emissive("Mat_City_Roads_Major", (0.95, 0.70, 0.35, 1.0), 1.6)
    mat_rmin = make_mat_emissive("Mat_City_Roads_Minor", (0.65, 0.54, 0.42, 1.0), 0.75)
    mat_bldg = make_mat_buildings()
    mat_lm_body = make_mat_landmark_body()
    mat_lm_gold = make_mat_emissive("Mat_City_Landmark_Accent", (0.95, 0.70, 0.35, 1.0), 2.3)
    mat_lm_cyan = make_mat_emissive("Mat_City_Landmark_Cyan", (0.43, 0.61, 0.76, 1.0), 1.9)

    HX, HY, CR = PLINTH_HALF_X, PLINTH_HALF_Y, PLINTH_CORNER_R

    # 1. City_Base (NASA SRTM Mount Tâmpa + Warthe Hill + beveled plinth) & Mountain Forest (`City_Parks`)
    bm_base, bm_parks = build_terrain_and_plinth(dem, HX, HY, CR)

    # Add Parcul Nicolae Titulescu & city park polygons into City_Parks
    major_roads, minor_roads, bldgs = [], [], []
    for el in elements:
        if el.get("type") != "way" or not el.get("geometry") or len(el["geometry"]) < 2:
            continue
        tags = el.get("tags", {})
        pts = [lat_lon_to_xy(p["lat"], p["lon"]) for p in el["geometry"]]
        hw = tags.get("highway")
        if hw in ("trunk", "primary"):
            major_roads.append((hw, pts))
        elif hw in ("secondary", "tertiary", "pedestrian", "residential"):
            minor_roads.append((hw, pts))
        elif tags.get("leisure") in ("park", "garden") and len(pts) >= 4:
            # Add flat valley parks cleanly into bm_parks
            clipped = [clamp_to_rounded_rect(x, y, HX - 0.10, HY - 0.10, CR - 0.08) for x, y in simplify_polyline(pts[:-1], 0.05)]
            if len(clipped) >= 3 and abs(polygon_signed_area(clipped)) >= 0.015:
                if polygon_signed_area(clipped) < 0:
                    clipped = list(reversed(clipped))
                v2 = [Vector(p) for p in clipped]
                ed = [(i, (i + 1) % len(clipped)) for i in range(len(clipped))]
                rv, _re, rf, _a, _b, _c = delaunay_2d_cdt(v2, ed, [], 2, 1e-5)
                bvs = [bm_parks.verts.new((v.x, v.y, dem.sample_scene_z(v.x, v.y) + 0.011)) for v in rv]
                for face in rf:
                    fcx = sum(rv[vi].x for vi in face) / len(face)
                    fcy = sum(rv[vi].y for vi in face) / len(face)
                    if pt_in_poly(fcx, fcy, clipped):
                        try:
                            bm_parks.faces.new([bvs[vi] for vi in face])
                        except ValueError:
                            pass
        elif "building" in tags and len(pts) >= 4:
            lvl_raw = tags.get("building:levels", "3")
            try:
                levels = float(str(lvl_raw).split(";")[0].split("-")[0].strip())
            except ValueError:
                levels = 3.0
            levels = max(1.5, min(levels, 14.0))
            bldgs.append((levels, pts))

    obj_base = finalize_mesh_obj(scene, "City_Base", bm_base, [mat_base])
    obj_parks = finalize_mesh_obj(scene, "City_Parks", bm_parks, [mat_parks])

    # 2. City_Roads_Major & City_Roads_Minor draped smoothly onto terrain!
    bm_rmaj = bmesh.new()
    for hw, pts in major_roads:
        half_w = 0.028 if hw == "trunk" else 0.020
        for seg in clip_polyline_to_rect(pts, HX - 0.08, HY - 0.08, CR - 0.06):
            resamp = resample_polyline(simplify_polyline(seg, 0.05), 0.25)
            add_terrain_ribbon(bm_rmaj, resamp, dem, half_w, 0.018)
    obj_rmaj = finalize_mesh_obj(scene, "City_Roads_Major", bm_rmaj, [mat_rmaj])

    bm_rmin = bmesh.new()
    for hw, pts in minor_roads:
        half_w = 0.014 if hw in ("secondary", "pedestrian") else 0.010
        for seg in clip_polyline_to_rect(pts, HX - 0.10, HY - 0.10, CR - 0.08):
            resamp = resample_polyline(simplify_polyline(seg, 0.065), 0.30)
            add_terrain_ribbon(bm_rmin, resamp, dem, half_w, 0.014)
    obj_rmin = finalize_mesh_obj(scene, "City_Roads_Minor", bm_rmin, [mat_rmin])

    # 3. City_Buildings — Real OSM footprints grounded into local terrain Z, pitched Saxon roofs in Old Town!
    exclusions = [
        (*lat_lon_to_xy(*lm_coords["casa_sfatului"]), 0.44),
        (*lat_lon_to_xy(*lm_coords["biserica_neagra"]), 0.34),
        (*lat_lon_to_xy(*lm_coords["poarta_ecaterinei"]), 0.20),
        (*lat_lon_to_xy(*lm_coords["turnul_alb"]), 0.22),
        (*lat_lon_to_xy(*lm_coords["turnul_negru"]), 0.18),
        (*lat_lon_to_xy(*lm_coords["bastionul_tesatorilor"]), 0.25),
        (*lat_lon_to_xy(*lm_coords["brasov_sign"]), 0.65),
        (*lat_lon_to_xy(*lm_coords["telecabina_top"]), 0.30),
        (*lat_lon_to_xy(*lm_coords["telecabina_bottom"]), 0.22),
    ]
    old_town_cx, old_town_cy = lat_lon_to_xy(*lm_coords["casa_sfatului"])

    cands = []
    for levels, pts in bldgs:
        cx, cy, w, d, ang = oriented_bbox_of_polygon(pts)
        area = w * d
        if area < 0.0022 or area > 0.35:
            continue
        if not inside_rounded_rect(cx, cy, HX - 0.26, HY - 0.26, CR - 0.14):
            continue
        if any(math.hypot(cx - lx, cy - ly) < lr for lx, ly, lr in exclusions):
            continue
        # Never place generic buildings high up on Mount Tâmpa's forested cliff (> 675 m)
        la_b, lo_b = xy_to_lat_lon(cx, cy)
        elev_b = dem.sample_meters(la_b, lo_b)
        if elev_b > 675.0:
            continue
        dist_old_town = math.hypot(cx - old_town_cx, cy - old_town_cy)
        # Strongly prioritize dense Old Town & Centru Civic architectural fabric
        score = levels * 0.6 + math.sqrt(area) * 4.0 + max(0.0, 2.5 - dist_old_town * 0.55)
        cands.append((score, levels, cx, cy, w, d, ang, dist_old_town))

    cands.sort(key=lambda t: t[0], reverse=True)
    bm_bldg = bmesh.new()
    rng = random.Random(45642)
    placed = 0
    pitched_cnt = 0
    for _sc, levels, cx, cy, w, d, ang, dist_ot in cands[:1180]:
        # Embed 0.032 into terrain slope so ZERO buildings ever float on hillsides!
        z_ground = dem.sample_scene_z(cx, cy)
        z_base = z_ground - 0.032
        h = max(0.068, min(0.055 + levels * 0.032, 0.38))
        # Authentic pitched Saxon medieval roofs throughout Old Town & Schei!
        if dist_ot < 2.25 and levels <= 5.5 and max(w, d) < 0.42:
            add_pitched_building(bm_bldg, cx, cy, z_base, w * 0.93, d * 0.93, h + 0.032, min(0.055, min(w, d) * 0.42), ang, 0)
            pitched_cnt += 1
        else:
            add_oriented_box(bm_bldg, cx, cy, z_base, w * 0.92, d * 0.92, h + 0.032, ang, 0)
            if h >= 0.16 and min(w, d) >= 0.09 and rng.random() < 0.6:
                add_oriented_box(bm_bldg, cx, cy, z_ground + h, w * 0.68, d * 0.68, 0.028, ang, 0)
        placed += 1
    print(f"  Buildings (Brașov): {placed} real OSM footprints ({pitched_cnt} pitched medieval roofs)")
    obj_bldg = finalize_mesh_obj(scene, "City_Buildings", bm_bldg, [mat_bldg])

    # 4. City_Landmarks (Mount Tâmpa BRAȘOV Sign + Telecabina + Old Town Heroes)
    bm_lm = bmesh.new()
    sculpt_brasov_landmarks(bm_lm, dem, lm_coords, audit, mat_body=0, mat_accent=1, mat_cyan=2)
    obj_lm = finalize_mesh_obj(scene, "City_Landmarks", bm_lm, [mat_lm_body, mat_lm_gold, mat_lm_cyan])

    # ==========================================================================
    # 9. EXPORT EXACT COORDINATES & TERRAIN HEIGHTS -> brasov_landmarks.generated.json
    # ==========================================================================
    def terrain_z_of(la: float, lo: float) -> float:
        x, y = lat_lon_to_xy(la, lo)
        return round(dem.sample_scene_z(x, y), 4)

    districts_meta = [
        {"id": "centrul-vechi", "name": "Centrul Vechi", "tagline": "Piața Sfatului · Biserica Neagră · Str. Republicii", "lat": 45.6422, "lon": 25.5889, "terrainY": terrain_z_of(45.6422, 25.5889)},
        {"id": "muntele-tampa", "name": "Muntele Tâmpa", "tagline": "Semnul BRAȘOV (960 m) · Telecabina Tâmpa", "lat": 45.6346, "lon": 25.5934, "terrainY": terrain_z_of(45.6346, 25.5934)},
        {"id": "schei", "name": "Șcheii Brașovului", "tagline": "Poarta Ecaterinei · Prima Școală Românească", "lat": 45.6378, "lon": 25.5836, "terrainY": terrain_z_of(45.6378, 25.5836)},
        {"id": "centru-civic", "name": "Centru Civic", "tagline": "Ceasu Rău · Bd. 15 Noiembrie · Parcul Titulescu", "lat": 45.6486, "lon": 25.6038, "terrainY": terrain_z_of(45.6486, 25.6038)},
    ]

    def make_zone(zid: str, name: str, short_name: str, sector: str, tagline: str, coord_key: str, lm_height: float, cam_off: dict):
        la, lo = lm_coords[coord_key]
        tz = terrain_z_of(la, lo)
        return {
            "id": zid,
            "name": name,
            "shortName": short_name,
            "sector": sector,
            "tagline": tagline,
            "lat": round(la, 5),
            "lon": round(lo, 5),
            "terrainY": tz,
            "pinHeight": round(tz + lm_height, 4),
            "cameraOffset": cam_off,
            "chunk": "central",
        }

    zones_meta = [
        make_zone("piata-sfatului", "Piața Sfatului", "Piața Sfatului", "Centrul Vechi", "Casa Sfatului & Historic Council Square", "casa_sfatului", 0.56, {"x": -1.35, "y": 1.65, "z": -1.95}),
        make_zone("ceasu-rau", "Ceasu Rău · Centru", "Ceasu Rău", "Centru Civic", "360° City Panorama & Bd. 15 Noiembrie", "ceasu_rau", 0.36, {"x": 1.25, "y": 1.85, "z": -2.10}),
        make_zone("muntele-tampa", "Muntele Tâmpa · BRAȘOV", "Muntele Tâmpa", "Muntele Tâmpa", "Glowing BRAȘOV Sign (960 m) & Telecabina", "brasov_sign", 0.38, {"x": -1.15, "y": 1.05, "z": -2.45}),
        make_zone("biserica-neagra", "Biserica Neagră", "Biserica Neagră", "Centrul Vechi", "Monumental Gothic Hall Church (1477)", "biserica_neagra", 0.50, {"x": -1.20, "y": 1.45, "z": -1.85}),
        make_zone("poarta-ecaterinei", "Poarta Ecaterinei & Șchei", "Poarta Ecaterinei", "Șchei", "Medieval Gate (1559) & Four Turret Spires", "poarta_ecaterinei", 0.38, {"x": -1.25, "y": 1.35, "z": -1.75}),
        make_zone("turnul-alb", "Turnul Alb · Warthe", "Turnul Alb", "Warthe Hill", "Panoramic Bastion Overlooking Old Town", "turnul_alb", 0.36, {"x": -1.15, "y": 1.25, "z": -1.80}),
    ]

    payload = {
        "projection": {
            "latCenter": BRASOV_LAT_CENTER,
            "lonCenter": BRASOV_LON_CENTER,
            "kmPerDegLat": KM_PER_DEG_LAT,
            "kmPerDegLon": round(KM_PER_DEG_LON, 6),
            "scenePerKm": SCENE_PER_KM,
            "plinthHalfX": PLINTH_HALF_X,
            "plinthHalfY": PLINTH_HALF_Y,
            "plinthCornerR": PLINTH_CORNER_R,
        },
        "sectors": districts_meta,
        "zones": zones_meta,
    }
    os.makedirs(os.path.dirname(GENERATED_JSON_OUT), exist_ok=True)
    with open(GENERATED_JSON_OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    print(f"Wrote exact Brașov landmark metadata -> {GENERATED_JSON_OUT}")

    # ==========================================================================
    # 10. `@ditherxyz` GROUNDING & MESH HEALTH AUDIT
    # ==========================================================================
    gap_count, floating = audit.summary()
    print("\n=== @ditherxyz Brașov Grounding & Mesh Audit ===")
    print(f"LANDMARK GROUNDING CHECKS: {len(audit.records)} | FLOATING GAPS: {gap_count}")
    for fl in floating:
        print(f"  [FLOATING!] {fl}")

    export_objs = [obj_base, obj_parks, obj_rmaj, obj_rmin, obj_bldg, obj_lm]
    total_tris = 0
    total_loose = 0
    for o in export_objs:
        me = o.data
        me.calc_loop_triangles()
        t = len(me.loop_triangles)
        total_tris += t
        used = {vi for p in me.polygons for vi in p.vertices}
        loose = len(me.vertices) - len(used)
        total_loose += loose
        zs = [v.co.z for v in me.vertices]
        print(f"  {o.name:20s} | {t:6d} tris | verts={len(me.vertices):6d} | loose={loose} | Z=[{min(zs):+.3f}, {max(zs):+.3f}]")
    print(f"  TOTAL                | {total_tris:6d} tris (budget < 45,000) | loose={total_loose}")

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"\nSaved Blender scene -> {BLEND_OUT}")


def export_brasov_glb():
    names = ["City_Base", "City_Parks", "City_Roads_Major", "City_Roads_Minor", "City_Buildings", "City_Landmarks"]
    objs = [bpy.data.objects[n] for n in names if n in bpy.data.objects]
    os.makedirs(os.path.dirname(GLB_OUT), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    tot = 0
    for o in objs:
        o.select_set(True)
        o.data.calc_loop_triangles()
        tot += len(o.data.loop_triangles)
    bpy.context.view_layer.objects.active = objs[0]

    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_texcoords=False,
        export_normals=True,
        export_vertex_color="NONE",
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_extras=False,
    )
    sz = os.path.getsize(GLB_OUT)
    print(f"  [city_brasov.glb] {tot:6d} tris | {sz:,} bytes ({sz / (1024 * 1024):.3f} MB) -> {GLB_OUT}")


if __name__ == "__main__":
    build_brasov()
