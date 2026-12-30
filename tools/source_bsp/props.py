"""Static scene dressing and gameplay cover for the Source arenas.

The game installs that supplied many prop meshes are absent from the archives.
Resolve installed-in-map meshes first, then use local, procedural stand-ins.
Keep mesh and collision authored together, in Source model space (inches).
"""
from collections import Counter, defaultdict
from itertools import chain
import math
import struct

import numpy as np

from mdl import decode_model
import crash
import favela_props
import favela_palms


def _placements(bsp):
    game = bsp.lump(35)
    entries, = struct.unpack_from("<I", game)
    for index in range(entries):
        tag, flags, version, offset, length = struct.unpack_from("<4sHHII", game, 4 + 16 * index)
        if tag != b"prps":  # little endian 'sprp'
            continue
        if flags or version != 10:
            raise ValueError("Expected uncompressed static prop game lump v10")
        data = bsp.data[offset:offset + length]
        names, = struct.unpack_from("<I", data)
        paths = [data[i:i+128].split(b"\0")[0].decode("latin1").lower().replace("\\", "/")
                 for i in range(4, 4 + names * 128, 128)]
        start = 4 + 128 * names
        leaves, = struct.unpack_from("<I", data, start)
        start += 4 + 2 * leaves
        count, = struct.unpack_from("<I", data, start)
        start += 4
        if not count:
            continue
        # The two branches of the engine both identify the lump as v10.
        stride, extra = divmod(len(data) - start, count)
        if extra or stride not in (72, 76):
            raise ValueError("Unexpected static prop record size")
        for i in range(start, len(data), stride):
            *pose, model, _, _, solid, _, skin = struct.unpack_from("<6f3HBBi", data, i)
            yield paths[model], tuple(pose), solid, skin, tuple(data[i+64:i+67])
    for ent in bsp.entities:
        path = ent.get("model", "").lower().replace("\\", "/")
        if ent["classname"].startswith("prop_") and path.endswith(".mdl") and ent.get("StartDisabled") != "1":
            pose = ent["origin"] + " " + ent.get("angles", "0 0 0")
            yield path, tuple(map(float, pose.split())), int(ent.get("solid", 6)), int(ent.get("skin", 0)), (255, 255, 255)


def _rotation(angles):
    a = np.deg2rad(angles)
    p, y, r = np.sin(a)
    cp, cy, cr = np.cos(a)
    return np.array([[cp*cy, p*cy*r - y*cr, p*cy*cr + y*r],
                     [cp*y, p*y*r + cy*cr, p*y*cr - cy*r],
                     [-p, cp*r, cp*cr]])


def _collider(bsp, center, size, rotation, origin, yaw, no_ray):
    # Keep the model's horizontal rotation so the corners of a long truck
    # cannot block the adjacent lane. Only pitch and roll enlarge its bounds.
    # Source Z-up yaw maps to the same signed yaw around world Y.
    yaw = (yaw + 45) % 90 - 45
    frame = _rotation((0, -yaw, 0)) @ rotation
    extent = np.abs(frame) @ size / 2
    c = rotation @ center + origin
    a, b = bsp.to_world([c - extent, c + extent]).round(4)
    box = dict(min=np.minimum(a, b).tolist(), max=np.maximum(a, b).tolist(), noMove=False, noRay=no_ray)
    if yaw:
        box["yaw"] = round(math.radians(yaw), 7)
    return box


class Model:
    """A small assembly of tapered boxes, round sections and quads."""
    def __init__(self):
        self.meshes = []
        self.boxes = []

    def cover(self, center, size, no_ray=False):
        self.boxes.append((center, size, no_ray))

    def quad(self, mat, points, uv=(1, 1)):
        order = [0, 1, 2, 0, 2, 3]
        tex = np.array([[0, 1], [1, 1], [1, 0], [0, 0]]) * uv
        self.meshes.append(("gh/" + mat, np.asarray(points)[order], tex[order]))

    def box(self, mat, center, size, top=None, offset=(0, 0)):
        w, d, h = np.asarray(size) / 2
        ring = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]])
        lower = np.column_stack([ring * [w, d], np.full(4, -h)])
        upper = np.column_stack([ring * (np.asarray(top) / 2 if top else [w, d]) + offset, np.full(4, h)])
        points = np.vstack([lower, upper]) + center
        for i, face in enumerate([[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6],
                                  [3, 0, 4, 7], [4, 5, 6, 7], [3, 2, 1, 0]]):
            uv = [(w, h), (d, h), (w, h), (d, h), (w, d), (w, d)][i]
            self.quad(mat, points[face], np.clip(np.array(uv) / 27, .15, 12))

    def tube(self, mat, center, radius, height, axis=2, n=10, top=None):
        # Cyclic permutation preserves winding for horizontal cylinders.
        angles = np.arange(n) * (math.tau / n)
        ring = np.column_stack([np.cos(angles), np.sin(angles)])
        low = np.column_stack([ring * radius, np.full(n, -height/2)])
        high = np.column_stack([ring * (radius if top is None else top), np.full(n, height/2)])
        p = np.roll(np.vstack((low, high)), axis - 2, axis=1) + center
        for i in range(n):
            j = (i + 1) % n
            face = [i, j, j+n, i+n]
            self.quad(mat, p[face], (math.tau * radius / n / 48, height/48))
        fan = np.array([[0, i, i+1] for i in range(1, n-1)])
        for order, start in ((fan[:, ::-1].ravel(), 0), (fan.ravel(), n)):
            self.meshes.append(("gh/" + mat, p[start + order], .5 + ring[order] / 2))

    def disc(self, mat, center, radius, side, n=10):
        # Flush axle parts only need one cap on the outside of the tyre.
        a = np.arange(n) * (side*math.tau/n)
        ring = np.column_stack([np.cos(a), np.sin(a)])
        p = np.column_stack([np.zeros(n), radius*ring]) + center
        indices = np.array([[0, i, i+1] for i in range(1, n-1)]).ravel()
        self.meshes.append(("gh/" + mat, p[indices], .5 + ring[indices]/2))

    def batch(self):
        grouped = defaultdict(list)
        for material, points, uv in self.meshes:
            grouped[material].append((points, uv))
        self.meshes.clear()
        for mat, pieces in grouped.items():
            points, uv = zip(*pieces)
            self.meshes.append((mat, np.concatenate(points), np.concatenate(uv)))


def _embedded(pak, files, path, skin, name):
    obj = Model()
    obj.meshes = decode_model(pak, files, path, skin)
    # The helicopter collision already exists in two func_brush entities.
    if name.startswith(("sandbagwall", "ir_hesco", "prop_fortification_hesco", "mog_metal_wall")):
        p = np.concatenate([v for _, v, _ in obj.meshes])
        size = np.ptp(p, axis=0)
        if name == "sandbagwall02":
            size[0] *= .65
        obj.cover((p.min(axis=0) + p.max(axis=0)) * .5, size)
    elif name == "truck":
        obj.cover((25, -4, 4), (48, 276, 91))
        obj.cover((70, 63, 4), (42, 87, 80))
    return obj


def build_props(bsp, instances=None):
    files = {path.lower().replace("\\", "/"): path for path in bsp.pak.namelist()}
    stats = Counter()
    meshes, boxes, cache, seen = [], [], {}, set()
    placements = _placements(bsp)
    if bsp.id == "favela":
        placements = chain(placements, favela_props.trim())
    for path, pose, solid, skin, tint in placements:
        name = path.rsplit("/", 1)[-1].removesuffix(".mdl")
        if "ladder" in name:
            # Walkable ladders and their geometry come from the ladder brushes.
            stats["replacedLadders"] += 1
            continue
        origin = np.array(pose[:3])
        if bsp.id == "killhouse":
            if name == "barrel_group_tintable_01":
                origin[2] = 0
            elif name == "metal_door_j":
                # The original door pivots above its base and sits in the end wall.
                origin[1:3] = [1546, 45.5]
        if bsp.id == "rust":
            # Source rooftop fittings referenced an absent plinth.
            if name in ("antennaclusters01a", "antenna01a", "vent_large_blower002"):
                origin[2] -= {"antennaclusters01a": 58, "antenna01a": 28, "vent_large_blower002": 25}[name]
        if bsp.id == "favela":
            if name.endswith("_glass") or name == "dust_aid_crate_tethers_74":
                # These components are already on the assembled vehicles and crates.
                stats["omitted"] += 1
                continue
            favela_props.offset(name, origin)
        identity = path, tuple(round(v, 2) for v in pose)
        # Ignore the remote miniature skybox, objective markers and duplicates.
        if (bsp.id == "crash" and (origin[0] > 1536 or origin[2] < -448)
                or bsp.id == "rust" and origin[2] < -75
                or name in {"bomb", "primer"}
                or name == "bomb_sign_a" and bsp.id != "favela"
                or identity in seen):
            stats["omitted"] += 1
            continue
        seen.add(identity)
        key = path, skin, tint
        palm = bsp.id == "favela" and name == "tree_palm_dust01" and path not in files
        if palm:
            key += (tuple(origin),)
        if key not in cache:
            if palm:
                cache[key] = favela_palms.plant(Model(), origin)
            elif path in files:
                cache[key] = _embedded(bsp.pak, files, path, skin, name)
                if bsp.id == "favela":
                    favela_props.cover(cache[key], name)
            else:
                cache[key] = _replacement(name, skin, tint, bsp.id)
        obj = cache[key]
        if not obj.meshes:
            stats["unavailable"] += 1
            continue
        rotation = _rotation(pose[3:])
        # These Source cars point along local X. Rotate the replacement
        # before applying road pitch/roll, for both wheels and collision.
        if bsp.id == "favela" and path not in files and name.startswith(("cara_82", "cara_84", "car002", "car003")):
            rotation = rotation @ _rotation((0, -90, 0))
        if bsp.id == "crash":
            obj, shift = crash.fit(obj, name, origin, rotation)
            if obj is None:
                stats["omitted"] += 1
                continue
            origin += shift
        stats["embedded" if path in files else "procedural"] += 1
        first_mesh, first_box = len(meshes), len(boxes)
        for mat, positions, uv in obj.meshes:
            meshes.append((mat, bsp.to_world(positions @ rotation.T + origin), uv))
            stats["triangles"] += len(positions) // 3
        if solid:
            for center, size, no_ray in obj.boxes:
                boxes.append(_collider(bsp, center, size, rotation, origin, pose[4], no_ray))
        if instances is not None:
            instances.append((name, meshes[first_mesh:], boxes[first_box:]))
    stats["coverBoxes"] = len(boxes)
    return meshes, boxes, dict(stats)


def _vehicle(m, name, arena):
    truck = name.startswith("flatnose")
    pickup = name.startswith("pickup")
    floor = -72 if truck else 0 if pickup or name.startswith("cara_") else -23
    paint = ("metal_olive", "metal_blue", "metal_rust", "metal_white")[sum(map(ord, name)) % 4]
    if arena == "killhouse":
        paint = "metal_olive"
    if arena == "favela" and name.startswith(("cara_82", "cara_84")):
        paint = "metal_white"
    width, length, tire = (90, 238, 20) if truck else (76, 198, 16) if pickup else (66, 168, 13)

    def box(mat, x, y, z, size, **kwargs):
        m.box(mat, (x, y, floor + z), size, **kwargs)

    belt = 48 if truck else 35 if pickup else 30
    box("metal_dark", 0, 0, 13, (width - 12, length - 8, 9))
    box(paint, 0, 0, (belt+12)/2, (width, length, belt-12), top=(width-4, length-6))
    m.cover((0, 0, floor + belt/2), (width-4, length-6, belt))
    y = 67 if truck else 33 if pickup else -6
    h = 56 if truck else 25
    d = 77 if truck else 72 if pickup else 102
    box("glass", 0, y, belt+h/2, (width-6, d, h), top=(width-15, d-27))
    box(paint, 0, y, belt+h+1, (width-14, d-25, 3))
    m.cover((0, y, floor+belt+h/2), (width-12, d-17, h))
    box("black", 0, length/2-.35, belt-8, (width*.42, 2, 10))
    for z in (belt-11, belt-8, belt-5):
        box("steel", 0, length/2+1, z, (width*.4, 1, 1))
    for end in (-1, 1):
        box("metal_dark", 0, end*length/2, 13, (width, 5, 6))
        box("steel", 0, end*(length/2+2), 13, (width-6, 2, 3))
        plate = 3.25 if arena == "favela" else 4
        box("white", 0, end*(length/2+plate), 13, (16, 1, 6))
    for f in (.28, .52):
        box("metal_dark", 0, y-d/2+13.5*f, belt+h*f, (width*.8, 1.2, 1.2))
    for side in (-1, 1):
        x = side * (width/2-4)
        box("rubber", side*(width/2-1), 0, belt-3, (2, length-12, 1.4))
        box("metal_rust", x+side*3, 0, 13, (3, length*.42, 4))
        box("metal_dark", x+side*5, y+d*.35, belt+4, (11, 4, 4))
        box("steel", x+side*9, y+d*.35-2, belt+4, (6, 1, 3))
        for door in (-d*.39, 6):
            box("metal_dark", side*(width/2-1), y+door, belt-6, (2, 7, 2))
        box(paint, x, y, belt+h/2, (4, 5, h), offset=(-4*side, 0))
        for end in (-1, 1):
            box(paint, x, y+end*(d/2-2), belt+h/2, (4, 4, h), offset=(-4*side, -13*end))
            box("white" if end == 1 else "metal_red", x*.8, end*(length/2-1), belt-6, (12, 2, 6))
            axle = end * length*.31
            # Recess the wheels and layer the rims. The Killhouse pair
            # use different body origins but both sets of tyres touch z = 0.
            wheel_z = floor + tire
            if arena == "killhouse":
                wheel_z = tire - (24 if name.startswith("car001") else 22)
            m.tube("rubber", (side*(width/2-1), axle, wheel_z), tire, 9, axis=0, n=16)
            for radius, inset, color in ((.65, 4, "metal_rust"), (.49, 4.6, "metal_dark"), (.23, 5.1, "steel")):
                if arena == "favela":
                    m.disc(color, (side*(width+3.5+inset)/2, axle, wheel_z), tire*radius, side)
                else:
                    m.tube(color, (side*(width/2+inset), axle, wheel_z), tire*radius, 1, axis=0, n=10)
        if pickup or truck:
            box(paint, x, -length/4, belt+5, (6, length/2, 12))


def _crate(m, size, metal=False):
    x, y, z = size
    edge = "metal_dark" if metal else "wood_dark"
    m.box("metal_olive" if metal else "crate", (0, 0, z/2), size)
    for sign in (-1, 1):
        for side in (-1, 1):
            m.box(edge, (sign*(x/2-1), side*(y/2-1), z/2), (4, 4, z))
        m.box(edge, (0, 0, z/2+sign*(z/2-2)), (x+1.5, y+1.5, 3))
    m.cover((0, 0, z/2), size)


def _barrel(m, name, skin, arena):
    row = name.startswith("pallet_barrels")
    skid = arena == "rust" and name == "pallet_barrels_water01_break02"
    # This placement rests 9–12 inches above sloping sand, touching a wall
    # on one side. Reuse the existing wood batches and barrel cover volume.
    if skid:
        m.box("wood", (0, 0, -1.25), (57, 57, 2.5))
        m.box("wood", (0, 0, -10), (57, 57, 4))
        for side in (-24, 0, 24):
            m.box("wood_dark", (side, 0, -5.25), (6, 56, 5.5))
    paired = "group" in name
    height = 45 if "rusty" in name else 41
    paint = "metal_rust" if "rusty" in name else "metal_blue" if row else "barrel" if not skin else "metal_red"
    yellow = name == "barrel" and skin == 1
    if yellow:
        paint = "metal_yellow"
    for x in (-14, 14) if row or paired else (0,):
        for y in (-14, 14) if row else (0,):
            m.tube(paint, (x, y, height/2), 13.4, height, n=12)
            for z in (1, .34*height, .68*height, height-1):
                m.tube("metal_rust" if yellow else "metal_dark", (x, y, z), 14, 1.4, n=12)
            if not skid:
                m.tube("steel", (x + 7, y, height), 2, 1.5, n=6)
            if yellow:
                for z in (3, height-3):
                    m.tube("metal_rust", (x, y, z), 13.5, 2.7, n=12)
                m.tube("metal_dark", (x-7, y, height), 1.5, 1, n=6)
                m.tube("metal_yellow", (x, y, height-.2), 12.8, 1, n=12)
    m.cover((0, 0, height/2), (53 if row or paired else 24, 53 if row else 24, height))


def _container(m, paint):
    # Both origin heights match the floor. The lightmap records a 21 x 7
    # luxel footprint at 16 inches per sample. The v10 prop tint picks a skin.
    m.box(paint, (0, 0, 52), (111, 328, 100))
    for s in (-1, 1):
        # Corrugated sides, top and bottom rails, ISO corner castings.
        for t in (-1, 1):
            m.box("metal_dark", (s*56, t*165, 52), (5, 6, 104))
            for z in (3, 101):
                m.box("metal_rust", (s*55, t*164, z), (8, 9, 6))
                m.box("black", (s*59, t*164, z), (.4, 5, 2.4))
            m.box("metal_dark", (s*56, 0, 52+t*50), (5, 328, 4))
            m.box(paint, (0, s*165, 52+t*50), (110, 6, 4))
        for y in range(-152, 153, 13):
            m.box(paint, (s*56, y, 52), (3, 5, 96))
        # Recessed twin doors. Each has two upright locking bars.
        m.box("rubber", (0, s*164, 52), (107, 1, 96))
        for t in (-1, 1):
            m.box(paint, (t*27, s*165, 52), (52, 2, 94))
            for z in (14, 37, 69, 90):
                m.box("metal_dark", (t*50, s*167, z), (11, 2, 4))
            for x in (10, 40):
                m.tube("steel", (t*x, s*167, 52), 1.1, 98, n=6)
                m.box("metal_dark", (t*x, s*168, 44), (4, 2, 6))
                m.box("steel", (t*25, s*169, 43), (31, 1.3, 1.3))
        m.box("white", (58*s, -121, 79), (1, 21, 13))
        m.box("hazard", (58*s, -121, 69), (1, 21, 4))
    for y in range(-149, 150, 13):
        m.box(paint, (0, y, 102), (100, 4, 2))
    m.cover((0, 0, 52), (116, 336, 104))


def _bin(m, big, arena):
    h, w, d, z = (54, 50, 88, 0) if big else (38, 23, 24, 19)
    lid = z+h/2-2
    m.box("metal_green", (0, 0, z+1), (w-6, d-6, h-8), top=(w, d))
    m.box("metal_dark", (0, 0, lid-2), (w+3, d+3, 3))
    m.box("metal_green", (0, 0, z-h/2+4), (w-3, d-3, 3))
    for side in (-1, 1):
        # Castors, hinges, pressed ribs and lifting pockets.
        y = side*(d/2-5)
        for x in (-w/2+6, w/2-6) if big else (-w/2+4,):
            # Small casters are only visible from the outside of the bin.
            m.tube("rubber", (x, y, z-h/2+3), 3.5, 4, axis=1, n=6 if arena == "favela" else 10)
            if arena != "favela":
                m.tube("steel", (x, y, z-h/2+3), 1.5, 4.5, axis=1, n=6)
        m.tube("steel", (-w/2, y, lid+1), 1.6, 7, axis=1, n=6)
        if big:
            m.box("metal_dark", (0, side*d/2, z+6), (w-5, 5, 7))
            m.box("metal_green", (0, side*(d/2+1), z+6), (w-7, 4, 6))
            for sy in (15, 34):
                m.box("metal_green", (side*(w/2-1), sy, z+1), (3, 3, h-8), offset=(side, 0))
                m.box("metal_green", (side*(w/2-1), -sy, z+1), (3, 3, h-8), offset=(side, 0))
    for y in (-d/4, d/4) if big else (0,):
        span = d/2 if big else d
        m.box("rubber", (0, y, lid+1), (w+2, span-.5, 3), top=(w-3, span-4))
        m.box("metal_dark", (w/2, y, lid+1), (6, span/3, 2))
        for k in (-1, 0, 1):
            m.box("metal_dark", (0, y+k*span*.24, lid+2.6), (w-6, 2, 1.7))
    m.box("white", (w/2, 0, z+5), (1, min(23, d*.4), h*.22))
    m.box("hazard", (w/2+.2, 0, z+6), (1, min(20, d*.35), h*.10))
    m.cover((0, 0, z), (w, d, h))
    if big and arena == "rust":
        # The dislodged louvred panel rests in the sand beside the B skip.
        m.box("metal_blue", (-57, 25, -25), (37, 84, 3))
        for x in (-73, -41):
            m.box("steel", (x, 25, -23), (1.5, 82, 1.5))
        for y in (1, 53):
            m.box("metal_dark", (-57, y, -23), (24, 16, 1.5))
            for dy in range(-6, 7, 3):
                m.box("metal_blue", (-57, y+dy, -22), (23, 1.4, 1.4), offset=(0, 1))
        m.box("metal_dark", (-69, 32, -22), (2, 7, 3))


def _industrial(m, name):
    if name.startswith("concrete_barrier"):
        length = 96 if "_96" in name else 128
        m.box("concrete", (0, 0, 7), (25, length, 14), top=(12, length))
        m.box("concrete", (0, 0, 28), (12, length, 28), top=(8, length))
        for t in (-1, 1):
            m.box("hazard", (0, t*(length/2-8), 33), (11, 8, 10))
        m.cover((0, 0, 21), (16, length, 42))
    elif name == "sandbags_line3":
        for row in range(5):
            for i in (-1, 0, 1):
                x, y = row % 2, 23*i + (row % 2)*4 - 2
                m.box("sandbag", (x, y, 4+8*row), (19, 23, 8), top=(16, 21))
        m.cover((0, 0, 20), (17, 69, 40))
    elif name == "de_mill_tank_medium01":
        m.tube("metal_white", (0, 0, 78), 56, 156, n=20)
        m.tube("metal_dark", (0, 0, 161), 56, 10, n=20, top=23)
        for z in (4, 49, 100, 153):
            m.tube("metal_rust", (0, 0, z), 57, 5, n=20)
        m.cover((0, 0, 80), (93, 93, 160))
    elif name.startswith(("horizontalcooling", "destruction_tanker")):
        z = 55 if name.startswith("destruction") else 0
        m.tube("metal_white", (0, 0, z), 43, 196, axis=0, n=16)
        for x in (-88, -54, 54, 88):
            m.tube("metal_rust", (x, 0, z), 44, 5, axis=0, n=16)
            m.box("metal_dark", (x, 0, z-40), (9, 63, 40))
        m.tube("steel", (0, 0, z+45), 13, 11)
        m.cover((0, 0, z-10), (188, 74, 100))
    elif name.startswith(("pallet_stack", "pallet_cinder", "cinderblock_stack")):
        if name == "pallet_stack01":
            for z in range(0, 56, 8):
                for x in (-24, 0, 24):
                    m.box("wood_dark", (x, 0, z+3), (6, 53, 6))
                m.box("wood", (0, 0, z+7), (63, 54, 2))
        else:
            m.box("wood", (0, 0, 4), (62, 54, 8))
            m.box("concrete", (0, 0, 31), (60, 51, 46))
            for x in (-20, 20):
                m.box("metal_dark", (x, 0, 31), (2, 52, 47))
        m.cover((0, 0, 27), (60, 52, 54))
    elif name.startswith(("gaspump", "diesel_pump", "vending", "refrigerator01", "kitchen_fridge", "furniturefridge")):
        paint = "metal_dark" if name.startswith("vending") else "metal_white"
        m.box(paint, (0, 0, 38), (34, 43, 76))
        m.box("glass", (17, 0, 48), (2, 37, 44))
        m.box("steel", (18, -14, 37), (3, 2, 24))
        m.cover((0, 0, 38), (34, 43, 76))


def _furniture(m, name):
    if name.startswith(("shelves", "warehouse_shelf")):
        for x in (-10, 10):
            for y in (-30, 30):
                m.box("metal_dark", (x, y, 38), (2, 2, 76))
        for z in (5, 22, 40, 58, 75):
            m.box("wood" if "wood" in name else "steel", (0, 0, z), (22, 63, 2))
        m.cover((0, 0, 38), (20, 61, 76), True)
    elif "table" in name or "bench" in name or name == "bed":
        h = 18 if name in ("bed", "wood_bench") else 35
        d = 100 if name == "market_table01" else 78
        for x in (-15, 15):
            for y in (-d/2+6, d/2-6):
                m.box("wood_dark", (x, y, h/2), (4, 4, h))
        m.box("wood", (0, 0, h-2), (41, d, 4))
        m.cover((0, 0, h/2), (39, d, h), True)
    elif name == "sofa":
        m.box("cloth", (0, 0, 9), (34, 82, 18))
        m.box("cloth", (-13, 0, 25), (10, 82, 18))
        for s in (-1, 1):
            m.box("cloth", (0, s*39, 18), (34, 8, 15))
        m.cover((0, 0, 13), (34, 82, 26))


def _replacement(name, skin, tint=(255, 255, 255), arena=None):
    m = Model()
    if arena == "favela" and favela_props.replacement(m, name):
        m.batch()
        return m
    if name == "dust_aid_crate_56":
        _crate(m, (56, 56, 56))
    elif name == "static_crate_40":
        _crate(m, (40, 40, 40))
    elif name == "furniturecouch001a":
        _furniture(m, "sofa")
    elif name == "dumpster_2":
        _bin(m, True, arena)
    elif name.startswith("cara_"):
        _vehicle(m, name, arena)
    elif name == "police_pickup_truck":
        _vehicle(m, "pickup", arena)
    elif name == "cargo_container01":
        _container(m, "metal_red" if tint[0] > tint[1] else "metal_olive")
    elif name.startswith(("trashdumpster", "trashbin")):
        _bin(m, "dumpster" in name, arena)
    elif name.startswith(("car00", "pickup_truck", "flatnose_truck")):
        _vehicle(m, name, arena)
    elif name.startswith(("dust_metal_crate", "bomb_shells_1_wood", "bomb_tanks")):
        _crate(m, (47, 47, 48), name != "bomb_shells_1_wood")
    elif name.startswith("wooden_crate"):
        _crate(m, (33, 64, 37))
    elif name == "crate_extrasmall":
        _crate(m, (37, 37, 37))
    elif "barrel" in name or "drum" in name:
        _barrel(m, name, skin, arena)
    elif name.startswith(("shelves", "warehouse_shelf", "sofa", "bed")) or "table" in name or "bench" in name:
        _furniture(m, name)
    else:
        _industrial(m, name)
    if not m.meshes:
        if "tree" in name or "bush" in name or "shrub" in name or "weed" in name:
            _foliage(m, name)
        else:
            _fittings(m, name)
    m.batch()
    return m


def _foliage(m, name):
    """Folded pinnae for the palms and low clusters for the oil yard."""
    def leaf(mat, points):
        m.quad(mat, points)
        m.quad(mat, points[::-1])

    if name == "palm_tree_trunk":
        # The origin is the crown. Extend down through the varied terrain.
        m.tube("bark", (0, 0, -328), 14, 696, top=8)
        m.tube("bark", (0, 0, 2), 11, 27, top=18)
    elif name == "palm_tree_head_skybox":
        for i in range(13):
            a = i * 2.4
            direction = np.array([math.cos(a), math.sin(a), 0])
            side = np.array([-direction[1], direction[0], 0])
            length = 146 - 15*(i % 4)
            # Radial frond rising from the crown, then sagging at its tip.
            previous = np.zeros(3)
            for j in range(1, 6):
                t = j / 5
                tip = direction * (length*t) + [0, 0, (134 - 24*(i % 4))*t - 148*t*t]
                width = 6 + 16 * math.sin(t*math.pi)
                for sign in (-1, 1):
                    swept = direction*10 + sign*width*side - [0, 0, 10]
                    leaf("leaf" if (i+j) % 3 else "leaf_dark",
                         [previous, previous + swept, tip + swept*.72, tip])
                previous = tip
    else:
        tree = name.startswith(("tree_", "mall_tree_"))
        base = 155 if tree else 0
        if tree:
            m.tube("bark", (0, 0, 89), 10, 180, top=6)
        width = int(name.rsplit("_", 1)[1]) if name.startswith("urban_bush_") else 54
        scale = 4 if tree else 1.5 if name == "bushgreenbig" else .9
        for i in range(max(18, width // 3)):
            a = i * 2.4
            stem = np.array([0, ((i*13) % width - width/2)*.7, base])
            shoot = np.array([math.cos(a)*23, math.sin(a)*23, 14 + 5*(i % 5)]) * scale
            s = np.array([-math.sin(a)*7, math.cos(a)*7, 0]) * scale
            leaf("leaf" if i % 2 else "leaf_dark", [stem, stem + .6*shoot+s, stem + shoot, stem + .5*shoot-s])


def _fittings(m, name):
    if "fence" in name:
        if "_fence" in name and name[-1] in "abcde":
            w = 32 * 2 ** ("abcde".index(name[-1]))
            h = 184 if name.startswith("exterior") else 124
        else:
            w, h = (144, 70) if name == "fence03a" else (128, 108)
        m.quad("fence", [(0, -w/2, -h/2), (0, w/2, -h/2), (0, w/2, h/2), (0, -w/2, h/2)],
               (w/48, h/48))
        for y in range(-w//2, w//2+1, min(w, 128)):
            m.box("metal_dark", (0, y, 0), (3, 3, h+6))
        for s in (-1, 1):
            m.box("steel", (0, 0, s*h/2), (3, w, 3))
    elif name.startswith(("handrail", "it_blc_")):
        w = 65 if name.startswith("handrail") else 84 if name.endswith("small") else 144
        x = 0 if name.startswith("handrail") else 32
        if x:
            m.box("concrete", (x/2, 0, 0), (x, w, 6))
        for y in np.linspace(-w/2, w/2, 5):
            m.box("metal_dark", (x, y, 17), (2, 2, 34))
        m.box("metal_dark", (x, 0, 34), (3, w, 3))
    elif name in ("lighthanging", "lamp_bell_on"):
        if name == "lighthanging":
            m.box("metal_dark", (0, 0, 161), (1.3, 1.3, 305))
        m.tube("metal_dark", (0, 0, 5), 16, 12, top=6)
        m.tube("white", (0, 0, -2), 13, 3)
    elif name.startswith(("light_shop", "lights_florescent", "wall_light")):
        m.box("metal_dark", (5, 0, 1), (10, 46, 4))
        m.box("white", (5, 0, -2), (8, 42, 3))
    elif name.startswith(("utilitypole", "streetlight")):
        m.tube("wood_dark", (0, 0, 148), 6, 320, top=4, n=7)
        for z in (267, 296):
            m.box("wood_dark", (0, 0, z), (5, 81, 4))
            for y in (-35, -17, 17, 35):
                m.box("steel", (0, y, z+5), (4, 4, 6))
    elif "antenna" in name:
        m.box("steel", (0, 0, 50), (2, 2, 100))
        for i in range(3):
            m.box("steel", (0, 0, 92-12*i), (2, 33+15*i, 2))
    elif "dish" in name:
        m.tube("metal_dark", (0, 0, 17), 2, 34)
        m.tube("metal_white", (0, 0, 35), 7, 12, axis=0, top=21)
    elif name.startswith("awning"):
        m.box("tarp", (0, 0, -7), (3, 100, 20), offset=(58, 0))
        m.box("tarp", (0, 0, -22), (3, 100, 11))
    elif name.startswith(("du_window", "it_wnd", "militiawindow", "it_door", "door", "metal_door")):
        w = 62 if "_6x" in name else 43
        h = 46 if "4x4" in name else 87 if "door" in name else 70
        door = "door" in name or "shutters" in name
        m.box("wood_dark" if door else "glass", (0, 0, 0), (5, w, h))
        for y in (-w/2, 0, w/2):
            m.box("wood", (2, y, 0), (5, 3, h+4))
        for z in (-h/2, h/2):
            m.box("wood", (2, 0, z), (6, w+4, 4))
    elif name == "corrugated_panel_02":
        m.box("siding", (0, 0, 0), (128, 64, 2))
    elif name.startswith(("acunit", "acvent", "roof_vent", "ventilationduct")):
        m.box("metal_white", (0, 0, 0), (27, 48, 28))
        m.box("metal_dark", (14, 0, 0), (2, 40, 22))
        for z in (-7, 0, 7):
            m.box("steel", (16, 0, z), (2, 40, 1))
    elif name.startswith("vent_large"):
        m.box("metal", (0, 0, 0), (32, 64 if "straight" in name else 32, 32))
    elif name in ("pipe32", "pipe64", "pipe128"):
        length = int(name[4:])
        m.tube("pipe", (0, 0, length/2), 5, length, n=8)
        m.tube("metal_dark", (0, 0, 2), 6, 4, n=8)
    elif name.startswith(("pipecurve", "warehouse_vent_pipe", "chimneytoppipe", "furniturepipe")):
        h = 26 if "curve" in name else 64
        m.tube("pipe", (0, 0, h/2), 6, h, n=8)
        m.tube("pipe", (10, 0, h), 6, 26, axis=0, n=8)
    elif name.startswith("bumper_car"):
        # Rust uses these as 128-inch scaffold rails. The two pitched rails
        # meet over the middle and the horizontal pairs meet at each upright.
        m.tube("metal_rust", (0, 0, 64.5), 2.1, 129, n=6)
        for z in (2, 127):
            m.tube("metal_dark", (0, 0, z), 2.9, 4, n=6)
    elif name.startswith("carparts_tire"):
        m.tube("rubber", (0, 0, 0), 15, 10, axis=1, n=12)
        m.tube("metal_dark", (0, 0, 0), 8, 11, axis=1)
    elif name.startswith(("cinderblock", "concrete_chunk")):
        m.box("cinder", (0, 0, 0), (20, 10, 10))
    elif name in ("pallet_01", "pallet02"):
        for x in (-27, 0, 27):
            m.box("wood_dark", (x, 0, 0), (4, 64, 5))
        for y in range(-28, 29, 8):
            m.box("wood", (0, y, 3), (60, 6, 2))
    elif "wood_pallet" in name or "construction_wood" in name:
        m.box("wood", (0, 0, 0), (32, 6, 2))
    elif any(token in name for token in ("bucket", "trashcan", "paintcan")):
        m.tube("metal_white", (0, 0, 0), 7, 15, n=8, top=8)
    elif name == "bomb_sign_b":
        m.box("concrete", (0, 0, 21), (5, 37, 45))
        m.box("concrete", (0, 0, 4), (11, 39, 8), top=(5, 37))
        m.quad("letter_b", [(2.6, -15, 10), (2.6, 15, 10), (2.6, 15, 40), (2.6, -15, 40)])
    elif name.startswith(("powerbox", "tv_monitor", "payphone", "plasticcrate")):
        m.box("metal_dark", (4, 0, 0), (12, 16, 24))
        m.box("glass", (11, 0, 1), (2, 11, 14))
