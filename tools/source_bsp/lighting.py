"""Recover VRAD lighting, then bake local occlusion for imported static objects."""
import numpy as np
from PIL import Image
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene


class LightAtlas:
    """Pack face-local RGBExp32 irradiance into glTF's indirect-occlusion channel.

    A one-pixel duplicated rim keeps bilinear filtering inside the face.
    Lighting colour comes from each map's hemisphere and the direct sun.
    """
    def __init__(self, bsp, faces):
        light = bsp.lump(8)
        self.faces = bsp.faces
        self.rects = {}
        self.receivers = []
        lit = [i for i in faces if self.faces[i][12] >= 0]
        lit.sort(key=lambda i: -self.faces[i][17])
        width = 1024
        x, y, row = 4, 0, 4
        for i in lit:
            w, h = self.faces[i][16] + 1, self.faces[i][17] + 1
            if x + w + 2 > width:
                x, y, row = 0, y + row, 0
            self.rects[i] = (x, y, w, h)
            row = max(row, h+2)
            x += w + 2
        self.size = np.array([width, y + row])
        atlas = np.full(self.size[::-1], 255, dtype='u1')
        # Preserve the pools of light under the warehouse skylights without
        # losing readability in the corners. Outdoor maps use a brighter sun.
        interior = bsp.id == 'killhouse'
        for i, (x, y, w, h) in self.rects.items():
            # VBSP 21 light offsets aren't necessarily four-byte aligned.
            raw = np.frombuffer(light, 'u1', count=w*h*4, offset=self.faces[i][12]).reshape(-1, 4)
            rgb = raw[:, :3] * np.exp2(raw[:, 3:].view('i1').astype('f'))
            intensity = rgb.mean(axis=1)
            if bsp.id == 'favela':
                # Preserve diffuse light in shaded interiors while keeping the
                # authored 300–550 luxel range on the sunlit terraces distinct.
                exposure = .32 + .68 * np.minimum(1, (intensity / 475)**.58)
            elif interior:
                exposure = .09 + .91 * np.minimum(1, (intensity / 114)**.86)
            else:
                exposure = .37 + .63 * np.minimum(1, (intensity / 204)**.55)
            shades = (exposure * 255).round().astype('u1')
            atlas[y:y+h+2, x:x+w+2] = np.pad(shades.reshape(h, w), 1, mode='edge')
        self.image = Image.fromarray(atlas)

    def uv(self, i, axes, xyz, origin):
        if i not in self.rects:
            return np.full((len(xyz), 2), .0015)
        self.receivers.append((i, origin, axes))
        x, y, w, h = self.rects[i]
        coords = xyz @ axes[:, :3].T + axes[:, 3] - self.faces[i][14:16]
        return (np.clip(coords, 0, [w-1, h-1]) + [x+1.5, y+1.5]) / self.size

    def refine(self, bsp, scene):
        """Trace only during authoring, into the existing luxels (no new UVs)."""
        grids = dict(bsp.displacements())
        planes = np.frombuffer(bsp.lump(1), "<f4").reshape(-1, 5)
        atlas = np.array(self.image)
        pending = []
        count = 0
        sun = sun_direction(bsp.id)
        for i, origin, axes in self.receivers:
            x, y, w, h = self.rects[i]
            # Tiny strips and trims already have baked contact at their vertices.
            if w < 3 or h < 3 or w*h < 20:
                continue
            f = self.faces[i]
            plane = planes[f[0]]
            normal = plane[:3][[0, 2, 1]] * [1, 1, -1]
            if normal[1] < -.6:
                continue
            matrix = np.vstack((axes[:, :3], plane[:3]))
            if abs(np.linalg.det(matrix)) < 1e-10:
                continue
            coords = np.indices((h, w), dtype=float)[::-1].reshape(2, -1).T + f[14:16]
            if i in grids:
                xyz = terrain_points(grids[i], coords, axes)
            else:
                st = np.column_stack((coords - axes[:, 3], np.full(len(coords), plane[3])))
                xyz = st @ np.linalg.inv(matrix).T
            points = bsp.to_world(xyz + origin)
            pending.append((x, y, w, h, points, np.broadcast_to(normal, points.shape)))
            count += w*h
            if count >= 60000:
                shade_faces(atlas, scene, pending, sun, bsp.id)
                pending, count = [], 0
        if pending:
            shade_faces(atlas, scene, pending, sun, bsp.id)
        self.image = Image.fromarray(atlas)


# Keep the shadow direction consistent with the one exported directional light.
SUN = {"killhouse": [-40, 140, 53], "rust": [35, 111, 144], "crash": [-109, 132, -72],
       "favela": [94, 132, -115]}


def sun_direction(name):
    v = np.array(SUN[name], dtype='f')
    return v / np.linalg.norm(v)


def terrain_points(grid, coords, axes):
    """Invert a rotated displacement's lightmap axes and sample its actual height."""
    st = grid @ axes[:, :3].T + axes[:, 3]
    basis = np.stack((st[0, -1] - st[0, 0], st[-1, 0] - st[0, 0]))
    uv = np.clip((coords - st[0, 0]) @ np.linalg.inv(basis), 0, 1) * (len(grid)-1)
    base = np.minimum(uv.astype(int), len(grid)-2)
    x, y = base.T
    u, v = np.split(uv - base, 2, axis=1)
    return ((1-u)*grid[y, x] + u*grid[y, x+1])*(1-v) + ((1-u)*grid[y+1, x] + u*grid[y+1, x+1])*v


def shade_faces(atlas, scene, faces, sun, name):
    points = np.concatenate([p for *_, p, n in faces]).astype('f')
    normals = np.concatenate([n for *_, n in faces]).astype('f')
    origins = points + .055 * normals
    indoors = name == "killhouse"
    # Near-field visibility anchors the bases of props that were absent when
    # the source lightmap was made. Short rays avoid darkening whole rooms.
    ao = occlusion(scene, origins, normals, 28, 2.8)
    direct = np.zeros(len(points), dtype='f')
    cosine = np.maximum(0, normals @ sun)
    lit = cosine > .03
    # A finite disc softens the long, oblique shadows from rafters and towers.
    samples = 12 if indoors else 7
    for i in range(samples):
        angle = i * 2.39996323
        r = np.sqrt((i+.5)/samples) * (.077 if indoors else .042)
        direction = sun + np.array([np.cos(angle)*r, 0, np.sin(angle)*r], dtype='f')
        ray = np.broadcast_to(direction, (lit.sum(), 3)).copy()
        if len(ray):
            direct[lit] += scene.run(origins[lit], ray, query='DISTANCE') > 90
    direct *= cosine/samples
    if indoors:
        # The long roof apertures throw soft shafts across the training floor.
        ambient = .79
        sunlight = .48 * direct
    elif name == "favela":
        ambient = .84
        sunlight = .29 * direct
    else:
        ambient = .68
        sunlight = .50 * direct
    visibility = np.maximum(.31, 1 - .82*ao)
    offset = 0
    for x, y, w, h, *_ in faces:
        s = slice(offset, offset + w*h)
        base = atlas[y+1:y+h+1, x+1:x+w+1].reshape(-1)/255
        levels = (base * ambient + sunlight[s]) * visibility[s]
        block = np.clip(np.rint(levels*255), 14, 255).astype('u1').reshape(h, w)
        atlas[y:y+h+2, x:x+w+2] = np.pad(block, 1, mode='edge')
        offset += w*h


def occlusion(scene, origin, n, count, radius):
    darkness = np.zeros(len(origin), dtype='f')
    for i in range(count):
        y, angle = 1 - (2*i+1)/count, i*2.39996323
        r = np.sqrt(1-y*y)
        ray = np.array([r*np.cos(angle), y, r*np.sin(angle)], dtype='f')
        weight = n @ ray
        hit = weight > .025
        length = np.full(hit.sum(), radius, dtype='f')
        if not len(length):
            continue
        directions = np.broadcast_to(ray, (len(length), 3)).copy()
        distance = scene.run(origin[hit], directions, dists=length, query='DISTANCE')
        darkness[hit] += weight[hit] * np.maximum(0, 1-distance/radius)**1.5
    return np.minimum(1, darkness * (4/count))


def contact_shadows(geometry, transparent, atlas, bsp):
    """Trace contact and sun visibility against the final, fitted scene."""
    scene = EmbreeScene()
    triangles = np.concatenate([v[:, :3] for k, v in geometry.items() if k not in transparent])
    mesh = TriangleMesh(scene, np.ascontiguousarray(triangles.reshape(-1, 3, 3), dtype='f'))
    atlas.refine(bsp, scene)
    sun = sun_direction(bsp.id)
    for key, v in geometry.items():
        if key in transparent:
            continue
        p, n = v[:, :3], v[:, 10:13]
        origin = np.ascontiguousarray(p + n*.035, dtype='f')
        darkness = occlusion(scene, origin, n, 40, 2.2)
        unlit = v[:, 8] == np.float32(.0015)
        weight = np.where(unlit, .85, .36 if bsp.id == "favela" else .18)
        v[:, 5:8] *= (1 - weight * darkness)[:, None]
        if unlit.any():
            rays = np.broadcast_to(sun, (unlit.sum(), 3)).copy()
            visible = scene.run(origin[unlit], rays, query='DISTANCE') > 90
            facing = np.maximum(0, n[unlit] @ sun)
            fill, strength = (.80, .64) if bsp.id == "killhouse" else (.91, .26)
            v[unlit, 5:8] *= (fill + strength * facing * visible)[:, None]
    del mesh
