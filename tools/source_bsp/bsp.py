"""Read the uncompressed Source VBSP 20/21 lumps used by the TDM maps."""
import io
import re
import struct
import zipfile
from pathlib import Path

import numpy as np

# Source inches, Z up, to metres, Y up. Keep a single transform for props,
# brush geometry, spawns and the use of terrain vertices in collision baking.
ORIGINS = {"killhouse": (0, 0, 0), "rust": (0, 0, 0), "crash": (-2250, 0, -384), "favela": (-448, -1504, -320)}
NAMES = {"de_killhouse": "killhouse", "dm_rust": "rust", "de_crash": "crash", "de_mw2_favela": "favela"}
FACE = struct.Struct("<HBBihhhh4Bif5iHHI")


class BSP:
    unit = .0254

    def __init__(self, path):
        path = Path(path)
        if path.suffix.lower() == ".zip":
            with zipfile.ZipFile(path) as archive:
                entries = [i for i in archive.infolist() if i.filename.lower().endswith(".bsp")]
                if len(entries) != 1 or entries[0].file_size > 96 << 20:
                    raise ValueError("Expected one BSP of at most 96 MiB")
                self.name = Path(entries[0].filename).name
                self.data = archive.read(entries[0])
        else:
            self.name, self.data = path.name, path.read_bytes()
        self.id = NAMES[Path(self.name).stem.lower()]
        self.origin = np.array(ORIGINS[self.id], dtype=float)
        magic, self.version = struct.unpack_from("<4si", self.data)
        if magic != b"VBSP" or self.version not in (20, 21):
            raise ValueError("Expected Source VBSP 20 or 21")
        self.entities = []
        for entry in self.lump(0).decode("latin1").split("}"):
            fields = dict(re.findall(r'"([^"]+)"\s+"([^"]*)"', entry))
            if "classname" in fields:
                self.entities.append(fields)

        self.pak = zipfile.ZipFile(io.BytesIO(self.lump(40)))
        names = self.lump(43)
        offsets = np.frombuffer(self.lump(44), "<i4")
        self.texdata = list(struct.iter_unpack("<3f5i", self.lump(2)))
        self.materials = [names[offsets[t[3]]:].split(b"\0", 1)[0].decode("latin1").lower().replace("\\", "/")
                          for t in self.texdata]
        self.texinfo = list(struct.iter_unpack("<16f2i", self.lump(6)))
        self.vertices = np.frombuffer(self.lump(3), "<f4").reshape(-1, 3).astype(float)
        self.edges = np.frombuffer(self.lump(12), "<u2").reshape(-1, 2)
        self.surfedges = np.frombuffer(self.lump(13), "<i4")
        self.faces = list(FACE.iter_unpack(self.lump(7)))
        self.models = list(struct.iter_unpack("<9f3i", self.lump(14)))

    def lump(self, index):
        start, length, _, compressed = struct.unpack_from("<4i", self.data, 8 + index * 16)
        if min(start, length) < 0 or start + length > len(self.data) or compressed:
            raise ValueError(f"Invalid or compressed BSP lump {index}")
        return self.data[start:start + length]

    def to_world(self, xyz):
        p = np.asarray(xyz) - self.origin
        return p[..., [0, 2, 1]] * [self.unit, self.unit, -self.unit]

    def polygon(self, face_index):
        first, count = self.faces[face_index][3:5]
        edges = self.surfedges[first:first + count]
        return self.vertices[self.edges[np.abs(edges), (edges < 0).astype(int)]]

    def displacements(self):
        info = self.lump(26)
        points = np.frombuffer(self.lump(33), "<f4").reshape(-1, 5)
        for offset in range(0, len(info), 176):
            x, y, z, start, _, power = struct.unpack_from("<3f3i", info, offset)
            face, = struct.unpack_from("<H", info, offset + 36)
            corners = self.polygon(face)
            if len(corners) != 4 or not 2 <= power <= 4:
                raise ValueError("Invalid displacement grid")
            first = np.argmin(np.linalg.norm(corners - [x, y, z], axis=1))
            a, b, c, d = np.roll(corners, -first, axis=0)
            side = 1 + (1 << power)
            v, u = np.mgrid[0:side, 0:side][..., None] / (side - 1)
            base = (a * (1-v) + b * v) * (1-u) + (d * (1-v) + c * v) * u
            delta = points[start:start + side * side].reshape(side, side, 5)
            yield face, base + delta[..., :3] * delta[..., 3:4]
