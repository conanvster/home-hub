"""Ключові пози вправ «Форми». Фігурка дивиться вправо (вид збоку), якщо не сказано інше."""
from engine import *
import math

STAND = dict(t=90, a1n=-95, a2n=-95, a1f=-85, a2f=-85, l1n=-91, l2n=-91, l1f=-89, l2f=-89)
QUAD = dict(t=20, a1n=-90, a2n=-90, a1f=-88, a2f=-88, l1n=-90, l2n=180, l1f=-88, l2f=180, fn=180, ff=180)
SUP_KNEES = dict(t=180, h=180, a1n=-3, a2n=0, a1f=-2, a2f=0, l1n=50, l2n=-70, l1f=48, l2f=-72)

def P(base, **kw):
    q = dict(base); q.update(kw); return q

EX = {}

EX["cat_cow"] = dict(title="«Кішка-корова»", hl=["back"], keys=[
    (P(QUAD, c=-15, h=55), 1.6, 0.6, "Вдих — прогин, погляд угору"),
    (P(QUAD, c=12, h=-70), 1.8, 0.6, "Видих — спина колесом"),
])

EX["bird_dog"] = dict(title="«Птах-собака»", hl=["armn", "legf", "back"], keys=[
    (P(QUAD), 0.8, 0.4, "Спина рівна, як стіл"),
    (P(QUAD, a1n=12, a2n=12, l1f=182, l2f=182, ff=180), 1.2, 1.6, "Рука й протилежна нога — утримай 5 с"),
    (P(QUAD), 1.0, 0.4, "Повільно назад"),
    (P(QUAD, a1f=12, a2f=12, l1n=182, l2n=182, fn=180), 1.2, 1.6, "Тепер інша пара"),
])

EX["glute_bridge"] = dict(title="Ягідичний міст", hl=["glutes", "thighs"], keys=[
    (P(SUP_KNEES, pin=("sh", 105, None)), 0.8, 0.3, "Лежачи, стопи під колінами"),
    (P(SUP_KNEES, t=200, h=195, l1n=14, l2n=-82, l1f=12, l2f=-84, pin=("sh", 105, None)), 1.4, 1.8, "Таз угору — пауза 2 с"),
    (P(SUP_KNEES, pin=("sh", 105, None)), 1.4, 0.3, "Повільно вниз, поперек не прогинай"),
])

KNEEL = dict(t=90, a1n=-110, a2n=-40, a1f=-105, a2f=-40, l1n=4, l2n=-90, fn=0, l1f=-115, l2f=180, ff=180)
EX["hip_flexor"] = dict(title="Розтяжка згиначів стегна", hl=["thighf"], keys=[
    (P(KNEEL, pin=("kneef", 130, None)), 0.8, 0.5, "Випад на коліні, спина пряма"),
    (P(KNEEL, l1n=14, l2n=-80, l1f=-135, t=94, pin=("kneef", 130, None)), 1.6, 2.4, "Таз уперед — тягне спереду стегна, 30 с"),
    (P(KNEEL, pin=("kneef", 130, None)), 1.2, 0.3, "Потім інша нога"),
])

# Кругові рухи: 3 частини, у кожній — пунктирне коло-напрямна навколо суглоба, що рухається.
def _leg_to(ax):          # нога пряма від таза до нерухомої стопи (вид спереду)
    return lambda p: -90 + math.degrees(math.asin(max(-1, min(1, (ax - p["hip"][0]) / 73))))
FRONT = dict(t=90, a1n=-100, a2n=-100, a1f=-80, a2f=-80, fn=180, ff=0)
JC_HEAD, JC_ARMS, JC_HIPS, JC_KNEES = [], [], [], []
# голова: півкола спереду (вухо → підборіддя до грудей → інше вухо), без закидання назад — так безпечніше для шиї
_HEAD_ARC = [(38, 1.0), (58, 0.7), (90, 0.38), (122, 0.7), (142, 1.0)]
_hs = _HEAD_ARC + _HEAD_ARC[-2::-1] + _HEAD_ARC[1:]          # вправо → вліво → вправо → вліво
for k, (h, nk) in enumerate(_hs):
    JC_HEAD.append((P(FRONT, hip=(160, 120), h=h, nk=nk, a1n=-132, a2n=-72, a1f=-48, a2f=-108,
                      l1n=_leg_to(148), l2n=_leg_to(148), l1f=_leg_to(172), l2f=_leg_to(172), lift=0),
                    0.3 if k else 0.7, 0.25 if h in (38, 142) else 0,
                    "1 · Голова: півкола вухо → груди → вухо ×5"))
NH = len(JC_HEAD)
for k in range(17):                                   # плечі: 2 кола руками, вид збоку
    a = -90 + 45 * k
    JC_ARMS.append((P(STAND, a1n=a, a2n=a, a1f=a + 3, a2f=a + 3, pin=("anklen", 160, None)), 0.22 if k else 0.6,
                    0.3 if k in (0, 16) else 0, "2 · Плечі: великі кола руками ↻ ×10"))
for k in range(17):                                   # таз: 2 кола, руки на поясі, вид спереду
    ph = math.radians(45 * k)
    hx = 160 + 10 * math.cos(ph)
    JC_HIPS.append((P(FRONT, hip=(hx, 120), t=90 - 7 * math.cos(ph), a1n=-132, a2n=-72, a1f=-48, a2f=-108,
                      l1n=_leg_to(148), l2n=_leg_to(148), l1f=_leg_to(172), l2f=_leg_to(172), lift=0),
                    0.26 if k else 0.7, 0.3 if k in (0, 16) else 0, "3 · Таз: кола, руки на поясі ↻ ×10"))
for k in range(17):                                   # коліна: 2 кола, вид збоку, напівприсід, руки на колінах
    ph = math.radians(45 * k)
    JC_KNEES.append((P(STAND, t=52, h=40, l1n=-38 + 18 * math.cos(ph), l2n=-104 + 10 * math.sin(ph),
                       l1f=-36 + 18 * math.cos(ph), l2f=-102 + 10 * math.sin(ph), ikn="kneen", ikf="kneef",
                       pin=("anklen", 175, None)),
                     0.26 if k else 0.7, 0.3 if k in (0, 16) else 0, "4 · Коліна: кола, руки на колінах ↻ ×10"))

def jc_guide(d, pts, z, i):
    if i < NH:    # голова: дуга під підборіддям — шлях центру голови; назад не закидати
        K = math.dist(pts["hip"], pts["sh"]) / 62
        R = 20 * K
        cx, cy = pts["sh"]
        arc = [(38 + 104 * k / 24, 1 - 0.62 * math.sin(math.pi * k / 24)) for k in range(25)]
        # шлях центру голови, опущений на радіус голови — дуга видна під підборіддям, а не під самою головою
        path = [(cx + 1.25 * R * nk * math.cos(math.radians(h)), cy - R * nk * math.sin(math.radians(h)) + 14 * K) for h, nk in arc]
        for k in range(0, 24, 2):
            d.line([(path[k][0] * z, path[k][1] * z), (path[k + 1][0] * z, path[k + 1][1] * z)], fill=(96, 165, 250), width=2 * z)
        return
    i -= NH
    if i <= 16:   # руки: коло навколо плеча
        cx, cy = pts["sh"]; r = 58
    elif i <= 33: # таз
        cx, cy = pts["hip"][0], pts["hip"][1]; r = None; rx, ry = 22, 7
    else:         # коліна — коло навколо середнього положення коліна
        cx, cy = pts["anklen"][0] + 4, pts["anklen"][1] - 40; r = None; rx, ry = 18, 11
    if r:
        rx = ry = r
    n = 28
    for k in range(n):
        if k % 2:
            continue
        a0, a1 = 2 * math.pi * k / n, 2 * math.pi * (k + 1) / n
        d.line([((cx + rx * math.cos(a0)) * z, (cy + ry * math.sin(a0)) * z),
                ((cx + rx * math.cos(a1)) * z, (cy + ry * math.sin(a1)) * z)], fill=(96, 165, 250), width=2 * z)

def jc_head_hl(d, pts, z, i):
    """У частині «Голова» робоча зона — шия й голова (помаранчеві), руки на поясі — звичайні."""
    if i >= NH:
        return
    w = 7 * z
    def line(a, b, col):
        A = (a[0] * z, a[1] * z); B = (b[0] * z, b[1] * z)
        d.line([A, B], fill=col, width=w)
        for P in (A, B):
            d.ellipse([P[0] - w / 2, P[1] - w / 2, P[0] + w / 2, P[1] + w / 2], fill=col)
    for a, b in [("sh", "elbown"), ("elbown", "handn"), ("sh", "elbowf"), ("elbowf", "handf")]:
        line(pts[a], pts[b], NEAR)
    hx, hy = pts["head"]; sx, sy = pts["sh"]
    line((sx, sy), (sx + (hx - sx) * 0.35, sy + (hy - sy) * 0.35), HL)
    r = 11 * (math.dist(pts["hip"], pts["sh"]) / 62) * z
    d.ellipse([hx * z - r, hy * z - r, hx * z + r, hy * z + r], fill=HL)

EX["joint_circles"] = dict(title="Кругові рухи суглобами", hl=["arms"], props=jc_guide, after=jc_head_hl,
                           keys=JC_HEAD + JC_ARMS + JC_HIPS + JC_KNEES)

BARY = 34
HANG = dict(t=90, h=95, a1n=84, a2n=84, a1f=86, a2f=86, l1n=-100, l2n=-165, l1f=-98, l2f=-163, fn=-120, ff=-120,
            pin=("handn", 170, BARY), ground=False)
TOP = dict(HANG, a1n=-70, a2n=78, a1f=-68, a2f=80, h=100)
EX["hang"] = dict(scale=0.86, title="Вис на турніку", hl=["arms", "back"], props=bar(BARY), keys=[
    (P(HANG), 0.8, 1.5, "Розслаблений вис 20–30 с"),
    (P(HANG, pin=("handn", 170, BARY + 3)), 0.8, 1.2, "Плечі трохи активні, ноги разом"),
])


# ── турнік ─────────────────────────────────────────────────
EX["pullup"] = dict(scale=0.86, title="Підтягування", hl=["arms", "back"], props=bar(BARY), keys=[
    (P(HANG), 1.2, 0.6, "Повний вис унизу"),
    (P(TOP), 1.2, 0.5, "Підборіддя над перекладиною"),
])
EX["pullup_neg"] = dict(scale=0.86, title="Негативні підтягування", hl=["arms", "back"], props=bar(BARY), keys=[
    (P(TOP), 0.5, 0.6, "Застрибни у верхню точку"),
    (P(HANG), 5.0, 0.8, "Опускайся повільно — 5 с"),
])
EX["pullup_ladder"] = dict(scale=0.86, title="Підтягування «драбина» 1-2-3", hl=["arms", "back"], props=bar(BARY), keys=[
    (P(HANG), 0.8, 1.0, "1 повтор → відпочинок 30–45 с"),
    (P(TOP), 1.0, 0.2, "1"),
    (P(HANG), 1.0, 1.0, "2 повтори"),
    (P(TOP), 1.0, 0.2, "1"),
    (P(HANG), 1.0, 0.1, "2"),
    (P(TOP), 1.0, 0.2, "2"),
    (P(HANG), 1.0, 1.0, "далі 3 повтори"),
])

# ── відтискання й планки ───────────────────────────────────
line = lambda p: p["t"] + 180
PLANK_HI = dict(a1n=-90, a2n=-90, a1f=-88, a2f=-88, l1n=line, l2n=line, l1f=line, l2f=line, fn=-100, ff=-100,
                pin=("handn", 220, GROUND), solve=dict(param="t", point="toen", y=GROUND, lo=0, hi=45))
PUSH_LOW = dict(PLANK_HI, a1n=-150, a2n=-62, a1f=-148, a2f=-62)
EX["pushup"] = dict(title="Відтискання", hl=["arms", "core"], keys=[
    (P(PLANK_HI), 1.0, 0.4, "Тіло пряме, сідниці напружені"),
    (P(PUSH_LOW), 1.2, 0.3, "Груди майже до підлоги"),
])
EX["pushup_wall"] = dict(title="Відтискання від стіни", hl=["arms"], props=wall(232), keys=[
    (P(PLANK_HI, a1n=0, a2n=0, a1f=2, a2f=2, pin=("handn", 230, 100),
       solve=dict(param="t", point="toen", y=GROUND, lo=40, hi=89)), 1.0, 0.3, "Руки на стіні на рівні плечей"),
    (P(PLANK_HI, a1n=-125, a2n=20, a1f=-123, a2f=22, pin=("handn", 230, 100),
       solve=dict(param="t", point="toen", y=GROUND, lo=40, hi=89)), 1.4, 0.3, "Повільно, лікті під 45°"),
])
FPLANK = dict(PLANK_HI, a1n=-90, a2n=0, a1f=-90, a2f=2, pin=("elbown", 215, GROUND - 3),
              solve=dict(param="t", point="toen", y=GROUND, lo=0, hi=45))
EX["plank"] = dict(title="Планка на ліктях", hl=["core", "glutes"], keys=[
    (P(FPLANK), 0.8, 1.0, "Лікті під плечима, тіло — одна лінія"),
    (P(FPLANK), 0.5, 1.0, "Сідниці й прес напружені"),
    (P(FPLANK), 0.5, 1.0, "Утримуй до провисання попереку"),
])
SIDE = dict(t=18, h=18, a1n=-90, a2n=-20, a1f=95, a2f=95, l1n=line, l2n=line, l1f=lambda p: p["t"] + 177,
            l2f=lambda p: p["t"] + 177, fn=-90, ff=-90, pin=("elbown", 220, GROUND - 6),
            solve=dict(param="t", point="toen", y=GROUND, lo=0, hi=45))
EX["side_plank"] = dict(title="Бокова планка (вид спереду)", front=True, hl=["core"], keys=[
    (P(SIDE, solve=None, t=26, l1n=180, l2n=180, l1f=178, l2f=178), 1.0, 0.6, "Лікоть під плечем, таз на підлозі"),
    (P(SIDE), 1.2, 2.2, "Таз угору — тіло в одну лінію, утримуй"),
])
YTW = dict(t=90, a1n=-100, a2n=-100, a1f=-80, a2f=-80, l1n=-93, l2n=-91, l1f=-87, l2f=-89, fn=-90, ff=-90,
           hip=(160, 118), ground=False)
EX["ytw"] = dict(title="Y-T-W (вид згори, лежачи на животі)", front=True, nofloor=True, hl=["arms"], keys=[
    (P(YTW, a1n=135, a2n=135, a1f=45, a2f=45), 1.0, 1.0, "Y — руки вгору навскіс, лопатки разом"),
    (P(YTW, a1n=180, a2n=180, a1f=0, a2f=0), 1.0, 1.0, "T — руки в сторони"),
    (P(YTW, a1n=-160, a2n=125, a1f=-20, a2f=55), 1.0, 1.0, "W — лікті до боків, лопатки зводь"),
])

# ── корпус лежачи ──────────────────────────────────────────
SUP = dict(t=180, h=180, pin=("hip", 175, GROUND - 6), ground=False)
BUG = dict(SUP, a1n=90, a2n=90, a1f=92, a2f=92, l1n=90, l2n=0, l1f=92, l2f=2, fn=90, ff=90)
EX["dead_bug"] = dict(title="«Мертвий жук»", hl=["core"], keys=[
    (P(BUG), 0.8, 0.5, "Поперек притиснутий до підлоги"),
    (P(BUG, a1n=172, a2n=172, l1f=8, l2f=8, ff=60), 2.0, 0.6, "Рука й протилежна нога повільно вниз"),
    (P(BUG), 1.6, 0.4, "Назад"),
    (P(BUG, a1f=172, a2f=172, l1n=8, l2n=8, fn=60), 2.0, 0.6, "Інша пара"),
])
CURL = dict(SUP, a1n=-5, a2n=0, a1f=-4, a2f=0, l1n=55, l2n=-72, fn=0, l1f=0, l2f=0, ff=90)
EX["mcgill_curl"] = dict(title="Скручування Макгілла", hl=["core"], keys=[
    (P(CURL), 0.8, 0.6, "Одна нога зігнута, руки під поперек"),
    (P(CURL, t=166, h=150), 1.0, 2.5, "Лише голова й плечі — утримай 10 с"),
    (P(CURL), 1.0, 0.3, "Повільно вниз"),
])

# ── ноги ───────────────────────────────────────────────────
def chair(d, pts, z, i):
    rect(d, 112, GROUND - 40, 152, GROUND - 35, z); rect(d, 112, GROUND - 90, 117, GROUND + 4, z)
    rect(d, 146, GROUND - 40, 151, GROUND + 4, z)
SQUAT = dict(t=50, h=60, a1n=-5, a2n=0, a1f=-3, a2f=2, l1n=-4, l2n=-102, l1f=-2, l2f=-100)
EX["box_squat"] = dict(title="Присідання до стільця", hl=["thighs", "glutes"], props=chair, keys=[
    (P(STAND, pin=("anklen", 178, None)), 0.8, 0.4, "Стопи на ширині плечей"),
    (P(SQUAT, pin=("anklen", 178, None)), 3.0, 0.4, "3 с униз — торкнись стільця"),
    (P(STAND, pin=("anklen", 178, None)), 1.0, 0.3, "Встань, вага на п'ятах"),
])
LUNGE = dict(t=90, a1n=-95, a2n=-95, a1f=-85, a2f=-85, l1n=-8, l2n=-92, l1f=-122, l2f=-195, ff=-30)
EX["reverse_lunge"] = dict(title="Випади назад", hl=["thighn", "glutes"], props=wall(262), keys=[
    (P(STAND, a1n=-5, a2n=-5, pin=("anklen", 205, None)), 0.8, 0.4, "Рука на стіні для балансу"),
    (P(LUNGE, a1n=-5, a2n=-5, pin=("anklen", 205, None)), 1.4, 0.4, "Крок назад, коліно м'яко вниз"),
    (P(STAND, a1n=-5, a2n=-5, pin=("anklen", 205, None)), 1.0, 0.3, "Повернись, біль > 3/10 — стоп"),
])
SIT = dict(t=90, a1n=-90, a2n=-90, a1f=-88, a2f=-88, l1n=0, l2n=-90, l1f=2, l2f=-88, pin=("hip", 132, None))
EX["wall_sit"] = dict(title="«Стілець» біля стіни", hl=["thighs"], props=wall(112), keys=[
    (P(STAND, pin=("hip", 130, None)), 0.8, 0.4, "Спина до стіни"),
    (P(SIT), 1.4, 1.2, "Сповзи до кута 90°"),
    (P(SIT), 0.3, 1.5, "Утримуй — коліна над стопами"),
])
STEP = lambda d, pts, z, i: rect(d, 178, GROUND - 25, 270, GROUND + 4, z)
EX["calf_raise"] = dict(scale=0.86, title="Підйоми на носки", hl=["calves"], props=STEP, keys=[
    (P(STAND, fn=22, ff=22, pin=("toen", 190, GROUND - 25)), 1.0, 0.4, "П'яти нижче сходинки"),
    (P(STAND, fn=-38, ff=-38, pin=("toen", 190, GROUND - 25)), 1.0, 0.5, "Угору на носки — повна амплітуда"),
])
bar_back = dict(a1n=lambda p: p["t"] - 230, a2n=lambda p: p["t"] - 30, a1f=lambda p: p["t"] - 228, a2f=lambda p: p["t"] - 28)
EX["bar_squat"] = dict(title="Присідання з грифом", hl=["thighs", "glutes"], after=at_hands("bar"), keys=[
    (P(STAND, **bar_back, pin=("anklen", 170, None)), 0.8, 0.4, "Гриф на спині, спина рівна"),
    (P(SQUAT, **bar_back, pin=("anklen", 170, None)), 1.8, 0.3, "До паралелі"),
    (P(STAND, **bar_back, pin=("anklen", 170, None)), 1.2, 0.3, "Угору через п'яти"),
])
EX["rdl"] = dict(title="Румунська тяга", hl=["glutes", "legs"], after=at_hands("bar"), keys=[
    (P(STAND, a1n=-90, a2n=-90, pin=("anklen", 165, None)), 0.8, 0.4, "Гриф біля стегон"),
    (P(STAND, t=28, h=20, a1n=-90, a2n=-90, a1f=-90, a2f=-90, l1n=-80, l2n=-95, l1f=-80, l2f=-95,
       pin=("anklen", 165, None)), 1.8, 0.4, "Таз назад, спина рівна, гриф по ногах"),
    (P(STAND, a1n=-90, a2n=-90, pin=("anklen", 165, None)), 1.4, 0.3, "Угору тазом уперед"),
])
BOX = lambda d, pts, z, i: rect(d, 186, GROUND - 28, 262, GROUND + 4, z)
EX["step_up"] = dict(title="Зашагування на сходинку", hl=["thighn", "glutes"], props=BOX, keys=[
    (P(STAND, l1n=-15, l2n=-80, pin=("anklen", 200, GROUND - 31), ground=False), 1.0, 0.4, "Стопа на сходинці, коліно над стопою"),
    (P(STAND, l1f=-60, l2f=-120, ff=-40, pin=("anklen", 200, GROUND - 31), ground=False), 1.4, 0.4, "Угору без поштовху другою ногою"),
    (P(STAND, l1n=-15, l2n=-80, pin=("anklen", 200, GROUND - 31), ground=False), 1.2, 0.3, "Повільно вниз"),
])

# ── жими й хват ────────────────────────────────────────────
EX["db_press"] = dict(scale=0.86, title="Жим гантелей стоячи", hl=["arms"], after=at_hands("db"), keys=[
    (P(STAND, a1n=-80, a2n=95, a1f=-78, a2f=97), 0.8, 0.4, "Гантелі біля плечей"),
    (P(STAND, a1n=93, a2n=91, a1f=95, a2f=93), 1.2, 0.3, "Угору, поперек не прогинай"),
])
EX["bar_press"] = dict(scale=0.86, title="Жим грифа стоячи", hl=["arms"], after=at_hands("bar"), keys=[
    (P(STAND, a1n=-62, a2n=102, a1f=-60, a2f=104), 0.8, 0.4, "Гриф на рівні плечей"),
    (P(STAND, a1n=88, a2n=88, a1f=90, a2f=90), 1.2, 0.3, "Угору, сідниці й прес напружені"),
])
def ring(d, pts, z, i):
    x, y = pts["handn"]; r = 10 if i % 2 == 0 else 5
    d.ellipse([(x - r) * z, (y - r) * z, (x + r) * z, (y + r) * z], outline=HL, width=4 * z)
EX["grip"] = dict(title="Кистьовий експандер", hl=["armn"], after=ring, keys=[
    (P(STAND, a1n=-30, a2n=-5), 0.6, 0.3, "3 × 20 кожною рукою"),
    (P(STAND, a1n=-30, a2n=-5), 0.4, 0.3, "Стискай до кінця"),
])

# ── кардіо ─────────────────────────────────────────────────
ARMS_A = dict(a1n=-130, a2n=-80, a1f=-50, a2f=10)
ARMS_B = dict(a1n=-50, a2n=10, a1f=-130, a2f=-80)
EX["march"] = dict(title="Марш з високими колінами", hl=["thighs"], keys=[
    (P(STAND, **ARMS_A, l1n=0, l2n=-90), 0.6, 0.1, "Коліно до рівня стегна"),
    (P(STAND), 0.4, 0, "Тихо, без підскоку"),
    (P(STAND, **ARMS_B, l1f=0, l2f=-90), 0.6, 0.1, "Інше коліно"),
    (P(STAND), 0.4, 0, "Тихо, без підскоку"),
])
GUARD = dict(STAND, t=88, a1n=-55, a2n=112, a1f=-68, a2f=118, l1n=-78, l2n=-84, l1f=-102, l2f=-96)
EX["shadow_box"] = dict(title="Бокс з тінню", hl=["arms"], keys=[
    (P(GUARD), 0.5, 0.3, "Стійка: кулаки біля підборіддя"),
    (P(GUARD, a1n=2, a2n=2), 0.25, 0.15, "Удар від корпусу"),
    (P(GUARD), 0.3, 0.2, "Назад у захист"),
    (P(GUARD, t=84, a1f=0, a2f=0), 0.25, 0.15, "Інша рука"),
    (P(GUARD), 0.3, 0.3, "Пульс 120–130"),
])
SOFA = lambda d, pts, z, i: rect(d, 232, GROUND - 44, 300, GROUND + 4, z)
INCL = dict(PLANK_HI, a1n=-92, a2n=-92, a1f=-90, a2f=-90, pin=("handn", 245, GROUND - 46),
            solve=dict(param="t", point="toef", y=GROUND, lo=0, hi=60))
EX["climber_slow"] = dict(title="«Скелелаз» повільний", hl=["core", "thighs"], props=SOFA, keys=[
    (P(INCL), 0.8, 0.3, "Руки на дивані, тіло рівне"),
    (P(INCL, l1n=-35, l2n=-150, fn=-60), 0.9, 0.2, "Коліно до грудей"),
    (P(INCL), 0.9, 0.2, "Назад"),
])
WIDE = dict(t=90, a1n=-115, a2n=-55, a1f=-65, a2f=-125, l1n=-118, l2n=-95, l1f=-62, l2f=-85, fn=180, ff=0)
NARROW = dict(WIDE, l1n=-100, l2n=-85, l1f=-80, l2f=-95)
EX["side_step"] = dict(title="Кроки вбік (вид спереду)", front=True, hl=["thighs"], keys=[
    (P(WIDE, hip=(130, 120)), 0.6, 0.1, "Напівприсід, коліна м'які"),
    (P(NARROW, hip=(155, 118)), 0.5, 0, "Крок"),
    (P(WIDE, hip=(180, 120)), 0.5, 0.2, "Крок"),
    (P(NARROW, hip=(155, 118)), 0.5, 0, "Назад"),
])
CROUCH = dict(t=40, h=20, a1n=-82, a2n=-82, a1f=-80, a2f=-80, l1n=15, l2n=-112, l1f=17, l2f=-110, pin=("handn", 215, None))
EX["burpee_step"] = dict(title="Бурпі кроком", hl=["legs", "arms"], keys=[
    (P(STAND, pin=("anklen", 190, None)), 0.6, 0.3, "Стоячи"),
    (P(CROUCH), 1.0, 0.2, "Присядь, руки на підлогу"),
    (P(PLANK_HI, l1n=-18, l2n=-128, fn=0, solve=dict(param="t", point="toef", y=GROUND, lo=0, hi=45)), 0.8, 0.1, "Крок назад однією"),
    (P(PLANK_HI), 0.8, 0.4, "Другою — у планку, без відтискання"),
    (P(PLANK_HI, l1n=-18, l2n=-128, fn=0, solve=dict(param="t", point="toef", y=GROUND, lo=0, hi=45)), 0.8, 0.1, "Кроком назад до рук"),
    (P(CROUCH), 0.8, 0.1, "Кроком назад до рук"),
    (P(STAND, pin=("anklen", 190, None)), 1.0, 0.3, "Встань"),
])
def rope(d, pts, z, i):
    cx = (pts["handn"][0] + pts["sh"][0]) / 2 - 6
    top, bot = pts["head"][1] - 20, pts["toen"][1] + 4
    d.ellipse([(cx - 32) * z, top * z, (cx + 32) * z, bot * z], outline=(156, 163, 175), width=2 * z)
JR = dict(STAND, a1n=-70, a2n=-15, a1f=-68, a2f=-13, fn=-30, ff=-30)
EX["jump_rope"] = dict(title="Скакалка (низькі підскоки)", hl=["calves"], props=rope, keys=[
    (P(JR, lift=0), 0.25, 0, "Передня частина стопи"),
    (P(JR, lift=8), 0.25, 0, "Низько, м'яко"),
])
C1 = dict(STAND, a1n=-120, a2n=-105, a1f=-60, a2f=-45, l1n=-68, l2n=-80, l1f=-108, l2f=-118, ff=-50)
C2 = dict(STAND, a1n=-95, a2n=-80, a1f=-85, a2f=-70, l1n=-90, l2n=-92, l1f=-70, l2f=-130, ff=-70, lift=2)
C3 = dict(STAND, a1n=-60, a2n=-45, a1f=-120, a2f=-105, l1f=-68, l2f=-80, l1n=-108, l2n=-118, fn=-50)
C4 = dict(STAND, a1n=-85, a2n=-70, a1f=-95, a2f=-80, l1f=-90, l2f=-92, l1n=-70, l2n=-130, fn=-70, lift=2)
EX["walk_z2"] = dict(title="Ходьба в Z2", hl=["legs"], keys=[
    (P(C1, pin=("hip", 160, None)), 0.35, 0, "Пульс 110–125"),
    (P(C2, pin=("hip", 160, None)), 0.35, 0, "Пульс 110–125"),
    (P(C3, pin=("hip", 160, None)), 0.35, 0, "Можна говорити реченнями"),
    (P(C4, pin=("hip", 160, None)), 0.35, 0, "Можна говорити реченнями"),
])
