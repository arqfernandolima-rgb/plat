"""Room layouts per archetype, built from a plan program (beds, baths, garage, square footage, flex, next gen).

A level is a slicing tree of rectangles in feet: x across the front from the left (swing L: garage on the left),
y from the front toward the rear. H() stacks children front to rear, V() places them left to right; each child
has a fixed size or None (shares the remainder). Rooms with the same id on a level are one room drawn in pieces.
Rooms that share an `open` key get no wall between them (great room, foyer, upstairs loft).
Depth is solved so the heated area matches the program's square footage.
"""
from dataclasses import dataclass, field, replace

GREAT, ENTRY, LOFT = frozenset({"g"}), frozenset({"f"}), frozenset({"l"})
HEATED = {"secondary", "owner", "living", "service", "wet"}


class LayoutError(Exception):
    pass


@dataclass
class Room:
    id: str
    label: str                 # tag text on the drawing
    type: str                  # secondary | owner | living | service | wet | uncond | outdoor
    rect: tuple = None         # x0, y0, x1, y1 (ft)
    level: int = 1
    fx: str = None             # fixture set: kitchen, bath, ownbath, powder, laundry, wic, closet, linen, pantry, ...
    fxo: str = None            # fixture orientation hint (kitchen counter wall: left/right/front/rear)
    open: frozenset = frozenset()
    size: bool = False         # tag shows W x D
    tag: bool = True
    win: str = None            # window rule: bed, owner, living, kitchen, bath, powder
    name: str = None           # schedule name when the tag is an abbreviation


@dataclass
class Door:
    room: str                  # opening belongs to this room; leaves swing into it
    other: object              # neighbor room id, list of candidates, or an edge: front/rear/left/right
    kind: str = "door"         # door | cased | bypass | slider | ohd | ext
    w: float = 2.67
    at: object = "start"       # start | end | mid | offset from the segment start (ft)
    level: int = 1
    mirrored: bool = False     # set by mirror(): along x, start/end and offsets count from the other end


@dataclass
class Layout:
    archetype: str
    W: float
    levels: dict               # level -> list[Room]
    doors: list
    depth: dict                # level -> depth (ft)
    patio: tuple = None
    party_walls: bool = False
    garage_doors: list = field(default_factory=list)  # (x0, x1) per overhead door, front edge
    notes: dict = field(default_factory=dict)


# ---------------------------------------------------------------- tree helpers
def R(*a, **kw):
    return ("R", Room(*a, **kw))


def H(*parts):
    return ("H", parts)


def V(*parts):
    return ("V", parts)


def place(node, rect, level, out):
    tag, body = node
    x0, y0, x1, y1 = rect
    if tag == "R":
        out.append(replace(body, rect=tuple(round(v, 4) for v in rect), level=level))
        return
    total = (y1 - y0) if tag == "H" else (x1 - x0)
    fixed = sum(s for s, _ in body if s is not None)
    flex = sum(1 for s, _ in body if s is None)
    rem = (total - fixed) / flex if flex else 0.0
    if rem < 0.5 - 1e-6 and flex or (not flex and abs(total - fixed) > 1e-3):
        names = [c[1].id if c[0] == "R" else c[0] for _, c in body]
        raise LayoutError(f"{tag} split does not fit: total {total:.2f}, fixed {fixed:.2f}, parts {names}")
    pos = y0 if tag == "H" else x0
    for s, child in body:
        d = rem if s is None else s
        sub = (x0, pos, x1, pos + d) if tag == "H" else (pos, y0, pos + d, y1)
        place(child, sub, level, out)
        pos += d


# ---------------------------------------------------------------- room vocabulary
def garage(id="garage", label="GARAGE"):
    return R(id, label, "uncond", fx="garage", size=True)


def porch():
    return R("porch", "PORCH", "outdoor")


def foyer(id="foyer", label="FOYER", tag=True):
    return R(id, label, "service", open=ENTRY, tag=tag)


def hall(id="hall", label="HALL", open=ENTRY | GREAT, tag=True):
    return R(id, label, "service", open=open, tag=tag)


def kitchen(wall="left"):
    return R("kitchen", "KITCHEN", "living", fx="kitchen", fxo=wall, open=GREAT, size=True, win="kitchen")


def dining():
    return R("dining", "DINING", "living", open=GREAT, size=True, win="living")


def family():
    return R("family", "FAMILY", "living", open=GREAT, size=True, win="living")


def bed(n, label=None):
    return R(f"bed{n}", label or f"BED {n}", "secondary", size=True, win="bed")


def closet(id):
    return R(id, "CL", "service", fx="closet", tag=False, name="Closet")


def bedc(n, side, label=None, d=2.0):
    """Bedroom with a reach-in closet strip on one side (the closet takes `d` ft of that dimension)."""
    b, c = bed(n, label), closet(f"cl{n}")
    return {"rear": H((None, b), (d, c)), "front": H((d, c), (None, b)),
            "left": V((d, c), (None, b)), "right": V((None, b), (d, c))}[side]


def bath(n, label=None):
    return R(f"bath{n}", label or f"BATH {n}", "wet", fx="bath", win="bath")


def linen(id="linen"):
    return R(id, "LIN", "service", fx="linen", tag=False, name="Linen")


def pantry():
    return R("pantry", "PANTRY", "service", fx="pantry")


def laundry():
    return R("laundry", "LAUNDRY", "wet", fx="laundry")


def drop():
    return R("drop", "DROP ZONE", "service", fx="drop")


def powder():
    return R("powder", "PWDR", "wet", fx="powder", win="powder", name="Powder")


def ownbed():
    return R("ownbed", "OWNER'S BEDROOM", "owner", size=True, win="owner")


def ownbath():
    return R("ownbath", "OWNER'S BATH", "wet", fx="ownbath", win="bath")


def ownwic():
    return R("wic", "WIC", "owner", fx="wic", name="WIC")


def study(label="STUDY"):
    return R("study", label, "living", size=True, win="living")


def stair(id="stair", up=True, open=ENTRY):
    return R(id, "UP" if up else "DN", "service", fx="stair_up" if up else "stair_dn", open=open, tag=False,
             name="Stair")


def loft(id="loft"):
    return R(id, "LOFT", "living", open=LOFT, size=True, win="living")


def game():
    return R("game", "GAME ROOM", "living", size=True, win="living")


def vest():
    return R("ovest", "VEST.", "service", name="Owner's vestibule")


def patio_rect(x0, y0, w=16, d=10):
    return tuple(round(v, 4) for v in (x0, y0, x0 + w, y0 + d))


# Next Gen suite
def suite_living():
    return R("suite", "SUITE LIVING", "living", fx="kitchenette", fxo="rear", size=True, win="living",
             name="Suite living / kitchenette")


def suite_bed():
    return R("suitebed", "SUITE BEDROOM", "secondary", size=True, win="bed")


def suite_bath():
    return R("suitebath", "SUITE BATH", "wet", fx="bath", win="bath")


# ---------------------------------------------------------------- single-story archetypes
def clamp(v, lo, hi):
    return max(lo, min(hi, v))


def bed_alcove(n, side, depth, label=None, alcove=3.5, cl=2.5):
    """Bedroom with a closet along its rear wall and a door alcove at one end of that wall (an L-shaped room)."""
    b = bed(n, label)
    c = closet(f"cl{n}")
    tail = V((alcove, b), (None, c)) if side == "left" else V((None, c), (alcove, b))
    return H((depth - cl, b), (cl, tail))


def ranch(p, D):
    """A1 / A4: garage front-left, entry hall, bedroom wing front-right, great room behind the garage,
    owner's suite in the rear corner of the wing side. A 4th bedroom or flex sits behind the garage."""
    beds, flex, arch = p["beds"], p.get("flex"), p["archetype"]
    W, e = ((35 if p["sf"] < 1400 else 36), 4) if arch == "A1" else (40, 5)
    gw = 20
    ww = W - gw - e
    doors = [Door("garage", "front", "ohd", 16, "mid"), Door("hall", "porch", "door", 3.0, "mid"),
             Door("cl2", "bed2", "bypass", 6, "mid"), Door("cl3", "bed3", "bypass", 6, "mid")]
    extra = beds >= 4 or flex
    if extra:  # laundry is the garage entry; room 4 (bedroom or flex) behind the garage opens to the hall
        room4 = study("FLEX") if (flex and beds < 4) else bedc(4, "left")
        util = (12, V((8, laundry()), (None, room4)))
        doors += [Door("laundry", "garage", "door", 2.83, "mid"), Door("laundry", "kitchen", "door", 2.67, "mid")]
        doors += [Door("study", "hall", "cased", 5, "mid")] if (flex and beds < 4) else \
                 [Door("bed4", "hall", "door", 2.67, "start"), Door("cl4", "bed4", "bypass", 6, "mid")]
    else:
        util = (7, V((6, pantry()), (8, drop()), (None, laundry())))
        doors += [Door("drop", "garage", "door", 2.83, "mid"), Door("drop", "kitchen", "cased", 6, "mid"),
                  Door("pantry", "kitchen", "door", 2.33, "start"), Door("laundry", "hall", "door", 2.67, "mid")]
    y_left = 22 + util[0]
    bd = 13 if arch == "A1" else 14  # bedroom depth incl. the 2' closet
    bath_row = max(5.0, y_left - 2 * bd)
    wing = [(bd, bedc(2, "rear")), (bath_row, V((9 if ww >= 12 else 8, bath(2)), (None, linen()))),
            (bd, bedc(3, "front"))]
    yw = sum(s for s, _ in wing)
    doors += [Door("bed2", "hall", "door", 2.67, "end"), Door("bed3", "hall", "door", 2.67, "start"),
              Door("bath2", "hall", "door", 2.5, "mid"), Door("linen", "bath2", "door", 2.0, "mid")]
    d_est = (p["sf"] + 440 + e * 7) / W
    band = clamp(d_est - yw - 15, 9, 12)
    right = H(*wing, (band, V((7 if ww < 13 else 8, ownbath()), (None, ownwic()))), (None, ownbed()))
    kd = 10 if arch == "A1" else 11
    left = H((22, V((gw, garage()), (e, H((7, porch()), (None, hall()))))),
             (util[0], V((gw, util[1]), (e, hall()))),
             (kd, V((14, kitchen("left")), (None, dining()))),
             (None, family()))
    doors += [Door("ownbed", ["family", "dining"], "door", 2.83, "start"), Door("ownbath", "ownbed", "door", 2.67, "mid"),
              Door("wic", "ownbed", "door", 2.5, "mid"), Door("family", "patio", "slider", 8, "start")]
    tree = V((gw + e, left), (None, right))
    return W, {1: (tree, D)}, doors, patio_rect(0.5, D), [(2, 18)], {}


def executive(p, D):
    """A5 / A6: 3-car garage, entry hall, study + bedroom (A5) or Next Gen suite (A6) front-right; at the rear
    the owner's suite, the great room and a second bedroom wing off a gallery."""
    W, gw, e = 50, 30, 5
    nextgen = p["archetype"] == "A6"
    doors = [Door("garage", "front", "ohd", 16, 1.5), Door("garage", "front", "ohd", 9, 19.5),
             Door("hall", "porch", "door", 3.0, "mid"),
             Door("drop", "garage", "door", 2.83, "end"), Door("drop", "kitchen", "cased", 6, "mid"),
             Door("laundry", "drop", "door", 2.67, "mid"), Door("laundry", "wic", "door", 2.5, "end"),
             Door("pantry", "kitchen", "door", 2.33, "mid")]
    util = V((12, laundry()), (None, drop()), (5, pantry()))
    if nextgen:
        right = H((14, suite_living()), (12, suite_bed()), (None, V((9, suite_bath()), (None, closet("suitecl")))))
        doors += [Door("suite", "front", "ext", 3.0, "end"), Door("suite", "hall", "door", 2.83, "start"),
                  Door("suitebed", "suite", "door", 2.83, "start"), Door("suitebath", "suitebed", "door", 2.5, "mid"),
                  Door("suitecl", "suitebed", "bypass", 4, "mid")]
        a, b, bn = 2, 3, 2
    else:
        right = H((12, study()), (14, bedc(2, "rear")), (None, V((9, bath(2)), (None, linen()))))
        doors += [Door("study", "hall", "cased", 3, "mid"), Door("bed2", "hall", "door", 2.67, "mid"),
                  Door("cl2", "bed2", "bypass", 6, "mid"), Door("bath2", "hall", "door", 2.5, "mid"),
                  Door("linen", "bath2", "door", 2.0, "mid")]
        a, b, bn = 3, 4, 3
    front = V((gw, H((22, garage()), (None, util))), (e, H((8, porch()), (None, hall()))), (None, right))
    rear_d = (p["sf"] + 660 + 40) / W - 32
    band = clamp(rear_d - 18, 10, 13)
    owner = H((band, V((9, ownbath()), (None, ownwic()))), (None, ownbed()))
    great = H((11, kitchen("left")), (7, dining()), (None, family()))
    guest = V((4, hall("gallery", "GALLERY", GREAT, tag=False)),
              (None, H((14, bedc(a, "rear")), (6, V((7, bath(bn)), (None, linen("linen2")))), (None, bedc(b, "front")))))
    rear = V((16, owner), (19, great), (None, guest))
    doors += [Door(f"bed{a}", "gallery", "door", 2.67, "start"), Door(f"bed{b}", "gallery", "door", 2.67, "end"),
              Door(f"bath{bn}", "gallery", "door", 2.5, "mid"), Door("linen2", f"bath{bn}", "door", 2.0, "mid"),
              Door(f"cl{a}", f"bed{a}", "bypass", 6, "mid"), Door(f"cl{b}", f"bed{b}", "bypass", 6, "mid"),
              Door("ownbed", ["family", "dining"], "door", 2.83, "start"), Door("ownbath", "ownbed", "door", 2.67, "mid"),
              Door("wic", "ownbed", "door", 2.5, "start"), Door("family", "patio", "slider", 10, "mid")]
    tree = H((32, front), (None, rear))
    return W, {1: (tree, D)}, doors, patio_rect(16.5, D, 18, 12), [(1.5, 17.5), (19.5, 28.5)], {}


# ---------------------------------------------------------------- two-story archetypes
def entry_zone():
    """[20, x1] x [0, 22]: porch across the front, stair along the garage wall, powder at the front, foyer."""
    return H((6, porch()), (None, V((3.5, H((6, foyer()), (None, stair("stair", True)))),
                                    (None, H((5, powder()), (None, foyer()))))))


def front_beds(W, ns, last="right"):
    """L2 front band (13 ft): bedrooms across the front, closet on the rear wall with a door alcove."""
    first = 12.0
    rest = W - first
    n = len(ns) - 1
    widths = [first] + [round(rest / n * 2) / 2] * (n - 1)
    parts = []
    for i, k in enumerate(ns):
        side = "left" if 0 < i < len(ns) - 1 else ("right" if i == 0 else last)
        node = bed_alcove(k, side, 13)
        parts.append((widths[i] if i < len(ns) - 1 else None, node))
    return V(*parts)


def two_story(p, D1):
    """A2 / A3 / A7: two-story, 2-car garage front-left with the second floor over it; stair at x 20-23.5.
    L2: bedrooms across the front, a loft around the stair, then the owner's suite or a game room."""
    arch, beds, sf = p["archetype"], p["beds"], p["sf"]
    nextgen, owner_down, six = arch == "A7", arch == "A2", beds >= 6
    if nextgen:
        W = 48 if sf > 3600 else 44
    elif owner_down:
        W = 34 if (sf < 2100 or sf >= 2300) else 32
    else:
        W = 32 if beds <= 4 else (34 if beds == 5 else 38)
    doors = [Door("garage", "front", "ohd", 16, "mid"), Door("foyer", "porch", "door", 3.0, "mid"),
             Door("powder", "foyer", "door", 2.33, "mid")]
    # ---------- second floor
    wet = H((5, linen() if (owner_down or nextgen) else laundry()), (None, bath(2)))
    mid_right = loft()
    if nextgen and p["baths"][0] >= 4:
        mid_right = V((None, loft()), (9, bath(3)))
        doors += [Door("bath3", "loft", "door", 2.5, "mid", 2)]
    middle = V((8, wet), (12, loft()), (3.5, stair("stair2", False, LOFT)), (None, mid_right))
    if owner_down:
        rear2 = (V((12, bedc(5, "left")), (None, game())), 13) if beds >= 5 else ((game(), 12) if sf >= 2200 else None)
    elif nextgen:
        rear2 = (V((16, ownbed()), (10, ownbath()), (7, ownwic()), (None, game())), 16)
    elif beds >= 5:
        rear2 = (V((11, bedc(5, "left")), (15, ownbed()), (None, H((None, ownbath()), (5, ownwic())))), 13)
    else:
        rear2 = (V((16, ownbed()), (9, ownbath()), (None, ownwic())), 13)
    bath3_up = nextgen and p["baths"][0] >= 4
    bands2 = [(13, front_beds(W, [2, 3, 4], "left" if bath3_up else "right")), (10, middle)] + ([(rear2[1], rear2[0])] if rear2 else [])
    D2 = sum(s for s, _ in bands2)
    tree2 = H(*bands2)
    for k in (2, 3, 4):
        doors += [Door(f"bed{k}", "loft", "door", 2.67, "mid", 2), Door(f"cl{k}", f"bed{k}", "bypass", 5, "mid", 2)]
    doors += [Door("bath2", "loft", "door", 2.5, "mid", 2),
              Door("linen" if (owner_down or nextgen) else "laundry", "loft", "door", 2.5, "mid", 2)]
    if beds >= 5 and not nextgen:
        doors += [Door("bed5", "loft", "door", 2.67, "end", 2), Door("cl5", "bed5", "bypass", 5, "mid", 2)]
    if rear2 and (owner_down or nextgen):
        doors += [Door("game", "loft", "cased", 6, "mid", 2)]
    if not owner_down:
        doors += [Door("ownbed", "loft", "door", 2.83, "start", 2), Door("ownbath", "ownbed", "door", 2.67, "mid", 2),
                  Door("wic", ["ownbath", "ownbed"], "door", 2.5, "mid", 2)]
    # ---------- first floor
    ez_w = (16 if W >= 48 else 14) if nextgen else W - 20
    porch_w = ez_w
    d1_est = (sf - W * D2 + 440 + (220 if nextgen else 0) + porch_w * 6) / W
    rear_d = d1_est - 22
    if nextgen:
        front1 = V((20, garage()), (ez_w, entry_zone()), (None, garage("garage2", "SUITE GARAGE")))
        doors += [Door("garage2", "front", "ohd", 9, "mid")]
    else:
        front1 = V((20, garage()), (None, entry_zone()))
    if owner_down:
        band = clamp(rear_d - 16, 9, 12)
        owner = H((band, V((None, ownbath()), (6, ownwic()))), (None, ownbed()))
        living = V((None, family()), (9, dining())) if rear_d > 30 else family()
        great = H((6, V((6, laundry()), (None, hall("ghall", "HALL", ENTRY | GREAT, tag=False)))),
                  (11, kitchen("left")), (None, living))
        rear1 = V((15, owner), (None, great))
        doors += [Door("laundry", "garage", "door", 2.83, "mid"), Door("laundry", "ghall", "door", 2.67, "mid"),
                  Door("ownbed", ["kitchen", "family", "dining"], "door", 2.83, "start"),
                  Door("ownbath", "ownbed", "door", 2.67, "mid"), Door("wic", "ownbed", "door", 2.5, "mid")]
    elif nextgen:
        great = H((9, V((9, laundry()), (6, pantry()), (None, hall("drop", "DROP ZONE", ENTRY | GREAT)))),
                  (11, kitchen("left")), (None, V((None, family()), (12, dining()))))
        s = clamp((rear_d - 8) / 2, 11, 15)
        suite = H((s, suite_living()), (s, suite_bed()), (None, V((None, suite_bath()), (6, closet("suitecl")))))
        rear1 = V((W - 18 - (2 if W >= 48 else 0), great), (None, suite))
        doors += [Door("drop", "garage", "door", 2.83, "mid"), Door("laundry", "kitchen", "door", 2.67, "start"),
                  Door("pantry", "kitchen", "door", 2.33, "mid"),
                  Door("suite", "garage2", "door", 2.83, "mid"), Door("suite", "right", "ext", 3.0, "mid"),
                  Door("suite", ["foyer", "dining"], "door", 2.83, "mid"), Door("suitebed", "suite", "door", 2.83, "end"),
                  Door("suitebath", "suitebed", "door", 2.5, "start"), Door("suitecl", "suitebed", "bypass", 5, "mid")]
    else:
        great = H((11, kitchen("left")), (None, family()))
        if six:
            guest = V((4, hall("ghall", "HALL", ENTRY | GREAT, tag=False)),
                      (None, H((None, bedc(6, "rear")), (7, V((None, bath(3)), (3, linen("linen2")))))))
            great = H((11, kitchen("left")), (None, V((None, family()), (9, dining()))))
            rear1 = V((None, great), (15, guest))
            doors += [Door("bed6", "ghall", "door", 2.67, "start"), Door("cl6", "bed6", "bypass", 5, "mid"),
                      Door("bath3", "ghall", "door", 2.5, "mid"), Door("linen2", "bath3", "door", 2.0, "mid")]
        elif rear_d >= 22:
            rear1 = V((None, great), (12, dining()))
        else:  # shallow first floor: kitchen and family side by side, dining in the kitchen
            rear1 = V((14, kitchen("left")), (None, family()))
        doors += [Door("kitchen", "garage", "door", 2.83, "end")]
    doors += [Door("family", "patio", "slider", 8, "start")]
    tree1 = H((22, front1), (None, rear1))
    gd = [(2, 18)] + ([(20 + ez_w + 1.5, W - 1.5)] if nextgen else [])
    return W, {1: (tree1, D1), 2: (tree2, D2)}, doors, patio_rect(0.5, D1), gd, {}


def townhome(p, D1):
    """A8: townhome unit, 1-car garage, owner's suite down; two bedrooms and a loft up. Party walls both sides."""
    W = 22
    doors = [Door("garage", "front", "ohd", 9, "mid"), Door("foyer", "porch", "door", 3.0, "mid"),
             Door("powder", "foyer", "door", 2.33, "mid"), Door("kitchen", "garage", "door", 2.83, "end"),
             Door("ovest", "family", "door", 2.83, "mid"), Door("ownbed", "ovest", "cased", 3, "mid"),
             Door("ownbath", "ovest", "door", 2.5, "mid"), Door("wic", "ownbath", "door", 2.33, "mid"),
             Door("laundry", "kitchen", "door", 2.5, "mid")]
    entry = H((5, porch()), (None, V((3.5, H((5, foyer()), (None, stair("stair", True)))),
                                     (None, H((5, powder()), (None, foyer()))))))
    front = V((11, garage()), (None, entry))
    owner = H((8, V((4, vest()), (None, ownbath()), (7, ownwic()))), (None, ownbed()))
    tree1 = H((20, front), (11, V((None, kitchen("left")), (6, laundry()))), (12, family()), (None, owner))
    middle = V((8, H((5, linen()), (None, bath(2)))), (3, loft()), (3.5, stair("stair2", False, LOFT)), (None, loft()))
    tree2 = H((13, V((11, bed_alcove(2, "right", 13)), (None, bed_alcove(3, "right", 13)))), (10, middle), (None, loft()))
    doors += [Door("bed2", "loft", "door", 2.67, "mid", 2), Door("bed3", "loft", "door", 2.67, "mid", 2),
              Door("cl2", "bed2", "bypass", 5, "mid", 2), Door("cl3", "bed3", "bypass", 5, "mid", 2),
              Door("bath2", "loft", "door", 2.5, "mid", 2), Door("linen", "loft", "door", 2.0, "mid", 2)]
    D2 = 36
    return W, {1: (tree1, D1), 2: (tree2, D2)}, doors, None, [(1, 10)], {}


ARCHETYPES = {"A1": ranch, "A4": ranch, "A5": executive, "A6": executive,
              "A2": two_story, "A3": two_story, "A7": two_story, "A8": townhome}


# ---------------------------------------------------------------- build + solve
def build(p, D):
    fn = ARCHETYPES[p["archetype"]]
    W, levels, doors, patio, gdoors, notes = fn(p, D)
    rooms = {}
    depth = {}
    for lv, (tree, d) in levels.items():
        out = []
        place(tree, (0, 0, W, d), lv, out)
        rooms[lv] = out
        depth[lv] = d
    return Layout(p["archetype"], W, rooms, doors, depth, patio, p["archetype"] == "A8", gdoors, notes)


def mirror(lay):
    """Swing R: the same plan mirrored left-right (garage on the right). Text is redrawn, not mirrored."""
    W = lay.W
    flip = {"left": "right", "right": "left"}

    def fx(r):
        x0, y0, x1, y1 = r
        return (round(W - x1, 4), y0, round(W - x0, 4), y1)
    levels = {n: [replace(r, rect=fx(r.rect), fxo=flip.get(r.fxo, r.fxo)) for r in rooms] for n, rooms in lay.levels.items()}
    doors = [replace(d, other=flip.get(d.other, d.other) if isinstance(d.other, str) else d.other, mirrored=not d.mirrored)
             for d in lay.doors]
    return replace(lay, levels=levels, doors=doors, patio=fx(lay.patio) if lay.patio else None,
                   garage_doors=[(W - b, W - a) for a, b in lay.garage_doors], notes={**lay.notes, "swing": "R"})


def heated(layout):
    return sum((r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1])
               for lv in layout.levels.values() for r in lv if r.type in HEATED)


def solve(p, d0=80.0):
    """Depth (to the inch) that makes the heated area match the program's square footage."""
    a = heated(build(p, d0))
    b = heated(build(p, d0 + 1))
    slope = b - a
    d = d0 + (p["sf"] - a) / slope
    d = round(d * 12) / 12
    lay = build(p, d)
    return lay, heated(lay)
