# Plat: build a Revit model from a plan's building data (customers/<builder>/export_revit.py -> *_revit.json).
#
# Runs inside Revit 2025-2027 as a Dynamo Python node (PythonNet3 or CPython3): IN[0] is the path of the JSON file.
# It makes levels, materials and wall/floor/roof types, then walls, floors, doors and windows (families from the model,
# else loaded from Revit's library, else a plain opening), rooms named and numbered like the plan (with separation
# lines between open rooms), the hip roof with the front gable over the garage, the patio roof, a floor plan and a 3D
# view. Everything it makes carries Comments = "Plat <code>", and a run first deletes what an earlier run made, so it can
# run again after a change. OUT is a short report, including Revit's room areas next to the plan's.
import clr
import json
import math
import os

clr.AddReference("RevitAPI")
clr.AddReference("RevitServices")
from Autodesk.Revit.DB import *  # noqa: F401,F403
from Autodesk.Revit.DB.Structure import StructuralType
from RevitServices.Persistence import DocumentManager
from RevitServices.Transactions import TransactionManager
from System.Collections.Generic import List

doc = DocumentManager.Instance.CurrentDBDocument
data = json.load(open(IN[0]))  # noqa: F821  (Dynamo input)
plan = data["plan"]
TAG = "Plat " + plan["code"]
report = []


def note(s):
    report.append(s)


def hexcolor(h):
    h = h.lstrip("#")
    return Color(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def xyz(p, z=0.0):
    return XYZ(float(p[0]), float(p[1]), float(z))


def tag(e):
    prm = e.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)
    if prm and not prm.IsReadOnly:
        prm.Set(TAG)
    return e


def of_class(cls):
    return list(FilteredElementCollector(doc).OfClass(cls))


def by_name(cls, name):
    for e in of_class(cls):
        if e.Name == name:
            return e
    return None


def loop(points, z=0.0):
    cl = CurveLoop()
    n = len(points)
    for i in range(n):
        cl.Append(Line.CreateBound(xyz(points[i], z), xyz(points[(i + 1) % n], z)))
    return cl


def inside(pt, poly):
    x, y = pt
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi:
            c = not c
        j = i
    return c


TransactionManager.Instance.EnsureInTransaction(doc)

# ---------------------------------------------------------------- clear an earlier run
old = []
for bic in (BuiltInCategory.OST_Walls, BuiltInCategory.OST_Floors, BuiltInCategory.OST_Roofs, BuiltInCategory.OST_Rooms,
            BuiltInCategory.OST_RoomSeparationLines, BuiltInCategory.OST_Doors, BuiltInCategory.OST_Windows):
    for e in FilteredElementCollector(doc).OfCategory(bic).WhereElementIsNotElementType():
        prm = e.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)
        if prm and prm.AsString() == TAG:
            old.append(e.Id)
for i in old:
    try:
        doc.Delete(i)
    except Exception:
        pass
if old:
    note("Cleared %d elements from an earlier run." % len(old))

# ---------------------------------------------------------------- levels
lv_data = {l["name"]: l["elevation"] for l in data["levels"]}
levels = {}
for name, elev in lv_data.items():
    lv = by_name(Level, name)
    if lv is None:
        lv = Level.Create(doc, float(elev))
        lv.Name = name
    else:
        lv.Elevation = float(elev)
    levels[name] = lv
L1, PLATE = levels["Level 1"], levels["Plate"]
Z1 = L1.Elevation

# ---------------------------------------------------------------- materials
mats = {}
for m in data["facade"]["materials"]:
    name = "Plat %s %s" % (m["code"], m["name"])
    mat = by_name(Material, name)
    if mat is None:
        mat = doc.GetElement(Material.Create(doc, name))
    mat.Color = hexcolor(m["color"])
    mat.Transparency = 0
    mats[m["role"].split(" to ")[0]] = mat
    mats[m["code"]] = mat


def plain_mat(name, color):
    mat = by_name(Material, name)
    if mat is None:
        mat = doc.GetElement(Material.Create(doc, name))
    mat.Color = hexcolor(color)
    return mat


gyp = plain_mat("Plat Gypsum board", "#F3F1EC")
conc = plain_mat("Plat Concrete slab", "#B8B4AC")
stud = plain_mat("Plat Wood framing", "#C9A77C")
field = mats.get("wall field") or plain_mat("Plat Exterior finish", "#B0A89A")
roof_mat = mats.get("roof") or plain_mat("Plat Roofing", "#6E665C")
gable_mat = mats.get("gable fill") or field


# ---------------------------------------------------------------- types
def basic_wall_base():
    for wt in of_class(WallType):
        if wt.Kind == WallKind.Basic:
            return wt


def wall_type(name, layers):
    wt = by_name(WallType, name)
    if wt is None:
        wt = doc.GetElement(basic_wall_base().Duplicate(name).Id)
    ls = List[CompoundStructureLayer]()
    for w, fn, mat in layers:
        ls.Add(CompoundStructureLayer(float(w), fn, mat.Id))
    wt.SetCompoundStructure(CompoundStructure.CreateSimpleCompoundStructure(ls))
    return wt


Fn = MaterialFunctionAssignment
wtypes = data["wall_types"]
t_ext = wtypes["exterior"]["thickness"]
WT = {
    "exterior": wall_type("Plat Exterior 6in - %s" % field.Name.replace("Plat ", ""),
                          [(0.29, Fn.Finish1, field), (t_ext - 0.29 - 0.05, Fn.Structure, stud), (0.05, Fn.Finish2, gyp)]),
    "garage": wall_type("Plat Garage 6in", [(0.29, Fn.Finish1, field), (wtypes["garage"]["thickness"] - 0.34, Fn.Structure, stud),
                                            (0.05, Fn.Finish2, gyp)]),
    "interior": wall_type("Plat Interior 4in", [(0.05, Fn.Finish1, gyp), (wtypes["interior"]["thickness"] - 0.1, Fn.Structure, stud),
                                                (0.05, Fn.Finish2, gyp)]),
    "gable": wall_type("Plat Gable 6in - %s" % gable_mat.Name.replace("Plat ", ""),
                       [(0.1, Fn.Finish1, gable_mat), (t_ext - 0.15, Fn.Structure, stud), (0.05, Fn.Finish2, gyp)]),
}


def floor_type(name, thickness, mat):
    ft = by_name(FloorType, name)
    if ft is None:
        cands = [f for f in of_class(FloorType) if not f.IsFoundationSlab]
        base = next((f for f in cands if f.FamilyName == "Floor"), cands[0])
        ft = doc.GetElement(base.Duplicate(name).Id)
    ft.SetCompoundStructure(CompoundStructure.CreateSingleLayerCompoundStructure(Fn.Structure, float(thickness), mat.Id))
    return ft


def roof_type(name, thickness, mat):
    rt = by_name(RoofType, name)
    if rt is None:
        cands = of_class(RoofType)
        rt = doc.GetElement(next((r for r in cands if r.FamilyName == "Basic Roof"), cands[0]).Duplicate(name).Id)
    rt.SetCompoundStructure(CompoundStructure.CreateSingleLayerCompoundStructure(Fn.Structure, float(thickness), mat.Id))
    return rt


FT_SLAB = floor_type("Plat Slab 4in", 0.33, conc)
RT = roof_type("Plat Roof - %s" % roof_mat.Name.replace("Plat ", ""), 0.75, roof_mat)

# ---------------------------------------------------------------- walls
slab = next(f for f in data["floors"] if f["id"] == "slab")["boundary"]
H = float(data["wall_height"])
walls = {}
for w in data["walls"]:
    line = Line.CreateBound(xyz(w["start"], Z1), xyz(w["end"], Z1))
    wall = Wall.Create(doc, line, WT[w["type"]].Id, L1.Id, H, 0.0, False, False)
    tag(wall)
    walls[w["id"]] = wall
doc.Regenerate()
flipped = 0
for w in data["walls"]:
    if w["type"] != "exterior":
        continue
    wall = walls[w["id"]]
    mid = [(w["start"][0] + w["end"][0]) / 2.0, (w["start"][1] + w["end"][1]) / 2.0]
    o = wall.Orientation  # points to the wall's exterior side
    if inside([mid[0] + o.X * 1.0, mid[1] + o.Y * 1.0], slab):
        wall.Flip()
        flipped += 1
note("%d walls (%d exterior turned to face out)." % (len(walls), flipped))

# ---------------------------------------------------------------- floors
for f in data["floors"]:
    loops = List[CurveLoop]()
    loops.Add(loop(f["boundary"], Z1))
    fl = Floor.Create(doc, loops, FT_SLAB.Id, L1.Id)
    fl.get_Parameter(BuiltInParameter.FLOOR_HEIGHTABOVELEVEL_PARAM).Set(float(f["top"]))
    tag(fl)
note("%d floors: %s." % (len(data["floors"]), ", ".join(f["name"] for f in data["floors"])))


# ---------------------------------------------------------------- doors and windows
def symbols(bic):
    return [s for s in FilteredElementCollector(doc).OfCategory(bic).OfClass(FamilySymbol)]


LIBS = [r"C:\ProgramData\Autodesk\RVT %s\Libraries" % v for v in ("2027", "2026", "2025")]


def load_family(folder, words):
    for root in LIBS:
        base = os.path.join(root, "English-Imperial", folder)
        if not os.path.isdir(base):
            base = os.path.join(root, "English_I", folder)
        if not os.path.isdir(base):
            continue
        for dirpath, _, files in os.walk(base):
            for fn in files:
                if fn.lower().endswith(".rfa") and all(w in fn.lower() for w in words):
                    res = doc.LoadFamily(os.path.join(dirpath, fn))
                    if (res[0] if isinstance(res, tuple) else res):
                        note("Loaded family %s." % fn)
                        return True
    return False


PREFS = {  # family-name words in order of preference, and library words to load when none is in the model
    "garage": (["overhead", "garage", "sectional"], ("Doors", ["overhead"])),
    "slider": (["sliding", "slider"], ("Doors", ["sliding"])),
    "closet": (["bifold", "sliding", "closet", "bi-fold"], ("Doors", ["bifold"])),
    "entry": (["single-panel", "single-flush", "single", "entry"], ("Doors", ["single-flush"])),
    "door": (["single-flush", "single", "passage"], ("Doors", ["single-flush"])),
    "window": (["double hung", "double-hung", "single hung", "casement", "fixed"], ("Windows", ["double hung"])),
}


def pick_family(kind, bic):
    words, (folder, lib) = PREFS[kind]
    for attempt in range(2):
        syms = symbols(bic)
        for w in words:
            for s in syms:
                if w in (s.FamilyName + " " + s.Name).lower():
                    return s
        if attempt == 0 and not load_family(folder, lib):
            break
    syms = symbols(bic)
    return syms[0] if syms and kind not in ("garage",) else None


def set_len(e, bips, names, v):
    for b in bips:
        p = e.get_Parameter(b)
        if p and not p.IsReadOnly:
            p.Set(float(v))
            return True
    for n in names:
        p = e.LookupParameter(n)
        if p and not p.IsReadOnly and p.StorageType == StorageType.Double:
            p.Set(float(v))
            return True
    return False


def sized(sym, w, h, bic):
    name = "%s x %s Plat" % (int(round(w * 12)), int(round(h * 12)))
    for s in symbols(bic):
        if s.FamilyName == sym.FamilyName and s.Name == name:
            return s
    s = doc.GetElement(sym.Duplicate(name).Id)
    wb = [BuiltInParameter.DOOR_WIDTH, BuiltInParameter.WINDOW_WIDTH, BuiltInParameter.FAMILY_WIDTH_PARAM]
    hb = [BuiltInParameter.DOOR_HEIGHT, BuiltInParameter.WINDOW_HEIGHT, BuiltInParameter.FAMILY_HEIGHT_PARAM]
    set_len(s, wb, ["Width", "Rough Width"], w)
    set_len(s, hb, ["Height", "Rough Height"], h)
    return s


room_pts = {r["id"]: r["point"] for r in data["rooms"]}
made = {"door": 0, "window": 0, "opening": 0}


def place(o, bic, kind, sill=0.0):
    wall = walls[o["wall"]]
    sym = pick_family(kind, bic)
    if sym is not None:
        try:
            s = sized(sym, o["width"], o["height"], bic)
            if not s.IsActive:
                s.Activate()
                doc.Regenerate()
            inst = doc.Create.NewFamilyInstance(xyz(o["at"], Z1), s, wall, L1, StructuralType.NonStructural)
            if sill:
                inst.get_Parameter(BuiltInParameter.INSTANCE_SILL_HEIGHT_PARAM).Set(float(sill))
            tag(inst)
            doc.Regenerate()
            # doors swing into their room: facing points away from it
            if bic == BuiltInCategory.OST_Doors and o.get("room") in room_pts:
                rp = room_pts[o["room"]]
                f = inst.FacingOrientation
                if f.X * (rp[0] - o["at"][0]) + f.Y * (rp[1] - o["at"][1]) > 0:
                    inst.flipFacing()
            made["window" if bic == BuiltInCategory.OST_Windows else "door"] += 1
            return
        except Exception as e:
            note("%s %s: family did not take it (%s); cut an opening instead." % (o["id"], kind, str(e)[:80]))
    # no family: a plain opening of the right size
    lc = wall.Location.Curve
    d = (lc.GetEndPoint(1) - lc.GetEndPoint(0)).Normalize()
    c = xyz(o["at"], Z1)
    p1 = c - d * (o["width"] / 2.0) + XYZ(0, 0, sill)
    p2 = c + d * (o["width"] / 2.0) + XYZ(0, 0, sill + o["height"])
    tag(doc.Create.NewOpening(wall, p1, p2))
    made["opening"] += 1


for o in data["doors"]:
    place(o, BuiltInCategory.OST_Doors, o["kind"] if o["kind"] in PREFS else "door")
for o in data["windows"]:
    place(o, BuiltInCategory.OST_Windows, "window", o["sill"])
note("%d doors, %d windows, %d plain openings." % (made["door"], made["window"], made["opening"]))

# ---------------------------------------------------------------- views
vft = {t.ViewFamily: t for t in of_class(ViewFamilyType)}
plan_name = "%s %s - Level 1" % (TAG, plan["name"])
vp = by_name(ViewPlan, plan_name)
if vp is None:
    vp = ViewPlan.Create(doc, vft[ViewFamily.FloorPlan].Id, L1.Id)
    vp.Name = plan_name
v3_name = "%s %s - 3D" % (TAG, plan["name"])
v3 = by_name(View3D, v3_name)
if v3 is None:
    v3 = View3D.CreateIsometric(doc, vft[ViewFamily.ThreeDimensional].Id)
    v3.Name = v3_name
v3.DisplayStyle = DisplayStyle.ShadingWithEdges
# look from the street, at the front left corner, a little above the roof
eye = XYZ(-45.0, -55.0, 40.0)
fwd = (XYZ(plan["width"] / 2.0, plan["depth"] / 3.0, 6.0) - eye).Normalize()
up = (XYZ.BasisZ - fwd * fwd.DotProduct(XYZ.BasisZ)).Normalize()
v3.SetOrientation(ViewOrientation3D(eye, up, fwd))

# ---------------------------------------------------------------- rooms
sp = SketchPlane.Create(doc, Plane.CreateByNormalAndOrigin(XYZ.BasisZ, XYZ(0, 0, Z1)))
ca = CurveArray()
for s in data["room_separators"]:
    ca.Append(Line.CreateBound(xyz(s["start"], Z1), xyz(s["end"], Z1)))
if ca.Size:
    for mc in doc.Create.NewRoomBoundaryLines(sp, ca, vp):
        tag(mc)
doc.Regenerate()
rows = []
for r in data["rooms"]:
    room = doc.Create.NewRoom(L1, UV(float(r["point"][0]), float(r["point"][1])))
    room.Name = r["name"]
    room.Number = r["number"]
    tag(room)
    rows.append((room, r))
doc.Regenerate()
total_rv, total_plan = 0.0, 0.0
lines = []
for room, r in rows:
    a = room.Area
    if r["heated"]:
        total_rv += a
        total_plan += r["area_sf"]
    lines.append("%s %s: Revit %.1f sf, plan %.1f sf" % (r["number"], r["name"], a, r["area_sf"]))
note("%d rooms. Heated: Revit %.0f sf to the wall faces, plan %.0f sf to the wall centerlines." % (len(rows), total_rv, total_plan))

# ---------------------------------------------------------------- roof
rf = data["roof"]
fp = CurveArray()
pts = rf["footprint"]
for i in range(len(pts)):
    fp.Append(Line.CreateBound(xyz(pts[i], PLATE.Elevation), xyz(pts[(i + 1) % len(pts)], PLATE.Elevation)))
res = doc.Create.NewFootPrintRoof(fp, PLATE, RT, ModelCurveArray())
roof, mca = res if isinstance(res, tuple) else (res, None)
if mca is not None:
    for mc in mca:
        roof.set_DefinesSlope(mc, True)
        roof.set_SlopeAngle(mc, float(rf["pitch"]))
tag(roof)
note("Hip roof %s over %d x %d ft with 1 ft eaves." % (rf["pitch_text"], plan["width"], plan["depth"]))

for g in rf.get("front_gables", []):
    try:
        x0, x1 = float(g["x0"]), float(g["x1"])
        y0 = -float(rf["overhang"])
        z0 = PLATE.Elevation
        mid = (x0 + x1) / 2.0
        peak = z0 + (mid - x0) * float(g["pitch"])
        rp = doc.Create.NewReferencePlane(XYZ(x0, y0, z0), XYZ(x1, y0, z0), XYZ(0, 0, 1), vp)
        prof = CurveArray()
        prof.Append(Line.CreateBound(XYZ(x0, y0, z0), XYZ(mid, y0, peak)))
        prof.Append(Line.CreateBound(XYZ(mid, y0, peak), XYZ(x1, y0, z0)))
        run = (peak - z0) / float(rf["pitch"]) + 1.0  # until its ridge dies into the main roof
        ext = doc.Create.NewExtrusionRoof(prof, rp, PLATE, RT, 0.0, -run)
        doc.Regenerate()
        bb = ext.get_BoundingBox(None)
        if bb is not None and bb.Max.Y < 1.0:  # went toward the street: extrude the other way
            doc.Delete(ext.Id)
            ext = doc.Create.NewExtrusionRoof(prof, rp, PLATE, RT, 0.0, run)
        tag(ext)
        # gable fill: a wall in the gable's finish from the plate up, attached to the gable roof
        gw = next(w for w in data["walls"] if w["type"] == "exterior" and abs(w["start"][1] - w["end"][1]) < 1e-6
                  and min(w["start"][1], w["end"][1]) < 1.0 and min(w["start"][0], w["end"][0]) < mid < max(w["start"][0], w["end"][0]))
        a = [max(min(gw["start"][0], gw["end"][0]), x0 + 1.0), gw["start"][1]]
        b = [min(max(gw["start"][0], gw["end"][0]), x1 - 0.5), gw["start"][1]]
        fill = Wall.Create(doc, Line.CreateBound(xyz(a, Z1), xyz(b, Z1)), WT["gable"].Id, L1.Id, peak - z0, H, False, False)
        tag(fill)
        doc.Regenerate()
        if inside([(a[0] + b[0]) / 2 + fill.Orientation.X, a[1] + fill.Orientation.Y], slab):
            fill.Flip()
        try:
            fill.AddAttachment(ext.Id, AttachmentLocation.Top)
        except Exception:
            pass
        note("Front gable %d:12 over the %s, filled with %s." % (round(float(g["pitch"]) * 12), g["over"], gable_mat.Name.replace("Plat ", "")))
    except Exception as e:
        note("Front gable skipped: %s" % str(e)[:120])

if rf.get("patio"):
    try:
        pa = rf["patio"]
        fp2 = CurveArray()
        p2 = pa["footprint"]
        for i in range(len(p2)):
            fp2.Append(Line.CreateBound(xyz(p2[i], PLATE.Elevation), xyz(p2[(i + 1) % len(p2)], PLATE.Elevation)))
        res2 = doc.Create.NewFootPrintRoof(fp2, PLATE, RT, ModelCurveArray())
        proof, mca2 = res2 if isinstance(res2, tuple) else (res2, None)
        ymax = max(p[1] for p in p2)
        rise = (ymax - min(p[1] for p in p2)) * float(pa["pitch"])
        for mc in mca2:
            c = mc.GeometryCurve
            rear = abs(c.GetEndPoint(0).Y - ymax) < 1e-3 and abs(c.GetEndPoint(1).Y - ymax) < 1e-3
            proof.set_DefinesSlope(mc, rear)
            if rear:
                proof.set_SlopeAngle(mc, float(pa["pitch"]))
        proof.get_Parameter(BuiltInParameter.ROOF_LEVEL_OFFSET_PARAM).Set(-rise - 0.25)
        tag(proof)
        note("Patio roof %d:12, sloping to the rear." % round(float(pa["pitch"]) * 12))
    except Exception as e:
        note("Patio roof skipped: %s" % str(e)[:120])

TransactionManager.Instance.TransactionTaskDone()
note("Views: '%s' and '%s'." % (plan_name, v3_name))
OUT = report + [""] + lines
