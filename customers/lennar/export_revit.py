"""Revit building data for one plan (generator/plat_gen/revit_export.py), for the Dynamo builder and the Revit MCP.

Usage: python3 export_revit.py 2186 P [--stretch 56,2] [--out DIR]
  2186 P          plan code (library or sample) and facade label
  --stretch y,d   repeat a STRETCH made in Forma: everything behind y ft moves back d ft (Bayberry version 3: 56,2)

Colors come from the plan's approved rendering for that facade (picked by eye and sampled), so the model reads like it.
"""
import argparse
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent.parent / "generator"))
from plat_gen import revit_export  # noqa: E402

CAT = json.load(open(HERE / "catalog.json"))
MATS = json.load(open(HERE / "materials.json"))

# colors read off the approved renderings (hex); anything not listed falls back to a neutral
COLORS = {
    "BRK-01": "#8E5B45", "SID-01": "#A39579", "SID-02": "#B9AE98", "STN-01": "#A0968A", "ROF-01": "#776D61",
    "TRM-01": "#ECE8DF", "GAR-01": "#988D7E", "DOR-01": "#22304A", "SHT-01": "#E9E5DC", "WIN-01": "#F4F2EE",
}


def find_plan(code):
    for p in CAT["plans"]:
        if p["code"] == code:
            return p
    src = (HERE / "make_samples.py").read_text()
    ns = {"__file__": str(HERE / "make_samples.py"), "__name__": "samples"}
    exec(compile(src.split("def q(")[0], "make_samples", "exec"), ns)
    for p in ns["SAMPLES"]:
        if p["code"] == code:
            return p
    raise SystemExit(f"no plan {code}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("code")
    ap.add_argument("facade")
    ap.add_argument("--stretch")
    ap.add_argument("--version", type=int)
    ap.add_argument("--out", default=str(HERE / "revit"))
    a = ap.parse_args()
    p = find_plan(a.code)
    fac = next(f for f in CAT["facades"][p["division"]] if f["label"] == a.facade)
    fac = {**fac, **p.get("facade_overrides", {}).get(a.facade, {})}
    used = [c for c in [fac.get("field"), fac.get("gable_fill"), fac.get("roof_mat", "ROF-01"), "TRM-01", "GAR-01",
                        "DOR-01", "SHT-01" if fac.get("shutters") else None, fac.get("windows", "WIN-01"),
                        *(fac["wainscot"][:1] if fac.get("wainscot") else [])] if c]
    roles = {fac.get("field"): "wall field", fac.get("gable_fill"): "gable fill", fac.get("roof_mat", "ROF-01"): "roof",
             "TRM-01": "trim and fascia", "GAR-01": "garage door", "DOR-01": "entry door", "SHT-01": "shutters",
             fac.get("windows", "WIN-01"): "window frames"}
    if fac.get("wainscot"):
        roles[fac["wainscot"][0]] = f"wainscot to {fac['wainscot'][1]} ft"
    mats = [{"code": c, "name": MATS.get(c) or {"DOR-01": "Insulated fiberglass front door"}.get(c, c),
             "role": roles.get(c, ""), "color": COLORS.get(c, "#9A9A9A")} for c in dict.fromkeys(used)]
    stretch = None
    if a.stretch:
        y, d = (float(v) for v in a.stretch.split(","))
        stretch = {"cut_y": y, "dy": d}
    meta = {"division": p["division"], "collection": p.get("collection"), "facade": a.facade,
            "version": a.version, "stretch": stretch,
            "plat_link": f"https://plat-wheat.vercel.app/plans/{a.code}"}
    data = revit_export.export(p, fac, mats, stretch, meta)
    out = pathlib.Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    f = out / f"{a.code}_{p['name'].replace(' ', '')}_{a.facade}_revit.json"
    f.write_text(json.dumps(data, indent=1))
    pl = data["plan"]
    print(f"{f.name}: {pl['width']} x {pl['depth']} ft, {pl['heated_sf']} sf heated, {len(data['walls'])} walls, "
          f"{len(data['doors'])} doors, {len(data['windows'])} windows, {len(data['rooms'])} rooms")


if __name__ == "__main__":
    main()
