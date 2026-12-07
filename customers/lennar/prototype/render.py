import sys, ezdxf, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages
from ezdxf.addons.drawing import RenderContext, Frontend
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.addons.drawing.config import Configuration, BackgroundPolicy, ColorPolicy

path = sys.argv[1]
doc = ezdxf.readfile(path)
aud = doc.audit()
doc.layers.get("A-AREA").off()
print("audit errors:", len(aud.errors), "fixes:", len(aud.fixes))
cfg = Configuration(background_policy=BackgroundPolicy.WHITE, color_policy=ColorPolicy.BLACK)
names = [l.name for l in doc.layouts if l.name != "Model"]
pdf = PdfPages(sys.argv[2])
for i, name in enumerate(names):
    lay = doc.layouts.get(name)
    fig = plt.figure(figsize=(18, 12))
    ax = fig.add_axes([0, 0, 1, 1])
    ctx = RenderContext(doc)
    ctx.set_current_layout(lay)
    Frontend(ctx, MatplotlibBackend(ax), config=cfg).draw_layout(lay, finalize=True)
    ax.set_xlim(0, 36); ax.set_ylim(0, 24); ax.set_aspect("equal"); ax.axis("off"); fig.set_size_inches(36, 24)
    pdf.savefig(fig)
    fig.savefig(f"sheet_{i}.png", dpi=60)
    plt.close(fig)
pdf.close()
print(names)
