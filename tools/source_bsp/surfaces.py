"""Repeatable, tileable base colours for geometry referencing external assets."""
from zlib import crc32

import numpy as np
from PIL import Image

# Pigments in sRGB before grain, dirt and edge shading.
PALETTE = {
    "siding": "bbb8a7", "siding_blue": "758e91", "siding_gold": "c5995e",
    "roof": "935f49", "metal": "93918a", "metal_dark": "515657",
    "metal_red": "a34732", "metal_blue": "446875", "metal_green": "55715a",
    "metal_yellow": "df9d38", "metal_olive": "767653", "metal_white": "cdcbbf",
    "metal_rust": "838283", "pipe": "776c59", "steel": "a6a9a8", "barrel": "814c33",
    "tread": "64645e", "hazard": "ebae32", "grate": "655f56", "fence": "696e6c",
    "wood": "ae7e4d", "wood_dark": "825537", "wood_light": "cfa87a",
    "plywood": "c6925b", "bark": "795841", "crate": "b48a56",
    "cinder": "bfbeb1", "brick": "a77658", "stone": "b29972", "tile": "b8aa8f",
    "plaster": "d5c8aa", "plaster_red": "b06547", "plaster_blue": "8ea8a5",
    "plaster_ocher": "c09b67", "concrete": "a6a190", "floor": "9e9c94",
    "floor_warm": "b19f87", "sand": "d3b988", "asphalt": "696764", "dirt": "a9916c",
    "grass": "777743", "floor_blue": "7e9299", "water": "4f706a",
    "glass": "7ca7b2", "rubber": "343432", "black": "232424", "white": "e1e0d7",
    "leaf": "697d43", "leaf_dark": "425530", "sandbag": "ad996f",
    "tarp": "6e827a", "cloth": "b3aa91", "hesco": "b7a886",
}


def _fract(x):
    return x - np.floor(x)


def _seam(x):
    """Distance to the nearest integer, periodic about the tile boundary."""
    return np.abs(x - np.round(x))


def _bevel(distance, width, depth):
    dark = np.clip(1 - distance / width, 0, 1)
    return depth * (.52 * np.roll(dark, (1, 1), axis=(0, 1)) - dark)


def texture(kind, *, favela=False):
    """Generate one shared material at bake time, never on the client."""
    size = 512 if kind.startswith(("floor", "wood", "siding", "plywood", "sand", "tread",
                                   "dirt", "pipe", "cinder", "metal_rust")) else 256
    if favela and kind in ("siding_gold", "metal_rust", "pipe", "dirt"):
        # These minor surfaces free up space for the street artwork.
        size = 256
    rng = np.random.default_rng(crc32(kind.encode()))
    y, x = (np.indices((size, size), dtype="f") + .5) / size

    def noise(sx, sy=None):
        # Extend the lattice with neighbours from across each periodic edge
        # before interpolating. An unpadded resize would leave a visible seam.
        sy = sy or sx
        grid = np.pad(rng.standard_normal((sy, sx), dtype="f"), 2, mode="wrap")
        tile = Image.fromarray(grid).resize((size, size), Image.Resampling.BICUBIC,
                                            box=(2, 2, sx + 2, sy + 2))
        return np.asarray(tile)

    large, medium, small = noise(5), noise(21), noise(79)
    grain = rng.standard_normal(x.shape, dtype="f")
    rgb = np.empty((*x.shape, 3), dtype="f")
    rgb[:] = list(bytes.fromhex(PALETTE[kind]))
    if favela:
        pigment = {
            "wood": "b39871", "wood_dark": "725842", "wood_light": "b49572",
            "steel": "c6bfae", "metal_white": "d6cdb9", "metal_olive": "9c915f",
            "cinder": "efede7", "brick": "dfd5bd", "glass": "636362", "fence": "605a53",
            "floor_warm": "b6a991", "siding_blue": "e4d7b8", "roof": "b1b6b4",
            "asphalt": "544d45", "plaster_ocher": "c0a27b", "concrete": "a19a8d",
        }.get(kind)
        if pigment:
            rgb[:] = list(bytes.fromhex(pigment))
    shade = 5 * large + 4 * medium + 4 * small + 6 * grain
    alpha = None
    mode = "OPAQUE"

    def stain(mask, color):
        weight = np.clip(mask, 0, 1)[..., None]
        rgb[:] += (np.asarray(color, dtype="f") - rgb) * weight

    def relief(height):
        # A paired highlight and shadow survives minification better than
        # white noise. Wrap the offsets so the baked relief tiles cleanly.
        return np.roll(height, (-1, -1), axis=(0, 1)) - np.roll(height, (1, 1), axis=(0, 1))

    def bolts(u, v, cols, rows):
        distance = np.hypot(_seam(u * cols) / cols, _seam(v * rows) / rows) * size
        s = size / 256
        ring = np.clip(2.65 - distance / s, 0, 1)
        return (28 * np.roll(ring, -1, axis=0) - 56 * np.roll(ring, 1, axis=0)
                + 34 * (distance < 1.25 * s) - 15 * np.exp(-distance / (4 * s)))

    if kind.startswith("wood") or kind in ("crate", "plywood", "bark"):
        count = {"plywood": 2, "wood_dark": 4, "crate": 6}.get(kind, 8)
        u, v = y, x
        knots = np.zeros_like(x)
        for i in range(count):
            dx, dy = _seam(u - (i + .5) / count), _seam(v - rng.uniform())
            knots += np.exp(-((dx * 46)**2 + (dy * 18)**2))
        # Fibres bend around knots and grow darker toward the heartwood.
        rings = u * 83 + noise(6, 30) * .7 + 2.2 * knots + noise(3, 88) * .27
        shade += 7 * noise(8, 123) - np.cos(2 * np.pi * rings) * 7 - 43 * knots
        shade += 13 * rng.uniform(-1, 1, count).astype("f")[(u * count).astype(int)]
        if kind != "bark":
            shade += _bevel(_seam(u * count) / count, .006, 99)
            shade -= 12 * np.exp(-_seam(u * count) * 13)
            shade += bolts(u - .19 / count, v - .06, count, 2)
            shade += bolts(u + .19 / count, v + .06, count, 2)
            if kind == "crate":
                stain(np.minimum(_seam(x), _seam(y)) < .07, [114, 75, 42])
        if favela and kind.startswith("wood"):
            # Sun-bleached, splintered pallet slats. The board ends use the
            # same material as their tops, so chips span both scales.
            fibre = noise(9, 160)
            wear = np.clip(.18*medium + .32*small + .27*fibre + .23*grain + .25, 0, 1)
            stain(wear*.75, (213, 202, 172) if kind == "wood" else (139, 118, 93))
            shade += 8*fibre + 11*grain + 3*small - 29*(fibre < -1.5)
            shade -= 27*np.exp(-_seam(u*count)*6)
        if kind in ("plywood", "wood_dark", "bark"):
            rgb, shade = rgb.transpose(1, 0, 2), shade.T
    elif kind == "water":
        # Both banks of the storm drain share this opaque, static surface.
        ripples = noise(8, 35) + .32 * noise(21, 91)
        shade = 4 * large + 3 * medium + 2 * grain + 11 * relief(ripples)
        stain(np.clip(.35 * (ripples - 1.48), 0, .65), (175, 199, 204))
    elif kind == "grass":
        # Small, wind-combed patches of straw on the grassy slope. Use the
        # same footprint and texture cost as the existing 256px asphalt.
        blades = noise(190, 62)
        dry = .7 * large + .3 * medium + .24 * grain
        if favela:
            dry *= .65
        stain(.65 * dry, (157, 137, 80))
        stain(-dry * .55, (66, 81, 47))
        shade = 9 * large + 8 * medium + 11 * small + 13 * grain
        if favela:
            shade -= 3*large + 2*medium
        shade += 12 * relief(blades) + 16 * (blades > 1.25)
    elif kind in ("sand", "dirt", "asphalt"):
        # Gravel collects in shallow troughs. Give stones broad faces, a
        # chipped rim and a dark underside at two scales, not a speckle mask.
        grit = noise(size//2)
        stone = noise(size//9) + .21*small + .13*grit + .09*grain
        density = np.clip(.58 + .22*noise(12) + .11*medium, .1, 1.)
        pebbles = np.clip((stone + .58*density - 1.78)*3.8, 0, 1)
        chips = np.clip((grit + .34*small - 1.42)*3., 0, 1)
        shade = 3*large + 4*medium + 5*small + 5*grain + 4*grit
        shade += 46*relief(pebbles) + 18*relief(chips)
        shade -= 12*pebbles + 16*chips + 17*(grain < -1.95)
        shade += np.clip(24*noise(39), -27, 38)*pebbles
        if kind == "sand":
            # Fine wind-combed patches alternate with compact, smooth sand.
            ripples = 32*y + 7*x + .87*noise(4) + .34*noise(9) + .08*small
            shade += np.sin(2*np.pi*ripples)*np.clip(6 - 5*large - 3*medium, 0, 12)
            stain(density*pebbles*.7, (149, 125, 99))
            stain(np.clip(.4*noise(8, 36), 0, .35), (233, 210, 170))
        elif kind == "dirt":
            stain((medium*.46 + large*.7 - small*.33 - .54)*.52, (121, 106, 84))
            shade += 3.5*noise(8, 100)
            fissure = np.abs(noise(12) + .25*noise(47) + .05*grit)
            shade -= np.clip(1 - fissure*14, 0, 1)*np.clip(29*medium, 0, 47)
        else:
            shade += 14*chips + 6*grain + 9*grit
    elif kind in ("cinder", "brick", "stone", "tile", "concrete") or kind.startswith(("floor", "plaster")):
        layout = {"cinder": (5, 10), "brick": (7, 16), "stone": (4, 8),
                  "tile": (6, 6), "floor": (2, 2), "floor_warm": (2, 2), "floor_blue": (2, 2)}
        if favela:
            layout.update(brick=(10, 28), cinder=(7, 14))
        if kind in layout:
            cols, rows = layout[kind]
            v = y * rows
            u = x * cols + (.5 * np.floor(v) if kind in ("brick", "cinder", "stone") else 0)
            faces = rng.standard_normal((rows, cols), dtype="f")
            shade += faces[v.astype(int), u.astype(int) % cols] * (4 if rows == 2 else 8)
            joint = np.minimum(_seam(u) / cols, _seam(v) / rows) + .00065 * small
            # Broken edges expose a narrow light lip on one side of the joint.
            joint -= .0024*np.maximum(0, small + .46*grain - .67)
            if kind in ("stone", "cinder", "brick"):
                stain((.005 - joint) * 300, (155, 148, 135))
            shade += _bevel(joint, .004, 54 if kind.startswith("floor") else 72)
            shade -= (5 if kind.startswith("floor") else 11)*np.exp(-np.maximum(joint, 0)*64)
        if favela and kind == "floor_warm":
            # The plaza has a fine, sandy exposed aggregate. Bake the dark
            # seam and both lips wide enough to survive mipmapping.
            pitted = noise(155)
            edge = np.maximum(0, joint - .001*grain)
            shade += 9*small + 12*grain + 9*pitted + 8*relief(pitted)
            shade += 27*(pitted > 1.18) - 42*(pitted < -1.3)
            shade -= 104*np.exp(-edge*185) + 9*np.exp(-edge*28)
            shade += 29*np.exp(-((edge-.009)/.003)**2)
            stain(np.clip(-.10*medium - .06*large + .09*grain, 0, .21), (106, 95, 87))
        elif favela and kind in ("cinder", "brick"):
            shade += 6*grain + 5*small + 2*medium
            if kind == "cinder":
                # Painted concrete block has much softer seams than brick.
                stain(.55, (234, 229, 222))
                shade *= .38
            else:
                shade += 17*np.exp(-np.maximum(joint, 0)*99)
                shade -= 22*relief(np.clip(1-joint*240, 0, 1))
        elif favela and (kind.startswith("plaster") or kind == "concrete"):
            shade += 2*large + 2*medium + 7*grain + 5*small
            stain(np.clip(.1*noise(12, 3)+.08*medium, 0, .22), (94, 74, 53))
        shade -= 3*large + 2*medium
        cracks = noise(5) + .16*noise(17) + .06*small + .018*grain
        crack = np.clip(1 - np.abs(cracks)*13, 0, 1)*np.clip(-medium + .12, 0, 1)
        shade -= 65*crack + 15*relief(crack)
        pores = np.clip((small + .54*grain - 1.57)*2.5, 0, 1)
        shade -= 25*pores + 14*relief(pores)
        shade += 16*(grain > 1.87) - 20*(grain < -1.94)
        if kind.startswith("floor"):
            # Skids and scuffs abrade the finish in the direction of travel.
            wear = np.clip(noise(9) + .24*small + .12*grain - .41, 0, 1)
            streaks = noise(165, 19)
            shade += wear*(5*streaks - 17*(streaks < -1.67) - 3)
            stain((.10 if favela else .31)*wear, (137, 130, 118))
        else:
            # Rain leaves long, soft mineral trails on porous vertical walls.
            trails = np.clip(noise(42, 3)*.31 + .13*medium - .2, 0, .55)
            stain(.36*trails if favela else trails, (125, 104, 80))
            shade += 3*noise(81, 7)
    elif kind in ("grate", "fence"):
        if kind == "fence":
            links = 8 if favela else 12
            u, v = (x + y) * links, (x - y) * links
            gap = np.minimum(_seam(u), _seam(v))
            wire = gap < .074
            shade += 44 * (gap < .035)
        else:
            u, v = x * 12, y * 6
            wire = (_seam(u) < .14) | (_seam(v) < .068)
            shade += 34 * ((_fract(u) < .09) | (_fract(v) < .046))
        alpha, mode = wire.astype("uint8") * 255, "MASK"
        if favela and kind == "fence":
            # Thin links disappear below the mask threshold at distant mips.
            mode = "BLEND"
    elif kind == "glass":
        shade *= .45
        shade += np.clip((.13 - _seam(x + y)) * 132, 0, 17)
        alpha, mode = np.clip(92 + large * 14, 0, 255).astype("uint8"), "BLEND"
        if favela:
            alpha = (alpha*.58).astype("uint8")
    elif kind.startswith(("metal", "siding")) or kind in ("steel", "pipe", "roof", "barrel", "tread", "hazard"):
        shade = 4*large + 3*medium + 3*small + 5*grain
        if kind == "hazard":
            stain(_fract(x + y) < .5, (41, 39, 36))
        if kind == "tread":
            u, v = 16 * (x + y), 16 * (x - y)
            hump = np.minimum(np.hypot(_seam(u) * 3.5, _seam(v)),
                              np.hypot(_seam(v + .5) * 3.5, _seam(u + .5)))
            shade += _bevel(hump, .48, -86)
        if kind.startswith("siding") or kind == "roof":
            fold = _fract(x * 16)
            shade += 28*np.exp(-((fold-.21)/.076)**2) - 35*np.exp(-((fold-.52)/.102)**2)
            shade += 10*np.cos(2*np.pi*(fold-.32)) - 6
            shade += 7*noise(116, 4) - 17*np.exp(-_seam(x*2)*116)
            shade += bolts(x - .018, y - .03, 4, 2)
        if kind in ("pipe", "barrel"):
            shade += _bevel(_seam(x * 4), .065, -64)
            shade -= 18 * (_seam(x * 4) < .13)
        if kind not in ("hazard", "tread", "pipe", "barrel") and not kind.startswith("siding"):
            shade += bolts(x - .03, y - .03, 2, 4)
            shade += bolts(x + .03, y - .03, 2, 4)
        seam = np.minimum(_seam(2 * x), _seam(y))
        if kind != "hazard":
            shade += _bevel(seam, .012, 77)
        oxidation = -.08 if kind in ("metal_rust", "pipe") else 1.9 if kind == "roof" else 2.74
        if favela and kind in ("roof", "siding_blue"):
            # The millroof surface wraps the vertical water tanks. Rust
            # gathers at horizontal lap joints and streaks down the flutes.
            oxidation = 2.45
        runoff = noise(90, 6)
        rust = large + .64*medium + .41*small + .5*runoff + .16*grain
        rust += 1.88*np.exp(-seam*52)
        # Oxidation blooms from seams beneath flaking paint.
        flake = np.clip((rust - oxidation + .16)*4, 0, 1)
        stain(flake, (174, 112, 60))
        stain((rust - oxidation)*3, (115, 66, 40))
        shade += 4*runoff + 4*small - 10*np.maximum(0, rust - oxidation)
        shade -= 20*relief(flake)
        shade += 15*np.clip(noise(size//2, 12) - 1.27, 0, 1)
        if favela and kind in ("roof", "siding_blue"):
            corrugation = np.sin(2*np.pi*x*32)
            drips = noise(89, 3)
            seams = _seam(y-.22) if kind == "roof" else _seam(y*2)
            rust = (1.7*np.exp(-seams*19) + .34*large + .45*medium
                    + .33*small + .47*drips + .14*grain)
            if kind == "roof":
                rust += 1.65*np.exp(-_seam(y-.55)*18) + .32
            else:
                rust -= .12
            stain((rust-.79)*1.2, (179, 111, 63))
            stain((rust-1.31)*1.8, (121, 65, 42))
            shade += 22*corrugation + 8*drips + 6*grain + 6*small
            shade += _bevel(seams, .018, 82) - 14*np.exp(-seams*16)
    elif kind in ("sandbag", "tarp", "cloth", "hesco"):
        shade += 5 * np.sin(2 * np.pi * (x + y) * 96) + 9 * large
        shade += _bevel(_seam(x * 2), .02, 34)
        if kind == "hesco":
            mesh = np.minimum(_seam(32 * x), _seam(32 * y))
            stain(mesh < .09, (88, 83, 77))
            shade += _bevel(mesh, .13, -63)
    elif kind.startswith("leaf"):
        shade += 12 * small + 18 * medium + 7 * large
    else:
        shade *= .55
    colors = np.clip(rgb + shade[..., None], 0, 255).astype("uint8")
    image = Image.fromarray(colors)
    if alpha is not None:
        image.putalpha(Image.fromarray(alpha))
    return image, mode
