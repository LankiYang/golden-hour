"""The climbable brush determines the run and offset of each replacement ladder."""
import numpy as np

from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene

from props import Model


def bracket_positions(scene, start, direction, height, unit):
    def cast(levels):
        points = np.tile(start, (len(levels), 1))
        points[:, 1] += levels*unit
        return scene.run(points.astype('f'), np.tile(direction, (len(levels), 1)), query='DISTANCE')

    levels = np.linspace(5-height/2, height/2-5, int(height/45)+2)
    distances = cast(levels)
    hits = np.flatnonzero(distances < .82)
    if not hits.size:
        # An open tower may only have narrow crossbeams. Find each span
        # of solid material and attach one bracket near the middle.
        levels = np.arange(2-height/2, height/2-1, 1.)
        distances = cast(levels)
        hits = np.flatnonzero(distances < .82)
        spans = np.split(hits, np.flatnonzero(np.diff(hits) > 1)+1)
        hits = [span[len(span)//2] for span in spans if span.size]
    return [(levels[i], distances[i]) for i in hits]


def ladders(bsp, world, brushes):
    scene = EmbreeScene()
    mesh = TriangleMesh(scene, np.ascontiguousarray(np.concatenate(brushes).reshape(-1, 3, 3), dtype='f'))
    for c in world["colliders"]:
        if not c.get("ladder"):
            continue
        lo, hi = np.array(c["min"]), np.array(c["max"])
        axis = 0 if hi[0]-lo[0] < hi[2]-lo[2] else 2
        outward = 1 if bsp.id == "crash" or (bsp.id == "favela" and axis == 2) else -1
        center = (lo + hi)/2
        center[axis] = (hi if outward > 0 else lo)[axis] - outward*.022
        width = max(.56, hi[2-axis]-lo[2-axis]) / bsp.unit
        height = (hi[1]-lo[1]) / bsp.unit
        model = Model()
        for x in [-width/2, width/2]:
            model.box("metal_dark", (x, 0, 0), (2.5, 2.5, height))
        for z in np.arange(6-height/2, height/2, 12):
            model.box("steel", (0, 0, z), (width, 1.75, 1.75))
        # Anchor the rails to the actual wall. A climb volume projects in
        # front of the wall and by itself supplies no visible brackets.
        for x in (-width/2, width/2):
            start = center.copy()
            start[2-axis] += x*bsp.unit
            direction = np.zeros(3, dtype='f')
            direction[axis] = -outward
            anchors = bracket_positions(scene, start, direction, height, bsp.unit)
            if not anchors:
                raise ValueError(f"Unsupported ladder rail in {bsp.id} at {start}")
            for z, d in anchors:
                length = d/bsp.unit + .55
                # The model's depth axis maps to +X or -Z.
                depth = (-outward if axis == 0 else outward) * length/2
                model.box("metal_dark", (x, depth, z), (2.25, length, 2.25))
        model.batch()
        for mat, pos, uv in model.meshes:
            xyz = pos[:, [0, 2, 1]] * [1, 1, -1]
            if axis == 0:
                xyz = xyz[:, [2, 1, 0]] * [-1, 1, 1]
            yield mat, xyz*bsp.unit + center, uv
    del mesh
