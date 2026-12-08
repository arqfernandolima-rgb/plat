"""Lot-specific plan package: a community model applied to one lot (swing, facade, options, lot number) plus a
plot plan. Sheets: A0.1 Plot Plan (1/8" = 1'-0"), A1.x floor plans, A2.1 the chosen front elevation.

Plot plan coordinates are feet with x along the street from the lot's left property line and y from the front
property line toward the rear, drawn at model-space offset (PLOT_X, 0).
"""
import json
import pathlib

from ezdxf.enums import TextEntityAlignment as TA
from shapely.geometry import box
from shapely.ops import unary_union

from . import cad, elevation, layout, plan
from .cad import CTB_NAME, FT, P, add_region, outline, text
from .package import ELEV_X0, L2_X, draw_options, option_layers, plan_title, variant_of

PLOT_X, PLOT_SCALE = 600.0, 96    # right of the elevations; 1/8" = 1'-0" (model inches per paper inch)
K = PLOT_SCALE / cad.SCALE        # plot plan text and dimensions are 2x the 1/4" sizes
PLOT_LAYERS = {"C-PROP": (7, 50), "C-PROP-SETB": (8, 13), "C-ROAD": (7, 25), "C-ROAD-CNTR": (8, 13),
               "C-WALK": (7, 18), "C-ANNO": (7, 18), "A-FOOT": (7, 35), "A-FOOT-PATT": (253, 0)}


def lot_key(lot):
    return f"P{lot['phase']}-{lot['block']}-{lot['lot']}"


def lot_label(lot):
    return f"Phase {lot['phase']} / Block {lot['block']} / Lot {lot['lot']}"


def setup_plot(doc):
    for name, (color, lw) in PLOT_LAYERS.items():
        if not doc.layers.has_entry(name):
            doc.layers.add(name, color=color, lineweight=lw)
    ds = doc.dimstyles.duplicate_entry("PLAN-DIM", "PLOT-DIM")
    for k in ("dimtxt", "dimtsz", "dimasz", "dimexo", "dimexe", "dimgap"):
        ds.dxf.set(k, ds.dxf.get(k) * K)


def draw_plot(msp, lay, lot, block, setbacks, p, community, options, ox=PLOT_X, oy=0.0):
    """Lot, setbacks, footprint, porch and patio, driveway, walks, sidewalk, street, dimensions, data table."""
    Wl, Dl = block["lot_width"], block["lot_depth"]
    W, D = lay.W, lay.depth[1]
    hx, hy = (Wl - W) / 2, setbacks["front"]

    def Q(x, y):
        return P(ox + x, oy + y)

    def poly(pts, layer, close=True, **kw):
        msp.add_lwpolyline([Q(x, y) for x, y in pts], close=close, dxfattribs={"layer": layer, **kw})

    def seg(a, b, layer, **kw):
        msp.add_line(Q(*a), Q(*b), dxfattribs={"layer": layer, **kw})

    def label(s, at, h, align=TA.MIDDLE_CENTER, layer="C-ANNO", **kw):
        text(msp, s, Q(*at), h, align, layer=layer, **kw)

    rooms1 = [r for r in lay.levels[1] if r.type != "outdoor"]
    footprint = unary_union([box(r.rect[0] + hx, r.rect[1] + hy, r.rect[2] + hx, r.rect[3] + hy) for r in rooms1])
    porch = next((r.rect for r in lay.levels[1] if r.id == "porch"), None)

    # property line, setbacks
    poly([(0, 0), (Wl, 0), (Wl, Dl), (0, Dl)], "C-PROP", linetype="PHANTOM", ltscale=1.0)
    s = setbacks
    poly([(s["side"], s["front"]), (Wl - s["side"], s["front"]), (Wl - s["side"], Dl - s["rear"]),
          (s["side"], Dl - s["rear"])], "C-PROP-SETB", linetype="DASHED", ltscale=0.6)
    # house footprint (first floor under roof), porch, patio
    add_region(msp, footprint, "A-FOOT-PATT", ox=ox, oy=oy)
    outline(msp, footprint, "A-FOOT", ox, oy)
    under_roof = footprint.area
    if porch:
        px0, py0, px1, py1 = porch
        poly([(px0 + hx, py0 + hy), (px1 + hx, py0 + hy), (px1 + hx, py1 + hy), (px0 + hx, py1 + hy)], "C-WALK")
        under_roof += (px1 - px0) * (py1 - py0)
    if lay.patio:
        x0, y0, x1, y1 = lay.patio
        if "OPT-PATIO-EXT" in options:  # extension runs away from the garage side, like the floor plan
            x0, x1 = (x0, x1 + 6) if lay.notes.get("swing") != "R" else (x0 - 6, x1)
        poly([(x0 + hx, y0 + hy), (x1 + hx, y0 + hy), (x1 + hx, y1 + hy), (x0 + hx, y1 + hy)], "C-WALK",
             linetype="DASHED", ltscale=0.6)
        under_roof += (x1 - x0) * (y1 - y0)
        label("COV. PATIO", ((x0 + x1) / 2 + hx, (y0 + y1) / 2 + hy), cad.H_NOTE * K * 0.8)
    label("RESIDENCE", (hx + W / 2, hy + D * 0.6), cad.H_LABEL * K)
    label(f"{p['name'].upper()} {p['code']}  -  {lot['facade']} / {lot['swing']}", (hx + W / 2, hy + D * 0.6 - 4),
          cad.H_NOTE * K)
    label("F.F. ELEV. = 100.00'", (hx + W / 2, hy + D * 0.6 - 7.5), cad.H_NOTE * K, color=8)

    # driveway to the curb, lead walk to the sidewalk
    gd = sorted(lay.garage_doors)
    dx0, dx1 = gd[0][0] + hx - 1, gd[-1][1] + hx + 1
    poly([(dx0, -11), (dx1, -11), (dx1, hy), (dx0, hy)], "C-WALK")
    label("CONC. DRIVEWAY", ((dx0 + dx1) / 2, hy / 2), cad.H_NOTE * K)
    if porch:
        pc = (porch[0] + porch[2]) / 2 + hx
        poly([(pc - 1.75, -1), (pc + 1.75, -1), (pc + 1.75, hy), (pc - 1.75, hy)], "C-WALK")
    # sidewalk, curb, street
    for y in (-1, -5):
        seg((-6, y), (Wl + 6, y), "C-WALK")
    seg((-6, -11), (Wl + 6, -11), "C-ROAD")
    seg((-6, -11.5), (Wl + 6, -11.5), "C-ROAD")
    seg((-6, -25), (Wl + 6, -25), "C-ROAD-CNTR", linetype="CENTER", ltscale=0.6)
    label("4' SIDEWALK", (Wl - 6, -3), cad.H_NOTE * K * 0.8)
    label(block["street"].upper(), (Wl / 2, -18.5), cad.H_LABEL * K)
    ax = dx0 / 2 if (dx0 + dx1) / 2 > Wl / 2 else (dx1 + Wl) / 2  # house number in the parkway, clear of the drive
    label(lot["number"], (ax, -8), cad.H_LABEL * K)

    # lot label in the rear yard
    rear_top = hy + D + 10
    ry = (rear_top + Dl) / 2
    label(f"LOT {lot['lot']}", (Wl / 2, ry + 2.5), cad.H_TITLE * K)
    label(f"BLOCK {lot['block']}  -  {Wl * Dl:,} SF", (Wl / 2, ry - 2.5), cad.H_NOTE * K)

    # dimensions
    dim = {"layer": "C-ANNO"}

    def ldim(base, p1, p2, angle=0):
        span = abs((p2[1] - p1[1]) if angle == 90 else (p2[0] - p1[0]))
        msp.add_linear_dim(base=Q(*base), p1=Q(*p1), p2=Q(*p2), angle=angle, text=cad.feet_in(span),
                           dimstyle="PLOT-DIM", dxfattribs=dim).render()
    ldim((0, Dl + 5), (0, Dl), (Wl, Dl))
    ldim((Wl + 5, 0), (Wl, 0), (Wl, Dl), 90)
    yb = hy + D * 0.25
    ldim((0, yb), (0, yb), (hx, yb))
    ldim((0, yb), (hx + W, yb), (Wl, yb))
    xr = hx + W * 0.25 if lay.notes.get("swing") == "R" else hx + W * 0.75
    ldim((xr, 0), (xr, 0), (xr, hy), 90)
    ldim((xr, 0), (xr, hy + D), (xr, Dl), 90)

    # north arrow
    nx, ny = Wl + 14, Dl - 8
    msp.add_circle(Q(nx, ny), 3.2 * FT, dxfattribs={"layer": "C-ANNO"})
    poly([(nx, ny + 3.2), (nx - 1.4, ny - 2.2), (nx, ny - 1.0), (nx + 1.4, ny - 2.2)], "C-ANNO")
    label("N", (nx, ny + 5.2), cad.H_LABEL * K)

    # data table
    tx, ty = Wl + 22, Dl
    heated = round(sum((r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]) for rs in lay.levels.values() for r in rs
                       if r.type in layout.HEATED))
    rows = [("COMMUNITY", community), ("ADDRESS", f"{lot['number']} {block['street']}"), ("LOT", lot_label(lot)),
            ("PLAN", f"{p['code']} {p['name']}"), ("FACADE / SWING", f"{lot['facade']} / {lot['swing']}"),
            ("OPTIONS", ", ".join(o.replace("OPT-", "") for o in options) or "NONE"),
            ("HEATED AREA", f"{heated:,} SF"), ("UNDER ROOF", f"{round(under_roof):,} SF"),
            ("LOT AREA", f"{Wl * Dl:,} SF"), ("LOT COVERAGE", f"{under_roof / (Wl * Dl) * 100:.1f}%"),
            ("SETBACKS F / S / R", f"{s['front']}' / {s['side']}' / {s['rear']}'")]
    text(msp, "PLOT DATA", Q(tx, ty), cad.H_LABEL * K, layer="C-ANNO")
    msp.add_line(Q(tx, ty - 1.5), Q(tx + 46, ty - 1.5), dxfattribs={"layer": "C-ANNO"})
    for i, (k, v) in enumerate(rows):
        y = ty - 4.5 - i * 3.6
        text(msp, k, Q(tx, y), cad.H_NOTE * K, layer="C-ANNO", color=8)
        text(msp, v.upper(), Q(tx + 17, y), cad.H_NOTE * K, layer="C-ANNO")

    # title
    ty0 = -32
    text(msp, "PLOT PLAN", Q(0, ty0), cad.H_TITLE * K, layer="C-ANNO")
    msp.add_line(Q(0, ty0 - 1.9), Q(Wl + 68, ty0 - 1.9), dxfattribs={"layer": "C-ANNO", "lineweight": 25})
    text(msp, f"{lot_label(lot).upper()}  -  {lot['number']} {block['street'].upper()}", Q(0, ty0 - 4.4),
         cad.H_NOTE * K, layer="C-ANNO")
    text(msp, "SCALE: 1/8\" = 1'-0\"", Q(Wl + 68, ty0 - 4.4), cad.H_NOTE * K, TA.RIGHT, layer="C-ANNO")
    return {"center": ((Wl + 64) / 2 + ox - 2, (Dl - 38) / 2), "heated": heated, "under_roof": round(under_roof),
            "coverage_pct": round(under_roof / (Wl * Dl) * 100, 1)}


def build_lot(p, facade, builder, mats, out_dir, community, lot, block, setbacks, model, date):
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    lay, _ = layout.solve(p)
    if lot["swing"] == "R":
        lay = layout.mirror(lay)
    stories = len(lay.levels)
    opts = option_layers(lay, p)
    doc = cad.setup_doc(builder, [facade["label"]], opts)
    for o in lot["options"]:
        doc.layers.get(o).on()  # the options this buyer picked show on the lot plan
    setup_plot(doc)
    msp = doc.modelspace()
    plans = {n: plan.draw_level(msp, lay, n, 0 if n == 1 else L2_X, 0, plan_title(stories, n)) for n in sorted(lay.levels)}
    draw_options(msp, lay, p)
    pitch = facade.get("pitch", 5 / 12)
    note = f"Roof pitch {round(pitch * 12)}:12 U.N.O., 12\" overhang U.N.O."
    elev = elevation.draw(msp, lay, plans, facade, ELEV_X0, mats, note, stories, variant=variant_of(p))
    plot = draw_plot(msp, lay, lot, block, setbacks, p, community["name"], lot["options"])

    attribs = lambda title, sheet: {
        "DIVISION": f"{p['division_name'].upper()} ({p['division']})", "COLLECTION": p["collection"].upper(),
        "PLAN_NAME": p["name"].upper(), "PLAN_CODE": p["code"], "FACADE": facade["label"], "SWING": lot["swing"],
        "REVISION": "01", "DATE": date, "SCALE": "AS NOTED", "SHEET_TITLE": title, "SHEET": sheet,
        "COMMUNITY": community["name"].upper(), "LOT": f"{lot['block']}-{lot['lot']} / PH {lot['phase']}"}
    cad.add_sheet(doc, "A0.1 Plot Plan", attribs("PLOT PLAN", "A0.1"), plot["center"], scale=PLOT_SCALE)
    sheets = ["A0.1 Plot Plan"]
    W = lay.W
    for n in sorted(lay.levels):
        ox = 0 if n == 1 else L2_X
        d = lay.depth[n]
        name = f"A1.{n - 1} " + ("Floor Plan" if stories == 1 else ("First Floor Plan" if n == 1 else "Second Floor Plan"))
        top = d + (12 if (n == 1 and lay.patio) else 2)
        cad.add_sheet(doc, name, attribs(name.split(" ", 1)[1].upper(), f"A1.{n - 1}"), (ox + W / 2 - 1, (top - 14) / 2))
        sheets.append(name)
    name = f"A2.1 Elevation - Facade {facade['label']}"
    cad.add_sheet(doc, name, attribs(f"FRONT ELEVATION {facade['label']}", "A2.1"),
                  (ELEV_X0 + (W + 14) / 2, (elev["top"] - 7) / 2))
    sheets.append(name)
    doc.layouts.delete("Layout1")
    base = f"{lot_key(lot)}_{p['code']}_{p['name'].replace(' ', '')}_{facade['label']}_{lot['swing']}"
    doc.saveas(out / f"{base}.dxf")
    cad.write_ctb(out / CTB_NAME)
    meta = {"lot": lot_label(lot), "lot_key": lot_key(lot), "address": f"{lot['number']} {block['street']}",
            "community": community["name"], "plan_code": p["code"], "plan_name": p["name"], "facade": facade["label"],
            "swing": lot["swing"], "options": lot["options"], "lot_width_ft": block["lot_width"],
            "lot_depth_ft": block["lot_depth"], "setbacks_ft": setbacks, "heated_sf": plot["heated"],
            "under_roof_sf": plot["under_roof"], "coverage_pct": plot["coverage_pct"], "materials": elev["materials"],
            "source_model": model, "sheets": sheets, "date": date, "generated": True}
    json.dump(meta, open(out / f"{base}.meta.json", "w"), indent=2)
    return out / f"{base}.dxf", meta
