"""Lot plan generator on Vercel (Python runtime): a community model applied to one sold lot.

POST /api/lotplan from Plat's server only (header x-plat-key, derived from APS_CLIENT_SECRET) with
  {"community": {"name", "code", "division"}, "block": {"street", "lot_width", "lot_depth"}, "setbacks_ft": {...},
   "lot": {"phase", "block", "lot", "number", "plan_code", "facade", "swing", "options"}, "date": "YYYY-MM-DD",
   "permit": false}
Returns the lot plan DXF, the plot plan PDF and PNG (and the permit set PDF when asked) as base64, plus the metadata
sidecar. The generator (_gen/plat_gen) and the customer catalog (_data) are copies made by generator/sync_web.py.
"""
import base64
import hashlib
import hmac
import json
import os
import pathlib
import sys
import tempfile
import time
from http.server import BaseHTTPRequestHandler

os.environ.setdefault("MPLCONFIGDIR", "/tmp/matplotlib")
os.environ.setdefault("XDG_CACHE_HOME", "/tmp")
HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE / "_gen"))

from plat_gen import lotplan, render  # noqa: E402

# A serverless box has no system fonts, and ezdxf finds none of its own: give it the fonts matplotlib ships
# (DejaVu, its fallback), so text in the plot plan renders.
import matplotlib  # noqa: E402
from ezdxf.fonts import fonts as _fonts  # noqa: E402

_mpl_fonts = pathlib.Path(matplotlib.get_data_path()) / "fonts" / "ttf"
try:
    _fonts.font_manager.clear()
    _fonts.font_manager.build([str(_mpl_fonts)], support_dirs=False)
except Exception:  # noqa: BLE001 - rendering then fails with ezdxf's own message
    pass

CAT = json.load(open(HERE / "_data" / "catalog.json"))
MATS = json.load(open(HERE / "_data" / "materials.json"))
PLANS = {p["code"]: p for p in CAT["plans"]}


def secret():
    s = os.environ.get("APS_CLIENT_SECRET", "")
    return hashlib.sha256(f"plat-lotplan:{s}".encode()).hexdigest() if s else None


def facade_for(p, label):
    """The division's facade package with the plan's own overrides (a facade redrawn to match its rendering)."""
    base = next((f for f in CAT["facades"][p["division"]] if f["label"] == label), None)
    if base is None:
        raise ValueError(f"Plan {p['code']} has no facade {label}")
    return {**base, **p.get("facade_overrides", {}).get(label, {})}


def b64(path):
    return base64.b64encode(path.read_bytes()).decode()


def build(req):
    c, lot, block = req["community"], req["lot"], req["block"]
    code = lot["plan_code"]
    if code not in PLANS:
        raise ValueError(f"Plan {code} is not in the catalog")
    p = {**PLANS[code], "division_name": CAT["divisions"][PLANS[code]["division"]]["name"]}
    facade = facade_for(p, lot["facade"])
    if lot["swing"] not in ("L", "R"):
        raise ValueError("Swing is L or R")
    model = f"{c['code']}_{p['code']}_{p['name'].replace(' ', '')}.dxf v1"
    out = pathlib.Path(tempfile.mkdtemp(prefix="lot-"))
    t0 = time.time()
    dxf, meta = lotplan.build_lot(p, facade, CAT["builder"], MATS, out, c, lot, block, req["setbacks_ft"], model, req["date"])
    plot = out / f"{dxf.stem}_plot-plan.pdf"
    render.sheets(dxf, plot, png_dir=out / "png", dpi=72, only=["A0.1"])
    files = [
        {"name": dxf.name, "kind": "dxf", "b64": b64(dxf)},
        {"name": plot.name, "kind": "plot_plan", "b64": b64(plot)},
        {"name": "plot-plan.png", "kind": "plot_png", "b64": b64(out / "png" / "sheet_0.png")},
    ]
    if req.get("permit"):
        permit = out / f"{dxf.stem}_permit-set.pdf"
        render.sheets(dxf, permit)
        files.append({"name": permit.name, "kind": "permit_set", "b64": b64(permit)})
    return {"meta": meta, "files": files, "seconds": round(time.time() - t0, 1)}


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        key = secret()
        if not key or not hmac.compare_digest(self.headers.get("x-plat-key", ""), key):
            return self.reply(403, {"error": "Not allowed."})
        try:
            req = json.loads(self.rfile.read(int(self.headers.get("content-length") or 0)) or b"{}")
            self.reply(200, build(req))
        except (KeyError, ValueError, StopIteration) as e:
            self.reply(400, {"error": f"{type(e).__name__}: {e}"})
        except Exception as e:  # noqa: BLE001 - report generator failures to the caller
            self.reply(500, {"error": f"{type(e).__name__}: {e}"})

    def do_GET(self):
        self.reply(405, {"error": "POST a lot."})

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
