"""Builds the Lennar demo dataset (customers/lennar/seed.sql: Beckman fixture + every generated plan in library/) plus the builder-neutral attribute map
(db/003_attribute_map.sql) and ACC definition payloads (acc/attribute_definitions.json)."""
import json, os
import pathlib

HERE = pathlib.Path(__file__).resolve().parent          # customers/lennar
ROOT = HERE.parent.parent                               # repo root
meta = json.load(open(HERE / "fixtures/beckman/1318_Beckman_L.meta.json"))
spec = json.load(open(ROOT / "generator/archetypes/A1.json"))
mats = json.load(open(HERE / "materials.json"))


def q(v):
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, (list, dict)):
        return "'" + json.dumps(v).replace("'", "''") + "'::jsonb"
    return "'" + str(v).replace("'", "''") + "'"


def arr(vals):
    return "array[" + ", ".join(q(v) for v in vals) + "]::text[]" if vals else "null"


DIVISIONS = [("HOU", "Houston", "TX", True), ("TPA", "Tampa", "FL", False), ("CLT", "Charlotte", "NC", False)]
COLLECTIONS = {"HOU": ["Watermill", "Wildflower", "Icon"], "TPA": ["The Manors", "The Estates", "The Executives", "Next Gen"],
               "CLT": ["The Vines - Chase", "Legends"]}
COMMUNITIES = [("HOU", "Grand Magnolia", "Magnolia", "TX"), ("TPA", "Connerton", "Land O' Lakes", "FL"),
               ("CLT", "The Vines", "Charlotte", "NC")]
ARCHETYPES = [  # id, name, stories, lot min, lot max, sf min, sf max, rules
    ("A1", "Single-story starter", 1, 40, 45, 1300, 1750, spec["rules"]),
    ("A2", "Two-story, owner's suite down", 2, 40, 45, 1950, 2500, {"zoning": "owner's suite in a private first-floor corner; game room or loft and secondary bedrooms up"}),
    ("A3", "Two-story, bedrooms up", 2, 45, 45, 1850, 2600, {"zoning": "open living down, optional guest bedroom down; owner's suite, bedrooms, loft up"}),
    ("A4", "Single-story split bedroom", 1, 50, 50, 1800, 1950, {"zoning": "secondary wing on one side, living center, owner's suite rear corner, optional flex"}),
    ("A5", "Single-story move-up", 1, 60, 60, 2300, 2700, {"zoning": "secondary bedrooms off entry, den at front, living onto covered patio, owner's suite rear"}),
    ("A6", "Next Gen single-story", 1, 60, 60, 2500, 3050, {"zoning": "main home plus attached suite with own entry, kitchenette, bedroom, bath"}),
    ("A7", "Next Gen two-story", 2, 60, 70, 3400, 3900, {"zoning": "suite with own garage down; owner's suite, bedrooms, loft up"}),
    ("A8", "Townhome, owner's suite down", 2, 20, 24, 1800, 2000, {"zoning": "open living and owner's suite down; loft and two bedrooms up; interior and end units"}),
]
MAT_CAT = {"ROF": "roof", "STC": "wall", "BRK": "wall", "STN": "wall", "SID": "wall", "TRM": "trim", "SHT": "trim",
           "WIN": "opening", "DOR": "opening", "GAR": "opening", "POR": "porch", "DRV": "site", "ELV": "note"}
MAT_SRC = {
    "ROF-01": "https://www.lennar.com/new-homes/florida/treasure-coast/stuart/pepperwood/beachstone",
    "ROF-02": "https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx",
    "STC-01": "https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx",
    "TRM-01": "https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx",
    "ELV-01": "https://archives.ci.zephyrhills.fl.us/WebLink/0/doc/269400/Page4.aspx",
    "BRK-01": "https://www.lennar.com/new-homes/texas/houston/hockley/the-grand-prairie/watermill-collection/littleton/22620895219",
    "SID-02": "https://www.lennar.com/new-homes/texas/houston/hockley/the-grand-prairie/watermill-collection/littleton/22620895219",
    "SID-01": "https://jome.com/new-home/nc/2420759-13017-cinnamon-fern-ln-mint-hill-nc-28227",
    "STN-01": "https://jome.com/new-home/nc/2420759-13017-cinnamon-fern-ln-mint-hill-nc-28227",
    "WIN-01": "https://www.lennar.com/new-homes/texas/houston/conroe/spring-branch-crossing/idlewood/included",
    "DOR-01": "https://www.lennar.com/new-homes/texas/houston/conroe/spring-branch-crossing/idlewood/included",
}
ALL = ["template", "community_model", "lot_plan"]
ATTRS = [  # field, ACC name, type, applies_to, dropdown values, stable vocab
    ("plan_code", "Plan Code", "string", ALL + ["rendering"], None, True),
    ("plan_name", "Plan Name", "string", ALL + ["rendering"], None, True),
    ("division", "Division", "string", ALL + ["rendering"], None, False),
    ("collection", "Collection", "string", ALL, None, False),
    ("archetype", "Archetype", "array", ["template", "community_model"], [f"A{i}" for i in range(1, 9)], True),
    ("status", "Status", "array", ["template", "community_model"], ["Draft", "In Review", "Released", "Retired"], True),
    ("product_type", "Product Type", "array", ALL, ["Single-family", "Townhome", "Paired villa", "Condo"], True),
    ("stories", "Stories", "array", ALL, ["1", "1.5", "2", "3"], True),
    ("beds", "Beds", "array", ALL, ["2", "3", "4", "5", "6"], True),
    ("baths", "Baths", "array", ALL, ["2", "2.5", "3", "3.5", "4", "4.5"], True),
    ("garage", "Garage", "array", ALL, ["1-car", "2-car", "3-car", "2+1 suite"], True),
    ("heated_sf", "Heated SF", "string", ALL, None, True),
    ("min_lot_width", "Min Lot Width", "array", ["template", "community_model"], ["20", "24", "30", "35", "40", "45", "50", "55", "60", "65", "70"], True),
    ("swing", "Swing", "array", ["lot_plan"], ["L", "R"], True),
    ("facade", "Facade", "string", ["lot_plan", "rendering"], None, False),
    ("source_template", "Source Template", "string", ["community_model"], None, True),
    ("source_version", "Source Version", "string", ["community_model", "lot_plan"], None, True),
    ("lot", "Lot", "string", ["lot_plan"], None, True),
    # plan library project (template drawings and their approved renderings)
    ("facades", "Facades", "string", ["template"], None, False),
    ("revision", "Revision", "string", ["template"], None, True),
    ("style", "Style", "string", ["rendering"], None, False),
    ("plat_link", "Plat Link", "string", ["template", "rendering"], None, True),
]

L = ["-- Lennar demo dataset for Plat (run after db/001-003). Public Lennar names; generated geometry.", "begin;", ""]
for code, name, state, conf in DIVISIONS:
    L.append(f"insert into divisions (code, name, state, code_confirmed) values ({q(code)}, {q(name)}, {q(state)}, {q(conf)});")
L.append("")
for div, cols in COLLECTIONS.items():
    for c in cols:
        L.append(f"insert into collections (division_id, name) select id, {q(c)} from divisions where code = {q(div)};")
L.append("")
for a in ARCHETYPES:
    L.append("insert into archetypes (id, name, stories, lot_width_min_ft, lot_width_max_ft, sf_min, sf_max, rules) values "
             f"({q(a[0])}, {q(a[1])}, {a[2]}, {a[3]}, {a[4]}, {a[5]}, {a[6]}, {q(a[7])});")
L.append("")
for code, desc in mats.items():
    L.append(f"insert into materials (code, description, category, source_url) values "
             f"({q(code)}, {q(desc)}, {q(MAT_CAT[code[:3]])}, {q(MAT_SRC.get(code))});")
L.append("")
for div, name, city, state in COMMUNITIES:
    L.append(f"insert into communities (division_id, name, city, state) select id, {q(name)}, {q(city)}, {q(state)} "
             f"from divisions where code = {q(div)};")
L.append("")
AM = ["-- Plat - ACC custom attribute write-through map (builder-neutral). Run after 001_schema.sql.", "begin;"]
for f, n, t, ap, vals, stable in ATTRS:
    AM.append(f"insert into attribute_map (field, acc_name, acc_type, applies_to, allowed_values, stable_vocab) values "
             f"({q(f)}, {q(n)}, {q(t)}, {arr(ap)}, {arr(vals)}, {q(stable)});")
L.append("")

DIV_NAMES = {d[0]: d[1] for d in DIVISIONS}
ARCH_NAMES = {a[0]: a[1] for a in ARCHETYPES}
GARAGE_WORDS = {1: "1-car", 2: "2-car", 3: "3-car"}


def search_text(m):
    styles = " ".join(f["style"] for f in m["facades"])
    mat_words = " ".join(mats[c] for c in sorted({c for f in m["facades"] for c in f["materials"]}))
    story = "single-story one story ranch" if m["stories"] == 1 else "two-story 2 story"
    extra = []
    if m.get("next_gen"):
        extra.append("next gen multigenerational suite in-law suite separate entry kitchenette")
    if m.get("flex_room"):
        extra.append("flex room study home office")
    if m["product_type"] == "Townhome":
        extra.append("townhome attached")
    if any(r["id"] == "loft" for r in m["rooms"]):
        extra.append("loft")
    if any(r["id"] == "game" for r in m["rooms"]):
        extra.append("game room")
    baths = m["baths_full"] + 0.5 * m["baths_half"]
    return (f"{m['plan_name']} {m['plan_code']} {m['collection'] or ''} {DIV_NAMES[m['division']]} {story} "
            f"{m['beds']} bedroom {baths:g} bath {GARAGE_WORDS.get(m['garage']['bays'], '')} front-load garage "
            f"owner's suite {m['owner_suite']} {ARCH_NAMES[m['archetype']]} {' '.join(extra)} {styles} {mat_words}")


def tsel(m):
    return (f"(select t.id from templates t join divisions d on d.id = t.division_id where d.code = {q(m['division'])} "
            f"and t.plan_code = {q(m['plan_code'])} and t.revision = {m['revision']})")


def template_sql(m, guard=False):
    """Insert statements for one plan. guard=True makes them skip what is already there (incremental loads)."""
    L = []
    status = m.get("status", "released")
    product = "townhome" if m["product_type"] == "Townhome" else "single_family"
    extra = {"wet_rooms_sf": m["wet_rooms_sf"], "variant": m["variant"], "generated": True,
             "generated_fields": m.get("generated_fields", []), "heated_sf_by_level": m.get("heated_sf_by_level"),
             "garage_suite_bays": m["garage"].get("suite_bays", 0)}
    for k in ("legacy", "copy_of", "legacy_note", "defects", "heated_sf_drawn"):
        if m.get(k) is not None:
            extra[k] = m[k]
    t = tsel(m)
    exists = lambda table, col="template_id": f" and not exists (select 1 from {table} x where x.{col} = {t})" if guard else ""
    rev_of = "null"
    if m.get("revision_of_code"):
        rev_of = (f"(select t.id from templates t join divisions d on d.id = t.division_id where d.code = {q(m['division'])} "
                  f"and t.plan_code = {q(m['revision_of_code'])} order by t.revision desc limit 1)")
    L.append(f"-- {m['plan_name']} ({m['archetype']}), package {m['plan_code']}_{m['plan_name'].replace(' ', '')}_L")
    L.append(
        "insert into templates (division_id, collection_id, archetype_id, plan_code, plan_name, revision, status, product_type,"
        " stories, beds, beds_max, baths_full, baths_half, garage_bays, garage_load, heated_sf, footprint_w_ft, footprint_d_ft,"
        " min_lot_width_ft, foundation, owner_suite, next_gen, flex_room, plate_height_ft, roof_pitch, swings_available,"
        " revision_of, public_reference, extra, search_text)\n"
        f"select d.id, c.id, {q(m['archetype'])}, {q(m['plan_code'])}, {q(m['plan_name'])}, {m['revision']}, {q(status)}, {q(product)},"
        f" {m['stories']}, {m['beds']}, {q(m.get('beds_max'))}, {m['baths_full']}, {m['baths_half']}, {m['garage']['bays']}, 'front',"
        f" {m['heated_sf']}, {m['footprint_ft']['width']}, {m['footprint_ft']['depth']}, {m['min_lot_width_ft']}, {q(m['foundation'])},"
        f" {q(m['owner_suite'])}, {q(bool(m.get('next_gen')))}, {q(bool(m.get('flex_room')))}, {m['plate_height_ft']}, {q(m['roof_pitch'])},"
        f" {q('{' + ','.join(m['swings_available']) + '}')}::swing[], {rev_of}, {q(m['public_reference'])}, {q(extra)}, {q(search_text(m))}\n"
        f"from divisions d left join collections c on c.division_id = d.id and c.name = {q(m['collection'])} where d.code = {q(m['division'])}"
        + (f" and not exists (select 1 from templates x where x.division_id = d.id and x.plan_code = {q(m['plan_code'])}"
           f" and x.revision = {m['revision']})" if guard else "") + ";")
    L.append("insert into template_rooms (template_id, room_id, name, room_type, level, w_ft, d_ft, area_sf)\n"
             f"select {t}, v.* from (values " + ", ".join(
                 f"({q(r['id'])}, {q(r['name'])}, {q(r['type'])}, {r.get('level', 1)}, {r['w_ft']}, {r['d_ft']}, {r['area_sf']})"
                 for r in m["rooms"]) + ") v where true" + exists("template_rooms") + ";")
    layouts = {s.split(" Elevation - Facade ")[-1]: s for s in m["sheets"] if " Elevation - Facade " in s}
    L.append("insert into facades (template_id, label, style, description, layout_name)\n"
             f"select {t}, v.* from (values " + ", ".join(
                 f"({q(f['label'])}, {q(f['style'])}, {q(f['description'])}, {q(layouts.get(f['label']))})"
                 for f in m["facades"]) + ") v where true" + exists("facades") + ";")
    L.append("insert into facade_materials (facade_id, material_code)\n"
             f"select f.id, v.code from facades f join (values " + ", ".join(
                 f"({q(f['label'])}, {q(c)})" for f in m["facades"] for c in f["materials"]) +
             f") v(label, code) on v.label = f.label where f.template_id = {t}"
             + (" and not exists (select 1 from facade_materials x where x.facade_id = f.id)" if guard else "") + ";")
    if m["options"]:
        L.append("insert into template_options (template_id, code, label, layer_name, sf_delta)\n"
                 f"select {t}, v.* from (values " + ", ".join(
                     f"({q(o['code'])}, {q(o['label'])}, {q(o['layer'])}, {o.get('sf_delta', 0)})" for o in m["options"]) + ") v where true" + exists("template_options") + ";")
    L.append("")
    return L


metas = [meta] + [json.load(open(p)) for p in sorted((HERE / "library").glob("*/*.meta.json"))]
metas.sort(key=lambda m: (m.get("revision_of_code") is not None, m["division"], m["plan_name"]))
for m in metas:
    L += template_sql(m)
# Incremental load for a database seeded before the legacy imports existed (idempotent, no deletes).
LG = ["-- Legacy plan imports (generated by make_seed.py). Idempotent; run after seed.sql on an older database.", "begin;"]
for m in metas:
    if m.get("legacy"):
        LG += template_sql(m, guard=True)
for m in metas:  # facades whose drawing is missing have no layout
    for d in m.get("defects", []):
        if d.startswith("drop_facade:"):
            LG.append(f"update facades set layout_name = null where template_id = {tsel(m)} and label = {q(d.split(':')[1])};")
LG += ["commit;", ""]
(HERE / "legacy.sql").write_text("\n".join(LG))
L += ["", "commit;", ""]
AM += ["commit;", ""]
(ROOT / "db/003_attribute_map.sql").write_text("\n".join(AM))
(HERE / "seed.sql").write_text("\n".join(L))

# ACC POST custom-attribute-definitions payloads (one call each), generated from the same map
defs = []
for f, n, t, ap, vals, stable in ATTRS:
    d = {"name": n, "type": t}
    if vals:
        d["arrayValues"] = vals
    defs.append(d)
os.makedirs(ROOT / "acc", exist_ok=True)
payload = {"note": "One POST per definition to /bim360/docs/v1/projects/{projectId}/folders/{folderId}/custom-attribute-definitions. "
                   "Definitions can't be edited via API, so dropdowns only carry stable vocabularies. appliesTo (not sent to ACC) "
                   "says which kinds of files carry each attribute; folders in acc/folder_structure.json pick by kind.",
           "definitions": defs, "appliesTo": {n: ap for _, n, _, ap, _, _ in ATTRS}}
for target in ("acc/attribute_definitions.json", "web/src/data/acc_attribute_definitions.json"):  # web copy: the app's ACC checks
    json.dump(payload, open(ROOT / target, "w"), indent=2)
# the web app can't import from outside web/ on Vercel, so it gets a copy of the (builder-neutral) folder structure too
(ROOT / "web/src/data/acc_folder_structure.json").write_text((ROOT / "acc/folder_structure.json").read_text())
(ROOT / "web/src/data/acc_library_structure.json").write_text((ROOT / "acc/library_structure.json").read_text())
print(len(L), "seed lines;", len(AM), "attribute map lines;", len(defs), "attribute definitions")
