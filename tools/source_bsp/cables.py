"""Bake overhead Source rope entities against the finished street geometry."""
import numpy as np

from support import _body, _nearest


def _span(a, b, radius, slack):
    # A quadratic sag keeps both ends fixed. Align each ring with the
    # local tangent so slopes on the hill do not flatten the cable.
    axis = b - a
    side = np.cross(axis, [0, 1, 0])
    length = np.linalg.norm(side)
    side /= length
    steps = min(14, max(5, int(np.ceil(length/2))))
    t = np.linspace(0, 1, steps+1)[:, None]
    drop = min(length*.12, slack*.45)
    center = a + t*axis - 4*t*(1-t)*[0, drop, 0]
    tangent = axis - 4*(1-2*t)*[0, drop, 0]
    tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
    up = np.cross(tangent, side)
    # Four sides are sufficient for these ~5 cm lines. Share the dark
    # hardware material and shadow pass with the other street fixtures.
    ring = np.stack([np.broadcast_to(side, up.shape), up,
                     np.broadcast_to(-side, up.shape), -up], axis=1)
    points = center[:, None, :] + ring * radius
    i = np.arange(4*steps)
    j = i - i%4 + (i+1)%4
    faces = np.stack([i, j, j+4, i, j+4, i+4], axis=1)
    return ('gh/metal_dark', points.reshape(-1, 3)[faces.ravel()],
            np.tile([[0, 0], [.1, 0], [.1, 1], [0, 0], [.1, 1], [0, 1]], (4*steps, 1)))


def cables(bsp, brushes, props):
    # Query the baked surfaces, including any adjusted pole/awning
    # positions. An absent external support must not leave a dangling wire.
    world = _body(np.concatenate(brushes + [p for _, p, _ in props]))
    targets = {e['targetname']: e for e in bsp.entities
               if e['classname'] == 'keyframe_rope' and 'targetname' in e}

    def anchor(entity):
        point = bsp.to_world(np.fromstring(entity['origin'], sep=' '))
        probe = _body(point + np.array([[0., 0., 0.], [.0001, 0., 0.], [0., .0001, 0.]]))
        distance, shift = _nearest(probe, world)
        if distance <= .45:
            return point + shift if distance > .001 else point

    for ent in bsp.entities:
        if ent['classname'] not in ('move_rope', 'keyframe_rope') or ent.get('NextKey') not in targets:
            continue
        a, b = anchor(ent), anchor(targets[ent['NextKey']])
        if a is None or b is None or np.hypot(*(b-a)[[0, 2]]) < .1:
            continue
        yield _span(a, b, float(ent['Width'])*bsp.unit*.5, float(ent['Slack'])*bsp.unit)
