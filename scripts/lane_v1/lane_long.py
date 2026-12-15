#!/usr/bin/env python3
"""
Long-form (16:9, 1920x1080) renderer for the finance channel. Same presenter and lip-sync as the Shorts (stickman.py + lane_render.py),
shown as a sprite on the left; the right side is a "stage" that shows one explainer visual per beat:
icon (free SVG), bullets, stat counter, compare (legal vs illegal), flow (who pays whom), quote bubble, call-to-action,
and draw (shapes written by the AI: circle, box, line, arrow, text, icon; invalid items are skipped).
A visual may enter with trans = whip | smear (fast slide with a horizontal streak).
Chapter title cards, karaoke captions, progress bar, slow camera drift.
usage: python3 lane_long.py spec.json out.mp4 [--voice v.wav] [--bed bed.wav]
       python3 lane_long.py spec.json x.mp4 --still SECONDS out.png
       python3 lane_long.py --thumb out.png "BIG TEXT" theme
"""
import os, sys, json, math, re, subprocess
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
import stickman as S
S.FPS = 24
import lane_render as L
import svgicon

W, H, FPS = 1920, 1080, 24
MONO = os.environ.get('LANE_LOOK', 'mono').lower() != 'color'  # pure black and white is the default for all videos; only LANE_LOOK=color brings colour back (the old LONG_LOOK workflow input is ignored)
K = 2  # supersampling for the stage and the presenter sprite
YEL, WHITE, GREEN, RED, AMB = (255, 214, 10), (255, 255, 255), (70, 224, 120), (255, 92, 92), (255, 170, 40)
PANEL = (18, 22, 58)
if MONO:
    YEL, GREEN, RED, AMB, PANEL = (255, 255, 255), (255, 255, 255), (125, 125, 125), (190, 190, 190), (7, 7, 9)
STAGE = (740, 110, 1100, 700)  # x, y, w, h on screen
SPR = (600, 740, 600)          # sprite layer w, h, and the figure-space y that maps to layer y = 0
VCOL = {'legal': (GREEN, 'LEGAL'), 'illegal': (RED, 'ILLEGAL'), 'scam': (RED, 'SCAM'), 'risky': (AMB, 'RISKY'), 'depends': (AMB, 'DEPENDS')}
clamp, lerp, ease_out, ease_io, out_back = S.clamp, S.lerp, S.ease_out, S.ease_io, S.out_back


# ------------------------------------------------------------------ text helpers (K x supersampled layers)
def fnt(px):
    return S.font(int(px * K))


def T(d, x, y, s, px, fill=WHITE, stroke=0, anchor='mm', sf=(8, 8, 20)):
    d.text((x * K, y * K), s, font=fnt(px), fill=fill, anchor=anchor, stroke_width=int(stroke * K), stroke_fill=sf)


def tw(s, px):
    return fnt(px).getlength(s) / K


def wrapt(s, px, maxw, maxlines=3):
    words, lines, cur = str(s).split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if tw(t, px) <= maxw or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    if len(lines) > maxlines:
        lines = lines[:maxlines]
        lines[-1] = lines[-1].rstrip('.,;:') + '...'
    return lines


def RR(d, box, r, fill=None, outline=None, w=0):
    d.rounded_rectangle([box[0] * K, box[1] * K, box[2] * K, box[3] * K], radius=r * K, fill=fill, outline=outline, width=int(w * K))


def paste_ic(img, ref, cx, cy, size, color=YEL, glow=False, alpha=1.0):
    ic = svgicon.load_icon(ref, int(size * K), color)
    if ic is None:
        return
    if alpha < 1:
        ic = ic.copy()
        ic.putalpha(ic.getchannel('A').point(lambda v: int(v * alpha)))
    pos = (int((cx - size / 2) * K), int((cy - size / 2) * K))
    if glow:
        g = ic.filter(ImageFilter.GaussianBlur(10 * K))
        g.putalpha(g.getchannel('A').point(lambda v: int(v * 0.55)))
        img.alpha_composite(g, dest=pos)
    img.alpha_composite(ic, dest=pos)


def appear(tl, t0, dur=0.35):
    return clamp((tl - t0) / dur)


# ------------------------------------------------------------------ stage visuals (local coords 1100 x 700)
def v_icon(img, d, v, tl, dur):
    u = appear(tl, 0.15)
    pulse = 1 + 0.035 * math.sin(tl * 2.4)
    paste_ic(img, v.get('ref', 'builtin:coin'), 550, 235 + math.sin(tl * 1.7) * 6, 330 * clamp(out_back(u), 0, 1.1) * pulse, YEL, True)
    ls = wrapt(v.get('heading', ''), 62, 960, 2)
    for i, l in enumerate(ls):
        T(d, 550, 455 + i * 70, l, 62, WHITE, 5)
    if v.get('caption') and tl > 0.9:
        a = appear(tl, 0.9)
        cl = wrapt(v['caption'], 36, 900, 2)
        for i, l in enumerate(cl):
            T(d, 550, 455 + len(ls) * 70 + 28 + i * 46 - (1 - a) * 14, l, 36, (205, 214, 255))


def v_bullets(img, d, v, tl, dur):
    ls = wrapt(v.get('heading', ''), 54, 1000, 2)
    for i, l in enumerate(ls):
        T(d, 550, 70 + i * 62, l, 54, YEL, 4)
    items = (v.get('items') or [])[:4]
    y0 = 110 + len(ls) * 62 + 40
    n = max(1, len(items))
    step = max(0.9, (dur - 1.8) / n)
    for i, it in enumerate(items):
        t0 = 0.8 + i * step * 0.85
        a = appear(tl, t0, 0.35)
        if a <= 0:
            continue
        y = y0 + i * 118
        x = 70 + (1 - ease_out(a)) * 160
        RR(d, (x - 20, y - 46, x + 960, y + 46), 24, (34, 40, 96), (255, 255, 255), 3)
        d.ellipse([(x + 8) * K, (y - 16) * K, (x + 40) * K, (y + 16) * K], fill=YEL)
        T(d, x + 64, y, wrapt(it, 40, 850, 1)[0], 40, WHITE, 0, 'lm')


def v_stat(img, d, v, tl, dur):
    T(d, 550, 110, v.get('label', '')[:60], 46, (205, 214, 255))
    val = float(v.get('value') or 0)
    k = ease_out(clamp((tl - 0.4) / 1.4))
    cur = val * k
    txt = (v.get('prefix') or '') + (f'{int(round(cur)):,}' if abs(val) >= 10 or float(val).is_integer() else f'{cur:.1f}') + (v.get('suffix') or '')
    px = 200 if len(txt) < 9 else 150
    s = 1 + 0.05 * (1 - ease_out(clamp((tl - 1.8) / 0.4))) if tl > 1.8 else 1
    T(d, 550, 340, txt, px * s, GREEN, 9)
    if v.get('note') and tl > 1.2:
        for i, l in enumerate(wrapt(v['note'], 40, 950, 2)):
            T(d, 550, 530 + i * 52, l, 40, WHITE, 3)


def v_compare(img, d, v, tl, dur):
    cols = [(v.get('left') or {}, 40, GREEN if v.get('left_good', True) else RED), (v.get('right') or {}, 570, RED if v.get('left_good', True) else GREEN)]
    for ci, (c, x0, col) in enumerate(cols):
        a = appear(tl, 0.2 + ci * 0.35, 0.4)
        if a <= 0:
            continue
        dy = (1 - ease_out(a)) * 90
        RR(d, (x0, 50 + dy, x0 + 490, 650 + dy), 30, (28, 34, 86), col, 6)
        RR(d, (x0, 50 + dy, x0 + 490, 140 + dy), 30, col)
        T(d, x0 + 245, 95 + dy, str(c.get('title', ''))[:22].upper(), 44, (10, 14, 30))
        for i, it in enumerate((c.get('items') or [])[:3]):
            ta = appear(tl, 0.9 + ci * 0.3 + i * 0.7, 0.35)
            if ta <= 0:
                continue
            y = 215 + i * 140 + dy
            paste_ic(img, 'builtin:check' if col == GREEN else 'builtin:x', x0 + 52, y, 54, col, False, ta)
            for j, l in enumerate(wrapt(it, 36, 370, 3)):
                T(d, x0 + 96, y - 20 + j * 42 + (1 - ta) * 10, l, 36, WHITE, 0, 'lm')


def v_flow(img, d, v, tl, dur):
    ls = wrapt(v.get('heading', ''), 50, 1000, 1)
    T(d, 550, 70, ls[0] if ls else '', 50, YEL, 4)
    nodes = (v.get('nodes') or ['You', 'Platform', 'Client'])[:3]
    edges = (v.get('edges') or [])[:2]
    xs = [170, 550, 930]
    n = len(nodes)
    xs = xs if n == 3 else ([250, 850] if n == 2 else [550])
    for i, (nm, x) in enumerate(zip(nodes, xs)):
        a = appear(tl, 0.2 + i * 0.5, 0.35)
        if a <= 0:
            continue
        s = clamp(out_back(a), 0, 1.08)
        w, h = 250 * s, 150 * s
        RR(d, (x - w / 2, 330 - h / 2, x + w / 2, 330 + h / 2), 28, (40, 46, 120), WHITE, 5)
        if s > 0.9:
            for j, l in enumerate(wrapt(nm, 38, 220, 2)):
                T(d, x, 330 + (j - (len(wrapt(nm, 38, 220, 2)) - 1) / 2) * 44, l, 38, WHITE)
    for i in range(n - 1):
        a = appear(tl, 0.9 + i * 0.6, 0.4)
        if a <= 0:
            continue
        mx = (xs[i] + xs[i + 1]) / 2
        paste_ic(img, 'builtin:arrow', mx, 330, 90, YEL, False, a)
        if i < len(edges) and edges[i]:
            for j, l in enumerate(wrapt(edges[i], 30, 230, 3)):
                T(d, mx, 195 + j * 36, l, 30, (205, 214, 255))
        if a >= 1 and n > 1:  # coin travelling along the arrow
            ph = (tl * 0.9 + i * 0.4) % 1.0
            cx = xs[i] + 125 + (xs[i + 1] - xs[i] - 250) * ph
            d.ellipse([(cx - 17) * K, (330 + 62 - 17) * K, (cx + 17) * K, (330 + 62 + 17) * K], fill=YEL, outline=(120, 80, 0), width=3 * K)
            T(d, cx, 392, '$', 22, (120, 80, 0))
    if v.get('caption') and tl > 1.8:
        for j, l in enumerate(wrapt(v['caption'], 38, 960, 2)):
            T(d, 550, 560 + j * 48, l, 38, WHITE, 3)


def v_quote(img, d, v, tl, dur):
    a = appear(tl, 0.15, 0.4)
    s = clamp(out_back(a), 0, 1.05)
    cx, cy, w, h = 550, 300, 980 * s, 380 * s
    RR(d, (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2), 44, WHITE, (10, 12, 30), 6)
    d.polygon([((cx - w / 2 + 6) * K, (cy + 40) * K), ((cx - w / 2 - 60) * K, (cy + 110) * K), ((cx - w / 2 + 6) * K, (cy + 110) * K)], fill=WHITE)
    if s > 0.95:
        ls = wrapt('"' + str(v.get('text', '')).strip('"') + '"', 54, 860, 4)
        for i, l in enumerate(ls):
            T(d, cx, cy + (i - (len(ls) - 1) / 2) * 68, l, 54, (14, 16, 40))
    if v.get('caption') and tl > 1.0:
        for j, l in enumerate(wrapt(v['caption'], 36, 950, 2)):
            T(d, 550, 560 + j * 46, l, 36, (205, 214, 255))


def v_cta(img, d, v, tl, dur):
    paste_ic(img, 'builtin:users', 550, 190, 230 * clamp(out_back(appear(tl, 0.1)), 0, 1.1), YEL, True)
    T(d, 550, 395, v.get('heading', 'FOLLOW FOR MORE'), 84, WHITE, 7)
    k = appear(tl, 0.7, 0.4)
    if k > 0:
        text = v.get('handle', '')
        px = min(58, 900 / max(1, len(text) * 0.62))
        wd = tw(text, px) + 100
        y = 520 + (1 - ease_out(k)) * 50
        RR(d, (550 - wd / 2, y - 48, 550 + wd / 2, y + 48), 48, (232, 40, 56), WHITE, 5)
        T(d, 550, y + 2, text, px, WHITE)


def _num(v, lo, hi, dflt):
    try:
        return max(lo, min(hi, float(v)))
    except Exception:
        return dflt


def v_draw(img, d, v, tl, dur):
    """AI-written drawing: a short list of shapes (circle, box, line, arrow, text, icon) on a 0-100 grid. Bad items are skipped, never fatal."""
    X = lambda x: 60 + _num(x, 0, 100, 50) * 9.8
    Y = lambda y: 120 + _num(y, 0, 100, 50) * 5.2
    fillc = (12, 12, 14) if MONO else (34, 40, 96)
    if v.get('title'):
        T(d, 550, 58, str(v['title'])[:44], 50, YEL, 4)
    sh = [s for s in (v.get('shapes') or []) if isinstance(s, dict)][:10]
    n = max(1, len(sh))
    step = min(0.8, max(0.25, dur * 0.6 / n))
    for i, s in enumerate(sh):
        a = appear(tl, 0.3 + i * step, 0.45)
        if a <= 0:
            continue
        k = str(s.get('k', '')).lower()
        label = str(s.get('t', ''))[:26]
        x, y = X(s.get('x')), Y(s.get('y'))
        try:
            if k == 'circle':
                r = _num(s.get('r'), 3, 24, 9) * 6 * clamp(out_back(a), 0, 1.1)
                d.ellipse([(x - r) * K, (y - r) * K, (x + r) * K, (y + r) * K], fill=fillc, outline=WHITE, width=6 * K)
                if label and a > 0.8:
                    for j, l in enumerate(wrapt(label, 32, r * 1.7, 2)):
                        T(d, x, y + (j - (len(wrapt(label, 32, r * 1.7, 2)) - 1) / 2) * 38, l, 32)
            elif k == 'box':
                w = _num(s.get('w'), 8, 60, 24) * 9.8 / 2 * clamp(out_back(a), 0, 1.08)
                h = _num(s.get('h'), 6, 40, 14) * 5.2 / 2 * clamp(out_back(a), 0, 1.08)
                RR(d, (x - w, y - h, x + w, y + h), 22, fillc, WHITE, 6)
                if label and a > 0.8:
                    ls = wrapt(label, 34, w * 1.8, 3)
                    for j, l in enumerate(ls):
                        T(d, x, y + (j - (len(ls) - 1) / 2) * 40, l, 34)
            elif k in ('line', 'arrow'):
                x2, y2 = X(s.get('x2')), Y(s.get('y2'))
                ex, ey = x + (x2 - x) * ease_out(a), y + (y2 - y) * ease_out(a)
                d.line([x * K, y * K, ex * K, ey * K], fill=WHITE, width=7 * K)
                if k == 'arrow' and a >= 1:
                    ang = math.atan2(y2 - y, x2 - x)
                    p = [(x2, y2), (x2 - 34 * math.cos(ang - 0.45), y2 - 34 * math.sin(ang - 0.45)), (x2 - 34 * math.cos(ang + 0.45), y2 - 34 * math.sin(ang + 0.45))]
                    d.polygon([(px * K, py * K) for px, py in p], fill=WHITE)
                if label and a > 0.6:
                    T(d, (x + x2) / 2, (y + y2) / 2 - 30, label, 30, (205, 214, 255) if not MONO else (190, 190, 190))
            elif k == 'text':
                px = _num(s.get('s'), 20, 64, 40)
                for j, l in enumerate(wrapt(label, px, 900, 2)):
                    T(d, x, y + j * px * 1.15 - (1 - a) * 12, l, px, WHITE, 3)
            elif k == 'icon':
                nm = str(s.get('n', 'coin'))
                nm = nm if nm in svgicon.BUILTIN else 'coin'
                paste_ic(img, 'builtin:' + nm, x, y, _num(s.get('r'), 4, 24, 10) * 12 * clamp(out_back(a), 0, 1.1), YEL, True, a)
        except Exception:
            continue


VIS = {'icon': v_icon, 'bullets': v_bullets, 'stat': v_stat, 'compare': v_compare, 'flow': v_flow, 'quote': v_quote, 'cta': v_cta, 'draw': v_draw}


def draw_stage(sc, tl):
    lay = Image.new('RGBA', (STAGE[2] * K, STAGE[3] * K), (0, 0, 0, 0))
    d = ImageDraw.Draw(lay)
    RR(d, (6, 14, STAGE[2] - 2, STAGE[3] - 2), 40, (5, 6, 20, 200))
    RR(d, (0, 0, STAGE[2] - 8, STAGE[3] - 14), 40, PANEL, WHITE, 6)
    v = sc.get('vis') or {}
    VIS.get(v.get('type'), v_icon)(lay, d, v, tl, sc['dur'])
    vd = sc.get('verdict')
    if vd in VCOL and tl > sc.get('vt', 2.0):
        col, label = VCOL[vd]
        a = appear(tl, sc.get('vt', 2.0), 0.25)
        s = lerp(2.2, 1.0, ease_out(a))
        px = 46 * s
        wd = tw(label, px) + 60 * s
        cx, cy = STAGE[2] - 170, 62
        RR(d, (cx - wd / 2, cy - 36 * s, cx + wd / 2, cy + 36 * s), 18, (10, 12, 30), col, 7)
        T(d, cx, cy + 2, label, px, col)
    u = appear(tl, 0, 0.38)
    if u < 1:
        sc_ = 0.9 + 0.1 * clamp(out_back(u), 0, 1.1)
        w, h = lay.size
        lay2 = lay.resize((max(8, int(w * sc_)), max(8, int(h * sc_))), Image.BILINEAR)
        lay2.putalpha(lay2.getchannel('A').point(lambda x: int(x * u)))
        out = Image.new('RGBA', lay.size, (0, 0, 0, 0))
        out.alpha_composite(lay2, dest=((w - lay2.width) // 2, (h - lay2.height) // 2))
        lay = out
    lay = lay.resize((STAGE[2], STAGE[3]), Image.LANCZOS)
    tr = str(v.get('trans', '')).lower()
    if tr in ('whip', 'smear') and tl < 0.45:
        u2 = ease_out(clamp(tl / 0.45))
        room = W - STAGE[0]
        out = Image.new('RGBA', (room, STAGE[3]), (0, 0, 0, 0))
        dx = int((1 - u2) * (room - 100 if tr == 'whip' else 260))
        streak = int((1 - u2) * (14 if tr == 'whip' else 8))
        for kk in range(streak, -1, -2):  # ghost copies trailing the slide = horizontal smear
            c = lay.copy()
            c.putalpha(c.getchannel('A').point(lambda q, kk=kk: int(q * (0.18 if kk else 1.0))))
            out.alpha_composite(c, dest=(max(0, dx - kk * 22), 0))
        return out
    return lay


# ------------------------------------------------------------------ presenter sprite
def sprite(st, fct, scl, blink, frame):
    img = Image.new('RGBA', (SPR[0] * K, SPR[1] * K), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    J = S.figure(st['pose'], SPR[0] / 2, fct, scl)
    J2 = {k: ((v[0], v[1] - SPR[2]) if isinstance(v, tuple) else v) for k, v in J.items()}
    L.GROUND_Y = S.GROUND_Y - SPR[2]
    L.draw_figure(d, J2, fct, scl, st, blink, frame)
    return img.resize((int(SPR[0] * 0.95), int(SPR[1] * 0.95)), Image.LANCZOS)


# ------------------------------------------------------------------ background, captions
_BG = {}


def bg(style):
    if style in _BG:
        return _BG[style]
    top, bot = L.theme_of(style)
    if MONO:
        top, bot = (0, 0, 0), (9, 9, 11)
    ys = np.linspace(0, 1, H)[:, None, None]
    xs = np.linspace(-1, 1, W)[None, :, None]
    base = np.array(top, float) * (1 - ys) + np.array(bot, float) * ys
    glow = np.clip(1 - ((xs + 0.35) ** 2 * 0.8 + (ys - 0.45) ** 2 * 1.5), 0, 1) ** 2 * (22 if MONO else 40)
    vig = 1 - 0.30 * np.clip(xs ** 2 * 0.5 + ((ys - 0.5) * 1.4) ** 2 * 0.5, 0, 1)
    arr = np.clip((base + glow) * vig, 0, 255)
    arr[965:, :, :] *= 0.62
    arr[962:968, :, :] = 255
    _BG[style] = Image.fromarray(arr.astype(np.uint8)).convert('RGB')
    return _BG[style]


def decor(img, style, tl, idx):
    if MONO:
        return
    top = L.theme_of(style)[0]
    light = tuple(min(255, c + 22) for c in top)
    d = ImageDraw.Draw(img)
    for i, (x, y, r) in enumerate([(160, 180, 70), (1700, 140, 50), (1820, 900, 40), (90, 820, 34), (900, 70, 30), (1500, 640, 26)]):
        d.ellipse([x - r, y - r + math.sin(tl * 0.7 + i + idx) * 9, x + r, y + r + math.sin(tl * 0.7 + i + idx) * 9], fill=light)


def lchunks(words):
    out, cur = [], []
    for w in words:
        cur.append(w)
        if len(cur) >= 6 or sum(len(x[0]) + 1 for x in cur) > 34 or w[0].endswith(('.', '?', '!', ',', ':', ';')):
            out.append(cur)
            cur = []
    if cur:
        out.append(cur)
    return out


def caption(img, chunks, tl):
    act = None
    for ch in chunks:
        if ch[0][1] <= tl:
            act = ch
    if not act or tl > act[-1][2] + 0.5:
        return
    d = ImageDraw.Draw(img)
    px = 58
    f = S.font(px)
    ws = [w[0] for w in act]
    sp = f.getlength(' ') + 4
    total = sum(f.getlength(w) for w in ws) + sp * (len(ws) - 1)
    x = 960 - total / 2
    for w in act:
        wd = f.getlength(w[0])
        on = w[1] <= tl < w[2] + 0.04
        col = L.word_col(w[0], on)
        d.text((x + wd / 2, 1022 + 4), w[0], font=f, fill=(0, 0, 0), anchor='mm', stroke_width=9, stroke_fill=(0, 0, 0))
        d.text((x + wd / 2, 1022), w[0], font=f, fill=col, anchor='mm', stroke_width=8, stroke_fill=(8, 8, 18))
        x += wd + sp


# ------------------------------------------------------------------ frame
def render_frame(sc, tl, gframe, idx, spec_total):
    style = sc.get('bg', 'indigo')
    img = bg(style).copy()
    if sc.get('kind') == 'card':
        d = ImageDraw.Draw(img)
        a = appear(tl, 0.05, 0.4)
        big = Image.new('RGBA', (1920, 1080), (0, 0, 0, 0))
        bd = ImageDraw.Draw(big)
        cy = 470
        if sc.get('num') is not None:
            r = 90 * clamp(out_back(a), 0, 1.15)
            bd.ellipse([960 - r, 260 - r, 960 + r, 260 + r], fill=(40, 34, 10), outline=(255, 170, 40), width=9)
            bd.text((960, 266), str(sc['num']), font=S.font(110 * clamp(out_back(a), 0.1, 1.15)), fill=(255, 170, 40), anchor='mm')
            cy = 560
        else:
            bd.text((960, 330), str(sc.get('eyebrow', '')).upper()[:40], font=S.font(46), fill=YEL, anchor='mm', stroke_width=3, stroke_fill=(8, 8, 18))
        ls = wrapt_1x(sc.get('title', ''), 112, 1600, 3)
        for i, l in enumerate(ls):
            bd.text((960 + (1 - ease_out(a)) * 120, cy + (i - (len(ls) - 1) / 2) * 130), l, font=S.font(112), fill=WHITE, anchor='mm', stroke_width=8, stroke_fill=(8, 8, 18))
        wbar = 520 * ease_out(clamp((tl - 0.3) / 0.7))
        bd.rounded_rectangle([960 - wbar / 2, cy + len(ls) * 70 + 40, 960 + wbar / 2, cy + len(ls) * 70 + 52], radius=6, fill=YEL)
        big.putalpha(big.getchannel('A').point(lambda v: int(v * a)))
        img = img.convert('RGBA')
        decor(img, style, tl, idx)
        img.alpha_composite(big)
        img = img.convert('RGB')
    else:
        img = img.convert('RGBA')
        decor(img, style, tl, idx)
        # presenter
        for a in sc.get('actors', []):
            if '_anim' in a:
                st = a['_anim'][min(int(round(tl * FPS)), len(a['_anim']) - 1)]
                blink = ((tl + idx * 0.9) % 3.3) < 0.12
                L._TIE_STYLE[0] = sc.get('tie', 'tie')
                spr = sprite(st, 1, S.SCALE, blink, gframe)
                img.alpha_composite(spr, dest=(40, 965 - int((S.GROUND_Y - SPR[2]) * 0.95)))
        stage = draw_stage(sc, tl)
        img.alpha_composite(stage, dest=(STAGE[0], STAGE[1]))
        img = img.convert('RGB')
    caption(img, sc.get('_lch', []), tl)
    # progress bar
    gt = sc['_t0'] + tl
    ImageDraw.Draw(img).rectangle([0, H - 7, int(W * gt / max(spec_total, 1)), H], fill=YEL)
    # slow camera drift
    u = tl / max(sc['dur'], 0.1)
    z = 1.0 + 0.03 * (u if idx % 2 == 0 else 1 - u)
    if z > 1.002:
        cw, ch = W / z, H / z
        x0, y0 = (W - cw) * (0.35 if idx % 2 == 0 else 0.5), (H - ch) * 0.4
        img = img.resize((W, H), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))
    return img


def wrapt_1x(s, px, maxw, maxlines):
    f = S.font(px)
    words, lines, cur = str(s).split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if f.getlength(t) <= maxw or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines[:maxlines]


_SPEC = {}


def _job(a):
    i, f, gf = a
    sc = _SPEC['scenes'][i]
    img = render_frame(sc, f / FPS, gf, i, _SPEC['_total'])
    if MONO:
        img = img.convert('L').point(lambda v: min(255, int(v * 1.1))).convert('RGB')
    return img.tobytes()


def prepare(spec, voice):
    g0, t0 = 0, 0.0
    for sc in spec['scenes']:
        sc.setdefault('actors', [])
        sc.setdefault('words', [])
        S.prep_scene(sc, g0)
        sc['_lch'] = lchunks(sc['_words'])
        sc['_t0'] = t0
        n = int(round(sc['dur'] * FPS))
        g0 += n
        t0 += n / FPS
    spec['_total'] = t0
    if voice and os.path.exists(voice):
        env, zcr = S.load_env(voice, g0)
    else:
        env, zcr = S.synth_env(spec)
    S.prep_audio(env, zcr)
    for sc in spec['scenes']:
        S.finish_scene(sc)
    return g0


def thumb(out, text, theme):
    img = bg(theme).copy().convert('RGBA')
    d = ImageDraw.Draw(img)
    img.alpha_composite(Image.new('RGBA', (W, H), (0, 0, 0, 70)))
    pose = dict(S.POSES['present'])
    st = dict(pose=pose, x=300, open=0.6, zn=0.5, beat=0.5, look=0.6, mood='open')
    spr = sprite(st, 1, S.SCALE, False, 0).resize((int(SPR[0] * 1.4), int(SPR[1] * 1.4)), Image.LANCZOS)
    img.alpha_composite(spr, dest=(1130, 1080 - spr.height + 120))
    ls = wrapt_1x(text.upper(), 190, 1100, 3)
    for i, l in enumerate(ls):
        y = 250 + i * 215
        d.text((70, y), l, font=S.font(190), fill=YEL if i % 2 == 0 else WHITE, anchor='lm', stroke_width=14, stroke_fill=(8, 8, 18))
    im = img.convert('RGB')
    if MONO:
        im = im.convert('L').convert('RGB')
    im.resize((1280, 720), Image.LANCZOS).save(out, quality=90)


def main():
    a = sys.argv[1:]
    if a and a[0] == '--thumb':
        thumb(a[1], a[2], a[3] if len(a) > 3 else 'indigo')
        return
    spec = json.load(open(a[0]))
    out = a[1]
    voice = a[a.index('--voice') + 1] if '--voice' in a else None
    bed = a[a.index('--bed') + 1] if '--bed' in a else None
    nfr = prepare(spec, voice)
    if '--still' in a:
        j = a.index('--still')
        t, path = float(a[j + 1]), a[j + 2]
        acc = 0.0
        for i, sc in enumerate(spec['scenes']):
            if t < acc + sc['dur']:
                im = render_frame(sc, t - acc, int(t * FPS), i, spec['_total'])
                if MONO:
                    im = im.convert('L').point(lambda v: min(255, int(v * 1.1))).convert('RGB')
                im.save(path)
                return
            acc += sc['dur']
        return
    total = spec['_total']
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-']
    ai = 1
    if voice:
        cmd += ['-i', voice]
    if bed:
        cmd += ['-stream_loop', '-1', '-i', bed]
    if voice and bed:
        cmd += ['-filter_complex', '[1:a]volume=1.0[v];[2:a]volume=0.10[b];[v][b]amix=inputs=2:duration=first:normalize=0,loudnorm=I=-15:TP=-1.5[a]', '-map', '0:v', '-map', '[a]']
    elif voice:
        cmd += ['-af', 'loudnorm=I=-15:TP=-1.5', '-map', '0:v', '-map', '1:a']
    cmd += ['-c:v', 'libx264', '-preset', os.environ.get('LONG_PRESET', 'veryfast'), '-crf', os.environ.get('LONG_CRF', '23'), '-maxrate', '4M', '-bufsize', '8M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-t', f'{total:.2f}', '-movflags', '+faststart', out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    jobs, gf = [], 0
    for i, sc in enumerate(spec['scenes']):
        for f in range(int(round(sc['dur'] * FPS))):
            jobs.append((i, f, gf))
            gf += 1
    _SPEC.update(spec)
    workers = max(1, min(os.cpu_count() or 1, 4))
    done = 0
    import multiprocessing as mp
    with mp.get_context('fork').Pool(workers) as pool:
        for b in pool.imap(_job, jobs, chunksize=6):
            p.stdin.write(b)
            done += 1
            if done % 1200 == 0:
                print(f'  rendered {done}/{len(jobs)} frames', flush=True)
    p.stdin.close()
    if p.wait() != 0:
        raise SystemExit('ffmpeg failed')
    print(f'wrote {out} ({total:.1f}s, {gf} frames, {workers} workers)')


if __name__ == '__main__':
    main()
