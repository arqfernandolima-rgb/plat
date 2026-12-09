"""Shared DXF plumbing for Plat template packages: document setup, layers, text, hatching, title block, sheets.

Spec units are feet; DXF units are inches (INSUNITS=1). Sheets are ARCH D (36x24) at 1/4" = 1'-0".
House style is preset C "Technical" (light gray poche, light material hatching). Plot with PLAT-MONO.ctb:
every color plots black except the gray ACIs 8, 9 and 250-254. Lineweights come from the layers.
Ported from customers/lennar/prototype/beckman.py, which stays the reference for the drawing standard.
"""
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
from shapely.geometry import LineString

FT = 12.0
SCALE = 48  # 1/4" = 1'-0"
H_NOTE, H_LABEL, H_TITLE = 4.5, 6.0, 9.0  # model inches (3/32", 1/8", 3/16" plotted)
CTB_NAME = "PLAT-MONO.ctb"
TEXT_W = 0.9  # width factor; TEXT/ATTRIB carry their own (group 41), so every entity sets it
TAG_PILL = 30.0  # keynote pill width, model inches
GRAYS = {8: (128, 128, 128), 9: (192, 192, 192), 250: (66, 66, 66), 251: (138, 138, 138),
         252: (182, 182, 182), 253: (212, 212, 212), 254: (236, 236, 236)}

HATCH = {"BRK-01": ("AR-BRSTD", 1.5, 0), "STN-01": ("AR-B816", 1.0, 0), "ROF-01": ("AR-RROOF", 6.0, 0),
         "ROF-03": ("TILE", None, 0), "ROF-04": ("SEAM16", None, 90), "SID-01": ("LAP7", None, 0),
         "SID-02": ("BATTEN16", None, 90), "STC-01": ("STIPPLE", None, 0), "TRM-02": ("LAP7", None, 0)}
CUSTOM_PATTERNS = {
    "LAP7": [[0.0, (0, 0), (0, 7.0), []]],
    "BATTEN16": [[0.0, (0, 0), (0, 16.0), []]],
    "SEAM16": [[0.0, (0, 0), (0, 16.0), []]],
    # barrel tile: courses every 9", short vertical joints staggered between courses
    "TILE": [[0.0, (0, 0), (0, 9.0), []], [90.0, (0, 0), (-9.0, 12.0), [9.0, -9.0]]],
    # sparse stipple for stucco: dots on a skewed 11" grid
    "STIPPLE": [[0.0, (0, 0), (5.0, 11.0), [0.0, -13.0]], [0.0, (6.5, 5.5), (5.0, 11.0), [0.0, -13.0]]],
}

LAYERS = {
    "A-WALL": (7, 50), "A-WALL-PATT": (252, 0), "A-DOOR": (3, 13), "A-GLAZ": (4, 13), "A-FIXT": (8, 13),
    "A-FLOR-PATT": (254, 0), "A-FLOR-STRS": (8, 13), "A-AREA": (6, 13), "A-ROOM-TAG": (7, 18),
    "A-ANNO-TEXT": (7, 18), "A-ANNO-DIMS": (2, 13), "A-ANNO-TTLB": (7, 25), "A-ROOF-OTLN": (8, 13),
    "A-ELEV-OTLN": (7, 35), "A-ELEV-OPNG": (4, 18), "A-ELEV-GRND": (7, 70), "A-ROOF": (7, 35),
    "OPT-PATIO-EXT": (30, 13), "C-PROP": (7, 25), "G-VPRT": (8, 13),
}
STYLE = {"preset": "C", "name": "Technical"}


def P(x, y):
    return (x * FT, y * FT)


def rect_pts(r):
    x0, y0, x1, y1 = r
    return [P(x0, y0), P(x1, y0), P(x1, y1), P(x0, y1)]


def rounded(r, rad):
    """Closed lwpolyline points (x, y, bulge) in inches for a rectangle with rounded corners (all in ft)."""
    x0, y0, x1, y1 = r
    rad = min(rad, (x1 - x0) / 2.01, (y1 - y0) / 2.01)
    b = math.tan(math.radians(90) / 4)
    pts = [(x0 + rad, y0, 0), (x1 - rad, y0, b), (x1, y0 + rad, 0), (x1, y1 - rad, b),
           (x1 - rad, y1, 0), (x0 + rad, y1, b), (x0, y1 - rad, 0), (x0, y0 + rad, b)]
    return [(x * FT, y * FT, bb) for x, y, bb in pts]


def pill(w, h):
    """Pill outline centered on the origin, inches, as (x, y, bulge)."""
    r = h / 2
    return [(-w / 2 + r, -r, 0), (w / 2 - r, -r, 1), (w / 2 - r, r, 0), (-w / 2 + r, r, 1)]


def feet_in(v):
    """12.5 -> 12'-6\" (rounded to the inch)."""
    inches = int(round(v * 12))
    return f"{inches // 12}'-{inches % 12}\""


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


def setup_doc(builder, facade_labels, options):
    doc = ezdxf.new("R2018", setup=True)
    doc.header["$INSUNITS"] = 1
    doc.header["$MEASUREMENT"] = 0
    doc.header["$LWDISPLAY"] = 1
    doc.header["$PSLTSCALE"] = 1  # linetype dashes are sized in paper inches inside viewports
    doc.appids.add("PLANLIB")
    doc.styles.new("PLAN-TEXT", dxfattribs={"font": "arial.ttf", "width": TEXT_W})
    layers = dict(LAYERS)
    for f in facade_labels:
        layers.update({f"FAC-{f}-ELEV": (7, 18), f"FAC-{f}-MATL": (252, 5), f"FAC-{f}-ANNO": (2, 13)})
    for o in options:
        layers.setdefault(o, (30, 13))
    for name, (color, lw) in layers.items():
        doc.layers.add(name, color=color, lineweight=lw)
    doc.layers.get("A-AREA").dxf.plot = 0
    doc.layers.get("G-VPRT").dxf.plot = 0
    for o in options:
        doc.layers.get(o).off()
    ds = doc.dimstyles.duplicate_entry("Standard", "PLAN-DIM")  # architectural ticks, text above the line
    for k, v in {"dimtxt": H_NOTE, "dimtsz": 2.5, "dimasz": 2.5, "dimexo": 3.0, "dimexe": 2.0, "dimgap": 1.5,
                 "dimtad": 1, "dimtih": 0, "dimtoh": 0, "dimdec": 0, "dimclrd": 256, "dimclre": 256,
                 "dimclrt": 256, "dimlwd": -1, "dimlwe": -1}.items():
        ds.dxf.set(k, v)
    ds.dxf.dimtxsty = "PLAN-TEXT"
    rt = doc.blocks.new("ROOM_TAG")
    for tag, y, h in (("NAME", 3.2, H_LABEL), ("SIZE", -3.8, H_NOTE)):
        a = rt.add_attdef(tag, insert=(0, y), height=h, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
        a.set_placement((0, y), align=TA.MIDDLE_CENTER)
    a = rt.add_attdef("AREA", insert=(0, -9), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
    a.set_placement((0, -9), align=TA.MIDDLE_CENTER)
    a.is_invisible = True
    mt = doc.blocks.new("MATL_TAG")  # material keynote: CODE shows, DESC is data for the legend and search
    mt.add_lwpolyline(pill(TAG_PILL, 8.5), format="xyb", close=True)
    a = mt.add_attdef("CODE", insert=(0, 0), height=H_NOTE, dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
    a.set_placement((0, 0), align=TA.MIDDLE_CENTER)
    a = mt.add_attdef("DESC", insert=(TAG_PILL / 2 + 3, 0), height=H_NOTE,
                      dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W})
    a.set_placement((TAG_PILL / 2 + 3, 0), align=TA.MIDDLE_LEFT)
    a.is_invisible = True
    ms = doc.mleader_styles.duplicate_entry("Standard", "MATL")
    ms.dxf.arrow_head_size = 3.0
    ms.dxf.landing_gap_size = 0.0
    ms.dxf.has_dogleg = 0
    ms.dxf.dogleg_length = 0.0
    title_block(doc, builder)
    return doc


def title_block(doc, builder):
    """ARCH D title strip (paper inches): labels in gray, values as attributes."""
    tb = doc.blocks.new("TB_ARCH_D")
    hair = {"color": 8, "lineweight": 13}
    tb.add_lwpolyline([(0.5, 0.5), (35.5, 0.5), (35.5, 23.5), (0.5, 23.5)], close=True,
                      dxfattribs={"color": 7, "lineweight": 35})
    tb.add_line((32, 0.5), (32, 23.5), dxfattribs={"color": 7, "lineweight": 18})
    X = 32.3
    text(tb, builder.upper(), (X, 22.62), 0.30, color=7)
    text(tb, "PLAN LIBRARY", (X, 22.3), 0.085, color=8)
    tb.add_line((32, 22.0), (35.5, 22.0), dxfattribs=hair)

    def field(tag, label, top, row_h, h):
        text(tb, label, (X, top - 0.2), 0.075, color=8)
        a = tb.add_attdef(tag, insert=(X, top - row_h + 0.15), height=h,
                          dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W, "color": 7})
        a.set_placement((X, top - row_h + 0.15), align=TA.LEFT)
        tb.add_line((32, top - row_h), (35.5, top - row_h), dxfattribs=hair)
        return top - row_h

    y = 22.0
    for tag, label, row_h, h in (("PLAN_NAME", "PLAN", 0.85, 0.26), ("PLAN_CODE", "PLAN CODE", 0.62, 0.14),
                                 ("DIVISION", "DIVISION", 0.62, 0.14), ("COLLECTION", "COLLECTION", 0.62, 0.14),
                                 ("FACADE", "FACADE", 0.62, 0.14), ("SWING", "SWING", 0.62, 0.14),
                                 ("REVISION", "REVISION", 0.62, 0.14), ("DATE", "DATE", 0.62, 0.14),
                                 ("COMMUNITY", "COMMUNITY", 0.62, 0.14), ("LOT", "LOT", 0.62, 0.14)):
        y = field(tag, label, y, row_h, h)
    tb.add_line((32, 3.24), (35.5, 3.24), dxfattribs=hair)
    field("SCALE", "SCALE", 3.24, 0.62, 0.14)
    field("SHEET_TITLE", "SHEET TITLE", 2.62, 0.62, 0.14)
    text(tb, "SHEET", (X, 1.8), 0.075, color=8)
    a = tb.add_attdef("SHEET", insert=(X, 0.9), height=0.5,
                      dxfattribs={"style": "PLAN-TEXT", "width": TEXT_W, "color": 7})
    a.set_placement((X, 0.9), align=TA.LEFT)
    text(tb, "GENERATED  -  PLAT POC", (X, 0.62), 0.065, color=8)


def pattern_fill(hatch, code):
    name, scale, angle = HATCH[code]
    if name in CUSTOM_PATTERNS:
        hatch.set_pattern_fill(name, definition=CUSTOM_PATTERNS[name], scale=1.0, angle=angle)
    else:
        hatch.set_pattern_fill(name, scale=scale, angle=angle)


def polygons(geom):
    if geom is None or geom.is_empty:
        return []
    if geom.geom_type == "Polygon":
        return [geom]
    return [g for g in getattr(geom, "geoms", []) if g.geom_type == "Polygon"]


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


def add_region(msp, geom, layer, *, pattern=None, color=const.BYLAYER, code=None, outline_layer=None, ox=0.0, oy=0.0):
    """Hatch a shapely region (ft): solid fill unless a pattern code is given; tag it with its material code."""
    for pg in polygons(geom):
        if pg.area < 1e-3:
            continue
        for piece in holeless(pg):
            if piece.area < 1e-3:
                continue
            h = msp.add_hatch(color=color, dxfattribs={"layer": layer})
            if pattern:
                pattern_fill(h, pattern)
            if code:
                h.set_xdata("PLANLIB", [(1000, "MATL"), (1000, code)])
            h.paths.add_polyline_path([P(ox + x, oy + y) for x, y in piece.exterior.coords[:-1]], is_closed=True,
                                      flags=const.BOUNDARY_PATH_EXTERNAL)
        if outline_layer:
            outline(msp, pg, outline_layer, ox, oy)


def outline(msp, geom, layer, ox=0.0, oy=0.0, **attribs):
    for pg in polygons(geom):
        for ring in [pg.exterior, *pg.interiors]:
            msp.add_lwpolyline([P(ox + x, oy + y) for x, y in ring.coords[:-1]], close=True,
                               dxfattribs={"layer": layer, **attribs})


def line(msp, a, b, layer, ox=0.0, oy=0.0, **attribs):
    msp.add_line(P(ox + a[0], oy + a[1]), P(ox + b[0], oy + b[1]), dxfattribs={"layer": layer, **attribs})


def drawing_title(msp, title, sub, x0, y, layer, width=35):
    text(msp, title, P(x0, y), H_TITLE, layer=layer)
    msp.add_line(P(x0, y - 0.75), P(x0 + width, y - 0.75), dxfattribs={"layer": layer, "lineweight": 25})
    text(msp, sub, P(x0, y - 1.75), H_NOTE, layer=layer)
    text(msp, "SCALE: 1/4\" = 1'-0\"", P(x0 + width, y - 1.75), H_NOTE, TA.RIGHT, layer=layer)


def legend(msp, x0, y, codes, layer, descriptions, note):
    text(msp, "MATERIALS", P(x0, y), H_LABEL, TA.MIDDLE_LEFT, layer=layer)
    msp.add_line(P(x0, y - 0.75), P(x0 + 13, y - 0.75), dxfattribs={"layer": layer, "lineweight": 13})
    y -= 1.9
    for c in codes:
        cx = x0 * FT + TAG_PILL / 2
        msp.add_lwpolyline([(px + cx, py + y * FT, b) for px, py, b in pill(TAG_PILL, 8.5)], format="xyb",
                           close=True, dxfattribs={"layer": layer})
        text(msp, c, (cx, y * FT), H_NOTE, TA.MIDDLE_CENTER, layer=layer)
        text(msp, descriptions[c].upper(), P(x0 + TAG_PILL / FT + 0.6, y), H_NOTE, TA.MIDDLE_LEFT, layer=layer)
        y -= 1.35
    text(msp, "NOTE: " + note.upper(), P(x0, y - 0.4), H_NOTE, TA.MIDDLE_LEFT, color=8, layer=layer)


def add_sheet(doc, name, attribs, center_model, scale=SCALE):
    """ARCH D sheet with the title block and one viewport; scale is model inches per paper inch (48 = 1/4\")."""
    lay = doc.layouts.new(name)
    lay.page_setup(size=(36, 24), margins=(0, 0, 0, 0), units="inch")
    lay.set_plot_style(CTB_NAME)
    ref = lay.add_blockref("TB_ARCH_D", (0, 0), dxfattribs={"layer": "A-ANNO-TTLB"})
    ref.add_auto_attribs({"COMMUNITY": "-", "LOT": "-", **attribs})
    for att in ref.attribs:
        att.dxf.width = TEXT_W
    lay.add_viewport(center=(16.25, 12), size=(30.5, 22.0), view_center_point=P(*center_model),
                     view_height=22.0 * scale, dxfattribs={"layer": "G-VPRT"})
    return lay


def load_json(path):
    return json.load(open(pathlib.Path(path)))
