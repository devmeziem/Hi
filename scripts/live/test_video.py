#!/usr/bin/env python3
"""
Makes a short TEST video (about 50 s, 1080p, black and white or colour) for checking the livestream chain end to end.
No AI, no voice: a presenter, drawn scenes, captions and a music bed. Zero cost, so the free tier is not wasted on content.
usage: python3 test_video.py out.mp4 [--look mono|color] [--brand Xenvest]
"""
import sys, os, json, subprocess, tempfile
HERE = os.path.dirname(os.path.abspath(__file__))
LANE = os.path.join(HERE, '..', 'lane_v1')
out = sys.argv[1]
look = sys.argv[sys.argv.index('--look') + 1] if '--look' in sys.argv else 'mono'
brand = sys.argv[sys.argv.index('--brand') + 1] if '--brand' in sys.argv else 'Xenvest'


def words(text, dur, lead=0.3):
    ws = text.split(); step = (dur - lead - 0.4) / max(1, len(ws)); t = lead; res = []
    for w in ws:
        res.append([w, round(t, 3), round(t + step * 0.92, 3)]); t += step
    return res


def beat(text, dur, vis, verdict='none', pose='present'):
    return dict(kind='beat', dur=dur, bg='indigo', tie='tie', vis=vis, verdict=verdict, vt=dur * 0.6, words=words(text, dur),
                actors=[dict(x0=300, gest=[dict(t=0, pose='idle', x=300, mood='smile'), dict(t=0.4, pose=pose, mood='smile')])])


S = [
    dict(kind='card', dur=3.5, bg='indigo', title=f'{brand} live test', eyebrow='Stream check', num=None, words=[]),
    beat('This is a test of the live stream. If you can see this, the pipeline works from end to end.', 9, dict(type='icon', heading='Live test', caption='Upload, queue, go live', ref='builtin:trend', trans='whip')),
    beat('Here is how the money moves in a simple example. You do the work, the platform takes a fee, the client pays.', 11, dict(type='draw', trans='smear', title='Where the money goes', shapes=[
        dict(k='circle', x=14, y=45, r=10, t='You'), dict(k='box', x=50, y=45, w=22, h=14, t='Platform'), dict(k='circle', x=86, y=45, r=10, t='Client'),
        dict(k='arrow', x=25, y=45, x2=39, y2=45, t='work'), dict(k='arrow', x=61, y=45, x2=75, y2=45, t='pays'),
        dict(k='icon', x=50, y=80, n='coin', r=8), dict(k='text', x=50, y=94, t='the fee is taken here', s=34)]), 'depends', 'point'),
    beat('Three things to remember. Start small. Check the rules where you live. Never trust a promise of fast money.', 12, dict(type='bullets', heading='Remember', items=['Start small', 'Check local rules', 'Fast money is a red flag'], trans='whip'), 'none', 'point_up'),
    beat('Legal and illegal can look the same from far away. The details decide.', 9, dict(type='compare', left=dict(title='Legal', items=['Real work', 'Clear rules', 'Taxes paid']), right=dict(title='Illegal', items=['Fake promises', 'Hidden fees', 'Pay to join']), left_good=True), 'none', 'shrug'),
    beat('Follow for more clear guides on money and small business. See you in the next one.', 8, dict(type='cta', heading='FOLLOW FOR MORE', handle='@xenvest_lanecash'), 'none', 'celebrate'),
]
spec = dict(scenes=S)
d = tempfile.mkdtemp()
sp = os.path.join(d, 'spec.json'); json.dump(spec, open(sp, 'w'))
bed = os.path.join(d, 'bed.mp3')
subprocess.run([sys.executable, os.path.join(HERE, '..', 'beds', 'gen.py'), '--kind', 'fin_long', '--out', bed], check=True)
env = dict(os.environ, LONG_LOOK=look)
subprocess.run([sys.executable, os.path.join(LANE, 'lane_long.py'), sp, out, '--bed', bed], check=True, env=env)
print('test video ready:', out)
