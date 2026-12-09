"""Floor plan drawing for one level of a layout: walls, doors, windows, fixtures, stairs, room tags, dimensions.

Coordinates are feet (x across the front from the left, y toward the rear), offset by (ox, oy) in model space.
Returns the openings (used by the elevations) and the room schedule (used by the metadata sidecar).
"""
import math

from ezdxf.enums import TextEntityAlignment as TA
from shapely.geometry import LineString, Point, box
from shapely.ops import unary_union

from .cad import (FT, H_LABEL, H_NOTE, TEXT_W, add_region, drawing_title, feet_in, line, outline, P, rect_pts,
                  rounded, text)
from .layout import HEATED, Room

EXT_T, INT_T, GAR_T = 0.5, 4 / 12, 0.5
EDGES = ("front", "rear", "left", "right")


def area(r):
    return (r.rect[2] - r.rect[0]) * (r.rect[3] - r.rect[1])


def shared(a, b, tol=1e-3):
    """Shared edge between two rects: (orient, c, lo, hi) with orient 'h' (edge along x at y=c) or 'v'."""
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    for ya, yb in ((ay1, by0), (ay0, by1)):
        if abs(ya - yb) < tol:
            lo, hi = max(ax0, bx0), min(ax1, bx1)
            if hi - lo > tol:
                return ("h", ya, lo, hi)
    for xa, xb in ((ax1, bx0), (ax0, bx1)):
        if abs(xa - xb) < tol:
            lo, hi = max(ay0, by0), min(ay1, by1)
            if hi - lo > tol:
                return ("v", xa, lo, hi)
    return None


def edge_of(rect, name):
    x0, y0, x1, y1 = rect
    return {"front": ("h", y0, x0, x1), "rear": ("h", y1, x0, x1),
            "left": ("v", x0, y0, y1), "right": ("v", x1, y0, y1)}[name]


def side_sign(rect, ori, c):
    """+1 if the rect lies on the + side of the edge (above / right of it), else -1."""
    return 1 if abs((rect[1] if ori == "h" else rect[0]) - c) < 1e-3 else -1


def normal_name(ori, s):
    """Outward normal of an exterior edge whose room lies on side s."""
    return ("front" if s > 0 else "rear") if ori == "h" else ("left" if s > 0 else "right")


class Level:
    def __init__(self, lay, n):
        self.lay, self.n = lay, n
        self.rooms = list(lay.levels[n])
        if n == 1 and lay.patio:
            self.rooms.append(Room("patio", "COVERED PATIO", "outdoor", rect=lay.patio, level=1, tag=False))
        self.indoor = [r for r in self.rooms if r.type != "outdoor"]
        self.env = unary_union([box(*r.rect) for r in self.indoor])
        self.by_id = {}
        for r in self.rooms:
            self.by_id.setdefault(r.id, []).append(r)

    def pieces(self, rid):
        return self.by_id.get(rid, [])

    def main(self, rid):
        return max(self.pieces(rid), key=area)

    def is_open(self, a, b):
        return a.id == b.id or bool(a.open & b.open)

    def exterior_parts(self, r, ori, c, lo, hi):
        """Parts of an edge of room r that are exterior (not shared with another indoor room)."""
        seg = LineString([(lo, c), (hi, c)] if ori == "h" else [(c, lo), (c, hi)])
        for o in self.indoor:
            if o is r:
                continue
            sh = shared(r.rect, o.rect)
            if sh and sh[0] == ori and abs(sh[1] - c) < 1e-3:
                cut = LineString([(sh[2], c), (sh[3], c)] if ori == "h" else [(c, sh[2]), (c, sh[3])])
                seg = seg.difference(cut.buffer(1e-4, cap_style=2))
        parts = []
        for g in getattr(seg, "geoms", [seg]):
            if g.is_empty or g.length < 1e-3:
                continue
            xs = [p[0] if ori == "h" else p[1] for p in g.coords]
            parts.append((min(xs), max(xs)))
        return sorted(parts)

    def outdoor_near(self, r, ori, c, lo, hi):
        """Parts of the edge shared with outdoor rooms (porch, patio)."""
        out = []
        for o in self.rooms:
            if o.type == "outdoor":
                sh = shared(r.rect, o.rect)
                if sh and sh[0] == ori and abs(sh[1] - c) < 1e-3:
                    out.append((max(lo, sh[2]), min(hi, sh[3])))
        return out


# ---------------------------------------------------------------- openings
def resolve_doors(lv):
    ops = []
    for d in lv.lay.doors:
        if d.level != lv.n:
            continue
        rooms = lv.pieces(d.room)
        if not rooms:
            raise ValueError(f"door: no room {d.room!r} on level {lv.n}")
        best = None
        if isinstance(d.other, str) and d.other in EDGES:
            r = max(rooms, key=area)
            ori, c, lo, hi = edge_of(r.rect, d.other)
            parts = lv.exterior_parts(r, ori, c, lo, hi)
            if parts:
                lo, hi = max(parts, key=lambda p: p[1] - p[0])
            best = (r, None, (ori, c, lo, hi))
        else:
            for oid in ([d.other] if isinstance(d.other, str) else d.other):
                cands = []
                for r in rooms:
                    for o in lv.pieces(oid):
                        sh = shared(r.rect, o.rect)
                        if sh:
                            cands.append((sh[3] - sh[2], r, o, sh))
                if cands:
                    _, r, o, sh = max(cands, key=lambda t: t[0])
                    best = (r, o, sh)
                    break
        if not best:
            raise ValueError(f"door: {d.room} has no edge with {d.other} on level {lv.n}")
        r, o, (ori, c, lo, hi) = best
        ext = o is None or o.type == "outdoor"
        s = side_sign(r.rect, ori, c)
        t = EXT_T if ext else (GAR_T if (o.type == "uncond" or r.type == "uncond") else INT_T)
        cw = c + s * t / 2 if ext else c  # exterior walls sit inside the envelope
        w = d.w
        m = 0.5 if d.kind not in ("ohd",) else 1.0
        if hi - lo < w + 2 * m:
            w = max(1.5, min(w, hi - lo - 2 * 0.35))
            at = "mid"
        else:
            at = d.at
        from_end = d.mirrored and ori == "h"  # mirrored plan: along x, count from the other end
        if from_end and at in ("start", "end"):
            at = "end" if at == "start" else "start"
        if at == "mid":
            a = (lo + hi) / 2 - w / 2
        elif at == "start":
            a = lo + m
        elif at == "end":
            a = hi - m - w
        elif from_end:
            a = max(lo + m, min(hi - m - w, hi - float(at) - w))
        else:
            a = max(lo + m, min(hi - m - w, lo + float(at)))
        b = a + w
        hinge = a if at in ("start", "mid") or isinstance(at, (int, float)) else b
        ops.append({"kind": d.kind, "ori": ori, "c": cw, "a": a, "b": b, "t": t, "hinge": hinge, "s": s,
                    "ext": ext, "normal": normal_name(ori, s) if ext else None, "room": r.id, "rtype": r.type,
                    "win": r.win, "level": lv.n, "edge": c})
    return ops


WINDOW_SILL = {"bed": 3.0, "owner": 3.0, "living": 3.0, "kitchen": 4.5, "bath": 5.0, "powder": 5.5}


def auto_windows(lv, doors):
    ops = []
    party = lv.lay.party_walls
    done = set()
    for rid, pieces in lv.by_id.items():
        r0 = pieces[0]
        if not r0.win or r0.type == "outdoor":
            continue
        segs = []
        for r in pieces:
            for name in EDGES:
                ori, c, lo, hi = edge_of(r.rect, name)
                if party and ori == "v" and (abs(c) < 1e-3 or abs(c - lv.lay.W) < 1e-3):
                    continue
                s = side_sign(r.rect, ori, c)
                blocked = lv.outdoor_near(r, ori, c, lo, hi) if name != "front" else []  # front windows may face the porch
                blocked += [(o["a"] - 0.75, o["b"] + 0.75) for o in doors
                            if o["ori"] == ori and abs(o["edge"] - c) < 1e-3 and o["ext"]]
                for plo, phi in lv.exterior_parts(r, ori, c, lo, hi):
                    pieces_ = [(plo, phi)]
                    for blo, bhi in blocked:
                        nxt = []
                        for x0, x1 in pieces_:
                            if bhi <= x0 or blo >= x1:
                                nxt.append((x0, x1))
                            else:
                                if blo > x0:
                                    nxt.append((x0, blo))
                                if bhi < x1:
                                    nxt.append((bhi, x1))
                        pieces_ = nxt
                    for x0, x1 in pieces_:
                        if x1 - x0 > 2.5:
                            segs.append((x1 - x0, name, ori, c, x0, x1, s, r))
        if not segs:
            continue
        segs.sort(key=lambda t: -t[0])
        kind = r0.win
        placed, used_edges = [], set()
        for L, name, ori, c, x0, x1, s, r in segs:
            inner = L - 2.0  # 1 ft clear of the corners
            first = not placed
            if kind == "bed":
                ws = [5.0] if (first and inner >= 5) else ([3.0] if inner >= 3 and name not in used_edges else [])
                if not first and len(placed) >= 2:
                    ws = []
            elif kind == "owner":
                ws = ([3.0, 3.0] if inner >= 10 else [5.0] if inner >= 5 else [3.0] if inner >= 3 else []) if first \
                    else ([3.0] if inner >= 3 and len(placed) < 3 else [])
            elif kind == "living":
                if first:
                    ws = [5.0, 5.0] if inner >= 14 else [6.0] if inner >= 6 else [3.0] if inner >= 3 else []
                else:
                    ws = [5.0] if inner >= 6 and len(placed) < 4 else [3.0] if inner >= 3 and len(placed) < 4 else []
            elif kind == "kitchen":
                ws = [4.0] if first and inner >= 4 else []
            elif kind == "bath":
                ws = [3.0] if first and inner >= 3 else []
            elif kind == "powder":
                ws = [2.0] if first and inner >= 2 else []
            else:
                ws = []
            if not ws:
                continue
            n = len(ws)
            for i, w in enumerate(ws):
                ctr = x0 + L * (i + 0.5) / n
                a, b = ctr - w / 2, ctr + w / 2
                cw = c + s * EXT_T / 2
                placed.append({"kind": "window", "ori": ori, "c": cw, "a": a, "b": b, "t": EXT_T, "hinge": None,
                               "s": s, "ext": True, "normal": normal_name(ori, s), "room": rid, "rtype": r0.type,
                               "win": kind, "level": lv.n, "edge": c, "sill": WINDOW_SILL[kind]})
            used_edges.add(name)
        ops += placed
        done.add(rid)
    return ops


def opening_box(o):
    a, b, c, t = o["a"], o["b"], o["c"], o["t"]
    return box(a, c - t / 2 - 0.05, b, c + t / 2 + 0.05) if o["ori"] == "h" else box(c - t / 2 - 0.05, a, c + t / 2 + 0.05, b)


# ---------------------------------------------------------------- walls
def walls(lv):
    env = lv.env
    ring = env.difference(env.buffer(-EXT_T, join_style=2))
    parts = [ring]
    rs = lv.indoor
    for i, a in enumerate(rs):
        for b in rs[i + 1:]:
            if lv.is_open(a, b):
                continue
            sh = shared(a.rect, b.rect)
            if not sh:
                continue
            ori, c, lo, hi = sh
            t = GAR_T if "uncond" in (a.type, b.type) else INT_T
            seg = LineString([(lo, c), (hi, c)] if ori == "h" else [(c, lo), (c, hi)])
            parts.append(seg.buffer(t / 2, cap_style=3, join_style=2))
    return unary_union(parts).intersection(env)


# ---------------------------------------------------------------- fixtures
class Frame:
    """Local frame on a rect: u runs along `wall`, v runs away from it into the room."""

    def __init__(self, rect, wall, flip=False):
        self.rect, self.wall, self.flip = rect, wall, flip
        x0, y0, x1, y1 = rect
        self.Lu, self.Lv = ((x1 - x0), (y1 - y0)) if wall in ("front", "rear") else ((y1 - y0), (x1 - x0))

    def pt(self, u, v):
        x0, y0, x1, y1 = self.rect
        if self.flip:
            u = self.Lu - u
        return {"front": (x0 + u, y0 + v), "rear": (x1 - u, y1 - v),
                "left": (x0 + v, y1 - u), "right": (x1 - v, y0 + u)}[self.wall]

    def box(self, u0, v0, u1, v1):
        (ax, ay), (bx, by) = self.pt(u0, v0), self.pt(u1, v1)
        return (min(ax, bx), min(ay, by), max(ax, bx), max(ay, by))


class Fixtures:
    def __init__(self, msp, ox, oy):
        self.msp, self.ox, self.oy = msp, ox, oy
        self.L = {"layer": "A-FIXT"}

    def P(self, x, y):
        return P(self.ox + x, self.oy + y)

    def rect(self, r):
        x0, y0, x1, y1 = r
        self.msp.add_lwpolyline(rect_pts((self.ox + x0, self.oy + y0, self.ox + x1, self.oy + y1)), close=True,
                                dxfattribs=self.L)

    def rrect(self, r, rad):
        x0, y0, x1, y1 = r
        self.msp.add_lwpolyline(rounded((self.ox + x0, self.oy + y0, self.ox + x1, self.oy + y1), rad),
                                format="xyb", close=True, dxfattribs=self.L)

    def ell(self, cx, cy, rx, ry):
        major = (rx * FT, 0, 0) if rx >= ry else (0, ry * FT, 0)
        self.msp.add_ellipse(self.P(cx, cy), major_axis=major, ratio=min(rx, ry) / max(rx, ry), dxfattribs=self.L)

    def circ(self, cx, cy, r):
        self.msp.add_circle(self.P(cx, cy), r * FT, dxfattribs=self.L)

    def line(self, a, b, **kw):
        self.msp.add_line(self.P(*a), self.P(*b), dxfattribs={**self.L, **kw})

    def dashed(self, a, b):
        self.line(a, b, linetype="DASHED", ltscale=0.25)

    # composite fixtures, all in a Frame
    def toilet(self, f, u, v_wall):
        """Toilet against a wall: tank at the wall (v), bowl into the room, centered at u."""
        self.rect(f.box(u - 0.6, v_wall, u + 0.6, v_wall + 0.67))
        cx, cy = f.pt(u, v_wall + 0.67 + 0.75)
        horiz = f.wall in ("front", "rear")
        self.ell(cx, cy, 0.6 if horiz else 0.75, 0.75 if horiz else 0.6)

    def sink(self, f, u, v_wall, rx=0.6, ry=0.42):
        cx, cy = f.pt(u, v_wall + 0.95)
        horiz = f.wall in ("front", "rear")
        self.ell(cx, cy, rx if horiz else ry, ry if horiz else rx)

    def tub(self, f, u0, u1, v0, v1):
        self.rect(f.box(u0, v0, u1, v1))
        x0, y0, x1, y1 = f.box(u0 + 0.25, v0 + 0.25, u1 - 0.25, v1 - 0.25)
        self.rrect((x0, y0, x1, y1), 0.45)
        cx, cy = f.pt(u1 - 0.55, (v0 + v1) / 2)
        self.circ(cx, cy, 0.1)

    def shower(self, f, u0, u1, v0, v1):
        self.rect(f.box(u0, v0, u1, v1))
        cx, cy = f.pt((u0 + u1) / 2, (v0 + v1) / 2)
        self.circ(cx, cy, 0.12)
        a, b = f.pt(u0, v0), f.pt(u1, v1)
        self.line(a, b)


def inset(lv, r, name):
    ori, c, lo, hi = edge_of(r.rect, name)
    ext = any(p[1] - p[0] > 0.5 for p in lv.exterior_parts(r, ori, c, lo, hi))
    return EXT_T + 0.02 if ext else INT_T / 2 + 0.02


def door_side(r, ops):
    """Edge names of room r that carry a door (by midpoint)."""
    out = []
    for o in ops:
        if o["kind"] == "window":
            continue
        x0, y0, x1, y1 = r.rect
        if o["ori"] == "h":
            if abs(o["edge"] - y0) < 1e-3 and x0 - 1e-3 <= o["a"] <= x1:
                out.append(("front", (o["a"] + o["b"]) / 2))
            elif abs(o["edge"] - y1) < 1e-3 and x0 - 1e-3 <= o["a"] <= x1:
                out.append(("rear", (o["a"] + o["b"]) / 2))
        else:
            if abs(o["edge"] - x0) < 1e-3 and y0 - 1e-3 <= o["a"] <= y1:
                out.append(("left", (o["a"] + o["b"]) / 2))
            elif abs(o["edge"] - x1) < 1e-3 and y0 - 1e-3 <= o["a"] <= y1:
                out.append(("right", (o["a"] + o["b"]) / 2))
    return out


OPP = {"front": "rear", "rear": "front", "left": "right", "right": "left"}


def bath_frame(lv, r, ops):
    """Tub/shower wall: the short wall farthest from the door. Returns Frame anchored on that wall,
    with u=0 on the long wall that carries the toilet and vanity."""
    x0, y0, x1, y1 = r.rect
    w, d = x1 - x0, y1 - y0
    shorts = ("left", "right") if w >= d else ("front", "rear")
    doors = door_side(r, ops)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2

    def dist(name):
        if not doors:
            return 0
        pts = {"left": (x0, cy), "right": (x1, cy), "front": (cx, y0), "rear": (cx, y1)}[name]
        best = 0
        for side, m in doors:
            p = {"left": (x0, m), "right": (x1, m), "front": (m, y0), "rear": (m, y1)}[side]
            best = max(best, -math.dist(p, pts))
        return best
    wall = min(shorts, key=dist)
    f = Frame(r.rect, wall)
    # put u=0 on the long wall that has no door
    door_walls = {s for s, _ in doors}
    longs = ("front", "rear") if wall in ("left", "right") else ("left", "right")
    # which long wall is at u=0 for this frame?
    u0_wall = {"front": "left", "rear": "right", "left": "rear", "right": "front"}[wall]
    if u0_wall in door_walls and OPP[u0_wall] not in door_walls:
        f = Frame(r.rect, wall, flip=True)
        u0_wall = OPP[u0_wall]
    return f, u0_wall


def draw_fixtures(msp, lv, ops, ox, oy):
    fx = Fixtures(msp, ox, oy)
    tags = {}
    for rid, pieces in lv.by_id.items():
        r = max(pieces, key=area)
        kind = r.fx
        if not kind:
            continue
        x0, y0, x1, y1 = r.rect
        w, d = x1 - x0, y1 - y0
        if kind == "kitchen":
            wall = r.fxo or "left"
            f = Frame(r.rect, wall)
            iv = inset(lv, r, wall)
            iu0 = inset(lv, r, {"front": "left", "rear": "right", "left": "rear", "right": "front"}[wall])
            iu1 = inset(lv, r, {"front": "right", "rear": "left", "left": "front", "right": "rear"}[wall])
            u0, u1 = iu0, f.Lu - iu1
            fx.rect(f.box(u0, iv, u1, iv + 2.0))                       # base cabinets
            fx.rect(f.box(u0, iv, u0 + 2.6, iv + 2.5))                 # refrigerator
            a, b = f.pt(u0, iv + 2.5), f.pt(u0 + 2.6, iv)
            fx.line(a, b)
            mid = (u0 + u1) / 2 + 0.8
            for du in (-0.8, 0.8):                                     # double sink
                bx = f.box(mid + du - 0.7, iv + 0.25, mid + du + 0.7, iv + 1.6)
                fx.rrect(bx, 0.2)
            rng = min(u1 - 1.6, mid + 3.4)                             # range
            for du in (-0.45, 0.45):
                for dv in (0.55, 1.45):
                    cx, cy = f.pt(rng + du, iv + dv)
                    fx.circ(cx, cy, 0.28)
            if f.Lv >= 10.5 and f.Lu >= 10:
                il = min(8.0, (u1 - u0) * 0.5)
                ic = (u0 + u1) / 2 + 0.8
                iv0 = iv + 2.0 + 3.75
                fx.rect(f.box(ic - il / 2, iv0, ic + il / 2, iv0 + 3.0))  # island
                tags[rid] = f.pt((u0 + u1) / 2, min(f.Lv - 1.8, iv0 + 3.0 + 2.2))
            else:
                tags[rid] = f.pt((u0 + u1) / 2, iv + 2.0 + (f.Lv - iv - 2.0) / 2)
        elif kind == "kitchenette":
            wall = r.fxo or "rear"
            f = Frame(r.rect, wall)
            iv = inset(lv, r, wall)
            L = min(9.0, f.Lu - 2)
            u0 = (f.Lu - L) / 2
            fx.rect(f.box(u0, iv, u0 + L, iv + 2.0))
            fx.rect(f.box(u0, iv, u0 + 2.3, iv + 2.3))
            fx.rrect(f.box(u0 + L / 2 - 0.7, iv + 0.25, u0 + L / 2 + 0.7, iv + 1.6), 0.2)
            for du in (-0.45, 0.45):
                for dv in (0.55, 1.45):
                    cx, cy = f.pt(u0 + L - 1.4 + du, iv + dv)
                    fx.circ(cx, cy, 0.25)
        elif kind == "bath":
            f, _ = bath_frame(lv, r, ops)
            iv = inset(lv, r, f.wall)
            iu = 0.2
            Ls = f.Lu
            if Ls >= 5.2:
                tw = 5.0 if Ls < 6.4 else min(5.5, Ls - 0.6)
                fx.tub(f, iu, iu + tw, iv, iv + 2.5)
                vt = iv + 2.5
            else:
                fx.shower(f, iu, Ls - iu, iv, iv + 3.2)
                vt = iv + 3.2
            tc = vt + 1.35  # toilet against the u=0 long wall, then the vanity
            draw_side_toilet(fx, f, iu, tc)
            van = min(4.0, f.Lv - tc - 1.2 - 0.5)
            if van >= 2.0:
                fx.rect(f.box(iu, tc + 1.2, iu + 1.75, tc + 1.2 + van))
                cx, cy = f.pt(iu + 0.85, tc + 1.2 + van / 2)
                horiz = f.wall in ("front", "rear")
                fx.ell(cx, cy, 0.4 if horiz else 0.55, 0.55 if horiz else 0.4)
            tags[rid] = f.pt(min(Ls - 0.6, (iu + 2.0 + Ls) / 2), vt + (f.Lv - vt) * 0.55)
        elif kind == "ownbath":
            f, _ = bath_frame(lv, r, ops)
            iv = inset(lv, r, f.wall)
            iu = 0.2
            Ls = f.Lu
            sw = min(4.0, Ls / 2 - 0.3)
            fx.shower(f, Ls - iu - sw, Ls - iu, iv, iv + 4.0)        # shower in the far corner
            if f.Lv >= 10 and Ls >= 8:
                fx.rrect(f.box(iu + 0.3, iv + 0.3, iu + 2.8, iv + 5.6), 1.0)  # soaking tub
                tub_v = iv + 5.9
            else:
                tub_v = iv
            tc = max(tub_v, iv) + 1.35
            draw_side_toilet(fx, f, iu, tc if tub_v > iv else iv + 1.35, side=0)
            van_v0 = max(iv + 4.4, (tc if tub_v > iv else iv + 1.35) + 1.3)
            van = min(6.0, f.Lv - van_v0 - 0.8)
            if van >= 3.0:
                vu0 = Ls - iu - 1.9
                fx.rect(f.box(vu0, van_v0, Ls - iu, van_v0 + van))
                for k in ((0.28, 0.72) if van >= 5 else (0.5,)):
                    cx, cy = f.pt(vu0 + 0.95, van_v0 + van * k)
                    horiz = f.wall in ("front", "rear")
                    fx.ell(cx, cy, 0.4 if horiz else 0.55, 0.55 if horiz else 0.4)
            tags[rid] = f.pt(Ls * 0.45, iv + 4.0 + (f.Lv - iv - 4.0) * 0.5)
        elif kind == "powder":
            f, _ = bath_frame(lv, r, ops)
            iv = inset(lv, r, f.wall)
            draw_side_toilet(fx, f, 0.2, iv + 1.0)
            cx, cy = f.pt(0.2 + 0.85, min(f.Lv - 1.2, iv + 3.4))
            fx.ell(cx, cy, 0.5, 0.5)
            tags[rid] = f.pt(f.Lu * 0.62, f.Lv * 0.55)
        elif kind == "laundry":
            f, _ = bath_frame(lv, r, ops)
            iv = inset(lv, r, f.wall)
            u0 = 0.2 if f.Lu >= 5.4 else 0.1
            for k in range(2):
                b = f.box(u0 + k * 2.6, iv, u0 + k * 2.6 + 2.5, iv + 2.5)
                fx.rect(b)
                if k == 0:
                    cx, cy = f.pt(u0 + 1.25, iv + 1.25)
                    fx.circ(cx, cy, 0.85)
            tags[rid] = f.pt(f.Lu / 2, iv + 2.5 + (f.Lv - iv - 2.5) / 2)
        elif kind in ("wic", "closet", "linen", "pantry"):
            long_h = w >= d
            if kind == "closet" or min(w, d) < 3.6:
                if long_h:
                    fx.line((x0 + 0.3, (y0 + y1) / 2 + 0.4), (x1 - 0.3, (y0 + y1) / 2 + 0.4))
                    fx.dashed((x0 + 0.3, (y0 + y1) / 2 - 0.15), (x1 - 0.3, (y0 + y1) / 2 - 0.15))
                else:
                    fx.line(((x0 + x1) / 2 + 0.4, y0 + 0.3), ((x0 + x1) / 2 + 0.4, y1 - 0.3))
                    fx.dashed(((x0 + x1) / 2 - 0.15, y0 + 0.3), ((x0 + x1) / 2 - 0.15, y1 - 0.3))
            else:
                dd = 1.5 if kind in ("linen", "pantry") else 2.0
                walls_ = ("front", "rear") if long_h else ("left", "right")
                for wn in walls_:
                    f = Frame(r.rect, wn)
                    iv = inset(lv, r, wn)
                    fx.line(f.pt(0.3, iv + dd), f.pt(f.Lu - 0.3, iv + dd))
                    if kind == "wic":
                        fx.dashed(f.pt(0.3, iv + dd * 0.55), f.pt(f.Lu - 0.3, iv + dd * 0.55))
        elif kind == "drop":
            f = Frame(r.rect, "front")
            iv = inset(lv, r, "front")
            fx.rect(f.box(0.6, iv, min(f.Lu - 0.6, 6.6), iv + 1.5))
        elif kind == "garage":
            iv = inset(lv, r, "rear")
            fx.circ(x0 + 1.6, y1 - iv - 1.2, 1.0)  # water heater
        elif kind in ("stair_up", "stair_dn"):
            draw_stair(fx, r, kind == "stair_up")
    return tags


def draw_side_toilet(fx, f, u_wall, v_center, side=0):
    """Toilet with its tank on the u=0 long wall of frame f, centered at v_center."""
    a = f.box(u_wall, v_center - 0.6, u_wall + 0.67, v_center + 0.6)
    fx.rect(a)
    cx, cy = f.pt(u_wall + 0.67 + 0.75, v_center)
    horiz = f.wall in ("front", "rear")  # u runs along x
    fx.ell(cx, cy, 0.75 if horiz else 0.6, 0.6 if horiz else 0.75)


def draw_stair(fx, r, up):
    x0, y0, x1, y1 = r.rect
    long_y = (y1 - y0) >= (x1 - x0)
    tread = 10 / 12
    if long_y:
        n = int((y1 - y0 - 0.2) / tread)
        brk = n * 0.6 if up else n + 1
        for i in range(1, n + 1):
            y = y0 + i * tread
            if up and i > brk:
                fx.dashed((x0 + 0.17, y), (x1 - 0.17, y))
            else:
                fx.line((x0 + 0.17, y), (x1 - 0.17, y))
        xm = (x0 + x1) / 2
        ya, yb = (y0 + 0.6, y1 - 0.6) if up else (y1 - 0.6, y0 + 0.6)
        fx.line((xm, ya), (xm, yb))
        sgn = 1 if yb > ya else -1
        fx.line((xm, yb), (xm - 0.35, yb - sgn * 0.6))
        fx.line((xm, yb), (xm + 0.35, yb - sgn * 0.6))
        if up:
            yb_ = y0 + brk * tread
            fx.line((x0 + 0.17, yb_ - 0.5), (x1 - 0.17, yb_ + 0.6))
        text(fx.msp, "UP" if up else "DN", P(fx.ox + xm + 0.4, fx.oy + ya + (0.3 if up else -0.9)), H_NOTE,
             layer="A-ANNO-TEXT")
        if not up:  # rail on the open side
            fx.line((x1 - 0.17, y0 + 0.2), (x1 - 0.17, y1 - 0.2))
    else:
        n = int((x1 - x0 - 0.2) / tread)
        for i in range(1, n + 1):
            x = x0 + i * tread
            fx.line((x, y0 + 0.17), (x, y1 - 0.17))


# ---------------------------------------------------------------- drawing
def draw_openings(msp, ops, ox, oy):
    def Q(x, y):
        return P(ox + x, oy + y)
    for o in ops:
        kind, ori, c, a, b, t, s = o["kind"], o["ori"], o["c"], o["a"], o["b"], o["t"], o["s"]
        w = b - a

        def seg(lo, hi, off, layer, **kw):
            p0, p1 = ((lo, c + off), (hi, c + off)) if ori == "h" else ((c + off, lo), (c + off, hi))
            msp.add_line(Q(*p0), Q(*p1), dxfattribs={"layer": layer, **kw})
        if kind in ("door", "ext"):
            hinge = o["hinge"]
            other = b if abs(hinge - a) < 1e-3 else a
            face = c + s * t / 2
            if ori == "h":
                leaf_end, jamb, ctr = (hinge, face + s * w), (other, face), (hinge, face)
            else:
                leaf_end, jamb, ctr = (face + s * w, hinge), (face, other), (face, hinge)
            msp.add_line(Q(*ctr), Q(*leaf_end), dxfattribs={"layer": "A-DOOR"})
            a1 = math.degrees(math.atan2(leaf_end[1] - ctr[1], leaf_end[0] - ctr[0]))
            a2 = math.degrees(math.atan2(jamb[1] - ctr[1], jamb[0] - ctr[0]))
            start, end = (a1, a2) if round((a2 - a1) % 360) == 90 else (a2, a1)
            msp.add_arc(Q(*ctr), w * FT, start, end, dxfattribs={"layer": "A-DOOR"})
        elif kind == "window":
            for d in (-t / 2, t / 2, 0):
                seg(a, b, d, "A-GLAZ")
        elif kind == "slider":
            for d in (-t / 2, t / 2):
                seg(a, b, d, "A-GLAZ")
            mid = (a + b) / 2
            seg(a, mid + 0.25, -0.06, "A-GLAZ")
            seg(mid - 0.25, b, 0.06, "A-GLAZ")
        elif kind == "bypass":
            mid = (a + b) / 2
            seg(a, mid + 0.2, -0.05, "A-DOOR")
            seg(mid - 0.2, b, 0.05, "A-DOOR")
        elif kind == "ohd":
            for d in (-t / 2, t / 2):
                seg(a, b, d, "A-DOOR")
            seg(a, b, s * 7.25, "A-DOOR", linetype="DASHED", ltscale=0.25)


def draw_level(msp, lay, n, ox=0.0, oy=0.0, title=None):
    lv = Level(lay, n)
    ops = resolve_doors(lv)
    ops += auto_windows(lv, ops)
    wall = walls(lv).difference(unary_union([opening_box(o) for o in ops if o["kind"] != "bypass" or True]))
    add_region(msp, wall, "A-WALL-PATT", outline_layer="A-WALL", ox=ox, oy=oy)
    draw_openings(msp, ops, ox, oy)
    tags = draw_fixtures(msp, lv, ops, ox, oy)

    # porch / patio outlines and slab edges
    if n == 1 and lay.patio:
        msp.add_lwpolyline(rect_pts(shift(lay.patio, ox, oy)), close=True,
                           dxfattribs={"layer": "A-WALL", "linetype": "DASHED", "ltscale": 0.4, "lineweight": 13})
        px0, py0, px1, py1 = lay.patio
        ext = (px0 - 6, py0, px0, py1) if lay.notes.get("swing") == "R" else (px1, py0, px1 + 6, py1)
        msp.add_lwpolyline(rect_pts(shift(ext, ox, oy)), close=True,
                           dxfattribs={"layer": "OPT-PATIO-EXT", "linetype": "DASHED", "ltscale": 0.4})
        text(msp, "OPT: EXTENDED PATIO +6'", P(ox + (ext[0] + ext[2]) / 2, oy + (py0 + py1) / 2), H_NOTE,
             TA.MIDDLE_CENTER, layer="OPT-PATIO-EXT")
    if n == 2:  # first floor roof below, where it extends past the second floor
        l1 = unary_union([box(*r.rect) for r in lay.levels[1] if r.type != "outdoor"])
        below = l1.difference(lv.env.buffer(0.01))
        if below.area > 20:
            outline(msp, below, "A-ROOF-OTLN", ox, oy, linetype="DASHED", ltscale=0.4)
            c = below.representative_point()
            text(msp, "ROOF BELOW", P(ox + c.x, oy + c.y), H_NOTE, TA.MIDDLE_CENTER, color=8, layer="A-ANNO-TEXT")

    # areas + tags
    rooms_meta = {}
    heated = 0.0
    for r in lv.rooms:
        a = area(r)
        pl = msp.add_lwpolyline(rect_pts(shift(r.rect, ox, oy)), close=True, dxfattribs={"layer": "A-AREA"})
        pl.set_xdata("PLANLIB", [(1000, r.id), (1000, r.type), (1040, float(round(a, 2))), (1070, n)])
        if r.type in HEATED:
            heated += a
        m = rooms_meta.setdefault(r.id, {"id": r.id, "name": r.name or room_name(r.label), "type": r.type,
                                         "level": n, "w_ft": 0, "d_ft": 0, "area_sf": 0.0, "_big": 0})
        m["area_sf"] += a
        if a > m["_big"]:
            m["_big"] = a
            m["w_ft"] = round(r.rect[2] - r.rect[0], 2)
            m["d_ft"] = round(r.rect[3] - r.rect[1], 2)
    if n == 1 and lay.patio:
        x0, y0, x1, y1 = lay.patio
        rooms_meta["patio"] = {"id": "patio", "name": "Covered Patio", "type": "uncond", "level": 1,
                               "w_ft": x1 - x0, "d_ft": y1 - y0, "area_sf": (x1 - x0) * (y1 - y0), "_big": 0}
        tag(msp, "COVERED PATIO", f"{feet_in(x1 - x0)} x {feet_in(y1 - y0)}", ((x0 + x1) / 2, (y0 + y1) / 2), ox, oy,
            (x1 - x0) * (y1 - y0), small=False)
    for rid, pieces in lv.by_id.items():
        r = max(pieces, key=area)
        if not r.tag:
            continue
        x0, y0, x1, y1 = r.rect
        at = tags.get(rid, ((x0 + x1) / 2, (y0 + y1) / 2))
        size = f"{feet_in(x1 - x0)} x {feet_in(y1 - y0)}" if r.size else ""
        tot = sum(area(p) for p in pieces)
        small = tot < 75 or min(x1 - x0, y1 - y0) < 6
        tag(msp, r.label, size, at, ox, oy, tot, small)
    for m in rooms_meta.values():
        m.pop("_big")
        m["area_sf"] = round(m["area_sf"], 1)
        if m["type"] == "outdoor":
            m["type"] = "uncond"

    # dimensions
    dims(msp, lv, ox, oy)
    if title:
        drawing_title(msp, title, f"{round(heated):,} SF HEATED", ox, oy - 11.5, "A-ANNO-TEXT", width=max(30, lay.W))
    return {"openings": ops, "rooms": list(rooms_meta.values()), "heated": heated, "env": lv.env}


def room_name(label):
    return " ".join(w.capitalize() for w in label.split())


def shift(r, ox, oy):
    return (r[0] + ox, r[1] + oy, r[2] + ox, r[3] + oy)


def tag(msp, name, size, at, ox, oy, a, small):
    ref = msp.add_blockref("ROOM_TAG", P(ox + at[0], oy + at[1]), dxfattribs={"layer": "A-ROOM-TAG"})
    ref.add_auto_attribs({"NAME": name, "SIZE": size, "AREA": f"{round(a)} SF"})
    for att in ref.attribs:
        att.dxf.width = TEXT_W
        if att.dxf.tag == "SIZE":
            att.dxf.color = 8
        elif att.dxf.tag == "NAME" and small:
            att.dxf.height = H_NOTE


def dims(msp, lv, ox, oy):
    W = lv.lay.W
    x0e, y0e, x1e, y1e = lv.env.bounds
    dim = {"layer": "A-ANNO-DIMS"}

    def ldim(base, p1, p2, angle=0):
        span = abs((p2[1] - p1[1]) if angle == 90 else (p2[0] - p1[0]))
        if span < 0.9:
            return
        msp.add_linear_dim(base=P(ox + base[0], oy + base[1]), p1=P(ox + p1[0], oy + p1[1]),
                           p2=P(ox + p2[0], oy + p2[1]), angle=angle, text=feet_in(span),
                           dimstyle="PLAN-DIM", dxfattribs=dim).render()

    def breaks(edge):
        pts = set()
        for r in lv.rooms:
            x0, y0, x1, y1 = r.rect
            if edge == "front" and abs(y0) < 1e-3:
                pts |= {x0, x1}
            elif edge == "left" and abs(x0) < 1e-3:
                pts |= {y0, y1}
            elif edge == "right" and abs(x1 - W) < 1e-3:
                pts |= {y0, y1}
        return sorted(pts)
    xs = breaks("front")
    for a, b in zip(xs, xs[1:]):
        ldim((0, -4), (a, 0), (b, 0))
    ldim((0, -7.5), (x0e, 0), (x1e, 0))
    ys = breaks("left")
    for a, b in zip(ys, ys[1:]):
        ldim((-4, 0), (0, a), (0, b), 90)
    ldim((-7.5, 0), (0, y0e), (0, y1e), 90)
    ys = breaks("right")
    for a, b in zip(ys, ys[1:]):
        ldim((W + 4, 0), (W, a), (W, b), 90)
