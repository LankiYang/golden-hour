"""Bake Source solids and displacement surfaces into the shared FPS collision format."""
from functools import lru_cache
from itertools import combinations
import math

import numpy as np

from navigation import build_navigation, team_anchors


def _model_brushes(bsp):
    # Follow the model's BSP tree instead of treating trigger volumes, buy zones
    # or illusionary brush entities as walls. Shared leaf brushes are emitted once.
    nodes = np.frombuffer(bsp.lump(5), '<i4').reshape(-1, 8)
    leaves = np.frombuffer(bsp.lump(10), '<u2').reshape(-1, 16)
    indices = np.frombuffer(bsp.lump(17), '<u2')
    models = [(0, np.zeros(3))]
    for e in bsp.entities:
        if e['classname'] in ('func_brush', 'func_breakable') and e.get('Solidity') != '1':
            models.append((int(e['model'][1:]), np.fromstring(e['origin'], sep=' ')))
    for model, offset in models:
        pending = [bsp.models[model][9]]
        brushes = set()
        while pending:
            node = pending.pop()
            if node >= 0:
                pending.extend(nodes[node, 1:3])
            else:
                first, count = leaves[-1-node, 12:14]
                brushes.update(indices[first:first+count].tolist())
        for brush in sorted(brushes):
            yield brush, offset


@lru_cache(maxsize=64)
def _triplets(count):
    return np.array(list(combinations(range(count), 3)))


def _vertices(planes):
    """Intersect triples of supporting planes and keep the convex hull's corners."""
    triplets = planes[_triplets(len(planes))]
    triplets = triplets[np.abs(np.linalg.det(triplets[:, :, :3])) > 1e-6]
    pts = np.linalg.solve(triplets[:, :, :3], triplets[:, :, 3:4])[:, :, 0]
    inside = (pts @ planes[:, :3].T <= planes[:, 3] + .035).all(axis=1)
    return np.unique(pts[inside].round(3), axis=0)


def _box(lo, hi, yaw=0, clip=False):
    # The game stores an unrotated box about its world-space centre.
    if yaw:
        x, _, z = (lo+hi) / 2
        c, s = math.cos(yaw), math.sin(yaw)
        shift = np.array([c*x+s*z-x, 0, c*z-s*x-z])
        lo, hi = lo+shift, hi+shift
    box = {'min': lo.round(4).tolist(), 'max': hi.round(4).tolist(),
           'noMove': False, 'noRay': clip}
    if yaw:
        box['yaw'] = round(yaw, 7)
    return box


def _sections(pts, axis, steps):
    """Bound each convex slab using original vertices and exact cut intersections."""
    coord = pts[:, axis]
    levels = np.linspace(coord.min(), coord.max(), steps+1)
    previous = np.empty((0, 3))
    for i, (start, end) in enumerate(zip(levels, levels[1:])):
        middle = pts[(coord >= start) & (coord <= end)]
        if i+1 < steps:
            a = pts[coord <= end, None]
            b = pts[coord > end]
            t = (end-a[..., axis]) / (b[..., axis]-a[..., axis])
            cut = (a+(b-a)*t[..., None]).reshape(-1, 3)
        else:
            cut = np.empty((0, 3))
        slab = np.vstack((previous, middle, cut))
        yield slab.min(0), slab.max(0)
        previous = cut


def _convex_boxes(pts, planes, clip):
    # Try the horizontal side normals for an oriented footprint. This preserves
    # oblique corridors and cover that would be filled in by an ordinary AABB.
    angles = np.arctan2(planes[:, 1], planes[:, 0])
    angles = np.unique(((angles+np.pi/4) % (np.pi/2)-np.pi/4).round(7))
    c, s = np.cos(angles), np.sin(angles)
    x, z = pts[:, :1], pts[:, 2:]
    u, v = x*c-z*s, x*s+z*c
    best = np.argmin(np.ptp(u, 0)*np.ptp(v, 0))
    yaw = float(angles[best])
    # Sheared road slabs can have oblique kerbs but level, axis-aligned
    # seams. If the minimum-area frame skews a seam by a player's width,
    # its tread can project deep into the next slope (Favela's west road).
    # Slice along the actual incline to keep their shared landing level.
    if yaw and len(planes) == 6 and len(pts) == 8:
        nx, ny, up = planes[np.argmax(planes[:, 2]), :3]
        if .7 < up < 1 and min(abs(nx), abs(ny)) < 1e-5:
            axis = 0 if abs(nx) > abs(ny) else 2
            ends = np.unique(pts[:, axis])
            if len(ends) == 2:
                width = np.ptp(pts[pts[:, axis] == ends[0], 2-axis])
                rise = np.ptp(ends) * math.hypot(nx, ny) / up
                if width * abs(s[best]) > .64 and rise > .42:
                    for a, b in _sections(pts, axis, min(48, math.ceil(rise/.19))):
                        yield _box(a, b, clip=clip)
                    return
    pts[:, 0], pts[:, 2] = u[:, best], v[:, best]
    lo, hi = pts.min(0), pts.max(0)
    size = hi-lo
    # Split a ramp in the direction that best tracks its profile. Small
    # chamfers stay a single box. Steps remain below the engine's 42 cm climb.
    if size.max() > .4 and size.min() > 1e-5:
        def profile(axis):
            samples = list(_sections(pts, axis, 3))
            volume = sum(np.prod(b-a) for a, b in samples)
            change = np.ptp(np.array(samples), axis=0).max(0)
            change[axis] = 0
            return volume, axis, change.max()

        volume, axis, change = min(profile(k) for k in range(3))
        if volume < .90*np.prod(size) and change > .07:
            count = min(48, max(2, math.ceil(change*1.5/.19)))
            for a, b in _sections(pts, axis, count):
                yield _box(a, b, yaw, clip)
            return
    yield _box(lo, hi, yaw, clip)


def _in_play(bsp, centre):
    # Both maps include a physically separate miniature set for the 3D sky.
    x, y, z = centre
    if bsp.id == 'rust':
        return -1515 <= x <= 1222 and -1508 <= y <= 1410 and -68 <= z <= 768
    return bsp.id != 'crash' or x < 1600


def _brushes(bsp):
    planes = np.frombuffer(bsp.lump(1), '<f4').reshape(-1, 5)[:, :4].astype(float)
    brushes = np.frombuffer(bsp.lump(18), '<i4').reshape(-1, 3)
    sides = np.frombuffer(bsp.lump(19), '<u2').reshape(-1, 4)
    for index, offset in _model_brushes(bsp):
        first, count, contents = brushes[index]
        # SOLID | WINDOW | GRATE | PLAYERCLIP. Clips stop players only.
        if not contents & 0x1000b:
            continue
        clip = bool(contents & 0x10000)
        faces = sides[first:first+count]
        # VBSP stores the six axial bounding planes first in -X,+X,... order.
        corners = planes[faces[:6, 0], 3].reshape(3, 2).T * [[-1], [1]] + offset
        if not _in_play(bsp, corners.mean(0)):
            continue
        if count == 6:
            p = bsp.to_world(corners)
            box = _box(p.min(0), p.max(0), clip=clip)
            # CONTENTS_LADDER includes the beveled top lips on Rust. Keep
            # those as ordinary treads, only the upright shaft is climbable.
            if contents & 0x20000000 and box['max'][1]-box['min'][1] > 1:
                box['ladder'] = True
            yield box
        else:
            # Low byte is bevel (compiler's swept-hull helper), high byte
            # may be the unrelated 'thin' flag in the v21 files.
            hull = planes[faces[(faces[:, 3] & 255) == 0, 0]]
            vertices = _vertices(hull)
            if len(vertices) < 4:
                raise ValueError(f'{bsp.id}: degenerate convex brush {index}')
            yield from _convex_boxes(bsp.to_world(vertices+offset), hull, clip)


def _terrain(grid, thickness):
    """Merge level patches and refine steep cells on the rendered terrain."""
    low, high = grid.min((0, 1)), grid.max((0, 1))
    spread = high-low
    n = len(grid)
    # Keep skewed boundaries tight even on level ground.
    edge = np.abs(grid[0, -1]-grid[0, 0])
    if n > 2 and (spread[1] > .08 or min(edge[0], edge[2]) > .1):
        mid = n//2
        for i in (0, mid):
            for j in (0, mid):
                yield from _terrain(grid[i:i+mid+1, j:j+mid+1], thickness)
    elif n == 2 and spread[1] > .23 and max(spread[0], spread[2]) > .45:
        # Split only in the direction of the steepest slope.
        if abs(grid[0, :, 1].mean()-grid[1, :, 1].mean()) < abs(grid[:, 0, 1].mean()-grid[:, 1, 1].mean()):
            grid = grid.transpose(1, 0, 2)
        mid = grid.mean(0)
        for section in ((grid[0], mid), (mid, grid[1])):
            yield from _terrain(np.array(section), thickness)
    else:
        low[1] -= thickness
        high[1] = grid[:, :, 1].mean()
        yield _box(low, high)


def _edge_clips(ground, ceiling):
    # Rust's playable sand ends before the surrounding sky walls. Keep
    # movement on that footprint while preserving sight through the fence.
    lo, hi = ground.min((0, 1)), ground.max((0, 1))
    lo[1] -= 1
    hi[1] = ceiling
    for axis in (0, 2):
        for position, sign in ((lo[axis], -1), (hi[axis], 1)):
            a, b = lo.copy(), hi.copy()
            a[axis] = position + min(0, sign*.1)
            b[axis] = position + max(0, sign*.1)
            yield _box(a, b, clip=True)


def build_physics(bsp, prop_boxes):
    colliders = list(_brushes(bsp))
    stats = {'brushBoxes': len(colliders)}
    ground = None
    for face, grid in bsp.displacements():
        # Rust has paired downward-facing skins and thin vertical edge
        # skirts. Only its top surface defines each sand layer.
        polygon = bsp.polygon(face)
        normal = np.cross(polygon[2]-polygon[0], polygon[1]-polygon[0])
        if normal[2] > 0 and _in_play(bsp, polygon.mean(0)):
            patch = bsp.to_world(grid)
            colliders.extend(_terrain(patch, .06 if bsp.id == 'rust' else .6))
            if bsp.id == 'rust' and (ground is None or np.ptp(patch[..., 0]) > np.ptp(ground[..., 0])):
                ground = patch
    stats['terrainBoxes'] = len(colliders)-stats['brushBoxes']
    if ground is not None:
        colliders.extend(_edge_clips(ground, max(box['max'][1] for box in colliders)))
    colliders.extend(prop_boxes)
    if len(colliders) > 20000:
        raise ValueError(f'{bsp.id}: too many colliders ({len(colliders)})')
    bounds, nodes, spawns = build_navigation(bsp, colliders)
    stats.update(colliders=len(colliders), nodes=len(nodes), spawns=len(spawns))
    return {'bounds': bounds, 'colliders': colliders, 'nodes': nodes}, {'spawns': spawns, 'anchors': team_anchors(bsp.id, nodes)}, stats
