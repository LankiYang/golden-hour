"""Favela's external prop families. Dimensions in the original model space."""


def cover(model, name):
    # Retain the embedded geometry for these props. Use separate rails and
    # supports so players can walk between the goalposts and under the roof.
    if name == 'favela_goalposts01':
        for y in (-127, 127):
            model.cover((0, y, 62), (4, 4, 125))
        model.cover((0, 0, 126), (4, 256, 4))
    elif name == 'bus_stop':
        model.cover((0, 0, 108), (212, 70, 14))
        for side in (-1, 1):
            model.cover((side*93, 0, 50), (7, 54, 100))
    elif name == 'round_table001':
        model.cover((0, 0, 38), (68, 68, 4))
        model.cover((0, 0, 18), (14, 14, 36))
    elif name == 'shopping_cart001':
        model.cover((0, -1, 24), (24, 45, 47), True)
    elif name == 'barrel_fire':
        model.cover((0, 0, 22), (26, 26, 44))
    elif name == 'car005b_physics':
        model.cover((-19, -5, -6), (185, 78, 31))
        model.cover((-20, -5, 21), (110, 71, 26))
    elif name.startswith('railing_street'):
        model.cover((0, 0, 21), (2, int(name.split('_')[2]), 42), True)


def power(model, name):
    # Match the two crossarms to the endpoints of the BSP's move_rope
    # entities. The shorter service leads terminate on wall brackets.
    if name.startswith('telephone_pole'):
        model.tube('wood_dark', (0, 0, 223), 6.8, 446, top=5.2, n=8)
        for x in (-6, 6):
            model.box('wood_dark', (x, 0, 431), (4, 123, 6))
            for y in (-57, -35, 35, 57):
                model.box('steel', (x, y, 438), (5, 5, 10))
        model.cover((0, 0, 223), (11, 11, 446))
    else:
        model.box('steel', (-25, -3, 0), (4, 8, 32))
        model.box('metal_dark', (-2, -3, 10), (52, 4, 5))
        model.box('steel', (-10, -3, 0), (4, 4, 20), offset=(27, 0))
        for x in (4, 19):
            model.box('steel', (x, -3, 16), (6, 6, 10))


def forklift(m):
    # Forks end under the adjacent stack of pallets. The open safety cage
    # stays clear for sight lines through the operator seat.
    m.box("metal_yellow", (0, -8, 25), (52, 88, 30), top=(54, 82))
    m.box("metal_dark", (0, -30, 42), (49, 34, 12))
    m.box("rubber", (0, 0, 44), (30, 25, 9))
    m.box("rubber", (0, -14, 54), (31, 6, 30))
    m.cover((0, -8, 24), (54, 88, 36))
    for sign in (-1, 1):
        for y in (-33, 22):
            x = sign*25
            m.tube("rubber", (x, y, 14), 14, 8, axis=0, n=12)
            m.tube("steel", (x+sign*4, y, 14), 7, 2, axis=0, n=8)
            m.box("metal_dark", (sign*22, y, 64), (3, 3, 54))
        m.box("metal_dark", (sign*18, 41, 49), (5, 8, 95))
        m.box("steel", (sign*13, 64, 2), (6, 48, 3))
    m.box("metal_dark", (0, 41, 95), (40, 8, 4))
    m.box("metal_dark", (0, 40, 23), (44, 14, 42))
    # Slatted overhead guard, hydraulic lift, control column and headlamps.
    for x in (-21, -7, 7, 21):
        m.box("metal_dark", (x, -6, 91), (5, 61, 4))
    for y in (-35, 23):
        m.box("metal_dark", (0, y, 91), (49, 4, 5))
    for x in (-11, 11):
        m.tube("steel", (x, 40, 60), 1.8, 71, n=6)
    for x in (-20, 20):
        m.box("metal_yellow", (x, 34, 88), (9, 8, 7))
        m.box("white", (x, 38, 88), (7, 2, 5))
    m.box("metal_dark", (-7, 21, 47), (4, 4, 23), offset=(0, -5))
    m.tube("rubber", (-7, 16, 59), 8, 2, n=8)
    m.box("metal_yellow", (0, 38, 53), (38, 6, 4))
    m.box("metal_yellow", (0, 38, 78), (38, 6, 4))


def trim():
    # Background palm on the narrow north verge by the wall of the east sheds.
    yield "trim/tree_palm_dust01.mdl", (950, -1579, -168, 0, 0, 0), 0, 0, (255, 255, 255)
    # Trim seated on the brushwork of the street-side shed and cistern.
    yield "trim/plank_shed.mdl", (-1364, -2814, -305, 0, 0, 0), 0, 0, (255, 255, 255)
    yield "trim/tank_pipe.mdl", (-1156, -2623, 42, 0, 0, 0), 0, 0, (255, 255, 255)
    # These window reveals are BSP openings in the green building at the bus
    # stop. Restore the inset frames in model space without glazing through
    # a line of fire. Centers and spans come from the edges of those faces.
    yield "trim/yard_door.mdl", (-1780, -1807, -298, 0, 0, 0), 0, 0, (255, 255, 255)
    for x, y, yaw, span in [(-1419, -2618, 180, 48), (-1342, -2690, 270, 80),
                            (-1239, -2690, 270, 80), (-1131, -2690, 270, 48)]:
        yield f"trim/court_frame_{span}.mdl", (x, y, -66.5, 0, yaw, 0), 0, 0, (255, 255, 255)


def frame(m, width, height, material="metal_dark", barred=False):
    for sign in (-1, 1):
        m.box(material, (0, sign*(width/2-1), 0), (4, 3, height))
        m.box(material, (0, 0, sign*(height/2-1)), (4, width, 3))
    if barred:
        for y in range(-width//2+10, width//2-1, 10):
            m.box(material, (0, y, 0), (1, 1.1, height-2))
        for z in (-height*.22, height*.22):
            m.box(material, (0, 0, z), (1.5, width, 1.3))


def pallet_stack(m):
    # Open stringers under alternating, scuffed boards. Keep a continuous
    # bearing face on the lowest pallet so the feet still sit on the forks.
    for i in range(6):
        x, y = (0, 0) if i == 0 else ((i*3 % 7)-3, (i*5 % 6)-3)
        z = i*9
        for dx in (-24, 0, 24):
            m.box("wood_dark", (x+dx, y, z+4), (6, 53, 6))
        for dy in (-21, 0, 21):
            m.box("wood", (x, y+dy, z+1), (61, 9, 2))
        for j, dy in enumerate(range(-23, 24, 9)):
            m.box("wood" if j%3 else "wood_dark", (x, y+dy, z+8), (63, 8, 2))
    m.cover((0, 0, 27), (60, 52, 54))


def streetlight(m):
    m.box("concrete", (0, 0, 12), (27, 27, 28), top=(20, 20))
    m.box("concrete", (0, 0, 1), (31, 31, 4))
    m.tube("steel", (0, 0, 252), 5.4, 468, n=10, top=4)
    for z in (27, 466, 485):
        m.tube("metal_dark", (0, 0, z), 6.2, 2, n=8)
    # Shear the arm along its length to keep the cross section constant.
    start = len(m.meshes)
    m.tube("steel", (-28, 0, 473), 2.6, 60, axis=0, n=8)
    for _, vertices, _ in m.meshes[start:]:
        vertices[:, 2] -= (vertices[:, 0]+28)*.28
    m.tube("steel", (-71, 0, 481), 2.6, 32, axis=0, n=8)
    m.tube("steel", (-86, 0, 478), 3.1, 8, n=8)
    m.box("metal_dark", (-86, 0, 474), (29, 16, 6), top=(21, 11))
    m.tube("metal_white", (-87, 0, 468), 6, 7, n=10, top=10)
    m.cover((0, 0, 146), (8, 8, 292))


def shed(m):
    # Original plan is 194 x 124 in. Set the planks proud of the
    # existing wood, with bands at the sill, eaves and around the doorway.
    for i in range(12):
        paint = "wood_dark" if i%4 else "wood"
        m.box(paint, (-1, 5+i*10.35, 60), (2, 9.6, 119))
    for i in range(19):
        m.box("wood_dark", (5+i*10.2, -1, 60), (9.6, 2, 119))
    for z in (5, 116):
        m.box("wood_dark", (-2, 62, z), (3, 126, 8))
        m.box("wood_dark", (97, -2, z), (196, 3, 8))
    for y in (1, 39, 94, 122):
        m.box("metal_dark", (-3, y, 60), (3, 4, 119))
    for z in (14, 89):
        m.box("wood", (-4, 66, z), (2, 51, 5))
    m.box("wood", (-4, 43, 51), (2, 5, 73), offset=(0, 46))
    m.box("steel", (-5, 88, 54), (3, 2, 10))
    m.box("siding", (97, 60, 122), (210, 132, 2))
    for y in range(-5, 127, 6):
        m.box("metal_rust", (97, y, 123), (210, 1.8, 2), top=(210, 1))


def ac_unit(m):
    # Exterior casing, grated fan opening, condensate drain and mounting feet.
    m.box("metal_white", (0, 0, 0), (25, 48, 30))
    m.box("metal_dark", (12, -5, 0), (2, 33, 25))
    for y in (-18, 18):
        m.box("metal_dark", (0, y, -16), (28, 2, 2))
        m.box("steel", (-10, y, -20), (2, 2, 13))
    for z in range(-10, 11, 3):
        m.quad("steel", [(13, -21, z+1), (15, -21, z-1), (15, 11, z-1), (13, 11, z+1)])
    m.box("steel", (13, 17, 0), (2, 10, 25))
    m.box("metal_dark", (14, 17, 7), (1, 6, 2))


def replacement(model, name):
    if name == 'yard_door':
        # Recess the door leaf against the inside wall so the opening
        # remains usable and the stairs stay visible from the courtyard.
        for x in (-26, 26):
            model.box('metal_white', (x, 2, 54), (3, 10, 108))
        model.box('metal_white', (0, 2, 107), (55, 10, 3))
        model.box('metal_olive', (24, 30, 53), (3, 51, 106))
        model.box('steel', (22, 50, 44), (3, 8, 2))
    elif name == 'plank_shed':
        shed(model)
    elif name == 'tank_pipe':
        model.tube("steel", (-53, 0, 39), 1.8, 94, n=6)
        model.tube("metal_dark", (-50, 0, 85), 2.3, 12, axis=0, n=6)
        for z in (0, 43, 75):
            model.tube("metal_rust", (-53, 0, z), 2.5, 3, n=6)
            model.box("metal_dark", (-50, 0, z), (9, 4, 3))
        for y in (-34, 34):
            model.box("wood_dark", (-45, y, -25), (4, 4, 50), offset=(85, 0))
    elif name == 'bomb_sign_a':
        # A damaged, leaning street panel backed against the dumpster.
        model.box("metal_dark", (10, 0, 20), (2, 44, 40), offset=(-16, 0))
        model.box("metal_red", (7.3, 0, 20), (1.4, 37, 33), offset=(-13.2, 0))
        for y in (-21, 21):
            model.box("steel", (11, y, 20), (3, 2, 40), offset=(-16, 0))
            model.box("steel", (-20, y, 20), (3, 2, 40), offset=(15, 0))
    elif name.startswith('court_frame_'):
        width = int(name.rsplit('_', 1)[1])
        frame(model, width, 81, "metal_dark", width == 80)
        model.box("metal_dark", (0, 0, -40), (8, width+3, 3))
    elif name == 'italy_interior_doorframe':
        # The original prop is pivoted at the center of the threshold.
        for y in (-31, 31):
            model.box("wood_dark", (0, y, 56), (12, 4, 112))
        model.box("wood_dark", (0, 0, 111), (12, 66, 5))
    elif name in ('electrical_box01', 'electrical_box02'):
        # Recessed fuse panels facing out from the plaster.
        model.box('metal_dark', (2, 0, 0), (8, 20, 26))
        model.box('steel', (6, 0, 0), (2, 18, 24))
        for y in (-6, 6):
            model.box('metal_dark', (2, y, -24), (2, 2, 24))
        model.box('metal_dark', (7, 6, 0), (2, 2, 6))
    elif name == 'italy_window_bars':
        frame(model, 40, 77, barred=True)
    elif name == 'pallet_stack01':
        pallet_stack(model)
    elif name == 'acunit02':
        ac_unit(model)
    elif name.startswith('telephone_'):
        power(model, name)
    elif name.startswith('corrugated_panel_'):
        # Overlapping 64-inch sheets are both a canopy and a walkable roof.
        # Carry the exact same placement and orientation into collision.
        size = (128, 68 if name == 'corrugated_panel_01' else 64, 2)
        model.box('siding', (0, 0, 0), size)
        model.cover((0, 0, 0), size)
    elif name.startswith(('fence00', 'fence_cover', 'wood_fence')):
        w = int(name.rsplit('_', 1)[1])
        if name.startswith('wood'):
            model.box('wood', (0, 0, 46), (3, w, 92))
            for z in (15, 78):
                model.box('wood_dark', (2, 0, z), (3, w, 4))
            model.cover((0, 0, 46), (4, w, 92))
        elif name.startswith('fence_cover'):
            model.box('tarp', (0, 0, 46), (1, w, 88))
        else:
            model.quad('fence', [(0, -w/2, 0), (0, w/2, 0), (0, w/2, 96), (0, -w/2, 96)], (w/48, 2))
            for y in range(-w//2, w//2+1, min(w, 128)):
                model.box('metal_dark', (0, y, 48), (3, 3, 96))
            for z in (2, 94):
                model.box('steel', (0, 0, z), (3, w, 3))
            model.cover((0, 0, 48), (3, w, 96), True)
    elif name in ('fence03a', 'fence04a'):
        w = 261 if name == 'fence03a' else 128
        model.quad('fence', [(0, -w/2, -54), (0, w/2, -54), (0, w/2, 54), (0, -w/2, 54)], (w/48, 2))
        for y in (-w/2, 0, w/2):
            model.box('metal_dark', (0, y, 0), (3, 3, 110))
        for z in (-54, 54):
            model.box('steel', (0, 0, z), (3, w, 3))
        model.cover((0, 0, 0), (3, w, 108), True)
    elif name == 'furniturewashingmachine001a':
        model.box('metal_white', (0, 0, 0), (26, 27, 44))
        model.box('metal_dark', (13, 0, 15), (1, 25, 6))
        model.tube('metal_dark', (13, 0, -3), 10, 2, axis=0, n=10)
        model.tube('glass', (14, 0, -3), 8, 1, axis=0, n=10)
        model.cover((0, 0, 0), (26, 27, 44))
    elif name == 'air_conditioner001':
        model.box('metal_white', (0, 0, 0), (36, 28, 25))
        model.box('metal_dark', (0, 14, 0), (30, 2, 21))
        for z in range(-9, 10, 3):
            model.quad('steel', [(-15, 16, z-1), (-15, 15, z+1),
                                 (15, 15, z+1), (15, 16, z-1)])
        for x in (-13, 13):
            model.box('metal_dark', (x, 0, -13), (2, 28, 2))
    elif name.startswith(('fridge002', 'refrigerator')):
        model.box('metal_white', (0, 0, 37), (28, 37, 74))
        model.box('steel', (14, 0, 53), (2, 36, 2))
        model.box('metal_dark', (15, 14, 35), (3, 2, 18))
        model.cover((0, 0, 37), (28, 37, 74))
    elif name.startswith(('cardboard_box', 'garbage_can')):
        if name.startswith('cardboard_box'):
            model.box('crate', (0, 0, 10), (24, 20, 20))
            model.box('cloth', (0, 0, 20), (4, 20, 1))
        else:
            model.tube('metal_dark', (0, 0, 17), 11, 34, n=10)
            model.tube('steel', (0, 0, 34), 12, 3, n=10)
    elif name == 'wood_pallet001a':
        for y in (-24, 0, 24):
            model.box('wood_dark', (0, y, 0), (64, 4, 4))
        for x in range(-28, 29, 8):
            model.box('wood', (x, 0, 3), (6, 56, 2))
    elif name == 'construction_wood_2x4_breakpiece03':
        model.box('wood', (0, 0, 0), (180, 4, 2))
    elif name == 'light_shop':
        model.box('metal_dark', (0, 0, 1), (10, 46, 4))
        model.box('white', (0, 0, -2), (8, 42, 3))
        for y in (-16, 16):
            model.box('steel', (0, y, 12), (1, 1, 24))
    elif name == 'forklift_new':
        forklift(model)
    elif name == 'flexconduit_spool':
        model.tube('rubber', (0, 0, 11), 15, 19, n=14)
        for z in (1, 21):
            model.tube('wood', (0, 0, z), 19, 2, n=14)
    elif name == 'newspaper_dispensers':
        for y, color in zip((-20, 0, 20), ('metal_yellow', 'metal_blue', 'metal_red')):
            model.box(color, (0, y, 21), (17, 19, 42))
            model.box('glass', (9, y, 28), (1, 15, 18))
        model.cover((0, 0, 21), (17, 59, 42))
    elif name == 'streetlight001':
        streetlight(model)
    elif name == 'firehydrant':
        model.tube('metal_red', (0, 0, 16), 7, 32)
        model.tube('metal_red', (0, 0, 22), 5, 22, axis=1)
        model.tube('metal_dark', (0, 0, 34), 8, 5, top=4)
    elif name == 'table_end':
        # The end tables are much narrower than cafeteria tables.
        for x in (-10, 10):
            for y in (-10, 10):
                model.box('wood_dark', (x, y, 13), (3, 3, 26))
        model.box('wood', (0, 0, 27), (25, 25, 3))
        model.cover((0, 0, 14), (24, 24, 28), True)
    elif name == 'bed':
        model.box('wood_dark', (0, 0, 7), (94, 46, 14))
        model.box('cloth', (0, 0, 17), (94, 46, 6))
        model.box('white', (-36, 0, 22), (18, 36, 5))
        model.cover((0, 0, 10), (94, 46, 20))
    else:
        return False
    return True


def offset(name, origin):
    # Align floor-standing props at their authored pivots before the
    # assembly pass, so a nearby wall cannot mask a gap under the feet.
    if name == 'pallet_stack01' and round(origin[2]) == -295:
        # The lower boards on the forklift are pierced by the forks.
        # Seat the pallet on the paving, preserving its fitted collision.
        origin[2] = -298
    elif name == 'furnituretable001a_static':
        origin[2] -= 18
    elif name == 'shelves':
        origin[2] -= 93
    elif name == 'trashbin01a':
        origin[2] -= 20
    elif name == 'wood_pallet_01_static' and round(origin[2]) == -153:
        origin[2] -= 21
    elif name == 'cardboard_box01' and round(origin[2]) == -103:
        origin[2] -= 61
    elif name == 'car001b_hatchback' and round(origin[2]) == -289:
        origin[2] += 14
    elif name == 'corrugated_panel_01' and round(origin[0]) == 640:
        # Extend the short overhanging section onto the adjacent roof beam.
        origin[0] += 35
    elif name == 'antenna01a':
        # The two mirrored arrays of four share their roof clearances.
        drop = {136: 80, 59: 80, 130: 122, 410: 122, 200: 50, 480: 50,
                41: 70, 514: 100, 373: 136}
        origin[2] -= drop.get(round(origin[2]), 60)
    elif name == 'furniturewashingmachine001a' and round(origin[2]) == -180:
        # This buried machine has its pivot below the displacement surface.
        origin[2] = -107
    elif name.startswith('antennaclusters'):
        origin[2] -= 60
    elif name == 'du_antenna_a':
        origin[2] -= 43
    elif name.startswith('chimneytoppipe'):
        origin[2] -= 25
    elif name == 'acunit01':
        origin[2] -= 20
    elif name == 'acvent04' and origin[2] > 0:
        origin[2] -= 32
    elif name == 'mall_tree_medium01' and origin[2] < -130:
        origin[2] -= 45
    elif name == 'tree_palm_dust01' and origin[2] < -200:
        # Outside the back boundary only a narrow strip of ground is drawn.
        if origin[1] < -1500:
            origin[0] += 43
            origin[2] -= 36
        origin[2] -= 60
    elif name in ('furniturecouch001a', 'highway_barrel001'):
        origin[2] -= 17
    elif name == 'dumpster_2':
        origin[2] += 27
