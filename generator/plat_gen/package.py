"""Build one template package: DXF (plans, facade elevations, sheets), plot style table and metadata sidecar.

Builder-neutral: the plan program, facade packages, builder name and material descriptions come from the caller
(a customer catalog such as customers/lennar/catalog.json).
"""
import json
import math
import pathlib

from . import cad, elevation, layout, plan, takeoff
from .cad import CTB_NAME, H_TITLE

ELEV_X0, ELEV_DX = 150, 150      # model-space spacing keeps each viewport (~122 ft wide) clear of its neighbors
L2_X = -150                      # second floor plan sits left of the first floor
LOT_WIDTHS = [20, 24, 30, 35, 40, 45, 50, 55, 60, 65, 70]


def min_lot(W, townhome):
    need = W if townhome else W + 8
    return next((v for v in LOT_WIDTHS if v >= need - 1e-6), math.ceil(need / 5) * 5)


def plan_title(stories, n):
    return "FLOOR PLAN" if stories == 1 else ("FIRST FLOOR PLAN" if n == 1 else "SECOND FLOOR PLAN")


def option_layers(lay, p):
    return (["OPT-PATIO-EXT"] if lay.patio else []) + (["OPT-FLEX-BED"] if p.get("flex") else [])


def draw_options(msp, lay, p):
    """Option content beyond the patio extension (which plan.draw_level draws)."""
    if p.get("flex"):  # the flex room or study becomes a bedroom with a reach-in closet
        r = next(r for r in lay.levels[1] if r.id == "study")
        x0, y0, x1, y1 = r.rect
        msp.add_lwpolyline(cad.rect_pts((x0 + 0.5, y1 - 2.2, x1 - 0.5, y1 - 0.2)), close=True,
                           dxfattribs={"layer": "OPT-FLEX-BED", "linetype": "DASHED", "ltscale": 0.4})
        cad.text(msp, f"OPT: BED {p['beds'] + 1} W/ CLOSET", cad.P((x0 + x1) / 2, y0 + 2.0), cad.H_NOTE,
                 cad.TA.MIDDLE_CENTER, layer="OPT-FLEX-BED")


def variant_of(p):
    return sum(ord(ch) * (k + 1) for k, ch in enumerate(p["code"] + p["name"]))


def build(p, facades, builder, mats, out_dir, community=None, date="2026-12-07", revision=1, model_of=None):
    """Template package, or a community model when model_of = {"name", "code"} is given (title block COMMUNITY
    filled, file name prefixed with the community code)."""
    out = pathlib.Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    lay, heated = layout.solve(p)
    stories = len(lay.levels)
    labels = [f["label"] for f in facades]
    options = option_layers(lay, p)
    doc = cad.setup_doc(builder, labels, options)
    msp = doc.modelspace()
    plans = {}
    for n in sorted(lay.levels):
        plans[n] = plan.draw_level(msp, lay, n, 0 if n == 1 else L2_X, 0, plan_title(stories, n))
    draw_options(msp, lay, p)
    facades_meta = []
    tops = []
    elevs = {}
    for i, f in enumerate(facades):
        ox = ELEV_X0 + i * ELEV_DX
        pitch = f.get("pitch", 5 / 12)
        note = f"Roof pitch {round(pitch * 12)}:12 U.N.O., 12\" overhang U.N.O."
        res = elevation.draw(msp, lay, plans, f, ox, mats, note, stories, variant=variant_of(p))
        elevs[f["label"]] = res
        tops.append(res["top"])
        facades_meta.append({"label": f["label"], "style": f["style"], "description": f["description"],
                             "materials": res["materials"], "model_space_origin_ft": [ox, 0]})

    div_name = p["division_name"]
    W = lay.W
    D1 = lay.depth[1]
    attribs = lambda facade, title, sheet: {
        "DIVISION": f"{div_name.upper()} ({p['division']})", "COLLECTION": p["collection"].upper(),
        "PLAN_NAME": p["name"].upper(), "PLAN_CODE": p["code"], "FACADE": facade, "SWING": "L",
        "REVISION": f"{revision:02d}", "DATE": date, "SCALE": "1/4\" = 1'-0\"", "SHEET_TITLE": title, "SHEET": sheet,
        **({"COMMUNITY": model_of["name"].upper()} if model_of else {})}
    sheets = []
    for n in sorted(lay.levels):
        ox = 0 if n == 1 else L2_X
        d = lay.depth[n]
        name = f"A1.{n - 1} " + ("Floor Plan" if stories == 1 else ("First Floor Plan" if n == 1 else "Second Floor Plan"))
        top = d + (12 if (n == 1 and lay.patio) else 2)
        cad.add_sheet(doc, name, attribs("ALL", name.split(" ", 1)[1].upper(), f"A1.{n - 1}"),
                      (ox + W / 2 - 1, (top - 14) / 2))
        sheets.append(name)
    for i, f in enumerate(facades):
        ox = ELEV_X0 + i * ELEV_DX
        name = f"A2.{i + 1} Elevation - Facade {f['label']}"
        cad.add_sheet(doc, name, attribs(f["label"], f"FRONT ELEVATION {f['label']}", f"A2.{i + 1}"),
                      (ox + (W + 14) / 2, (tops[i] - 7) / 2))
        sheets.append(name)
    doc.layouts.delete("Layout1")
    base = f"{p['code']}_{p['name'].replace(' ', '')}_L"
    if model_of:
        base = f"{model_of['code']}_{p['code']}_{p['name'].replace(' ', '')}"
    doc.saveas(out / f"{base}.dxf")
    cad.write_ctb(out / CTB_NAME)

    rooms = [r for n in sorted(plans) for r in plans[n]["rooms"]]
    heated_sf = round(sum(plans[n]["heated"] for n in plans))
    wet = round(sum(r["area_sf"] for r in rooms if r["type"] == "wet"), 1)
    garage_sf = round(sum(r["area_sf"] for r in rooms if r["id"].startswith("garage")))
    bays = p["garage"] + p.get("suite_garage", 0)
    lot = min_lot(W, lay.party_walls)
    owner_level = next((r["level"] for r in rooms if r["id"] == "ownbed"), 1)
    pitches = ["5:12 main"] + (["3:12 Modern"] if any(f.get("pitch") for f in facades) else [])
    if any(f.get("accent") for f in facades):
        pitches.append("8:12 front gables")
    pitch_txt = "8:12 front gable" if all(f["roof"] == "gable" for f in facades) else ", ".join(pitches)
    options_meta = []
    if lay.patio:
        options_meta.append({"code": "OPT-PATIO-EXT", "label": "Extended covered patio +6'", "layer": "OPT-PATIO-EXT",
                             "sf_delta": 0})
    if p.get("flex"):
        options_meta.append({"code": "OPT-FLEX-BED", "label": f"Bedroom {p['beds'] + 1} in place of the flex room",
                             "layer": "OPT-FLEX-BED", "sf_delta": 0})
    base_q = takeoff.base(lay, plans, p)
    meta = {
        "plan_code": p["code"], "plan_name": p["name"], "division": p["division"], "collection": p["collection"],
        "archetype": p["archetype"], "variant": f"{p['archetype']}-{lot}-{p['beds']}BR", "revision": revision,
        "product_type": "Townhome" if p.get("product") == "townhome" else "Single-family detached",
        "stories": stories, "beds": p["beds"], "baths_full": p["baths"][0], "baths_half": p["baths"][1],
        "garage": {"bays": bays, "load": "front", "suite_bays": p.get("suite_garage", 0)},
        "owner_suite": ("first floor" if owner_level == 1 else "second floor") if stories == 2 else "main floor, rear corner",
        "next_gen": bool(p.get("next_gen")), "flex_room": bool(p.get("flex")),
        "footprint_ft": {"width": W, "depth": round(D1, 2)}, "min_lot_width_ft": lot,
        "lot_assumed": {"width": lot, "depth": 110 if lot < 50 else 120},
        "setbacks_assumed_ft": {"front": 20, "side": 0 if lay.party_walls else 4, "rear": 10},
        "foundation": "slab", "plate_height_ft": 9, "roof_pitch": pitch_txt, "overhang_in": 12,
        "swing_drawn": "L", "swings_available": ["L"] if lay.party_walls else ["L", "R"],
        "public_reference": {"name": p["name"], "community": community, "beds": p["beds"],
                             "baths": p["baths"][0] + 0.5 * p["baths"][1], "garage": p["garage"], "sf": p["sf_public"],
                             "source": p.get("source")},
        "beds_max": p["beds"] + 1 if p.get("flex") else None, "status": p.get("status", "released"),
        "generated": True, "generated_fields": p.get("generated", []),
        "geometry_source": f"archetype {p['archetype']} rules (generated, not traced)",
        "revision_of_code": p.get("revision_of"),
        "heated_sf": heated_sf, "heated_sf_by_level": {str(n): round(plans[n]["heated"]) for n in plans},
        "wet_rooms_sf": wet, "garage_sf": garage_sf,
        "room_tags": len(msp.query('INSERT[name=="ROOM_TAG"]')),
        "rooms": [r for r in rooms if r["type"] != "uncond" or r["id"] in ("garage", "garage2", "porch", "patio")],
        "facades": facades_meta, "options": options_meta, "sheets": sheets,
        "drawing_standard": {"units": "inches", "text_style": "PLAN-TEXT", "text_heights_in": list(cad.H_NOTE for _ in [0]) + [cad.H_LABEL, H_TITLE],
                             "area_layer": "A-AREA",
                             "material_callout": "MATL multileader keynote, block MATL_TAG (CODE shown, DESC invisible) + legend",
                             "facade_layers": "FAC-<label>-ELEV / -MATL / -ANNO", "option_layers": "OPT-<code>",
                             "presentation": {"preset": "C", "name": "Technical", "plot_style": CTB_NAME}},
        "model_space": {"plans": {str(n): [0 if n == 1 else L2_X, 0] for n in plans},
                        "plan_extents_ft": {str(n): [W, round(lay.depth[n], 2)] for n in plans},
                        "elevation_tops_ft": [round(t, 2) for t in tops]},
        "takeoff": {"base": base_q, "facades": {lb: takeoff.facade(lay, f, elevs[lb], base_q)
                                                for lb, f in ((f["label"], f) for f in facades)},
                    "options": takeoff.options(lay, p),
                    "front": {f["label"]: takeoff.front(elevs[f["label"]]) for f in facades}},
    }
    json.dump(meta, open(out / f"{base}.meta.json", "w"), indent=2)
    return out / f"{base}.dxf", meta
