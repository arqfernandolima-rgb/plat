"""Render a model-space window of the Beckman fixture to PNG (used for AI render inputs).

Usage: python3 crop.py "x0,y0,x1,y1" out.png [comma-separated layers to hide]   (window in feet)
Uses PLAT-MONO.ctb when it sits next to the DXF, so grays plot as on paper.
"""
import pathlib
import sys

import ezdxf
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from ezdxf.addons import acadctb
from ezdxf.addons.drawing import Frontend, RenderContext
from ezdxf.addons.drawing.config import BackgroundPolicy, ColorPolicy, Configuration
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend

src = pathlib.Path(__file__).resolve().parent.parent / "fixtures/beckman/1318_Beckman_L.dxf"
doc = ezdxf.readfile(src)
doc.layers.get("A-AREA").off()
doc.header["$LTSCALE"] = 48  # model-space preview at 1/4" = 1'-0" (dashes are sized for paper)
hide = set(sys.argv[3].split(",")) if len(sys.argv) > 3 and sys.argv[3] else set()
for n in hide:
    doc.layers.get(n).off()
ctb_file = src.parent / "PLAT-MONO.ctb"
ctb = acadctb.load(str(ctb_file)) if ctb_file.is_file() else None
cfg = Configuration(background_policy=BackgroundPolicy.WHITE,
                    color_policy=ColorPolicy.COLOR if ctb else ColorPolicy.BLACK)
x0, y0, x1, y1 = map(float, sys.argv[1].split(","))
w = 14
fig = plt.figure(figsize=(w, w * (y1 - y0) / (x1 - x0)))
ax = fig.add_axes([0, 0, 1, 1])
Frontend(RenderContext(doc, ctb=ctb or ""), MatplotlibBackend(ax, adjust_figure=False), config=cfg).draw_layout(
    doc.modelspace(), finalize=False)
ax.set_aspect("auto")
ax.set_xlim(x0 * 12, x1 * 12)
ax.set_ylim(y0 * 12, y1 * 12)
ax.axis("off")
fig.savefig(sys.argv[2], dpi=90)
