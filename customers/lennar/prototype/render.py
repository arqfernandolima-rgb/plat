"""Render every paper-space layout of a DXF to a vector PDF, plus one PNG per sheet.

Usage: python3 render.py <dxf> <pdf> [--png-dir DIR] [--dpi N]
Each layout's plot style table (.ctb) is used when that file sits next to the DXF; otherwise everything plots black.
"""
import argparse
import pathlib

import ezdxf
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.backends.backend_pdf import PdfPages
from ezdxf.addons import acadctb
from ezdxf.addons.drawing import Frontend, RenderContext
from ezdxf.addons.drawing.config import BackgroundPolicy, ColorPolicy, Configuration
from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
from ezdxf.addons.drawing.pipeline import RenderPipeline2d

# Preview fix: ezdxf 1.4 scales linetype dashes by 1/viewport-scale and then applies them in paper units, so
# dashed lines inside a 1/4" viewport come out 48x too long (solid). AutoCAD with PSLTSCALE=1 sizes dashes in
# paper units at LTSCALE x entity ltscale, which is what scale 1.0 reproduces here.
RenderPipeline2d.get_vp_ltype_scale = lambda self: 1.0

ap = argparse.ArgumentParser()
ap.add_argument("dxf")
ap.add_argument("pdf")
ap.add_argument("--png-dir", default=".")
ap.add_argument("--dpi", type=int, default=60)
args = ap.parse_args()

src = pathlib.Path(args.dxf)
doc = ezdxf.readfile(src)
aud = doc.audit()
doc.layers.get("A-AREA").off()
print("audit errors:", len(aud.errors), "fixes:", len(aud.fixes))
names = [lay.name for lay in doc.layouts if lay.name != "Model"]
png_dir = pathlib.Path(args.png_dir)
png_dir.mkdir(parents=True, exist_ok=True)
with PdfPages(args.pdf) as pdf:
    for i, name in enumerate(names):
        lay = doc.layouts.get(name)
        ctb_file = src.parent / (lay.get_plot_style_filename() or "-")
        ctb = acadctb.load(str(ctb_file)) if ctb_file.is_file() else None
        cfg = Configuration(background_policy=BackgroundPolicy.WHITE,
                            color_policy=ColorPolicy.COLOR if ctb else ColorPolicy.BLACK)
        fig = plt.figure(figsize=(36, 24))
        ax = fig.add_axes([0, 0, 1, 1])
        ctx = RenderContext(doc, ctb=ctb or "")
        ctx.set_current_layout(lay, ctb=ctb or "")
        Frontend(ctx, MatplotlibBackend(ax, adjust_figure=False), config=cfg).draw_layout(lay, finalize=True)
        ax.set_xlim(0, 36)
        ax.set_ylim(0, 24)
        ax.set_aspect("equal")
        ax.axis("off")
        pdf.savefig(fig)
        fig.savefig(png_dir / f"sheet_{i}.png", dpi=args.dpi)
        plt.close(fig)
print(names)
