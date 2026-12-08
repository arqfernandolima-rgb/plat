"""Generate the Lennar demo library from catalog.json with the builder-neutral generator (generator/plat_gen).

For each plan: DXF package + PLAT-MONO.ctb + metadata sidecar in customers/lennar/library/<code>_<Name>/
(only *.meta.json is committed; the rest regenerates), sheets PDF, and the web assets in web/public/library/<code>/
(elevation images, one image per floor plan level, sheets PDF, DXF, CTB) plus entries in web/src/data/assets.json.

Usage: python3 build_catalog.py [plan name ...] [--no-render] [--jobs N]
       python3 build_catalog.py --front-only   (refresh only the ground-floor front order in assets.json)
"""
import argparse
import json
import pathlib
import shutil
import sys
from multiprocessing import Pool

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "generator"))

from PIL import Image  # noqa: E402

from plat_gen import cad, elevation, entropy, layout, package, plan, render  # noqa: E402

CAT = json.load(open(HERE / "catalog.json"))
MATS = json.load(open(HERE / "materials.json"))
LIB = HERE / "library"
WEB = ROOT / "web/public/library"


def size(p):
    with Image.open(p) as im:
        return {"w": im.width, "h": im.height}


def facades_for(p):
    """The division's facade packages with this plan's own overrides, e.g. a facade redrawn to match its approved
    rendering (catalog plan entry: "facade_overrides": {"E": {"gable_fill": "SID-01"}})."""
    over = p.get("facade_overrides", {})
    return [{**f, **over.get(f["label"], {})} for f in CAT["facades"][p["division"]]]


def front_of(p):
    """Ground-floor front openings from left to right in the swing-L template drawing (the rendering prompt and its
    check use the order, so a split garage is not redrawn as one block)."""
    lay, _ = layout.solve({**p, "division_name": CAT["divisions"][p["division"]]["name"]})
    doc = cad.setup_doc(CAT["builder"], ["X"], [])
    plans = {n: plan.draw_level(doc.modelspace(), lay, n, 0 if n == 1 else 2000, 0, "") for n in sorted(lay.levels)}
    items, _ = elevation.front_items(lay, plans)
    kinds = {"ohd": "garage door", "door": "entry door", "ext": "entry door"}
    return [{"kind": kinds.get(o["kind"], "window"), "ft": round(o["b"] - o["a"], 1)}
            for o in sorted((o for o in items if o["level"] == 1), key=lambda o: o["a"])]


def build_one(args):
    p, do_render = args
    div = CAT["divisions"][p["division"]]
    prog = {**p, "division_name": div["name"]}
    out = LIB / f"{p['code']}_{p['name'].replace(' ', '')}"
    for old in out.glob("*"):  # a rebuild starts clean, so a dropped file (no sheets, no CTB) stays dropped
        old.unlink()
    dxf, meta = package.build(prog, facades_for(p), CAT["builder"], MATS, out, div["community"],
                              revision=p.get("revision", 1))
    defects = p.get("defects", [])
    if p.get("legacy"):
        meta.update({"legacy": True, "copy_of": p["copy_of"], "legacy_note": p["legacy_note"]})
        json.dump(meta, open(dxf.with_suffix(".meta.json"), "w"), indent=2)
    if defects:  # make the package look like the legacy or unfinished drawing it stands for
        meta = entropy.apply(dxf, dxf.with_suffix(".meta.json"), defects)
    if "no_ctb" in defects:
        (out / "PLAT-MONO.ctb").unlink(missing_ok=True)
    drawn = {s.split("Facade ")[-1] for s in meta["sheets"] if " Elevation - Facade " in s}
    entry = None
    if do_render:
        code = p["code"]
        web = WEB / code
        web.mkdir(parents=True, exist_ok=True)
        url = f"/library/{code}"
        base = dxf.stem
        pdf = out / f"{base}_sheets.pdf"
        if "no_sheets" not in defects:
            render.sheets(dxf, pdf)
        entry = {"elevations": {}, "plans": [], "files": [], "front": front_of(p)}
        for stale in web.glob("*"):
            stale.unlink()
        W = meta["footprint_ft"]["width"]
        hide_anno = [f"FAC-{f['label']}-ANNO" for f in meta["facades"]]
        doc = None
        for i, f in enumerate(meta["facades"]):
            if f["label"] not in drawn:
                continue
            ox = f["model_space_origin_ft"][0]
            apex = meta["model_space"]["elevation_tops_ft"][i] - 2.4
            png = out / f"{base[:-2]}_{f['label']}_render-input.png"
            doc = render.crop(dxf, (ox - 2, -1, ox + W + 2, apex + 1.5), png, hide=hide_anno, doc=doc)
            dst = web / f"elev-{f['label']}.png"
            shutil.copyfile(png, dst)
            entry["elevations"][f["label"]] = {"src": f"{url}/{dst.name}", **size(dst)}
        levels = sorted(meta["model_space"]["plans"])
        for lv in levels:
            x0, _ = meta["model_space"]["plans"][lv]
            w, d = meta["model_space"]["plan_extents_ft"][lv]
            top = d + (12 if lv == "1" and any(r["id"] == "patio" for r in meta["rooms"]) else 2)
            dst = web / f"plan-{lv}.png"
            doc = render.crop(dxf, (x0 - 3, -2, x0 + w + 3, top), dst, hide=["A-ANNO-DIMS", "A-ANNO-TEXT", *hide_anno],
                              doc=doc)
            label = "Floor plan" if len(levels) == 1 else ("First floor" if lv == "1" else "Second floor")
            entry["plans"].append({"level": int(lv), "label": label, "src": f"{url}/{dst.name}", **size(dst)})
        for src, label, kind in ((pdf, "Sheets (PDF)", "pdf"), (dxf, "Drawing (DXF)", "dxf"),
                                 (out / "PLAT-MONO.ctb", "Plot style (CTB)", "ctb")):
            if not src.exists():
                continue
            shutil.copyfile(src, web / src.name)
            entry["files"].append({"label": label, "kind": kind, "href": f"{url}/{src.name}",
                                   "bytes": (web / src.name).stat().st_size})
    return p["code"], meta["heated_sf"], p["sf"], entry


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("names", nargs="*")
    ap.add_argument("--no-render", action="store_true")
    ap.add_argument("--jobs", type=int, default=4)
    ap.add_argument("--front-only", action="store_true")
    a = ap.parse_args()
    manifest_path = ROOT / "web/src/data/assets.json"
    if a.front_only:
        manifest = json.load(open(manifest_path))
        for p in CAT["plans"]:
            if p["code"] in manifest and (not a.names or p["name"] in a.names):
                manifest[p["code"]]["front"] = front_of(p)
        json.dump(dict(sorted(manifest.items())), open(manifest_path, "w"), indent=2)
        return
    plans = [p for p in CAT["plans"] if not a.names or p["name"] in a.names]
    with Pool(a.jobs) as pool:
        results = pool.map(build_one, [(p, not a.no_render) for p in plans])
    manifest = json.load(open(manifest_path)) if manifest_path.exists() else {}
    for code, got, want, entry in results:
        print(f"{code:6s} heated {got:5d} (catalog {want})")
        if entry:
            manifest[code] = entry
    if not a.no_render:
        json.dump(dict(sorted(manifest.items())), open(manifest_path, "w"), indent=2)


if __name__ == "__main__":
    main()
