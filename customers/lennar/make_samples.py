"""Sample drawings for "Add a plan" (/plans/new): three plans that are not in the library, one per outcome.

  2186 Bayberry  (HOU)  a new single-story plan drawn to the standard      -> goes into the library
  1712 Sandpiper (TPA)  Oxford's floor plan under Tampa facades            -> Needs review, possible duplicate
  2960 Linden    (CLT)  an old drawing: legacy layers, loose material notes, blank title fields -> Needs review

Each is generated like the library (generator/plat_gen) and written to customers/lennar/samples/<code>_<Name>/, with the
DXF and sheets PDF copied to web/public/samples/ so the page can offer them. samples_takeoff.sql holds the generated
quantities of the clean samples (base, per facade with the front-elevation part, per option); it only touches a sample
once it has been added through /plans/new, and keeps lines measured in Forma Takeoff (db/014). Only this script and
that SQL are committed.

Usage: python3 make_samples.py [--sql-only]   (--sql-only: no drawings, just samples_takeoff.sql)
"""
import json
import pathlib
import shutil
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "generator"))

from plat_gen import entropy, package, render  # noqa: E402

CAT = json.load(open(HERE / "catalog.json"))
MATS = json.load(open(HERE / "materials.json"))
OUT = HERE / "samples"
WEB = ROOT / "web/public/samples"

oxford = next(p for p in CAT["plans"] if p["name"] == "Oxford")
SAMPLES = [
    {"name": "Bayberry", "code": "2186", "division": "HOU", "collection": "Watermill", "archetype": "A4", "beds": 4,
     "baths": [2, 0], "stories": 1, "garage": 2, "sf": 2186, "sf_public": "2,186", "source": "Sample upload", "generated": ["code"]},
    {**{k: v for k, v in oxford.items() if k not in ("facade_overrides", "revision", "status", "generated")},
     "name": "Sandpiper", "code": "1712", "division": "TPA", "collection": "The Estates", "source": "Sample upload"},
    {"name": "Linden", "code": "2960", "division": "CLT", "collection": "Legends", "archetype": "A3", "beds": 5,
     "baths": [3, 1], "stories": 2, "garage": 2, "sf": 2960, "sf_public": "2,960", "source": "Sample upload",
     "defects": ["legacy_layers", "loose_material_text", "blank_title:SCALE,REVISION"]},
]


def q(v):
    return "null" if v is None else str(v) if isinstance(v, (int, float)) else "'" + str(v).replace("'", "''") + "'"


def takeoff_sql(metas):
    """Generated quantities of the clean samples, for template_quantities (same shape as costs.sql)."""
    rows = []
    for m in metas:
        tk, c = m["takeoff"], q(m["plan_code"])
        rows += [f"({c}, '', '', {q(i)}, {v}, null::numeric)" for i, v in tk["base"].items()]
        rows += [f"({c}, {q(lb)}, '', {q(i)}, {v}, {q(tk['front'].get(lb, {}).get(i))})"
                 for lb, fq in tk["facades"].items() for i, v in fq.items()]
        rows += [f"({c}, '', {q(oc)}, {q(i)}, {v}, null)" for oc, oq in tk["options"].items() for i, v in oq.items()]
    sql = ["-- Generated quantities of the sample plans (customers/lennar/make_samples.py). Applies to a sample only once it",
           "-- has been added through /plans/new. Needs db/014. Idempotent; lines measured in Forma Takeoff keep their value.",
           "insert into template_quantities (template_id, facade_label, option_code, item_code, qty, front_qty)",
           "select t.id, v.facade, v.opt, v.item, v.qty, v.front from (values\n  " + ",\n  ".join(rows),
           ") v(plan, facade, opt, item, qty, front)",
           "join templates t on t.plan_code = v.plan and t.status <> 'retired'",
           "where exists (select 1 from cost_items ci where ci.code = v.item)",
           "on conflict (template_id, facade_label, option_code, item_code) do update set",
           "  qty = case when template_quantities.source = 'generated' then excluded.qty else template_quantities.qty end,",
           "  generated_qty = case when template_quantities.source = 'generated' then null else excluded.qty end,",
           "  front_qty = excluded.front_qty;"]
    (HERE / "samples_takeoff.sql").write_text("\n".join(sql) + "\n")


def main():
    sql_only = "--sql-only" in sys.argv
    WEB.mkdir(parents=True, exist_ok=True)
    metas = []
    for p in SAMPLES:
        div = CAT["divisions"][p["division"]]
        out = OUT / f"{p['code']}_{p['name']}"
        out.mkdir(parents=True, exist_ok=True)
        for old in out.glob("*"):
            old.unlink()
        dxf, meta = package.build({**p, "division_name": div["name"]}, CAT["facades"][p["division"]], CAT["builder"], MATS,
                                  out, div["community"], revision=1)
        if p.get("defects"):
            entropy.apply(dxf, dxf.with_suffix(".meta.json"), p["defects"])
        else:
            metas.append(meta)
        if sql_only:
            continue
        pdf = out / f"{dxf.stem}_sheets.pdf"
        render.sheets(dxf, pdf)
        for f in (dxf, pdf):
            shutil.copyfile(f, WEB / f.name)
        print(f"{p['code']} {p['name']}: {dxf.stat().st_size:,} bytes DXF, {pdf.stat().st_size:,} bytes PDF")
    takeoff_sql(metas)
    print(f"samples_takeoff.sql: {', '.join(m['plan_code'] + ' ' + m['plan_name'] for m in metas)}")


if __name__ == "__main__":
    main()
