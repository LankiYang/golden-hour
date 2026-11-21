"""In-place operator actions, in metres, with rig-space foot planting."""

from math import cos, pi, radians, sin, sqrt

import bpy
from mathutils import Euler, Quaternion, Vector


# Period in frames, pelvis height offset, stance fraction, stride during stance,
# swing clearance, vertical bounce, torso pitch, and toe-off angle.
MOTION = {
    "Idle":       (72, -.022, 1.00, .00, .00, .003,  2,  0),
    "Walk":       (28, -.046,  .62, .43, .10, .020,  5, 22),
    "Run":        (18, -.097,  .43, .54, .20, .050, 12, 34),
    "Crouch":     (48, -.433, 1.00, .00, .00, .002, 13,  0),
    "CrouchWalk": (36, -.404,  .68, .25, .07, .012, 15, 13),
}


def rotation(pitch=0, roll=0, yaw=0):
    return Euler(tuple(map(radians, (pitch, roll, yaw))), "XYZ").to_quaternion()


def smooth(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


def foot_path(phase, stance, stride, height, toe_off, ankle_height):
    if not stride:
        return Vector(), Quaternion()

    heel_angle = -.48 * toe_off
    if phase < stance:
        t = phase / stance
        forward = (t - .5) * stride
        lift = 0
        pitch = heel_angle * (1 - smooth(t / .24)) + toe_off * smooth((t - .62) / .38)
        pivot_weight = 1
    else:
        t = (phase - stance) / (1 - stance)
        # Match the stance velocity at both ends, even as the foot reverses.
        slope = (1 - stance) / stance
        forward = stride * (.5 + slope * t - (1 + slope) * smooth(t))
        swing = sin(pi * t) ** 2
        lift = height * swing * (1 + .15 * cos(pi * t))
        pitch = toe_off + (heel_angle - toe_off) * smooth(t / .87)
        pivot_weight = 1 - swing

    foot_turn = rotation(pitch)
    pivot = Vector((0, -.135 if pitch > 0 else .065, -ankle_height))
    offset = Vector((0, forward, lift)) + (pivot - foot_turn @ pivot) * pivot_weight
    return offset, foot_turn


class PoseWriter:
    def __init__(self, rig):
        self.rig = rig
        self.bones = {bone.name.lower(): bone for bone in rig.pose.bones}
        self.rest = {
            bone.name: bone.bone.matrix_local.to_quaternion() for bone in rig.pose.bones
        }
        self.deltas = {}
        self.previous = {}
        self.offset = Vector()

    def begin(self, frame, offset):
        self.frame = frame
        self.deltas.clear()
        self.offset = offset
        root = self.bones["root"]
        root.location = self.rest[root.name].inverted() @ offset
        root.keyframe_insert("location", frame=frame, group=root.name)

    def delta(self, bone):
        while bone is not None:
            if bone.name in self.deltas:
                return self.deltas[bone.name]
            bone = bone.parent
        return Quaternion()

    def origin(self, bone):
        if bone.parent is None:
            return bone.bone.head_local + self.offset
        return self.origin(bone.parent) + self.delta(bone.parent) @ (
            bone.bone.head_local - bone.parent.bone.head_local
        )

    def turn(self, name, turn, absolute=False):
        bone = self.bones[name.lower()]
        parent_turn = self.delta(bone.parent)
        self.deltas[bone.name] = turn if absolute else parent_turn @ turn
        local = parent_turn.inverted() @ turn if absolute else turn
        rest = self.rest[bone.name]
        basis = rest.inverted() @ local @ rest
        if bone.name in self.previous:
            basis.make_compatible(self.previous[bone.name])
        self.previous[bone.name] = basis.copy()
        bone.rotation_mode = "QUATERNION"
        bone.rotation_quaternion = basis
        bone.keyframe_insert("rotation_quaternion", frame=self.frame, group=bone.name)

    def plant_leg(self, side, target, turn):
        thigh, shin, foot = [self.bones[f"{part}.{side}".lower()]
                             for part in ("Thigh", "Shin", "Foot")]
        hip = self.origin(thigh)
        upper_rest = shin.bone.head_local - thigh.bone.head_local
        lower_rest = foot.bone.head_local - shin.bone.head_local
        upper = upper_rest.length
        lower = lower_rest.length
        axis = (target - hip).normalized()
        reach = min(max((target - hip).length, abs(upper - lower) + .0001),
                    upper + lower - .0001)
        along = (upper * upper - lower * lower + reach * reach) / (2 * reach)
        bend = sqrt(max(0, upper * upper - along * along))
        forward = Vector((.065 if side == "L" else -.065, -1, 0))
        pole = (forward - axis * axis.dot(forward)).normalized()
        knee = hip + axis * along + pole * bend
        ankle = hip + axis * reach
        self.turn(thigh.name, upper_rest.rotation_difference(knee - hip), True)
        self.turn(shin.name, lower_rest.rotation_difference(ankle - knee), True)
        self.turn(foot.name, turn, True)


def animate(rig):
    """Create loop-ready Blender actions and return name -> cycle length at 24 fps."""
    scene = bpy.context.scene
    scene.render.fps = 24
    scene.render.fps_base = 1
    rig.animation_data_create()
    writer = PoseWriter(rig)
    for name, params in MOTION.items():
        period, drop, stance, stride, lift, bounce, lean, toe_off = params
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        rig.animation_data.action = action
        writer.previous.clear()
        for index in range(0, period + 1, 2):
            phase = index / period
            angle = 2 * pi * phase
            if stride:
                # Load the supporting leg, recover as its knee straightens.
                sway = .017 if name == "Walk" else .012
                lateral = sway * sin(angle)
                vertical = -bounce * cos(2 * angle - .75)
                roll = 2.3 * sin(angle)
                twist = -3.2 * cos(angle)
                nod = .9 * sin(2 * angle)
            else:
                lateral = .002 * sin(angle)
                vertical = bounce * sin(angle)
                roll = .45 * sin(angle)
                twist = .50 * sin(angle)
                nod = .36 * cos(angle)
            writer.begin(index + 1, Vector((lateral, 0, drop + vertical)))
            writer.turn("pelvis", rotation(lean * .33, roll, twist))
            writer.turn("chest", rotation(lean * .67 + nod, -roll * .80, -twist * 1.26))
            writer.turn("neck", rotation(-lean * .45 - nod * .55, -roll * .11))
            scan = (1.0 if stride else 3.2) * sin(angle)
            writer.turn("head", rotation(-lean * .43 - nod * .35, 0, scan))
            for side, offset in (("L", 0), ("R", .5)):
                foot = writer.bones[f"foot.{side.lower()}"]
                delta, turn = foot_path((phase + offset) % 1, stance, stride, lift,
                                        toe_off, foot.bone.head_local.z)
                writer.plant_leg(side, foot.bone.head_local + delta, turn)
                # Hands remain aligned to a shared two-handed carried prop.
                writer.turn(f"UpperArm.{side}", rotation(-nod * .30))
                writer.turn(f"Forearm.{side}", rotation(nod * .15))
        action.use_cyclic = True
    idle = bpy.data.actions["Idle"]
    rig.animation_data.action = idle
    scene.frame_start = 1
    scene.frame_end = MOTION["Idle"][0] + 1
    scene.frame_set(1)
    return {name: params[0] for name, params in MOTION.items()}
