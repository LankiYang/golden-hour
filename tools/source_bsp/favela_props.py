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
    m.box("metal_dark", (0, -6, 91), (50, 61, 5))


def replacement(model, name):
    if name.startswith('telephone_'):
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
        model.box('metal_white', (0, 0, 0), (36, 28, 23))
        model.box('metal_dark', (0, 14, 0), (32, 2, 19))
        for z in (-6, 0, 6):
            model.box('steel', (0, 16, z), (33, 3, 1))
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
        model.box('concrete', (0, 0, 12), (26, 26, 28), top=(20, 20))
        model.tube('steel', (0, 0, 154), 4, 276, n=8, top=3)
        model.box('steel', (0, 0, 282), (4, 4, 24), offset=(-48, 0))
        model.box('steel', (-84, 0, 290), (4, 4, 10), offset=(36, 0))
        model.box('metal_dark', (-85, 0, 285), (29, 14, 5))
        model.box('white', (-85, 0, 281), (20, 12, 4))
        model.cover((0, 0, 146), (8, 8, 292))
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
    if name == 'furnituretable001a_static':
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
