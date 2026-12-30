"""Bake the supplied BSPs offline. Runtime clients and servers need no Source files."""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
from PIL import Image

from bsp import BSP
from cables import cables
from lighting import LightAtlas, contact_shadows, SUN
from ladders import ladders
from support import fit_props
from decals import decal_texture, overlays
from materials import Materials
from props import build_props
from physics import build_physics


def brush_faces(bsp):
    """Iterate visible render faces, including local-space brush submodels."""
    models = {int(e["model"][1:]): e for e in bsp.entities if e.get("model", "").startswith("*")}
    for index, model in enumerate(bsp.models):
        entity = models.get(index, {})
        if index and entity.get("classname") not in ("func_breakable", "func_brush", "func_illusionary"):
            continue
        if entity.get("rendermode") == "10":
            continue
        origin = np.fromstring(entity.get("origin", "0 0 0"), sep=" ")
        for i in range(model[10], model[10] + model[11]):
            f = bsp.faces[i]
            info = bsp.texinfo[f[5]]
            name = bsp.materials[info[17]]
            if info[16] & 0x86 or name.startswith(("decals/", "ads/", "cs_assault/assault_door_decal01")):
                continue
            if name.startswith("tools/") and name != "tools/toolsblack":
                continue
            yield i, origin, info, name


def triangles(bsp, i, grids, normal, *, subdivisions=2):
    if i in grids:
        grid = grids[i]
        a, b, c, d = grid[:-1, :-1], grid[1:, :-1], grid[1:, 1:], grid[:-1, 1:]
        tri = np.stack((a, b, c, c, d, a), axis=2).reshape(-1, 3, 3)
    else:
        poly = bsp.polygon(i)
        tri = np.stack((np.broadcast_to(poly[0], poly[1:-1].shape), poly[1:-1], poly[2:]), axis=1)
        # Sample light between the corners of large surfaces too. Avoid adding
        # triangles to the large number of narrow decorative beams and pipes.
        # Favela has a dense per-face light atlas, so leave its planar
        # faces at authored resolution and spend the geometry on props.
        for _ in range(subdivisions):
            a, b, c = tri.transpose(1, 0, 2)
            if not np.any(np.linalg.norm(np.cross(b-a, c-a), axis=1) > 18000):
                break
            u, v, w = (a+b)/2, (a+c)/2, (b+c)/2
            tri = np.stack([a, u, v, u, b, w, v, w, c, u, w, v], axis=1).reshape(-1, 3, 3)
    a, b, c = tri.transpose(1, 0, 2)
    back = np.cross(b-a, c-a) @ normal < 0
    tri[back] = tri[back, ::-1]
    return tri.reshape(-1, 3)


def surfaces(bsp, atlas):
    planes = np.frombuffer(bsp.lump(1), "<f4").reshape(-1, 5)
    grids = dict(bsp.displacements())
    for i, origin, info, name in brush_faces(bsp):
        f = bsp.faces[i]
        # Compiled faces already reference the outward plane of each pair.
        normal = planes[f[0], :3]
        xyz = triangles(bsp, i, grids, normal, subdivisions=0 if bsp.id == "favela" else 2)
        # The remote 1:16 sky-camera sets are separate from the playable map.
        x, y, z = xyz.mean(axis=0) + origin
        if (bsp.id == "rust" and (x > 1230 or y > 1450 or y < -1515 or z < -75)
                or bsp.id == "crash" and (x > 1536 or z < -448)):
            continue
        uv, lm = np.array(info[:16]).reshape(2, 2, 4)
        dims = np.maximum(1, bsp.texdata[info[17]][4:6])
        coords = (xyz @ uv[:, :3].T + uv[:, 3]) / dims
        colors = np.ones_like(xyz)
        if bsp.id == 'rust' and name.startswith('environment maps/'):
            # Lightless details in the BSP need world-scale UVs. Some axes
            # reference single pixels in unavailable cubemap materials.
            dim = np.argmax(np.abs(normal))
            coords = xyz[:, [[1, 2], [0, 2], [0, 1]][dim]] / 76
        yield name, bsp.to_world(xyz + origin), coords, colors, atlas.uv(i, lm, xyz, origin)


def pack_swatches(groups, images, keys):
    """Share one sampler and shadow draw across four matte, non-repeating surfaces."""
    sheet = Image.new('RGB', (512, 512))
    target = "gh/matte"
    for i, key in enumerate(keys):
        image, mode = images.pop(key)
        if mode != 'OPAQUE':
            raise ValueError(f"Cannot pack transparent {key}")
        offset = np.array([i % 2, i // 2]) * 256
        # Duplicate the border for bilinear filtering and distant mip levels.
        tile = np.asarray(image.resize((240, 240), Image.Resampling.LANCZOS))
        sheet.paste(Image.fromarray(np.pad(tile, ((8, 8), (8, 8), (0, 0)), mode='edge')), tuple(offset))
        for part in groups.pop(key):
            uv = part[:, 3:5]
            if uv.min() < -.001 or uv.max() > 1.001:
                raise ValueError(f"Cannot pack repeating {key}")
            uv[:] = (offset + 8 + uv * 240) / 512
            groups[target].append(part)
    images[target] = sheet, 'OPAQUE'


def write_scene(bsp, out, props, instances, boxes):
    mats = Materials(bsp)
    groups = defaultdict(list)
    images = {}

    atlas = LightAtlas(bsp, [i for i, *_ in brush_faces(bsp)])

    def add(name, vertices, uv, colors, lm):
        if name == "gh/palm":
            from favela_palms import texture
            key = name
            image, mode = texture()
        elif name.startswith("paint/") or name == "gh/letter_b":
            key = "paint/" + name.split("/")[1]
            if key not in images:
                images[key] = decal_texture(key.split("/")[1]), "BLEND"
            image, mode = images[key]
        else:
            key, image, mode = mats.resolve(name)
            # The missing compound ground material used a second detail layer.
            # Keep a single sample, at a finer scale on the long Crash streets.
            if bsp.id == "crash" and key == "gh/dirt" and "ground004" in name:
                uv = uv * 2
            elif bsp.id == "favela" and key == "gh/grass":
                # Adjacent soccer pitch brushes use different UV offsets.
                # Project in metres so a shared edge always samples the same turf.
                uv = vertices[:, [0, 2]] / 4.7
        images[key] = image, mode
        groups[key].append(np.column_stack((vertices, uv, colors, lm)))

    for face in surfaces(bsp, atlas):
        add(*face)
    if bsp.id == "crash":
        # Some skyline buildings are beyond the last street polygons. Continue
        # the visual terrain below the arena, under the bases in crash.py.
        ground = np.array([[-110, -1.54, -105], [-110, -1.54, 100],
                           [110, -1.54, 100], [110, -1.54, -105]])[[0, 1, 2, 0, 2, 3]]
        add("gh/dirt", ground, ground[:, [0, 2]]/7, np.full((6, 3), .67), np.full((6, 2), .0015))
    brushes = [part[:, :3] for batch in groups.values() for part in batch]
    support = fit_props(brushes, instances)
    if bsp.id == 'favela':
        wires = list(cables(bsp, brushes, props))
        support['cables'] = len(wires)
        props.extend(wires)
    world, gameplay, physics = build_physics(bsp, boxes)
    props.extend(ladders(bsp, world, brushes))
    for kind, xyz, uv in overlays(bsp):
        add(kind if "/" in kind else "paint/" + kind, xyz, uv, np.ones_like(xyz), np.full((len(xyz), 2), .0015))
    for name, xyz, uv in props:
        tint = .53 if bsp.id == "killhouse" else .66 if name == "gh/palm" else .87
        add(name, xyz, uv, np.full_like(xyz, tint, dtype=float), np.full((len(xyz), 2), .0015))

    if bsp.id == "favela":
        pack_swatches(groups, images, ("gh/black", "gh/white", "gh/leaf", "gh/leaf_dark"))

    geometry = {}
    for key, parts in groups.items():
        data = np.concatenate(parts).astype("<f4").reshape(-1, 3, 10)
        a, b, c = data[:, :, :3].transpose(1, 0, 2)
        n = np.cross(b - a, c - a)
        size = np.linalg.norm(n, axis=1)
        valid = size > 1e-8
        if not np.any(valid):
            continue
        n = n[valid] / size[valid, None]
        vertices = np.column_stack((data[valid].reshape(-1, 10), np.repeat(n, 3, axis=0)))
        if not np.isfinite(vertices).all():
            raise ValueError(f"Nonfinite vertices for {key}")
        geometry[key] = vertices
    contact_shadows(geometry, {key for key, (_, mode) in images.items() if mode != "OPAQUE"}, atlas, bsp)
    atlas.image.save(out / "occlusion.png")
    batches = []
    for i, (key, vertices) in enumerate(geometry.items()):
        vertices, indices = np.unique(vertices, return_inverse=True, axis=0)
        vertices.astype("<f4").tofile(out / f"{i}.vertices")
        indices.astype("<u4").tofile(out / f"{i}.indices")
        image, mode = images[key]
        image.save(out / f"{i}.png")
        batches.append(dict(id=i, key=key, mode=mode, triangles=indices.size // 3))
    return batches, mats.stats, support, world, gameplay, physics


def bake(path, out):
    bsp = BSP(path)
    instances = []
    props, boxes, prop_stats = build_props(bsp, instances)
    halos = [bsp.to_world(np.fromstring(e["origin"], sep=" ")).tolist() for e in bsp.entities
             if e["classname"] == "env_sprite" and bsp.id == "killhouse"]
    batches, textures, support, world, gameplay, physics = write_scene(bsp, out, props, instances, boxes)
    prop_stats.update(support)
    stats = dict(source=bsp.name, sourceSHA256=sha256(bsp.data).hexdigest(), bspVersion=bsp.version,
                 textures=textures, props=prop_stats, physics=physics, batches=len(batches),
                 triangles=sum(b["triangles"] for b in batches))
    for name, data in (("world", world), ("gameplay", gameplay),
                       ("scene", dict(id=bsp.id, batches=batches, stats=stats, halos=halos, sun=SUN[bsp.id]))):
        (out / f"{name}.json").write_text(json.dumps(data, allow_nan=False, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    bake(args.input, args.output)
