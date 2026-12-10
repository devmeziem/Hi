#!/usr/bin/env python3
"""
Lane renderer entry point: the cartoon presenter look (suit, bow tie, glasses), themed backgrounds and sticker-style board,
layered on top of stickman.py (animation, lip-sync, props, captions, audio all come from there).
usage: python3 lane_render.py spec.json out.mp4 [--voice voice.wav] [--still SECONDS out.png]
"""
import os, sys, math
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image, ImageDraw
import stickman as S
from stickman import *  # noqa: F401,F403
_BG_CACHE = S._BG_CACHE


OUT = (14, 16, 32)
SKIN = (255, 232, 205)
SUIT = (44, 58, 120)
SUIT_HI = (70, 90, 170)
PANTS = (58, 64, 98)
SHIRT = (250, 250, 252)
BOW = (232, 62, 74)
HAIR = (34, 28, 46)


def _mid(a, b, t):
    return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)


def tube(d, pts, w, fill):
    """Sticker-style limb: dark outline, coloured core, round caps."""
    dline(d, pts, w + 9, OUT, 0, 0, 0)
    dline(d, pts, w, fill, 0, 0, 0)


def draw_figure(d, J, f, sc, st, blink, frame, col=INK):
    """Cartoon finance presenter: suit, bow tie, round glasses, expressive face. st: dict(mood, open, zn, look, beat)."""
    if not isinstance(st, dict):
        st = dict(mood=st, open=0.0, zn=0.0, look=0.3, beat=0.0)
    sx = J['hip'][0]
    d.ellipse([(sx - 130 * sc) * SS, (GROUND_Y - 4) * SS, (sx + 130 * sc) * SS, (GROUND_Y + 26 * sc) * SS], fill=(8, 10, 28))
    wl, wa = 21 * sc, 15 * sc
    # legs + shoes
    for k, fk in (('rKnee', 'rFoot'), ('lKnee', 'lFoot')):
        tube(d, [J['hip'], J[k], J[fk]], wl, PANTS)
        fx, fy = J[fk]
        d.ellipse([(fx - 14 * sc) * SS, (fy - 11 * sc) * SS, (fx + (36 * f) * sc) * SS if f > 0 else (fx + 14 * sc) * SS, (fy + 12 * sc) * SS] if f > 0 else [(fx - 36 * sc) * SS, (fy - 11 * sc) * SS, (fx + 14 * sc) * SS, (fy + 12 * sc) * SS], fill=OUT)
    # torso
    hip, sh = J['hip'], J['sh']
    ax, ay = sh[0] - hip[0], sh[1] - hip[1]
    ln = math.hypot(ax, ay) or 1
    px, py = -ay / ln, ax / ln
    ws, wh = 46 * sc, 38 * sc
    poly = [(sh[0] + px * ws, sh[1] + py * ws), (sh[0] - px * ws, sh[1] - py * ws), (hip[0] - px * wh, hip[1] - py * wh), (hip[0] + px * wh, hip[1] + py * wh)]
    sp = [pt(x, y) for x, y in poly]
    d.polygon(sp, fill=SUIT)
    d.line(sp + [sp[0]], fill=OUT, width=int(8 * sc * SS), joint='curve')
    # shirt V and buttons
    top, mid = _mid(sh, J['nk'], 0.35), _mid(sh, hip, 0.55)
    d.polygon([pt(*top), pt(sh[0] + px * 17 * sc, sh[1] + py * 17 * sc), pt(*mid), pt(sh[0] - px * 17 * sc, sh[1] - py * 17 * sc)], fill=SHIRT)
    dline(d, [_mid(sh, hip, 0.25), mid], 3 * sc, SUIT_HI, 0, 0, 0)
    # arms (behind the head)
    for ek, hk in (('lElbow', 'lHand'), ('rElbow', 'rHand')):
        tube(d, [sh, J[ek], J[hk]], wa, SUIT)
        hx2, hy2 = J[hk]
        dcircle(d, hx2, hy2, 15 * sc, outline=OUT, fill=SKIN, w=5 * sc)
    # head
    hx, hy = J['head']
    hy -= J['hr'] * 0.3
    r = J['hr'] * 1.4
    sc0, sc = sc, sc * 1.3
    dcircle(d, hx, hy, r + 4 * sc, fill=OUT)
    dcircle(d, hx, hy, r, fill=SKIN)
    d.pieslice([(hx - r) * SS, (hy - r) * SS, (hx + r) * SS, (hy + r) * SS], 196, 344, fill=HAIR)
    dcircle(d, hx, hy, r, outline=OUT, w=5 * sc)
    dcircle(d, hx - f * r * 0.96, hy + 8 * sc, 11 * sc, fill=SKIN, outline=OUT, w=4 * sc)  # ear
    look = st.get('look', 0.3)
    ex = f * (1 + 6 * look) * sc
    mood = st.get('mood', 'smile')
    beat = st.get('beat', 0.0)
    gl = 19 * sc
    pts_eye = [(hx - 23 * sc + ex * 0.5, hy - 2 * sc), (hx + 23 * sc + ex * 0.5, hy - 2 * sc)]
    dline(d, [(pts_eye[0][0] + gl, pts_eye[0][1]), (pts_eye[1][0] - gl, pts_eye[1][1])], 4 * sc, OUT, 0, 0, 0)
    for si, (ex1, ey1) in zip((-1, 1), pts_eye):
        dcircle(d, ex1, ey1, gl, outline=OUT, fill=(255, 255, 255), w=5 * sc)
        if blink:
            dline(d, [(ex1 - 12 * sc, ey1 + 1 * sc), (ex1 + 12 * sc, ey1 + 1 * sc)], 4.5 * sc, OUT, 0, 0, 0)
        else:
            dcircle(d, ex1 + ex * 0.9, ey1 + 1 * sc, 8 * sc, fill=OUT)
            dcircle(d, ex1 + ex * 0.9 + 2.5 * sc, ey1 - 2.5 * sc, 2.6 * sc, fill=(255, 255, 255))
        by = ey1 - (gl + 8 + 5 * beat * (1 if mood != 'frown' else 0.3)) * sc
        if mood in ('smile', 'open'):
            pts = [(ex1 - 13 * sc, by + 3 * sc), (ex1, by - 3 * sc), (ex1 + 13 * sc, by + 3 * sc)]
        elif mood == 'frown':
            inner = -si
            pts = [(ex1 - inner * 13 * sc, by + 6 * sc), (ex1 + inner * 13 * sc, by - 5 * sc)]
        else:
            pts = [(ex1 - 13 * sc, by), (ex1 + 13 * sc, by)]
        dline(d, pts, 6 * sc, HAIR, 0, 0, 0)
    # cheeks
    for si in (-1, 1):
        dcircle(d, hx + si * 33 * sc + ex * 0.4, hy + 24 * sc, 8 * sc, fill=(255, 168, 160))
    my, mx = hy + 36 * sc, hx + ex * 0.7
    op = st.get('open', 0.0)
    if op > 0.10:
        zn = st.get('zn', 0.0)
        mw = (19 - 7 * op * (1 - zn)) * sc
        mh = (3 + 15 * op) * sc
        d.ellipse([(mx - mw) * SS, (my - mh) * SS, (mx + mw) * SS, (my + mh) * SS], fill=(70, 14, 30), outline=OUT, width=int(5 * sc * SS))
        if op > 0.5:
            d.ellipse([(mx - mw * 0.6) * SS, (my + mh * 0.2) * SS, (mx + mw * 0.6) * SS, (my + mh * 0.85) * SS], fill=(236, 96, 112))
            d.rectangle([(mx - mw * 0.55) * SS, (my - mh * 0.95) * SS, (mx + mw * 0.55) * SS, (my - mh * 0.45) * SS], fill=(255, 255, 255))
    elif mood == 'frown':
        pts = [(mx + math.cos(a_) * 16 * sc, my + 10 * sc - math.sin(a_) * 11 * sc) for a_ in np.linspace(0.3, math.pi - 0.3, 9)]
        dline(d, pts, 5.5 * sc, OUT, 0, 0, 0)
    elif mood == 'flat':
        dline(d, [(mx - 14 * sc, my), (mx + 14 * sc, my)], 5.5 * sc, OUT, 0, 0, 0)
    else:
        pts = [(mx + math.cos(a_) * 19 * sc, my - 6 * sc + math.sin(a_) * 13 * sc) for a_ in np.linspace(0.2, math.pi - 0.2, 9)]
        dline(d, pts, 5.5 * sc, OUT, 0, 0, 0)
    sc = sc0
    # bow tie on top of the collar
    bt = _mid(sh, J['nk'], 0.3)
    for sgn in (-1, 1):
        tri = [pt(bt[0], bt[1]), pt(bt[0] + sgn * 30 * sc, bt[1] - 14 * sc), pt(bt[0] + sgn * 30 * sc, bt[1] + 14 * sc)]
        d.polygon(tri, fill=BOW)
        d.line(tri + [tri[0]], fill=OUT, width=int(4 * sc * SS))
    dcircle(d, bt[0], bt[1], 8 * sc, fill=BOW, outline=OUT, w=4 * sc)


THEMES = {
    'indigo': ((70, 52, 160), (24, 26, 84)),
    'teal': ((20, 138, 142), (8, 52, 74)),
    'crimson': ((168, 38, 78), (54, 14, 46)),
    'amber': ((196, 120, 28), (74, 40, 26)),
}


def theme_of(style):
    return THEMES.get(style, THEMES['indigo'])


def background(style):
    if style in _BG_CACHE:
        return _BG_CACHE[style]
    top, bot = theme_of(style)
    ys = np.linspace(0, 1, H)[:, None, None]
    xs = np.linspace(-1, 1, W)[None, :, None]
    base = np.array(top, float) * (1 - ys) + np.array(bot, float) * ys
    glow = np.clip(1 - (xs ** 2 * 0.9 + (ys - 0.42) ** 2 * 1.6), 0, 1) ** 2 * 38
    arr = np.clip(base + glow, 0, 255).astype(np.uint8)
    arr = np.broadcast_to(arr, (H, W, 3)).copy()
    # floor
    arr[GROUND_Y:, :, :] = (arr[GROUND_Y:, :, :] * 0.62).astype(np.uint8)
    arr[GROUND_Y - 3:GROUND_Y + 3, :, :] = 255
    im = Image.fromarray(arr).resize((W * SS, H * SS), Image.BILINEAR)
    d = ImageDraw.Draw(im)
    for i, (x, y, r) in enumerate([(110, 260, 46), (960, 170, 30), (900, 900, 22), (80, 1000, 28), (990, 560, 36)]):
        dcircle(d, x, y, r, fill=tuple(min(255, c + 22) for c in top))
    _BG_CACHE[style] = im
    return im


def render_scene_frame(sc, tl, gframe, sc_index):
    img = background(sc.get('bg', 'indigo')).copy().convert('RGBA')
    d = ImageDraw.Draw(img)
    # number badge + title
    if sc.get('num') is not None:
        r = 78 * clamp(out_back(tl / 0.35), 0, 1.2)
        dcircle(d, 540, 300, r, outline=AMBER, fill=(40, 34, 10), w=9)
        dtext(d, 540, 304, str(sc['num']), 96 * clamp(out_back(tl / 0.35), 0, 1.2), AMBER)
    if sc.get('title'):
        lines = wrap(sc['title'].upper(), 74, 930)
        fade = clamp((tl - 0.1) / 0.3)
        for i, l in enumerate(lines):
            col = tuple(int(lerp(theme_of(sc.get('bg', 'indigo'))[0][j], INK[j], fade)) for j in range(3))
            dtext(d, 540, (470 if sc.get('num') is not None else 330) + i * 92, l, 74, col, stroke=7, stroke_fill=(10, 12, 34))
    hands = {}
    blink = ((tl + sc_index * 0.9) % 3.3) < 0.12
    if sc.get('board'):
        u = ease_out(tl / 0.4)
        bx0, bx1 = 520, 520 + 520 * u
        if bx1 - bx0 > 8:
            d.rounded_rectangle([(bx0 + 12) * SS, 652 * SS, (bx1 + 12) * SS, 1274 * SS], radius=34 * SS, fill=(6, 8, 24))
            d.rounded_rectangle([bx0 * SS, 640 * SS, bx1 * SS, 1262 * SS], radius=34 * SS, fill=(18, 22, 58), outline=(255, 255, 255), width=7 * SS)
    for a in sc.get('actors', []):
        scl = a.get('scale', SCALE)
        if '_anim' in a:
            st = a['_anim'][min(int(round(tl * FPS)), len(a['_anim']) - 1)]
            J = figure(st['pose'], st['x'], 1, scl)
            hands['lHand'], hands['rHand'] = J['lHand'], J['rHand']
            draw_figure(d, J, 1, scl, st, blink, gframe)
        else:
            pose, x, f, mouth = actor_at(a, tl)
            pose = dict(pose)
            pose['t'] += math.sin(tl * 2.6) * 1.1
            pose['bob'] += math.sin(tl * 2.6 + 1) * 2.2
            J = figure(pose, x, f, scl)
            hands['lHand'], hands['rHand'] = J['lHand'], J['rHand']
            draw_figure(d, J, f, scl, mouth, blink, gframe)
    for pr in sc.get('props', []):
        draw_prop(d, pr, tl, gframe, hands)
    flash = 0
    if sc.get('stamp'):
        flash = draw_stamp(img, sc['stamp'], tl)
    d = ImageDraw.Draw(img)
    draw_caption(d, sc['_chunks'], tl)
    if flash > 0:
        col = STAMPS[sc['stamp']['kind']][1]
        img = Image.blend(img, Image.new('RGBA', img.size, (*col, 255)), 0.16 * flash)
    # camera: slow push-in, entrance punch, stamp shake
    z = lerp(1.0, sc.get('zoom', 1.07), ease_io(tl / sc['dur'])) * (1 + 0.05 * (1 - ease_out(tl / 0.18)))
    ox = oy = 0
    if sc.get('stamp') and 0 <= tl - sc['stamp']['t'] < 0.35:
        k = (tl - sc['stamp']['t'])
        amp = 14 * (1 - k / 0.35) * SS
        ox, oy = math.sin(k * 90) * amp, math.cos(k * 77) * amp
    cw, ch = W * SS / z, H * SS / z
    x0 = clamp(W * SS / 2 - cw / 2 + ox, 0, W * SS - cw)
    y0 = clamp(H * SS * 0.46 - ch / 2 + oy, 0, H * SS - ch)
    return img.convert('RGB').resize((W, H), Image.BILINEAR, box=(x0, y0, x0 + cw, y0 + ch))




S.draw_figure = draw_figure
S.background = background
S.render_scene_frame = render_scene_frame

if __name__ == '__main__':
    S.main()
