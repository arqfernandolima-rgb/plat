"""Generate a sample community from communities/<slug>.json with the builder-neutral generator.

- Community models: each adopted template saved into the community (title block COMMUNITY filled, file name
  prefixed with the community code), DXF + sheets PDF + CTB in communities/<slug>/models/<code>/.
- Lot plans: one package per sold lot (swing, facade, options, lot number, plot plan) in
  communities/<slug>/lots/<lot key>/: DXF, plot plan PDF, and the permit set PDF once the lot is permitted.
- Web copies in web/public/communities/<slug>/, the ACC upload manifest web/src/data/community_sample.json
  (folders, files, custom attribute values; /admin step 6 reads it) and the database seed communities/<slug>.sql.

Only the JSON, the SQL and the *.meta.json sidecars are committed; the rest regenerates.

Usage: python3 build_community.py [slug] [--jobs N] [--sql-only]   (--sql-only rewrites the SQL from the sidecars)
"""
import argparse
import json
import pathlib
import shutil
import sys
from datetime import datetime, timedelta
from multiprocessing import Pool

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "generator"))

from plat_gen import lotplan, package, render  # noqa: E402

CAT = json.load(open(HERE / "catalog.json"))
MATS = json.load(open(HERE / "materials.json"))
PLANS = {p["code"]: p for p in CAT["plans"]}
PERMITTED = {"permitted", "started", "closed"}   # lots that have a permit set by now
DATE = "2026-12-07"


def q(s):
    return "'" + str(s).replace("'", "''") + "'"


def program(code, division):
    return {**PLANS[code], "division_name": CAT["divisions"][division]["name"]}


def attrs_common(p, meta, beds=None):
    return {"Plan Code": p["code"], "Plan Name": p["name"], "Division": p["division"], "Collection": p["collection"],
            "Product Type": "Townhome" if p.get("product") == "townhome" else "Single-family",
            "Stories": str(meta["stories"] if "stories" in meta else p["stories"]),
            "Beds": str(beds or p["beds"]), "Baths": f"{p['baths'][0] + 0.5 * p['baths'][1]:g}",
            "Garage": f"{p['garage']}-car", "Heated SF": str(meta["heated_sf"])}


def build_model(args):
    com, m = args
    c = com["community"]
    p = program(m["plan_code"], c["division"])
    out = HERE / "communities" / com["slug"] / "models" / m["plan_code"]
    dxf, meta = package.build(p, CAT["facades"][c["division"]], CAT["builder"], MATS, out, c["name"],
                              date=m["adopted"], revision=p.get("revision", 1), model_of=c)
    pdf = out / f"{dxf.stem}_sheets.pdf"
    render.sheets(dxf, pdf)
    meta["community_model"] = {"community": c["name"], "source_template": f"{p['code']} {p['name']}",
                               "source_revision": p.get("revision", 1), "adopted": m["adopted"]}
    json.dump(meta, open(out / f"{dxf.stem}.meta.json", "w"), indent=2)
    return m["plan_code"], dxf, pdf, meta


def build_lot(args):
    com, lot = args
    c = com["community"]
    p = program(lot["plan_code"], c["division"])
    facade = next(f for f in CAT["facades"][c["division"]] if f["label"] == lot["facade"])
    key = lotplan.lot_key(lot)
    out = HERE / "communities" / com["slug"] / "lots" / key
    model = f"{c['code']}_{p['code']}_{p['name'].replace(' ', '')}.dxf v1"
    date = (datetime.fromisoformat(lot["sold"]) + timedelta(days=1)).date().isoformat()
    dxf, meta = lotplan.build_lot(p, facade, CAT["builder"], MATS, out, c, lot, com["blocks"][lot["block"]],
                                  com["setbacks_ft"], model, date)
    plot = out / f"{dxf.stem}_plot-plan.pdf"
    render.sheets(dxf, plot, png_dir=out / "png", dpi=72, only=["A0.1"])
    permit = None
    if lot["status"] in PERMITTED:
        permit = out / f"{dxf.stem}_permit-set.pdf"
        render.sheets(dxf, permit)
    return key, dxf, plot, permit, meta


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("slug", nargs="?", default="grand-magnolia")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--sql-only", action="store_true", help="rewrite the SQL from the committed sidecars, build nothing")
    a = ap.parse_args()
    com = json.load(open(HERE / "communities" / f"{a.slug}.json"))
    com["slug"] = a.slug
    c = com["community"]
    if a.sql_only:
        base = HERE / "communities" / a.slug
        models = {m["plan_code"]: json.load(open(next((base / "models" / m["plan_code"]).glob("*.meta.json"))))
                  for m in com["models"]}
        lots = {lotplan.lot_key(lot): json.load(open(next((base / "lots" / lotplan.lot_key(lot)).glob("*.meta.json"))))
                for lot in com["lots"]}
        write_sql(com, models, lots)
        print(f"communities/{a.slug}.sql rewritten from the sidecars")
        return
    with Pool(a.jobs) as pool:
        models = pool.map(build_model, [(com, m) for m in com["models"]])
        lots = pool.map(build_lot, [(com, lot) for lot in com["lots"]])

    web = ROOT / "web/public/communities" / a.slug
    if web.exists():
        shutil.rmtree(web)
    url = f"/communities/{a.slug}"
    folders, files = [], []

    def publish(src, rel, folder, attributes):
        dst = web / rel / src.name
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
        files.append({"folder": folder, "name": src.name, "href": f"{url}/{rel}/{src.name}",
                      "bytes": dst.stat().st_size, "attributes": attributes})

    model_meta = {}
    for code, dxf, pdf, meta in models:
        p = PLANS[code]
        model_meta[code] = meta
        folder = ["03 - Plan Models", f"{p['code']} {p['name']}"]
        folders.append(folder)
        at = {**attrs_common(p, meta), "Archetype": p["archetype"], "Status": "Released",
              "Min Lot Width": str(meta["min_lot_width_ft"]), "Source Template": f"{p['code']} {p['name']}",
              "Source Version": f"Rev {p.get('revision', 1)}"}
        publish(dxf, f"models/{code}", folder, at)
        publish(pdf, f"models/{code}", folder, at)
        publish(dxf.parent / "PLAT-MONO.ctb", f"models/{code}", folder, {})

    lots_by_key = {lotplan.lot_key(lot): lot for lot in com["lots"]}
    for key, dxf, plot, permit, meta in lots:
        lot = lots_by_key[key]
        p = PLANS[lot["plan_code"]]
        base = ["04 - Lots", f"Phase {lot['phase']}", f"Block {lot['block']}", f"Lot {lot['lot']}"]
        for sub in ("Plot Plan", "Permit Set", "Engineering", "Selections"):
            folders.append(base + [sub])
        beds = p["beds"] + (1 if "OPT-FLEX-BED" in lot["options"] else 0)
        at = {**attrs_common(p, {**meta, "stories": p["stories"]}, beds), "Swing": lot["swing"],
              "Facade": lot["facade"], "Lot": lotplan.lot_label(lot), "Source Version": meta["source_model"]}
        publish(dxf, f"lots/{key}", base, at)
        publish(plot, f"lots/{key}", base + ["Plot Plan"], at)
        if permit:
            publish(permit, f"lots/{key}", base + ["Permit Set"], at)
        shutil.copyfile(plot.parent / "png" / "sheet_0.png", web / "lots" / key / "plot-plan.png")

    manifest = {
        "note": "Generated by customers/<builder>/build_community.py. /admin step 6 creates these folders and uploads "
                "these files into the community's ACC project, then writes the custom attributes. Idempotent: "
                "existing items are skipped.",
        "community": {k: c[k] for k in ("name", "code", "division", "collection", "city", "state", "acc_hub_id",
                                         "acc_project_id")},
        "slug": a.slug, "blocks": com["blocks"], "setbacks_ft": com["setbacks_ft"],
        "folders": folders, "files": files,
        "lots": [{"key": lotplan.lot_key(lot), "label": lotplan.lot_label(lot),
                  "address": f"{lot['number']} {com['blocks'][lot['block']]['street']}", "plan_code": lot["plan_code"],
                  "plan_name": PLANS[lot["plan_code"]]["name"], "facade": lot["facade"], "swing": lot["swing"],
                  "options": lot["options"], "status": lot["status"], "sold": lot["sold"],
                  "plot_plan": f"{url}/lots/{lotplan.lot_key(lot)}/plot-plan.png"} for lot in com["lots"]],
    }
    json.dump(manifest, open(ROOT / "web/src/data/community_sample.json", "w"), indent=2)
    write_sql(com, model_meta, {k: m for k, *_, m in lots})
    total = sum(f["bytes"] for f in files)
    print(f"{len(models)} models, {len(lots)} lots, {len(folders)} folders, {len(files)} files, {total / 1e6:.1f} MB")


def write_sql(com, model_meta, lot_meta):
    c = com["community"]
    cid = f"(select co.id from communities co join divisions d on d.id = co.division_id where d.code = {q(c['division'])} and co.name = {q(c['name'])})"
    out = [f"-- Sample community {c['name']}: community models, sold lots and lot plans.",
           "-- Generated by customers/lennar/build_community.py. Idempotent (upserts, no deletes); run after seed.sql.",
           "begin;",
           f"update communities set acc_hub_id = {q(c['acc_hub_id'])}, acc_project_id = {q(c['acc_project_id'])},"
           f" provisioned_at = coalesce(provisioned_at, '2026-12-05') where id = {cid};",
           "-- directory fields (db/006_app.sql); comment them out on a database without them",
           f"update communities set code = {q(c['code'])}, source = 'plat', status = 'active', metro = {q(c.get('metro', ''))},"
           f" created_at = {q(c.get('created', '2026-10-01'))} where id = {cid};",
           "-- onboarding and snapshot fields (db/009_onboarding.sql); site and open lots need db/013_build.sql",
           f"update communities set address_line = {q(c.get('address_line', ''))}, postal_code = {q(c.get('postal_code', ''))},"
           f" timezone = {q(c.get('timezone', ''))}, lots_planned = {int(c.get('lots_planned') or len(com['lots']))},"
           f" forma_url = 'https://acc.autodesk.com/docs/files/projects/{c['acc_project_id'].removeprefix('b.')}',"
           f" onboarded_at = coalesce(onboarded_at, {q(c.get('created', '2026-10-01'))}) where id = {cid};"]
    # site layout (blocks, lot sizes, house numbering, setbacks): Plat's sell-a-lot form and the lot plan generator use it
    site = {"blocks": com["blocks"], "setbacks_ft": com["setbacks_ft"]}
    out.append(f"update communities set site = {q(json.dumps(site))}::jsonb where id = {cid};")
    sold_keys = {(lot["phase"], lot["block"], lot["lot"]) for lot in com["lots"]}
    for bk, b in com["blocks"].items():
        for n in range(1, b.get("lots", 0) + 1):
            if (b["phase"], bk, f"{n:02d}") in sold_keys:
                continue
            addr = f"{b['first_number'] + b['step'] * (n - 1)} {b['street']}"
            out.append("insert into lots (community_id, phase, block, lot_number, address, status, lot_width_ft, lot_depth_ft)\n"
                       f"values ({cid}, {q(b['phase'])}, {q(bk)}, {q(f'{n:02d}')}, {q(addr)}, 'available', {b['lot_width']},"
                       f" {b['lot_depth']}) on conflict (community_id, phase, block, lot_number) do nothing;")
    for m in com["models"]:
        p = PLANS[m["plan_code"]]
        meta = model_meta[m["plan_code"]]
        rev = p.get("revision", 1)
        out.append(
            "insert into community_models (community_id, template_id, source_version_urn, source_version_number, model_name,"
            " status, heated_sf, customizations, created_at, collection)\n"
            f"select {cid}, t.id, {q(f'plat:library/{p['code']}@rev{rev}')}, {rev}, {q(f'{p['code']} {p['name']}')},"
            f" {q(m['status'])}, {meta['heated_sf']}, {q(json.dumps({'title_block_community': c['name'], **({'featured_facade': m['featured']} if m.get('featured') else {})}))}::jsonb,"
            f" {q(m['adopted'] + 'T14:00:00-05:00')}, {q(p['collection'])}\nfrom templates t join divisions d on d.id = t.division_id"
            f" where d.code = {q(c['division'])} and t.plan_code = {q(p['code'])}\n"
            "on conflict (community_id, model_name) do update set template_id = excluded.template_id,"
            # a model tied to its Forma library file (db/015) keeps that tie
            " source_version_urn = case when community_models.source_version_urn like 'urn:%'"
            " then community_models.source_version_urn else excluded.source_version_urn end,"
            " source_version_number = case when community_models.source_version_urn like 'urn:%'"
            " then community_models.source_version_number else excluded.source_version_number end,"
            " status = excluded.status, heated_sf = excluded.heated_sf, created_at = excluded.created_at,"
            " customizations = community_models.customizations || excluded.customizations,"
            " collection = excluded.collection;")
    for lot in com["lots"]:
        p = PLANS[lot["plan_code"]]
        key = lotplan.lot_key(lot)
        meta = lot_meta[key]
        addr = f"{lot['number']} {com['blocks'][lot['block']]['street']}"
        sold = datetime.fromisoformat(lot["sold"]).replace(hour=15)
        gen = sold + timedelta(days=1, hours=-6)
        out.append(
            "insert into lots (community_id, phase, block, lot_number, address, status, sold_at, lot_width_ft, lot_depth_ft)\n"
            f"values ({cid}, {q(lot['phase'])}, {q(lot['block'])}, {q(lot['lot'])}, {q(addr)}, {q(lot['status'])},"
            f" {q(sold.isoformat() + '-06')}, {com['blocks'][lot['block']]['lot_width']}, {com['blocks'][lot['block']]['lot_depth']})\n"
            "on conflict (community_id, phase, block, lot_number) do update set address = excluded.address,"
            " status = excluded.status, sold_at = excluded.sold_at, lot_width_ft = excluded.lot_width_ft,"
            " lot_depth_ft = excluded.lot_depth_ft;")
        job_in = {"community": c["name"], "lot_key": key, "lot": lotplan.lot_label(lot), "model": f"{p['code']} {p['name']}",
                  "facade": lot["facade"], "swing": lot["swing"], "options": lot["options"]}
        job_out = {"dxf": f"{meta['lot_key']}_{p['code']}_{p['name'].replace(' ', '')}_{lot['facade']}_{lot['swing']}.dxf",
                   "sheets": meta["sheets"], "heated_sf": meta["heated_sf"], "coverage_pct": meta["coverage_pct"]}
        out.append(
            "insert into jobs (kind, status, input, output, created_at, finished_at)\n"
            f"select 'generate_lot_plan', 'succeeded', {q(json.dumps(job_in))}::jsonb, {q(json.dumps(job_out))}::jsonb,"
            f" {q(gen.isoformat() + '-06')}, {q((gen + timedelta(seconds=38)).isoformat() + '-06')}\n"
            f"where not exists (select 1 from jobs where kind = 'generate_lot_plan' and input->>'community' = {q(c['name'])}"
            f" and input->>'lot_key' = {q(key)});")
        lot_id = (f"(select id from lots where community_id = {cid} and phase = {q(lot['phase'])} and block = {q(lot['block'])}"
                  f" and lot_number = {q(lot['lot'])})")
        model_id = f"(select id from community_models where community_id = {cid} and model_name = {q(f'{p['code']} {p['name']}')})"
        job_id = (f"(select id from jobs where kind = 'generate_lot_plan' and input->>'community' = {q(c['name'])}"
                  f" and input->>'lot_key' = {q(key)} order by created_at limit 1)")
        opts = "{" + ",".join(lot["options"]) + "}"
        out.append(
            "insert into lot_plans (lot_id, community_model_id, source_version_urn, source_version_number, facade_label,"
            " swing, options, job_id, created_at)\n"
            f"values ({lot_id}, {model_id}, {q(f'plat:{c['code']}/models/{p['code']}@v1')}, 1, {q(lot['facade'])},"
            f" {q(lot['swing'])}, {q(opts)}::text[], {job_id}, {q(gen.isoformat() + '-06')})\n"
            "on conflict (lot_id) do update set community_model_id = excluded.community_model_id,"
            " facade_label = excluded.facade_label, swing = excluded.swing, options = excluded.options,"
            " job_id = excluded.job_id;")
    out.append("commit;")
    (HERE / "communities" / f"{com['slug']}.sql").write_text("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
