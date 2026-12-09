"""Previews of a Plat DXF package: every paper-space layout to a vector PDF (+ PNG per sheet), and model-space crops.

Each layout's plot style table (.ctb) is used when that file sits next to the DXF; otherwise everything plots black.
"""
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


def _ctb(path):
    return acadctb.load(str(path)) if path.is_file() else None


def sheets(dxf, pdf, png_dir=None, dpi=60, only=None):
    """Render paper-space layouts to one PDF; `only` limits it to layouts whose name starts with one of the prefixes."""
    src = pathlib.Path(dxf)
    doc = ezdxf.readfile(src)
    doc.layers.get("A-AREA").off()
    names = [lay.name for lay in doc.layouts if lay.name != "Model"]
    if only:
        names = [n for n in names if any(n.startswith(o) for o in only)]
    if png_dir:
        pathlib.Path(png_dir).mkdir(parents=True, exist_ok=True)
    with PdfPages(pdf) as pp:
        for i, name in enumerate(names):
            lay = doc.layouts.get(name)
            ctb = _ctb(src.parent / (lay.get_plot_style_filename() or "-"))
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
            pp.savefig(fig)
            if png_dir:
                fig.savefig(pathlib.Path(png_dir) / f"sheet_{i}.png", dpi=dpi)
            plt.close(fig)
    return names


def crop(dxf, window, out, hide=(), width_in=14, dpi=90, doc=None):
    """Render a model-space window (x0, y0, x1, y1 in feet) to PNG; dashes sized for 1/4" = 1'-0"."""
    src = pathlib.Path(dxf)
    doc = doc or ezdxf.readfile(src)
    for lay in doc.layers:
        lay.on()
    for name in ("A-AREA", *hide):
        if doc.layers.has_entry(name):
            doc.layers.get(name).off()
    for lay in doc.layers:
        if lay.dxf.name.startswith("OPT-") and lay.dxf.name not in hide:
            lay.off()
    doc.header["$LTSCALE"] = 48
    ctb = _ctb(src.parent / "PLAT-MONO.ctb")
    cfg = Configuration(background_policy=BackgroundPolicy.WHITE,
                        color_policy=ColorPolicy.COLOR if ctb else ColorPolicy.BLACK)
    x0, y0, x1, y1 = window
    fig = plt.figure(figsize=(width_in, width_in * (y1 - y0) / (x1 - x0)))
    ax = fig.add_axes([0, 0, 1, 1])
    Frontend(RenderContext(doc, ctb=ctb or ""), MatplotlibBackend(ax, adjust_figure=False), config=cfg).draw_layout(
        doc.modelspace(), finalize=False)
    ax.set_aspect("auto")
    ax.set_xlim(x0 * 12, x1 * 12)
    ax.set_ylim(y0 * 12, y1 * 12)
    ax.axis("off")
    fig.savefig(out, dpi=dpi)
    plt.close(fig)
    return doc
