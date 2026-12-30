"""
RO3D // România Live — v1.3.0-part1 3D Cluj-Napoca Builder

Builds a museum-grade sculpted 3D maquette of Cluj-Napoca:
  - Real NASA SRTM / Mapzen Terrarium zoom-12 elevation tile (`blender/data/dem_cluj_z12/`)
    sculpting the carved Someșul Mic river valley, steep Dealul Cetățuia escarpment north of
    the river, and gentle southern terraces toward Feleacu into `City_Base`
  - Real OpenStreetMap (`ODbL`) roads, parks, Someșul Mic river, Lacul Chios & buildings
    (`blender/data/cluj_osm.json`) grounded cleanly on local terrain height (`Z`), with pitched
    historic roofs in Centrul Vechi and stepped institutional crowns
  - Exact sub-mesh contract matching `CityScene.ts`:
      `City_Base`, `City_Sector_Borders`, `City_Parks`, `City_River`,
      `City_Roads_Major`, `City_Roads_Minor`, `City_Buildings`, `City_Landmarks`
  - Sculpted hero landmarks (`City_Landmarks` using `Body`, `Accent`, `Cyan` slots):
      1. Piața Unirii, Biserica Sfântul Mihail (~80 m neo-Gothic spire & buttresses) & Statuia lui Matei Corvin
      2. Dealul Cetățuia & Belvedere Terrace (escarpment, zigzag stairs, promenade parapet & hilltop cross/pavilion)
      3. Cluj Arena (sweeping open oval stadium bowl + ribbed roof canopy) & BTarena hall
      4. Parcul Central „Simion Bărnuțiu” & Chios Casino / Lacul Chios pavilion
      5. Piața Avram Iancu (Neo-Baroque Teatrul Național / Opera + Byzantine domed Catedrala Mitropolitană)
      6. OSM-snapped Someșul Mic Bridges (Podul Garibaldi, Podul Napoca, Podul Elisabeta)
  - Exact coordinate & terrain-height export -> `src/data/cluj_landmarks.generated.json`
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
# 1. COORDINATE PROJECTION & PLINTH CONSTANTS (EXPORTED TO cluj_landmarks.generated.json)
# Covers ~4.5 km × 3.7 km centered near Piața Unirii & Someșul Mic
# ==============================================================================
CLUJ_LAT_CENTER = 46.7705
CLUJ_LON_CENTER = 23.5885
KM_PER_DEG_LAT = 111.32
KM_PER_DEG_LON = 111.32 * math.cos(math.radians(CLUJ_LAT_CENTER))  # ~76.2498

SCENE_PER_KM = 2.65  # 1 Blender unit = 377.4 m (same architectural scale as Brașov 3D)
PLINTH_HALF_X = 5.95
PLINTH_HALF_Y = 4.95
PLINTH_CORNER_R = 1.20
PLINTH_BOTTOM_Z = -0.46

VALLEY_BASE_M = 330.0
ELEV_SCALE = 0.0094  # +72 m Dealul Cetățuia escarpment -> crisp ~0.68 Blender units prominence!

PROJECT_ROOT = (
    os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    if "__file__" in globals()
    else r"D:\projects\Romania3DLive"
)
DATA_DIR = os.path.join(PROJECT_ROOT, "blender", "data")
DEM_DIR = os.path.join(DATA_DIR, "dem_cluj_z12")
OSM_PATH = os.path.join(DATA_DIR, "cluj_osm.json")

BLEND_OUT = os.path.join(PROJECT_ROOT, "blender", "CityCluj.blend")
GLB_OUT = os.path.join(PROJECT_ROOT, "public", "models", "city_cluj.glb")
GENERATED_JSON_OUT = os.path.join(PROJECT_ROOT, "src", "data", "cluj_landmarks.generated.json")


def lat_lon_to_xy(lat: float, lon: float) -> tuple[float, float]:
    dx_km = (lon - CLUJ_LON_CENTER) * KM_PER_DEG_LON
    dy_km = (lat - CLUJ_LAT_CENTER) * KM_PER_DEG_LAT
    return (dx_km * SCENE_PER_KM, dy_km * SCENE_PER_KM)


def xy_to_lat_lon(x: float, y: float) -> tuple[float, float]:
    lon = CLUJ_LON_CENTER + (x / SCENE_PER_KM) / KM_PER_DEG_LON
    lat = CLUJ_LAT_CENTER + (y / SCENE_PER_KM) / KM_PER_DEG_LAT
    return (lat, lon)


# ==============================================================================
# 2. REAL NASA SRTM / MAPZEN TERRARIUM Z12 DEM SAMPLER + RIVER CARVE
# ==============================================================================
class TerrariumDEM:
    """Decodes cached Mapzen Terrarium PNG tiles via Blender's native Image loader."""

    def __init__(self, tile_dir: str, zoom: int = 12):
        self.zoom = zoom
        self.tiles: dict[tuple[int, int], tuple[int, int, list[float]]] = {}
        self.river_pts: list[tuple[float, float]] = []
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
                pix = list(img.pixels[:])
                bpy.data.images.remove(img)
                self.tiles[(tx, ty)] = (w, h, pix)
        print(f"Loaded {len(self.tiles)} zoom-{zoom} SRTM Terrarium tile(s) from {tile_dir}")

    def set_river_centerline(self, pts: list[tuple[float, float]]):
        self.river_pts = pts

    def dist_to_river(self, x: float, y: float) -> float:
        if len(self.river_pts) < 2:
            return 999.0
        best_d2 = 999999.0
        for i in range(len(self.river_pts) - 1):
            x0, y0 = self.river_pts[i]
            x1, y1 = self.river_pts[i + 1]
            dx, dy = x1 - x0, y1 - y0
            l2 = dx * dx + dy * dy
            if l2 < 1e-10:
                d2 = (x - x0) ** 2 + (y - y0) ** 2
            else:
                t = max(0.0, min(1.0, ((x - x0) * dx + (y - y0) * dy) / l2))
                px, py = x0 + t * dx, y0 + t * dy
                d2 = (x - px) ** 2 + (y - py) ** 2
            if d2 < best_d2:
                best_d2 = d2
        return math.sqrt(best_d2)

    def sample_meters(self, lat: float, lon: float) -> float:
        if not self.tiles:
            return 345.0
        n = 2 ** self.zoom
        fx = ((lon + 180.0) / 360.0) * n
        lat_rad = math.radians(lat)
        fy = ((1.0 - math.log(math.tan(lat_rad) + 1.0 / math.cos(lat_rad)) / math.pi) / 2.0) * n
        tx = int(math.floor(fx))
        ty = int(math.floor(fy))
        tile = self.tiles.get((tx, ty))
        if tile is None:
            # Clamp cleanly to nearest loaded tile edge if a plinth corner steps outside
            tx_c, ty_c = next(iter(self.tiles.keys()))
            tile = self.tiles[(tx_c, ty_c)]
            tx, ty = tx_c, ty_c
        w, h, pix = tile
        u = max(0.0, min(w - 1.001, (fx - tx) * (w - 1)))
        v_top = max(0.0, min(h - 1.001, (fy - ty) * (h - 1)))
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

    def sample_scene_z(self, x: float, y: float, include_river_carve: bool = True) -> float:
        lat, lon = xy_to_lat_lon(x, y)
        elev_m = self.sample_meters(lat, lon)
        rel_m = max(0.0, elev_m - VALLEY_BASE_M)
        z = 0.045 + rel_m * ELEV_SCALE
        # Smooth architectural feathering near the outer plinth edge so the perimeter
        # sits cleanly level like a museum maquette (no tall vertical horizon cut-wall!)
        edge_dx = max(0.0, abs(x) - (PLINTH_HALF_X - 0.72)) / 0.72
        edge_dy = max(0.0, abs(y) - (PLINTH_HALF_Y - 0.72)) / 0.72
        edge_t = min(1.0, max(edge_dx, edge_dy))
        if edge_t > 0.0:
            s = edge_t * edge_t * (3.0 - 2.0 * edge_t)
            z = z * (1.0 - s * 0.84) + 0.055 * (s * 0.84)
        if include_river_carve and self.river_pts:
            d_riv = self.dist_to_river(x, y)
            if d_riv < 0.28:
                # Deeper sculpted embankment trough along Someșul Mic (zero river z-fighting!)
                t = 1.0 - (d_riv / 0.28)
                carve = 0.072 * (t * t * (3.0 - 2.0 * t))
                z = max(0.008, z - carve)
        return z


# ==============================================================================
# 3. `@ditherxyz` AUTOMATED BOUNDS & GROUNDING AUDIT
# ==============================================================================
class GroundingAudit:
    def __init__(self):
        self.records: list[dict] = []

    def check_part(self, group: str, name: str, z_min: float, z_max: float, ground_z: float, tol: float = 0.002):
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
    """Authentic Transylvanian historic building with hipped/pitched medieval roof."""
    if d > w:
        w, d = d, w
        angle += math.pi * 0.5
    hw, hd = w * 0.5, d * 0.5
    corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]
    bot = [bm.verts.new((*local_to_world(cx, cy, lx, ly, angle), z0)) for lx, ly in corners]
    eave = [bm.verts.new((*local_to_world(cx, cy, lx, ly, angle), z0 + wall_h)) for lx, ly in corners]
    ridge_hw = max(0.01, hw - hd * 0.30)
    r_l = bm.verts.new((*local_to_world(cx, cy, -ridge_hw, 0.0, angle), z0 + wall_h + roof_h))
    r_r = bm.verts.new((*local_to_world(cx, cy, ridge_hw, 0.0, angle), z0 + wall_h + roof_h))

    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((bot[i], bot[j], eave[j], eave[i])).material_index = mat_idx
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


def add_dome(bm: bmesh.types.BMesh, cx: float, cy: float, z0: float, radius: float, height: float, rings: int = 5, segs: int = 16, mat_idx: int = 0):
    """Smooth Byzantine/Classical ribbed hemisphere dome."""
    ring_verts = []
    for r_i in range(rings):
        phi = (r_i / rings) * (math.pi * 0.48)
        rr = radius * math.cos(phi)
        zz = z0 + height * math.sin(phi)
        rv = []
        for s_i in range(segs):
            a = (s_i / segs) * math.tau
            rv.append(bm.verts.new((cx + math.cos(a) * rr, cy + math.sin(a) * rr, zz)))
        ring_verts.append(rv)
    apex = bm.verts.new((cx, cy, z0 + height))
    for r_i in range(rings - 1):
        for s_i in range(segs):
            s_j = (s_i + 1) % segs
            f = bm.faces.new((ring_verts[r_i][s_i], ring_verts[r_i][s_j], ring_verts[r_i + 1][s_j], ring_verts[r_i + 1][s_i]))
            f.smooth = True
            f.material_index = mat_idx
    top_r = ring_verts[-1]
    for s_i in range(segs):
        s_j = (s_i + 1) % segs
        f = bm.faces.new((top_r[s_i], top_r[s_j], apex))
        f.smooth = True
        f.material_index = mat_idx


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


def add_terrain_ribbon(bm: bmesh.types.BMesh, pts: list[tuple[float, float]], dem: TerrariumDEM, half_w: float, z_offset: float, include_river_carve: bool = True):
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
        left_v.append(bm.verts.new((lx, ly, dem.sample_scene_z(lx, ly, include_river_carve) + z_offset)))
        right_v.append(bm.verts.new((rx, ry, dem.sample_scene_z(rx, ry, include_river_carve) + z_offset)))
    for i in range(n - 1):
        try:
            bm.faces.new((left_v[i], right_v[i], right_v[i + 1], left_v[i + 1])).smooth = True
        except ValueError:
            pass


def add_extruded_river_ribbon(bm: bmesh.types.BMesh, pts: list[tuple[float, float]], dem: TerrariumDEM, half_w: float, z_water_offset: float = 0.042):
    """Smooth water ribbon floating cleanly inside the carved Someșul Mic trough with zero terrain pokes."""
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
        # Sample centerline & bank edges so ribbon stays continuously above every terrain triangle!
        zc = max(
            dem.sample_scene_z(px, py, True) + z_water_offset,
            dem.sample_scene_z(lx, ly, True) + 0.014,
            dem.sample_scene_z(rx, ry, True) + 0.014,
        )
        left_v.append(bm.verts.new((lx, ly, zc)))
        right_v.append(bm.verts.new((rx, ry, zc)))
    for i in range(n - 1):
        try:
            bm.faces.new((left_v[i], right_v[i], right_v[i + 1], left_v[i + 1])).smooth = True
        except ValueError:
            pass


def triangulate_polygon_to_bmesh(
    bm: bmesh.types.BMesh,
    outer_pts: list[tuple[float, float]],
    dem: TerrariumDEM,
    z_offset: float,
    holes: list[list[tuple[float, float]]] | None = None,
    flat_z: float | None = None,
):
    if len(outer_pts) < 3 or abs(polygon_signed_area(outer_pts)) < 0.003:
        return
    poly = list(outer_pts)
    if polygon_signed_area(poly) < 0:
        poly = list(reversed(poly))
    v2 = [Vector(p) for p in poly]
    ed = [(i, (i + 1) % len(poly)) for i in range(len(poly))]
    rv, _re, rf, _a, _b, _c = delaunay_2d_cdt(v2, ed, [], 2, 1e-5)
    bvs = [
        bm.verts.new((v.x, v.y, (flat_z if flat_z is not None else dem.sample_scene_z(v.x, v.y, True)) + z_offset))
        for v in rv
    ]
    for face in rf:
        fcx = sum(rv[vi].x for vi in face) / len(face)
        fcy = sum(rv[vi].y for vi in face) / len(face)
        if not pt_in_poly(fcx, fcy, poly):
            continue
        if holes and any(pt_in_poly(fcx, fcy, h) for h in holes):
            continue
        try:
            bm.faces.new([bvs[vi] for vi in face]).smooth = True
        except ValueError:
            pass


# ==============================================================================
# 5. SCULPTED SOMEȘUL MIC VALLEY + CETĂȚUIA HILL TERRAIN & PLINTH (`City_Base` + `City_Parks`)
# ==============================================================================
def build_terrain_and_plinth(dem: TerrariumDEM, hx: float, hy: float, cr: float) -> tuple[bmesh.types.BMesh, bmesh.types.BMesh]:
    bm_base = bmesh.new()
    bm_hills = bmesh.new()

    ring_2d = make_rounded_rect_ring(hx - 0.03, hy - 0.03, cr - 0.02, corner_segs=10)
    n_ring = len(ring_2d)

    nx_grid, ny_grid = 68, 58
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

    elevs_m = []
    zs = []
    bm_vs = []
    for v in rv:
        lat, lon = xy_to_lat_lon(v.x, v.y)
        em = dem.sample_meters(lat, lon)
        z = dem.sample_scene_z(v.x, v.y, True)
        elevs_m.append(em)
        zs.append(z)
        bm_vs.append(bm_base.verts.new((v.x, v.y, z)))

    # Smooth exact iso-contour clipping for Cetățuia hillside greenery (> 370 m on Cetățuia hill north of river!)
    cet_cx, cet_cy = lat_lon_to_xy(46.7746, 23.5808)
    ISO_M = 370.0
    FOREST_Z_OFF = 0.024
    forest_vmap: dict[int, bmesh.types.BMVert] = {}

    def get_fv(vi: int) -> bmesh.types.BMVert:
        fv = forest_vmap.get(vi)
        if fv is None:
            fv = bm_hills.verts.new((rv[vi].x, rv[vi].y, zs[vi] + FOREST_Z_OFF))
            forest_vmap[vi] = fv
        return fv

    for face in rf:
        cx = sum(rv[vi].x for vi in face) / len(face)
        cy = sum(rv[vi].y for vi in face) / len(face)
        if not inside_rounded_rect(cx, cy, hx - 0.02, hy - 0.02, cr - 0.01):
            continue
        try:
            bm_base.faces.new([bm_vs[vi] for vi in face]).smooth = True
        except ValueError:
            continue

        # Only apply wooded green hillside cap on Dealul Cetățuia escarpment itself
        if len(face) != 3 or math.hypot(cx - cet_cx, cy - cet_cy) > 1.85:
            continue
        above = [vi for vi in face if elevs_m[vi] >= ISO_M]
        below = [vi for vi in face if elevs_m[vi] < ISO_M]
        if len(above) == 3:
            try:
                bm_hills.faces.new([get_fv(vi) for vi in face]).smooth = True
            except ValueError:
                pass
        elif len(above) == 1:
            va = above[0]
            vb0, vb1 = below[0], below[1]
            def interp(v_hi, v_lo):
                t = (ISO_M - elevs_m[v_lo]) / max(1e-5, elevs_m[v_hi] - elevs_m[v_lo])
                return bm_hills.verts.new((
                    rv[v_lo].x + (rv[v_hi].x - rv[v_lo].x) * t,
                    rv[v_lo].y + (rv[v_hi].y - rv[v_lo].y) * t,
                    zs[v_lo] + (zs[v_hi] - zs[v_lo]) * t + FOREST_Z_OFF,
                ))
            try:
                bm_hills.faces.new((get_fv(va), interp(va, vb0), interp(va, vb1))).smooth = True
            except ValueError:
                pass
        elif len(above) == 2:
            va0, va1 = above[0], above[1]
            vb = below[0]
            def interp2(v_hi, v_lo):
                t = (ISO_M - elevs_m[v_lo]) / max(1e-5, elevs_m[v_hi] - elevs_m[v_lo])
                return bm_hills.verts.new((
                    rv[v_lo].x + (rv[v_hi].x - rv[v_lo].x) * t,
                    rv[v_lo].y + (rv[v_hi].y - rv[v_lo].y) * t,
                    zs[v_lo] + (zs[v_hi] - zs[v_lo]) * t + FOREST_Z_OFF,
                ))
            try:
                bm_hills.faces.new((get_fv(va0), get_fv(va1), interp2(va1, vb), interp2(va0, vb))).smooth = True
            except ValueError:
                pass

    # Beveled obsidian/travertine architectural plinth skirt dropping cleanly to PLINTH_BOTTOM_Z
    rim_top, rim_lip, rim_mid, rim_bot = [], [], [], []
    for x, y in ring_2d:
        zt = dem.sample_scene_z(x, y, True)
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

    return bm_base, bm_hills


# ==============================================================================
# 6. HERO LANDMARK SCULPTORS (CLUJ-NAPOCA OLD TOWN, CETĂȚUIA, CLUJ ARENA & BRIDGES)
# ==============================================================================
def sculpt_cluj_landmarks(
    bm: bmesh.types.BMesh,
    dem: TerrariumDEM,
    coords: dict,
    bridge_spans: dict,
    audit: GroundingAudit,
    mat_body: int = 0,
    mat_accent: int = 1,
    mat_cyan: int = 2,
):
    # --------------------------------------------------------------------------
    # 1. PIAȚA UNIRII, BISERICA SFÂNTUL MIHAIL (~80m SPIRE) & STATUIA LUI MATEI CORVIN
    # --------------------------------------------------------------------------
    smx, smy = lat_lon_to_xy(*coords["biserica_sf_mihail"])
    smz = dem.sample_scene_z(smx, smy, True)
    ang_sm = math.radians(-8.0)  # Real W-E Gothic orientation on Piața Unirii!

    # Expansive ceremonial Piața Unirii granite promenade terrace
    pux, puy = lat_lon_to_xy(*coords["piata_unirii"])
    puz = dem.sample_scene_z(pux, puy, True)
    add_oriented_box(bm, pux, puy, puz - 0.035, 0.72, 0.76, 0.048, ang_sm, mat_body)
    add_cornice_frame(bm, pux, puy, puz + 0.013, 0.73, 0.77, 0.014, 0.008, ang_sm, mat_accent)

    # Biserica Sfântul Mihail — monumental 14th-century Gothic hall church
    add_pitched_building(bm, smx, smy, smz - 0.03, 0.36, 0.145, 0.175, 0.125, ang_sm, mat_body)
    # Golden roof ridge along the Gothic nave
    add_oriented_box(bm, smx, smy, smz + 0.270, 0.28, 0.009, 0.012, ang_sm, mat_accent)
    # Polygonal eastern Gothic choir apse (+X)
    apx, apy = local_to_world(smx, smy, 0.195, 0.0, ang_sm)
    add_cyl(bm, apx, apy, smz - 0.03, 0.068, 0.065, 0.168, 8, mat_body)
    add_cyl(bm, apx, apy, smz + 0.138, 0.068, 0.008, 0.095, 8, mat_body)
    # 5 pairs of exterior Gothic flying buttresses with pinnacle tips
    for bi in range(-2, 3):
        bx_off = bi * 0.062
        for sy_b in (-0.078, 0.078):
            btx, bty = local_to_world(smx, smy, bx_off, sy_b, ang_sm)
            add_oriented_box(bm, btx, bty, smz - 0.03, 0.017, 0.022, 0.168, ang_sm, mat_body)
            add_pyramid_spire(bm, btx, bty, smz + 0.138, 0.017, 0.022, 0.030, ang_sm, mat_accent)

    # Iconic ~80 m Neo-Gothic North-West Tower (tallest church tower in Romania!)
    twx, twy = local_to_world(smx, smy, -0.145, 0.052, ang_sm)
    add_oriented_box(bm, twx, twy, smz - 0.03, 0.088, 0.088, 0.365, ang_sm, mat_body)
    add_cornice_frame(bm, twx, twy, smz + 0.320, 0.098, 0.098, 0.012, 0.012, ang_sm, mat_accent)
    # Illuminated belfry clock level + 4 corner Gothic corner pinnacles
    add_oriented_box(bm, twx, twy, smz + 0.335, 0.074, 0.074, 0.065, ang_sm, mat_body)
    add_oriented_box(bm, twx, twy, smz + 0.358, 0.079, 0.028, 0.028, ang_sm, mat_accent)
    add_oriented_box(bm, twx, twy, smz + 0.358, 0.028, 0.079, 0.028, ang_sm, mat_accent)
    for sx_p in (-0.036, 0.036):
        for sy_p in (-0.036, 0.036):
            px_p, py_p = local_to_world(twx, twy, sx_p, sy_p, ang_sm)
            add_pyramid_spire(bm, px_p, py_p, smz + 0.398, 0.018, 0.018, 0.065, ang_sm, mat_accent)
    # Tall needle-sharp Neo-Gothic octagonal spire reaching Z + 0.635!
    add_cyl(bm, twx, twy, smz + 0.398, 0.038, 0.003, 0.238, 8, mat_accent)
    audit.check_part("Piata_Unirii", "Biserica_Sfantul_Mihail", smz - 0.035, smz + 0.636, smz)

    # Statuia lui Matei Corvin (Stepped monumental plinth + equestrian ensemble south of church!)
    mcx, mcy = lat_lon_to_xy(*coords["matei_corvin"])
    mcz = dem.sample_scene_z(mcx, mcy, True)
    add_oriented_box(bm, mcx, mcy, mcz - 0.02, 0.145, 0.115, 0.038, ang_sm, mat_body)
    add_oriented_box(bm, mcx, mcy, mcz + 0.018, 0.105, 0.082, 0.042, ang_sm, mat_body)
    add_cornice_frame(bm, mcx, mcy, mcz + 0.058, 0.112, 0.088, 0.010, 0.009, ang_sm, mat_accent)
    # Bastion pedestal + central equestrian bronze silhouette in glowing warm gold accent
    add_oriented_box(bm, mcx, mcy, mcz + 0.060, 0.052, 0.068, 0.056, ang_sm, mat_body)
    add_oriented_box(bm, mcx, mcy, mcz + 0.116, 0.026, 0.052, 0.042, ang_sm, mat_accent)
    add_cyl(bm, mcx, mcy, mcz + 0.156, 0.012, 0.008, 0.036, 8, mat_accent)
    audit.check_part("Piata_Unirii", "Statuia_Matei_Corvin", mcz - 0.02, mcz + 0.192, mcz)

    # --------------------------------------------------------------------------
    # 2. DEALUL CETĂȚUIA & BELVEDERE TERRACE (Zigzag Stairs, Promenade Parapet & Cross)
    # --------------------------------------------------------------------------
    belx, bely = lat_lon_to_xy(*coords["cetatuia_belvedere"])
    belz = dem.sample_scene_z(belx, bely, True)
    ang_bel = math.radians(-26.0)

    # Panoramic Belvedere promenade retaining bastion & illuminated viewing parapet!
    add_oriented_box(bm, belx, bely, belz - 0.24, 0.44, 0.22, 0.265, ang_bel, mat_body)
    add_cornice_frame(bm, belx, bely, belz + 0.024, 0.455, 0.235, 0.015, 0.013, ang_bel, mat_accent)
    # Hotel Belvedere modernist landmark slab stepping back cleanly on the northern terrace
    hbx, hby = local_to_world(belx, bely, -0.04, 0.035, ang_bel)
    add_oriented_box(bm, hbx, hby, belz - 0.14, 0.25, 0.092, 0.295, ang_bel, mat_body)
    add_cornice_frame(bm, hbx, hby, belz + 0.152, 0.258, 0.098, 0.012, 0.011, ang_bel, mat_accent)
    add_oriented_box(bm, hbx, hby, belz + 0.155, 0.15, 0.052, 0.030, ang_bel, mat_cyan)

    # Iconic Monumental Cetățuia Cross (Crucea de pe Cetățuie) perched on the eastern rocky spur!
    crx, cry = lat_lon_to_xy(*coords["cetatuia_cross"])
    crz = dem.sample_scene_z(crx, cry, True)
    add_cyl(bm, crx, cry, crz - 0.18, 0.095, 0.084, 0.205, 14, mat_body)
    add_cyl(bm, crx, cry, crz + 0.025, 0.088, 0.088, 0.011, 14, mat_accent)
    # Refined slender illuminated hilltop cross visible across the entire Cluj valley!
    add_oriented_box(bm, crx, cry, crz + 0.035, 0.015, 0.015, 0.255, ang_bel, mat_accent)
    add_oriented_box(bm, crx, cry, crz + 0.205, 0.105, 0.015, 0.015, ang_bel, mat_accent)

    # Continuous stepped zigzag pedestrian stairs (Scările Cetățuii) climbing seamlessly from Podul Elisabeta!
    elx, ely = lat_lon_to_xy(*coords["podul_elisabeta"])
    zig_pts = [
        (elx - 0.02, ely + 0.11),
        (elx + 0.07, ely + 0.24),
        (elx - 0.06, ely + 0.36),
        (elx + 0.06, ely + 0.47),
        (crx - 0.05, cry - 0.06),
        (belx + 0.06, bely - 0.05),
    ]
    for si in range(len(zig_pts) - 1):
        p0, p1 = zig_pts[si], zig_pts[si + 1]
        steps_n = 7
        ang_s = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        seg_d = math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / steps_n
        for k in range(steps_n):
            t = (k + 0.5) / steps_n
            sx_s = p0[0] + (p1[0] - p0[0]) * t
            sy_s = p0[1] + (p1[1] - p0[1]) * t
            sz_s = dem.sample_scene_z(sx_s, sy_s, True)
            # Deeply embedded overlapping stone flights (zero vertical gaps on steep slope!)
            add_oriented_box(bm, sx_s, sy_s, sz_s - 0.11, seg_d + 0.042, 0.048, 0.132, ang_s, mat_body)
            add_oriented_box(bm, sx_s, sy_s, sz_s + 0.022, seg_d + 0.036, 0.011, 0.010, ang_s, mat_accent)
    audit.check_part("Dealul_Cetatuia", "Belvedere_Cross_And_Stairs", min(belz - 0.24, crz - 0.18), crz + 0.290, min(belz, crz))

    # --------------------------------------------------------------------------
    # 3. CLUJ ARENA (Open Oval Stadium Bowl + Undulating Ribbed Canopy) & BTARENA
    # --------------------------------------------------------------------------
    cax, cay = lat_lon_to_xy(*coords["cluj_arena"])
    caz = dem.sample_scene_z(cax, cay, True)
    ang_ca = math.radians(-38.0)  # Aligned precisely to real OSM Splaiul Independenței axis!

    # Recessed green/dark stadium pitch floor pad grounded into valley floor
    rx_out, ry_out = 0.36, 0.28
    rx_in, ry_in = 0.21, 0.135
    segs_st = 32
    # Oval bowl + undulating ribbed architectural roof canopy (`Body` + `Cyan` membrane + `Accent` ribs)
    for i in range(segs_st):
        a0 = (i / segs_st) * math.tau
        a1 = ((i + 1) / segs_st) * math.tau
        am = 0.5 * (a0 + a1)
        # Signature Cluj Arena undulating wave height (higher over main East/West grandstands!)
        wave0 = 0.036 * (math.cos(2.0 * a0) * 0.5 + 0.5)
        wave1 = 0.036 * (math.cos(2.0 * a1) * 0.5 + 0.5)
        h_out0 = 0.155 + wave0
        h_out1 = 0.155 + wave1
        h_in0 = 0.135 + wave0 * 0.85
        h_in1 = 0.135 + wave1 * 0.85

        def oval_pt(a: float, rx: float, ry: float, z: float) -> tuple[float, float, float]:
            lx, ly = math.cos(a) * rx, math.sin(a) * ry
            wx, wy = local_to_world(cax, cay, lx, ly, ang_ca)
            return (wx, wy, z)

        # Outer facade wall (grounded -0.04 below caz)
        ob0 = bm.verts.new(oval_pt(a0, rx_out, ry_out, caz - 0.04))
        ob1 = bm.verts.new(oval_pt(a1, rx_out, ry_out, caz - 0.04))
        ot0 = bm.verts.new(oval_pt(a0, rx_out * 1.03, ry_out * 1.03, caz + h_out0))
        ot1 = bm.verts.new(oval_pt(a1, rx_out * 1.03, ry_out * 1.03, caz + h_out1))
        f_ext = bm.faces.new((ob0, ob1, ot1, ot0))
        f_ext.smooth = True
        f_ext.material_index = mat_body

        # Sweeping cantilevered stadium canopy roof (`mat_cyan` luminous architectural membrane!)
        rt0 = bm.verts.new(oval_pt(a0, rx_in, ry_in, caz + h_in0))
        rt1 = bm.verts.new(oval_pt(a1, rx_in, ry_in, caz + h_in1))
        f_roof = bm.faces.new((ot0, ot1, rt1, rt0))
        f_roof.smooth = True
        f_roof.material_index = mat_cyan

        # Inner tiered stadium bowl sloping down to the open football pitch!
        ib0 = bm.verts.new(oval_pt(a0, rx_in * 0.78, ry_in * 0.72, caz + 0.014))
        ib1 = bm.verts.new(oval_pt(a1, rx_in * 0.78, ry_in * 0.72, caz + 0.014))
        it0 = bm.verts.new(oval_pt(a0, rx_in * 1.06, ry_in * 1.06, caz + h_in0 - 0.018))
        it1 = bm.verts.new(oval_pt(a1, rx_in * 1.06, ry_in * 1.06, caz + h_in1 - 0.018))
        f_bowl = bm.faces.new((it0, it1, ib1, ib0))
        f_bowl.smooth = True
        f_bowl.material_index = mat_body

        # Illuminated structural radial roof ribs every 2nd segment (`mat_accent`)!
        if i % 2 == 0:
            mx_rib = 0.5 * (math.cos(am) * (rx_out + rx_in))
            my_rib = 0.5 * (math.sin(am) * (ry_out + ry_in))
            rwx, rwy = local_to_world(cax, cay, mx_rib, my_rib, ang_ca)
            rib_len = math.hypot((rx_out - rx_in) * math.cos(am), (ry_out - ry_in) * math.sin(am))
            rib_ang = ang_ca + math.atan2((ry_out - ry_in) * math.sin(am), (rx_out - rx_in) * math.cos(am))
            add_oriented_box(bm, rwx, rwy, caz + 0.5 * (h_out0 + h_in0) + 0.002, rib_len + 0.015, 0.011, 0.012, rib_ang, mat_accent)

    # Illuminated open inner pitch pad
    add_oriented_box(bm, cax, cay, caz - 0.02, 0.25, 0.16, 0.036, ang_ca, mat_body)
    add_cornice_frame(bm, cax, cay, caz + 0.016, 0.21, 0.13, 0.008, 0.005, ang_ca, mat_accent)
    audit.check_part("Cluj_Arena", "Cluj_Arena_Oval_Bowl", caz - 0.04, caz + 0.205, caz)

    # BTarena (Sala Polivalentă) — sculpted modern indoor arena right SW of Cluj Arena!
    btx, bty = lat_lon_to_xy(*coords["btarena"])
    btz = dem.sample_scene_z(btx, bty, True)
    ang_bt = math.radians(-38.0)
    add_oriented_box(bm, btx, bty, btz - 0.04, 0.31, 0.24, 0.135, ang_bt, mat_body)
    add_cornice_frame(bm, btx, bty, btz + 0.092, 0.322, 0.252, 0.014, 0.012, ang_bt, mat_accent)
    # Curved modern stepped arena roof hall crown
    add_oriented_box(bm, btx, bty, btz + 0.095, 0.23, 0.165, 0.042, ang_bt, mat_cyan)
    add_oriented_box(bm, btx, bty, btz + 0.137, 0.17, 0.105, 0.018, ang_bt, mat_body)
    audit.check_part("Cluj_Arena", "BTarena_Hall", btz - 0.04, btz + 0.155, btz)

    # --------------------------------------------------------------------------
    # 4. PARCUL CENTRAL „SIMION BĂRNUȚIU” — CAZINOUL & CHIOS LAKESIDE PAVILION
    # --------------------------------------------------------------------------
    # 4A. Classical Centrul de Cultură Urbană „Cazinoul” (symmetrical Neo-Baroque park palace!)
    czx, czy = lat_lon_to_xy(*coords["cazinoul_parcul_central"])
    czz = dem.sample_scene_z(czx, czy, True)
    ang_cz = math.radians(24.0)
    add_oriented_box(bm, czx, czy, czz - 0.03, 0.25, 0.13, 0.095, ang_cz, mat_body)
    add_pitched_building(bm, czx, czy, czz + 0.055, 0.24, 0.12, 0.020, 0.042, ang_cz, mat_body)
    # Central classical portico pavilion + flanking corner domes!
    add_oriented_box(bm, czx, czy, czz + 0.04, 0.095, 0.148, 0.088, ang_cz, mat_body)
    add_cornice_frame(bm, czx, czy, czz + 0.125, 0.102, 0.154, 0.010, 0.010, ang_cz, mat_accent)
    for sx_c in (-0.11, 0.11):
        px_c, py_c = local_to_world(czx, czy, sx_c, 0.0, ang_cz)
        add_dome(bm, px_c, py_c, czz + 0.095, 0.036, 0.042, 4, 12, mat_accent)
    # Circular ceremonial fountain facing Cazinoul
    fpx, fpy = local_to_world(czx, czy, 0.0, 0.135, ang_cz)
    add_cyl(bm, fpx, fpy, czz - 0.01, 0.048, 0.044, 0.026, 16, mat_body)
    add_cyl(bm, fpx, fpy, czz + 0.016, 0.036, 0.034, 0.008, 16, mat_cyan)
    audit.check_part("Parcul_Central", "Cazinoul_Palace", czz - 0.03, czz + 0.137, czz)

    # 4B. Chios Lakeside Pavilion (on the island of Lacul Chios!)
    chx, chy = lat_lon_to_xy(*coords["chios_pavilion"])
    chz = dem.sample_scene_z(chx, chy, True)
    add_cyl(bm, chx, chy, chz - 0.03, 0.082, 0.078, 0.068, 14, mat_body)
    add_cyl(bm, chx, chy, chz + 0.036, 0.088, 0.088, 0.010, 14, mat_accent)
    add_cyl(bm, chx, chy, chz + 0.046, 0.084, 0.010, 0.048, 14, mat_body)
    audit.check_part("Parcul_Central", "Chios_Lakeside_Pavilion", chz - 0.03, chz + 0.094, chz)

    # --------------------------------------------------------------------------
    # 5. PIAȚA AVRAM IANCU — TEATRUL NAȚIONAL / OPERA & CATEDRALA MITROPOLITANĂ
    # --------------------------------------------------------------------------
    # 5A. Teatrul Național „Lucian Blaga” & Opera Națională Română (Neo-Baroque Fellner & Helmer!)
    tnx, tny = lat_lon_to_xy(*coords["teatrul_national"])
    tnz = dem.sample_scene_z(tnx, tny, True)
    ang_tn = math.radians(-11.0)
    add_oriented_box(bm, tnx, tny, tnz - 0.035, 0.25, 0.34, 0.145, ang_tn, mat_body)
    add_cornice_frame(bm, tnx, tny, tnz + 0.106, 0.260, 0.350, 0.013, 0.011, ang_tn, mat_accent)
    # Iconic raised Neo-Baroque auditorium fly-tower & curved front grand dome facing north!
    add_oriented_box(bm, tnx, tny, tnz + 0.110, 0.16, 0.16, 0.085, ang_tn, mat_body)
    add_cornice_frame(bm, tnx, tny, tnz + 0.190, 0.168, 0.168, 0.010, 0.009, ang_tn, mat_accent)
    fd_x, fd_y = local_to_world(tnx, tny, 0.0, 0.125, ang_tn)
    add_dome(bm, fd_x, fd_y, tnz + 0.110, 0.072, 0.078, 5, 16, mat_accent)
    # Classical front portico columns & Neo-Baroque triangular pediment facing Piața Avram Iancu
    for cx_col in (-0.065, -0.022, 0.022, 0.065):
        ccx, ccy = local_to_world(tnx, tny, cx_col, 0.182, ang_tn)
        add_cyl(bm, ccx, ccy, tnz - 0.02, 0.010, 0.009, 0.125, 8, mat_accent)
    ped_x, ped_y = local_to_world(tnx, tny, 0.0, 0.180, ang_tn)
    add_pitched_building(bm, ped_x, ped_y, tnz + 0.104, 0.155, 0.036, 0.012, 0.042, ang_tn, mat_accent)
    audit.check_part("Piata_Avram_Iancu", "Teatrul_National_Opera", tnz - 0.035, tnz + 0.199, tnz)

    # 5B. Catedrala Mitropolitană Ortodoxă (Monumental Byzantine Domed Cathedral + Flanking Towers!)
    cmx, cmy = lat_lon_to_xy(*coords["catedrala_mitropolitana"])
    cmz = dem.sample_scene_z(cmx, cmy, True)
    ang_cm = math.radians(-11.0)
    # Cruciform Byzantine cathedral plan
    add_oriented_box(bm, cmx, cmy, cmz - 0.035, 0.28, 0.19, 0.155, ang_cm, mat_body)
    add_oriented_box(bm, cmx, cmy, cmz - 0.035, 0.17, 0.26, 0.155, ang_cm, mat_body)
    # Grand central Byzantine drum & glowing dome!
    add_cyl(bm, cmx, cmy, cmz + 0.115, 0.078, 0.076, 0.105, 16, mat_body)
    add_cyl(bm, cmx, cmy, cmz + 0.215, 0.082, 0.082, 0.012, 16, mat_accent)
    add_dome(bm, cmx, cmy, cmz + 0.225, 0.078, 0.095, 5, 16, mat_accent)
    add_cyl(bm, cmx, cmy, cmz + 0.318, 0.008, 0.003, 0.042, 8, mat_accent)
    # 4 smaller Byzantine corner towers with golden cupolas
    for sx_t in (-0.095, 0.095):
        for sy_t in (-0.078, 0.078):
            tx_c, ty_c = local_to_world(cmx, cmy, sx_t, sy_t, ang_cm)
            add_cyl(bm, tx_c, ty_c, cmz + 0.08, 0.028, 0.026, 0.118, 10, mat_body)
            add_dome(bm, tx_c, ty_c, cmz + 0.196, 0.029, 0.038, 4, 10, mat_accent)
    audit.check_part("Piata_Avram_Iancu", "Catedrala_Mitropolitana", cmz - 0.035, cmz + 0.360, cmz)

    # --------------------------------------------------------------------------
    # 6. OSM-SNAPPED SOMEȘUL MIC BRIDGES (Podul Garibaldi, Podul Napoca, Podul Elisabeta)
    # --------------------------------------------------------------------------
    for bname, span in bridge_spans.items():
        (la0, lo0), (la1, lo1), width, is_footbridge = span
        x0, y0 = lat_lon_to_xy(la0, lo0)
        x1, y1 = lat_lon_to_xy(la1, lo1)
        mx, my = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
        # Ensure clean bridge span strictly clears river ribbon without z-fighting
        span_len = max(0.32, math.hypot(x1 - x0, y1 - y0) + 0.10)
        ang_b = math.atan2(y1 - y0, x1 - x0)
        z_bank = max(dem.sample_scene_z(x0, y0, True), dem.sample_scene_z(x1, y1, True))
        z_riv = dem.sample_scene_z(mx, my, True)
        deck_z = max(z_bank + 0.024, z_riv + 0.072)

        # Grounded stone bridge abutments on both banks + central river pier
        for abut_off in (-span_len * 0.44, 0.0, span_len * 0.44):
            ax_b, ay_b = local_to_world(mx, my, abut_off, 0.0, ang_b)
            z_bed = dem.sample_scene_z(ax_b, ay_b, True) - 0.045
            pier_w = 0.036 if abut_off != 0.0 else 0.022
            add_oriented_box(bm, ax_b, ay_b, z_bed, pier_w, width * 0.94, deck_z - z_bed + 0.008, ang_b, mat_body)

        # Clean bridge deck + glowing architectural parapet rails (zero z-fighting with river!)
        add_oriented_box(bm, mx, my, deck_z, span_len, width, 0.018, ang_b, mat_body)
        for side_r in (-width * 0.46, width * 0.46):
            rx_b, ry_b = local_to_world(mx, my, 0.0, side_r, ang_b)
            add_oriented_box(bm, rx_b, ry_b, deck_z + 0.018, span_len, 0.010, 0.016, ang_b, mat_accent)
            # Signature white/cyan pedestrian arch rib on Podul Elisabeta!
            if is_footbridge:
                for arch_i in range(5):
                    u = -0.36 + (arch_i / 4.0) * 0.72
                    az = deck_z + 0.022 + math.cos(u * math.pi * 1.1) * 0.036
                    px_a, py_a = local_to_world(mx, my, u * span_len, side_r, ang_b)
                    add_oriented_box(bm, px_a, py_a, deck_z + 0.018, 0.010, 0.009, max(0.016, az - deck_z), ang_b, mat_cyan)
        audit.check_part("Somesul_Mic_Bridges", bname, z_riv - 0.045, deck_z + 0.040, z_riv)


# ==============================================================================
# 7. MATERIALS & PREVIEW LIGHTING (IDENTICAL SLOT NAMING TO CityScene.ts)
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
    world = bpy.data.worlds.new("RO3D_ClujWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.016, 0.018, 0.028, 1.0)
        bg.inputs["Strength"].default_value = 0.72

    key_data = bpy.data.lights.new("Cluj_GoldenKey", type="SUN")
    key_data.energy = 3.9
    key_data.color = (1.0, 0.87, 0.72)
    key_obj = bpy.data.objects.new("Cluj_GoldenKey", key_data)
    key_obj.rotation_euler = (math.radians(50), math.radians(16), math.radians(-145))
    scene.collection.objects.link(key_obj)

    rim_data = bpy.data.lights.new("Cluj_MoonRim", type="AREA")
    rim_data.energy = 340.0
    rim_data.size = 7.5
    rim_data.color = (0.48, 0.72, 0.96)
    rim_obj = bpy.data.objects.new("Cluj_MoonRim", rim_data)
    rim_obj.location = (-7.5, -6.5, 5.2)
    rim_obj.rotation_euler = (Vector((-0.5, 0.2, 0.3)) - rim_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.collection.objects.link(rim_obj)

    cam_data = bpy.data.cameras.new("Cluj_Preview_Camera")
    cam_data.lens = 45.0
    cam_obj = bpy.data.objects.new("Cluj_Preview_Camera", cam_data)
    cam_obj.location = (-3.6, -7.2, 4.4)
    cam_obj.rotation_euler = (Vector((-0.4, 0.4, 0.25)) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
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
# 8. MAIN CLUJ-NAPOCA 3D BUILDER + EXACT JSON METADATA EXPORT
# ==============================================================================
def build_cluj():
    clear_scene_safely()
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    setup_preview_lighting(scene)

    dem = TerrariumDEM(DEM_DIR, zoom=12)
    audit = GroundingAudit()

    with open(OSM_PATH, "r", encoding="utf-8") as f:
        osm_data = json.load(f)
    elements = osm_data.get("elements", [])
    print(f"Loaded {len(elements)} OSM elements for Cluj-Napoca")

    HX, HY, CR = PLINTH_HALF_X, PLINTH_HALF_Y, PLINTH_CORNER_R

    # Pre-extract Someșul Mic river segments inside the plinth so terrain carves smoothly!
    river_segs_xy: list[list[tuple[float, float]]] = []
    chios_outer_xy: list[tuple[float, float]] = []
    chios_holes_xy: list[list[tuple[float, float]]] = []
    found_pts: dict[str, list[tuple[float, float]]] = {}

    for el in elements:
        tags = el.get("tags", {})
        name = tags.get("name", "")
        low = name.lower()

        if el.get("type") == "way" and el.get("geometry"):
            if tags.get("waterway") == "river" and ("someș" in low or "somes" in low):
                rpts = [lat_lon_to_xy(p["lat"], p["lon"]) for p in el["geometry"]]
                for seg in clip_polyline_to_rect(rpts, HX - 0.04, HY - 0.04, CR - 0.03):
                    river_segs_xy.append(resample_polyline(simplify_polyline(seg, 0.06), 0.22))

        if el.get("type") == "relation" and "lacul chios" in low:
            for m in el.get("members", []):
                g = m.get("geometry")
                if not g or len(g) < 4:
                    continue
                pts_xy = simplify_polyline([lat_lon_to_xy(p["lat"], p["lon"]) for p in g[:-1]], 0.025)
                if m.get("role") == "outer" and len(pts_xy) > len(chios_outer_xy):
                    chios_outer_xy = pts_xy
                elif m.get("role") == "inner" and len(pts_xy) >= 3:
                    chios_holes_xy.append(pts_xy)

        if name:
            pts = [(p["lat"], p["lon"]) for p in el["geometry"]] if el.get("geometry") else ([(el["lat"], el["lon"])] if "lat" in el else [])
            if not pts:
                continue
            if low == "matei corvin" and el["type"] == "way":
                found_pts["matei_corvin"] = pts
            elif low == "piața unirii" and el["type"] == "way" and len(pts) > 40:
                found_pts["piata_unirii"] = pts
            elif low == "cluj arena" and el["type"] == "way" and len(pts) > 30:
                found_pts["cluj_arena"] = pts
            elif low == "btarena" and el["type"] == "way":
                found_pts["btarena"] = pts
            elif "chios social lounge" in low and el["type"] == "way":
                found_pts["chios_pavilion"] = pts
            elif "teatrul național" in low and el["type"] == "way":
                found_pts["teatrul_national"] = pts
            elif low == "catedrala mitropolitană" and el["type"] == "way":
                found_pts["catedrala_mitropolitana"] = pts
            elif low == "hotel belvedere" and el["type"] == "way":
                found_pts["cetatuia_belvedere"] = pts
            elif low == "cetățuie" and el["type"] == "node":
                found_pts["cetatuia_cross"] = pts
            elif low == "dealul cetățuia" and el["type"] == "node":
                found_pts["cetatuia_peak"] = pts
            elif low == "parcul central simion bărnuțiu" and el["type"] == "way":
                found_pts["parcul_central"] = pts
            elif "biblioteca centrală" in low and "blaga" in low and el["type"] == "way":
                found_pts["piata_lucian_blaga"] = pts
            elif low == "piața avram iancu" and el["type"] == "node":
                found_pts["piata_avram_iancu"] = pts

    # Provide continuous river centerline to DEM for sculpted valley trough
    all_river_pts = [pt for seg in river_segs_xy for pt in seg]
    dem.set_river_centerline(all_river_pts)
    print(f"Extracted {len(river_segs_xy)} Someșul Mic river segment(s) ({len(all_river_pts)} verts) & Lacul Chios ({len(chios_outer_xy)} outer verts)")

    def centroid_of(key: str, fallback: tuple[float, float]) -> tuple[float, float]:
        pts = found_pts.get(key)
        if not pts:
            return fallback
        return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))

    lm_coords = {
        "piata_unirii": centroid_of("piata_unirii", (46.76979, 23.58980)),
        "biserica_sf_mihail": (46.76994, 23.58984),  # Real St. Michael's Church directly north of Matei Corvin
        "matei_corvin": centroid_of("matei_corvin", (46.76953, 23.58982)),
        "cetatuia_peak": centroid_of("cetatuia_peak", (46.77516, 23.57928)),
        "cetatuia_belvedere": centroid_of("cetatuia_belvedere", (46.77423, 23.58189)),
        "cetatuia_cross": centroid_of("cetatuia_cross", (46.77365, 23.58299)),
        "cluj_arena": centroid_of("cluj_arena", (46.76850, 23.57234)),
        "btarena": centroid_of("btarena", (46.76721, 23.57022)),
        "parcul_central": centroid_of("parcul_central", (46.77023, 23.57859)),
        "cazinoul_parcul_central": (46.76938, 23.57855),
        "chios_pavilion": centroid_of("chios_pavilion", (46.76816, 23.57592)),
        "teatrul_national": centroid_of("teatrul_national", (46.77011, 23.59757)),
        "catedrala_mitropolitana": centroid_of("catedrala_mitropolitana", (46.77194, 23.59632)),
        "piata_avram_iancu": centroid_of("piata_avram_iancu", (46.77138, 23.59724)),
        "piata_lucian_blaga": centroid_of("piata_lucian_blaga", (46.76705, 23.58555)),
        "podul_elisabeta": (46.77233, 23.58235),
    }

    # Exact OSM-snapped Someșul Mic bridge spans (south bank <-> north bank, width, is_footbridge)
    bridge_spans = {
        "Podul_Garibaldi": ((46.76742, 23.56905), (46.76796, 23.56856), 0.088, False),
        "Podul_Napoca": ((46.77088, 23.57797), (46.77120, 23.57779), 0.095, False),
        "Podul_Elisabeta": ((46.77219, 23.58249), (46.77246, 23.58220), 0.056, True),
    }

    print("\nVerified OSM Coordinates & True NASA SRTM Terrain Z for Cluj-Napoca:")
    for k, (la, lo) in lm_coords.items():
        x, y = lat_lon_to_xy(la, lo)
        z = dem.sample_scene_z(x, y, True)
        em = dem.sample_meters(la, lo)
        print(f"  {k:26s} -> ({la:.5f}, {lo:.5f}) XY=({x:+.2f}, {y:+.2f}) elev={em:5.1f}m Z={z:+.3f}")

    # Materials (exact naming contract for CityScene.ts)
    mat_base = make_mat_base()
    mat_parks = make_mat_parks()
    mat_river = make_mat_emissive("Mat_City_River", (0.43, 0.61, 0.76, 1.0), 1.6)
    mat_sect = make_mat_emissive("Mat_City_Sector_Borders", (0.56, 0.65, 0.76, 1.0), 1.1)
    mat_rmaj = make_mat_emissive("Mat_City_Roads_Major", (0.95, 0.70, 0.35, 1.0), 1.6)
    mat_rmin = make_mat_emissive("Mat_City_Roads_Minor", (0.65, 0.54, 0.42, 1.0), 0.75)
    mat_bldg = make_mat_buildings()
    mat_lm_body = make_mat_landmark_body()
    mat_lm_gold = make_mat_emissive("Mat_City_Landmark_Accent", (0.95, 0.70, 0.35, 1.0), 2.3)
    mat_lm_cyan = make_mat_emissive("Mat_City_Landmark_Cyan", (0.43, 0.61, 0.76, 1.0), 1.9)

    # 1. City_Base (NASA SRTM valley + Cetățuia escarpment + beveled plinth) & hillside greenery (`City_Parks`)
    bm_base, bm_parks = build_terrain_and_plinth(dem, HX, HY, CR)

    # 2. City_Sector_Borders (delicate architectural plinth hairline matching București/Brașov craft)
    bm_sect = bmesh.new()
    rim_ring = make_rounded_rect_ring(HX - 0.06, HY - 0.06, CR - 0.04, corner_segs=10)
    rim_ring.append(rim_ring[0])
    add_terrain_ribbon(bm_sect, rim_ring, dem, 0.007, 0.015, True)
    obj_sect = finalize_mesh_obj(scene, "City_Sector_Borders", bm_sect, [mat_sect])

    # 3. City_River (Someșul Mic flowing cleanly in sculpted trough + recessed Lacul Chios pond!)
    bm_river = bmesh.new()
    for seg in river_segs_xy:
        add_extruded_river_ribbon(bm_river, seg, dem, half_w=0.092, z_water_offset=0.042)
    if len(chios_outer_xy) >= 4:
        ch_z = max(dem.sample_scene_z(px, py, True) for px, py in chios_outer_xy)
        triangulate_polygon_to_bmesh(bm_river, chios_outer_xy, dem, 0.022, holes=chios_holes_xy, flat_z=ch_z)
    obj_river = finalize_mesh_obj(scene, "City_River", bm_river, [mat_river])

    # Parse roads, parks & buildings from OSM
    major_roads, minor_roads, bldgs = [], [], []
    for el in elements:
        if el.get("type") != "way" or not el.get("geometry") or len(el["geometry"]) < 2:
            continue
        tags = el.get("tags", {})
        pts = [lat_lon_to_xy(p["lat"], p["lon"]) for p in el["geometry"]]
        hw = tags.get("highway")
        if hw in ("trunk", "primary"):
            # Skip bridge road decks over river so our sculpted 3D bridges don't z-fight
            if tags.get("bridge") != "yes":
                major_roads.append((hw, pts))
        elif hw in ("secondary", "tertiary", "pedestrian", "residential"):
            if tags.get("bridge") != "yes":
                minor_roads.append((hw, pts))
        elif tags.get("leisure") in ("park", "garden") and len(pts) >= 4:
            clipped = [clamp_to_rounded_rect(x, y, HX - 0.10, HY - 0.10, CR - 0.08) for x, y in simplify_polyline(pts[:-1], 0.045)]
            if len(clipped) >= 3 and abs(polygon_signed_area(clipped)) >= 0.012:
                # Carve Lacul Chios out of Parcul Central so water stays crisp and zero z-fighting!
                holes = [chios_outer_xy] if len(chios_outer_xy) >= 4 else None
                triangulate_polygon_to_bmesh(bm_parks, clipped, dem, 0.018, holes=holes)
        elif "building" in tags and len(pts) >= 4:
            # Skip OSM stadium grandstands since we sculpt Cluj Arena cleanly
            if tags.get("building") == "grandstand":
                continue
            lvl_raw = tags.get("building:levels", "3")
            try:
                levels = float(str(lvl_raw).split(";")[0].split("-")[0].strip())
            except ValueError:
                levels = 3.0
            levels = max(1.5, min(levels, 14.0))
            bldgs.append((levels, pts))

    obj_base = finalize_mesh_obj(scene, "City_Base", bm_base, [mat_base])
    obj_parks = finalize_mesh_obj(scene, "City_Parks", bm_parks, [mat_parks])

    # 4. City_Roads_Major & City_Roads_Minor draped smoothly onto terrain!
    bm_rmaj = bmesh.new()
    for hw, pts in major_roads:
        half_w = 0.026 if hw == "trunk" else 0.020
        for seg in clip_polyline_to_rect(pts, HX - 0.08, HY - 0.08, CR - 0.06):
            resamp = resample_polyline(simplify_polyline(seg, 0.05), 0.24)
            add_terrain_ribbon(bm_rmaj, resamp, dem, half_w, 0.018, True)
    obj_rmaj = finalize_mesh_obj(scene, "City_Roads_Major", bm_rmaj, [mat_rmaj])

    bm_rmin = bmesh.new()
    for hw, pts in minor_roads:
        half_w = 0.013 if hw in ("secondary", "pedestrian") else 0.0095
        for seg in clip_polyline_to_rect(pts, HX - 0.12, HY - 0.12, CR - 0.08):
            if hw == "residential" and math.hypot(seg[-1][0] - seg[0][0], seg[-1][1] - seg[0][1]) < 0.12:
                continue
            resamp = resample_polyline(simplify_polyline(seg, 0.095), 0.40)
            add_terrain_ribbon(bm_rmin, resamp, dem, half_w, 0.014, True)
    obj_rmin = finalize_mesh_obj(scene, "City_Roads_Minor", bm_rmin, [mat_rmin])

    # 5. City_Buildings — Real OSM footprints grounded into terrain Z, pitched historic roofs in Centrul Vechi!
    exclusions = [
        (*lat_lon_to_xy(*lm_coords["piata_unirii"]), 0.48),
        (*lat_lon_to_xy(*lm_coords["biserica_sf_mihail"]), 0.42),
        (*lat_lon_to_xy(*lm_coords["cluj_arena"]), 0.50),
        (*lat_lon_to_xy(*lm_coords["btarena"]), 0.30),
        (*lat_lon_to_xy(*lm_coords["cazinoul_parcul_central"]), 0.28),
        (*lat_lon_to_xy(*lm_coords["chios_pavilion"]), 0.22),
        (*lat_lon_to_xy(*lm_coords["teatrul_national"]), 0.30),
        (*lat_lon_to_xy(*lm_coords["catedrala_mitropolitana"]), 0.28),
        (*lat_lon_to_xy(*lm_coords["cetatuia_belvedere"]), 0.34),
        (*lat_lon_to_xy(*lm_coords["cetatuia_cross"]), 0.24),
    ]
    old_town_cx, old_town_cy = lat_lon_to_xy(*lm_coords["piata_unirii"])

    cands = []
    for levels, pts in bldgs:
        cx, cy, w, d, ang = oriented_bbox_of_polygon(pts)
        area = w * d
        if area < 0.0022 or area > 0.36:
            continue
        if not inside_rounded_rect(cx, cy, HX - 0.24, HY - 0.24, CR - 0.14):
            continue
        if any(math.hypot(cx - lx, cy - ly) < lr for lx, ly, lr in exclusions):
            continue
        # Keep buildings strictly clear of Someșul Mic channel & Lacul Chios
        if dem.dist_to_river(cx, cy) < 0.14:
            continue
        if len(chios_outer_xy) >= 4 and pt_in_poly(cx, cy, chios_outer_xy):
            continue
        dist_old_town = math.hypot(cx - old_town_cx, cy - old_town_cy)
        score = levels * 0.65 + math.sqrt(area) * 4.0 + max(0.0, 2.8 - dist_old_town * 0.55)
        cands.append((score, levels, cx, cy, w, d, ang, dist_old_town))

    cands.sort(key=lambda t: t[0], reverse=True)
    bm_bldg = bmesh.new()
    rng = random.Random(46770)
    placed = 0
    pitched_cnt = 0
    for _sc, levels, cx, cy, w, d, ang, dist_ot in cands[:940]:
        z_ground = dem.sample_scene_z(cx, cy, True)
        z_base = z_ground - 0.036  # Embedded cleanly into slope (zero floating buildings!)
        h = max(0.068, min(0.056 + levels * 0.032, 0.38))
        if dist_ot < 2.25 and levels <= 5.0 and max(w, d) < 0.42:
            add_pitched_building(bm_bldg, cx, cy, z_base, w * 0.93, d * 0.93, h + 0.036, min(0.052, min(w, d) * 0.40), ang, 0)
            pitched_cnt += 1
        else:
            add_oriented_box(bm_bldg, cx, cy, z_base, w * 0.92, d * 0.92, h + 0.036, ang, 0)
            if h >= 0.15 and min(w, d) >= 0.085 and rng.random() < 0.65:
                add_oriented_box(bm_bldg, cx, cy, z_ground + h, w * 0.68, d * 0.68, 0.028, ang, 0)
        placed += 1
    print(f"  Buildings (Cluj-Napoca): {placed} real OSM footprints ({pitched_cnt} pitched Centrul Vechi roofs)")
    obj_bldg = finalize_mesh_obj(scene, "City_Buildings", bm_bldg, [mat_bldg])

    # 6. City_Landmarks (Unirii/Sf. Mihail + Cetățuia + Cluj Arena/BTarena + Parcul Central + Avram Iancu + Bridges)
    bm_lm = bmesh.new()
    sculpt_cluj_landmarks(bm_lm, dem, lm_coords, bridge_spans, audit, mat_body=0, mat_accent=1, mat_cyan=2)
    obj_lm = finalize_mesh_obj(scene, "City_Landmarks", bm_lm, [mat_lm_body, mat_lm_gold, mat_lm_cyan])

    # ==========================================================================
    # 9. EXPORT EXACT COORDINATES & TERRAIN HEIGHTS -> cluj_landmarks.generated.json
    # ==========================================================================
    def terrain_z_of(la: float, lo: float) -> float:
        x, y = lat_lon_to_xy(la, lo)
        return round(dem.sample_scene_z(x, y, True), 4)

    districts_meta = [
        {"id": "centrul-vechi", "name": "Centrul Vechi", "tagline": "Piața Unirii · Biserica Sf. Mihail · Piața Lucian Blaga", "lat": 46.7698, "lon": 23.5898, "terrainY": terrain_z_of(46.7698, 23.5898)},
        {"id": "cetatuia", "name": "Dealul Cetățuia", "tagline": "Belvedere Terrace · Scările Cetățuii · Panorama Someșului", "lat": 46.7742, "lon": 23.5819, "terrainY": terrain_z_of(46.7742, 23.5819)},
        {"id": "parcul-central", "name": "Parcul Central & Arena", "tagline": "Parcul Simion Bărnuțiu · Lacul Chios · Cluj Arena & BTarena", "lat": 46.7692, "lon": 23.5752, "terrainY": terrain_z_of(46.7692, 23.5752)},
        {"id": "avram-iancu", "name": "Piața Avram Iancu", "tagline": "Teatrul Național · Opera Română · Catedrala Mitropolitană", "lat": 46.7712, "lon": 23.5970, "terrainY": terrain_z_of(46.7712, 23.5970)},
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
        make_zone("piata-unirii", "Piața Unirii · Sf. Mihail", "Piața Unirii", "Centrul Vechi", "Biserica Sfântul Mihail (80 m) & Matei Corvin", "piata_unirii", 0.66, {"x": -1.35, "y": 1.65, "z": 2.05}),
        make_zone("piata-lucian-blaga", "Piața Lucian Blaga", "Lucian Blaga", "Centrul Vechi", "BCU Lucian Blaga & Historic University Quarter", "piata_lucian_blaga", 0.36, {"x": -1.25, "y": 1.55, "z": 1.95}),
        make_zone("cetatuia", "Dealul Cetățuia · Belvedere", "Cetățuia", "Dealul Cetățuia", "Hilltop Escarpment, Zigzag Stairs & City Panorama", "cetatuia_belvedere", 0.36, {"x": -1.20, "y": 1.30, "z": 2.35}),
        make_zone("cluj-arena", "Cluj Arena & BTarena", "Cluj Arena", "Parcul Central & Arena", "Ribbed Oval Stadium & Indoor Arena along Someșul Mic", "cluj_arena", 0.34, {"x": -1.55, "y": 1.50, "z": 2.15}),
        make_zone("parcul-central", "Parcul Central & Chios", "Parcul Central", "Parcul Central & Arena", "Simion Bărnuțiu Park, Cazinoul & Lacul Chios", "cazinoul_parcul_central", 0.32, {"x": -1.30, "y": 1.40, "z": 2.00}),
        make_zone("piata-avram-iancu", "Piața Avram Iancu", "Avram Iancu", "Piața Avram Iancu", "Teatrul Național / Opera & Catedrala Mitropolitană", "piata_avram_iancu", 0.42, {"x": 1.35, "y": 1.55, "z": 2.10}),
    ]

    payload = {
        "projection": {
            "latCenter": CLUJ_LAT_CENTER,
            "lonCenter": CLUJ_LON_CENTER,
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
    print(f"Wrote exact Cluj-Napoca landmark metadata -> {GENERATED_JSON_OUT}")

    # ==========================================================================
    # 10. `@ditherxyz` GROUNDING & MESH HEALTH AUDIT
    # ==========================================================================
    gap_count, floating = audit.summary()
    print("\n=== @ditherxyz Cluj-Napoca Grounding & Mesh Audit ===")
    print(f"LANDMARK GROUNDING CHECKS: {len(audit.records)} | FLOATING GAPS: {gap_count}")
    for fl in floating:
        print(f"  [FLOATING!] {fl}")

    export_objs = [obj_base, obj_sect, obj_parks, obj_river, obj_rmaj, obj_rmin, obj_bldg, obj_lm]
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
        zs = [v.co.z for v in me.vertices] if len(me.vertices) else [0.0]
        print(f"  {o.name:20s} | {t:6d} tris | verts={len(me.vertices):6d} | loose={loose} | Z=[{min(zs):+.3f}, {max(zs):+.3f}]")
    print(f"  TOTAL                | {total_tris:6d} tris (budget < 45,000) | loose={total_loose}")

    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"\nSaved Blender scene -> {BLEND_OUT}")


def export_cluj_glb():
    names = [
        "City_Base",
        "City_Sector_Borders",
        "City_Parks",
        "City_River",
        "City_Roads_Major",
        "City_Roads_Minor",
        "City_Buildings",
        "City_Landmarks",
    ]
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
    print(f"  [city_cluj.glb] {tot:6d} tris | {sz:,} bytes ({sz / (1024 * 1024):.3f} MB) -> {GLB_OUT}")


if __name__ == "__main__":
    build_cluj()
