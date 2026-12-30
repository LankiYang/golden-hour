"""Project selected Source overlays and bake original, weathered paint for them."""
import re
import struct
from zlib import crc32

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from surfaces import texture

_OVERLAY = struct.Struct("<ihH64i4f12f3f3f")
_SIGNS = {
    "bombsite_a_spray": "letter_a",
    "bombsite_b": "letter_b",
    "bombsite_letter_a_spray": "plain_a",
    "bombsite_letter_b_spray": "plain_b",
    "bombsite_letter_b": "plain_b",
    "bombsite_x": "cross",
    "vertigo_sign_accessladder": "ladder",
}


# Keep the original UV extents and orientation of these embedded overlays.
_FAVELA_OVERLAYS = {
    "favela/graff_favela01", "favela/sign_favela_billboard",
    "favela/sign_sorvetes_favela", "graffiti/graffiti_throwup_11a",
    "decals/brasilflag", "decals/plaster006a",
}


def _kind(name):
    name = name.rsplit("/", 1)[-1]
    if name in _SIGNS:
        return _SIGNS[name]
    if name == "decalindustrialnumber01a":
        # Killhouse samples a constant texel from the number to mark each lane.
        return "stripe"
    number = re.fullmatch(r"decalindustrialnumber0([1-7])[bc]", name)
    if number:
        return "number_" + number[1]
    if re.fullmatch(r"bombsite_(left|right)_arrow(_spray)?", name):
        return "arrow"
    if name == "stain008":
        return "skirting"
    if "stain" in name or name in ("rubble01a", "debris_concrete001a"):
        return "grime"
    return None


def _clip(poly):
    """Clip a convex BSP face to the overlay's unit square, preserving XYZ."""
    for axis, edge, sign in ((3, 0, 1), (3, 1, -1), (4, 0, 1), (4, 1, -1)):
        distances = (poly[:, axis] - edge) * sign
        if distances.min() >= 0:
            continue
        if distances.max() <= 0:
            return None
        kept = []
        for i, distance in enumerate(distances):
            previous = distances[i - 1]
            if (previous < 0) != (distance < 0):
                t = previous / (previous - distance)
                kept.append(poly[i - 1] + t * (poly[i] - poly[i - 1]))
            if distance >= 0:
                kept.append(poly[i])
        poly = np.array(kept)
    return poly


def overlays(bsp):
    result = []
    for entry in _OVERLAY.iter_unpack(bsp.lump(45)):
        name = bsp.materials[bsp.texinfo[entry[1]][17]]
        kind = _kind(name)
        if bsp.id == "favela":
            if name in _FAVELA_OVERLAYS:
                kind = name
            elif name == "decals/bombsite_letter_a":
                kind = "plain_a"
            elif name == "concrete/roadcrosswalk_overlay_2":
                kind = "crosswalk"
            elif name.startswith("decals/hpe_plaster_decal_decay_brick_"):
                kind = "exposed_brick"
        if not kind:
            continue
        count = entry[2] & 0x3fff
        if count > 64:
            raise ValueError("Invalid overlay face count")
        # Source packs the first tangent and a handedness bit into the four
        # Z components. All selected overlays are rectangles in this basis.
        corners = np.array(entry[71:83]).reshape(4, 3)
        origin, normal = np.array(entry[83:]).reshape(2, 3)
        u = corners[:3, 2]
        v = np.cross(normal, u) * (-1 if corners[3, 2] else 1)
        start, end = corners[[0, 2], :2]
        if np.any(np.abs(end - start) < 1e-6):
            continue
        uv0, uv1 = np.array(entry[67:71]).reshape(2, 2).T
        if "left_arrow" in name:
            uv0[0], uv1[0] = uv1[0], uv0[0]
        if kind == "stripe":
            uv0, uv1 = np.zeros(2), np.ones(2)
        # Ground wear under the paint, with a few millimetres of separation.
        lift = .09 if kind in ("grime", "skirting") else .22
        pieces = []
        for face in entry[3:3 + count]:
            xyz = bsp.polygon(face)
            relative = xyz - origin
            # Some graffiti origins sit well off an angled facade. A single
            # explicitly targeted wall supplies its own depth through xyz.
            # Keep the distance check for overlays spanning multiple walls.
            single_wall = count == 1 and kind in _FAVELA_OVERLAYS
            if len(xyz) < 3 or (not single_wall and np.max(np.abs(relative @ normal)) > 6):
                continue
            local = (relative @ np.stack([u, v], axis=1) - start) / (end - start)
            poly = _clip(np.column_stack((xyz, local)))
            if poly is None:
                continue
            for j in range(1, len(poly) - 1):
                tri = poly[[0, j, j + 1]]
                a, b, c = tri[:, :3]
                area = np.cross(b - a, c - a) @ normal
                if abs(area) > 1e-4:
                    pieces.append(tri if area > 0 else tri[::-1])
        if pieces:
            points = np.concatenate(pieces)
            xyz = bsp.to_world(points[:, :3] + lift * normal)
            result.append((kind, xyz, uv0 + points[:, 3:] * (uv1 - uv0)))
    return result


# Squared-off stencils, laid out on a 128 x 256 lane marker.
_DIGITS = {
    "1": [(22, 66), (63, 30), (68, 30), (68, 236)],
    "2": [(24, 83), (24, 47), (41, 30), (87, 30), (104, 47), (104, 93),
          (24, 168), (24, 225), (114, 225)],
    "3": [(17, 30), (104, 30), (104, 64), (60, 118), (87, 118),
          (104, 135), (104, 208), (87, 225), (41, 225), (24, 208), (24, 182)],
    "4": [(112, 164), (20, 164), (20, 143), (78, 30), (88, 30), (88, 235)],
    "5": [(113, 30), (24, 30), (24, 116), (87, 116), (104, 133), (104, 208),
          (87, 225), (41, 225), (24, 208), (24, 181)],
    "6": [(104, 76), (104, 47), (87, 30), (41, 30), (24, 47), (24, 208),
          (41, 225), (87, 225), (104, 208), (104, 136), (87, 119), (24, 119)],
    "7": [(14, 30), (104, 30), (104, 59), (37, 228)],
}


def _ladder(image):
    draw = ImageDraw.Draw(image)
    white = (241, 244, 221, 255)
    draw.rounded_rectangle((4, 51, 251, 204), 6, fill=(17, 106, 71, 255), outline=white, width=4)
    draw.line((150, 54, 150, 200), fill=white, width=3)
    for y, line in ((108, "ACCESS"), (144, "LADDER")):
        draw.text((77, y), line, font=ImageFont.load_default(size=27), anchor="mm",
                  stroke_width=1, fill=white)
    for x in (197, 225):
        draw.line((x, 72, x, 184), fill=white, width=5)
    for y in range(77, 184, 18):
        draw.line((197, y, 225, y), fill=white, width=4)
    draw.ellipse((170, 78, 187, 95), fill=white)
    for path in ([(178, 98), (178, 137), (166, 173)],
                 [(178, 114), (194, 95), (206, 95)],
                 [(178, 137), (193, 126), (202, 148)]):
        draw.line(path, fill=white, width=8, joint="curve")


def decal_texture(kind):
    """RGBA texture for a projected overlay or a sign attached to a prop."""
    rng = np.random.default_rng(crc32(kind.encode()))
    if kind == "ladder":
        sign = Image.new("RGBA", (256, 256))
        _ladder(sign)
        return sign
    number = kind.startswith("number_")
    white = number or kind == "stripe"
    width, height = (128 if number else 256), (128 if kind == "arrow" else 256)

    def noise(side):
        grid = rng.standard_normal((side, side), dtype="f")
        return np.asarray(Image.fromarray(grid).resize((width, height), Image.Resampling.BICUBIC))

    y, x = np.indices((height, width), dtype="f")
    x, y = (x + .5) / width, (y + .5) / height
    grain = rng.standard_normal(x.shape, dtype="f")
    wear = noise(16) * .55 + noise(56) * .7 + grain * .6
    if kind == "crosswalk":
        # Two road overlays face each other at the bus stop, each with four
        # bars and a clear border so they meet without overlapping.
        color = (235, 231, 213)
        bars = (np.abs((x * 5 + .5) % 1 - .5) < .26) & (np.abs(x - .5) < .39)
        alpha = np.clip(205 + wear * 45 + noise(21) * 27, 0, 246)
        alpha *= bars & (np.abs(y - .5) < .32) & (wear > -1.56)
    elif kind == "exposed_brick":
        # Keep the masonry visible through ragged, pale-edged plaster chips.
        bricks, _ = texture("brick")
        radius = np.hypot((x - .5) * 2.9, (y - .51) * 3.25)
        edge = radius + .12 * noise(6) + .052 * noise(17) + .027 * wear
        image = Image.blend(bricks, Image.new("RGB", bricks.size, (191, 179, 154)), .53)
        image.putalpha(Image.fromarray(np.clip((1 - edge) * 2400, 0, 255).astype("uint8")))
        return image
    elif kind in ("grime", "skirting"):
        color = (52, 40, 27)
        if kind == "skirting":
            edge = y ** 2
        else:
            edge = np.clip(1.2 - 4.9 * ((x - .5)**2 + (y - .5)**2), 0, 1)
        alpha = edge * np.clip(54 + 46 * noise(7) + 24 * wear, 0, 175)
    else:
        color = (246, 243, 220) if white else (209, 38, 18)
        mask = Image.new("L", (width, height))
        draw = ImageDraw.Draw(mask)
        if number:
            draw.line(_DIGITS[kind[-1]], fill=255, width=23, joint="curve")
            draw.rectangle((0, 96, 127, 99), fill=0)
        elif kind == "stripe":
            draw.rectangle((10, 0, 245, 255), fill=255)
        elif kind == "arrow":
            draw.polygon([(16, 53), (180, 50), (144, 14), (164, 8), (244, 61),
                          (157, 120), (144, 107), (184, 74), (14, 78)], fill=255)
        else:
            if not kind.startswith("plain_"):
                draw.ellipse((14, 15, 242, 245), outline=255, width=13)
            if kind == "cross":
                for a, b in ((69, 189), (189, 69)):
                    draw.line((a, 67, b, 191), fill=255, width=21)
            elif kind.endswith("_a"):
                draw.line([(69, 195), (121, 60), (133, 60), (175, 195)],
                          fill=255, width=19, joint="curve")
                draw.line((77, 152, 174, 143), fill=255, width=16)
            elif kind.endswith("_b"):
                draw.line((90, 54, 88, 196), fill=255, width=19)
                draw.arc((47, 49, 179, 134), -94, 90, fill=255, width=20)
                draw.arc((40, 112, 186, 204), -94, 97, fill=255, width=19)
                for y0 in (59, 123, 194):
                    draw.line((87, y0, 119, y0), fill=255, width=18)
            else:
                raise ValueError(f"Unknown decal {kind}")
        # Break the hard stencil edge with a sparse spray halo and chips.
        body = np.asarray(mask, dtype="f")
        halo = np.asarray(mask.filter(ImageFilter.GaussianBlur(5)), dtype="f")
        alpha = (.8 * body + .2 * halo) * np.clip(.94 + wear * .13, .2, 1)
        alpha[wear < -1.63] *= .13
        if not white:
            alpha = np.maximum(alpha, halo * (grain > .9) * .85)
    pixels = np.empty((height, width, 4), dtype="uint8")
    pixels[..., :3] = np.clip(np.array(color) + wear[..., None] * 5, 0, 255)
    pixels[..., 3] = np.clip(alpha, 0, 255).astype("uint8")
    return Image.fromarray(pixels)
