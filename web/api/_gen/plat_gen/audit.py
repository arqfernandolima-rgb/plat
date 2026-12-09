"""Library audit: a completeness score per plan and a similarity score per pair of plans.

Completeness (100 points) is checked against the drawing itself, its files and its metadata:
drawings 30, drawing standard 25, metadata 20, renderings 15, cost 10. Each check says what is missing.

Similarity (0..1) has a floor plan part (footprint, heated area, program, room sizes) and an exterior part (front
elevations compared as images, mirror invariant and rescaled so the massing every house shares counts as zero, plus
facade materials). Pairs whose floor plans match at DUP_THRESHOLD or above are possible duplicates, whatever their
facades: the same base plan often lives in two divisions under different facade packages. Pairs whose front
elevations match at LOOKALIKE_THRESHOLD or above are look-alike exteriors, a street-scene concern even when the
plans differ.
"""
import pathlib

import ezdxf
import numpy as np
from PIL import Image, ImageFilter

from . import cad

STANDARD = set(cad.LAYERS) | {"0", "Defpoints", "G-VPRT", "C-PROP", "C-PROP-SETB", "C-ROAD", "C-ROAD-CNTR", "C-WALK",
                              "C-ANNO", "A-FOOT", "A-FOOT-PATT"}
TB_TAGS = ["DIVISION", "COLLECTION", "PLAN_NAME", "PLAN_CODE", "FACADE", "SWING", "REVISION", "DATE", "SCALE",
           "SHEET_TITLE", "SHEET"]
HEATED = {"secondary", "owner", "living", "service", "wet"}
PLAN_WEIGHTS = {"footprint": 0.25, "area": 0.25, "program": 0.20, "rooms": 0.30}
EXTERIOR_WEIGHTS = {"elevation": 0.7, "materials": 0.3}
PLAN_SHARE = 0.7          # overall similarity = 70% floor plan, 30% exterior
DUP_THRESHOLD, LOOKALIKE_THRESHOLD = 0.92, 0.90
ELEV_BASELINE = 0.6   # any two elevations share roof and wall massing; correlation below this counts as unrelated


def standard_layer(name):
    if name in STANDARD or name.startswith("OPT-"):
        return True
    parts = name.split("-")
    return len(parts) == 3 and parts[0] == "FAC" and parts[2] in ("ELEV", "MATL", "ANNO")


def check(meta, dxf_path, files, approved_renderings=()):
    """meta: package sidecar; dxf_path: drawing or None; files: {"sheets_pdf": bool, "ctb": bool}.
    Returns [{code, area, label, points, earned, detail}]."""
    out = []

    def add(code, area, label, points, share, detail=None):
        share = max(0.0, min(1.0, share))
        out.append({"code": code, "area": area, "label": label, "points": points,
                     "earned": round(points * share, 1), "detail": detail if share < 1 else None})

    doc = None
    if dxf_path and pathlib.Path(dxf_path).exists():
        try:
            doc = ezdxf.readfile(dxf_path)
        except (OSError, ezdxf.DXFError):
            doc = None
    labels = [f["label"] for f in meta["facades"]]
    add("DRW-DXF", "drawings", "Drawing file (DWG/DXF)", 5, 1 if doc else 0, "No readable drawing file")
    if doc is None:
        for code, area, label, pts in (("DRW-PLANS", "drawings", "Floor plan for every level", 10),
                                       ("DRW-ELEVS", "drawings", "Front elevation for every facade", 10),
                                       ("STD-LAYERS", "standard", "Layers follow the standard", 6),
                                       ("STD-TITLE", "standard", "Title block attributes filled", 5),
                                       ("STD-ROOMS", "standard", "Room tags and areas match heated area", 6),
                                       ("STD-KEYNOTES", "standard", "Materials keynoted", 5)):
            add(code, area, label, pts, 0, "No drawing to check")
    else:
        msp = doc.modelspace()
        layouts = [lay.name for lay in doc.layouts if lay.name != "Model"]
        plans = [n for n in layouts if n.startswith("A1.")]
        add("DRW-PLANS", "drawings", "Floor plan for every level", 10, len(plans) / meta["stories"],
            f"{len(plans)} of {meta['stories']} floor plan sheets")
        on_layer = {}
        for e in msp:
            on_layer[e.dxf.layer] = on_layer.get(e.dxf.layer, 0) + 1
        have = [lb for lb in labels if any(n.endswith(f"Facade {lb}") for n in layouts) and on_layer.get(f"FAC-{lb}-ELEV")]
        missing = [lb for lb in labels if lb not in have]
        add("DRW-ELEVS", "drawings", "Front elevation for every facade", 10, len(have) / max(1, len(labels)),
            "No elevation for facade " + ", ".join(missing))
        odd = sorted(n for n, c in on_layer.items() if c and not standard_layer(n))
        add("STD-LAYERS", "standard", "Layers follow the standard", 6, 0 if odd else 1,
            "Nonstandard layers: " + ", ".join(odd[:6]))
        tbs = [ins for lay in doc.layouts if lay.name != "Model" for ins in lay.query('INSERT[name=="TB_ARCH_D"]')]
        full = [all((({a.dxf.tag: a.dxf.text for a in ins.attribs}.get(t) or "").strip()) for t in TB_TAGS) for ins in tbs]
        blank = sorted({t for ins in tbs for t in TB_TAGS if not ({a.dxf.tag: a.dxf.text for a in ins.attribs}.get(t) or "").strip()})
        add("STD-TITLE", "standard", "Title block attributes filled", 5, sum(full) / max(1, len(tbs)),
            "Blank title block fields: " + ", ".join(blank) if tbs else "No title block")
        tags = len(msp.query('INSERT[name=="ROOM_TAG"]'))
        rooms = meta.get("room_tags") or len([r for r in meta["rooms"] if r["type"] != "uncond"])
        drawn = 0.0
        for pl in msp.query('LWPOLYLINE[layer=="A-AREA"]'):
            if pl.has_xdata("PLANLIB"):
                xd = [v for _, v in pl.get_xdata("PLANLIB")]
                if len(xd) >= 3 and xd[1] in HEATED:
                    drawn += float(xd[2])
        stated = meta["heated_sf"]
        area_ok = drawn > 0 and abs(drawn - stated) / stated <= 0.01
        detail = []
        if tags < rooms:
            detail.append(f"{tags} of {rooms} room tags")
        if not area_ok:
            detail.append(f"room areas add up to {round(drawn):,} sf, record says {stated:,} sf")
        add("STD-ROOMS", "standard", "Room tags and areas match heated area", 6,
            0.5 * min(1, tags / max(1, rooms)) + (0.5 if area_ok else 0), "; ".join(detail))
        keyed = [lb for lb in have if len(msp.query(f'MULTILEADER[layer=="FAC-{lb}-ANNO"]'))]
        add("STD-KEYNOTES", "standard", "Materials keynoted", 5, len(keyed) / max(1, len(have)) if have else 0,
            "Material notes are loose text on facade " + ", ".join(lb for lb in have if lb not in keyed) if have
            else "No elevations to check")
        opt_layers = {n for n, c in on_layer.items() if n.startswith("OPT-") and c}
        opt_records = {o["layer"] for o in meta.get("options", [])}
    add("DRW-SHEETS", "drawings", "Sheet set PDF", 5, 1 if files.get("sheets_pdf") else 0, "No sheet set PDF")
    add("STD-CTB", "standard", "Plot style table (PLAT-MONO.ctb)", 3, 1 if files.get("ctb") else 0, "No plot style table")

    attrs = {"Plan Code": meta.get("plan_code"), "Plan Name": meta.get("plan_name"), "Division": meta.get("division"),
             "Collection": meta.get("collection"), "Archetype": meta.get("archetype"),
             "Product Type": meta.get("product_type"), "Stories": meta.get("stories"), "Beds": meta.get("beds"),
             "Baths": meta.get("baths_full"), "Garage": (meta.get("garage") or {}).get("bays"),
             "Heated SF": meta.get("heated_sf"), "Min Lot Width": meta.get("min_lot_width_ft")}
    empty = [k for k, v in attrs.items() if v in (None, "")]
    add("META-ATTRS", "metadata", "Forma attributes complete", 10, 1 - len(empty) / len(attrs), "Empty: " + ", ".join(empty))
    ref = meta.get("public_reference") or {}
    add("META-SOURCE", "metadata", "Source or public reference", 5, 1 if (ref.get("source") or ref.get("url")) else 0,
        "No source recorded")
    opt_ok = doc is None or opt_layers <= opt_records
    add("META-OPTIONS", "metadata", "Swings and options documented", 5,
        0.5 * bool(meta.get("swings_available")) + 0.5 * opt_ok,
        "Option layers without an option record" if not opt_ok else "No swings recorded")
    add("REND-FACADES", "renderings", "Approved rendering for every facade", 15,
        len(set(approved_renderings) & set(labels)) / max(1, len(labels)),
        f"{len(set(approved_renderings) & set(labels))} of {len(labels)} facades rendered")
    tk = meta.get("takeoff") or {}
    covered = [lb for lb in labels if lb in (tk.get("facades") or {})]
    add("COST-TAKEOFF", "cost", "Quantity takeoff and price range", 10,
        (len(covered) / max(1, len(labels))) if tk.get("base") else 0, "No quantity takeoff")
    return out


# ---------------------------------------------------------------- similarity
def _img(path):
    im = Image.open(path).convert("L")
    a = np.asarray(im) < 128                     # ink
    ys, xs = np.nonzero(a)
    if not len(xs):
        return None
    im = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)).resize((160, 72), Image.Resampling.BOX)
    im = im.filter(ImageFilter.GaussianBlur(1.2))
    v = 255.0 - np.asarray(im, dtype=float)
    v -= v.mean()
    n = np.linalg.norm(v)
    return v / n if n else None


def elevation_vectors(paths):
    """paths: {facade label: png}. Returns {label: (vector, mirrored vector)}."""
    out = {}
    for lb, p in paths.items():
        v = _img(p)
        if v is not None:
            out[lb] = (v, v[:, ::-1])
    return out


def _ratio(a, b):
    a, b = float(a or 0), float(b or 0)
    return 1.0 if a == b else (min(a, b) / max(a, b) if max(a, b) > 0 else 0.0)


def similarity(ma, mb, ea, eb):
    """ma, mb: package sidecars; ea, eb: elevation_vectors(). Returns (score, parts)."""
    fa, fb = ma["footprint_ft"], mb["footprint_ft"]
    parts = {"footprint": _ratio(fa["width"], fb["width"]) * _ratio(fa["depth"], fb["depth"])}
    parts["area"] = max(0.0, 1 - abs(ma["heated_sf"] - mb["heated_sf"]) / (0.25 * max(ma["heated_sf"], mb["heated_sf"])))
    keys = [("beds", None), ("baths_full", None), ("baths_half", None), ("stories", None)]
    same = [ma.get(k) == mb.get(k) for k, _ in keys] + [ma["garage"]["bays"] == mb["garage"]["bays"]]
    parts["program"] = sum(same) / len(same)
    ra, rb = {}, {}
    for m, acc in ((ma, ra), (mb, rb)):
        for r in m["rooms"]:
            acc[r["id"]] = acc.get(r["id"], 0) + float(r["area_sf"])
    ids = set(ra) | set(rb)
    parts["rooms"] = sum(min(ra.get(i, 0), rb.get(i, 0)) for i in ids) / max(1e-6, sum(max(ra.get(i, 0), rb.get(i, 0)) for i in ids))
    best = []
    for la, (va, _) in ea.items():
        cands = [max(float((va * vb).sum()), float((va * vbm).sum())) for lb, (vb, vbm) in eb.items()]
        if cands:
            best.append(max(cands))
    raw = sum(best) / len(best) if best else 0.0
    parts["elevation"] = max(0.0, (raw - ELEV_BASELINE) / (1 - ELEV_BASELINE))
    sa = {c for f in ma["facades"] for c in f["materials"]}
    sb = {c for f in mb["facades"] for c in f["materials"]}
    parts["materials"] = len(sa & sb) / max(1, len(sa | sb))
    parts["plan"] = sum(w * parts[k] for k, w in PLAN_WEIGHTS.items())
    parts["exterior"] = sum(w * parts[k] for k, w in EXTERIOR_WEIGHTS.items())
    parts = {k: round(v, 3) for k, v in parts.items()}
    score = PLAN_SHARE * parts["plan"] + (1 - PLAN_SHARE) * parts["exterior"]
    return round(score, 3), parts
