"""Defects that make a clean generated package look like a real legacy drawing, so the audit has something to find.

Each defect is a short string; a catalog entry lists the ones it wants (e.g. ["legacy_layers", "drop_facade:S"]).
DXF defects edit the saved drawing; file defects (no_sheets, no_ctb) are honored by the build runner; metadata
defects (stated_sf:<n>, no_source, no_collection) change the sidecar the database is seeded from.
"""
import json
import pathlib

import ezdxf

LEGACY_NAMES = {"A-WALL": "WALLS", "A-WALL-PATT": "WALLS-HATCH", "A-DOOR": "DOORS", "A-GLAZ": "WINDOWS",
                "A-FIXT": "FIXTURES", "A-ANNO-TEXT": "TEXT", "A-ANNO-DIMS": "DIMS", "A-ROOM-TAG": "ROOM NAMES",
                "A-ELEV-OTLN": "ELEVATION", "A-ELEV-OPNG": "ELEVATION", "A-ROOF": "ROOF"}
FILE_DEFECTS = {"no_sheets", "no_ctb"}


def apply(dxf_path, meta_path, defects):
    """Apply DXF and metadata defects in place. Returns the meta dict as saved."""
    dxf_path, meta_path = pathlib.Path(dxf_path), pathlib.Path(meta_path)
    doc = ezdxf.readfile(dxf_path)
    meta = json.load(open(meta_path))
    for d in defects:
        kind, _, arg = d.partition(":")
        if kind == "legacy_layers":
            for old, new in LEGACY_NAMES.items():
                if not doc.layers.has_entry(new):
                    doc.layers.add(new, color=7)
                for e in doc.modelspace().query(f'*[layer=="{old}"]'):
                    e.dxf.layer = new
        elif kind == "drop_facade":
            label = arg
            for e in list(doc.modelspace()):
                if e.dxf.layer.startswith(f"FAC-{label}-"):
                    doc.modelspace().delete_entity(e)
            for lay in list(doc.layouts):
                if lay.name.endswith(f"Facade {label}"):
                    doc.layouts.delete(lay.name)
            meta["sheets"] = [s for s in meta["sheets"] if not s.endswith(f"Facade {label}")]
            meta.setdefault("defects_note", []).append(f"elevation for facade {label} missing")
        elif kind == "no_room_tags":
            for e in doc.modelspace().query('INSERT[name=="ROOM_TAG"]'):
                doc.modelspace().delete_entity(e)
        elif kind == "blank_title":
            tags = set(arg.split(",")) if arg else {"PLAN_CODE", "SCALE", "REVISION"}
            for lay in doc.layouts:
                if lay.name == "Model":
                    continue
                for ins in lay.query('INSERT[name=="TB_ARCH_D"]'):
                    for a in ins.attribs:
                        if a.dxf.tag in tags:
                            a.dxf.text = ""
        elif kind == "loose_material_text":  # keynote multileaders replaced by plain text notes
            msp = doc.modelspace()
            for ml in list(msp.query("MULTILEADER")):
                if not (ml.dxf.layer.startswith("FAC-") and ml.dxf.layer.endswith("-ANNO")):
                    continue
                ctx = ml.context
                at = ctx.block.insert if ctx.block else (ctx.mtext.insert if ctx.mtext else None)
                if at is not None:
                    msp.add_text("SEE SPEC", dxfattribs={"layer": ml.dxf.layer, "height": 4.5, "insert": at})
                msp.delete_entity(ml)
        elif kind == "stated_sf":  # the record says one area, the drawing another
            meta["heated_sf_drawn"] = meta["heated_sf"]
            meta["heated_sf"] = int(arg)
        elif kind == "no_source":
            meta["public_reference"] = None
        elif kind == "no_collection":
            meta["collection"] = None
        elif kind in FILE_DEFECTS:
            pass
        else:
            raise ValueError(f"unknown defect {d}")
    meta["defects"] = list(defects)
    doc.saveas(dxf_path)
    json.dump(meta, open(meta_path, "w"), indent=2)
    return meta
