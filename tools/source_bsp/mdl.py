"""Decode the embedded, single-body Source static models used on Crash.

MDL describes mesh ranges and skin slots, VVD stores vertex attributes, VTX
contains the remap from a strip's indices to the mesh-local vertex numbers.
All offsets below are byte offsets. These models need only the first LOD.
"""
import struct

import numpy as np


def _vertex_data(vvd):
    # mstudioboneweight_t (16 bytes), xyz, normal, uv
    n, = struct.unpack_from("<i", vvd, 16)
    count, offset, start = struct.unpack_from("<iii", vvd, 48)
    vertices = np.frombuffer(vvd, "<f4", n * 12, start).reshape(n, 12)[:, 4:]
    if count:
        fixups = np.frombuffer(vvd, "<i4", count * 3, offset).reshape(-1, 3)
        vertices = np.concatenate([vertices[a:a + length] for _, a, length in fixups])
    return vertices


def _materials(mdl, skin, files):
    def name(start):
        return mdl[start:mdl.index(b"\0", start)].decode("latin1").lower().replace("\\", "/")

    count, start, dirs, paths, slots, skins, table = struct.unpack_from("<7i", mdl, 204)
    folders = [name(i) for i in np.frombuffer(mdl, "<i4", dirs, paths)]
    materials = []
    for base in range(start, start + count * 64, 64):
        relative, = struct.unpack_from("<i", mdl, base)
        texture = name(base + relative)
        choices = [folder + texture for folder in folders]
        materials.append(next((c for c in choices if f"materials/{c}.vmt" in files), choices[0]))
    skin = skin if 0 <= skin < skins else 0
    return [materials[i] for i in np.frombuffer(mdl, "<u2", slots, table + skin * slots * 2)]


def _mesh_indices(vtx, base):
    groups, start = struct.unpack_from("<ii", vtx, base)
    if groups != 1:
        raise ValueError("Expected one strip group per mesh")
    group = base + start
    count, vstart, nindices, istart, strips, sstart = struct.unpack_from("<6i", vtx, group)
    # Both generations of VTX in this BSP have a single triangle-list strip.
    # The extra topology fields in the newer format follow these fields.
    if strips != 1 or vtx[group + sstart + 18] != 1 or nindices % 3:
        raise ValueError("Expected one triangle-list strip")
    indices = np.frombuffer(vtx, "<u2", nindices, group + istart)
    remap = np.ndarray((count,), "<u2", vtx, group + vstart + 4, strides=(9,))
    return remap[indices].astype(np.int32).reshape(-1, 3)


def decode_model(pak, files, path, skin):
    """Return triangles in Source model space. Never follow external paths."""
    stem = path.removesuffix(".mdl")
    mdl, vvd, vtx = (pak.read(files[stem + ext]) for ext in (
        ".mdl", ".vvd", ".dx90.vtx" if stem + ".dx90.vtx" in files else ".vtx"))
    if (mdl[:4] != b"IDST" or vvd[:4] != b"IDSV"
            or not mdl[8:12] == vvd[8:12] == vtx[16:20]):
        raise ValueError(f"Inconsistent model triple for {path}")
    materials = _materials(mdl, skin, files)
    vertices = _vertex_data(vvd)
    bodies, body = struct.unpack_from("<ii", mdl, 232)
    models, _, relative = struct.unpack_from("<iii", mdl, body + 4)
    model = body + relative
    meshes, mstart = struct.unpack_from("<ii", mdl, model + 72)
    vbodies, vbody = struct.unpack_from("<ii", vtx, 28)
    vmodels, relative = struct.unpack_from("<ii", vtx, vbody)
    vmodel = vbody + relative
    _, relative = struct.unpack_from("<ii", vtx, vmodel)
    lod = vmodel + relative
    vmeshes, vstart = struct.unpack_from("<ii", vtx, lod)
    if (bodies, models, vbodies, vmodels, vmeshes) != (1, 1, 1, 1, meshes):
        raise ValueError(f"Expected matching single-body models in {path}")

    result = []
    for i in range(meshes):
        slot, _, count, first = struct.unpack_from("<4i", mdl, model + mstart + i * 116)
        indices = _mesh_indices(vtx, lod + vstart + i * 9)
        # Source's triangle lists are clockwise. Cull zero area triangles.
        tri = vertices[first:first + count][indices[:, ::-1]]
        u, v, w = tri[:, 0, :3], tri[:, 1, :3], tri[:, 2, :3]
        keep = np.linalg.norm(np.cross(v - u, w - u), axis=1) > 1e-6
        verts = tri[keep].reshape(-1, 8)
        result.append((materials[slot], verts[:, :3], verts[:, 6:]))
    return result
