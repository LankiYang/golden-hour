"""Date palms for the unbundled Dust foliage, in Source model inches."""
from functools import cache
import math

import numpy as np
from PIL import Image, ImageDraw


@cache
def texture():
    """Two pinnate fronds and a band of ringed bark in one cutout atlas."""
    rng = np.random.default_rng(916)
    atlas = Image.new('RGBA', (512, 512))
    draw = ImageDraw.Draw(atlas)
    for mid, base in [(94, [101, 98, 64]), (282, [146, 123, 83])]:
        # Partly overlapping leaflets retain adequate coverage in distant mips.
        for sign in (-1, 1):
            for y in np.linspace(446, 26, 67):
                y += rng.uniform(-2, 2)
                t = y / 450
                span = (27 + 57 * math.sin(math.pi * t)**.55) * rng.uniform(.68, 1)
                sweep = min(503-y, span * (.47 + t * .4) + rng.uniform(-14, 14))
                x = mid + sign * span
                curve = mid + sign * span * .65
                c = np.array(base) * rng.uniform(.51, 1.35)
                c *= .72 + .35 * math.sin(math.pi * t)
                if rng.random() < .1:
                    c *= [1.2, 1, .76]
                bend = y + rng.uniform(.35, .57)*sweep
                pts = [(mid, y-4), (curve, bend-3), (x, y+sweep),
                       (curve, bend+4), (mid, y+5)]
                draw.polygon(pts, tuple(c.astype(int)))
                draw.line(pts[:3], tuple((c*1.28).astype(int)))
                draw.line(pts[2:], tuple((c*.64).astype(int)))
        draw.polygon([(mid-3, 3), (mid+3, 3), (mid+1, 391), (mid, 505), (mid-1, 391)], (112, 102, 67))
        draw.line((mid-1, 4, mid, 461), (167, 140, 87))
    rgba = np.array(atlas)
    grain = rng.normal(0, 14, (512, 512, 1))
    rgba[..., :3] = np.clip(rgba[..., :3]+grain, 0, 255)
    # Occasional wind tears break up the solid ribbons where pinnae overlap.
    scatter = rng.random((512, 512))
    rgba[scatter < .043, 3] = 0
    atlas = Image.fromarray(rgba)
    # Shallow furrows and scalloped leaf scars wrap around the curved trunk.
    y, x = np.mgrid[:512, :136]
    grain = rng.normal(0, 1, x.shape)
    scar = (y + 2*np.sin(x*.14 + y*.016) + np.sin(x*.44) + grain*.6) % 14
    shade = 13*np.sin(x*.37+y*.12) + 6*np.cos(x*.91+y*.02) + grain*17
    shade += np.where(scar < 2.5, -57, np.where(scar < 4.5, 38, 0))
    shade += (np.cos(y*.52)+np.sin(y*.16))*8 + 6*np.sin(x*1.2)
    # Darker, irregular bands mark old collars below the crown.
    shade -= 33 * (np.sin(.12*y + np.sin(x*.2) + grain*.2) > .55)
    bark = np.clip([123, 113, 90] + shade[..., None], 2, 250).astype('uint8')
    atlas.paste(Image.fromarray(bark), (376, 0))
    return atlas, 'MASK'


def _quad(m, points, uv):
    order = [0, 1, 2, 0, 2, 3]
    m.meshes.append(('gh/palm', np.asarray(points)[order], np.asarray(uv)[order] / 512))


def _tree(m, seed, height, radius, offset=(0, 0, 0), lean=(0, 0), steps=6):
    rng = np.random.default_rng(seed)
    # Vary the leaning trunk and broaden the capitulum below the leaf bases.
    n = 9
    angle = np.arange(n) * math.tau/n
    axis = np.column_stack([np.cos(angle), np.sin(angle), np.zeros(n)])
    for t, r in [(0, 17), (.29, 15), (.64, 13), (.94, 12), (.99, 18), (1.01, 15)]:
        center = np.array([lean[0]*t*t, lean[1]*t*t, height*t]) + offset
        ring = center + r*axis
        if t:
            for j in range(n):
                k = (j+1) % n
                u, v = 381 + 126*j/n, 381 + 126*(j+1)/n
                _quad(m, [prev[j], prev[k], ring[k], ring[j]], [(u, 508), (v, 508), (v, 4), (u, 4)])
        prev = ring
    # A V-shaped fold down each side of the rib and a swept, hanging tip.
    # Older lower leaves pitch down sooner and are brown on the same atlas.
    for i in range(31):
        yaw = i*2.4 + seed
        direction = np.array([math.cos(yaw), math.sin(yaw), 0])
        side = np.array([-direction[1], direction[0], 0])
        age = min(1, i / 24)
        length = radius * (.77 + .26*math.sin(age*3.6)) * rng.uniform(.82, 1.04)
        rise = radius * (.4 - .36*age) * rng.uniform(.73, 1.2)
        fall = radius * (.27 + .47*age) * rng.uniform(.7, 1.09)
        twist = rng.uniform(-.18, .18)
        mid = 282 if rng.random() < age*.67 else 94
        width = radius * rng.uniform(.19, .27)
        if i >= 25:
            # Short dry fronds hang close to the trunk on the lower whorl.
            length *= .59
            fall *= .89
            width *= .76
            mid = 94
        for t in np.linspace(0, 1, steps+1):
            core = center + direction * length * math.sin(t*1.54) + side * (twist * length * t*t)
            core[2] += 4*t*(1-t)*rise - fall*t*t - 13*age
            edge = width * (.54 + .46*math.sin(t*math.pi))
            verts = [core + side * sign * edge - [0, 0, edge*(.49+sign*twist)]
                     for sign in (-1, 1)]
            y = 3 + 505*t
            if t:
                for j, u in enumerate((mid-91, mid+91)):
                    _quad(m, [last, outer[j], verts[j], core],
                          [(mid, v), (u, v), (u, y), (mid, y)])
            last, outer, v = core, verts, y


def plant(m, origin):
    # The hillside overlooks two different terrain levels. The closer tree
    # has no floor under its original pivot; root it in the rear service verge.
    x, y, _ = origin
    if x < -2300 and y < -1500:
        _tree(m, 9, 548, 154, (16, -265, 19), (-14, 6), steps=10)
    elif x < -2300:
        _tree(m, 16, 348, 161, (0, 0, 185), (36, -8))
    elif x < -1500:
        _tree(m, 12, 403, 158, (0, 0, 66), (-6, 9))
    elif x < 500:
        _tree(m, 14, 488, 161, (0, 0, -6), (10, -11))
    elif round(x) == 950:
        _tree(m, 2, 620, 186, lean=(-21, 4))
    elif x > 1100:
        _tree(m, 6, 399, 165, (0, 0, 63), (-17, 0))
    elif round(x) == 809:
        _tree(m, 11, 421, 132, (0, 0, -7), (75, -26))
    else:
        _tree(m, round(x), 443, 160, (0, 0, -7), (14, 15))
    m.batch()
    return m
