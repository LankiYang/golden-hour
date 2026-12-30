"""Fit the Crash assets to the missing supports of their stock counterparts.

All measurements here are Source inches in the BSP. In particular these
placements are not uniformly pivoted at the base: e.g. the antenna mast
origin is in the middle, and a number of physics props start in free fall.
"""
from copy import copy

import numpy as np


def _awning(part, width):
    # The pivot is in front of the wall. The upper edge and the horizontal
    # braces must extend behind it, while the hem drops at the outer edge.
    part.box("tarp", (28, 0, -7), (4, width, 20), offset=(-50, 0))
    part.box("tarp", (28, 0, -22), (4, width, 11))
    part.box("metal_dark", (-21, 0, 2), (5, width, 4))
    for y in (-width/2+4, width/2-4):
        part.box("metal_dark", (3, y, -17), (52, 2, 2))
        part.box("metal_dark", (-20, y, -8), (3, 3, 21))


def _footing(part, obj, rotation, origin):
    # These skyline buildings stand beyond the last rendered street surface.
    # Inset the plinth slightly so it does not cover the outside facade.
    vertices = np.concatenate([p for _, p, _ in obj.meshes])
    vertical = int(np.argmax(abs(rotation[2])))
    lo, hi = vertices.min(axis=0), vertices.max(axis=0)
    center = (lo + hi)/2
    size = (hi - lo)*.91
    bottom = -445 - origin[2]
    top = lo[vertical] + 8
    size[vertical] = top - bottom
    center[vertical] = (top + bottom)/2
    part.box("concrete", center, size)


def fit(obj, name, origin, rotation):
    """Return a per-placement copy when a cached model needs extra geometry."""
    x, y, z = origin
    shift = np.zeros(3)
    part = type(obj)()
    replace = False
    if name.startswith("awning"):
        replace = True
        _awning(part, 100 if name == "awning001a" else 81)
    elif name == "it_doorb":
        shift -= rotation[:, 0]*13
        shift[2] = -11
    elif name.startswith("powerbox"):
        shift -= rotation[:, 0]*4
    elif name == "vent_large_corner002":
        # Each corner on the parapet connects an upright to the AC housing.
        # The vertical section previously stopped 8 in short of this elbow.
        if abs(rotation[2, 2]) > .9:
            part.box("metal", (0, 0, -20), (30, 30, 12))
            part.box("metal_dark", (0, 0, -16), (34, 34, 3))
        else:
            # A saddle extends back to the wall. The walls are parallel to X
            # and recessed 10 to 24 in from the plane of the ducts.
            axis = int(np.argmax(abs(rotation[1])))
            span = np.array([5, 5, 5])
            span[axis] = 50
            part.box("metal_dark", (0, 0, 0), span)
    elif name == "acbig":
        if z < -200:
            # Two condensers are installed inside square steel frames.
            part.box("metal_dark", (3, 0, 0), (6, 55, 49))
        else:
            shift[2] = -1.25
    elif name.startswith("light_shop") or name == "lamp_bell_on":
        if name == "lamp_bell_on":
            part.tube("metal_dark", (0, 0, 13), 1, 12, n=6)
        else:
            for y0 in (-15, 15):
                part.box("metal_dark", (5, y0, 16), (1, 1, 32))
    elif name == "lights_florescent01a" and rotation[2, 2] < .5:
        # Three loose luminaires lie on the workshop floor.
        shift[2] = -26.25 if rotation[2, 2] < -.8 else -10.25
    elif name == "fence03a":
        for y0 in (-72, 56, 72):
            part.box("metal_dark", (0, y0, -45), (3, 3, 24))
    elif name == "handrail04_medium":
        shift[2] = -20.25
    elif name == "payphone001a":
        drop = 32 if x > -3600 and x < -3000 else 37
        if z > -270:
            part.box("metal_dark", (4, 0, -drop/2), (5, 6, drop))
            part.box("metal", (4, 0, -drop+1), (10, 12, 3))
    elif "antenna" in name:
        if -1210 < y < -1190:
            # The rear roof was only a skybox silhouette in the source.
            return None, shift
        length = 69 if "clusters" in name else 46
        part.tube("steel", (0, 0, 1-length/2), 1.5, length, n=6)
    elif name == "satellitedish02":
        if y < -900:
            part.box("metal_dark", (0, 0, -9), (4, 4, 23))
            part.box("metal_dark", (-11, 0, -18), (24, 4, 4))
        else:
            shift[:] = (-16, -16, -8.5)
    elif name == "roof_dish001" and z > 350:
        shift[:] = (80, 0, -32.5)
    elif name == "streetlight":
        shift[2] = -5
    elif name == "tv_monitor01":
        # The electronics store has stacked displays, with missing shelves.
        part.box("wood_dark", (4, 0, -13), (20, 20, 3))
        if z > -70 and y < -1290:
            part.box("wood_dark", (4, 0, -16), (18, 18, 6))
        else:
            h = 116+z
            for dx in (-3, 11):
                for dy in (-7, 7):
                    part.box("steel", (dx, dy, -12-h/2), (2, 2, h+1))
    elif name == "palm_tree_trunk":
        # The palm by the backdrop needs a small shift in tandem with its
        # crown to put the base on the outer strip of ground.
        if abs(y+1360) < 8:
            shift[1] = 48
    elif name == "palm_tree_head_skybox" and abs(y+1354) < 8:
        shift[1] = 48
    elif name == "tree_deciduous_01a" and y < -700:
        shift[1] = -78
        shift[2] = -51
    elif name in ("town5", "town2", "mo_minaret", "radio_tower"):
        _footing(part, obj, rotation, origin)
    elif name == "town4":
        shift[2] = -7
    elif name == "watertower_001c":
        if z < 150:
            part.box("concrete", (0, 0, -257), (175, 175, 118))
        else:
            shift[2] -= 3
    elif name == "refrigerator01a":
        shift[2] = -38.25
    elif name == "kitchen_fridge001a" and rotation[2, 2] < .5:
        shift[2] = 34
    elif name == "car004a" and z > -10:
        # Workshop lift. The central post stops below the car's underbody.
        part.box("metal_dark", (0, 0, -22), (73, 112, 8))
        for side in (-1, 1):
            part.box("steel", (side*30, 0, -25), (14, 148, 5))
    elif name.startswith("car00"):
        shift[2] = -{"car004a": 2.5, "car005a": 3.5, "car001a_hatchback": 5.5, "car002a": 1.5}.get(name, 0)
    elif name == "trashcan_indoor001b":
        shift[2] = -13
    elif name == "plasticcrate01a":
        shift[2] = -87 if z == -144 else -81 if z == -112 else -26
    elif name == "plasticbucket001a" and x < -1800:
        shift[2] = -18
    elif name == "metalbucket01a":
        shift[2] = -1.4
    elif name == "cinderblock01a":
        shift[2] = -13
    elif name == "oildrum001":
        if rotation[2, 0] > .9:
            shift[2] = -12.5
        elif 580 < y < 590:
            shift[2] = -2.5
    elif name in ("tableantique", "gaspump001a", "sandbagwall02"):
        shift[2] = -1.25
    elif name == "bushgreenbig":
        shift[2] -= 5
    if not part.meshes:
        return obj, shift
    part.batch()
    fitted = copy(obj)
    fitted.meshes = part.meshes if replace else obj.meshes + part.meshes
    return fitted, shift
