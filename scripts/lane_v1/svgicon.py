"""Tiny dependency-free SVG icon rasteriser for stroke icon sets (Lucide, Tabler): path/circle/rect/line/polyline/polygon/ellipse.
render_svg(svg_text, size, color) -> RGBA image. BUILTIN has a few Lucide icons so something always draws even when the icon API is unreachable."""
import re, math, os
from PIL import Image, ImageDraw

BUILTIN = {
    'banknote': '<rect width="20" height="12" x="2" y="6" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/>',
    'alert': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    'shield': '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
    'wallet': '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    'laptop': '<path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.28 2.55a1 1 0 0 1-.9 1.45H3.62a1 1 0 0 1-.9-1.45L4 16"/>',
    'users': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    'x': '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    'check': '<path d="M20 6 9 17l-5-5"/>',
    'trend': '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    'lock': '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    'briefcase': '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
    'arrow': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    'coin': '<circle cx="12" cy="12" r="10"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 18V6"/>',
}


def wrap_svg(inner):
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + inner + '</svg>'


def _nums(s):
    return [float(x) for x in re.findall(r'[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', s)]


def _arc(x1, y1, rx, ry, phi, fa, fs, x2, y2, n=16):
    if rx == 0 or ry == 0:
        return [(x2, y2)]
    rx, ry = abs(rx), abs(ry)
    cp, sp = math.cos(math.radians(phi)), math.sin(math.radians(phi))
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cp * dx + sp * dy, -sp * dx + cp * dy
    lam = x1p ** 2 / rx ** 2 + y1p ** 2 / ry ** 2
    if lam > 1:
        s = math.sqrt(lam)
        rx, ry = rx * s, ry * s
    num = rx ** 2 * ry ** 2 - rx ** 2 * y1p ** 2 - ry ** 2 * x1p ** 2
    den = rx ** 2 * y1p ** 2 + ry ** 2 * x1p ** 2
    co = math.sqrt(max(0, num / den)) if den else 0
    if fa == fs:
        co = -co
    cxp, cyp = co * rx * y1p / ry, -co * ry * x1p / rx
    cx, cy = cp * cxp - sp * cyp + (x1 + x2) / 2, sp * cxp + cp * cyp + (y1 + y2) / 2
    ang = lambda ux, uy, vx, vy: math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not fs and dt > 0:
        dt -= 2 * math.pi
    elif fs and dt < 0:
        dt += 2 * math.pi
    out = []
    for i in range(1, n + 1):
        t = t1 + dt * i / n
        px, py = rx * math.cos(t), ry * math.sin(t)
        out.append((cp * px - sp * py + cx, sp * px + cp * py + cy))
    return out


def _path(d):
    """Flatten an SVG path to a list of polylines (absolute coordinates)."""
    toks = re.findall(r'[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?', d)
    i, cmd, x, y, sx, sy = 0, '', 0.0, 0.0, 0.0, 0.0
    lastc = None
    subs, cur = [], []
    def num():
        nonlocal i
        v = float(toks[i]); i += 1
        return v
    def flag():  # arc flags may be glued to the next number (e.g. "0 1 0-3")
        nonlocal i
        t = toks[i]
        if t in ('0', '1'):
            i += 1
            return int(t)
        v = int(t[0]); toks[i] = t[1:] or '0'
        if not t[1:]:
            i += 1
        return v
    while i < len(toks):
        if re.match(r'[A-Za-z]', toks[i]):
            cmd = toks[i]; i += 1
            if cmd in 'Zz':
                if cur:
                    cur.append((sx, sy)); subs.append(cur); cur = []
                x, y = sx, sy
                continue
        c = cmd
        rel = c.islower()
        C = c.upper()
        if C == 'M':
            nx, ny = num(), num()
            if rel: nx, ny = x + nx, y + ny
            if cur: subs.append(cur)
            x, y, sx, sy = nx, ny, nx, ny
            cur = [(x, y)]
            cmd = 'l' if rel else 'L'
        elif C == 'L':
            nx, ny = num(), num()
            if rel: nx, ny = x + nx, y + ny
            x, y = nx, ny; cur.append((x, y))
        elif C == 'H':
            nx = num(); x = x + nx if rel else nx; cur.append((x, y))
        elif C == 'V':
            ny = num(); y = y + ny if rel else ny; cur.append((x, y))
        elif C in 'CS':
            if C == 'C':
                x1, y1 = num(), num()
                if rel: x1, y1 = x + x1, y + y1
            else:
                x1, y1 = (2 * x - lastc[0], 2 * y - lastc[1]) if lastc else (x, y)
            x2, y2, x3, y3 = num(), num(), num(), num()
            if rel: x2, y2, x3, y3 = x + x2, y + y2, x + x3, y + y3
            for k in range(1, 13):
                t = k / 12; u = 1 - t
                cur.append((u**3 * x + 3 * u**2 * t * x1 + 3 * u * t**2 * x2 + t**3 * x3, u**3 * y + 3 * u**2 * t * y1 + 3 * u * t**2 * y2 + t**3 * y3))
            lastc = (x2, y2); x, y = x3, y3
            continue
        elif C in 'QT':
            if C == 'Q':
                x1, y1 = num(), num()
                if rel: x1, y1 = x + x1, y + y1
            else:
                x1, y1 = (2 * x - lastc[0], 2 * y - lastc[1]) if lastc else (x, y)
            x2, y2 = num(), num()
            if rel: x2, y2 = x + x2, y + y2
            for k in range(1, 11):
                t = k / 10; u = 1 - t
                cur.append((u * u * x + 2 * u * t * x1 + t * t * x2, u * u * y + 2 * u * t * y1 + t * t * y2))
            lastc = (x1, y1); x, y = x2, y2
            continue
        elif C == 'A':
            rx, ry, phi = num(), num(), num()
            fa, fs = flag(), flag()
            nx, ny = num(), num()
            if rel: nx, ny = x + nx, y + ny
            cur.extend(_arc(x, y, rx, ry, phi, fa, fs, nx, ny))
            x, y = nx, ny
        else:
            i += 1
        lastc = None
    if cur:
        subs.append(cur)
    return subs


def _attr(tag, name, default=None):
    m = re.search(r'\b' + name + r'="([^"]*)"', tag)
    return m.group(1) if m else default


def shapes(svg):
    out = []
    sw_root = _attr(re.search(r'<svg[^>]*>', svg).group(0), 'stroke-width', '2') if re.search(r'<svg[^>]*>', svg) else '2'
    for tag in re.findall(r'<(?:path|circle|rect|line|polyline|polygon|ellipse)\b[^>]*>', svg):
        if _attr(tag, 'stroke') == 'none' or _attr(tag, 'fill') not in (None, 'none', 'currentColor'):
            if _attr(tag, 'stroke') == 'none':
                continue
        name = re.match(r'<(\w+)', tag).group(1)
        f = lambda n, d=0.0: float(_attr(tag, n, d) or d)
        if name == 'path':
            polys = _path(_attr(tag, 'd', ''))
        elif name == 'circle':
            cx, cy, r = f('cx'), f('cy'), f('r')
            polys = [[(cx + r * math.cos(a / 40 * 2 * math.pi), cy + r * math.sin(a / 40 * 2 * math.pi)) for a in range(41)]]
        elif name == 'ellipse':
            cx, cy, rx, ry = f('cx'), f('cy'), f('rx'), f('ry')
            polys = [[(cx + rx * math.cos(a / 40 * 2 * math.pi), cy + ry * math.sin(a / 40 * 2 * math.pi)) for a in range(41)]]
        elif name == 'rect':
            x, y, w, h = f('x'), f('y'), f('width'), f('height')
            rx = f('rx', f('ry')); ry = f('ry', rx)
            rx, ry = min(rx or ry, w / 2), min(ry or rx, h / 2)
            if rx <= 0:
                polys = [[(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]]
            else:
                p = [(x + rx, y)]
                p += _arc(x + w - rx, y, rx, ry, 0, 0, 1, x + w, y + ry, 8)
                p += [(x + w, y + h - ry)] + _arc(x + w, y + h - ry, rx, ry, 0, 0, 1, x + w - rx, y + h, 8)
                p += [(x + rx, y + h)] + _arc(x + rx, y + h, rx, ry, 0, 0, 1, x, y + h - ry, 8)
                p += [(x, y + ry)] + _arc(x, y + ry, rx, ry, 0, 0, 1, x + rx, y, 8)
                polys = [p]
        elif name == 'line':
            polys = [[(f('x1'), f('y1')), (f('x2'), f('y2'))]]
        else:
            n = _nums(_attr(tag, 'points', ''))
            pts = list(zip(n[0::2], n[1::2]))
            if name == 'polygon' and pts:
                pts.append(pts[0])
            polys = [pts]
        out.append((polys, float(_attr(tag, 'stroke-width', sw_root))))
    return out


def render_svg(svg, size=256, color=(255, 255, 255), pad=0.08, ss=3):
    """RGBA image size x size: the icon's strokes in `color` (24x24 viewBox assumed, as in Lucide/Tabler)."""
    if '<svg' not in svg:
        svg = wrap_svg(svg)
    vb = _nums(_attr(re.search(r'<svg[^>]*>', svg).group(0), 'viewBox', '0 0 24 24'))
    vw = vb[2] if len(vb) == 4 else 24.0
    S = size * ss
    sc = S * (1 - 2 * pad) / vw
    off = S * pad
    big = Image.new('L', (S, S), 0)
    d = ImageDraw.Draw(big)
    for polys, sw in shapes(svg):
        w = max(1, int(round(sw * sc)))
        for pl in polys:
            pts = [(off + px * sc, off + py * sc) for px, py in pl]
            if len(pts) < 2:
                continue
            d.line(pts, fill=255, width=w, joint='curve')
            r = w / 2
            for (px, py) in (pts[0], pts[-1]):
                d.ellipse([px - r, py - r, px + r, py + r], fill=255)
    mask = big.resize((size, size), Image.LANCZOS)
    img = Image.new('RGBA', (size, size), tuple(color) + (0,))
    img.putalpha(mask)
    return img


_CACHE = {}


def load_icon(ref, size, color=(255, 255, 255)):
    """ref: 'builtin:name' or path to an .svg file. Returns RGBA or None."""
    key = (ref, size, tuple(color))
    if key in _CACHE:
        return _CACHE[key]
    img = None
    try:
        if ref.startswith('builtin:'):
            svg = wrap_svg(BUILTIN[ref[8:]])
        else:
            svg = open(ref, encoding='utf8').read()
        img = render_svg(svg, size, color)
    except Exception:
        img = None
    _CACHE[key] = img
    return img


if __name__ == '__main__':
    import sys
    names = list(BUILTIN)
    sheet = Image.new('RGB', (len(names) * 140, 140), (40, 30, 90))
    for i, n in enumerate(names):
        sheet.paste(load_icon('builtin:' + n, 128, (255, 255, 255)), (i * 140 + 6, 6), load_icon('builtin:' + n, 128))
    sheet.save(sys.argv[1] if len(sys.argv) > 1 else '/tmp/icons.png')
