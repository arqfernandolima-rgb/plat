"""Building data for Revit from a plan program: the same layout, walls, openings and rooms the drawings are made from,
as plain JSON a Revit builder (Dynamo, or C# sent through a Revit MCP) can turn into a model.

Coordinates are feet: x across the front from the left, y toward the rear, z above the first floor level (FF).
Exterior walls are given by their centerline (the drawing keeps them inside the envelope); interior walls by the
shared edge of the rooms they separate, ends pulled to the exterior centerline so Revit joins them. Open rooms
(kitchen, dining, family) get room separation lines instead of walls, so Revit's rooms match the plan's.

`stretch` repeats an edit made in Forma: {"cut_y": y, "dy": d} moves everything behind y back by d (rooms that cross
y get deeper), like an AutoCAD STRETCH across the full width.
"""
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import unary_union

from . import layout as L
from . import plan as P
from .elevation import FF, OH, levels as elev_levels

DOOR_H, OHD_H = 6.67, 7.0
WIN_HEAD = 8.0  # above FF on the first floor, as the elevations draw it


def stretch_layout(lay, cut_y, dy):
    for n, rooms in lay.levels.items():
        for r in rooms:
            x0, y0, x1, y1 = r.rect
            if y0 >= cut_y:
                r.rect = (x0, y0 + dy, x1, y1 + dy)
            elif y1 > cut_y:
                r.rect = (x0, y0, x1, y1 + dy)
        lay.depth[n] = lay.depth[n] + dy
    if lay.patio and lay.patio[1] >= cut_y:
        x0, y0, x1, y1 = lay.patio
        lay.patio = (x0, y0 + dy, x1, y1 + dy)
    return lay


def _r(v):
    return round(float(v), 4)


def _pt(p):
    return [_r(p[0]), _r(p[1])]


def _ring(poly):
    coords = list(poly.exterior.coords)[:-1]
    # drop collinear points so each wall is one straight run
    out = []
    n = len(coords)
    for i in range(n):
        a, b, c = coords[i - 1], coords[i], coords[(i + 1) % n]
        if abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) > 1e-6:
            out.append(b)
    return out


def _merge(segs):
    """Join collinear touching segments of the same type: (ori, c, lo, hi, type)."""
    segs = sorted(segs, key=lambda s: (s[0], round(s[1], 4), s[4], s[2]))
    out = []
    for s in segs:
        if out:
            o = out[-1]
            if o[0] == s[0] and abs(o[1] - s[1]) < 1e-4 and o[4] == s[4] and s[2] <= o[3] + 1e-4:
                out[-1] = (o[0], o[1], o[2], max(o[3], s[3]), o[4])
                continue
        out.append(s)
    return out


def export(p, facade, mats_info, stretch=None, meta=None):
    lay, _ = L.solve(p)
    if stretch:
        stretch_layout(lay, stretch["cut_y"], stretch["dy"])
    stories = len(lay.levels)
    if stories != 1:
        raise ValueError("revit_export handles one-story plans for now")
    lv = P.Level(lay, 1)
    ops = P.resolve_doors(lv)
    ops += P.auto_windows(lv, ops)
    env = lv.env  # indoor rooms (garage included), porch and patio left out
    heights = elev_levels(1)
    wall_h = heights["plate"] - FF  # 9'-0" plate

    # ---- walls
    walls = []
    center = env.buffer(-P.EXT_T / 2, join_style=2)
    pts = _ring(center)
    for i in range(len(pts)):
        a, b = pts[i], pts[(i + 1) % len(pts)]
        walls.append({"id": f"E{i + 1}", "type": "exterior", "start": _pt(a), "end": _pt(b)})

    segs = []
    rs = lv.indoor
    for i, a in enumerate(rs):
        for b in rs[i + 1:]:
            if lv.is_open(a, b):
                continue
            sh = P.shared(a.rect, b.rect)
            if not sh:
                continue
            kind = "garage" if "uncond" in (a.type, b.type) else "interior"
            segs.append((sh[0], sh[1], sh[2], sh[3], kind))
    boundary = env.exterior
    k = 0
    for ori, c, lo, hi, kind in _merge(segs):
        a = (lo, c) if ori == "h" else (c, lo)
        b = (hi, c) if ori == "h" else (c, hi)
        # pull ends that sit on the envelope to the exterior wall centerline
        ux, uy = (1, 0) if ori == "h" else (0, 1)
        if boundary.distance(Point(a)) < 1e-3:
            a = (a[0] + ux * P.EXT_T / 2, a[1] + uy * P.EXT_T / 2)
        if boundary.distance(Point(b)) < 1e-3:
            b = (b[0] - ux * P.EXT_T / 2, b[1] - uy * P.EXT_T / 2)
        if (abs(b[0] - a[0]) + abs(b[1] - a[1])) < 0.5:
            continue
        k += 1
        walls.append({"id": f"I{k}", "type": kind, "start": _pt(a), "end": _pt(b)})

    def host(o):
        """The wall an opening sits in: the nearest wall running the same way through its center."""
        cx, cy = ((o["a"] + o["b"]) / 2, o["c"]) if o["ori"] == "h" else (o["c"], (o["a"] + o["b"]) / 2)
        best, bd = None, 9e9
        for w in walls:
            (x0, y0), (x1, y1) = w["start"], w["end"]
            horiz = abs(y1 - y0) < 1e-6
            if horiz != (o["ori"] == "h"):
                continue
            d = LineString([(x0, y0), (x1, y1)]).distance(Point(cx, cy))
            if d < bd:
                best, bd = w, d
        (x0, y0), (x1, y1) = best["start"], best["end"]
        # the point on the wall's centerline
        if abs(y1 - y0) < 1e-6:
            cy = y0
        else:
            cx = x0
        return best["id"], [_r(cx), _r(cy)], round(bd, 3)

    doors, windows = [], []
    for i, o in enumerate(ops):
        wid, at, off = host(o)
        w = _r(o["b"] - o["a"])
        if o["kind"] == "window":
            sill = o.get("sill", 3.0)
            windows.append({"id": f"WIN{len(windows) + 1}", "wall": wid, "at": at, "width": w, "sill": sill,
                            "height": _r(WIN_HEAD - sill), "room": o["room"], "facing": o["normal"]})
        else:
            kind = {"ohd": "garage", "slider": "slider", "bypass": "closet", "ext": "entry"}.get(o["kind"], "door")
            if o["kind"] == "door" and o["ext"]:
                kind = "entry"
            doors.append({"id": f"D{len(doors) + 1}", "wall": wid, "at": at, "width": w,
                          "height": OHD_H if kind == "garage" else DOOR_H, "kind": kind, "room": o["room"],
                          "exterior": o["ext"], "facing": o["normal"]})

    # ---- rooms (one per id; pieces joined) and separation lines between open rooms
    rooms = []
    num = 100
    for rid, pieces in lv.by_id.items():
        r0 = pieces[0]
        if r0.type == "outdoor":
            continue
        shape = unary_union([box(*r.rect) for r in pieces])
        num += 1
        name = r0.name or P.room_name(r0.label)
        if rid.startswith("cl") or rid == "linen":
            name = "Closet" if rid.startswith("cl") else "Linen"
        pt = shape.representative_point()
        rooms.append({"id": rid, "number": str(num), "name": name, "type": r0.type, "point": _pt((pt.x, pt.y)),
                      "boundary": [_pt(c) for c in list(shape.exterior.coords)[:-1]],
                      "area_sf": round(shape.area, 1), "heated": r0.type in L.HEATED})
    separators = []
    for i, a in enumerate(rs):
        for b in rs[i + 1:]:
            if a.id == b.id or not lv.is_open(a, b):
                continue
            sh = P.shared(a.rect, b.rect)
            if sh:
                ori, c, lo, hi = sh
                separators.append({"between": [a.id, b.id], "start": _pt((lo, c) if ori == "h" else (c, lo)),
                                   "end": _pt((hi, c) if ori == "h" else (c, hi))})

    # ---- floors: the slab under the envelope; porch and patio slabs a step down
    floors = [{"id": "slab", "name": "Slab", "boundary": [_pt(c) for c in _ring(env)], "top": 0.0}]
    porch = next((r.rect for r in lay.levels[1] if r.id == "porch"), None)
    if porch:
        floors.append({"id": "porch", "name": "Porch", "boundary": [_pt(c) for c in _ring(box(*porch))], "top": -0.33})
    if lay.patio:
        floors.append({"id": "patio", "name": "Covered Patio", "boundary": [_pt(c) for c in _ring(box(*lay.patio))],
                       "top": -0.33})

    # ---- roof: hip over the whole footprint (porch under it), eaves 1 ft out; a front gable over the garage
    W, D = lay.W, lay.depth[1]
    pitch = facade.get("pitch", 5 / 12)
    roof = {"form": facade.get("roof", "hip"), "pitch": round(pitch, 4), "pitch_text": f"{round(pitch * 12)}:12",
            "overhang": OH, "base": _r(wall_h),
            "footprint": [_pt(c) for c in _ring(box(-OH, -OH, W + OH, D + OH))]}
    if facade.get("accent") == "garage":
        g = next(r.rect for r in lay.levels[1] if r.id == "garage")
        roof["front_gables"] = [{"over": "garage", "x0": _r(g[0] - OH), "x1": _r(g[2] + 0.5), "pitch": round(8 / 12, 4),
                                 "fill": facade.get("gable_fill")}]
    if lay.patio:
        x0, y0, x1, y1 = lay.patio
        roof["patio"] = {"footprint": [_pt(c) for c in _ring(box(x0 - 0.5, D, x1 + 0.5, y1 + 0.5))],
                         "pitch": round(2 / 12, 4), "slopes_to": "rear"}

    return {
        "schema": "plat-revit/1",
        "units": "feet",
        "plan": {**(meta or {}), "code": p["code"], "name": p["name"], "stories": stories, "width": W, "depth": D,
                 "heated_sf": round(sum(r["area_sf"] for r in rooms if r["heated"]))},
        "levels": [{"name": "Level 1", "elevation": FF}, {"name": "Plate", "elevation": heights["plate"]}],
        "wall_types": {"exterior": {"thickness": P.EXT_T, "finish": facade.get("field")},
                       "garage": {"thickness": P.GAR_T}, "interior": {"thickness": P.INT_T}},
        "wall_height": _r(wall_h),
        "walls": walls,
        "doors": doors,
        "windows": windows,
        "rooms": rooms,
        "room_separators": separators,
        "floors": floors,
        "roof": roof,
        "facade": {"label": facade["label"], "style": facade["style"], "description": facade["description"],
                   "materials": mats_info},
    }
