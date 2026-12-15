#!/usr/bin/env python3
"""
Original background music, made from scratch (piano, guitar-like plucks, pads, bass, soft drums). No samples, so no copyright claims.
numpy only. Every preset is a recipe; a random seed varies melody and chord order so no two videos get the same track.

usage: python3 gen.py --kind fin_short|fin_long|stoic_short|stoic_long|hist_short|live [--preset name] [--seed N] --out file.(wav|mp3) [--list]
Short kinds make a seamless 25-40 s loop. Long kinds make a 3-5 minute track that starts calm and rises, with no repeated sections.
"""
import sys, os, argparse, subprocess
import numpy as np
SR = 44100


def _filt(x, f, kind, order=4):
    X = np.fft.rfft(x)
    fr = np.fft.rfftfreq(len(x), 1 / SR)
    if kind == 'lp':
        g = 1 / np.sqrt(1 + (fr / f) ** order)
    else:
        g = 1 / np.sqrt(1 + (f / np.maximum(fr, 1e-3)) ** order)
    return np.fft.irfft(X * g, len(x))


def lp(x, f): return _filt(x, f, 'lp')
def hp(x, f): return _filt(x, f, 'hp', 2)
def bp(x, lo, hi): return hp(lp(x, hi), lo)
def midi(n): return 440.0 * 2 ** ((n - 69) / 12)
def T(d): return np.arange(int(SR * d)) / SR


def piano(n, dur, vel=1.0):
    t = T(dur); f = midi(n); y = 0
    for k, a in enumerate([1, .5, .3, .18, .1, .06], 1):
        y = y + a * np.sin(2 * np.pi * f * k * (1 + 0.0004 * k * k) * t) * np.exp(-t * (2.0 + k * 1.2))
    return y * np.minimum(1, t / 0.004) * vel


def guitar(n, dur, vel=1.0):
    """plucked-string tone: bright start, upper harmonics die fast, a little body and pick noise"""
    t = T(dur); f = midi(n); y = 0
    for k in range(1, 15):
        if f * k > 9000: break
        a = (1.0 / k) * abs(np.sin(np.pi * k * 0.17)) + 0.02
        y = y + a * np.sin(2 * np.pi * f * k * 1.0003 * t + k) * np.exp(-t * (1.3 + 0.55 * k ** 1.25))
    pick = lp(np.random.randn(len(t)), 4500) * np.exp(-t * 90) * 0.35
    body = lp(y, 320) * 0.5
    y = (y + body + pick) * np.minimum(1, t / 0.002)
    return y * vel * 0.8


def pad(n, dur):
    t = T(dur); f = midi(n); y = 0
    for d in (-.09, 0, .09):
        y = y + (2 * ((f * 2 ** (d / 12) * t) % 1) - 1)
    return lp(y, 800) * np.minimum(1, t / 1.5) * np.minimum(1, (dur - t) / 1.5) / 3


def s808(n, dur, vel=1, glide=0):
    t = T(dur); f = midi(n) * (2 ** (glide / 12 * np.exp(-t * 8)))
    return np.tanh(np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 1.6) * np.minimum(1, t / 0.004) * 2.6) * vel


def subb(n, dur, vel=1):
    t = T(dur); return np.sin(2 * np.pi * midi(n) * t) * np.exp(-t * 2.2) * np.minimum(1, t / 0.006) * vel


def kick(vel=1):
    t = T(.4); f = 48 + 150 * np.exp(-t * 35)
    return np.tanh(1.8 * np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t * 8)) * vel


def clap(vel=1):
    n = np.random.randn(int(SR * .25)); t = np.arange(len(n)) / SR
    return bp(n, 900, 6000) * (np.exp(-t * 22) + .6 * np.exp(-((t - .012) ** 2) * 8e4)) * .9 * vel


def hat(d=.05, o=False):
    n = np.random.randn(int(SR * d)); return hp(n, 7500) * np.exp(-np.arange(len(n)) / SR * (22 if o else 80)) * .5


def cow(vel=1):
    t = T(.35); y = (np.sign(np.sin(2 * np.pi * 562 * t)) + np.sign(np.sin(2 * np.pi * 845 * t))) * np.exp(-t * 14)
    return bp(y, 500, 3500) * .35 * vel


def lead(n, dur, vel=1):
    t = T(dur); f = midi(n) * (1 + 0.004 * np.sin(2 * np.pi * 5.5 * t) * np.minimum(1, t * 2))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) + .4 * np.sin(4 * np.pi * np.cumsum(f) / SR)
    return lp(y, 2500) * np.exp(-t * 2.5) * np.minimum(1, t / .01) * vel


MIN = [0, 2, 3, 5, 7, 8, 10]
MAJ = [0, 2, 4, 5, 7, 9, 11]
PROGS_MIN = [[0, 5, 2, 6], [0, 3, 5, 4], [0, 2, 5, 6], [5, 6, 0, 0], [0, 6, 5, 4], [0, 4, 5, 3], [0, 5, 3, 6]]
PROGS_MAJ = [[0, 4, 5, 3], [0, 5, 3, 4], [0, 3, 4, 3], [5, 3, 0, 4], [0, 2, 5, 4]]

# name: bpm, root(midi), scale, lead instrument(s), bass, drums, feel
PRESETS = {
    # ---- finance Shorts: loops
    'fs_lofi_piano':   dict(kind='fin_short', bpm=78,  root=57, sc='min', inst=('piano',), bass='sub',  drums='lofi', bars=8,  mood='calm'),
    'fs_acoustic':     dict(kind='fin_short', bpm=100, root=55, sc='maj', inst=('guitar',), bass='sub', drums='soft', bars=12, mood='warm'),
    'fs_dark_pulse':   dict(kind='fin_short', bpm=90,  root=50, sc='min', inst=('piano',), bass='808', drums='trap', bars=12, mood='dark'),
    'fs_bright_pluck': dict(kind='fin_short', bpm=112, root=60, sc='maj', inst=('guitar', 'piano'), bass='sub', drums='soft', bars=14, mood='bright'),
    'fs_grind_trap':   dict(kind='fin_short', bpm=130, root=53, sc='min', inst=('piano', 'guitar'), bass='808', drums='trap', bars=16, mood='hard'),
    # ---- finance long / live: rising tracks
    'fl_night_drive':  dict(kind='fin_long', bpm=140, root=57, sc='min', inst=('piano', 'guitar'), bass='808', drums='phonk', mood='rise'),
    'fl_grindset':     dict(kind='fin_long', bpm=136, root=53, sc='min', inst=('guitar', 'piano'), bass='808', drums='phonk', mood='rise'),
    'fl_redline':      dict(kind='fin_long', bpm=146, root=50, sc='min', inst=('piano',), bass='808', drums='phonk', mood='rise'),
    'fl_golden_hour':  dict(kind='fin_long', bpm=108, root=55, sc='maj', inst=('guitar', 'piano'), bass='sub', drums='soft', mood='rise'),
    'fl_steady_climb': dict(kind='fin_long', bpm=120, root=52, sc='min', inst=('piano', 'guitar'), bass='sub', drums='trap', mood='rise'),
    # ---- stoic Shorts: loops
    'ss_stone_piano':  dict(kind='stoic_short', bpm=62, root=50, sc='min', inst=('piano',), bass='sub', drums='none', bars=8, mood='calm'),
    'ss_lonely_guitar': dict(kind='stoic_short', bpm=70, root=57, sc='min', inst=('guitar',), bass='sub', drums='none', bars=8, mood='calm'),
    'ss_iron_drone':   dict(kind='stoic_short', bpm=66, root=45, sc='min', inst=('piano', 'guitar'), bass='sub', drums='soft', bars=8, mood='dark'),
    # ---- Driftreel (history and legends) Shorts: even, calm loops with no rise and no drop, each with its own sound
    'hs_temple_keys':   dict(kind='hist_short', bpm=58, root=43, sc='min', inst=('piano',), bass='sub', drums='none', bars=8, mood='calm'),
    'hs_caravan_guitar': dict(kind='hist_short', bpm=76, root=52, sc='min', inst=('guitar',), bass='sub', drums='soft', bars=8, mood='warm'),
    'hs_dawn_ruins':    dict(kind='hist_short', bpm=64, root=55, sc='maj', inst=('piano',), bass='sub', drums='none', bars=8, mood='calm'),
    'hs_bronze_age':    dict(kind='hist_short', bpm=70, root=48, sc='min', inst=('piano', 'guitar'), bass='sub', drums='soft', bars=8, mood='dark'),
    'hs_silk_road':     dict(kind='hist_short', bpm=84, root=50, sc='min', inst=('guitar',), bass='sub', drums='lofi', bars=8, mood='warm'),
    # ---- stoic long
    'sl_marble_hall':  dict(kind='stoic_long', bpm=66, root=50, sc='min', inst=('piano', 'guitar'), bass='sub', drums='soft', mood='rise_soft'),
    'sl_ashes_to_dawn': dict(kind='stoic_long', bpm=72, root=45, sc='min', inst=('guitar', 'piano'), bass='sub', drums='soft', mood='rise_soft'),
}
KINDS = {'hist_short': 'hist_short', 'fin_short': 'fin_short', 'fin_long': 'fin_long', 'stoic_short': 'stoic_short', 'stoic_long': 'stoic_long', 'live': 'fin_long'}
SECS_LONG = [('intro', 16), ('build1', 16), ('build2', 16), ('drop', 24), ('break', 8), ('drop2', 24), ('drop', 8), ('break', 4), ('intro', 4)]
SECS_SOFT = [('intro', 16), ('build1', 16), ('groove', 16), ('build2', 8), ('groove', 16), ('break', 8), ('groove', 16), ('intro', 6)]
GAIN = {'intro': .4, 'build1': .6, 'build2': .8, 'groove': .85, 'drop': 1.0, 'drop2': 1.05, 'break': .5}


def render(P, seed, secs):
    rng = np.random.default_rng(seed); np.random.seed(seed % (2 ** 31))
    sc = MIN if P['sc'] == 'min' else MAJ
    progs = PROGS_MIN if P['sc'] == 'min' else PROGS_MAJ
    beat = 60.0 / P['bpm']; bar = beat * 4; nb = sum(b for _, b in secs)
    N = int(SR * (bar * nb + 6))
    M = np.zeros(N); PD = np.zeros(N); B = np.zeros(N); D = np.zeros(N); X = np.zeros(N)

    def add(buf, y, t):
        i = int(t * SR)
        if 0 <= i < len(buf):
            y = y[:len(buf) - i]; buf[i:i + len(y)] += y

    def play(inst, n, dur, vel):
        return (guitar if inst == 'guitar' else piano)(n, dur, vel)

    insts = P['inst']; bi = 0; env_pts = []
    for kind, nbars in secs:
        prog = progs[rng.integers(len(progs))]
        motif = [int(x) for x in rng.choice([0, 1, 2, 3, 4, 5], size=4)]
        for b in range(nbars):
            t0 = bi * bar; bi += 1
            deg = prog[(b // 2) % 4] if kind in ('drop', 'drop2', 'groove') else prog[b % 4]
            r = P['root'] + sc[deg]
            third = (sc[(deg + 2) % 7] - sc[deg]) % 12; fifth = (sc[(deg + 4) % 7] - sc[deg]) % 12
            ch = [r, r + third, r + fifth]
            arp = ch + [ch[0] + 12, ch[1] + 12]
            last = b >= nbars - 4
            ins = insts[(b // 2) % len(insts)]
            for c in ch:
                add(PD, pad(c + 12, bar + 1.5) * (.5 if kind != 'intro' else .7), t0)
            if kind in ('intro', 'break'):
                for i in (0, 3, 5):
                    if rng.random() < .85:
                        add(M, play(ins, arp[rng.integers(5)] + 12, 2.5, .6 * (.8 + .4 * rng.random())) * .35, t0 + i * beat / 2)
            elif kind in ('build1', 'groove'):
                pat = [0, 1, 2, 3, 2, 1, 2, 4] if kind == 'build1' else [0, 2, 1, 3, 2, 4, 3, 1]
                for i in range(8):
                    add(M, play(ins, arp[pat[i]] + 12, 1.4, (.9 if i % 2 == 0 else .6)) * .33, t0 + i * beat / 2)
                if P['bass'] != 'none' and (b >= 4 or kind == 'groove'):
                    add(B, subb(r - 12, beat * 1.8, .5), t0)
                    if kind == 'groove': add(B, subb(r - 12 + 7, beat * 1.0, .4), t0 + 2 * beat)
                if P['drums'] != 'none':
                    for q in range(4): add(D, hat(.04) * .45, t0 + q * beat + beat / 2)
                    if kind == 'groove' and P['drums'] in ('soft', 'lofi'):
                        add(D, kick(.5), t0); add(D, kick(.4), t0 + 2.5 * beat); add(D, clap(.35), t0 + beat); add(D, clap(.35), t0 + 3 * beat)
            elif kind == 'build2':
                for i in range(8):
                    add(M, play(ins, arp[[0, 2, 1, 3, 2, 4, 3, 1][i]] + 12, 1.2, .8) * .33, t0 + i * beat / 2)
                for q in range(4):
                    add(B, subb(r - 12, beat * .95, .7), t0 + q * beat)
                    if q in (0, 2): add(D, kick(.6), t0 + q * beat)
                for q in range(8): add(D, hat(.04) * (.6 + .4 * (q % 2)), t0 + q * beat / 2)
                if last:
                    n = int(2 ** (b - (nbars - 4) + 2)) * 2
                    for k in range(n * 2): add(D, clap(.3 + .5 * k / (n * 2)), t0 + k * bar / (n * 2))
                    add(X, lp(np.random.randn(int(SR * bar)), 4000) * np.linspace(0, 1, int(SR * bar)) ** 2 * .35, t0)
            else:  # drop / drop2
                dr = P['drums']
                for pos in ([0, 1.5, 2.5] if b % 2 == 0 else [0, 1, 2.75]): add(D, kick(.95), t0 + pos * beat)
                for pos in (1, 3): add(D, clap(.8), t0 + pos * beat)
                for q in range(8): add(D, hat(.04) * (.7 if q % 2 else 1), t0 + q * beat / 2)
                if b % 4 == 3:
                    for k in range(8): add(D, hat(.03) * (.5 + .1 * k), t0 + 3 * beat + k * beat / 8)
                if dr == 'phonk':
                    for pos in ([0, .75, 1.5, 2.5, 3] if b % 2 == 0 else [0, .5, 1.5, 2.25, 3.25]): add(D, cow(.8 + .2 * rng.random()), t0 + pos * beat)
                for pos, dd, g in ((0, 1.0, 0), (.75, .7, 0), (1.5, .9, -5 if b % 2 else 0), (2.5, .8, 3), (3.25, .6, 0)):
                    add(B, (s808 if P['bass'] == '808' else (lambda n, d, v, gl: subb(n, d, v)))(r - 12 + (0 if rng.random() > .2 else 7), beat * dd + .2, .9, g), t0 + pos * beat)
                motif = [(m + int(rng.integers(-1, 2))) % 6 if rng.random() < .35 else m for m in motif]
                notes = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12, ch[2] + 12]
                for i, pos in enumerate([0, .5, 1, 2, 2.5, 3.25]):
                    add(M, play(ins, notes[motif[i % 4]] + 12, 1.2, .85) * .36, t0 + pos * beat)
                if kind == 'drop2' and b % 2 == 0:
                    for i, pos in enumerate([0, 1.5, 2.5]): add(M, lead(ch[(i + b) % 3] + 24, beat * 1.4, .6) * .22, t0 + pos * beat)
        env_pts.append((kind, nbars))
    return M, PD, B, D, X, bar, nb, env_pts


def short_loop(P, seed):
    """a seamless loop: render the bars, then fold the reverb tail back onto the start"""
    rng = np.random.default_rng(seed)
    bars = P['bars']; secs = [('groove', bars)]
    M, PD, B, D, X, bar, nb, _ = render(P, seed, secs)
    L = int(SR * bar * nb)
    out = M + PD * .55 + B * (.9 if P['bass'] != 'none' else 0) + D * (.45 if P['drums'] != 'none' else 0) + X
    d = np.zeros_like(out)
    for dl, g in ((.19, .26), (.37, .16), (.61, .1)):
        k = int(dl * SR); d[k:] += out[:-k] * g
    out = out + lp(d, 3500)
    loop = out[:L].copy(); tail = out[L:L + int(SR * 3)]
    loop[:len(tail)] += tail  # tail wraps to the start: no click, no silence at the seam
    loop = np.tanh(loop * 1.2)
    k = int(SR * .006); ramp = np.linspace(0, 1, k)
    loop[:k] *= ramp; loop[-k:] *= ramp[::-1]  # 6 ms fade at the seam: no click when it loops
    return loop / (np.max(np.abs(loop)) + 1e-9) * .78


def long_track(P, seed):
    secs = SECS_LONG if P['mood'] == 'rise' else SECS_SOFT
    M, PD, B, D, X, bar, nb, pts = render(P, seed, secs)
    out = M + PD * .55 + B * .95 + D * .55 + X
    out = out[:int(SR * bar * nb)]
    d = np.zeros_like(out)
    for dl, g in ((.19, .28), (.37, .18), (.61, .1)):
        k = int(dl * SR); d[k:] += out[:-k] * g
    out = out + lp(d, 3500)
    env = np.zeros(len(out)); pos = 0; prev = .4
    for kind, nbars in pts:
        a, b2 = int(pos * bar * SR), int((pos + nbars) * bar * SR); g = GAIN[kind]
        env[a:b2] = np.linspace(prev, g, b2 - a) if kind in ('intro', 'build1', 'build2') else g
        prev = g; pos += nbars
    env = lp(env, 2)
    if P['mood'] == 'rise_soft': env = .35 + env * .65  # gentler contrast for Stoic content
    out = np.tanh(out * env * 1.4)
    f = int(SR * 4); out[:f] *= np.linspace(0, 1, f); out[-f:] *= np.linspace(1, 0, f)
    return out / np.max(np.abs(out)) * .78


def write(sig, path):
    st = np.stack([sig, np.roll(sig, int(SR * 0.012))], 1)
    raw = (np.clip(st, -1, 1) * 32767).astype('<i2').tobytes()
    codec = ['-b:a', '192k'] if path.lower().endswith('.mp3') else ['-c:a', 'pcm_s16le']
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(SR), '-ac', '2', '-i', '-'] + codec + [path], input=raw, check=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--kind'); ap.add_argument('--preset'); ap.add_argument('--seed', type=int); ap.add_argument('--out'); ap.add_argument('--list', action='store_true')
    a = ap.parse_args()
    if a.list:
        for k, v in PRESETS.items(): print(k, v['kind'], v['bpm'])
        return
    name = a.preset
    if not name:
        pool = [k for k, v in PRESETS.items() if v['kind'] == KINDS.get(a.kind, a.kind)]
        name = pool[np.random.randint(len(pool))]
    P = PRESETS[name]
    seed = a.seed if a.seed is not None else int(np.random.randint(1, 10 ** 6))
    sig = short_loop(P, seed) if 'short' in P['kind'] else long_track(P, seed)
    write(sig, a.out)
    print(f'{name} seed={seed} {len(sig) / SR:.1f}s -> {a.out}')


if __name__ == '__main__':
    main()
