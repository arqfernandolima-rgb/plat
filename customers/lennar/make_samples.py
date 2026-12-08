"""Sample drawings for "Add a plan" (/plans/new): three plans that are not in the library, one per outcome.

  2186 Bayberry  (HOU)  a new single-story plan drawn to the standard      -> goes into the library
  1712 Sandpiper (TPA)  Oxford's floor plan under Tampa facades            -> Needs review, possible duplicate
  2960 Linden    (CLT)  an old drawing: legacy layers, loose material notes, blank title fields -> Needs review

Each is generated like the library (generator/plat_gen) and written to customers/lennar/samples/<code>_<Name>/, with the
DXF and sheets PDF copied to web/public/samples/ so the page can offer them. Only this script is committed.

Usage: python3 make_samples.py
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


def main():
    WEB.mkdir(parents=True, exist_ok=True)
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
        pdf = out / f"{dxf.stem}_sheets.pdf"
        render.sheets(dxf, pdf)
        for f in (dxf, pdf):
            shutil.copyfile(f, WEB / f.name)
        print(f"{p['code']} {p['name']}: {dxf.stat().st_size:,} bytes DXF, {pdf.stat().st_size:,} bytes PDF")


if __name__ == "__main__":
    main()
