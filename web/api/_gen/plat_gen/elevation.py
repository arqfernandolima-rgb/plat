"""Front elevation per facade package, built from the plan: width, stories and the openings on front-facing
exterior walls (garage doors, entry doors, windows). Facade specs set the roof form, materials and trim.

x is feet across the front (same as the plan), y is feet above grade; drawn at model-space offset ox.
"""
from ezdxf.enums import TextEntityAlignment as TA
from ezdxf.math import Vec2
from ezdxf.render import mleader
from shapely.affinity import translate
from shapely.geometry import Point, Polygon, box
from shapely.ops import polylabel, unary_union

from .cad import FT, H_NOTE, TAG_PILL, add_region, drawing_title, legend, line, outline, P, polygons, text

FF, OH = 0.67, 1.0
TAG_W = TAG_PILL / FT + 0.45


def levels(stories):
    if stories == 1:
        return {"plate": FF + 9, "eave_b": 9.25, "eave_t": 9.75, "ff2": None}
    ff2 = FF + 10
    return {"plate": ff2 + 8, "eave_b": ff2 + 7.58, "eave_t": ff2 + 8.08, "ff2": ff2}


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


def window_panes(r, frame=0.22, gap=0.14, cols=None):
    x0, y0, x1, y1 = r
    ym = (y0 + y1) / 2
    n = cols or (1 if x1 - x0 < 3.6 else 2)  # single hung: two sashes; wider: twin or triple
    w = (x1 - x0 - 2 * frame - (n - 1) * gap) / n
    out = []
    for i in range(n):
        a = x0 + frame + i * (w + gap)
        out += [box(a, y0 + frame, a + w, ym - gap / 2), box(a, ym + gap / 2, a + w, y1 - frame)]
    return out


def gable(x0, x1, base, pitch=8 / 12):
    mid = (x0 + x1) / 2
    return Polygon([(x0, base), (x1, base), (mid, base + (mid - x0) * pitch)])


def hip(W, D, base, pitch):
    """Front view of a hip roof over a W x D box (eave overhang OH)."""
    if D >= W:
        return Polygon([(-OH, base), (W + OH, base), (W / 2, base + (W / 2 + OH) * pitch)])
    h = (D / 2 + OH) * pitch
    r = (W - D) / 2
    return Polygon([(-OH, base), (W + OH, base), (W / 2 + r, base + h), (W / 2 - r, base + h)])


def front_items(lay, plans):
    """Front-facing openings by kind, plus porch and garage spans (from the first floor plan)."""
    items = []
    for n, res in plans.items():
        for o in res["openings"]:
            if o["ext"] and o["ori"] == "h" and o["normal"] == "front" and o["kind"] in ("window", "door", "ext", "ohd"):
                items.append({**o, "level": n})
    porch = next((r.rect for r in lay.levels[1] if r.id == "porch"), None)
    return items, porch


def draw(msp, lay, plans, fac, ox, mats, note, stories, code_win="WIN-01", variant=0):
    """variant (from the plan code) picks garage door, window grid and entry door details so that plans of
    one archetype do not look identical from the street."""
    gstyle, wcols, dstyle = variant % 3, (variant // 3) % 2, (variant // 6) % 2
    label = fac["label"]
    L = lambda n: f"FAC-{label}-{n}"
    T = lambda g: translate(g, xoff=ox)
    W = lay.W
    lv = levels(stories)
    eb, et, ff2 = lv["eave_b"], lv["eave_t"], lv["ff2"]
    Dr = lay.depth[2] if stories == 2 else lay.depth[1]
    pitch = fac.get("pitch", 5 / 12)
    roof_code = fac.get("roof_mat", "ROF-01")
    win_code = fac.get("windows", code_win)
    items, porch = front_items(lay, plans)

    # ---------- openings
    boxes = {"garage": [], "door": [], "window": []}
    for o in items:
        a, b = o["a"], o["b"]
        if o["kind"] == "ohd":
            boxes["garage"].append(box(a, 0, b, 7.0 if b - a > 10 else 7.0))
        elif o["kind"] in ("door", "ext"):
            boxes["door"].append(box(a, FF, b, FF + 6.67))
        else:
            base = FF if o["level"] == 1 else ff2
            head = base + (8.0 if o["level"] == 1 else 7.0)
            sill = base + o.get("sill", 3.0) - (0 if o["level"] == 1 else 1.0)
            boxes["window"].append((box(a, sill, b, head), o))
    transoms = [box(d.bounds[0], d.bounds[3] + 0.25, d.bounds[2], FF + 8.0) for d in boxes["door"]] if stories == 2 else []
    openings = unary_union(boxes["garage"] + boxes["door"] + [w for w, _ in boxes["window"]] + transoms)

    # shutters beside windows up to 5' wide, where they clear other openings and the building edge
    shutters = []
    if fac.get("shutters"):
        for wb, o in boxes["window"]:
            x0, y0, x1, y1 = wb.bounds
            if x1 - x0 > 5.1:
                continue
            pair = [box(x0 - 1.35, y0, x0 - 0.1, y1), box(x1 + 0.1, y0, x1 + 1.35, y1)]
            if porch:
                pz = box(porch[0] - 0.2, 0, porch[2] + 0.2, FF + 8.8)
                if any(s.intersects(pz) for s in pair):
                    continue
            others = openings.difference(wb.buffer(0.2, join_style=2))
            if all(0.2 <= s.bounds[0] and s.bounds[2] <= W - 0.2 for s in pair) and \
                    not any(s.buffer(0.15).intersects(others) for s in pair):
                shutters += pair
    shutter_u = unary_union(shutters) if shutters else Polygon()

    # ---------- massing, porch
    wall = box(0, 0, W, eb)
    columns, slab = [], Polygon()
    porch_top = FF + 8.6
    if porch:
        px0, _, px1, _ = porch
        slab = box(px0, 0, px1, FF)
        if abs(px1 - W) < 0.01:
            columns.append(box(W - 1.0, FF, W, porch_top))
        if abs(px0) < 0.01:
            columns.append(box(0, FF, 1.0, porch_top))
    col_u = unary_union(columns) if columns else Polygon()
    field_wall = wall.difference(openings).difference(shutter_u).difference(slab).difference(col_u)

    # ---------- roofs
    regions = []  # (geometry, material code)
    garages = sorted(boxes["garage"], key=lambda g: g.bounds[0])
    garage_left = not (garages and porch) or garages[0].bounds[0] < porch[0]  # swing L: garage left of the porch
    main = hip(W, Dr, et, pitch) if fac["roof"] in ("hip", "dutch") else gable(-OH, W + OH, et, 8 / 12)
    step = fac.get("step") if fac["roof"] in ("hip", "dutch") else None
    if step:
        # Stepped hip: the main hip over [x0, W] and a lower hip of depth d over the garage end [0, x1] (feet from the
        # left wall of the swing-L drawing, mirrored with the swing); x1 should reach past where the lower ridge meets
        # the main hip so the two read as one roof stepping down.
        x0, x1, d = step
        if garage_left:
            main = unary_union([translate(hip(W - x0, Dr, et, pitch), xoff=x0), hip(x1, d, et, pitch)])
        else:
            main = unary_union([hip(W - x0, Dr, et, pitch), translate(hip(x1, d, et, pitch), xoff=W - x1)])
    apex = main.bounds[3]
    accents = []
    # Front gables over the hip: "garage", "wing", or an explicit span [x0, x1] or [x0, x1, pitch] in feet from the
    # left wall of the garage-left (swing L) drawing; a list combines several. Spans mirror with the swing.
    acc = fac.get("accent")
    for a in (acc if isinstance(acc, list) else [acc] if acc else []):
        if a == "garage" and garages:
            g = garages[0].bounds if garage_left else garages[-1].bounds
            if stories == 1:
                accents.append((g[0] - 2.5, g[2] + 2.5, 8 / 12))
            else:
                accents.append((-0.5, g[2] + 2.5, 8 / 12) if garage_left else (g[0] - 2.5, W + 0.5, 8 / 12))
        elif a == "wing" and porch:
            if stories == 1:
                accents.append((porch[2] - 0.5, W + 0.5, 8 / 12) if garage_left else (-0.5, porch[0] + 0.5, 8 / 12))
            else:
                accents.append((max(porch[0], W - 16) - 0.5, W + 0.5, 8 / 12) if garage_left
                               else (-0.5, min(porch[2], 16) + 0.5, 8 / 12))
        elif isinstance(a, (list, tuple)):
            x0, x1, pt = a[0], a[1], (a[2] if len(a) > 2 else 8 / 12)
            accents.append((x0, x1, pt) if garage_left else (W - x1, W - x0, pt))
    accent_polys = [gable(max(-OH, a), min(W + OH, b), et, pt) for a, b, pt in accents]
    roof = main
    face = Polygon()
    if fac["roof"] == "gable":
        mx = W / 2
        face = Polygon([(-OH + 1.5, et), (W + OH - 1.5, et), (mx, apex - 1.0)])  # gable face inside the rake bands
        roof = main.difference(face)
    gables_u = unary_union(accent_polys) if accent_polys else Polygon()
    roof = roof.difference(gables_u)
    dutch = Polygon()
    if fac["roof"] == "dutch":
        dy = et + (apex - et) * 0.55
        dutch = roof.intersection(box(-5, dy, W + 5, apex + 5))
        roof = roof.difference(dutch)
    # Raised entry parapet: flat-topped, in the field material with a trim cap, over [x0, x1] (swing-L feet, mirrored
    # with the swing), `rise` feet above the top of the eave; the roof behind it is hidden.
    tower, cap = Polygon(), Polygon()
    if fac.get("tower"):
        x0, x1, rise = fac["tower"]
        if not garage_left:
            x0, x1 = W - x1, W - x0
        tower = box(x0, eb, x1, et + rise)
        cap = box(x0 - 0.3, et + rise - 0.6, x1 + 0.3, et + rise)
        roof = roof.difference(tower.union(cap))
    gable_inner = [g.buffer(-0.45, join_style=2) for g in accent_polys]
    pent = Polygon()
    if stories == 2 and porch and fac.get("pent", True):
        if fac.get("pent") == "wide":  # across the porch and the garage
            xs = [porch[0], porch[2]] + [v for g in garages for v in (g.bounds[0], g.bounds[2])]
            x0, x1 = max(-0.5, min(xs) - 2.5), min(W + 0.8, max(xs) + 2.5)
        else:
            x0, x1 = porch[0] - 0.6, min(W + 0.8, porch[2] + 0.8)
        pent = box(x0, FF + 8.8, x1, FF + 9.9)
    porch_roof_code = fac.get("porch_roof", roof_code)

    # wall materials
    upper = fac.get("upper") if stories == 2 else None
    split = (ff2 - 0.5) if upper else None
    fw = field_wall
    if fac.get("bands"):
        band_ys = [ff2 - 0.45] if stories == 2 else [FF + 8.45]
        bands = unary_union([box(0, y - 0.3, W, y + 0.3) for y in band_ys]).difference(openings).difference(shutter_u)
        bands = bands.difference(col_u)
        fw = fw.difference(bands)
        regions.append((bands, "TRM-02"))
    lower = fw if not split else fw.intersection(box(-1, -1, W + 1, split))
    if fac.get("wainscot"):
        wcode, wh = fac["wainscot"]
        regions += [(lower.intersection(box(0, 0, W, wh)), wcode), (lower.difference(box(0, 0, W, wh)), fac["field"])]
    else:
        regions.append((lower, fac["field"]))
    if split:
        regions.append((fw.difference(box(-1, -1, W + 1, split)), upper))
    regions.append((roof, roof_code))
    if not tower.is_empty:
        regions += [(tower.difference(cap), fac["field"]), (cap, "TRM-02")]
    if not pent.is_empty:
        regions.append((pent, porch_roof_code))
    regions += [(g, fac.get("gable_fill", fac["field"])) for g in gable_inner]
    if not dutch.is_empty:
        regions.append((dutch, fac.get("gable_fill", fac["field"])))
    if not face.is_empty:
        regions.append((face, fac.get("gable_fill", fac["field"])))
    areas = {}
    for geom, mcode in regions:
        add_region(msp, T(geom), L("MATL"), pattern=mcode, code=mcode)
        areas[mcode] = areas.get(mcode, 0.0) + geom.area

    # ---------- linework
    outline(msp, roof, "A-ROOF", ox)
    for g, inner in zip(accent_polys, gable_inner):
        outline(msp, g, L("ELEV"), ox)
        outline(msp, inner, L("ELEV"), ox)
    for g in (dutch, face):
        if not g.is_empty:
            outline(msp, g, L("ELEV"), ox)
    if not pent.is_empty:
        outline(msp, pent, "A-ROOF", ox)
    outline(msp, box(-OH, eb, W + OH, et).difference(tower), L("ELEV"), ox)
    for g in (tower.difference(cap), cap):
        if not g.is_empty:
            outline(msp, g, L("ELEV"), ox)
    if fac.get("wainscot"):
        wh = fac["wainscot"][1]
        for seg in polygons(box(0, wh - 0.01, W, wh + 0.01).difference(openings).difference(slab).difference(col_u)):
            x0, _, x1, _ = seg.bounds
            line(msp, (x0, wh), (x1, wh), L("ELEV"), ox)
    outline(msp, wall, "A-ELEV-OTLN", ox)
    if stories == 2 and not fac.get("bands") and pent.is_empty:
        line(msp, (0, ff2 - 0.5), (W, ff2 - 0.5), L("ELEV"), ox)
    if porch:
        px0, _, px1, _ = porch
        for x in (px0, px1):
            if 0.01 < x < W - 0.01:
                line(msp, (x, 0), (x, porch_top if stories == 2 else eb), "A-ELEV-OTLN", ox)
        line(msp, (px0, FF), (px1, FF), L("ELEV"), ox)
        if stories == 2:
            line(msp, (px0, porch_top), (px1, porch_top), "A-ELEV-OTLN", ox)
        for c in columns:
            outline(msp, c, "A-ELEV-OTLN", ox)
            x0, y0, x1, y1 = c.bounds
            outline(msp, box(x0 - 0.15, y0, x1 + 0.15, y0 + 0.6), L("ELEV"), ox)
            outline(msp, box(x0 - 0.15, y1 - 0.4, x1 + 0.15, y1), L("ELEV"), ox)
    line(msp, (-3, 0), (W + 3, 0), "A-ELEV-GRND", ox)

    fine = L("ELEV")
    for g in garages:
        gx0, gy0, gx1, gy1 = g.bounds
        outline(msp, g, "A-ELEV-OPNG", ox)
        n = max(2, int((gx1 - gx0) / 2))
        step = (gx1 - gx0) / n
        if gstyle == 2:  # carriage house: vertical boards, a center split and a row of lites
            for i in range(1, n * 2):
                x = gx0 + i * step / 2
                line(msp, (x, gy0), (x, 5.4), fine, ox)
            line(msp, (gx0, 5.4), (gx1, 5.4), fine, ox)
            for i in range(n):
                outline(msp, box(gx0 + i * step + 0.3, 5.7, gx0 + (i + 1) * step - 0.3, 6.7), fine, ox)
            continue
        for i in range(1, 4):
            y = gy0 + i * (gy1 - gy0) / 4
            line(msp, (gx0, y), (gx1, y), fine, ox)
        if gstyle == 1:  # raised panels in every row, no lites
            for r in range(4):
                for i in range(n):
                    outline(msp, box(gx0 + i * step + 0.3, gy0 + r * 1.75 + 0.35, gx0 + (i + 1) * step - 0.3,
                                     gy0 + (r + 1) * 1.75 - 0.35), fine, ox)
        else:
            for i in range(n):
                outline(msp, box(gx0 + i * step + 0.35, 5.6, gx0 + (i + 1) * step - 0.35, 6.65), fine, ox)
    for d in boxes["door"]:
        dx0, dy0, dx1, dy1 = d.bounds
        outline(msp, d, "A-ELEV-OPNG", ox)
        if dstyle:  # six-panel door
            cw = (dx1 - dx0 - 1.0) / 2
            for c in range(2):
                for a, b in ((0.4, 1.9), (2.3, 4.0), (4.4, 6.27)):
                    outline(msp, box(dx0 + 0.4 + c * (cw + 0.2), dy0 + a, dx0 + 0.4 + c * (cw + 0.2) + cw, dy0 + b), fine, ox)
        else:
            outline(msp, box(dx0 + 0.6, dy0 + 3.6, dx1 - 0.6, dy1 - 0.4), fine, ox)
            outline(msp, box(dx0 + 0.6, dy0 + 0.4, dx1 - 0.6, dy0 + 3.2), fine, ox)
    for t in transoms:
        outline(msp, t, "A-ELEV-OPNG", ox)
    for wb, o in boxes["window"]:
        x0, y0, x1, y1 = wb.bounds
        outline(msp, wb, "A-ELEV-OPNG", ox)
        cols = None if x1 - x0 < 3.6 else (3 if (wcols and x1 - x0 >= 4.9) else 2)
        for pn in window_panes(wb.bounds, cols=cols):
            outline(msp, pn, fine, ox)
        outline(msp, box(x0 - 0.3, y0 - 0.35, x1 + 0.3, y0), "A-ELEV-OPNG", ox)
        if fac.get("surrounds"):
            outline(msp, box(x0 - 0.4, y0 - 0.35, x1 + 0.4, y1 + 0.4), fine, ox)
    for s in shutters:
        outline(msp, s, fine, ox)
        x0, y0, x1, y1 = s.bounds
        for i in range(1, 8):
            y = y0 + i * (y1 - y0) / 8
            line(msp, (x0 + 0.15, y), (x1 - 0.15, y), L("MATL"), ox)
    brackets = []
    if fac.get("brackets"):
        xs = [0.6, W - 0.6] + [p for a, b, _ in accents for p in (max(0.4, a + 0.9), min(W - 0.4, b - 0.9))]
        for x in xs:
            br = Polygon([(x - 0.2, eb), (x + 0.2, eb), (x + 0.2, eb - 1.3), (x - 0.2, eb - 0.5)])
            brackets.append(br)
            outline(msp, br, fine, ox)
        x = 1.5
        while x < W - 1:  # exposed rafter tails under the fascia
            line(msp, (x, eb), (x, eb - 0.35), fine, ox)
            x += 2.0

    # ---------- annotation
    an = L("ANNO")
    marks = [(FF, "F.F. 0'-0\"")] + ([(ff2, "2ND FLR 10'-0\"")] if ff2 else []) + \
            [(lv["plate"], "PLATE 9'-0\"" if stories == 1 else "PLATE 18'-0\"")]
    for y, lab in marks:
        line(msp, (-5.2, y), (-0.6, y), an, ox)
        text(msp, lab, P(ox - 5.2, y + 0.3), H_NOTE, layer=an)
    for a, b, pt in accents:
        text(msp, f"{round(pt * 12):d}:12", P(ox + (a + b) / 2, et + 1.6), H_NOTE, TA.MIDDLE_CENTER, layer=an)
    drawing_title(msp, f"FRONT ELEVATION {label}", fac["style"].upper(), ox, -4.6, an, width=max(30, W))

    # ---------- keynotes: one MATL multileader per code, tags lined up above the roof / below grade
    def inside(geom, prefer=None):
        pgs = sorted(polygons(geom), key=lambda g: -g.area)
        if not pgs:
            return None
        g = pgs[0]
        if prefer:
            for px, py in prefer:
                if g.buffer(-0.3).contains(Point(px, py)):
                    return (px, py)
        p = polylabel(g, 0.05)
        return (p.x, p.y)

    notes = []
    rp = inside(roof, [(W * 0.75, et + (apex - et) * 0.3), (W * 0.25, et + (apex - et) * 0.3)])
    if rp:
        notes.append((roof_code, rp))
    notes.append(("TRM-01", (W - 1.2, eb + 0.25)))
    for g in gable_inner:
        notes.append((fac.get("gable_fill", fac["field"]), ((g.bounds[0] + g.bounds[2]) / 2 - 1.5, g.bounds[1] + 0.9)))
    if not dutch.is_empty:
        notes.append((fac.get("gable_fill", fac["field"]), ((dutch.bounds[0] + dutch.bounds[2]) / 2 - 1.2, dutch.bounds[1] + 0.8)))
    if not face.is_empty:
        notes.append((fac.get("gable_fill", fac["field"]), ((face.bounds[0] + face.bounds[2]) / 2 + 1.5, face.bounds[1] + 1.0)))
    if not pent.is_empty:
        notes.append((porch_roof_code, (pent.bounds[2] - 1.5, (pent.bounds[1] + pent.bounds[3]) / 2)))
    if garages:
        g = garages[0].bounds
        notes.append(("GAR-01", ((g[0] + g[2]) / 2, 1.0)))
    if boxes["door"]:
        d = boxes["door"][0].bounds
        notes.append(("DOR-01", (d[0] + 0.7, FF + 2.2)))
    if porch:
        notes.append(("POR-01", (porch[2] - 0.8 if not columns else columns[0].bounds[0] + 0.5,
                                 FF / 2 if not columns else FF + 3.5)))
    if boxes["window"]:
        wb = sorted(boxes["window"], key=lambda t: (t[1]["level"], -t[0].bounds[0]))[0][0].bounds
        notes.append((win_code, (wb[0] + 0.8, wb[1] + 1.2)))
    if shutters:
        s = shutters[-1].bounds
        notes.append(("SHT-01", ((s[0] + s[2]) / 2, s[1] + 1.4)))
    if fac.get("bands"):
        bp = inside(bands, [(W - 3, band_ys[0])])
        if bp:
            notes.append(("TRM-02", bp))
    if brackets:
        notes.append(("TRM-03", (brackets[1].bounds[0] + 0.2, eb - 0.6)))
    if fac.get("wainscot"):
        wp = inside(lower.intersection(box(0, 0, W, fac["wainscot"][1])))
        if wp:
            notes.append((fac["wainscot"][0], wp))
        fp = inside(lower.difference(box(0, 0, W, fac["wainscot"][1])))
    else:
        fp = inside(lower)
    if fp:
        notes.append((fac["field"], fp))
    if split:
        up = inside(fw.difference(box(-1, -1, W + 1, split)))
        if up:
            notes.append((upper, up))
    used = sorted({c for c, _ in notes})
    row_top = apex + 2.4
    rows = ((row_top, mleader.ConnectionSide.bottom, [n for n in notes if n[1][1] > eb * 0.55]),
            (-2.3, mleader.ConnectionSide.top, [n for n in notes if n[1][1] <= eb * 0.55]))
    for row_y, side, members in rows:
        if not members:
            continue
        members.sort(key=lambda n: n[1][0])
        xs = spread([n[1][0] for n in members], TAG_W, -1.5, W + 4.0)
        for (mcode, (ax, ay)), tx in zip(members, xs):
            ml = msp.add_multileader_block(style="MATL", dxfattribs={"layer": an})
            ml.set_content(name="MATL_TAG", alignment=mleader.BlockAlignment.center_extents)
            ml.set_arrow_properties(name="DOTSMALL", size=8.0)
            ml.set_attribute("CODE", mcode)
            ml.set_attribute("DESC", mats[mcode].upper())
            ml.add_leader_line(side, [Vec2(P(ox + ax, ay))])
            ml.build(insert=Vec2(P(ox + tx, row_y)))
    legend(msp, ox + W + 6, row_top, used, an, mats, note)
    return {"materials": used, "top": row_top, "apex": apex, "width": W, "eave": eb,
            "areas": {k: round(v, 1) for k, v in areas.items()}}
