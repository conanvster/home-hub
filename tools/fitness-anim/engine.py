"""Рушій анімацій вправ «Форми»: фігурка з відрізків, ключові пози → GIF.

Поза — словник кутів (градуси, 0 = вправо, 90 = вгору; усі кути абсолютні):
  t        — тулуб, напрям від таза до плечей
  h        — голова (за замовчуванням = t)
  c        — вигин спини (px, + = спина горбом угору відносно напрямку тулуба)
  a1n a2n  — ближня рука: плече, передпліччя;  a1f a2f — дальня рука
  l1n l2n  — ближня нога: стегно, гомілка;     l1f l2f — дальня нога
  fn ff    — стопи (за замовчуванням 0 — носок уперед)
  hip      — (x, y) таза; потім фігуру можна зсунути:
  pin      — ("точка", x, y) або ("точка", x, None) — поставити точку фігури в місце
  ground   — True: найнижча точка стає на підлогу (за замовчуванням, якщо немає pin)
  solve    — {"param": "t", "point": "toen", "y": GROUND, "lo": 0, "hi": 60}: підібрати
             параметр, щоб точка опинилась на висоті y (наприклад, носки на підлозі в планці)
Значення можуть бути функціями від пози: lambda p: p["t"] + 180 — тіло однією лінією.
"""
import math
from PIL import Image, ImageDraw, ImageFont

W, H, SS = 320, 240, 2           # розмір і суперсемплінг для згладжування
GROUND = 206
BG = (17, 24, 39)
NEAR = (229, 231, 235)
FAR = (107, 114, 128)
HL = (245, 158, 11)              # робочі м'язи
PROP = (75, 85, 99)
TEXT = (209, 213, 219)
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"

L = {"torso": 62, "neck": 9, "head": 11, "ua": 30, "fa": 28, "th": 37, "sh": 36, "ft": 12}

K = 1.0                          # масштаб фігурки (для вправ з руками над головою)

BASE = dict(t=90, h=None, c=0, nk=1.0, a1n=-90, a2n=-90, a1f=-90, a2f=-90,
            l1n=-90, l2n=-90, l1f=-90, l2f=-90, fn=0, ff=0, hip=(160, 120))


def _v(ang, ln):
    r = math.radians(ang)
    return ln * math.cos(r), -ln * math.sin(r)


def resolve(p):
    q = dict(BASE)
    q.update(p)
    for _ in range(3):                      # функції можуть залежати від інших значень
        for k, v in list(q.items()):
            if callable(v) and k not in ("solve",):
                try:
                    q[k] = v(q)
                except Exception:
                    pass
    if q["h"] is None:
        q["h"] = q["t"]
    return q


def skeleton(q):
    hx, hy = q["hip"]
    pts = {"hip": (hx, hy)}
    dx, dy = _v(q["t"], L["torso"] * K)
    sh = (hx + dx, hy + dy)
    pts["sh"] = sh
    # середина спини з вигином (для «кішки-корови»)
    mx, my = hx + dx / 2, hy + dy / 2
    nx, ny = _v(q["t"] + 90, q["c"])
    pts["mid"] = (mx + nx, my + ny)
    hx2, hy2 = _v(q["h"], (L["neck"] * K + L["head"] * K) * q.get("nk", 1.0))   # nk < 1 — голова «до грудей» (вид спереду)
    pts["head"] = (sh[0] + hx2, sh[1] + hy2)
    for s in ("n", "f"):
        e = _v(q["a1" + s], L["ua"] * K); el = (sh[0] + e[0], sh[1] + e[1])
        f = _v(q["a2" + s], L["fa"] * K); hd = (el[0] + f[0], el[1] + f[1])
        pts["elbow" + s], pts["hand" + s] = el, hd
        k = _v(q["l1" + s], L["th"] * K); kn = (hx + k[0], hy + k[1])
        g = _v(q["l2" + s], L["sh"] * K); an = (kn[0] + g[0], kn[1] + g[1])
        ft = _v(q["f" + s], L["ft"] * K); toe = (an[0] + ft[0], an[1] + ft[1])
        heel = _v(q["f" + s] + 180, 3)
        pts["knee" + s], pts["ankle" + s], pts["toe" + s] = kn, an, toe
        pts["heel" + s] = (an[0] + heel[0], an[1] + heel[1])
    # «ikn»/«ikf»: кисть тримається точки (наприклад, «kneen» — руки на колінах); лікоть — назад
    for s in ("n", "f"):
        tgt = q.get("ik" + s)
        if not tgt:
            continue
        tx, ty = pts[tgt]; ty -= 4
        a, b = L["ua"] * K, L["fa"] * K
        dx, dy = tx - sh[0], ty - sh[1]
        dist = max(1e-3, min(math.hypot(dx, dy), a + b - 0.5))
        base = math.atan2(dy, dx)
        cosA = max(-1, min(1, (a * a + dist * dist - b * b) / (2 * a * dist)))
        ang = base - math.acos(cosA)          # лікоть убік від напрямку погляду (назад/вгору)
        el = (sh[0] + a * math.cos(ang), sh[1] + a * math.sin(ang))
        pts["elbow" + s] = el
        pts["hand" + s] = (sh[0] + dist * math.cos(base), sh[1] + dist * math.sin(base))
    return pts


def _shift(pts, dx, dy):
    return {k: (x + dx, y + dy) for k, (x, y) in pts.items()}


def place(q):
    pts = skeleton(q)
    pin = q.get("pin")
    if pin:
        name, x, y = pin
        px, py = pts[name]
        pts = _shift(pts, 0 if x is None else x - px, 0 if y is None else y - py)
    if q.get("ground", not pin or (pin and pin[2] is None)):
        low = max(y for k, (x, y) in pts.items() if k not in ("head",))
        low = max(low, pts["head"][1] + L["head"] * K)
        pts = _shift(pts, 0, GROUND - low)
    if q.get("lift"):
        pts = _shift(pts, 0, -q["lift"])
    return pts


def solve(p):
    s = p.get("solve")
    if not s:
        return resolve(p)
    lo, hi = s["lo"], s["hi"]
    def err(v):
        q = resolve({**p, s["param"]: v})
        q.pop("ground", None)
        pts = place({**q, "ground": False})
        return pts[s["point"]][1] - s["y"]
    elo = err(lo)
    for _ in range(40):
        mid = (lo + hi) / 2
        em = err(mid)
        if (em > 0) == (elo > 0):
            lo, elo = mid, em
        else:
            hi = mid
    q = resolve({**p, s["param"]: (lo + hi) / 2})
    q["ground"] = False
    return q


def _lerp_ang(a, b, u):
    d = (b - a + 180) % 360 - 180
    return a + d * u


def interp(p0, p1, u):
    u = 0.5 - 0.5 * math.cos(math.pi * u)            # плавно на початку й у кінці
    q = dict(p1)
    for k in ("t", "h", "a1n", "a2n", "a1f", "a2f", "l1n", "l2n", "l1f", "l2f", "fn", "ff"):
        q[k] = _lerp_ang(p0[k], p1[k], u)
    q["c"] = p0["c"] + (p1["c"] - p0["c"]) * u
    q["nk"] = p0.get("nk", 1.0) + (p1.get("nk", 1.0) - p0.get("nk", 1.0)) * u
    return q


def interp_pts(a, b, u):
    u = 0.5 - 0.5 * math.cos(math.pi * u)
    return {k: (a[k][0] + (b[k][0] - a[k][0]) * u, a[k][1] + (b[k][1] - a[k][1]) * u) for k in a}


SEG = {  # назва групи → відрізки
    "arms": [("sh", "elbown"), ("elbown", "handn"), ("sh", "elbowf"), ("elbowf", "handf")],
    "armn": [("sh", "elbown"), ("elbown", "handn")], "armf": [("sh", "elbowf"), ("elbowf", "handf")],
    "legs": [("hip", "kneen"), ("kneen", "anklen"), ("hip", "kneef"), ("kneef", "anklef")],
    "legn": [("hip", "kneen"), ("kneen", "anklen")], "legf": [("hip", "kneef"), ("kneef", "anklef")],
    "thighs": [("hip", "kneen"), ("hip", "kneef")], "thighn": [("hip", "kneen")], "thighf": [("hip", "kneef")],
    "calves": [("kneen", "anklen"), ("kneef", "anklef")],
    "torso": [("hip", "mid"), ("mid", "sh")], "core": [("hip", "mid"), ("mid", "sh")],
    "glutes": [("hip", "mid")], "back": [("hip", "mid"), ("mid", "sh")],
}


def draw_figure(d, pts, hl=(), z=SS, front=False):
    hlset = set()
    for g in hl:
        hlset.update(SEG.get(g, []))
    w = 7 * z
    def seg(a, b, col):
        col = HL if (a, b) in hlset else col
        A = (pts[a][0] * z, pts[a][1] * z); B = (pts[b][0] * z, pts[b][1] * z)
        d.line([A, B], fill=col, width=w)
        for P in (A, B):
            d.ellipse([P[0] - w / 2, P[1] - w / 2, P[0] + w / 2, P[1] + w / 2], fill=col)
    for a, b in [("hip", "kneef"), ("kneef", "anklef"), ("anklef", "toef"), ("heelf", "anklef"),
                 ("sh", "elbowf"), ("elbowf", "handf")]:
        seg(a, b, NEAR if front else FAR)
    # спина — плавна крива через «mid» (квадратична Безьє)
    (hx0, hy0), (sx0, sy0), (mx0, my0) = pts["hip"], pts["sh"], pts["mid"]
    cx, cy = 2 * mx0 - (hx0 + sx0) / 2, 2 * my0 - (hy0 + sy0) / 2
    spine = [((1 - u) ** 2 * hx0 + 2 * (1 - u) * u * cx + u * u * sx0,
              (1 - u) ** 2 * hy0 + 2 * (1 - u) * u * cy + u * u * sy0) for u in [i / 10 for i in range(11)]]
    back_hl = ("hip", "mid") in hlset
    for i in range(10):
        col = HL if (back_hl and (i < 5 or ("mid", "sh") in hlset)) else NEAR
        A = (spine[i][0] * z, spine[i][1] * z); B = (spine[i + 1][0] * z, spine[i + 1][1] * z)
        d.line([A, B], fill=col, width=w)
        d.ellipse([A[0] - w / 2, A[1] - w / 2, A[0] + w / 2, A[1] + w / 2], fill=col)
    for a, b in [("hip", "kneen"), ("kneen", "anklen"), ("anklen", "toen"), ("heeln", "anklen")]:
        seg(a, b, NEAR)
    # шия й голова
    hx, hy = pts["head"]
    sx, sy = pts["sh"]
    nx = sx + (hx - sx) * 0.35; ny = sy + (hy - sy) * 0.35
    seg_pts = {"sh": pts["sh"], "neck": (nx, ny)}
    d.line([(sx * z, sy * z), (nx * z, ny * z)], fill=NEAR, width=w)
    r = L["head"] * K * z
    d.ellipse([hx * z - r, hy * z - r, hx * z + r, hy * z + r], fill=NEAR)
    for a, b in [("sh", "elbown"), ("elbown", "handn")]:
        seg(a, b, NEAR)


def render(spec, out):
    """spec: {"keys": [(поза, сек_переходу, сек_утримання, підпис)], "props": fn(d, pts, z),
    "hl": [...], "title": str, "front": bool}"""
    global K
    K = spec.get("scale", 1.0)
    fps = 12
    keys = []
    for k in spec["keys"]:
        pose, tr, hold, cap = (list(k) + [None] * 4)[:4]
        q = solve(pose)
        keys.append((q, place(q), tr or 0.6, hold or 0.0, cap))
    font = ImageFont.truetype(FONT, 13 * SS)
    small = ImageFont.truetype(FONT, 11 * SS)
    frames, durs = [], []
    n = len(keys)
    for i in range(n):
        q1, p1, tr, hold, cap = keys[i]
        q0, p0 = keys[i - 1][0], keys[i - 1][1]
        steps = max(1, round(tr * fps))
        seq = []
        for s in range(steps):
            u = (s + 1) / steps
            qi = interp(q0, q1, u)                     # кути — щоб кінцівки не «тягнулись»
            qi["hip"] = (0, 0)
            sk = skeleton(qi)
            ue = 0.5 - 0.5 * math.cos(math.pi * u)
            hx = p0["hip"][0] + (p1["hip"][0] - p0["hip"][0]) * ue
            hy = p0["hip"][1] + (p1["hip"][1] - p0["hip"][1]) * ue
            seq.append((_shift(sk, hx, hy), cap))
        for j, (pts, c) in enumerate(seq):
            last = j == len(seq) - 1
            frames.append(_frame(spec, pts, c, font, small, i))
            durs.append(int(1000 / fps) + (int(hold * 1000) if last else 0))
    # спільна палітра з кількох кадрів (у першому може не бути помаранчевого)
    strip = Image.new("RGB", (W, H * 4))
    for j, k in enumerate(range(0, len(frames), max(1, len(frames) // 4))):
        if j < 4:
            strip.paste(frames[k], (0, H * j))
    pal = strip.quantize(colors=48, method=Image.Quantize.MEDIANCUT)
    conv = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]
    conv[0].save(out, save_all=True, append_images=conv[1:], duration=durs, loop=0, optimize=True, disposal=1)
    return len(frames), sum(durs)


def _frame(spec, pts, cap, font, small, idx):
    z = SS
    im = Image.new("RGB", (W * z, H * z), BG)
    d = ImageDraw.Draw(im)
    if not spec.get("nofloor"):
        d.line([(10 * z, (GROUND + 4) * z), ((W - 10) * z, (GROUND + 4) * z)], fill=PROP, width=2 * z)
    if spec.get("props"):
        spec["props"](d, pts, z, idx)
    draw_figure(d, pts, spec.get("hl", ()), z, spec.get("front", False))
    if spec.get("after"):
        spec["after"](d, pts, z, idx)
    if spec.get("title"):
        d.text((12 * z, 10 * z), spec["title"], font=small, fill=FAR)
    if cap:
        tw = d.textlength(cap, font=font)
        d.text(((W * z - tw) / 2, (H - 24) * z), cap, font=font, fill=TEXT)
    return im.resize((W, H), Image.LANCZOS)


# ── реквізит ────────────────────────────────────────────────
def rect(d, x0, y0, x1, y1, z, fill=PROP):
    d.rectangle([x0 * z, y0 * z, x1 * z, y1 * z], fill=fill)


def bar(y, x0=60, x1=260):
    return lambda d, pts, z, i: (rect(d, x0, y - 2, x1, y + 2, z), rect(d, x0, y, x0 + 4, GROUND + 4, z),
                                rect(d, x1 - 4, y, x1, GROUND + 4, z))


def wall(x):
    return lambda d, pts, z, i: rect(d, x, 40, x + 8, GROUND + 4, z)


def box(x0, x1, top):
    return lambda d, pts, z, i: rect(d, x0, top, x1, GROUND + 4, z)


def at_hands(kind):
    """Гантелі / гриф у руках, кільце експандера."""
    def f(d, pts, z, i):
        for s in ("n", "f"):
            x, y = pts["hand" + s]
            if kind == "db":
                rect(d, x - 7, y - 4, x + 7, y + 4, z, (156, 163, 175))
            elif kind == "bar" and s == "n":
                r = 14
                d.ellipse([(x - r) * z, (y - r) * z, (x + r) * z, (y + r) * z], outline=(156, 163, 175), width=4 * z)
                d.ellipse([(x - 3) * z, (y - 3) * z, (x + 3) * z, (y + 3) * z], fill=(156, 163, 175))
    return f


def combine(*fs):
    def f(d, pts, z, i):
        for g in fs:
            if g:
                g(d, pts, z, i)
    return f
