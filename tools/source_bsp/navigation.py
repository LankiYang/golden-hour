"""Build the connected, standing-height bot graph and safe team starts."""
from collections import defaultdict, deque
from math import atan2, cos, floor, pi, sin

import numpy as np


class _Floor:
    def __init__(self, boxes):
        self.cells = defaultdict(list)
        for box in boxes:
            if box['noMove']:
                continue
            x0, bottom, z0 = box['min']
            x1, top, z1 = box['max']
            x, z = (x1+x0)/2, (z1+z0)/2
            dx, dz = (x1-x0)/2, (z1-z0)/2
            yaw = box.get('yaw', 0)
            c, s = cos(yaw), sin(yaw)
            rx = abs(c)*dx + abs(s)*dz + .6
            rz = abs(s)*dx + abs(c)*dz + .6
            shape = (bottom, top, x, z, dx, dz, c, s)
            for i in range(floor((x-rx)/2), floor((x+rx)/2)+1):
                for j in range(floor((z-rz)/2), floor((z+rz)/2)+1):
                    self.cells[i, j].append(shape)
        for cell in self.cells.values():
            cell.sort(key=lambda shape: -shape[1])

    def heights(self, x, z):
        # Descend through overlapping solids, retaining all standing spaces
        # (e.g. above and below a walkway). Match World.Move's local footprint.
        ceiling = float('inf')
        for bottom, top, cx, cz, dx, dz, c, s in self.cells.get((floor(x/2), floor(z/2)), ()):
            u, v = x-cx, z-cz
            if abs(c*u-s*v) < dx+.319 and abs(s*u+c*v) < dz+.319:
                if ceiling-top >= 1.82:
                    yield top
                ceiling = min(ceiling, bottom)

    def walk(self, start, dx, dz, samples=8):
        x, y, z = start
        for step in range(1, samples+1):
            # Check the whole edge for obstacles and missing landings, allowing
            # multiple treads over a link but never a jump or a one-way drop.
            y = next((h for h in self.heights(x+dx*step/samples, z+dz*step/samples) if abs(h-y) <= .415), None)
            if y is None:
                return None
        return x+dx, y, z+dz


def _graph(floor_map, origin):
    # Seed from a real spawn instead of selecting the largest planar component
    # (often the skybox roof). This also eliminates inaccessible closed rooms.
    x, y, z = origin
    seeds = [(i, h, j) for i in range(round(x)-2, round(x)+3) for j in range(round(z)-2, round(z)+3)
             for h in floor_map.heights(i, j) if abs(h-y) < 1.6]
    seed = min(seeds, key=lambda p: (p[0]-x)**2+(p[2]-z)**2+4*(p[1]-y)**2)
    order = {seed: 0}
    edges = [[]]
    pending = deque([seed])
    while pending:
        start = pending.popleft()
        i = order[start]
        for dx, dz in ((1, 0), (0, 1), (-1, 0), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            target = floor_map.walk(start, dx, dz)
            if target is None:
                continue
            if target not in order:
                order[target] = len(order)
                pending.append(target)
                edges.append([])
            j = order[target]
            if j not in edges[i]:
                edges[i].append(j)
                edges[j].append(i)
    return [{'pos': list(pos), 'links': edges[i]} for pos, i in order.items()]


def _spawn(floor_map, points, desired, centre):
    # Keep each start near its authored position and facing an open approach
    # to the arena. Allow a slight turn where a crate blocks the direct path.
    cost = np.sum((points-desired)**2 * [1, 4, 1], axis=1)
    for i in np.argsort(cost, kind='stable'):
        if cost[i] > 25:
            break
        x, _, z = points[i]
        forward = atan2(x-centre[0], z-centre[2])
        for turn in (0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6):
            yaw = forward+turn*pi/12
            if floor_map.walk(points[i], -3*sin(yaw), -3*cos(yaw), 20) is not None:
                return points[i], round(yaw, 6)
    raise ValueError(f'No accessible start near {desired}')


def build_navigation(bsp, colliders):
    teams = [np.array([bsp.to_world(np.fromstring(e['origin'], sep=' ')) for e in bsp.entities
                       if e['classname'] == kind and e.get('enabled', '1') != '0'])
             for kind in ('info_player_terrorist', 'info_player_counterterrorist')]
    floor_map = _Floor(colliders)
    nodes = _graph(floor_map, teams[0][0])
    if not 2 <= len(nodes) <= 10000:
        raise ValueError(f'{bsp.id}: unexpected graph size {len(nodes)}')
    points = np.array([node['pos'] for node in nodes if len(node['links']) >= 4])
    centre = np.mean([starts.mean(0) for starts in teams], 0)
    spawns = []
    for team, starts in enumerate(teams):
        for desired in starts:
            # Snap authored origins onto well-connected, separated landings.
            pos, yaw = _spawn(floor_map, points, desired, centre)
            spawns.append({'pos': pos.tolist(), 'team': team, 'yaw': yaw})
            points = points[np.hypot(points[:, 0]-pos[0], points[:, 2]-pos[2]) >= 1.4]
    lo, hi = (np.array([box[key] for box in colliders]) for key in ('min', 'max'))
    bounds = {'minX': float(lo[:, 0].min()), 'maxX': float(hi[:, 0].max()),
              'minZ': float(lo[:, 2].min()), 'maxZ': float(hi[:, 2].max())}
    return bounds, nodes, spawns


# Shared meeting points on separate approaches. Both sides must be able to
# reach each one from their own starts. Store the graph's actual floor height.
_TDM_LANES = {
    'killhouse': [(-8, 0, 3), (3, 0, 3), (12, 0, 2)],
    'rust': [(-22, 0, 16), (9, 0, -10), (24, 0, -24)],
    'crash': [(3, 3, -8), (5, 3, 2), (4, 4, 21)],
    'favela': [(-28, 1, 5), (-8, 4, 8), (18, 4, 17)],
}


def team_anchors(map_id, nodes):
    lanes = []
    for x, y, z in _TDM_LANES[map_id]:
        targets = [node['pos'] for node in nodes if len(node['links']) >= 6
                   and node['pos'][0] == x and node['pos'][2] == z and abs(node['pos'][1]-y) <= .6]
        if len(targets) != 1:
            raise ValueError(f'{map_id}: missing or ambiguous TDM lane at {x}, {z}')
        lanes.append(targets[0])
    return {'tdm-lanes': lanes}
