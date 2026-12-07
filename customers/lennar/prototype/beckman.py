"""A1 package: Beckman (HOU / Watermill) - floor plan, facades P/Q/S, sheets, metadata sidecar.

Spec units are feet; DXF units are inches (INSUNITS=1). Sheets are ARCH D (36x24) at 1/4" = 1'-0".

Drawing styles change presentation only; geometry, layers, blocks and metadata are the same in all of them:
  A  Linework   black wall poche, no material hatching, keynoted materials
  B  Tonal      dark gray poche, flat gray material tones, keynoted materials
  C  Technical  light gray poche, light material hatching, keynoted materials, full dimensions (house style,
                used for the committed fixture)
Plot with PLAT-MONO.ctb (written next to the DXF): every color plots black except the gray ACIs 8, 9 and
250-254, which plot as the grays defined in GRAYS. Lineweights come from the layers.

Usage: python beckman.py [--style A|B|C] [--out DIR]
"""
import argparse
import io
import json
import math
import pathlib
import struct
import zlib

import ezdxf
from ezdxf import const
from ezdxf.addons import acadctb
from ezdxf.enums import TextEntityAlignment as TA
from ezdxf.math import Vec2
from ezdxf.render import mleader
from shapely.affinity import translate
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import split, unary_union

FT = 12.0
SCALE = 48  # 1/4" = 1'-0"
H_NOTE, H_LABEL, H_TITLE = 4.5, 6.0, 9.0  # model inches (3/32", 1/8", 3/16" plotted)
EXT_T, INT_T, WET_T = 0.5, 4 / 12, 0.5
HERE = pathlib.Path(__file__).resolve().parent
MATL_DESC = json.load(open(HERE.parent / "materials.json"))
CTB_NAME = "PLAT-MONO.ctb"
TEXT_W = 0.9  # width factor; TEXT/ATTRIB carry their own (group 41), so every entity sets it
GRAYS = {8: (128, 128, 128), 9: (192, 192, 192), 250: (66, 66, 66), 251: (138, 138, 138),
         252: (182, 182, 182), 253: (212, 212, 212), 254: (236, 236, 236)}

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
ROOM_NAMES = {"wic": "WIC", "linen": "Linen"}  # schedule names where the tag label is an abbreviation
# room tag placement (ft); rooms not listed are tagged at their center. None = no tag.
TAG_AT = {"hall": (22, 18), "kitchen": (18.2, 33.6), "laundry": (15.9, 27.7), "bath2": (26.0, 25.9),
          "ownbath": (26.8, 33.4), "porch": (22, 3.6), "linen": None, "garage": (10, 12)}
TAG_SIZE = {"garage", "bed2", "bed3", "kitchen", "dining", "family", "ownbed", "patio"}  # rooms that show W x D
TAG_SMALL = {"pantry", "drop", "laundry", "bath2", "ownbath", "wic", "porch", "hall"}  # names at H_NOTE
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
FACADES = {
    "P": {"style": "Traditional", "desc": "Brick front, louvered shutters, recessed covered porch, front gable over garage",
          "gables": [(-0.5, 20.5)], "dutch": False, "wainscot": None, "field": "BRK-01", "gable_fill": "SID-01"},
    "Q": {"style": "Dutch gable", "desc": "Brick wainscot, lap siding above, shutters, Dutch-gable roof peak",
          "gables": [], "dutch": True, "wainscot": ("BRK-01", 3.0), "field": "SID-01", "gable_fill": "SID-01"},
    "S": {"style": "Brick and stone", "desc": "Stone wainscot, brick above, shutters, Dutch-gable peak and bedroom gable with batten",
          "gables": [(23.5, 35.5)], "dutch": True, "wainscot": ("STN-01", 3.5), "field": "BRK-01", "gable_fill": "SID-02"},
}
HATCH = {"BRK-01": ("AR-BRSTD", 1.5, 0), "STN-01": ("AR-B816", 1.0, 0), "ROF-01": ("AR-RROOF", 6.0, 0),
         "SID-01": ("LAP7", None, 0), "SID-02": ("BATTEN16", None, 90)}
CUSTOM_PATTERNS = {"LAP7": [[0.0, (0, 0), (0, 7.0), []]], "BATTEN16": [[0.0, (0, 0), (0, 16.0), []]]}
# flat tones (ACI grays, see GRAYS) for style B; non-material keys tone openings and the porch recess
TONES = {"ROF-01": 251, "BRK-01": 252, "STN-01": 251, "SID-01": 254, "SID-02": 253,
         "GLASS": 250, "DOOR": 253, "SHUTTER": 251, "PORCH": 251}

# layer: (ACI color, lineweight in 1/100 mm). Colors only matter on screen; PLAT-MONO.ctb plots them black
# except grays. Styles override a few entries below.
LAYERS = {
    "A-WALL": (7, 50), "A-WALL-PATT": (7, 0), "A-DOOR": (3, 13), "A-GLAZ": (4, 13), "A-FIXT": (8, 13),
    "A-FLOR-PATT": (254, 0), "A-AREA": (6, 13), "A-ROOM-TAG": (7, 18), "A-ANNO-TEXT": (7, 18),
    "A-ANNO-DIMS": (2, 13), "A-ANNO-TTLB": (7, 25), "A-ELEV-OTLN": (7, 35), "A-ELEV-OPNG": (4, 18),
    "A-ELEV-GRND": (7, 70), "A-ROOF": (7, 35), "OPT-PATIO-EXT": (30, 13), "C-PROP": (7, 25), "G-VPRT": (8, 13),
}
for _f in FACADES:
    LAYERS.update({f"FAC-{_f}-ELEV": (7, 18), f"FAC-{_f}-MATL": (8, 5), f"FAC-{_f}-ANNO": (2, 13)})

STYLES = {
    "A": {"name": "Linework", "elev": "lines", "floor_tone": False, "dims": "min", "size": "short",
          "layers": {"A-WALL-PATT": (7, 0), "A-ANNO-DIMS": (8, 13)}},
    "B": {"name": "Tonal", "elev": "tones", "floor_tone": True, "dims": "min", "size": "short",
          "layers": {"A-WALL-PATT": (250, 0), "A-WALL": (7, 25), "A-ANNO-DIMS": (8, 13),
                     **{f"FAC-{f}-MATL": (8, 0) for f in FACADES}}},
    "C": {"name": "Technical", "elev": "hatch", "floor_tone": False, "dims": "full", "size": "full",
          "layers": {"A-WALL-PATT": (252, 0), **{f"FAC-{f}-MATL": (252, 5) for f in FACADES}}},
}


def P(x, y):
    return (x * FT, y * FT)


def rect_pts(r):
    x0, y0, x1, y1 = r
    return [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]


def rounded(r, rad):
    """Closed lwpolyline points (x, y, bulge) in inches for a rectangle with rounded corners (all in ft)."""
    x0, y0, x1, y1 = r
    b = math.tan(math.radians(90) / 4)
    pts = [(x0 + rad, y0, 0), (x1 - rad, y0, b), (x1, y0 + rad, 0), (x1, y1 - rad, b),
           (x1 - rad, y1, 0), (x0 + rad, y1, b), (x0, y1 - rad, 0), (x0, y0 + rad, b)]
    return [(x * FT, y * FT, bb) for x, y, bb in pts]


def pill(w, h):
    """Pill outline centered on the origin, inches, as (x, y, bulge)."""
    r = h / 2
    return [(-w / 2 + r, -r, 0), (w / 2 - r, -r, 1), (w / 2 - r, r, 0), (-w / 2 + r, r, 1)]


def write_ctb(path):
    ctb = acadctb.new_ctb()
    ctb.description = "Plat monochrome: all colors black except gray ACIs 8, 9, 250-254; lineweight by object"
    for aci in range(1, 256):
        ctb[aci].color = GRAYS.get(aci, (255, 255, 255) if aci == 255 else (0, 0, 0))
    # ezdxf's ctb.save() packs the header with native "LLL" (8-byte ints on 64-bit Linux/macOS), which breaks
    # the 60-byte header AutoCAD expects; write it with explicit 4-byte little-endian ints instead.
    body = io.StringIO()
    ctb.write_content(body)
    raw = (body.getvalue() + chr(0)).encode()
    comp = zlib.compress(raw)
    with open(path, "wb") as fh:
        fh.write(b"PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec")
        fh.write(struct.pack("<LLL", zlib.adler32(comp), len(raw), len(comp)))
        fh.write(comp)


def text(space, s, at, h, align=TA.LEFT, color=None, layer=None):
    attribs = {"style": "PLAN-TEXT", "width": TEXT_W}
    if color is not None:
        attribs["color"] = color
    if layer:
        attribs["layer"] = layer
    space.add_text(s, height=h, dxfattribs=attribs).set_placement(at, align=align)


def setup_doc(st):
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 1
    doc.header["$MEASUREMENT"] = 0
    doc.header["$LWDISPLAY"] = 1
    doc.header["$PSLTSCALE"] = 1  # linetype dashes are sized in paper inches inside viewports
    doc.appids.add("PLANLIB")
    doc.styles.new("PLAN-TEXT", dxfattribs={"font": "arial.ttf", "width": TEXT_W})
    for name, (color, lw) in {**LAYERS, **st["layers"]}.items():
        doc.layers.add(name, color=color, lineweight=lw)
    doc.layers.get("A-AREA").dxf.plot = 0
    doc.layers.get("G-VPRT").dxf.plot = 0
    doc.layers.get("OPT-PATIO-EXT").off()
    # dimension style: architectural ticks, text above the line
    ds = doc.dimstyles.duplicate_entry("Standard", "PLAN-DIM")
    for k, v in {"dimtxt": H_NOTE, "dimtsz": 2.5, "dimasz": 2.5, "dimexo": 3.0, "dimexe": 2.0, "dimgap": 1.5,
                 "dimtad": 1, "dimtih": 0, "dimtoh": 0, "dimdec": 0, "dimclrd": 256, "dimclre": 256,
                 "dimclrt": 256, "dimlwd": -1, "dimlwe": -1}.items():
        ds.dxf.set(k, v)
    ds.dxf.dimtxsty = "PLAN-TEXT"
    # room tag block
    rt = doc.blocks.new("ROOM_TAG")
    for tag, y, h in (("NAME", 3.2, H_LABEL), ("SIZE", -3.8, H_NOTE)):
        a = rt.add_attdef(tag, insert=(0, y), height=h, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
        a.set_placement((0, y), align=TA.MIDDLE_CENTER)
    a = rt.add_attdef("AREA", insert=(0, -9), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
    a.set_placement((0, -9), align=TA.MIDDLE_CENTER)
    a.is_invisible = True
    # material keynote block (content of the MATL multileader): CODE shows, DESC is data for the legend/search
    mt = doc.blocks.new("MATL_TAG")
    mt.add_lwpolyline(pill(TAG_PILL, 8.5), format="xyb", close=True)
    a = mt.add_attdef("CODE", insert=(0, 0), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
    a.set_placement((0, 0), align=TA.MIDDLE_CENTER)
    a = mt.add_attdef("DESC", insert=(TAG_PILL / 2 + 3, 0), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
    a.set_placement((TAG_PILL / 2 + 3, 0), align=TA.MIDDLE_LEFT)
    a.is_invisible = True
    ms = doc.mleader_styles.duplicate_entry("Standard", "MATL")
    ms.dxf.arrow_head_size = 3.0
    ms.dxf.landing_gap_size = 0.0
    ms.dxf.has_dogleg = 0
    ms.dxf.dogleg_length = 0.0
    title_block(doc)
    return doc


def title_block(doc):
    """ARCH D title strip (paper inches): labels in gray, values as attributes."""
    tb = doc.blocks.new("TB_ARCH_D")
    hair = {"color": 8, "lineweight": 13}
    tb.add_lwpolyline([(0.5, 0.5), (35.5, 0.5), (35.5, 23.5), (0.5, 23.5)], close=True,
                      dxfattribs={"color": 7, "lineweight": 35})
    tb.add_line((32, 0.5), (32, 23.5), dxfattribs={"color": 7, "lineweight": 18})
    X = 32.3
    text(tb, "LENNAR", (X, 22.62), 0.30, color=7)
    text(tb, "PLAN LIBRARY", (X, 22.3), 0.085, color=8)
    tb.add_line((32, 22.0), (35.5, 22.0), dxfattribs=hair)

    def field(tag, label, top, row_h, h):
        text(tb, label, (X, top - 0.2), 0.075, color=8)
        a = tb.add_attdef(tag, insert=(X, top - row_h + 0.15), height=h, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W, "color": 7})
        a.set_placement((X, top - row_h + 0.15), align=TA.LEFT)
        tb.add_line((32, top - row_h), (35.5, top - row_h), dxfattribs=hair)
        return top - row_h

    y = 22.0
    for tag, label, row_h, h in (("PLAN_NAME", "PLAN", 0.85, 0.26), ("PLAN_CODE", "PLAN CODE", 0.62, 0.14),
                                 ("DIVISION", "DIVISION", 0.62, 0.14), ("COLLECTION", "COLLECTION", 0.62, 0.14),
                                 ("FACADE", "FACADE", 0.62, 0.14), ("SWING", "SWING", 0.62, 0.14),
                                 ("REVISION", "REVISION", 0.62, 0.14), ("DATE", "DATE", 0.62, 0.14)):
        y = field(tag, label, y, row_h, h)
    tb.add_line((32, 3.24), (35.5, 3.24), dxfattribs=hair)
    field("SCALE", "SCALE", 3.24, 0.62, 0.14)
    field("SHEET_TITLE", "SHEET TITLE", 2.62, 0.62, 0.14)
    text(tb, "SHEET", (X, 1.8), 0.075, color=8)
    a = tb.add_attdef("SHEET", insert=(X, 0.9), height=0.5, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W, "color": 7})
    a.set_placement((X, 0.9), align=TA.LEFT)
    text(tb, "GENERATED  -  PLAT POC", (X, 0.62), 0.065, color=8)


def pattern_fill(hatch, code):
    name, scale, angle = HATCH[code]
    if name in CUSTOM_PATTERNS:
        hatch.set_pattern_fill(name, definition=CUSTOM_PATTERNS[name], scale=1.0, angle=angle)
    else:
        hatch.set_pattern_fill(name, scale=scale, angle=angle)


def polygons(geom):
    if geom.is_empty:
        return []
    return [geom] if geom.geom_type == "Polygon" else [g for g in getattr(geom, "geoms", []) if g.geom_type == "Polygon"]


def holeless(pg):
    """Split a polygon at the x-extents of its holes so every piece is hole-free (viewer-proof hatching)."""
    if not pg.interiors:
        return [pg]
    pieces = [pg]
    for x in sorted({round(v, 4) for r in pg.interiors for v in (r.bounds[0], r.bounds[2])}):
        cut = LineString([(x, -1e4), (x, 1e4)])
        pieces = [q for p in pieces for q in split(p, cut).geoms]
    return [q for q in pieces if q.geom_type == "Polygon"]


def add_region(msp, geom, layer, *, pattern=None, color=const.BYLAYER, code=None, outline_layer=None):
    """Hatch a shapely region (ft): solid fill unless a pattern code is given; tag it with its material code."""
    for pg in polygons(geom):
        if pg.area < 1e-4:
            continue
        for piece in holeless(pg):
            if piece.area < 1e-4:
                continue
            h = msp.add_hatch(color=color, dxfattribs={"layer": layer})
            if pattern:
                pattern_fill(h, pattern)
            if code:
                h.set_xdata("PLANLIB", [(1000, "MATL"), (1000, code)])
            h.paths.add_polyline_path([P(*c) for c in piece.exterior.coords[:-1]], is_closed=True,
                                      flags=const.BOUNDARY_PATH_EXTERNAL)
        if outline_layer:
            outline(msp, pg, outline_layer)


def outline(msp, geom, layer, ox=0.0):
    for pg in polygons(geom):
        for ring in [pg.exterior, *pg.interiors]:
            msp.add_lwpolyline([P(ox + x, y) for x, y in ring.coords[:-1]], close=True, dxfattribs={"layer": layer})


def opening_box(o):
    kind, ori, c, a, b, t = o[:6]
    return box(a, c - t / 2 - 0.05, b, c + t / 2 + 0.05) if ori == "h" else box(c - t / 2 - 0.05, a, c + t / 2 + 0.05, b)


# ---------------- floor plan (x ft across the front, y ft toward the rear) -----------------
def draw_fixtures(msp):
    L = {"layer": "A-FIXT"}

    def rect(r):
        msp.add_lwpolyline(rect_pts(r), close=True, dxfattribs=L)

    def rrect(r, rad):
        msp.add_lwpolyline(rounded(r, rad), format="xyb", close=True, dxfattribs=L)

    def ell(cx, cy, rx, ry):
        major = (rx * FT, 0, 0) if rx >= ry else (0, ry * FT, 0)
        msp.add_ellipse((cx * FT, cy * FT), major_axis=major, ratio=min(rx, ry) / max(rx, ry), dxfattribs=L)

    def circ(cx, cy, r):
        msp.add_circle(P(cx, cy), r * FT, dxfattribs=L)

    # kitchen: counter on the exterior wall with sink under the window, refrigerator, cooktop, island
    rect((0.5, 29.17, 2.5, 37.5))
    rect((0.5, 29.17, 2.75, 31.6))
    msp.add_line(P(0.5, 31.6), P(2.75, 29.17), dxfattribs=L)
    rrect((0.72, 32.05, 2.22, 33.42), 0.2)
    rrect((0.72, 33.58, 2.22, 34.95), 0.2)
    for cx, cy in ((1.05, 35.85), (1.95, 35.85), (1.05, 36.75), (1.95, 36.75)):
        circ(cx, cy, 0.28)
    rect((8, 32, 14, 34.5))
    # bath 2: toilet, vanity, tub
    rect((27.95, 24.17, 29.15, 24.85))
    ell(28.55, 25.6, 0.6, 0.75)
    rect((24.17, 27.45, 27.5, 28.83))
    ell(25.85, 28.15, 0.6, 0.42)
    rect((29.5, 24.17, 31.83, 28.83))
    rrect((29.75, 24.42, 31.58, 28.58), 0.45)
    circ(30.67, 28.1, 0.1)
    # owner's bath: toilet, vanity, shower
    rect((23.9, 29.25, 25.1, 29.95))
    ell(24.5, 30.75, 0.6, 0.75)
    rect((23.25, 32.0, 24.75, 34.6))
    ell(24.0, 33.3, 0.4, 0.58)
    rect((26.0, 29.25, 28.83, 32.25))
    circ(27.4, 30.75, 0.12)
    # laundry: washer, dryer
    rect((17.5, 22.2, 19.83, 24.7))
    circ(18.67, 23.45, 0.85)
    rect((17.5, 24.8, 19.83, 27.3))


def draw_plan(msp, st):
    if st["floor_tone"]:  # unconditioned areas get a light floor tone so the heated area reads at a glance
        for zid, _, _, r in ZONES:
            if zid in ("garage", "porch", "patio"):
                add_region(msp, box(*r), "A-FLOR-PATT")
    env = Polygon(ENVELOPE)
    walls = env.difference(env.buffer(-EXT_T, join_style=2))
    for x0, y0, x1, y1, t in INT_WALLS:
        walls = walls.union(LineString([(x0, y0), (x1, y1)]).buffer(t / 2, cap_style=2, join_style=2))
    walls = unary_union(walls).difference(unary_union([opening_box(o) for o in OPENINGS]))
    add_region(msp, walls, "A-WALL-PATT", outline_layer="A-WALL")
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
    draw_fixtures(msp)
    msp.add_lwpolyline(rect_pts((0, 51, 16, 61)), close=True, dxfattribs={"layer": "A-WALL", "linetype": "DASHED", "ltscale": 0.4, "lineweight": 13})
    msp.add_lwpolyline(rect_pts((16, 51, 22, 61)), close=True, dxfattribs={"layer": "OPT-PATIO-EXT", "linetype": "DASHED", "ltscale": 0.4})
    text(msp, "OPT: EXTENDED PATIO +6'", P(19, 56), H_NOTE, TA.MIDDLE_CENTER, layer="OPT-PATIO-EXT")
    rooms, heated = [], 0
    for zid, label, ztype, r in ZONES:
        x0, y0, x1, y1 = r
        w, d, area = x1 - x0, y1 - y0, (x1 - x0) * (y1 - y0)
        pl = msp.add_lwpolyline(rect_pts(r), close=True, dxfattribs={"layer": "A-AREA"})
        pl.set_xdata("PLANLIB", [(1000, zid), (1000, ztype), (1040, float(area))])
        if ztype in HEATED:
            heated += area
        rooms.append({"id": zid, "name": ROOM_NAMES.get(zid) or " ".join(w.capitalize() for w in label.split()), "type": ztype, "w_ft": w, "d_ft": d, "area_sf": area})
        at = TAG_AT.get(zid, ((x0 + x1) / 2, (y0 + y1) / 2))
        if at is None:
            continue
        size = ""
        if zid in TAG_SIZE:
            size = f"{w}' x {d}'" if st["size"] == "short" else f"{w}'-0\" x {d}'-0\""
        ref = msp.add_blockref("ROOM_TAG", P(*at), dxfattribs={"layer": "A-ROOM-TAG"})
        ref.add_auto_attribs({"NAME": label, "SIZE": size, "AREA": f"{area} SF"})
        for att in ref.attribs:
            att.dxf.width = TEXT_W
            if att.dxf.tag == "SIZE":
                att.dxf.color = 8
            elif att.dxf.tag == "NAME" and zid in TAG_SMALL:
                att.dxf.height = H_NOTE
    # dimensions
    dim = {"layer": "A-ANNO-DIMS"}

    def ldim(base, p1, p2, angle=0):
        span = abs((p2[1] - p1[1]) if angle == 90 else (p2[0] - p1[0]))
        msp.add_linear_dim(base=P(*base), p1=P(*p1), p2=P(*p2), angle=angle, text=f"{span:g}'-0\"",
                           dimstyle="PLAN-DIM", dxfattribs=dim).render()

    for a, b in ((0, 20), (20, 24), (24, 35)):
        ldim((0, -4), (a, 0), (b, 0))
    ldim((0, -7.5), (0, 0), (35, 0))
    for a, b in ((0, 22), (22, 51)):
        ldim((-4, 0), (0, a), (0, b), 90)
    ldim((-7.5, 0), (0, 0), (0, 51), 90)
    if st["dims"] == "full":
        for a, b in ((0, 12), (12, 24), (24, 29), (29, 37), (37, 51)):
            ldim((39, 0), (35, a), (35, b), 90)
    drawing_title(msp, "FLOOR PLAN", f"{heated:,} SF HEATED", 0, -11.5, "A-ANNO-TEXT")
    return rooms, heated


def drawing_title(msp, title, sub, x0, y, layer, width=35):
    text(msp, title, P(x0, y), H_TITLE, layer=layer)
    msp.add_line(P(x0, y - 0.75), P(x0 + width, y - 0.75), dxfattribs={"layer": layer, "lineweight": 25})
    text(msp, sub, P(x0, y - 1.75), H_NOTE, layer=layer)
    text(msp, "SCALE: 1/4\" = 1'-0\"", P(x0 + width, y - 1.75), H_NOTE, TA.RIGHT, layer=layer)


# ---------------- elevations (x ft across the front, y ft above grade) -----------------
FF, PLATE, EAVE_B, EAVE_T, OH = 0.67, 9.67, 9.25, 9.75, 1.0
HIP_APEX = (17.5, EAVE_T + (17.5 + OH) * 5 / 12)
DUTCH_Y = 14.5
OPEN_ELEV = {"garage_door": (2, 0, 18, 7), "front_door": (20.5, FF, 23.5, FF + 6.67),
             "window": (27, FF + 3.0, 32, FF + 8.0)}
SHUTTERS = [(25.6, FF + 3.0, 26.85, FF + 8.0), (32.15, FF + 3.0, 33.4, FF + 8.0)]
TAG_PILL = 30.0  # keynote pill width, model inches
ROW_TOP, ROW_BOT, TAG_W = HIP_APEX[1] + 2.4, -2.3, TAG_PILL / FT + 0.45  # keynote rows (ft), tag spacing


def gable_tri(x0, x1, pitch=8 / 12):
    mid = (x0 + x1) / 2
    return Polygon([(x0, EAVE_T), (x1, EAVE_T), (mid, EAVE_T + (mid - x0) * pitch)])


def window_panes(r, frame=0.22, gap=0.14):
    x0, y0, x1, y1 = r
    xm, ym = (x0 + x1) / 2, (y0 + y1) / 2
    return [box(x0 + frame, y0 + frame, xm - gap / 2, ym - gap / 2), box(xm + gap / 2, y0 + frame, x1 - frame, ym - gap / 2),
            box(x0 + frame, ym + gap / 2, xm - gap / 2, y1 - frame), box(xm + gap / 2, ym + gap / 2, x1 - frame, y1 - frame)]


def spread(xs, gap, lo, hi):
    """Keep tag x positions in order, at least `gap` apart, inside [lo, hi]."""
    out = []
    for x in xs:
        out.append(max(x, out[-1] + gap) if out else max(x, lo))
    over = out[-1] - hi if out else 0
    if over > 0:
        out = [x - over for x in out]
        for i in range(len(out) - 2, -1, -1):
            out[i] = min(out[i], out[i + 1] - gap)
    return out


def draw_elevation(msp, code, ox, st):
    f = FACADES[code]
    mode = st["elev"]
    L = lambda n: f"FAC-{code}-{n}"
    T = lambda g: translate(g, xoff=ox)
    wall = box(0, 0, 35, EAVE_B)
    openings = unary_union([box(*r) for r in OPEN_ELEV.values()])
    shutters = unary_union([box(*r) for r in SHUTTERS])
    porch = box(20, 0, 24, EAVE_B)
    slab = box(20, 0, 24, FF)
    field_wall = wall.difference(openings).difference(shutters).difference(slab)
    hip = Polygon([(-OH, EAVE_T), (35 + OH, EAVE_T), HIP_APEX])
    gables = unary_union([gable_tri(a, b) for a, b in f["gables"]]) if f["gables"] else Polygon()
    roof = hip.difference(gables)
    dutch_face = Polygon()
    if f["dutch"]:
        dutch_face = roof.intersection(box(-5, DUTCH_Y, 40, 30))
        roof = roof.difference(dutch_face)
    gable_inner = [g.buffer(-0.45, join_style=2) for g in polygons(gables)]

    # material regions: (geometry, code); the porch recess is toned separately in style B
    regions = []
    wall_mat = field_wall.difference(porch) if mode == "tones" else field_wall
    if f["wainscot"]:
        wcode, wh = f["wainscot"]
        regions += [(wall_mat.intersection(box(0, 0, 35, wh)), wcode), (wall_mat.difference(box(0, 0, 35, wh)), f["field"])]
    else:
        regions.append((wall_mat, f["field"]))
    regions.append((roof, "ROF-01"))
    regions += [(g, f["gable_fill"]) for g in gable_inner]
    if not dutch_face.is_empty:
        regions.append((dutch_face, f["gable_fill"]))
    if mode == "tones":
        for geom, mcode in regions:
            add_region(msp, T(geom), L("MATL"), color=TONES[mcode], code=mcode)
        add_region(msp, T(porch.difference(openings).difference(slab)), L("MATL"), color=TONES["PORCH"])
        add_region(msp, T(box(*OPEN_ELEV["front_door"])), L("MATL"), color=TONES["DOOR"])
        add_region(msp, T(shutters), L("MATL"), color=TONES["SHUTTER"])
    elif mode == "hatch":
        for geom, mcode in regions:
            add_region(msp, T(geom), L("MATL"), pattern=mcode, code=mcode)

    # linework
    outline(msp, roof, "A-ROOF", ox)
    for g, inner in zip(polygons(gables), gable_inner):
        outline(msp, g, L("ELEV"), ox)
        outline(msp, inner, L("ELEV"), ox)
    if not dutch_face.is_empty:
        outline(msp, dutch_face, L("ELEV"), ox)
        half = (HIP_APEX[1] - DUTCH_Y) * 12 / 5 + 0.75
        msp.add_line(P(ox + 17.5 - half, DUTCH_Y), P(ox + 17.5 + half, DUTCH_Y), dxfattribs={"layer": "A-ROOF"})
    outline(msp, box(-OH, EAVE_B, 35 + OH, EAVE_T), L("ELEV"), ox)
    if f["wainscot"]:
        msp.add_line(P(ox, f["wainscot"][1]), P(ox + 20, f["wainscot"][1]), dxfattribs={"layer": L("ELEV")})
        msp.add_line(P(ox + 24, f["wainscot"][1]), P(ox + 35, f["wainscot"][1]), dxfattribs={"layer": L("ELEV")})
    outline(msp, wall, "A-ELEV-OTLN", ox)
    for x in (20, 24):  # recessed porch jambs
        msp.add_line(P(ox + x, 0), P(ox + x, EAVE_B), dxfattribs={"layer": "A-ELEV-OTLN"})
    msp.add_line(P(ox + 20, FF), P(ox + 24, FF), dxfattribs={"layer": L("ELEV")})
    msp.add_line(P(ox - 3, 0), P(ox + 38, 0), dxfattribs={"layer": "A-ELEV-GRND"})

    # openings
    op = {"layer": "A-ELEV-OPNG"}
    fine = {"layer": L("ELEV")}
    gx0, gy0, gx1, gy1 = OPEN_ELEV["garage_door"]
    outline(msp, box(*OPEN_ELEV["garage_door"]), "A-ELEV-OPNG", ox)
    for i in range(1, 4):
        y = gy0 + i * (gy1 - gy0) / 4
        msp.add_line(P(ox + gx0, y), P(ox + gx1, y), dxfattribs=fine)
    lites = [box(gx0 + i * 2 + 0.35, 5.6, gx0 + i * 2 + 1.65, 6.65) for i in range(8)]
    if mode == "tones":
        add_region(msp, T(unary_union(lites)), L("MATL"), color=TONES["GLASS"])
    for lt in lites:
        outline(msp, lt, L("ELEV"), ox)
    dx0, dy0, dx1, dy1 = OPEN_ELEV["front_door"]
    door_lite = box(dx0 + 0.6, dy0 + 3.6, dx1 - 0.6, dy1 - 0.4)
    if mode == "tones":
        add_region(msp, T(door_lite), L("MATL"), color=TONES["GLASS"])
    outline(msp, box(*OPEN_ELEV["front_door"]), "A-ELEV-OPNG", ox)
    outline(msp, door_lite, L("ELEV"), ox)
    outline(msp, box(dx0 + 0.6, dy0 + 0.4, dx1 - 0.6, dy0 + 3.2), L("ELEV"), ox)
    panes = window_panes(OPEN_ELEV["window"])
    if mode == "tones":
        add_region(msp, T(unary_union(panes)), L("MATL"), color=TONES["GLASS"])
    wx0, wy0, wx1, wy1 = OPEN_ELEV["window"]
    outline(msp, box(*OPEN_ELEV["window"]), "A-ELEV-OPNG", ox)
    for pn in panes:
        outline(msp, pn, L("ELEV"), ox)
    outline(msp, box(wx0 - 0.3, wy0 - 0.35, wx1 + 0.3, wy0), "A-ELEV-OPNG", ox)
    for s in SHUTTERS:
        outline(msp, box(*s), L("ELEV"), ox)
        if mode == "hatch":
            for i in range(1, 8):
                y = s[1] + i * (s[3] - s[1]) / 8
                msp.add_line(P(ox + s[0] + 0.15, y), P(ox + s[2] - 0.15, y), dxfattribs={"layer": L("MATL")})

    # level marks and gable pitch (main pitch is a general note in the legend)
    an = L("ANNO")
    for y, lab in ((FF, "F.F. 0'-0\""), (PLATE, "PLATE 9'-0\"")):
        msp.add_line(P(ox - 5.2, y), P(ox - 0.6, y), dxfattribs={"layer": an})
        text(msp, lab, P(ox - 5.2, y + 0.3), H_NOTE, layer=an)
    for a, b in f["gables"]:
        text(msp, "8:12", P(ox + (a + b) / 2, EAVE_T + 1.6), H_NOTE, TA.MIDDLE_CENTER, layer=an)
    drawing_title(msp, f"FRONT ELEVATION {code}", f["style"].upper(), ox, -4.6, an)

    # material keynotes: one MATL multileader per code and row, tags lined up above the roof / below grade
    roof_pt = next(p for p in ((27.5, 11.3), (8.0, 11.3), (12.0, 12.5)) if roof.buffer(-0.4).contains(Point(p)))
    notes = [("ROF-01", [roof_pt]), ("TRM-01", [(33.8, 9.5)])]
    notes += [(f["gable_fill"], [((g.bounds[0] + g.bounds[2]) / 2 - 2.6, g.bounds[1] + 0.8)]) for g in gable_inner]
    if not dutch_face.is_empty:
        notes.append((f["gable_fill"], [(16.0, DUTCH_Y + 0.9)]))
    notes += [("GAR-01", [(10.0, 1.0)]), ("DOR-01", [(21.2, 2.2)]), ("POR-01", [(23.4, 0.33)]),
              ("WIN-01", [(28.3, 4.4)]), ("SHT-01", [(32.8, 4.4)])]
    if f["wainscot"]:
        notes += [(f["field"], [(25.0, 6.0)]), (f["wainscot"][0], [(34.3, 1.3)])]
    else:
        notes.append((f["field"], [(25.0, 1.5)]))
    used = sorted({c for c, _ in notes})
    for row_y, side, members in ((ROW_TOP, mleader.ConnectionSide.bottom, [n for n in notes if n[1][0][1] > EAVE_B - 0.3]),
                                 (ROW_BOT, mleader.ConnectionSide.top, [n for n in notes if n[1][0][1] <= EAVE_B - 0.3])):
        members.sort(key=lambda n: n[1][0][0])
        xs = spread([n[1][0][0] for n in members], TAG_W, -1.5, 39.0)
        for (mcode, pts), tx in zip(members, xs):
            ml = msp.add_multileader_block(style="MATL", dxfattribs={"layer": an})
            ml.set_content(name="MATL_TAG", alignment=mleader.BlockAlignment.center_extents)
            ml.set_arrow_properties(name="DOTSMALL", size=8.0)
            ml.set_attribute("CODE", mcode)
            ml.set_attribute("DESC", MATL_DESC[mcode].upper())
            for ax, ay in pts:
                ml.add_leader_line(side, [Vec2(P(ox + ax, ay))])
            ml.build(insert=Vec2(P(ox + tx, row_y)))
    legend(msp, ox + 41, ROW_TOP, used, an, st)
    return used


def legend(msp, x0, y, codes, layer, st):
    text(msp, "MATERIALS", P(x0, y), H_LABEL, TA.MIDDLE_LEFT, layer=layer)
    msp.add_line(P(x0, y - 0.75), P(x0 + 13, y - 0.75), dxfattribs={"layer": layer, "lineweight": 13})
    y -= 1.9
    swatch = st["elev"] == "tones"
    for c in codes:
        x = x0
        if swatch:
            if c in TONES:
                add_region(msp, box(x0, y - 0.32, x0 + 0.9, y + 0.32), layer, color=TONES[c])
                msp.add_lwpolyline(rect_pts((x0, y - 0.32, x0 + 0.9, y + 0.32)), close=True,
                                   dxfattribs={"layer": layer, "lineweight": 9})
            x += 1.3
        cx = x * FT + TAG_PILL / 2
        msp.add_lwpolyline([(px + cx, py + y * FT, b) for px, py, b in pill(TAG_PILL, 8.5)], format="xyb",
                           close=True, dxfattribs={"layer": layer})
        text(msp, c, (cx, y * FT), H_NOTE, TA.MIDDLE_CENTER, layer=layer)
        text(msp, MATL_DESC[c].upper(), P(x + TAG_PILL / FT + 0.6, y), H_NOTE, TA.MIDDLE_LEFT, layer=layer)
        y -= 1.35
    text(msp, "NOTE: " + MATL_DESC["ELV-01"].upper(), P(x0, y - 0.4), H_NOTE, TA.MIDDLE_LEFT, color=8, layer=layer)


def add_sheet(doc, name, sheet, title, facade, center_model):
    lay = doc.layouts.new(name)
    lay.page_setup(size=(36, 24), margins=(0, 0, 0, 0), units="inch")
    lay.set_plot_style(CTB_NAME)
    ref = lay.add_blockref("TB_ARCH_D", (0, 0), dxfattribs={"layer": "A-ANNO-TTLB"})
    ref.add_auto_attribs({"DIVISION": "HOUSTON (HOU)", "COLLECTION": "WATERMILL", "PLAN_NAME": "BECKMAN",
                          "PLAN_CODE": META["plan_code"], "FACADE": facade, "SWING": "L", "REVISION": "02",
                          "DATE": "2026-09-24", "SCALE": "1/4\" = 1'-0\"", "SHEET_TITLE": title, "SHEET": sheet})
    for att in ref.attribs:
        att.dxf.width = TEXT_W
    lay.add_viewport(center=(16.25, 12), size=(30.5, 22.0), view_center_point=P(*center_model),
                     view_height=22.0 * SCALE, dxfattribs={"layer": "G-VPRT"})
    return lay


ELEV_X0, ELEV_DX = 150, 150  # model-space spacing keeps each viewport (~122 ft wide) clear of its neighbors


def build(out_dir, style="C"):
    st = STYLES[style]
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    doc = setup_doc(st)
    msp = doc.modelspace()
    rooms, heated = draw_plan(msp, st)
    facades_meta = []
    for i, code in enumerate(FACADES):
        ox = ELEV_X0 + i * ELEV_DX
        used = draw_elevation(msp, code, ox, st)
        facades_meta.append({"label": code, "style": FACADES[code]["style"], "description": FACADES[code]["desc"],
                             "materials": used, "model_space_origin_ft": [ox, 0]})
    add_sheet(doc, "A1.0 Floor Plan", "A1.0", "FLOOR PLAN", "ALL", (16.0, 22.0))
    for i, code in enumerate(FACADES):
        add_sheet(doc, f"A2.{i + 1} Elevation - Facade {code}", f"A2.{i + 1}", f"FRONT ELEVATION {code}", code,
                  (ELEV_X0 + i * ELEV_DX + 24.5, 6.5))
    doc.layouts.delete("Layout1")
    base = f"{META['plan_code']}_{META['plan_name']}_{META['swing_drawn']}"
    doc.saveas(out / f"{base}.dxf")
    write_ctb(out / CTB_NAME)
    wet = sum(r["area_sf"] for r in rooms if r["type"] == "wet")
    meta = {**META, "heated_sf": heated, "wet_rooms_sf": wet, "garage_sf": 440,
            "rooms": [r for r in rooms if r["type"] != "uncond" or r["id"] in ("garage", "porch", "patio")],
            "facades": facades_meta,
            "options": [{"code": "OPT-PATIO-EXT", "label": "Extended covered patio +6'", "layer": "OPT-PATIO-EXT"}],
            "sheets": ["A1.0 Floor Plan", *[f"A2.{i + 1} Elevation - Facade {c}" for i, c in enumerate(FACADES)]],
            "drawing_standard": {"units": "inches", "text_style": "PLAN-TEXT", "text_heights_in": [H_NOTE, H_LABEL, H_TITLE],
                                 "area_layer": "A-AREA",
                                 "material_callout": "MATL multileader keynote, block MATL_TAG (CODE shown, DESC invisible) + legend",
                                 "facade_layers": "FAC-<label>-ELEV / -MATL / -ANNO", "option_layers": "OPT-<code>",
                                 "presentation": {"preset": style, "name": st["name"], "plot_style": CTB_NAME}}}
    json.dump(meta, open(out / f"{base}.meta.json", "w"), indent=2)
    return doc, base, meta


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--style", default="C", choices=sorted(STYLES))
    ap.add_argument("--out", default=str(HERE.parent / "fixtures/beckman"))
    args = ap.parse_args()
    doc, base, meta = build(args.out, args.style)
    print(base, STYLES[args.style]["name"], meta["heated_sf"], meta["wet_rooms_sf"], [f["materials"] for f in meta["facades"]])
