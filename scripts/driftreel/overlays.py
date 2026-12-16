#!/usr/bin/env python3
"""Driftreel overlay frames: the stickman presenter (black figure, white eyes and mouth, tie, mouth moves with the real voice level)
and the on-screen call-to-action icons (like / comment / save / share / follow) that pop up when the narrator says the word.
Writes transparent PNG sequences; ffmpeg overlays them (see driftreel_make.cjs).

usage: overlays.py spec.json
spec: { "outdir": dir, "voice": voice.wav, "total": seconds, "pfps": 12, "cfps": 20,
        "presenter": [ {"s":0,"e":5.2,"side":"L"|"R","f":1|-1,"pose":"present"|null} ],
        "cta": [ {"t": 41.2, "type": "like|comment|save|share|follow|part2"} ],
        "handle": "@driftreel.tv", "ctaY": {"like":1000,...} }
Outputs: outdir/pres/p%05d.png (PW x PH) and outdir/cta/c%05d.png (CW x CH), plus outdir/layout.json.
"""
import json, math, os, random, sys, wave
import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', 'lane_v1'))
os.environ.setdefault('LANE_LOOK', 'mono')
import stickman as S          # noqa: E402
import lane_render as L       # noqa: E402
from svgicon import render_svg  # noqa: E402

SS = S.SS
PW, PH = 500, 480             # presenter sprite size
GROUND = PH - 16
SC = 0.96
BODY_POSES = ['idle', 'present', 'think', 'shrug', 'hold', 'point', 'cross', 'point_up', 'present', 'idle']
S.GROUND_Y = GROUND
L.GROUND_Y = GROUND

# ---- CTA canvas (right side, left of the platform buttons)
CX0, CY0, CW, CH = 400, 700, 600, 900

ICONS = {
    'like': '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
    'comment': '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>',
    'save': '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    'share': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" x2="15.42" y1="13.51" y2="17.49"/><line x1="15.41" x2="8.59" y1="6.51" y2="10.49"/>',
    'follow': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" x2="19" y1="8" y2="14"/><line x1="22" x2="16" y1="11" y2="11"/>',
    'part2': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    'hand': '<path d="M22 14a8 8 0 0 1-8 8"/><path d="M18 11v-1a2 2 0 0 0-2-2a2 2 0 0 0-2 2"/><path d="M14 10V9a2 2 0 0 0-2-2a2 2 0 0 0-2 2v1"/><path d="M10 9.5V4a2 2 0 0 0-2-2a2 2 0 0 0-2 2v10"/><path d="M18 11a2 2 0 1 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15"/>',
}
LABEL = {'like': 'LIKE', 'comment': 'COMMENT', 'save': 'SAVE', 'share': 'SHARE', 'follow': 'FOLLOW', 'part2': 'PART 2'}
# icon colour: only the heart is red, everything else white (video itself stays black and white)
ICOL = {'like': (255, 80, 100)}
DEFAULT_Y = {'follow': 840, 'like': 990, 'comment': 1120, 'save': 1250, 'share': 1380, 'part2': 1100}
BADGE_W, BADGE_H = 250, 124


def clamp(v, a=0.0, b=1.0):
    return max(a, min(b, v))


def read_env(path, fps, total):
    """voice loudness 0..1 per presenter frame"""
    try:
        w = wave.open(path, 'rb')
        n, ch, sw, sr = w.getnframes(), w.getnchannels(), w.getsampwidth(), w.getframerate()
        raw = w.readframes(n)
        a = np.frombuffer(raw, dtype=np.int16 if sw == 2 else np.int32).astype(np.float32)
        if ch > 1:
            a = a.reshape(-1, ch).mean(axis=1)
        a = np.abs(a) / (32768.0 if sw == 2 else 2147483648.0)
    except Exception:
        return None
    hop = int(sr / fps)
    k = max(1, len(a) // hop)
    env = np.array([a[i * hop:(i + 1) * hop].mean() if (i + 1) * hop <= len(a) else 0 for i in range(k)])
    p = np.percentile(env, 92) or 1e-4
    env = np.clip(env / p, 0, 1.2)
    sm = np.convolve(env, [0.25, 0.5, 0.25], mode='same')
    return sm


def seg_at(segs, t):
    for sg in segs:
        if sg['s'] <= t < sg['e']:
            return sg
    return None


def build_poses(segs, rnd):
    """one pose per 3.5-6.5 s inside each presenter segment; the last pose of a segment may be forced."""
    tl = []
    for sg in segs:
        t = sg['s']
        last = None
        while t < sg['e'] - 0.05:
            d = rnd.uniform(3.5, 6.5)
            e = min(sg['e'], t + d)
            if sg['e'] - e < 1.8:
                e = sg['e']
            if sg.get('pose'):
                pose = sg['pose']
            else:
                pose = rnd.choice([p for p in BODY_POSES if p != last])
            tl.append((t, e, pose, sg))
            last = pose
            t = e
    return tl


def mood_for(pose):
    return {'worry': 'frown', 'shrug': 'flat', 'cross': 'flat'}.get(pose, 'smile')


def presenter_frame(t, i, pose_tl, env, pfps, blinks):
    sg = seg_at([x[3] for x in pose_tl], t)
    if sg is None:
        return None
    # entrance / exit scale
    a = S.out_back(clamp((t - sg['s']) / 0.35))
    b = S.ease_io(clamp((sg['e'] - t) / 0.2))
    k = min(a, b)
    if k < 0.06:
        return None
    cur = None
    for idx, (s, e, pose, seg) in enumerate(pose_tl):
        if s <= t < e:
            cur = idx
            break
    if cur is None:
        return None
    s, e, pose, seg = pose_tl[cur]
    P = S.POSES
    p = dict(P[pose])
    if cur > 0 and pose_tl[cur - 1][3] is seg:
        prev = P[pose_tl[cur - 1][2]]
        p = S.lerp_pose(prev, P[pose], S.ease_io(clamp((t - s) / 0.3)))
    p['bob'] = p.get('bob', 0) + 3.0 * math.sin(2 * math.pi * t / 2.6)
    f = seg.get('f', 1)
    sc = SC * k
    J = S.figure(p, PW / 2, f, sc)
    op = float(env[min(i, len(env) - 1)]) if env is not None else 0.0
    st = dict(mood=mood_for(pose), open=clamp(op * 1.7) if op > 0.12 else 0.0, zn=0.35 + 0.2 * math.sin(t * 9), look=0.3, beat=0.5 if op > 0.6 else 0.0)
    blink = any(b0 <= t < b0 + 0.14 for b0 in blinks)
    img = Image.new('RGBA', (PW * SS, PH * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    L.draw_figure(d, J, f, sc, st, blink, i)
    return img.resize((PW, PH), Image.LANCZOS)


def badge(kind, handle):
    """static badge image (RGBA) for a CTA kind"""
    W, H = BADGE_W, BADGE_H
    im = Image.new('RGBA', (W * 2, H * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, W * 2 - 1, H * 2 - 1], radius=H, fill=(8, 8, 10, 200), outline=(255, 255, 255, 235), width=5)
    ic = render_svg(ICONS[kind], 150, ICOL.get(kind, (255, 255, 255)), pad=0.06)
    im.alpha_composite(ic, (34, H - 75))
    fnt = S.font(46 if kind != 'follow' else 44)
    txt = LABEL[kind]
    d.text((210, H - 22 if kind == 'follow' else H), txt, font=fnt, fill=(255, 255, 255, 255), anchor='lm')
    if kind == 'follow':
        d.text((210, H + 34), handle, font=S.font(29), fill=(220, 220, 220, 255), anchor='lm')
    return im.resize((W, H), Image.LANCZOS)


def tap_hand(t, im):
    """'double tap': a hand taps the middle of the screen twice with ripple rings"""
    hand = render_svg(ICONS['hand'], 170, (255, 255, 255), pad=0.05)
    cx, cy = 540 - CX0, 880 - CY0
    d = ImageDraw.Draw(im)
    for tap in (0.15, 0.55):
        u = t - tap
        if 0 <= u < 0.5:
            r = 30 + 150 * u / 0.5
            al = int(220 * (1 - u / 0.5))
            d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=(255, 255, 255, al), width=6)
    dip = 0
    for tap in (0.15, 0.55):
        u = t - tap
        if 0 <= u < 0.18:
            dip = 16 * math.sin(math.pi * u / 0.18)
    im.alpha_composite(hand, (int(cx - 62), int(cy - 10 + dip)))


def cta_frame(t, ev, handle, cache, ypos):
    """t seconds since the event started"""
    life = 2.1
    if not (0 <= t < life):
        return None
    k = S.out_back(clamp(t / 0.28)) * S.ease_io(clamp((life - t) / 0.25))
    if k < 0.04:
        return None
    kind = ev['type']
    if kind not in cache:
        cache[kind] = badge(kind, handle)
    b = cache[kind]
    im = Image.new('RGBA', (CW, CH), (0, 0, 0, 0))
    y = ypos.get(kind, DEFAULT_Y.get(kind, 1100))
    # badge sits left of the button column (x 520..900 in the video), arrow points to the right edge
    bw, bh = int(b.width * k), int(b.height * k)
    if bw < 4 or bh < 4:
        return None
    bs = b.resize((bw, bh), Image.LANCZOS)
    bx = int(780 - b.width / 2 - bw / 2 - CX0)
    by = y - CY0 - bh // 2
    im.alpha_composite(bs, (max(0, bx), max(0, by)))
    if t > 0.2:
        d = ImageDraw.Draw(im)
        ax = 842 - CX0 + int(10 * math.sin(t * 10))
        ay = y - CY0
        a = int(255 * S.ease_io(clamp((life - t) / 0.25)))
        d.line([(ax - 34, ay), (ax + 14, ay)], fill=(255, 255, 255, a), width=9)
        d.line([(ax - 2, ay - 20), (ax + 18, ay), (ax - 2, ay + 20)], fill=(255, 255, 255, a), width=9, joint='curve')
    if kind == 'like':
        tap_hand(t, im)
    return im


def main():
    spec = json.load(open(sys.argv[1]))
    out = spec['outdir']
    pdir, cdir = os.path.join(out, 'pres'), os.path.join(out, 'cta')
    os.makedirs(pdir, exist_ok=True)
    os.makedirs(cdir, exist_ok=True)
    total = float(spec['total'])
    pfps, cfps = int(spec.get('pfps', 12)), int(spec.get('cfps', 20))
    rnd = random.Random(spec.get('seed', 7))
    ypos = spec.get('ctaY') or {}
    handle = spec.get('handle', '@driftreel.tv')

    blank_p = os.path.join(pdir, 'blank.png')
    Image.new('RGBA', (PW, PH), (0, 0, 0, 0)).save(blank_p)
    blank_c = os.path.join(cdir, 'blank.png')
    Image.new('RGBA', (CW, CH), (0, 0, 0, 0)).save(blank_c)

    def link(src, dst):
        try:
            if os.path.exists(dst):
                os.remove(dst)
            os.link(src, dst)
        except OSError:
            Image.open(src).save(dst)

    segs = spec.get('presenter') or []
    pose_tl = build_poses(segs, rnd)
    env = read_env(spec['voice'], pfps, total) if spec.get('voice') else None
    blinks = []
    t = 1.0
    while t < total:
        blinks.append(t)
        t += rnd.uniform(2.4, 5.0)
    n = int(total * pfps) + 1
    shown = 0
    for i in range(n):
        t = i / pfps
        dst = os.path.join(pdir, 'p%05d.png' % (i + 1))
        im = presenter_frame(t, i, pose_tl, env, pfps, blinks) if segs else None
        if im is None:
            link(blank_p, dst)
        else:
            im.save(dst, compress_level=1)
            shown += 1
    ev = sorted(spec.get('cta') or [], key=lambda e: e['t'])
    # one icon at a time: an event that would overlap the next one ends early (the next one starts on time)
    nc = int(total * cfps) + 1
    cache = {}
    cshown = 0
    for i in range(nc):
        t = i / cfps
        cur = None
        for e in ev:
            if e['t'] <= t < e['t'] + 2.1:
                cur = e
        dst = os.path.join(cdir, 'c%05d.png' % (i + 1))
        im = cta_frame(t - cur['t'], cur, handle, cache, ypos) if cur else None
        if im is None:
            link(blank_c, dst)
        else:
            im.save(dst, compress_level=1)
            cshown += 1
    json.dump({'pframes': n, 'pshown': shown, 'cframes': nc, 'cshown': cshown, 'PW': PW, 'PH': PH, 'CX0': CX0, 'CY0': CY0, 'CW': CW, 'CH': CH}, open(os.path.join(out, 'layout.json'), 'w'))
    print('overlays: presenter frames %d (%d drawn), cta frames %d (%d drawn)' % (n, shown, nc, cshown))


if __name__ == '__main__':
    main()
