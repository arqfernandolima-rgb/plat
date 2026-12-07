"""Publish the Beckman fixture to the web app as static files, plus a manifest the app imports.

Writes web/public/library/<plan_code>/ (facade elevations, floor plan image, sheets PDF, DXF, CTB) and
web/src/data/assets.json. In the real app these files come from ACC through signed URLs; this is the
no-ACC stand-in for the demo.
Usage: python3 web_assets.py
"""
import json
import pathlib
import shutil
import subprocess
import sys

from PIL import Image

HERE = pathlib.Path(__file__).resolve().parent
FIX = HERE.parent / "fixtures/beckman"
ROOT = HERE.parent.parent.parent
meta = json.load(open(FIX / "1318_Beckman_L.meta.json"))
code = meta["plan_code"]
out = ROOT / "web/public/library" / code
out.mkdir(parents=True, exist_ok=True)
url = f"/library/{code}"


def size(p):
    with Image.open(p) as im:
        return {"w": im.width, "h": im.height}


entry = {"elevations": {}, "files": []}
for f in meta["facades"]:
    src = FIX / f"{code}_{meta['plan_name']}_{f['label']}_render-input.png"
    dst = out / f"elev-{f['label']}.png"
    shutil.copyfile(src, dst)
    entry["elevations"][f["label"]] = {"src": f"{url}/{dst.name}", **size(dst)}

plan = out / "plan.png"
subprocess.run([sys.executable, str(HERE / "crop.py"), "-3,-2,38,62", str(plan),
                "A-ANNO-DIMS,A-ANNO-TEXT,OPT-PATIO-EXT"], check=True, capture_output=True)
entry["plan"] = {"src": f"{url}/plan.png", **size(plan)}

for name, label, kind in ((f"{code}_{meta['plan_name']}_L_sheets.pdf", "Sheets (PDF)", "pdf"),
                          (f"{code}_{meta['plan_name']}_L.dxf", "Drawing (DXF)", "dxf"),
                          ("PLAT-MONO.ctb", "Plot style (CTB)", "ctb")):
    shutil.copyfile(FIX / name, out / name)
    entry["files"].append({"label": label, "kind": kind, "href": f"{url}/{name}",
                           "bytes": (out / name).stat().st_size})

manifest_path = ROOT / "web/src/data/assets.json"
manifest = json.load(open(manifest_path)) if manifest_path.exists() else {}
manifest[code] = entry
json.dump(manifest, open(manifest_path, "w"), indent=2)
print(json.dumps(entry, indent=2))
