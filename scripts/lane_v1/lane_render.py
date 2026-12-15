#!/usr/bin/env python3
"""
Lane renderer entry point: the cartoon presenter look (suit, bow tie, glasses), themed backgrounds and sticker-style board,
layered on top of stickman.py (animation, lip-sync, props, captions, audio all come from there).
usage: python3 lane_render.py spec.json out.mp4 [--voice voice.wav] [--still SECONDS out.png]
"""
import os, sys, math, re
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import stickman as S
from stickman import *  # noqa: F401,F403
_BG_CACHE = S._BG_CACHE
for _f in ('/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', '/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf', '/usr/share/fonts/opentype/inter/Inter-Bold.otf'):
    if os.path.exists(_f):  # preferred: Inter (clean, Helvetica-like, as in the reference reels), then Liberation, then DejaVu
        S._FONT_FILES.insert(0, _f)


S.POSES['point_hi'] = dict(S.POSES['point'], rA=128, h=2)  # pointing diagonally up (board placed higher)
S.POSES['point_lo'] = dict(S.POSES['point'], rA=72)    # pointing diagonally down
S.LOOK_POSES.update({'point_hi', 'point_lo'})

BLACK = (10, 10, 14)
RIM = (255, 255, 255)
TIE = (232, 40, 56)
TIE_HI = (255, 96, 104)
MOUTH_IN = (196, 36, 58)
# pure black and white look (default). Set LANE_LOOK=color to get the old coloured look back.
MONO = os.environ.get('LANE_LOOK', 'mono').lower() != 'color'
if MONO:
    TIE, TIE_HI, MOUTH_IN = (255, 255, 255), (255, 255, 255), (235, 235, 235)


def _mid(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def tube(d, pts, w, fill=BLACK, rim=4.5):
    """Bold black line with a thin white rim so it pops on any background."""
    dline(d, pts, w + rim * 2, RIM, 0, 0, 0)
    dline(d, pts, w, fill, 0, 0, 0)


_TIE_STYLE = ['tie']


def _tieshape(d, J, sc, style, front):
    sh, hip = J['sh'], J['hip']
    ax, ay = hip[0] - sh[0], hip[1] - sh[1]
    ln = math.hypot(ax, ay) or 1
    ux, uy = ax / ln, ay / ln
    px, py = -uy, ux
    if style == 'bow':
        if not front:
            return
        c = _mid(sh, J['nk'], 0.15)
        c = (c[0] + ux * 10 * sc, c[1] + uy * 10 * sc)
        for sgn in (-1, 1):
            poly = [(c[0] + sgn * px * 7 * sc, c[1] + sgn * py * 7 * sc),
                    (c[0] + sgn * px * 50 * sc - ux * 25 * sc, c[1] + sgn * py * 50 * sc - uy * 25 * sc),
                    (c[0] + sgn * px * 50 * sc + ux * 25 * sc, c[1] + sgn * py * 50 * sc + uy * 25 * sc)]
            sp = [pt(x, y) for x, y in poly]
            d.polygon(sp, fill=TIE)
            d.line(sp + [sp[0]], fill=RIM, width=int(3.5 * sc * SS), joint='curve')
            dline(d, [(c[0] + sgn * px * 22 * sc - ux * 6 * sc, c[1] + sgn * py * 22 * sc - uy * 6 * sc), (c[0] + sgn * px * 40 * sc - ux * 10 * sc, c[1] + sgn * py * 40 * sc - uy * 10 * sc)], 3.5 * sc, TIE_HI, 0, 0, 0)
        kn = [(c[0] + px * 13 * sc - ux * 15 * sc, c[1] + py * 13 * sc - uy * 15 * sc), (c[0] - px * 13 * sc - ux * 15 * sc, c[1] - py * 13 * sc - uy * 15 * sc), (c[0] - px * 13 * sc + ux * 15 * sc, c[1] - py * 13 * sc + uy * 15 * sc), (c[0] + px * 13 * sc + ux * 15 * sc, c[1] + py * 13 * sc + uy * 15 * sc)]
        sp = [pt(x, y) for x, y in kn]
        d.polygon(sp, fill=TIE)
        d.line(sp + [sp[0]], fill=RIM, width=int(3.5 * sc * SS), joint='curve')
        return
    if front:
        return
    k0 = _mid(sh, J['nk'], 0.25)
    knot = [(k0[0] + px * 12 * sc, k0[1] + py * 12 * sc), (k0[0] - px * 12 * sc, k0[1] - py * 12 * sc), (k0[0] - px * 9 * sc + ux * 20 * sc, k0[1] - py * 9 * sc + uy * 20 * sc), (k0[0] + px * 9 * sc + ux * 20 * sc, k0[1] + py * 9 * sc + uy * 20 * sc)]
    e0 = (k0[0] + ux * 18 * sc, k0[1] + uy * 18 * sc)
    e1 = (k0[0] + ux * 96 * sc, k0[1] + uy * 96 * sc)
    blade = [(e0[0] + px * 11 * sc, e0[1] + py * 11 * sc), (e0[0] - px * 11 * sc, e0[1] - py * 11 * sc), (e1[0] - px * 20 * sc, e1[1] - py * 20 * sc), (e1[0] + ux * 16 * sc, e1[1] + uy * 16 * sc), (e1[0] + px * 20 * sc, e1[1] + py * 20 * sc)]
    for poly in (blade, knot):
        sp = [pt(x, y) for x, y in poly]
        d.polygon(sp, fill=TIE)
        d.line(sp + [sp[0]], fill=RIM, width=int(3.5 * sc * SS), joint='curve')
    dline(d, [(e0[0] + ux * 8 * sc, e0[1] + uy * 8 * sc), (e1[0] - ux * 8 * sc, e1[1] - uy * 8 * sc)], 4 * sc, TIE_HI, 0, 0, 0)


def draw_figure(d, J, f, sc, st, blink, frame, col=INK):
    """Black stickman presenter. The whole body is ONE solid black silhouette with a single white outline
    (no white lines between the legs), a big round head, white eyes, teeth-only talking mouth, and a long tie or bow tie."""
    if not isinstance(st, dict):
        st = dict(mood=st, open=0.0, zn=0.0, look=0.3, beat=0.0)
    style = _TIE_STYLE[0]
    hip, sh = J['hip'], J['sh']
    d.ellipse([(hip[0] - 120 * sc) * SS, (GROUND_Y - 4) * SS, (hip[0] + 120 * sc) * SS, (GROUND_Y + 24 * sc) * SS], fill=(8, 8, 24))
    wl, wa, wt = 23 * sc, 19 * sc, 28 * sc
    parts = []
    for k, fk in (('rKnee', 'rFoot'), ('lKnee', 'lFoot')):
        parts.append(([hip, J[k], J[fk], (J[fk][0] + f * 26 * sc, J[fk][1])], wl))
    parts += [([hip, sh], wt), ([sh, J['nk']], 17 * sc)]
    for ek, hk in (('lElbow', 'lHand'), ('rElbow', 'rHand')):
        parts.append(([sh, J[ek], J[hk]], wa))
    rim = 5.0 * sc
    for pts_, w in parts:
        dline(d, pts_, w + rim * 2, RIM, 0, 0, 0)
    for hk in ('lHand', 'rHand'):
        dcircle(d, J[hk][0], J[hk][1], 13 * sc + rim, fill=RIM)
    for pts_, w in parts:
        dline(d, pts_, w, BLACK, 0, 0, 0)
    for hk in ('lHand', 'rHand'):
        dcircle(d, J[hk][0], J[hk][1], 13 * sc, fill=BLACK)
    _tieshape(d, J, sc, style, False)
    # head
    hx, hy = J['head']
    hy -= J['hr'] * 0.18
    r = J['hr'] * 1.22
    dcircle(d, hx, hy, r + 5 * sc, fill=RIM)
    dcircle(d, hx, hy, r, fill=BLACK)
    look = st.get('look', 0.3)
    ex = f * (1 + 7 * look) * sc
    mood = st.get('mood', 'smile')
    beat = st.get('beat', 0.0)
    erx, ery = r * 0.25, r * 0.31
    eyes = [(hx - r * 0.38 + ex * 0.4, hy - r * 0.10), (hx + r * 0.38 + ex * 0.4, hy - r * 0.10)]
    for si, (ex1, ey1) in zip((-1, 1), eyes):
        if blink:
            dline(d, [(ex1 - erx, ey1), (ex1 + erx, ey1)], 5 * sc, RIM, 0, 0, 0)
        else:
            d.ellipse([(ex1 - erx) * SS, (ey1 - ery) * SS, (ex1 + erx) * SS, (ey1 + ery) * SS], fill=RIM)
            dcircle(d, ex1 + ex * 1.1, ey1 + 1.5 * sc, r * 0.12, fill=BLACK)
        by = ey1 - ery - (9 + 7 * beat * (1 if mood != 'frown' else 0.3)) * sc
        if mood in ('smile', 'open'):
            pts = [(ex1 - erx * 1.1, by + 3 * sc), (ex1, by - 4 * sc), (ex1 + erx * 1.1, by + 3 * sc)]
        elif mood == 'frown':
            inner = -si
            pts = [(ex1 - inner * erx * 1.2, by + 8 * sc), (ex1 + inner * erx * 1.2, by - 6 * sc)]
        else:
            pts = [(ex1 - erx * 1.1, by), (ex1 + erx * 1.1, by)]
        dline(d, pts, 6 * sc, RIM, 0, 0, 0)
    my, mx = hy + r * 0.50, hx + ex * 0.6
    op = st.get('open', 0.0)
    if op > 0.10:
        zn = st.get('zn', 0.0)
        mw = r * (0.46 + 0.16 * zn) / 2
        mh = r * (0.12 + 0.22 * op) / 2
        d.rounded_rectangle([(mx - mw) * SS, (my - mh) * SS, (mx + mw) * SS, (my + mh) * SS], radius=min(mh, r * 0.12) * SS, fill=BLACK, outline=RIM, width=int(4.5 * sc * SS))
        pad = 3 * sc
        th = max(5 * sc, (2 * mh - 2 * pad) * (0.5 + 0.4 * zn))
        d.rounded_rectangle([(mx - mw + pad) * SS, (my - mh + pad) * SS, (mx + mw - pad) * SS, (my - mh + pad + th) * SS], radius=3 * sc * SS, fill=RIM)
        for i in range(1, 5):
            tx = mx - mw + pad + (2 * mw - 2 * pad) * i / 5
            dline(d, [(tx, my - mh + pad), (tx, my - mh + pad + th)], 1.8 * sc, BLACK, 0, 0, 0, cap=False)
    elif mood == 'frown':
        pts = [(mx + math.cos(a_) * r * 0.30, my + r * 0.16 - math.sin(a_) * r * 0.20) for a_ in np.linspace(0.3, math.pi - 0.3, 9)]
        dline(d, pts, 6 * sc, RIM, 0, 0, 0)
    elif mood == 'flat':
        dline(d, [(mx - r * 0.28, my), (mx + r * 0.28, my)], 6 * sc, RIM, 0, 0, 0)
    else:
        pts = [(mx + math.cos(a_) * r * 0.36, my - r * 0.10 + math.sin(a_) * r * 0.24) for a_ in np.linspace(0.2, math.pi - 0.2, 9)]
        dline(d, pts, 6 * sc, RIM, 0, 0, 0)
    _tieshape(d, J, sc, style, True)


THEMES = {
    'indigo': ((70, 52, 160), (24, 26, 84)),
    'teal': ((20, 138, 142), (8, 52, 74)),
    'crimson': ((168, 38, 78), (54, 14, 46)),
    'amber': ((196, 120, 28), (74, 40, 26)),
    'black': ((0, 0, 0), (0, 0, 0)),
    'wine': ((104, 18, 46), (30, 6, 20)),
    'forest': ((18, 104, 70), (6, 30, 26)),
    'navy': ((22, 56, 142), (8, 14, 50)),
    'plum': ((110, 40, 130), (34, 12, 48)),
}
FLAT_THEMES = ('black',)


def theme_of(style):
    return THEMES.get(style, THEMES['indigo'])


def background(style):
    if MONO:
        style = 'black'
    if style in _BG_CACHE:
        return _BG_CACHE[style]
    top, bot = theme_of(style)
    ys = np.linspace(0, 1, H)[:, None, None]
    xs = np.linspace(-1, 1, W)[None, :, None]
    base = np.array(top, float) * (1 - ys) + np.array(bot, float) * ys
    glow = np.clip(1 - (xs ** 2 * 0.9 + (ys - 0.42) ** 2 * 1.6), 0, 1) ** 2 * 38
    spot = np.clip(1 - (((xs + 0.25) / 0.85) ** 2 + ((ys - 0.50) / 0.30) ** 2), 0, 1) ** 1.6 * 46  # soft studio light behind the presenter
    vig = 1 - 0.34 * np.clip((xs ** 2) * 0.55 + ((ys - 0.5) * 1.5) ** 2 * 0.55, 0, 1)
    arr = np.clip((base + glow + spot) * vig, 0, 255).astype(np.uint8)
    if style in FLAT_THEMES:
        arr = np.zeros((H, W, 3), np.uint8)
    arr = np.broadcast_to(arr, (H, W, 3)).copy()
    # floor
    arr[GROUND_Y:, :, :] = (arr[GROUND_Y:, :, :] * 0.62).astype(np.uint8)
    arr[GROUND_Y - 3:GROUND_Y + 3, :, :] = 70 if MONO else 255  # grey floor line in mono so it never fights the captions
    im = Image.fromarray(arr).resize((W * SS, H * SS), Image.BILINEAR)
    _BG_CACHE[style] = im
    return im


GOLD = (255, 205, 40)
MONEY_G = (70, 224, 120)


def money_rain(d, tl):
    """Slow falling $ symbols behind the presenter (money topics). Dim colours, kept inside the safe zone."""
    for k in range(14):
        x = 90 + (k * 137) % 780
        sp = 70 + (k * 53) % 60
        y = 170 + (k * 211 + tl * sp) % 1090
        px = 40 + (k * 29) % 34
        col = (150, 124, 36) if k % 3 else (46, 150, 88)
        dtext(d, x, y, '$', px, col, stroke=0)


KEY_MONEY = re.compile(r"^(\$|money|cash|earn\w*|income|profit|paid|pay|rich|dollars?|million|salary|free|passive|sales?|sell\w*|revenue)", re.I)
KEY_BAD = re.compile(r"^(illegal|scam\w*|fraud\w*|risk\w*|jail|ban\w*|fake|lose|lost|crime|arrest\w*|banned|danger\w*|trap|never|stop|warning)", re.I)
WHITE, YEL = (255, 255, 255), (255, 214, 10)


def chunk_words(words):
    """Short caption groups: at most 3 words / 20 characters, broken at punctuation."""
    chunks, cur, n = [], [], 0
    for w in words:
        if cur and (n + len(w[0]) > 20 or len(cur) >= 3):
            chunks.append(cur)
            cur, n = [], 0
        cur.append(w)
        n += len(w[0]) + 1
        if w[0].endswith(('.', '?', '!', ',', ':', ';')):
            chunks.append(cur)
            cur, n = [], 0
    if cur:
        chunks.append(cur)
    return chunks


CAP_Y, CAP_CX, CAP_MAXW = 1420, 480, 840  # centred left of the like/comment/share column and above the channel/title strip


def word_col(w, on):
    if MONO:
        return WHITE if on else (170, 170, 170)
    t = re.sub(r"[^\w$]", "", w)
    if KEY_BAD.match(t):
        return (255, 92, 92)
    if KEY_MONEY.match(t) or t.startswith('$') or re.match(r"^\d", t):
        return MONEY_G
    return YEL if on else WHITE


HOOK_SCENE = [False]


def draw_caption(d, chunks, tl):
    active = None
    for ch in chunks:
        if ch[0][1] <= tl:
            active = ch
    if not active or tl > active[-1][2] + 0.4:
        return
    ws = [w[0].upper() for w in active]
    px = 112 if HOOK_SCENE[0] else 96  # the hook (scene 1) is the biggest text of the video
    GAP = 26
    while px > 54 and twidth(' '.join(ws), px * 1.12) + GAP * (len(ws) - 1) > CAP_MAXW:
        px -= 4
    pop = 1 + 0.16 * (1 - ease_out((tl - active[0][1]) / 0.14))
    wds = [twidth(w, px * 1.1) for w in ws]  # width reserved for the largest (active) size, so words never touch
    total = sum(wds) + GAP * (len(ws) - 1)
    x = CAP_CX - total / 2
    for w, tw, wd in zip(active, ws, wds):
        on = w[1] <= tl < w[2] + 0.04
        col = word_col(w[0], on)
        s_ = pop * (1.1 if on else 1.0)
        cx = x + wd / 2
        dtext(d, cx, CAP_Y + 8, tw, px * s_, (0, 0, 0), stroke=15, stroke_fill=(0, 0, 0))
        dtext(d, cx, CAP_Y, tw, px * s_, col, stroke=13, stroke_fill=(0, 0, 0))
        x += wd + GAP


BUBBLES = [(110, 260, 46), (960, 170, 30), (900, 900, 22), (80, 1000, 28), (990, 560, 36), (500, 130, 24), (300, 620, 20)]


def decor(img, sc, tl, off):
    """Scenery that changes per scene and scrolls (parallax) while the presenter walks."""
    style = sc.get('bg', 'indigo')
    top = theme_of(style)[0]
    d = ImageDraw.Draw(img)
    bgv = sc.get('bgv', 0)
    if bgv == 0:  # city skyline behind the presenter
        dark = tuple(int(c * 0.55) for c in top)
        win = tuple(min(255, int(c * 0.55) + 46) for c in top)
        shift = off * 0.28
        base = int(shift // 170)
        frac = shift - base * 170
        for k in range(-1, 8):
            idx = k + base
            x = k * 170 - frac
            h = 230 + (idx * 97 % 5) * 70
            d.rectangle([x * SS, (GROUND_Y - h) * SS, (x + 150) * SS, GROUND_Y * SS], fill=dark)
            for wy in range(int(GROUND_Y - h + 34), GROUND_Y - 40, 58):
                for wx in (x + 28, x + 84):
                    if (idx * 7 + wy // 58) % 3:
                        d.rectangle([wx * SS, wy * SS, (wx + 26) * SS, (wy + 30) * SS], fill=win)
    elif bgv == 3:  # night: stars, moon, far + near skyline
        light_ = tuple(min(255, c + 90) for c in top)
        for k in range(26):
            sx_ = (k * 197 + 60) % 1040 + 20
            sy_ = (k * 131) % 700 + 40
            tw = 0.5 + 0.5 * math.sin(tl * 2.0 + k)
            rr = 2 + 3 * tw
            dcircle(d, (sx_ - off * 0.04) % 1080, sy_, rr, fill=(255, 255, 235))
        dcircle(d, 820, 300, 78, fill=(250, 244, 214))
        dcircle(d, 850, 282, 70, fill=tuple(int(c * 0.9) for c in top))
        for layer, (mul, sp, hmin) in enumerate(((0.42, 0.12, 170), (0.58, 0.28, 230))):
            dark = tuple(int(c * mul) for c in top)
            shift = off * sp
            base = int(shift // 150)
            frac = shift - base * 150
            for k in range(-1, 9):
                idx = k + base + layer * 5
                x = k * 150 - frac
                h = hmin + (idx * 89 % 5) * 55
                d.rectangle([x * SS, (GROUND_Y - h) * SS, (x + 132) * SS, GROUND_Y * SS], fill=dark)
    elif bgv == 4:  # sunburst rays + rings
        lay = Image.new('RGBA', (W // 2, H // 2), (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        cxr, cyr = W / 4, 380
        for k in range(14):
            a0 = k * 2 * math.pi / 14 + tl * 0.06 + off * 0.0004
            a1 = a0 + math.pi / 30
            ld.polygon([(cxr, cyr), (cxr + math.cos(a0) * 1500, cyr + math.sin(a0) * 1500), (cxr + math.cos(a1) * 1500, cyr + math.sin(a1) * 1500)], fill=(255, 255, 255, 24))
        for rr in (120, 220, 330):
            ld.ellipse([cxr - rr / 2, cyr - rr / 2, cxr + rr / 2, cyr + rr / 2], outline=(255, 255, 255, 34), width=3)
        lay = lay.resize((W * SS, H * SS), Image.BILINEAR)
        img.alpha_composite(lay)
        d = ImageDraw.Draw(img)
    else:  # soft translucent pattern layer
        lay = Image.new('RGBA', (W // 2, H // 2), (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        if bgv == 1:
            for k in range(-4, 10):
                x0 = k * 220 - (off * 0.3) % 220
                ld.polygon([(x0 / 2, 0), ((x0 + 90) / 2, 0), ((x0 + 90 - 520) / 2, GROUND_Y / 2), ((x0 - 520) / 2, GROUND_Y / 2)], fill=(255, 255, 255, 26))
        else:
            sx = (off * 0.3) % 120
            for gy in range(60, GROUND_Y, 120):
                for gx in range(-120, W + 120, 120):
                    ld.ellipse([(gx - sx) / 2 - 5, gy / 2 - 5, (gx - sx) / 2 + 5, gy / 2 + 5], fill=(255, 255, 255, 40))
        lay = lay.resize((W * SS, H * SS), Image.BILINEAR)
        img.alpha_composite(lay)
        d = ImageDraw.Draw(img)
    light = tuple(min(255, c + 22) for c in top)
    for i, (x, y, r) in enumerate(BUBBLES):
        xx = (x - off * (0.35 + 0.1 * (i % 3))) % 1200 - 60
        dcircle(d, xx, y + math.sin(tl * 0.8 + i) * 8, r, fill=light)
    for k in range(9):  # drifting sparkles
        sx_ = (k * 223 + 90 - off * 0.12) % 1100 - 10
        sy_ = (GROUND_Y - ((k * 157 + tl * (28 + 9 * k % 5)) % (GROUND_Y - 120)))
        sz_ = 5 + (k % 3) * 3
        d.polygon([pt(sx_, sy_ - sz_ * 2), pt(sx_ + sz_, sy_), pt(sx_, sy_ + sz_ * 2), pt(sx_ - sz_, sy_)], fill=tuple(min(255, c + 70) for c in top))
    for k in range(-1, 6):  # floor marks scroll at full speed
        x = k * 260 - off % 260
        d.rectangle([x * SS, (GROUND_Y + 78) * SS, (x + 120) * SS, (GROUND_Y + 92) * SS], fill=(118, 120, 150))


def apply_transition(out, sc, tl):
    """Scene-in transition over the previous scene's backdrop: swipe, push, fade or iris."""
    kind, T = sc.get('tin'), 0.42
    if not kind or tl >= T:
        return out
    u = ease_io(tl / T)
    w, h = out.size
    back = background(sc.get('prev_bg', 'indigo')).convert('RGB')
    if kind == 'fade':
        return Image.blend(back.point(lambda v: int(v * 0.35)), out, u)
    if kind == 'iris':
        mask = Image.new('L', (w, h), 0)
        r = u * 1.3 * h
        ImageDraw.Draw(mask).ellipse([w / 2 - r, h * 0.45 - r, w / 2 + r, h * 0.45 + r], fill=255)
        res = back.copy()
        res.paste(out, (0, 0), mask)
        if u < 0.98:
            ImageDraw.Draw(res).ellipse([w / 2 - r, h * 0.45 - r, w / 2 + r, h * 0.45 + r], outline=(255, 255, 255), width=int(10 * SS))
        return res
    canvas = back.copy()
    if kind == 'push':
        canvas = Image.new('RGB', (w, h), (6, 8, 24))
        canvas.paste(back, (-int(u * 0.4 * w), 0))
    x = int((1 - u) * w)
    canvas.paste(out, (x, 0))
    cd = ImageDraw.Draw(canvas)
    if u < 0.97:
        cd.rectangle([x - 18 * SS, 0, x, h], fill=(255, 255, 255))
        for j in range(7):  # speed lines trailing the swipe
            ly = int(h * (0.1 + 0.13 * j))
            cd.rectangle([min(x - 18 * SS - 2, x - int((200 + 90 * j % 5) * SS * (1 - u))), ly, x - 18 * SS, ly + 6 * SS], fill=(255, 255, 255))
    return canvas


PILLS = {
    'red': ((232, 40, 56), (255, 255, 255)),
    'white': ((255, 255, 255), (10, 10, 10)),
    'green': ((70, 224, 120), (8, 24, 14)),
}


_PHOTO = {}


def paste_photo(img, pr, tl, dur):
    """B-roll photo inside the board: rounded corners, pop-in, slow Ken Burns zoom."""
    k = (tl - pr.get('t', 0.7)) / 0.3
    if k <= 0:
        return
    f = pr['file']
    if f not in _PHOTO:
        _PHOTO[f] = Image.open(f).convert('RGB')
    im = _PHOTO[f]
    bw, bh = 410, 560
    sc_ = clamp(out_back(clamp(k)), 0, 1.08)
    w, h = int(bw * sc_ * SS), int(bh * sc_ * SS)
    if w < 20 or h < 20:
        return
    z = 1.0 + 0.10 * clamp(tl / max(dur, 1))
    iw, ih = im.size
    ar = bw / bh
    cw = iw if iw / ih < ar else ih * ar
    ch = cw / ar
    cw, ch = cw / z, ch / z
    x0, y0 = (iw - cw) / 2, (ih - ch) / 2
    tile = im.resize((w, h), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch)).convert('RGBA')
    mask = Image.new('L', (w, h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, w - 1, h - 1], radius=int(26 * SS), fill=255)
    cx_, cy_ = pr.get('x', 695) * SS, pr.get('y', 950) * SS
    img.paste(tile, (int(cx_ - w / 2), int(cy_ - h / 2)), mask)
    ImageDraw.Draw(img).rounded_rectangle([int(cx_ - w / 2), int(cy_ - h / 2), int(cx_ + w / 2), int(cy_ + h / 2)], radius=int(26 * SS), outline=(255, 255, 255), width=int(5 * SS))


def paste_icon(img, pr, tl):
    """Free SVG icon (Lucide/Tabler) inside the board: pops in, floats gently, yellow with a soft glow."""
    import svgicon
    k = (tl - pr.get('t', 0.7)) / 0.3
    if k <= 0:
        return
    base = 300
    ic = svgicon.load_icon(pr.get('ref', ''), base * SS // 2, (255, 214, 10))
    if ic is None:
        return
    s_ = clamp(out_back(clamp(k)), 0, 1.1)
    w = max(8, int(base * s_ * SS))
    tile = ic.resize((w, w), Image.LANCZOS)
    cx_, cy_ = pr.get('x', 695) * SS, (pr.get('y', 940) + math.sin(tl * 2.2) * 9) * SS
    glow = tile.filter(ImageFilter.GaussianBlur(14 * SS))
    glow.putalpha(glow.getchannel('A').point(lambda v: int(v * 0.5)))
    pos = (int(cx_ - w / 2), int(cy_ - w / 2))
    img.alpha_composite(glow, dest=pos)
    img.alpha_composite(tile, dest=pos)


def draw_outro(d, o, tl):
    """Ending card: FOLLOW slams in, FOR MORE pops, handle pill slides up. White text + thick black stroke works on black and on any dark colour."""
    t0 = o.get('t', 0.35)
    k = (tl - t0) / 0.18
    if k > 0:
        s = lerp(3.2, 1.0, ease_out(clamp(k)))
        dtext(d, 540, 290, o.get('word1', 'FOLLOW'), 190 * s, (255, 255, 255), stroke=int(14 * s), stroke_fill=(0, 0, 0))
    k = (tl - t0 - 0.45) / 0.3
    if k > 0:
        sc_ = clamp(out_back(clamp(k)), 0, 1.25)
        dtext(d, 540, 424, o.get('word2', 'FOR MORE'), 92 * sc_, (255, 214, 10), stroke=int(9 * sc_), stroke_fill=(0, 0, 0))
    k = (tl - t0 - 0.9) / 0.35
    if k > 0:
        u = ease_out(clamp(k))
        fill, ink = PILLS.get(o.get('pill', 'red'), PILLS['red'])
        text = o.get('handle', '')
        px = min(56.0, 860.0 / max(1, len(text) * 0.62))
        pulse = 1 + 0.035 * math.sin((tl - t0) * 7) if k > 1 else 1
        wd, ht = (twidth(text, px) + 90) * pulse, 96 * pulse
        y = 530 + 70 * (1 - u)
        d.rounded_rectangle([(540 - wd / 2) * SS, (y - ht / 2 + 8) * SS, (540 + wd / 2) * SS, (y + ht / 2 + 8) * SS], radius=ht / 2 * SS, fill=(0, 0, 0))
        d.rounded_rectangle([(540 - wd / 2) * SS, (y - ht / 2) * SS, (540 + wd / 2) * SS, (y + ht / 2) * SS], radius=ht / 2 * SS, fill=fill, outline=(255, 255, 255), width=5 * SS)
        dtext(d, 540, y + 2, text, px * pulse, ink)


def draw_prop(d, pr, tl, gframe, hands):
    return S.draw_prop(d, pr, tl, gframe, hands)


def cam_target(kind, head, sc=None):
    bd = (sc or {}).get('bd') or {}
    fc = (sc or {}).get('face', 1)
    if kind == 'hookface':
        return (head[0] + 20 * fc, head[1] + 60, 2.45)
    if kind == 'face':
        return (head[0] + 30 * fc, head[1] + 70, 2.05)
    if kind == 'prop':
        return (700 + bd.get('dx', 0), 960 + bd.get('dy', 0), 1.85)
    if kind == 'low':
        return (540, 1010, 1.25)
    if kind == 'far':
        return (540, 960, 1.0)
    return (540, 900, 1.08)


def shots_of(sc):
    shots = list(sc.get('shots') or [])
    if sc.get('stamp'):  # the verdict stamp always lands on a wide shot so it is fully visible
        ts = sc['stamp']['t'] - 0.05
        shots = [x for x in shots if x['t'] < ts] + [{'t': ts, 'cam': 'wide'}]
    return shots


def cam_kind(sc, tl):
    kind = 'wide'
    for sh in shots_of(sc):
        if sh['t'] <= tl:
            kind = sh['cam']
    return kind


def cam_at(sc, tl, head):
    shots = shots_of(sc)
    cur = cam_target('wide', head, sc)
    prev = cur
    t_start, tdur, tpun = 0.0, 0.42, 0.07
    ckind = 'wide'
    for sh in shots:
        if sh['t'] <= tl:
            prev = cur
            ckind = sh['cam']
            cur = cam_target(sh['cam'], head, sc)
            t_start = sh['t']
            tdur, tpun = sh.get('dur', 0.42), sh.get('punch', 0.07)
        else:
            break
    u = ease_io((tl - t_start) / tdur) if t_start > 0 else 1.0
    cx, cy, z = lerp(prev[0], cur[0], u), lerp(prev[1], cur[1], u), lerp(prev[2], cur[2], u)
    punch = tpun * (1 - ease_out((tl - t_start) / 0.22)) if t_start > 0 else 0.0
    push = 0.06 * clamp((tl - t_start) / 2.4) if ckind in ('face', 'hookface', 'prop', 'low') else 0.025 * clamp((tl - t_start) / 3.0)  # slow push-in while a shot holds
    return cx, cy, z * (1 + punch + push)


BD_X0, BD_X1, BD_Y0, BD_Y1 = 470, 920, 640, 1262


def bd_state(bd, tl):
    """None = board at rest, 'gone' = already swooshed out, else a transform dict (pop / slide / drop / grow, in and out)."""
    style = bd.get('style', 'grow')
    side = -1 if bd.get('dx', 0) < 0 else 1
    tout = bd.get('out')
    u_in = clamp(tl / 0.42)
    u_out = clamp((tl - tout) / 0.4) if tout else 0.0
    if u_out >= 1:
        return 'gone'
    if u_in >= 1 and u_out <= 0:
        return None
    bcx, bcy = (BD_X0 + BD_X1) / 2 + bd.get('dx', 0), (BD_Y0 + BD_Y1) / 2 + bd.get('dy', 0)
    st = dict(a=1.0, sx=1.0, sy=1.0, tx=0.0, ty=0.0, px=bcx, py=bcy)
    if u_out <= 0:
        u = u_in
        if style == 'pop':
            v = clamp(out_back(u), 0, 1.12)
            st.update(sx=v, sy=v, a=clamp(u * 3))
        elif style == 'slide':
            st.update(tx=(1 - ease_out(u)) * side * 620, a=clamp(u * 4))
        elif style == 'drop':
            st.update(ty=-(1 - out_back(u)) * 900, a=clamp(u * 4))
        else:
            st.update(sx=ease_out(u), a=clamp(u * 4), px=(BD_X0 if side > 0 else BD_X1) + bd.get('dx', 0))
    else:
        e = ease_io(u_out)
        if style == 'pop':
            st.update(sx=1 - e, sy=1 - e, a=1 - e)
        elif style == 'slide':
            st.update(tx=e * side * 700)
        elif style == 'drop':
            st.update(ty=-e * 1000)
        else:
            st.update(sx=1 - e, a=1 - e, px=(BD_X0 if side > 0 else BD_X1) + bd.get('dx', 0))
    return st


def xf_layer(layer, st):
    sx, sy = max(st['sx'], 0.02), max(st['sy'], 0.02)
    pxs, pys = st['px'] * SS, st['py'] * SS
    tx, ty = st['tx'] * SS, st['ty'] * SS
    out = layer.transform(layer.size, Image.AFFINE, (1 / sx, 0, pxs - (pxs + tx) / sx, 0, 1 / sy, pys - (pys + ty) / sy), Image.BILINEAR)
    if st['a'] < 1:
        out.putalpha(out.getchannel('A').point(lambda v: int(v * st['a'])))
    return out


def render_scene_frame(sc, tl, gframe, sc_index):
    img = background(sc.get('bg', 'indigo')).copy().convert('RGBA')
    d = ImageDraw.Draw(img)
    _TIE_STYLE[0] = sc.get('tie', 'tie')
    walk = sc.get('walk', 0)
    off = sc_index * 700 + 560 * walk * (ease_out(tl / walk) if tl < walk else 1.0)
    if not MONO and sc.get('bg') not in FLAT_THEMES:
        decor(img, sc, tl, off)
    d = ImageDraw.Draw(img)
    if sc.get('money') and not MONO:
        money_rain(d, tl)
    wide_now = cam_kind(sc, tl) == 'wide'
    if sc.get('num') is not None and wide_now:
        k = clamp(tl / 0.35)
        r = 78 * clamp(out_back(k), 0, 1.2)
        dcircle(d, 540, 300, r, outline=AMBER, fill=(40, 34, 10), w=9)
        dtext(d, 540, 304, str(sc['num']), 96 * clamp(out_back(k), 0, 1.2), AMBER)
    if sc.get('title') and wide_now:
        lines = wrap(sc['title'].upper(), 74, 930)
        k = clamp((tl - 0.04) / 0.26)
        sz = 74 * (1 + 0.55 * (1 - ease_out(k)))
        fade = clamp((tl - 0.02) / 0.12)
        for i, l in enumerate(lines):
            col = tuple(int(lerp(theme_of(sc.get('bg', 'indigo'))[0][j], INK[j], fade)) for j in range(3))
            dtext(d, 540, (470 if sc.get('num') is not None else 330) + i * 92, l, sz, col, stroke=7, stroke_fill=(10, 12, 34))
    hands = {}
    head = (540, 760)
    blink = ((tl + sc_index * 0.9) % 3.3) < 0.12
    bd = sc.get('bd') or {}
    bst = bd_state(bd, tl) if sc.get('board') else 'gone'
    bdx, bdy = bd.get('dx', 0), bd.get('dy', 0)
    if bst != 'gone':
        lay = img if bst is None else Image.new('RGBA', img.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(lay)
        ld.rounded_rectangle([(BD_X0 + bdx + 12) * SS, (BD_Y0 + bdy + 12) * SS, (BD_X1 + bdx + 12) * SS, (BD_Y1 + bdy + 12) * SS], radius=34 * SS, fill=(6, 8, 24))
        ld.rounded_rectangle([(BD_X0 + bdx) * SS, (BD_Y0 + bdy) * SS, (BD_X1 + bdx) * SS, (BD_Y1 + bdy) * SS], radius=34 * SS, fill=(18, 22, 58), outline=(255, 255, 255), width=7 * SS)
        if bst is not None:
            img.alpha_composite(xf_layer(lay, bst))
            d = ImageDraw.Draw(img)
    fct = sc.get('face', 1)
    for a in sc.get('actors', []):
        scl = a.get('scale', SCALE)
        if '_anim' in a:
            st = a['_anim'][min(int(round(tl * FPS)), len(a['_anim']) - 1)]
            pose = st['pose']
            if walk and tl < walk + 0.25:  # walking in place while the background moves
                pose = lerp_pose(walk_pose(tl, pose), pose, ease_io(clamp((tl - walk) / 0.25)))
            J = figure(pose, st['x'], fct, scl)
            hands['lHand'], hands['rHand'] = J['lHand'], J['rHand']
            head = J['head']
            draw_figure(d, J, fct, scl, st, blink, gframe)
        else:
            pose, x, f, mouth = actor_at(a, tl)
            pose = dict(pose)
            pose['t'] += math.sin(tl * 2.6) * 1.1
            pose['bob'] += math.sin(tl * 2.6 + 1) * 2.2
            J = figure(pose, x, f, scl)
            hands['lHand'], hands['rHand'] = J['lHand'], J['rHand']
            head = J['head']
            draw_figure(d, J, f, scl, mouth, blink, gframe)
    if bst != 'gone' or not sc.get('board'):
        tgt = img if (bst is None or not sc.get('board')) else Image.new('RGBA', img.size, (0, 0, 0, 0))
        td = ImageDraw.Draw(tgt)
        for pr in sc.get('props', []):
            if pr.get('kind') == 'photo':
                paste_photo(tgt, pr, tl, sc['dur'])
                td = ImageDraw.Draw(tgt)
            elif pr.get('kind') == 'icon':
                paste_icon(tgt, pr, tl)
                td = ImageDraw.Draw(tgt)
            else:
                draw_prop(td, pr, tl, gframe, hands)
        if tgt is not img:
            img.alpha_composite(xf_layer(tgt, bst))
        d = ImageDraw.Draw(img)
    if sc.get('outro'):
        draw_outro(d, sc['outro'], tl)
    flash = 0
    if sc.get('stamp'):
        flash = draw_stamp(img, sc['stamp'], tl)
    if flash > 0:
        col = STAMPS[sc['stamp']['kind']][1]
        img = Image.blend(img, Image.new('RGBA', img.size, (*col, 255)), 0.22 * flash)
    # camera: shot list (wide / face close-up / prop close-up), handheld drift, slam shakes
    cx, cy, z = cam_at(sc, tl, head)
    close = cam_kind(sc, tl) in ('face', 'hookface', 'prop')
    amp = 2.0 if close else 1.0  # close-ups get a livelier handheld sway
    cx += (math.sin(tl * 1.3) * 7 + math.sin(tl * 0.55 + sc_index) * 5 * (amp - 1)) * amp
    cy += (math.cos(tl * 1.7) * 6 + math.cos(tl * 0.7 + sc_index) * 4 * (amp - 1)) * amp
    z *= 1 + 0.012 * math.sin(tl * 0.9) + 0.05 * (1 - ease_out(tl / 0.18))
    z *= lerp(1.0, sc.get('zoom', 1.05), ease_io(tl / sc['dur']))
    ox = oy = 0.0
    shakes = [(0.06, 0.30, 12)]  # title slam
    if sc.get('stamp'):
        shakes.append((sc['stamp']['t'], 0.45, 26))
    if sc.get('outro'):
        shakes.append((sc['outro'].get('t', 0.35) + 0.12, 0.5, 30))
    for t0, dur, amp0 in shakes:
        k = tl - t0
        if 0 <= k < dur:
            amp = amp0 * (1 - k / dur) * SS
            ox += math.sin(k * 95) * amp
            oy += math.cos(k * 83) * amp
    cw, ch = W * SS / z, H * SS / z
    x0 = clamp(cx * SS - cw / 2 + ox, 0, W * SS - cw)
    y0 = clamp(cy * SS - ch / 2 + oy, 0, H * SS - ch)
    out = img.convert('RGB').resize((W * SS, H * SS), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))
    out = apply_transition(out, sc, tl)
    HOOK_SCENE[0] = (sc_index == 0)
    draw_caption(ImageDraw.Draw(out), sc['_chunks'], tl)  # captions stay fixed on screen whatever the camera does
    out = out.resize((W, H), Image.LANCZOS)
    if MONO:  # safety net: any leftover colour (stamps, props, photos) becomes grey; pure black and white look
        out = out.convert('L').point(lambda v: min(255, int(v * 1.08))).convert('RGB')
    return out


_orig_synth = S.synth


def synth(kind):
    if kind == 'slam':
        n = np.arange(int(SR * 0.7)) / SR
        rng = np.random.RandomState(5)
        boom = 1.0 * np.sin(2 * np.pi * (46 + 60 * np.exp(-14 * n)) * n) * np.exp(-6.5 * n)
        crack = 0.6 * rng.uniform(-1, 1, n.size) * np.exp(-55 * n)
        return np.clip(boom + crack, -1, 1)
    return _orig_synth(kind)


def build_sfx(spec):
    ev, t0 = [], 0.0
    for sc in spec['scenes']:
        ev.append((t0, 'whoosh', 0.5))
        ev.append((t0 + 0.10, 'slam', 0.8))
        for sh in sc.get('shots', []):
            if sh['t'] > 0.2:
                ev.append((t0 + sh['t'] - 0.08, 'whoosh', 0.38))
        if sc.get('board'):
            ev.append((t0 + 0.05, 'whoosh', 0.35))
            if (sc.get('bd') or {}).get('out'):
                ev.append((t0 + sc['bd']['out'], 'whoosh', 0.35))
        for pr in sc.get('props', []):
            if pr['kind'] in ('coin', 'bill', 'box', 'phone', 'laptop', 'warning', 'siren', 'card', 'bubble', 'check', 'cross', 'chart', 'photo', 'icon'):
                ev.append((t0 + pr.get('t', 0), 'pop', 0.45))
        if sc.get('outro'):
            ot = sc['outro'].get('t', 0.35)
            ev.append((t0 + ot + 0.12, 'slam', 1.0))
            ev.append((t0 + ot + 0.45, 'pop', 0.5))
            ev.append((t0 + ot + 0.9, 'whoosh', 0.4))
            ev.append((t0 + ot + 1.25, 'ding', 0.5))
        if sc.get('stamp'):
            k = sc['stamp']['kind']
            ev.append((t0 + sc['stamp']['t'], 'slam', 1.0))
            ev.append((t0 + sc['stamp']['t'] + 0.08, 'ding' if k == 'legal' else 'buzz', 0.55))
        t0 += sc['dur']
    return ev, t0


S.draw_figure = draw_figure
S.chunk_words = chunk_words
S.background = background
S.render_scene_frame = render_scene_frame
S.synth = synth
S.build_sfx = build_sfx

if __name__ == '__main__':
    S.main()
