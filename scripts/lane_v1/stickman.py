#!/usr/bin/env python3
"""
Stickman explainer renderer for @only_lanecash (pure Python: Pillow + numpy, then ffmpeg).

usage: python3 stickman.py spec.json out.mp4 [--voice voice.mp3] [--still SECONDS out.png]

spec.json (written by the AI script-writer, see sample_spec.json):
{ "scenes": [ { "dur": 5.0, "num": 1, "title": "...", "narration": "...", "words": [[w,start,end],...] (optional, real TTS timings),
                "actors": [ { "track": [ {"t":0,"pose":"idle","x":300,"mouth":"smile","walk":false} ] } ],
                "props":  [ {"kind":"box","t":0.5,"x":540,"y":900,"s":1,"attach":"rHand","text":"..."} ],
                "stamp":  {"t":3.8,"kind":"legal|illegal|depends|risky"} } ] }
"""
import json, math, os, subprocess, sys, wave, zlib
import numpy as np
from PIL import Image, ImageDraw, ImageFont

W, H, FPS, SS = 1080, 1920, 30, 2
BG = (11, 18, 32)
INK = (245, 247, 250)
GREEN = (61, 220, 132)
RED = (255, 84, 84)
AMBER = (255, 200, 61)
BLUE = (96, 170, 255)
DIM = (38, 52, 82)
GROUND_Y = 1300
SCALE = 1.28
SR = 44100

# ------------------------------------------------------------------ helpers
_FONTS = {}
_FONT_FILES = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf']


def font(px):
    px = int(px)
    if px not in _FONTS:
        for f in _FONT_FILES:
            if os.path.exists(f):
                _FONTS[px] = ImageFont.truetype(f, px)
                break
        else:
            _FONTS[px] = ImageFont.load_default()
    return _FONTS[px]


def clamp(v, a=0.0, b=1.0):
    return max(a, min(b, v))


def ease_io(t):
    t = clamp(t)
    return t * t * (3 - 2 * t)


def ease_out(t):
    t = clamp(t)
    return 1 - (1 - t) ** 3


def out_back(t):
    t = clamp(t)
    c1 = 1.70158
    c3 = c1 + 1
    return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2


def lerp(a, b, t):
    return a + (b - a) * t


_NOISE = np.random.RandomState(7).uniform(-1, 1, (4096, 2))


def jit(key, frame, amp):
    i = ((key * 73856093) ^ ((frame // 3) * 19349663)) % 4096
    return _NOISE[i][0] * amp, _NOISE[i][1] * amp


def pt(x, y):
    return (x * SS, y * SS)


def dcircle(d, x, y, r, outline=None, fill=None, w=0):
    d.ellipse([(x - r) * SS, (y - r) * SS, (x + r) * SS, (y + r) * SS], outline=outline, fill=fill, width=int(w * SS))


def dline(d, pts, w, col, key=0, frame=0, amp=1.4, cap=True):
    P = []
    for i, (x, y) in enumerate(pts):
        jx, jy = jit(key * 31 + i, frame, amp)
        P.append((x + jx, y + jy))
    sp = [pt(x, y) for x, y in P]
    d.line(sp, fill=col, width=int(w * SS), joint='curve')
    if cap:
        r = w * SS / 2
        for x, y in sp:
            d.ellipse([x - r, y - r, x + r, y + r], fill=col)


def dtext(d, x, y, s, px, fill=INK, stroke=0, stroke_fill=(0, 0, 0), anchor='mm'):
    if px < 1:
        return
    d.text((x * SS, y * SS), s, font=font(px * SS), fill=fill, anchor=anchor, stroke_width=int(stroke * SS), stroke_fill=stroke_fill)


def twidth(s, px):
    return font(px * SS).getlength(s) / SS


def wrap(s, px, maxw):
    words, lines, cur = s.split(), [], ''
    for w in words:
        t = (cur + ' ' + w).strip()
        if twidth(t, px) <= maxw or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def partial(points, frac):
    """Polyline truncated to frac of its length (draw-on effect)."""
    if frac >= 1:
        return points
    segs = [math.dist(points[i], points[i + 1]) for i in range(len(points) - 1)]
    total = sum(segs) or 1
    goal, out = total * clamp(frac), [points[0]]
    for i, sl in enumerate(segs):
        if goal >= sl:
            out.append(points[i + 1])
            goal -= sl
        else:
            f = goal / sl if sl else 0
            out.append((lerp(points[i][0], points[i + 1][0], f), lerp(points[i][1], points[i + 1][1], f)))
            break
    return out


# ------------------------------------------------------------------ the stickman
# angles in degrees: 0 = hanging straight down, + = toward the way the figure faces.  Elbow/knee: forearm = A + E, shin = L + K.
POSES = {
    'idle':      dict(t=0, h=0, lA=-12, lE=-6, rA=12, rE=6, lL=-5, lK=0, rL=5, rK=0, bob=0),
    'point':     dict(t=3, h=6, lA=-12, lE=-6, rA=96, rE=4, lL=-5, lK=0, rL=5, rK=0, bob=0),
    'point_up':  dict(t=0, h=-4, lA=-12, lE=-6, rA=150, rE=6, lL=-5, lK=0, rL=5, rK=0, bob=0),
    'present':   dict(t=2, h=4, lA=-60, lE=-10, rA=60, rE=10, lL=-6, lK=0, rL=6, rK=0, bob=0),
    'shrug':     dict(t=0, h=9, lA=-32, lE=-88, rA=32, rE=88, lL=-6, lK=0, rL=6, rK=0, bob=0),
    'worry':     dict(t=-2, h=0, lA=-100, lE=-112, rA=100, rE=112, lL=-5, lK=0, rL=5, rK=0, bob=0),
    'think':     dict(t=0, h=8, lA=-22, lE=-8, rA=24, rE=168, lL=-5, lK=0, rL=5, rK=0, bob=0),
    'celebrate': dict(t=0, h=-6, lA=-142, lE=-14, rA=142, rE=14, lL=-10, lK=0, rL=10, rK=0, bob=-14),
    'hold':      dict(t=2, h=0, lA=-12, lE=-6, rA=62, rE=62, lL=-5, lK=0, rL=5, rK=0, bob=0),
    'recoil':    dict(t=-10, h=-6, lA=-80, lE=-30, rA=70, rE=30, lL=-12, lK=0, rL=10, rK=0, bob=0),
    'cross':     dict(t=0, h=0, lA=-30, lE=-120, rA=30, rE=120, lL=-5, lK=0, rL=5, rK=0, bob=0),
}


def lerp_pose(a, b, t):
    return {k: lerp(a[k], b[k], t) for k in a}


def walk_pose(tl, base):
    ph = tl * 2 * math.pi * 1.7
    p = dict(base)
    s, c = math.sin(ph), math.cos(ph)
    p.update(t=6, h=0, lL=30 * s, rL=-30 * s, lK=-34 * max(0, -c), rK=-34 * max(0, c), lA=-24 * s, rA=24 * s, lE=14, rE=14, bob=-abs(c) * 7)
    return p


def vec(deg, f):
    r = math.radians(deg)
    return (f * math.sin(r), math.cos(r))


def figure(p, x, f, sc):
    thigh, shin, torso, neck, upper, fore, hr = 100 * sc, 100 * sc, 150 * sc, 16 * sc, 82 * sc, 78 * sc, 46 * sc

    def drop(L, K):
        return thigh * math.cos(math.radians(L)) + shin * math.cos(math.radians(L + K))

    hy = GROUND_Y - max(drop(p['lL'], p['lK']), drop(p['rL'], p['rK'])) + p['bob'] * sc
    hip = (x, hy)
    tv = vec(p['t'], f)
    sh = (hip[0] + torso * tv[0], hip[1] - torso * math.cos(math.radians(p['t'])))
    hv = vec(p['t'] + p['h'], f)
    nk = (sh[0] + neck * hv[0], sh[1] - neck * math.cos(math.radians(p['t'] + p['h'])))
    hd = (nk[0] + hr * hv[0], nk[1] - hr * math.cos(math.radians(p['t'] + p['h'])))
    J = dict(hip=hip, sh=sh, nk=nk, head=hd, hr=hr)

    def limb(origin, a, e, l1, l2):
        v1 = vec(a, f)
        mid = (origin[0] + l1 * v1[0], origin[1] + l1 * v1[1])
        v2 = vec(a + e, f)
        return mid, (mid[0] + l2 * v2[0], mid[1] + l2 * v2[1])

    J['lElbow'], J['lHand'] = limb(sh, p['lA'], p['lE'], upper, fore)
    J['rElbow'], J['rHand'] = limb(sh, p['rA'], p['rE'], upper, fore)
    J['lKnee'], J['lFoot'] = limb(hip, p['lL'], p['lK'], thigh, shin)
    J['rKnee'], J['rFoot'] = limb(hip, p['rL'], p['rK'], thigh, shin)
    return J


def draw_figure(d, J, f, sc, st, blink, frame, col=INK):
    """st: dict(mood, open, zn, look, beat) for the live presenter, or a plain mouth name for the legacy path."""
    if not isinstance(st, dict):
        st = dict(mood=st, open=0.0, zn=0.0, look=0.3, beat=0.0)
    w = 13 * sc
    AMP = 0.35
    # ground shadow
    sx = J['hip'][0]
    d.ellipse([(sx - 120 * sc) * SS, (GROUND_Y + 2) * SS, (sx + 120 * sc) * SS, (GROUND_Y + 22 * sc) * SS], fill=(17, 27, 47))
    dline(d, [J['hip'], J['sh']], w, col, 1, frame, AMP)
    dline(d, [J['sh'], J['nk']], w, col, 2, frame, AMP)
    dline(d, [J['sh'], J['lElbow'], J['lHand']], w, col, 3, frame, AMP)
    dline(d, [J['sh'], J['rElbow'], J['rHand']], w, col, 4, frame, AMP)
    dline(d, [J['hip'], J['lKnee'], J['lFoot'], (J['lFoot'][0] + f * 22 * sc, J['lFoot'][1])], w, col, 5, frame, AMP)
    dline(d, [J['hip'], J['rKnee'], J['rFoot'], (J['rFoot'][0] + f * 22 * sc, J['rFoot'][1])], w, col, 6, frame, AMP)
    hx, hy = J['head']
    r = J['hr']
    dcircle(d, hx, hy, r, outline=col, fill=BG, w=w)
    look = st.get('look', 0.3)
    ex = f * (2 + 7 * look) * sc
    mood = st.get('mood', 'smile')
    beat = st.get('beat', 0.0)
    for side in (-1, 1):
        ex1, ey1 = hx + side * 15 * sc + ex, hy - 8 * sc
        if blink:
            dline(d, [(ex1 - 6 * sc, ey1), (ex1 + 6 * sc, ey1)], 4 * sc, col, 0, frame, 0)
        else:
            dcircle(d, ex1, ey1, 5.5 * sc, fill=col)
        # eyebrows: carry the acting (raised = upbeat, inner-up = worried, flat = neutral)
        by = ey1 - (17 + 5 * beat) * sc
        if mood == 'smile' or mood == 'open':
            pts = [(ex1 - 10 * sc, by + 2 * sc), (ex1, by - 2.5 * sc), (ex1 + 10 * sc, by + 2 * sc)]
        elif mood == 'frown':
            inner = -side  # inner end is toward the nose
            pts = [(ex1 - inner * 10 * sc, by + 3 * sc), (ex1 + inner * 10 * sc, by - 5 * sc)]
        else:
            pts = [(ex1 - 10 * sc, by), (ex1 + 10 * sc, by)]
        dline(d, pts, 3.6 * sc, col, 0, frame, 0)
    my, mx = hy + 20 * sc, hx + ex * 0.8
    op = st.get('open', 0.0)
    if op > 0.10:
        zn = st.get('zn', 0.0)
        mw = (17 - 7 * op * (1 - zn)) * sc
        mh = (2.5 + 13 * op) * sc
        d.ellipse([(mx - mw) * SS, (my - mh) * SS, (mx + mw) * SS, (my + mh) * SS], fill=(34, 12, 20), outline=col, width=int(3.6 * sc * SS))
        if op > 0.55:
            d.ellipse([(mx - mw * 0.55) * SS, (my + mh * 0.15) * SS, (mx + mw * 0.55) * SS, (my + mh * 0.85) * SS], fill=(150, 60, 70))
    elif mood == 'frown':
        pts = [(mx + math.cos(a) * 15 * sc, my + 9 * sc - math.sin(a) * 10 * sc) for a in np.linspace(0.3, math.pi - 0.3, 9)]
        dline(d, pts, 4.5 * sc, col, 0, frame, 0)
    elif mood == 'flat':
        dline(d, [(mx - 13 * sc, my), (mx + 13 * sc, my)], 4.5 * sc, col, 0, frame, 0)
    else:
        pts = [(mx + math.cos(a) * 17 * sc, my - 5 * sc + math.sin(a) * 11 * sc) for a in np.linspace(0.25, math.pi - 0.25, 9)]
        dline(d, pts, 4.5 * sc, col, 0, frame, 0)


def actor_at(actor, tl):
    kfs = actor['_kfs']
    if tl >= kfs[-1]['t']:
        k = kfs[-1]
        return POSES[k.get('pose', 'idle')], k['x'], k.get('face', 1), k.get('mouth', 'smile')
    i = max(j for j in range(len(kfs) - 1) if kfs[j]['t'] <= tl) if tl >= kfs[0]['t'] else 0
    a, b = kfs[i], kfs[i + 1]
    u = clamp((tl - a['t']) / max(1e-6, b['t'] - a['t']))
    mouth = a.get('mouth', 'smile')
    if a.get('walk'):
        face = 1 if b['x'] >= a['x'] else -1
        return walk_pose(tl, POSES['idle']), lerp(a['x'], b['x'], u), face, mouth
    pa, pb = POSES[a.get('pose', 'idle')], POSES[b.get('pose', a.get('pose', 'idle'))]
    return lerp_pose(pa, pb, ease_io(u)), lerp(a['x'], b['x'], ease_io(u)), a.get('face', 1), (b.get('mouth', mouth) if u > 0.5 else mouth)


# ------------------------------------------------------------------ audio-driven lip-sync + presenter animation
A_ENV = {'open': None, 'zn': None, 'beat': None, 'speak': None, 'stats': {}}


def _movavg(a, n):
    k = np.ones(n) / n
    return np.convolve(a, k, mode='same')


def load_env(voice, nframes):
    """Per-video-frame loudness (0..1) and zero-crossing rate of the voice track."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', voice, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], capture_output=True).stdout
    a = np.frombuffer(raw, np.int16).astype(np.float32) / 32768.0
    spf = 16000 // FPS
    n = nframes + 4
    buf = np.zeros(n * spf, np.float32)
    buf[:min(a.size, buf.size)] = a[:buf.size]
    fr = buf.reshape(n, spf)
    rms = np.sqrt((fr ** 2).mean(1))
    zcr = (np.abs(np.diff(np.sign(fr), axis=1)) > 0).mean(1)
    loud = rms[rms > 0.01]
    ref = float(np.percentile(loud, 90)) if loud.size else 1.0
    return np.clip(rms / max(ref, 1e-4), 0, 1), zcr


def synth_env(spec):
    """No audio file: fake a plausible speech envelope from the word timings."""
    total = sum(int(round(sc['dur'] * FPS)) for sc in spec['scenes']) + 4
    env, zcr = np.zeros(total), np.full(total, 0.1)
    g0 = 0
    for sc in spec['scenes']:
        for w, a, b in sc['_words']:
            wv = 0.55 + 0.45 * ((zlib.crc32(w.encode()) % 100) / 100.0)
            for f in range(int((a) * FPS), int(b * FPS) + 1):
                u = (f / FPS - a) / max(1e-3, b - a)
                if 0 <= u <= 1 and g0 + f < total:
                    env[g0 + f] = wv * abs(math.sin(math.pi * u)) ** 0.7
        g0 += int(round(sc['dur'] * FPS))
    return env, zcr


def prep_audio(env, zcr):
    o = np.clip((env - 0.10) / 0.55, 0, 1) ** 0.85
    o = _movavg(o, 3)
    for i in range(1, o.size):  # fast attack, quick release
        o[i] = max(o[i], o[i - 1] * 0.55)
    zn = _movavg(np.clip(zcr / 0.22, 0, 1), 3)
    slow = _movavg(env, 12)
    beat = _movavg(np.clip((_movavg(env, 3) - slow * 1.15) * 2.4, 0, 1), 4)
    speak = np.clip(_movavg(env, 15) * 1.7, 0, 1)
    A_ENV.update(open=o, zn=zn, beat=beat, speak=speak, env=env)


LOOK_POSES = {'point', 'present', 'hold'}
JOINTS = ['t', 'h', 'lA', 'lE', 'rA', 'rE', 'lL', 'lK', 'rL', 'rK', 'bob']


def at(arr, i):
    return float(arr[min(max(i, 0), arr.size - 1)])


def simulate(sc, actor):
    """Spring-damper presenter: snappy gesture changes with slight overshoot, speech-driven beats, breathing, walking."""
    n = int(round(sc['dur'] * FPS))
    g0 = sc['_g0']
    gest = sorted(actor['gest'], key=lambda g: g['t'])
    cur = dict(POSES[gest[0]['pose']])
    vel = {k: 0.0 for k in JOINTS}
    tx = gest[0].get('x', actor.get('x0', 540))
    x = actor.get('x0', tx)
    xv, ph, look, gi = 0.0, 0.0, 0.0, 0
    sub = 3
    dt = 1.0 / (FPS * sub)
    K, D = 230.0, 19.0
    KX, DX = 12.0, 2 * math.sqrt(12.0)
    out = []
    for f in range(n):
        tl = f / FPS
        while gi + 1 < len(gest) and gest[gi + 1]['t'] <= tl:
            gi += 1
        g = gest[gi]
        if 'x' in g:
            tx = g['x']
        tgt = POSES[g['pose']]
        for _ in range(sub):
            for k in JOINTS:
                vel[k] += (K * (tgt[k] - cur[k]) - D * vel[k]) * dt
                cur[k] += vel[k] * dt
            xv += (KX * (tx - x) - DX * xv) * dt
            x += xv * dt
        speed = abs(xv)
        ph += min(speed, 450) / FPS * 0.0222
        pose = dict(cur)
        wk = clamp((speed - 40) / 120.0)
        if wk > 0:
            pose = lerp_pose(pose, walk_pose(ph / (2 * math.pi * 1.7), POSES['idle']), wk)
        gi_ = g0 + f
        op, zn, beat, sp = at(A_ENV['open'], gi_), at(A_ENV['zn'], gi_), at(A_ENV['beat'], gi_), at(A_ENV['speak'], gi_)
        live = 1 - wk
        pose['rA'] += (15 * beat + 4 * math.sin(tl * 3.3) * sp) * live
        pose['lA'] -= (7 * beat + 3 * math.sin(tl * 2.7 + 1) * sp) * live
        pose['rE'] += 10 * beat * live
        pose['h'] += 4.5 * beat - 1.5 * sp
        pose['t'] += 1.6 * sp * live + math.sin(tl * 2.4) * 1.0
        pose['bob'] += math.sin(tl * 2.4 + 1) * 2.0 - 4 * beat * live
        lt = 1.0 if g['pose'] in LOOK_POSES else 0.0
        look += (lt - look) * 0.18
        out.append(dict(pose=pose, x=x + math.sin(tl * 1.1 + g0) * 4 * live, open=op, zn=zn, beat=beat, look=look, mood=g.get('mood', 'smile')))
    return out


def anim_stats(spec):
    """Quality numbers written next to the video: lip-sync correlation, frozen spans, motion energy."""
    opens, envs, motion = [], [], []
    for sc in spec['scenes']:
        for a in sc.get('actors', []):
            if '_anim' not in a:
                continue
            prev = None
            for i, st in enumerate(a['_anim']):
                g = sc['_g0'] + i
                opens.append(st['open'])
                envs.append(at(A_ENV['env'], g))
                p = st['pose']
                arms = np.array([p['lA'], p['lE'], p['rA'], p['rE'], p['h']])
                motion.append(0.0 if prev is None else float(np.abs(arms - prev).sum()))
                prev = arms
    if not opens:
        return {}
    o, e, m = np.array(opens), np.array(envs), np.array(motion)
    corr = float(np.corrcoef(o, e)[0, 1]) if o.std() > 1e-6 and e.std() > 1e-6 else 0.0
    still, longest, run = m < 0.15, 0, 0
    for s in still:
        run = run + 1 if s else 0
        longest = max(longest, run)
    voiced = e > 0.3
    quiet = e < 0.05
    return dict(
        lip_corr=round(corr, 3),
        voiced_open_ratio=round(float((o[voiced] > 0.15).mean()), 3) if voiced.any() else 0.0,
        quiet_closed_ratio=round(float((o[quiet] < 0.12).mean()), 3) if quiet.any() else 1.0,
        motion_deg_per_s=round(float(m.mean() * FPS), 1),
        longest_still_s=round(longest / FPS, 2),
    )


# ------------------------------------------------------------------ props
def prop_scale(pr, tl):
    t0 = pr.get('t', 0)
    if tl < t0:
        return 0
    if pr.get('until') is not None and tl > pr['until']:
        return 0
    return clamp(out_back((tl - t0) / 0.3), 0, 1.25) * pr.get('s', 1)


def draw_prop(d, pr, tl, frame, hands):
    s = prop_scale(pr, tl)
    if s <= 0.01:
        return
    kind = pr['kind']
    x, y = pr.get('x', 540), pr.get('y', 800)
    if pr.get('attach') in hands:
        x, y = hands[pr['attach']]
        y -= 30 * s
    k = zlib.crc32(kind.encode()) % 97
    reveal = clamp((tl - pr.get('t', 0)) / 0.9)
    if kind == 'coin':
        dcircle(d, x, y, 44 * s, outline=AMBER, fill=(70, 55, 8), w=8 * s)
        dtext(d, x, y + 2 * s, '$', 54 * s, AMBER)
    elif kind == 'bill':
        for i, off in enumerate((-12, 0, 12)):
            d.rounded_rectangle([(x - 85 * s + off * s) * SS, (y - 42 * s - off * s) * SS, (x + 85 * s + off * s) * SS, (y + 42 * s - off * s) * SS], radius=8 * SS, outline=GREEN, fill=(12, 58, 36), width=int(5 * s * SS))
        dtext(d, x + 12 * s, y - 12 * s, '$', 52 * s, GREEN)
    elif kind == 'phone':
        d.rounded_rectangle([(x - 48 * s) * SS, (y - 84 * s) * SS, (x + 48 * s) * SS, (y + 84 * s) * SS], radius=14 * SS, outline=INK, fill=(18, 28, 50), width=int(6 * s * SS))
        for i in range(3):
            dline(d, [(x - 28 * s, y - 40 * s + i * 26 * s), (x + 28 * s, y - 40 * s + i * 26 * s)], 5 * s, BLUE, k + i, frame, 0.3)
        dcircle(d, x + 38 * s, y - 76 * s, 11 * s, fill=RED)
    elif kind == 'laptop':
        d.rounded_rectangle([(x - 120 * s) * SS, (y - 88 * s) * SS, (x + 120 * s) * SS, (y + 52 * s) * SS], radius=10 * SS, outline=INK, fill=(18, 28, 50), width=int(6 * s * SS))
        dline(d, [(x - 140 * s, y + 52 * s), (x + 140 * s, y + 52 * s), (x + 118 * s, y + 76 * s), (x - 118 * s, y + 76 * s), (x - 140 * s, y + 52 * s)], 6 * s, INK, k, frame, 0.5)
        ch = [(x - 85 * s, y + 20 * s), (x - 40 * s, y - 5 * s), (x - 5 * s, y + 8 * s), (x + 40 * s, y - 40 * s), (x + 85 * s, y - 60 * s)]
        dline(d, partial(ch, reveal), 6 * s, GREEN, k, frame, 0.3)
    elif kind == 'box':
        d.rectangle([(x - 68 * s) * SS, (y - 54 * s) * SS, (x + 68 * s) * SS, (y + 54 * s) * SS], outline=INK, fill=(70, 50, 28), width=int(6 * s * SS))
        dline(d, [(x - 68 * s, y - 20 * s), (x + 68 * s, y - 20 * s)], 6 * s, INK, k, frame, 0.3)
        d.rectangle([(x - 12 * s) * SS, (y - 54 * s) * SS, (x + 12 * s) * SS, (y - 20 * s) * SS], fill=(200, 170, 110))
        dtext(d, x, y + 22 * s, '?', 44 * s, INK)
    elif kind == 'chart':
        dline(d, [(x - 170 * s, y - 130 * s), (x - 170 * s, y + 110 * s), (x + 190 * s, y + 110 * s)], 7 * s, INK, k, frame, 0.5)
        pts = [(x - 150 * s, y + 80 * s), (x - 80 * s, y + 55 * s), (x - 20 * s, y + 62 * s), (x + 50 * s, y - 10 * s), (x + 110 * s, y - 40 * s), (x + 170 * s, y - 100 * s)]
        dline(d, partial(pts, reveal), 9 * s, GREEN, k + 1, frame, 0.6)
        if reveal >= 1:
            dline(d, [(x + 135 * s, y - 100 * s), (x + 170 * s, y - 100 * s), (x + 170 * s, y - 62 * s)], 9 * s, GREEN, k + 2, frame, 0.3)
    elif kind == 'warning':
        tri = [(x, y - 70 * s), (x + 74 * s, y + 52 * s), (x - 74 * s, y + 52 * s), (x, y - 70 * s)]
        d.polygon([pt(*p) for p in tri[:3]], fill=(70, 52, 8))
        dline(d, tri, 9 * s, AMBER, k, frame, 0.6)
        dtext(d, x, y + 12 * s, '!', 78 * s, AMBER)
    elif kind == 'siren':
        d.pieslice([(x - 50 * s) * SS, (y - 50 * s) * SS, (x + 50 * s) * SS, (y + 50 * s) * SS], 180, 360, fill=RED)
        d.rectangle([(x - 60 * s) * SS, (y) * SS, (x + 60 * s) * SS, (y + 18 * s) * SS], fill=(90, 100, 120))
        on = (frame // 5) % 2 == 0
        for a in (-60, -20, 20, 60):
            dx, dy = math.sin(math.radians(a)), -math.cos(math.radians(a))
            if on:
                dline(d, [(x + dx * 66 * s, y - 14 * s + dy * 66 * s), (x + dx * 94 * s, y - 14 * s + dy * 94 * s)], 6 * s, RED, k, frame, 0.3)
    elif kind == 'card':
        d.rounded_rectangle([(x - 95 * s) * SS, (y - 60 * s) * SS, (x + 95 * s) * SS, (y + 60 * s) * SS], radius=14 * SS, outline=BLUE, fill=(16, 34, 70), width=int(6 * s * SS))
        d.rectangle([(x - 95 * s) * SS, (y - 30 * s) * SS, (x + 95 * s) * SS, (y - 8 * s) * SS], fill=BLUE)
    elif kind == 'bubble':
        lines = wrap(pr.get('text', ''), 44 * s, 460 * s)
        bw = max(twidth(l, 44 * s) for l in lines) + 56 * s
        bh = len(lines) * 56 * s + 40 * s
        d.rounded_rectangle([(x - bw / 2) * SS, (y - bh / 2) * SS, (x + bw / 2) * SS, (y + bh / 2) * SS], radius=26 * SS, outline=INK, fill=(22, 34, 60), width=int(5 * s * SS))
        tx = pr.get('tail', 'down')
        d.polygon([pt(x - 20 * s, y + bh / 2 - 2), pt(x + 24 * s, y + bh / 2 - 2), pt(x + (-30 if tx == 'left' else 8) * s, y + bh / 2 + 44 * s)], fill=(22, 34, 60))
        dline(d, [(x - 20 * s, y + bh / 2), (x + (-30 if tx == 'left' else 8) * s, y + bh / 2 + 44 * s), (x + 24 * s, y + bh / 2)], 5 * s, INK, k, frame, 0.2)
        for i, l in enumerate(lines):
            dtext(d, x, y - bh / 2 + 20 * s + 28 * s + i * 56 * s, l, 44 * s, INK)
    elif kind == 'check':
        dline(d, partial([(x - 50 * s, y), (x - 15 * s, y + 38 * s), (x + 55 * s, y - 50 * s)], reveal), 16 * s, GREEN, k, frame, 0.5)
    elif kind == 'cross':
        dline(d, partial([(x - 45 * s, y - 45 * s), (x + 45 * s, y + 45 * s)], clamp(reveal * 2)), 16 * s, RED, k, frame, 0.5)
        if reveal > 0.5:
            dline(d, partial([(x + 45 * s, y - 45 * s), (x - 45 * s, y + 45 * s)], clamp((reveal - 0.5) * 2)), 16 * s, RED, k + 1, frame, 0.5)
    elif kind == 'text':
        dtext(d, x, y, pr.get('text', ''), pr.get('size', 80) * s, tuple(pr.get('color', INK)), stroke=0)
    elif kind == 'counter':
        v0, v1 = pr.get('from', 0), pr.get('to', 100)
        val = lerp(v0, v1, ease_out((tl - pr.get('t', 0)) / pr.get('over', 1.4)))
        dtext(d, x, y, f"{pr.get('prefix', '$')}{int(val):,}{pr.get('suffix', '')}", pr.get('size', 120) * s, tuple(pr.get('color', GREEN)), stroke=0)
    elif kind == 'arrow':
        x2, y2 = pr.get('x2', x + 100), pr.get('y2', y)
        p = partial([(x, y), (x2, y2)], reveal)
        dline(d, p, 10 * s, tuple(pr.get('color', AMBER)), k, frame, 0.6)
        if reveal >= 1:
            ang = math.atan2(y2 - y, x2 - x)
            for da in (2.6, -2.6):
                dline(d, [(x2, y2), (x2 + math.cos(ang + da) * 36 * s, y2 + math.sin(ang + da) * 36 * s)], 10 * s, tuple(pr.get('color', AMBER)), k + 3, frame, 0.3)


# ------------------------------------------------------------------ stamp
STAMPS = {
    'legal': ('LEGAL', GREEN), 'illegal': ('ILLEGAL', RED), 'depends': ('IT DEPENDS', AMBER), 'risky': ('RISKY', AMBER), 'scam': ('SCAM', RED),
}
_STAMP_CACHE = {}


def stamp_layer(kind):
    if kind in _STAMP_CACHE:
        return _STAMP_CACHE[kind]
    text, col = STAMPS[kind]
    px = 190 if len(text) <= 7 else 140
    wd, ht = int(twidth(text, px) + 110), int(px + 90)
    im = Image.new('RGBA', (wd * SS, ht * SS), (0, 0, 0, 0))
    dd = ImageDraw.Draw(im)
    dd.rounded_rectangle([0, 0, wd * SS - 1, ht * SS - 1], radius=26 * SS, fill=(*BG, 235), outline=col, width=14 * SS)
    dd.rounded_rectangle([20 * SS, 20 * SS, (wd - 20) * SS, (ht - 20) * SS], radius=14 * SS, outline=col, width=5 * SS)
    dd.text((wd * SS / 2, ht * SS / 2 + 4 * SS), text, font=font(px * SS), fill=col, anchor='mm')
    _STAMP_CACHE[kind] = im
    return im


def draw_stamp(img, st, tl):
    t0 = st['t']
    if tl < t0:
        return 0
    u = (tl - t0) / 0.2
    sc = (1 if u >= 1 else lerp(3.0, 1.0, ease_out(u))) * st.get('scale', 0.55)
    base = stamp_layer(st['kind'])
    ang = st.get('angle', -7)
    nw, nh = max(2, int(base.width * sc)), max(2, int(base.height * sc))
    lay = base.resize((nw, nh), Image.BILINEAR).rotate(ang, expand=True, resample=Image.BILINEAR)
    cx, cy = st.get('x', 540) * SS, st.get('y', 1405) * SS
    lay2 = lay.copy()
    if u < 1:
        lay2.putalpha(lay.getchannel('A').point(lambda a: int(a * clamp(u * 3))))
    img.alpha_composite(lay2, (int(cx - lay.width / 2), int(cy - lay.height / 2)))
    return clamp(1 - (tl - t0 - 0.2) / 0.35) if tl >= t0 + 0.2 else 0


# ------------------------------------------------------------------ captions
def timed_words(sc):
    if sc.get('words'):
        return [(w, a, b) for w, a, b in sc['words']]
    txt = sc.get('narration', '').split()
    if not txt:
        return []
    t0, t1 = 0.35, sc['dur'] - 0.25
    wts = [len(w) + 2 for w in txt]
    tot, out, cur = sum(wts), [], t0
    for w, wt in zip(txt, wts):
        dt = (t1 - t0) * wt / tot
        out.append((w, cur, cur + dt))
        cur += dt
    return out


def chunk_words(words):
    chunks, cur, n = [], [], 0
    for w in words:
        if cur and (n + len(w[0]) > 26 or len(cur) >= 5):
            chunks.append(cur)
            cur, n = [], 0
        cur.append(w)
        n += len(w[0]) + 1
        if w[0].endswith(('.', '?', '!')):
            chunks.append(cur)
            cur, n = [], 0
    if cur:
        chunks.append(cur)
    return chunks


def draw_caption(d, chunks, tl):
    active = None
    for ch in chunks:
        if ch[0][1] <= tl:
            active = ch
    if not active or tl > active[-1][2] + 0.5:
        return
    px = 78
    lines, cur = [], []
    for w in active:
        t = ' '.join([x[0] for x in cur] + [w[0]])
        if twidth(t.upper(), px) > 940 and cur:
            lines.append(cur)
            cur = []
        cur.append(w)
    lines.append(cur)
    y0 = 1575 - (len(lines) - 1) * 50
    for li, ln in enumerate(lines):
        text = ' '.join(x[0] for x in ln).upper()
        x = 540 - twidth(text, px) / 2
        for w in ln:
            tw = w[0].upper()
            on = w[1] <= tl < w[2] + 0.04
            dtext(d, x, y0 + li * 100, tw, px, AMBER if on else INK, stroke=9, stroke_fill=(5, 8, 16), anchor='lm')
            x += twidth(tw + ' ', px)


# ------------------------------------------------------------------ background
_BG_CACHE = {}


def background(style):
    if style in _BG_CACHE:
        return _BG_CACHE[style]
    im = Image.new('RGB', (W * SS, H * SS), BG)
    d = ImageDraw.Draw(im)
    if style == 'grid':
        for gx in range(0, W + 1, 90):
            d.line([(gx * SS, 0), (gx * SS, H * SS)], fill=(16, 26, 46), width=2 * SS)
        for gy in range(0, H + 1, 90):
            d.line([(0, gy * SS), (W * SS, gy * SS)], fill=(16, 26, 46), width=2 * SS)
    elif style == 'dots':
        for gx in range(45, W, 90):
            for gy in range(45, H, 90):
                dcircle(d, gx, gy, 3, fill=(24, 38, 66))
    d.line([(60 * SS, GROUND_Y * SS), ((W - 60) * SS, GROUND_Y * SS)], fill=DIM, width=7 * SS)
    _BG_CACHE[style] = im
    return im


# ------------------------------------------------------------------ SFX (numpy synth)
def synth(kind):
    n = lambda dur: np.arange(int(SR * dur)) / SR
    if kind == 'thud':
        t = n(0.6)
        rng = np.random.RandomState(1)
        return 0.9 * np.sin(2 * np.pi * 62 * t) * np.exp(-8 * t) + 0.45 * rng.uniform(-1, 1, t.size) * np.exp(-50 * t)
    if kind == 'pop':
        t = n(0.22)
        return 0.55 * np.sin(2 * np.pi * (380 + 1500 * t) * t) * np.exp(-24 * t)
    if kind == 'ding':
        t = n(0.9)
        return 0.45 * np.sin(2 * np.pi * 1318 * t) * np.exp(-5 * t) + 0.25 * np.sin(2 * np.pi * 1976 * t) * np.exp(-6 * t)
    if kind == 'buzz':
        t = n(0.7)
        return 0.32 * np.sign(np.sin(2 * np.pi * 105 * t)) * np.exp(-4.5 * t)
    if kind == 'whoosh':
        t = n(0.45)
        rng = np.random.RandomState(2)
        x = rng.uniform(-1, 1, t.size)
        x = x - np.convolve(x, np.ones(40) / 40, mode='same')
        env = np.sin(np.pi * np.clip(t / 0.45, 0, 1)) ** 2
        return 0.5 * x * env
    raise KeyError(kind)


def mix_sfx(events, total, path):
    buf = np.zeros(int(SR * (total + 1.0)))
    for t, kind, vol in events:
        s = synth(kind) * vol
        i = int(t * SR)
        buf[i:i + s.size] += s[:buf.size - i]
    buf = np.clip(buf, -1, 1)
    with wave.open(path, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((buf * 32000).astype(np.int16).tobytes())


# ------------------------------------------------------------------ scene render
def prep_scene(sc, g0=0):
    sc['_g0'] = g0
    for a in sc.get('actors', []):
        if 'track' not in a:
            continue
        kfs = sorted(a['track'], key=lambda k: k['t'])
        x = a.get('x', 540)
        for k in kfs:
            k['x'] = k.get('x', x)
            x = k['x']
        a['_kfs'] = kfs
    sc['_words'] = timed_words(sc)
    sc['_chunks'] = chunk_words(sc['_words'])


def finish_scene(sc):
    for a in sc.get('actors', []):
        if a.get('gest'):
            a['_anim'] = simulate(sc, a)


def render_scene_frame(sc, tl, gframe, sc_index):
    img = background(sc.get('bg', 'grid')).copy().convert('RGBA')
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
            col = tuple(int(lerp(BG[j], INK[j], fade)) for j in range(3))
            dtext(d, 540, (470 if sc.get('num') is not None else 330) + i * 92, l, 74, col)
    hands = {}
    blink = ((tl + sc_index * 0.9) % 3.3) < 0.12
    if sc.get('board'):
        u = ease_out(tl / 0.4)
        bx0, bx1 = 520, 520 + 520 * u
        if bx1 - bx0 > 8:
            d.rounded_rectangle([bx0 * SS, 640 * SS, bx1 * SS, 1262 * SS], radius=34 * SS, fill=(14, 23, 42), outline=(46, 68, 108), width=5 * SS)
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


def build_sfx(spec):
    ev, t0 = [], 0.0
    for i, sc in enumerate(spec['scenes']):
        ev.append((t0, 'whoosh', 0.5))
        for pr in sc.get('props', []):
            if pr['kind'] in ('coin', 'bill', 'box', 'phone', 'laptop', 'warning', 'siren', 'card', 'bubble', 'check', 'cross', 'chart'):
                ev.append((t0 + pr.get('t', 0), 'pop', 0.45))
        if sc.get('stamp'):
            k = sc['stamp']['kind']
            ev.append((t0 + sc['stamp']['t'], 'thud', 1.0))
            ev.append((t0 + sc['stamp']['t'] + 0.08, 'ding' if k == 'legal' else 'buzz', 0.55))
        t0 += sc['dur']
    return ev, t0


_SPEC = {}


def _job(args):
    i, f, gf = args
    sc = _SPEC['scenes'][i]
    return render_scene_frame(sc, f / FPS, gf, i).tobytes()


def main():
    args = sys.argv[1:]
    spec = json.load(open(args[0]))
    out = args[1]
    voice = args[args.index('--voice') + 1] if '--voice' in args else None
    still = None
    if '--still' in args:
        j = args.index('--still')
        still = (float(args[j + 1]), args[j + 2])
    g0 = 0
    for sc in spec['scenes']:
        prep_scene(sc, g0)
        g0 += int(round(sc['dur'] * FPS))
    if voice and os.path.exists(voice):
        env, zcr = load_env(voice, g0)
    else:
        env, zcr = synth_env(spec)
    prep_audio(env, zcr)
    for sc in spec['scenes']:
        finish_scene(sc)
    stats = anim_stats(spec)
    if still:
        t, path = still
        acc = 0
        for i, sc in enumerate(spec['scenes']):
            if t < acc + sc['dur']:
                render_scene_frame(sc, t - acc, int(t * FPS), i).save(path)
                return
            acc += sc['dur']
        return
    print('anim stats:', json.dumps(stats), flush=True)
    try:
        json.dump(stats, open(out + '.anim.json', 'w'))
    except OSError:
        pass
    ev, total = build_sfx(spec)
    sfx = out + '.sfx.wav'
    mix_sfx(ev, total, sfx)
    cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-']
    if voice:
        cmd += ['-i', voice, '-i', sfx, '-filter_complex', '[1:a]volume=1.0[v];[2:a]volume=0.5[s];[v][s]amix=inputs=2:duration=longest:normalize=0,loudnorm=I=-14:TP=-1.5[a]', '-map', '0:v', '-map', '[a]']
    else:
        cmd += ['-i', sfx, '-map', '0:v', '-map', '1:a']
    cmd += ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-t', f'{total:.2f}', '-movflags', '+faststart', out]
    p = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    jobs, gf = [], 0
    for i, sc in enumerate(spec['scenes']):
        for f in range(int(round(sc['dur'] * FPS))):
            jobs.append((i, f, gf))
            gf += 1
    _SPEC.update(spec)
    workers = max(1, min(os.cpu_count() or 1, 4))
    done = 0
    if workers > 1:
        import multiprocessing as mp
        with mp.get_context('fork').Pool(workers) as pool:
            for b in pool.imap(_job, jobs, chunksize=4):
                p.stdin.write(b)
                done += 1
                if done % 300 == 0:
                    print(f'  rendered {done}/{len(jobs)} frames', flush=True)
    else:
        for jb in jobs:
            p.stdin.write(_job(jb))
            done += 1
    p.stdin.close()
    if p.wait() != 0:
        raise SystemExit('ffmpeg failed')
    try:
        os.unlink(sfx)
    except OSError:
        pass
    print(f'wrote {out} ({total:.1f}s, {gf} frames, {workers} workers)')


if __name__ == '__main__':
    main()
