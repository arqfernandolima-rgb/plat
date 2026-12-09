"""Quantity takeoff from the generated geometry: what a plan needs, item by item, before any price is applied.

Quantities come from the same layout and openings the drawings are made of: slab and flatwork areas, exterior
and interior wall areas, floor and roof areas, cladding per material, openings, wet rooms and systems. They are
split into a base (every facade), a part per facade (front materials from the elevation, the facade's field
material on the sides and rear, roof covering) and a part per option. Unit costs are applied in the database
(unit_costs x template_quantities), so prices can change without regenerating anything.
"""
import math

from shapely.geometry import box
from shapely.ops import unary_union

from . import layout
from .plan import Level, shared

# code, description, unit, category
ITEMS = [
    ("SLAB", "Slab on grade with site prep", "sf", "structure"),
    ("FLATWORK", "Porch and patio flatwork", "sf", "structure"),
    ("FRAME-EXT", "Exterior wall framing, sheathing and wrap", "sf", "structure"),
    ("FRAME-INT", "Interior partition framing", "sf", "structure"),
    ("FRAME-FLOOR", "Second floor system", "sf", "structure"),
    ("ROOF-STRUCT", "Roof trusses and decking", "sf", "structure"),
    ("ROOF-SHINGLE", "Asphalt shingle roofing", "sf", "envelope"),
    ("ROOF-TILE", "Concrete tile roofing", "sf", "envelope"),
    ("ROOF-METAL", "Standing seam metal roofing", "sf", "envelope"),
    ("CLAD-BRICK", "Brick veneer", "sf", "envelope"),
    ("CLAD-STONE", "Manufactured stone veneer", "sf", "envelope"),
    ("CLAD-SIDING", "Fiber cement lap siding, painted", "sf", "envelope"),
    ("CLAD-BB", "Fiber cement board and batten, painted", "sf", "envelope"),
    ("CLAD-STUCCO", "Stucco on CMU or lath", "sf", "envelope"),
    ("INSULATION", "Wall and ceiling insulation", "sf", "envelope"),
    ("WINDOW", "Windows", "ea", "openings"),
    ("DOOR-EXT", "Exterior doors", "ea", "openings"),
    ("DOOR-INT", "Interior doors and closet doors", "ea", "openings"),
    ("GARAGE-DOOR", "Garage doors with openers", "ea", "openings"),
    ("DRYWALL", "Drywall, hung and finished", "sf", "interiors"),
    ("PAINT-INT", "Interior paint", "sf", "interiors"),
    ("FLOORING", "Floor finishes", "sf", "interiors"),
    ("TRIM", "Interior trim and shelving", "sf", "interiors"),
    ("KITCHEN", "Kitchen cabinets, counters and appliances", "ea", "interiors"),
    ("BATH-FULL", "Full bath: vanity, fixtures, tile", "ea", "interiors"),
    ("BATH-HALF", "Half bath", "ea", "interiors"),
    ("LAUNDRY", "Laundry hookups and finish", "ea", "interiors"),
    ("PLUMBING", "Plumbing rough-in and water heater", "sf", "systems"),
    ("ELECTRICAL", "Electrical and low voltage", "sf", "systems"),
    ("HVAC", "HVAC, per ton", "ton", "systems"),
]
CLADDING = {"BRK-01": "CLAD-BRICK", "STN-01": "CLAD-STONE", "SID-01": "CLAD-SIDING", "SID-02": "CLAD-BB",
            "STC-01": "CLAD-STUCCO", "TRM-02": "CLAD-STUCCO"}
ROOFING = {"ROF-01": "ROOF-SHINGLE", "ROF-02": "ROOF-SHINGLE", "ROF-03": "ROOF-TILE", "ROF-04": "ROOF-METAL"}
WALL_H = {1: 9.0, 2: 9.0}         # plate plus floor system, ft
OVERHANG = 1.0
SIDE_OPENINGS = 0.12              # share of side and rear wall area taken by windows and doors
SF_PER_TON = 550


def roof_factor(pitch):
    return math.sqrt(1 + pitch * pitch)


def _interior_wall_lf(lv):
    lf = 0.0
    rs = lv.indoor
    for i, a in enumerate(rs):
        for b in rs[i + 1:]:
            if lv.is_open(a, b):
                continue
            sh = shared(a.rect, b.rect)
            if sh:
                lf += sh[3] - sh[2]
    return lf


def base(lay, plans, p):
    """Quantities every facade shares. plans: level -> plan.draw_level() result."""
    q = {}
    stories = len(lay.levels)
    levels = {n: Level(lay, n) for n in lay.levels}
    l1 = levels[1]
    q["SLAB"] = l1.env.area
    porch = next((r.rect for r in lay.levels[1] if r.id == "porch"), None)
    outdoor = [box(*porch)] if porch else []
    if lay.patio:
        outdoor.append(box(*lay.patio))
    q["FLATWORK"] = sum(g.area for g in outdoor)
    ext = sum(lv.env.exterior.length * WALL_H[n] if hasattr(lv.env, "exterior")
              else sum(g.exterior.length for g in lv.env.geoms) * WALL_H[n] for n, lv in levels.items())
    q["FRAME-EXT"] = ext
    int_lf = sum(_interior_wall_lf(lv) for lv in levels.values())
    q["FRAME-INT"] = int_lf * 9.0
    if stories == 2:
        q["FRAME-FLOOR"] = levels[2].env.area
    covered = unary_union([l1.env] + outdoor)
    q["ROOF-STRUCT"] = covered.buffer(OVERHANG, join_style=2).area * roof_factor(5 / 12)
    heated = sum(pl["heated"] for pl in plans.values())
    top_heated = sum(r.rect and (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1])
                     for r in lay.levels[stories] if r.type in layout.HEATED)
    garage = sum((r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1]) for r in lay.levels[1] if r.id.startswith("garage"))
    q["INSULATION"] = ext + top_heated
    q["DRYWALL"] = int_lf * 9.0 * 2 + ext + heated + garage
    q["PAINT-INT"] = q["DRYWALL"] - garage
    q["FLOORING"] = heated
    q["TRIM"] = heated
    ops = [o for pl in plans.values() for o in pl["openings"]]
    q["WINDOW"] = sum(1 for o in ops if o["kind"] == "window")
    outside = {"porch", "patio", "front", "rear", "left", "right"}
    ext_doors = [d for d in lay.doors if d.kind != "ohd" and
                 (d.kind in ("ext", "slider") or (isinstance(d.other, str) and d.other in outside))]
    q["DOOR-EXT"] = len(ext_doors)
    q["DOOR-INT"] = sum(1 for d in lay.doors if d.kind in ("door", "bypass") and d not in ext_doors)
    q["GARAGE-DOOR"] = len(lay.garage_doors)
    rooms = [r for n in lay.levels for r in lay.levels[n]]
    fx = [r.fx for r in rooms]
    q["KITCHEN"] = max(1, sum(1 for f in set((r.id, r.fx) for r in rooms) if f[1] in ("kitchen", "kitchenette")))
    q["BATH-FULL"] = p["baths"][0]
    q["BATH-HALF"] = p["baths"][1]
    q["LAUNDRY"] = max(1, fx.count("laundry") and 1)
    q["PLUMBING"] = heated
    q["ELECTRICAL"] = heated
    q["HVAC"] = math.ceil(heated / SF_PER_TON * 2) / 2
    return {k: round(v, 1) for k, v in q.items() if v}


def front(elev):
    """The front-elevation part of each facade cladding line (what an estimator measures on the elevation sheet)."""
    q = {}
    for code, a in elev["areas"].items():
        item = CLADDING.get(code)
        if item:
            q[item] = q.get(item, 0) + a
    return {k: round(v, 1) for k, v in q.items() if v > 0.05}


def facade(lay, fac, elev, base_q):
    """Quantities that change with the facade: front materials as drawn, the field material on the sides and rear,
    roof covering. elev: elevation.draw() result (its 'areas' are front-face areas per material code)."""
    q = {}
    front_gross = lay.W * elev["eave"]
    for code, a in elev["areas"].items():
        item = CLADDING.get(code)
        if item:
            q[item] = q.get(item, 0) + a
    sides = max(0.0, base_q["FRAME-EXT"] - front_gross) * (1 - SIDE_OPENINGS)
    field = CLADDING.get(fac.get("upper") or fac["field"], "CLAD-SIDING") if len(lay.levels) == 2 else \
        CLADDING.get(fac["field"], "CLAD-SIDING")
    if len(lay.levels) == 2 and fac.get("upper"):  # lower story in the field material, upper in the upper one
        half = sides / 2
        q[CLADDING.get(fac["field"], "CLAD-SIDING")] = q.get(CLADDING.get(fac["field"], "CLAD-SIDING"), 0) + half
        q[field] = q.get(field, 0) + half
    else:
        q[field] = q.get(field, 0) + sides
    roof = ROOFING.get(fac.get("roof_mat", "ROF-01"), "ROOF-SHINGLE")
    pitch = fac.get("pitch", 5 / 12)
    q[roof] = base_q["ROOF-STRUCT"] / roof_factor(5 / 12) * roof_factor(pitch)
    porch_roof = fac.get("porch_roof")
    if porch_roof and ROOFING.get(porch_roof) != roof:
        porch = next((r.rect for r in lay.levels[1] if r.id == "porch"), None)
        if porch:
            a = (porch[2] - porch[0] + 2) * (porch[3] - porch[1] + 1) * roof_factor(pitch)
            q[roof] -= a
            q[ROOFING[porch_roof]] = q.get(ROOFING[porch_roof], 0) + a
    return {k: round(v, 1) for k, v in q.items() if v > 0.05}


def options(lay, p):
    """Quantities each option adds."""
    out = {}
    if lay.patio:
        x0, y0, x1, y1 = lay.patio
        a = 6 * (y1 - y0)
        roof = round(a * 1.25 * roof_factor(5 / 12), 1)   # extension plus its overhang
        out["OPT-PATIO-EXT"] = {"FLATWORK": round(a, 1), "ROOF-STRUCT": roof, "ROOF-SHINGLE": roof,
                                "FRAME-EXT": round(a * 0.8, 1),        # beam, posts and soffit framing
                                "PAINT-INT": round(a, 1), "ELECTRICAL": round(a, 1)}
    if p.get("flex"):
        r = next(r for r in lay.levels[1] if r.id == "study")
        w = r.rect[2] - r.rect[0]
        out["OPT-FLEX-BED"] = {"FRAME-INT": round(w * 9, 1), "DRYWALL": round(w * 9 * 2, 1),
                               "PAINT-INT": round(w * 9 * 2, 1), "DOOR-INT": 2, "TRIM": round(w * 2.2, 1)}
    return out
