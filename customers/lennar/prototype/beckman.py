"""A1 package: Beckman (HOU / Watermill) - floor plan, facades P/Q/S, sheets, metadata sidecar.
Spec units are feet; DXF units are inches (INSUNITS=1). Sheets are ARCH D (36x24) at 1/4" = 1'-0"."""
import json, math
import ezdxf
from ezdxf import const
from ezdxf.enums import TextEntityAlignment
from ezdxf.math import Vec2
from ezdxf.render import mleader
from shapely.geometry import Polygon, LineString, box
from shapely.ops import unary_union

FT = 12.0
SCALE = 48  # 1/4" = 1'-0"
H_NOTE, H_LABEL, H_TITLE = 4.5, 6.0, 9.0  # model inches (3/32", 1/8", 3/16" plotted)
EXT_T, INT_T, WET_T = 0.5, 4 / 12, 0.5
import pathlib
HERE = pathlib.Path(__file__).resolve().parent
MATL_DESC = json.load(open(HERE.parent / "materials.json"))

META = {
    "plan_code": "1318", "plan_name": "Beckman", "division": "HOU", "collection": "Watermill",
    "archetype": "A1", "variant": "A1-45-3BR-compact", "revision": 2, "product_type": "Single-family detached",
    "stories": 1, "beds": 3, "baths_full": 2, "baths_half": 0, "garage": {"bays": 2, "load": "front"},
    "owner_suite": "main floor, rear corner", "next_gen": False, "flex_room": False,
    "footprint_ft": {"width": 35, "depth": 51}, "min_lot_width_ft": 45, "lot_assumed": {"width": 45, "depth": 110},
    "setbacks_assumed_ft": {"front": 20, "side": 5, "rear": 10}, "foundation": "slab",
    "plate_height_ft": 9, "roof_pitch": "5:12 main, 8:12 front gables", "overhang_in": 12,
    "swing_drawn": "L", "swings_available": ["L", "R"],
    "public_reference": {"name": "Beckman", "community": "Grand Magnolia", "beds": 3, "baths": 2, "garage": 2,
                         "sf": 1318, "url": "https://www.lennar.com/new-homes/texas/houston/magnolia/grand-magnolia/watermill-collection/beckman"},
    "generated": True, "geometry_source": "archetype A1 rules (not traced)",
}

ZONES = [  # id, label, type, rect (x0,y0,x1,y1) ft from front-left; y toward rear
    ("garage", "GARAGE", "uncond", (0, 0, 20, 22)), ("porch", "PORCH", "uncond", (20, 0, 24, 7)),
    ("hall", "ENTRY", "service", (20, 7, 24, 29)), ("bed2", "BED 2", "secondary", (24, 0, 35, 12)),
    ("bed3", "BED 3", "secondary", (24, 12, 35, 24)), ("bath2", "BATH 2", "wet", (24, 24, 32, 29)),
    ("linen", "LIN", "service", (32, 24, 35, 29)), ("pantry", "PANTRY", "service", (0, 22, 6, 29)),
    ("drop", "DROP ZONE", "service", (6, 22, 14, 29)), ("laundry", "LAUNDRY", "wet", (14, 22, 20, 29)),
    ("kitchen", "KITCHEN", "living", (0, 29, 23, 38)), ("dining", "DINING", "living", (0, 38, 23, 44)),
    ("family", "FAMILY", "living", (0, 44, 23, 51)), ("ownbath", "OWNER'S BATH", "wet", (23, 29, 29, 37)),
    ("wic", "WIC", "owner", (29, 29, 35, 37)), ("ownbed", "OWNER'S BEDROOM", "owner", (23, 37, 35, 51)),
    ("patio", "COVERED PATIO", "uncond", (0, 51, 16, 61)),
]
HEATED = {"secondary", "owner", "living", "service", "wet"}
ENVELOPE = [(0, 0), (20, 0), (20, 7), (24, 7), (24, 0), (35, 0), (35, 51), (0, 51)]
INT_WALLS = [  # x0,y0,x1,y1,thickness
    (0, 22, 20, 22, INT_T), (20, 7, 20, 29, INT_T), (24, 7, 24, 29, INT_T), (24, 12, 35, 12, INT_T),
    (24, 24, 35, 24, INT_T), (32, 24, 32, 29, INT_T), (0, 29, 20, 29, INT_T), (23, 29, 35, 29, WET_T),
    (6, 22, 6, 29, INT_T), (14, 22, 14, 29, INT_T), (23, 29, 23, 37, WET_T), (23, 37, 23, 51, INT_T),
    (29, 29, 29, 37, INT_T), (23, 37, 35, 37, INT_T),
]
# openings: kind, orient (h = wall along x, v = along y), wall center, a, b, thickness, hinge, swing dir
OPENINGS = [
    ("door", "h", 7.25, 20.5, 23.5, EXT_T, 20.5, +1), ("door", "h", 22, 8.67, 11.33, INT_T, 8.67, +1),
    ("cased", "h", 29, 7, 13, INT_T, None, 0), ("door", "h", 29, 1.5, 3.83, INT_T, 1.5, -1),
    ("door", "v", 14, 23.5, 26, INT_T, 23.5, +1), ("door", "v", 24, 8.5, 11.17, INT_T, 8.5, +1),
    ("door", "v", 24, 20.83, 23.5, INT_T, 23.5, +1), ("door", "v", 24, 25, 27.33, INT_T, 27.33, +1),
    ("door", "v", 32, 25, 27, INT_T, 25, +1), ("door", "v", 23, 38.5, 41.17, INT_T, 38.5, +1),
    ("door", "h", 37, 24, 26.33, INT_T, 24, -1), ("door", "h", 37, 30, 32.33, INT_T, 32.33, -1),
    ("slider", "h", 50.75, 4, 10, EXT_T, None, 0), ("ohd", "h", 0.25, 2, 18, EXT_T, None, 0),
    ("window", "h", 0.25, 27, 32, EXT_T, None, 0), ("window", "v", 34.75, 16, 19, EXT_T, None, 0),
    ("window", "h", 50.75, 26.5, 31.5, EXT_T, None, 0), ("window", "v", 34.75, 43, 46, EXT_T, None, 0),
    ("window", "h", 50.75, 13, 19, EXT_T, None, 0), ("window", "v", 0.25, 32, 35, EXT_T, None, 0),
    ("window", "v", 0.25, 39.5, 42.5, EXT_T, None, 0), ("window", "v", 0.25, 11, 14, EXT_T, None, 0),
]
FIXTURES = [  # label, rect
    ("", (21, 29.5, 22.83, 37.5)), ("SINK", (21.1, 32.5, 22.7, 34.5)), ("ISLAND", (9, 32, 15, 34.5)),
    ("", (0.5, 29.5, 2.5, 37.5)), ("TUB", (29.5, 24.2, 31.83, 28.83)), ("WC", (27.8, 24.2, 29.3, 26.5)),
    ("VAN", (24.2, 27, 27.5, 28.83)), ("SHWR", (26, 29.25, 28.83, 32.25)), ("WC", (23.3, 29.3, 24.8, 31.6)),
    ("VAN", (23.3, 33, 25.1, 36.5)), ("W", (17.5, 22.2, 19.83, 24.7)), ("D", (17.5, 24.8, 19.83, 27.3)),
]
FACADES = {
    "P": {"style": "Traditional", "desc": "Brick front, louvered shutters, recessed covered porch, front gable over garage",
          "gables": [(-0.5, 20.5)], "dutch": False, "wainscot": None, "field": "BRK-01", "gable_fill": "SID-01"},
    "Q": {"style": "Dutch gable", "desc": "Brick wainscot, lap siding above, shutters, Dutch-gable roof peak",
          "gables": [], "dutch": True, "wainscot": ("BRK-01", 3.0), "field": "SID-01", "gable_fill": "SID-01"},
    "S": {"style": "Brick and stone", "desc": "Stone wainscot, brick above, shutters, Dutch-gable peak and bedroom gable with batten",
          "gables": [(23.5, 35.5)], "dutch": True, "wainscot": ("STN-01", 3.5), "field": "BRK-01", "gable_fill": "SID-02"},
}
HATCH = {"BRK-01": ("AR-BRSTD", 1.5, 0), "STN-01": ("GRAVEL", 14.0, 0), "ROF-01": ("AR-RROOF", 4.0, 0),
         "SID-01": ("LAP7", None, 0), "SID-02": ("BATTEN16", None, 90)}
CUSTOM_PATTERNS = {"LAP7": [[0.0, (0, 0), (0, 7.0), []]], "BATTEN16": [[0.0, (0, 0), (0, 16.0), []]]}

LAYERS = {
    "A-WALL": 7, "A-WALL-PATT": 8, "A-DOOR": 3, "A-GLAZ": 4, "A-FIXT": 8, "A-AREA": 6, "A-ROOM-TAG": 7,
    "A-ANNO-TEXT": 7, "A-ANNO-DIMS": 2, "A-ANNO-TTLB": 7, "A-ELEV-OTLN": 7, "A-ELEV-OPNG": 4, "A-ROOF": 7,
    "OPT-PATIO-EXT": 30, "C-PROP": 7, "G-VPRT": 8,
}
for f in FACADES:
    LAYERS.update({f"FAC-{f}-ELEV": 7, f"FAC-{f}-MATL": 8, f"FAC-{f}-ANNO": 2})


def P(x, y):
    return (x * FT, y * FT)


def rect_pts(r):
    x0, y0, x1, y1 = r
    return [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]


def setup_doc():
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 1
    doc.header["$MEASUREMENT"] = 0
    doc.styles.new("PLAN-TEXT", dxfattribs={"font": "arial.ttf"})
    for name, color in LAYERS.items():
        doc.layers.add(name, color=color)
    doc.layers.get("A-AREA").dxf.plot = 0
    doc.layers.get("G-VPRT").dxf.plot = 0
    doc.layers.get("OPT-PATIO-EXT").off()
    # room tag block
    rt = doc.blocks.new("ROOM_TAG")
    for tag, y, h in (("NAME", 3.5, H_LABEL), ("SIZE", -3.5, H_NOTE)):
        a = rt.add_attdef(tag, insert=(0, y), height=h, dxfattribs={"style": "PLAN-TEXT"})
        a.set_placement((0, y), align=TextEntityAlignment.MIDDLE_CENTER)
    a = rt.add_attdef("AREA", insert=(0, -9), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT"})
    a.set_placement((0, -9), align=TextEntityAlignment.MIDDLE_CENTER)
    a.is_invisible = True
    # material tag block (content of the MATL multileader)
    mt = doc.blocks.new("MATL_TAG")
    mt.add_lwpolyline([(0, -4), (30, -4), (30, 4), (0, 4)], close=True)
    a = mt.add_attdef("CODE", insert=(15, 0), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT"})
    a.set_placement((15, 0), align=TextEntityAlignment.MIDDLE_CENTER)
    a = mt.add_attdef("DESC", insert=(34, 0), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT"})
    a.set_placement((34, 0), align=TextEntityAlignment.MIDDLE_LEFT)
    st = doc.mleader_styles.duplicate_entry("Standard", "MATL")
    st.dxf.arrow_head_size = 3.0
    st.dxf.landing_gap_size = 1.0
    st.dxf.dogleg_length = 6.0
    # title block (paper inches)
    tb = doc.blocks.new("TB_ARCH_D")
    tb.add_lwpolyline([(0.5, 0.5), (35.5, 0.5), (35.5, 23.5), (0.5, 23.5)], close=True, dxfattribs={"const_width": 0.04})
    tb.add_line((31.5, 0.5), (31.5, 23.5))
    tb.add_text("LENNAR", height=0.45, dxfattribs={"style": "PLAN-TEXT"}).set_placement((33.5, 22.4), align=TextEntityAlignment.MIDDLE_CENTER)
    tb.add_text("PLAN LIBRARY POC - GENERATED", height=0.12, dxfattribs={"style": "PLAN-TEXT"}).set_placement(
        (33.5, 21.8), align=TextEntityAlignment.MIDDLE_CENTER)
    fields = [("DIVISION", 20.6), ("COLLECTION", 19.8), ("PLAN_NAME", 18.8), ("PLAN_CODE", 17.8), ("FACADE", 16.8),
              ("SWING", 15.8), ("REVISION", 14.8), ("DATE", 13.8), ("SCALE", 3.4), ("SHEET_TITLE", 2.4), ("SHEET", 1.2)]
    for tag, y in fields:
        tb.add_line((31.5, y - 0.45), (35.5, y - 0.45))
        tb.add_text(tag.replace("_", " "), height=0.09, dxfattribs={"style": "PLAN-TEXT"}).set_placement(
            (31.65, y + 0.25), align=TextEntityAlignment.LEFT)
        h = 0.45 if tag == "SHEET" else (0.2 if tag in ("PLAN_NAME", "SHEET_TITLE") else 0.16)
        a = tb.add_attdef(tag, insert=(31.65, y - 0.1), height=h, dxfattribs={"style": "PLAN-TEXT"})
        a.set_placement((31.65, y - 0.1), align=TextEntityAlignment.LEFT)
    return doc


def pattern_fill(hatch, code):
    name, scale, angle = HATCH[code]
    if name in CUSTOM_PATTERNS:
        hatch.set_pattern_fill(name, definition=CUSTOM_PATTERNS[name], scale=1.0, angle=angle)
    else:
        hatch.set_pattern_fill(name, scale=scale, angle=angle)


def holeless(pg):
    """Split a polygon at the x-extents of its holes so every piece is hole-free (viewer-proof hatching)."""
    from shapely.ops import split
    if not pg.interiors:
        return [pg]
    pieces = [pg]
    for x in sorted({round(v, 4) for r in pg.interiors for v in (r.bounds[0], r.bounds[2])}):
        cut = LineString([(x, -1e4), (x, 1e4)])
        pieces = [q for p in pieces for q in split(p, cut).geoms]
    return [q for q in pieces if q.geom_type == "Polygon"]


def add_region(msp, geom, layer, code=None, solid_color=None, outline_layer=None):
    polys = [geom] if geom.geom_type == "Polygon" else list(getattr(geom, "geoms", []))
    for pg in polys:
        if pg.is_empty or pg.area < 1e-4:
            continue
        for piece in holeless(pg):
            if piece.area < 1e-4:
                continue
            h = msp.add_hatch(color=solid_color or 256, dxfattribs={"layer": layer})
            if code:
                pattern_fill(h, code)
                h.set_xdata("PLANLIB", [(1000, "MATL"), (1000, code)])
            h.paths.add_polyline_path([P(*c) for c in piece.exterior.coords[:-1]], is_closed=True, flags=const.BOUNDARY_PATH_EXTERNAL)
        if outline_layer:
            msp.add_lwpolyline([P(*c) for c in pg.exterior.coords[:-1]], close=True, dxfattribs={"layer": outline_layer})
            for ring in pg.interiors:
                msp.add_lwpolyline([P(*c) for c in ring.coords[:-1]], close=True, dxfattribs={"layer": outline_layer})


def opening_box(o):
    kind, ori, c, a, b, t = o[:6]
    return box(a, c - t / 2 - 0.05, b, c + t / 2 + 0.05) if ori == "h" else box(c - t / 2 - 0.05, a, c + t / 2 + 0.05, b)


def draw_plan(msp):
    env = Polygon(ENVELOPE)
    walls = env.difference(env.buffer(-EXT_T, join_style=2))
    for x0, y0, x1, y1, t in INT_WALLS:
        walls = walls.union(LineString([(x0, y0), (x1, y1)]).buffer(t / 2, cap_style=2, join_style=2))
    walls = unary_union(walls).difference(unary_union([opening_box(o) for o in OPENINGS]))
    add_region(msp, walls, "A-WALL-PATT", solid_color=8, outline_layer="A-WALL")
    dxa = {"layer": "A-DOOR"}
    for kind, ori, c, a, b, t, hinge, s in OPENINGS:
        w = b - a
        if kind == "door":
            other = b if hinge == a else a
            face = c + s * t / 2
            if ori == "h":
                leaf_end, jamb, ctr = (hinge, face + s * w), (other, face), (hinge, face)
            else:
                leaf_end, jamb, ctr = (face + s * w, hinge), (face, other), (face, hinge)
            msp.add_line(P(*ctr), P(*leaf_end), dxfattribs=dxa)
            a1 = math.degrees(math.atan2(leaf_end[1] - ctr[1], leaf_end[0] - ctr[0]))
            a2 = math.degrees(math.atan2(jamb[1] - ctr[1], jamb[0] - ctr[0]))
            start, end = (a1, a2) if (a2 - a1) % 360 == 90 else (a2, a1)
            msp.add_arc(P(*ctr), w * FT, start, end, dxfattribs=dxa)
        elif kind in ("window", "slider", "ohd"):
            lay = "A-DOOR" if kind == "ohd" else "A-GLAZ"
            offs = (-t / 2, t / 2, 0) if kind == "window" else ((-t / 2, t / 2) if kind == "ohd" else (-t / 2, t / 2, -0.06, 0.06))
            for d in offs:
                if kind == "slider" and abs(d) < 0.1:
                    mid = (a + b) / 2
                    seg = (a, mid + 0.25) if d < 0 else (mid - 0.25, b)
                else:
                    seg = (a, b)
                p0, p1 = ((seg[0], c + d), (seg[1], c + d)) if ori == "h" else ((c + d, seg[0]), (c + d, seg[1]))
                msp.add_line(P(*p0), P(*p1), dxfattribs={"layer": lay})
            if kind == "ohd":
                msp.add_line(P(a, 7.5), P(b, 7.5), dxfattribs={"layer": "A-DOOR", "linetype": "DASHED", "ltscale": 0.25})
    for label, r in FIXTURES:
        msp.add_lwpolyline(rect_pts(r), close=True, dxfattribs={"layer": "A-FIXT"})
        if label:
            cx, cy = (r[0] + r[2]) / 2, (r[1] + r[3]) / 2
            msp.add_text(label, height=3.5, dxfattribs={"layer": "A-FIXT", "style": "PLAN-TEXT"}).set_placement(
                P(cx, cy), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_lwpolyline(rect_pts((0, 51, 16, 61)), close=True, dxfattribs={"layer": "A-WALL", "linetype": "DASHED", "ltscale": 0.5})
    msp.add_lwpolyline(rect_pts((16, 51, 22, 61)), close=True, dxfattribs={"layer": "OPT-PATIO-EXT", "linetype": "DASHED"})
    msp.add_text("OPT: EXTENDED PATIO +6'", height=H_NOTE, dxfattribs={"layer": "OPT-PATIO-EXT", "style": "PLAN-TEXT"}).set_placement(
        P(19, 56), align=TextEntityAlignment.MIDDLE_CENTER)
    rooms, heated = [], 0
    for zid, label, ztype, r in ZONES:
        x0, y0, x1, y1 = r
        w, d, area = x1 - x0, y1 - y0, (x1 - x0) * (y1 - y0)
        pl = msp.add_lwpolyline(rect_pts(r), close=True, dxfattribs={"layer": "A-AREA"})
        pl.set_xdata("PLANLIB", [(1000, zid), (1000, ztype), (1040, float(area))])
        if ztype in HEATED:
            heated += area
        rooms.append({"id": zid, "name": label.title(), "type": ztype, "w_ft": w, "d_ft": d, "area_sf": area})
        if zid in ("linen",):
            continue
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if zid == "hall":
            cy = 18
        if zid == "kitchen":
            cy = 35.5
        ref = msp.add_blockref("ROOM_TAG", P(cx, cy), dxfattribs={"layer": "A-ROOM-TAG"})
        ref.add_auto_attribs({"NAME": label, "SIZE": f"{w}'-0\" x {d}'-0\"" if w >= 6 else f"{w}'x{d}'",
                              "AREA": f"{area} SF"})
    # dimensions
    ov = {"dimtxt": H_NOTE, "dimtsz": 3.0, "dimexo": 3.0, "dimexe": 3.0, "dimgap": 1.5, "dimtxsty": "PLAN-TEXT"}
    dim = {"layer": "A-ANNO-DIMS"}

    def ldim(base, p1, p2, angle=0):
        span = abs((p2[1] - p1[1]) if angle == 90 else (p2[0] - p1[0]))
        msp.add_linear_dim(base=P(*base), p1=P(*p1), p2=P(*p2), angle=angle, text=f"{span:g}'-0\"",
                           dimstyle="EZ_M_100_H25_CM", override=ov, dxfattribs=dim).render()

    for a, b in ((0, 20), (20, 24), (24, 35)):
        ldim((0, -4), (a, 0), (b, 0))
    ldim((0, -8), (0, 0), (35, 0))
    for a, b in ((0, 22), (22, 51)):
        ldim((-4, 0), (0, a), (0, b), 90)
    ldim((-8, 0), (0, 0), (0, 51), 90)
    for a, b in ((0, 12), (12, 24), (24, 29), (29, 37), (37, 51)):
        ldim((39, 0), (35, a), (35, b), 90)
    t = msp.add_text("FLOOR PLAN - 1,317 SF HEATED", height=H_TITLE, dxfattribs={"layer": "A-ANNO-TEXT", "style": "PLAN-TEXT"})
    t.set_placement(P(17.5, -13), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text("SCALE: 1/4\" = 1'-0\"", height=H_NOTE, dxfattribs={"layer": "A-ANNO-TEXT", "style": "PLAN-TEXT"}).set_placement(
        P(17.5, -15.5), align=TextEntityAlignment.MIDDLE_CENTER)
    return rooms, heated


# ---------------- elevations (x ft across the front, y ft above grade) -----------------
FF, PLATE, EAVE_B, EAVE_T, OH = 0.67, 9.67, 9.25, 9.75, 1.0
HIP_APEX = (17.5, EAVE_T + (17.5 + OH) * 5 / 12)
DUTCH_Y = 14.5
OPEN_ELEV = {"garage_door": (2, 0, 18, 7), "front_door": (20.5, FF, 23.5, FF + 6.67),
             "window": (27, FF + 3.0, 32, FF + 8.0)}
SHUTTERS = [(25.6, FF + 3.0, 26.85, FF + 8.0), (32.15, FF + 3.0, 33.4, FF + 8.0)]


def gable_tri(x0, x1, pitch=8 / 12):
    mid = (x0 + x1) / 2
    return Polygon([(x0, EAVE_T), (x1, EAVE_T), (mid, EAVE_T + (mid - x0) * pitch)])


def draw_elevation(msp, code, ox):
    f = FACADES[code]
    L = lambda n: f"FAC-{code}-{n}"
    tr = lambda g: __import__("shapely.affinity", fromlist=["translate"]).translate(g, xoff=ox)
    wall = box(0, 0, 35, EAVE_B)
    openings = unary_union([box(*r) for r in OPEN_ELEV.values()])
    shutters = unary_union([box(*r) for r in SHUTTERS])
    field_wall = wall.difference(openings).difference(shutters)
    hip = Polygon([(-OH, EAVE_T), (35 + OH, EAVE_T), HIP_APEX])
    gables = unary_union([gable_tri(a, b) for a, b in f["gables"]]) if f["gables"] else Polygon()
    roof = hip.difference(gables)
    dutch_face = Polygon()
    if f["dutch"]:
        dutch_face = roof.intersection(box(-5, DUTCH_Y, 40, 30))
        roof = roof.difference(dutch_face)
    fascia = box(-OH, EAVE_B, 35 + OH, EAVE_T)
    # materials
    if f["wainscot"]:
        wcode, wh = f["wainscot"]
        add_region(msp, tr(field_wall.intersection(box(0, 0, 35, wh))), L("MATL"), wcode)
        add_region(msp, tr(field_wall.difference(box(0, 0, 35, wh))), L("MATL"), f["field"])
        msp.add_line(P(ox, wh), P(ox + 35, wh), dxfattribs={"layer": L("ELEV")})
    else:
        add_region(msp, tr(field_wall), L("MATL"), f["field"])
    add_region(msp, tr(roof), L("MATL"), "ROF-01", outline_layer="A-ROOF")
    for g in ([gables] if gables.geom_type == "Polygon" else list(getattr(gables, "geoms", []))):
        if g.is_empty:
            continue
        inner = g.buffer(-0.45, join_style=2)
        add_region(msp, tr(inner), L("MATL"), f["gable_fill"])
        for ring in (g, inner):
            msp.add_lwpolyline([P(ox + x, y) for x, y in ring.exterior.coords[:-1]], close=True, dxfattribs={"layer": L("ELEV")})
    if not dutch_face.is_empty:
        add_region(msp, tr(dutch_face), L("MATL"), f["gable_fill"], outline_layer=L("ELEV"))
        half = (HIP_APEX[1] - DUTCH_Y) * 12 / 5 + 0.75
        msp.add_lwpolyline([P(ox + x, y) for x, y in ((17.5 - half, DUTCH_Y), (17.5 + half, DUTCH_Y))], dxfattribs={"layer": L("ELEV"), "const_width": 2})
    msp.add_lwpolyline([P(ox + x, y) for x, y in fascia.exterior.coords[:-1]], close=True, dxfattribs={"layer": L("ELEV")})
    msp.add_lwpolyline([P(ox + x, y) for x, y in wall.exterior.coords[:-1]], close=True, dxfattribs={"layer": "A-ELEV-OTLN"})
    for x in (20, 24):  # recessed porch jambs
        msp.add_line(P(ox + x, 0), P(ox + x, EAVE_B), dxfattribs={"layer": "A-ELEV-OTLN"})
    msp.add_line(P(ox - 3, 0), P(ox + 38, 0), dxfattribs={"layer": "A-ELEV-OTLN", "lineweight": 50})
    # openings
    op = {"layer": "A-ELEV-OPNG"}
    gx0, gy0, gx1, gy1 = OPEN_ELEV["garage_door"]
    msp.add_lwpolyline(rect_pts(OPEN_ELEV["garage_door"]).__class__([P(ox + x, y) for x, y in box(*OPEN_ELEV["garage_door"]).exterior.coords[:-1]]), close=True, dxfattribs=op)
    for i in range(1, 4):
        y = gy0 + i * (gy1 - gy0) / 4
        msp.add_line(P(ox + gx0, y), P(ox + gx1, y), dxfattribs=op)
    for i in range(1, 8):  # top-row lites
        x = gx0 + i * (gx1 - gx0) / 8
        msp.add_line(P(ox + x, gy0 + 5.25), P(ox + x, gy1), dxfattribs=op)
    dx0, dy0, dx1, dy1 = OPEN_ELEV["front_door"]
    for r in ((dx0, dy0, dx1, dy1), (dx0 + 0.6, dy0 + 3.6, dx1 - 0.6, dy1 - 0.4), (dx0 + 0.6, dy0 + 0.4, dx1 - 0.6, dy0 + 3.2)):
        msp.add_lwpolyline([P(ox + x, y) for x, y in box(*r).exterior.coords[:-1]], close=True, dxfattribs=op)
    wx0, wy0, wx1, wy1 = OPEN_ELEV["window"]
    msp.add_lwpolyline([P(ox + x, y) for x, y in box(*OPEN_ELEV["window"]).exterior.coords[:-1]], close=True, dxfattribs=op)
    msp.add_line(P(ox + wx0, (wy0 + wy1) / 2), P(ox + wx1, (wy0 + wy1) / 2), dxfattribs=op)
    msp.add_line(P(ox + (wx0 + wx1) / 2, wy0), P(ox + (wx0 + wx1) / 2, wy1), dxfattribs=op)
    msp.add_lwpolyline([P(ox + x, y) for x, y in box(wx0 - 0.3, wy0 - 0.35, wx1 + 0.3, wy0).exterior.coords[:-1]], close=True, dxfattribs=op)
    for s in SHUTTERS:
        msp.add_lwpolyline([P(ox + x, y) for x, y in box(*s).exterior.coords[:-1]], close=True, dxfattribs={"layer": L("ELEV")})
        for i in range(1, 12):
            y = s[1] + i * (s[3] - s[1]) / 12
            msp.add_line(P(ox + s[0] + 0.15, y), P(ox + s[2] - 0.15, y), dxfattribs={"layer": L("ELEV")})
    # level marks + pitch notes
    tx = {"layer": L("ANNO"), "style": "PLAN-TEXT"}
    for y, lab in ((FF, "F.F. 0'-0\""), (PLATE, "PLATE 9'-0\"")):
        msp.add_line(P(ox - 4.5, y), P(ox - 0.5, y), dxfattribs={"layer": L("ANNO")})
        msp.add_text(lab, height=H_NOTE, dxfattribs=tx).set_placement(P(ox - 4.5, y + 0.35), align=TextEntityAlignment.LEFT)
    from shapely.geometry import Point
    lp = (29, 12.9) if gables.is_empty or not gables.buffer(1.0).contains(Point(29, 12.9)) else (6.5, 11.6)
    msp.add_text("5:12", height=H_NOTE, dxfattribs=tx).set_placement(P(ox + lp[0], lp[1]), align=TextEntityAlignment.MIDDLE_CENTER)
    for a, b in f["gables"]:
        msp.add_text("8:12", height=H_NOTE, dxfattribs=tx).set_placement(P(ox + (a + b) / 2, EAVE_T + 1.6), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text(f"FRONT ELEVATION - {code}", height=H_TITLE, dxfattribs=tx).set_placement(P(ox + 17.5, -2.4), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text(f"{f['style'].upper()}  |  SCALE: 1/4\" = 1'-0\"  |  12\" OVERHANG U.N.O.", height=H_NOTE, dxfattribs=tx).set_placement(
        P(ox + 17.5, -4.2), align=TextEntityAlignment.MIDDLE_CENTER)
    # material callouts (MATL multileaders with block attributes)
    anchors = {"ROF-01": (27, 12.2), "TRM-01": (34.5, EAVE_B + 0.25), "GAR-01": (16.5, 2.5), "DOR-01": (22.8, 4.5),
               "WIN-01": (30.5, 7), "SHT-01": (33, 5.5), "POR-01": (21, 8.5)}
    if f["gables"]:
        a, b = f["gables"][0]
        anchors[f["gable_fill"]] = (b - 4.5, EAVE_T + 1.2)
    if f["dutch"]:
        anchors[f["gable_fill"]] = (19.5, DUTCH_Y + 0.8)
    if f["wainscot"]:
        anchors[f["wainscot"][0]] = (26, 1.2)
        anchors[f["field"]] = (34.3, 7.5) if f["field"] == "BRK-01" else (34.3, 6.5)
    else:
        anchors[f["field"]] = (34.3, 6.5)
    used = []
    for i, (mcode, (ax, ay)) in enumerate(sorted(anchors.items(), key=lambda kv: -kv[1][1])):
        ly = 18.5 - i * 1.55
        ml = msp.add_multileader_block(style="MATL", dxfattribs={"layer": L("ANNO")})
        ml.set_content(name="MATL_TAG", alignment=mleader.BlockAlignment.insertion_point)
        ml.set_attribute("CODE", mcode)
        ml.set_attribute("DESC", MATL_DESC[mcode].upper())
        ml.add_leader_line(mleader.ConnectionSide.left, [Vec2(P(ox + ax, ay))])
        ml.build(insert=Vec2(P(ox + 38.5, ly)))
        used.append(mcode)
    msp.add_text("ELV-01: " + MATL_DESC["ELV-01"].upper(), height=H_NOTE, dxfattribs=tx).set_placement(
        P(ox + 38.5, 18.5 - len(used) * 1.55 - 0.5), align=TextEntityAlignment.LEFT)
    return sorted(used)


def add_sheet(doc, name, sheet, title, facade, center_model, view_h_ft=22 * 4):
    lay = doc.layouts.new(name)
    lay.page_setup(size=(36, 24), margins=(0, 0, 0, 0), units="inch")
    ref = lay.add_blockref("TB_ARCH_D", (0, 0), dxfattribs={"layer": "A-ANNO-TTLB"})
    ref.add_auto_attribs({"DIVISION": "HOUSTON (HOU)", "COLLECTION": "WATERMILL", "PLAN_NAME": "BECKMAN",
                          "PLAN_CODE": META["plan_code"], "FACADE": facade, "SWING": "L", "REVISION": "02",
                          "DATE": "2026-09-24", "SCALE": "1/4\" = 1'-0\"", "SHEET_TITLE": title, "SHEET": sheet})
    lay.add_viewport(center=(16, 12), size=(30.5, 22.5), view_center_point=P(*center_model),
                     view_height=22.5 * SCALE, dxfattribs={"layer": "G-VPRT"})
    return lay


def build(out_dir):
    doc = setup_doc()
    msp = doc.modelspace()
    rooms, heated = draw_plan(msp)
    facades_meta = []
    for i, code in enumerate(("P", "Q", "S")):
        ox = 110 + i * 75
        used = draw_elevation(msp, code, ox)
        facades_meta.append({"label": code, "style": FACADES[code]["style"], "description": FACADES[code]["desc"],
                             "materials": used, "model_space_origin_ft": [ox, 0]})
    add_sheet(doc, "A1.0 Floor Plan", "A1.0", "FLOOR PLAN", "ALL", (19, 23))
    for i, code in enumerate(("P", "Q", "S")):
        add_sheet(doc, f"A2.{i + 1} Elevation - Facade {code}", f"A2.{i + 1}", f"FRONT ELEVATION - {code}", code,
                  (110 + i * 75 + 26, 8))
    doc.layouts.delete("Layout1")
    base = f"{META['plan_code']}_{META['plan_name']}_{META['swing_drawn']}"
    doc.saveas(f"{out_dir}/{base}.dxf")
    wet = sum(r["area_sf"] for r in rooms if r["type"] == "wet")
    meta = {**META, "heated_sf": heated, "wet_rooms_sf": wet, "garage_sf": 440,
            "rooms": [r for r in rooms if r["type"] != "uncond" or r["id"] in ("garage", "porch", "patio")],
            "facades": facades_meta,
            "options": [{"code": "OPT-PATIO-EXT", "label": "Extended covered patio +6'", "layer": "OPT-PATIO-EXT"}],
            "sheets": ["A1.0 Floor Plan", "A2.1 Elevation - Facade P", "A2.2 Elevation - Facade Q", "A2.3 Elevation - Facade S"],
            "drawing_standard": {"units": "inches", "text_style": "PLAN-TEXT", "text_heights_in": [H_NOTE, H_LABEL, H_TITLE],
                                 "area_layer": "A-AREA", "material_callout": "MATL multileader, block MATL_TAG (CODE, DESC)",
                                 "facade_layers": "FAC-<label>-ELEV / -MATL / -ANNO", "option_layers": "OPT-<code>"}}
    json.dump(meta, open(f"{out_dir}/{base}.meta.json", "w"), indent=2)
    return doc, base, meta


if __name__ == "__main__":
    doc, base, meta = build(str(HERE.parent / "fixtures/beckman"))
    print(base, meta["heated_sf"], meta["wet_rooms_sf"], [f["materials"] for f in meta["facades"]])
