"""Copy the generator and a customer's catalog into the web app's Python function (web/api/), which Vercel bundles on
its own: web/api/_gen/plat_gen/*.py and web/api/_data/{catalog,materials}.json. Run after changing the generator or
the catalog, and commit the copies (Vercel builds only what is under web/).

Usage: python3 generator/sync_web.py [builder]   (default: lennar)
"""
import pathlib
import shutil
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
builder = sys.argv[1] if len(sys.argv) > 1 else "lennar"
gen = ROOT / "web" / "api" / "_gen" / "plat_gen"
data = ROOT / "web" / "api" / "_data"
if gen.exists():
    shutil.rmtree(gen)
gen.mkdir(parents=True)
data.mkdir(parents=True, exist_ok=True)
for f in sorted((ROOT / "generator" / "plat_gen").glob("*.py")):
    shutil.copyfile(f, gen / f.name)
for name in ("catalog.json", "materials.json"):
    shutil.copyfile(ROOT / "customers" / builder / name, data / name)
print(f"{len(list(gen.glob('*.py')))} generator modules and the {builder} catalog copied to web/api/")
