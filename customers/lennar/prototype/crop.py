import sys, ezdxf, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from ezdxf.addons.drawing import RenderContext, Frontend
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.addons.drawing.config import Configuration, BackgroundPolicy, ColorPolicy
doc = ezdxf.readfile(str(__import__("pathlib").Path(__file__).resolve().parent.parent / "fixtures/beckman/1318_Beckman_L.dxf"))
doc.layers.get("A-AREA").off()
hide = set(sys.argv[3].split(",")) if len(sys.argv) > 3 and sys.argv[3] else set()
for n in hide:
    doc.layers.get(n).off()
cfg = Configuration(background_policy=BackgroundPolicy.WHITE, color_policy=ColorPolicy.BLACK)
x0, y0, x1, y1 = map(float, sys.argv[1].split(","))
w = 14
fig = plt.figure(figsize=(w, w * (y1 - y0) / (x1 - x0)))
ax = fig.add_axes([0, 0, 1, 1])
Frontend(RenderContext(doc), MatplotlibBackend(ax), config=cfg).draw_layout(doc.modelspace(), finalize=False)
ax.set_aspect("auto"); ax.set_xlim(x0 * 12, x1 * 12); ax.set_ylim(y0 * 12, y1 * 12); ax.axis("off")
fig.savefig(sys.argv[2], dpi=90)
