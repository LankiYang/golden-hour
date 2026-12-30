"""Offline Source base-colour import. All input lookups stay inside the BSP pak."""
import re
import struct
from zlib import crc32

from PIL import Image, ImageDraw, ImageFont

from surfaces import PALETTE, texture


def _name(path):
    return path.lower().replace("\\", "/").strip("/").removeprefix("materials/").removesuffix(".vmt").removesuffix(".vtf")


def _vtf(data):
    """Read single-layer 2D VTF 7.x textures. Return None for unsupported data."""
    if len(data) < 64 or data[:4] != b"VTF\0":
        return None
    major, minor, header, w, h, flags, frames = struct.unpack_from("<IIIHHIH", data, 4)
    fmt, mips, thumb_fmt, tw, th = struct.unpack_from("<iBiBB", data, 52)
    if (major != 7 or not (0 < w <= 2048 and 0 < h <= 2048)
            or flags & 0x4000 or frames != 1 or not 1 <= mips <= 12):
        return None

    def blocks(x, y):
        return ((x + 3) // 4) * ((y + 3) // 4)

    # Legacy files store the thumbnail immediately after the header. Newer
    # ones point to the full mip chain through the high-res resource tag.
    offset = header + (blocks(tw, th) * 8 if thumb_fmt == 13 else 0)
    if minor >= 3 and len(data) >= 80:
        entries, = struct.unpack_from("<I", data, 68)
        if 80 + 8 * entries > min(header, len(data)):
            return None
        for i in range(80, 80 + entries * 8, 8):
            if data[i:i + 3] == b"\x30\0\0":
                offset, = struct.unpack_from("<I", data, i + 4)
                break
    raw = {0: "RGBA", 2: "RGB", 3: "BGR", 12: "BGRA"}
    bcn = {13: 1, 14: 2, 15: 3, 20: 1}
    if fmt not in raw and fmt not in bcn:
        return None
    # Mips run smallest to largest on disk. Retain at most 512px where a mip exists.
    for level in reversed(range(mips)):
        x, y = max(1, w >> level), max(1, h >> level)
        size = (x * y * len(raw[fmt]) if fmt in raw else
                blocks(x, y) * (8 if bcn[fmt] == 1 else 16))
        if offset + size > len(data):
            return None
        if level == 0 or max(x, y) * 2 > 512:
            pixels = data[offset:offset + size]
            if fmt in bcn:
                image = Image.frombytes("RGBA", (x, y), pixels, "bcn", (bcn[fmt],))
            else:
                mode = "RGBA" if len(raw[fmt]) == 4 else "RGB"
                image = Image.frombytes(mode, (x, y), pixels, "raw", raw[fmt])
            image.thumbnail((512, 512), Image.Resampling.LANCZOS)
            return image
        offset += size


# The minaret references two other copies of textures still present in the
# upload. Substitute plain painted panels and wire baskets for branded prints.
_BASE_ALIASES = {
    "maps/brick/ir_brick04": "models/static_fittings/ir_brick04",
    "maps/window/ir_window04": "models/static_fittings/ir_window04",
    "models/iraq/ir_hesco_basket_01": "gh/hesco",
    "models/iraq/ir_hesco_basket_02": "gh/hesco",
    "models/crash/sign/me_hair_salon": "gh/metal_red",
    "models/crash/sign/garage_sign": "gh/metal_blue",
    "models/crash/sign/me_sign_shakar": "gh/metal_yellow",
}

# This BSP carries several layers of a Source blend as material names only.
# Resolve after following its include chain. A damaged cinder wall is masonry,
# and 'blacktop' designates the roads that run through the two spawn areas.
_FAVELA_ALIASES = {
    "concrete/blacktop_ext_01": "gh/asphalt",
    "concrete/blacktop_ext_01c": "gh/asphalt",
    "concrete/blacktop_ext_03": "gh/asphalt",
    "concrete/blend_blacktop_02": "gh/asphalt",
    "dev/dev_waterbeneath2": "gh/water",
    "liquids/shack_water": "gh/water",
    "nature/mud_ext_01": "gh/dirt",
    "nature/ground_grass03": "gh/grass",
    "nature/blend_grass_grass_01": "gh/grass",
    "concrete/cinderwall02_dirty": "gh/cinder",
    "concrete/concretewall059e": "concrete/concretewall059d",
    "concrete/concrete_floor_02_blue": "gh/floor_blue",
    "cs_italy/hpe_plaster_blue_wall": "gh/plaster_blue",
    "de_mirage/base/base_mid_ver1_diffuse": "gh/plaster_blue",
    "de_mirage/plaster/de_mirage_plaster_blue1_diffuse": "gh/plaster_blue",
    "plaster/plaster_ext_15": "gh/plaster_blue",
    "plaster/plaster_ext_17": "gh/plaster_ocher",
    "plaster/plaster_ext_19": "gh/plaster_red",
    "cs_italy/plasterwall02a": "cs_italy/plasterwall01",
    "metal/metalwall017a": "gh/siding_blue",
    "wood/milflr002": "gh/wood_dark",
    "metal/offroofa": "gh/roof",
    # Whitewashed brick fills the inset walls. Exposed edges keep the
    # original clay brick variations stored in this BSP.
    "brick/brick_ext_04": "brick/brickfavela01",
    "brick/brickwall_snow01": "favela/favela_brick",
    "brick/infwllg": "brick/brickfavela01b",
    "brick/brick_ext_03": "brick/brickfavela01a",
    "models/props_foliage/urban_trees_barks01_small": "models/props_foliage/urban_trees_barks01",
    "models/props_junk/barrelfire": "gh/metal_rust",
}


# A small, shared set of surfaces for stock Source materials absent from the
# uploads. Keep architectural accents distinct, and batch similar trims.
_RULES = [
    (r"/black$|toolsblack", "black"),
    (r"hazard", "hazard"),
    (r"fence|tela", "fence"),
    (r"grate", "grate"),
    (r"glass|window|storefront", "glass"),
    (r"groundsand", "sand"),
    (r"asphalt|pi_road", "asphalt"),
    (r"ground|dirt|rockwall", "dirt"),
    (r"plywood02|housebeams|woodbeam|woodktrim", "wood_dark"),
    (r"plywood01", "wood"),
    (r"plywood", "plywood"),
    (r"woodwall|woodfloor", "wood_light"),
    (r"wood", "wood"),
    (r"trainyard04|corrugated03a", "siding"),
    (r"trainyard03|nukmetwallj|metalwall018", "siding_blue"),
    (r"corrugatedroof|milroof", "roof"),
    (r"metalwall001|metal_ext_03|nukmetwallab", "siding_gold"),
    (r"corrugat|shutter|nukmetwallf|vent", "siding"),
    (r"pipemetal|metal_ext_06", "metal_rust"),
    (r"pipeset", "pipe"),
    (r"metalfloor", "tread"),
    (r"burntsienna|wall_red", "plaster_red"),
    (r"metal_ext_10|metaldoor|metalgate|target_ct", "metal_blue"),
    (r"metalwall021|metal_ext_02|target_t", "metal_red"),
    (r"metalwall032|metal_ext_08|metal_ext_01", "metal_white"),
    (r"metalwall061|metalcombine|metal_plate|metalwall005", "metal_dark"),
    (r"metal|iron", "metal"),
    (r"cinder", "cinder"),
    (r"tile|flr", "tile"),
    (r"brick", "brick"),
    (r"stone|temple|sandcrete", "stone"),
    (r"ceiling|ceil0|sheetrock", "plaster"),
    (r"plaster|wallpaper", "plaster|plaster_ocher|plaster_blue|plaster"),
    (r"concrete.?floor|nukfloor", "floor|floor_warm"),
    (r"trim|crete", "concrete"),
    (r"door", "wood"),
]


def _surface(name):
    if name.startswith("gh/") and name[3:] in PALETTE:
        return name[3:]
    for pattern, variants in _RULES:
        if re.search(pattern, name):
            choices = variants.split("|")
            return choices[crc32(name.encode()) % len(choices)]
    return "plaster"


def _station_poster(image):
    # Only the rotated light-box island of the bus stop atlas is artwork.
    # Leave the roof, trim and glass supports on their authored UVs.
    poster = Image.new("RGB", (206, 313), "#e7e3cf")
    draw = ImageDraw.Draw(poster)
    draw.rectangle((0, 0, 90, 312), fill="#efa22c")
    for x in range(0, 91, 18):
        draw.line((x, 0, x, 312), fill="#fff7dd", width=2)
    for y in range(0, 313, 18):
        draw.line((0, y, 90, y), fill="#fff7dd", width=2)
    draw.ellipse((133, 44, 155, 66), fill="#524b40")
    draw.rectangle((135, 84, 153, 102), fill="#df8d24")
    font = ImageFont.load_default(size=13)
    for i, line in enumerate(("RIO", "DE JANEIRO", "LINHA 42")):
        draw.text((145, 158+17*i), line, fill="#3e372c", anchor="mm", font=font)
    for x in range(100, 188, 12):
        draw.ellipse((x, 285, x+6, 291), fill="#777363")
    image.paste(poster.transpose(Image.Transpose.ROTATE_270), (17, 16))


class Materials:
    def __init__(self, bsp):
        self.pak = bsp.pak
        self.favela = bsp.id == "favela"
        self.files = {entry.filename.lower().replace("\\", "/"): entry for entry in self.pak.infolist()}
        self.cache = {}
        self.aliases = {}

    @property
    def stats(self):
        count = sum(key.startswith("pak/") for key in self.cache)
        return {"embedded": count, "procedural": len(self.cache) - count}

    def _read(self, path, limit):
        entry = self.files.get("materials/" + path)
        if entry and entry.file_size <= limit:
            return self.pak.read(entry)
        return b""

    def _vmt(self, name):
        values = {}
        # Source patch VMTs frequently only override a cubemap on a stock
        # material. Retain the base name even when the include isn't present.
        for _ in range(6):
            data = self._read(name + ".vmt", 64 << 10).decode("latin1").lower()
            data = re.sub(r"//[^\n]*", "", data)
            fields = dict(re.findall(r'"?(\$basetexture|\$alphatest|\$translucent|include)"?\s+"?([^"\s}]+)', data))
            include = fields.pop("include", None)
            values = fields | values
            if not include:
                break
            name = _name(include)
        base = _name(values.get("$basetexture", name))
        base = _BASE_ALIASES.get(base, base)
        if values.get("$alphatest") == "1":
            return base, "MASK"
        return base, "BLEND" if values.get("$translucent") == "1" else "OPAQUE"

    def resolve(self, name):
        """Return a stable batch key, a shared PIL image, and glTF alphaMode."""
        name = _name(name)
        if name in self.aliases:
            return self.cache[self.aliases[name]]
        base, mode = self._vmt(name)
        if self.favela:
            base = _FAVELA_ALIASES.get(base, base)
            # The brush signs and pavement use a translucent VMT with solid
            # pixels. Draw them with depth writes to avoid sorting artifacts.
            if base in ("favela/sign_transport", "favela/sign_bar_favela",
                        "favela/sign_icecream_favela", "favela/favela_brick_floor"):
                mode = "OPAQUE"
            if base == "graffiti/graffiti_throwup_11a":
                mode = "BLEND"
        key = f"pak/{base}/{mode}"
        allowed_decal = self.favela and base in ("decals/brasilflag", "decals/plaster006a")
        if key not in self.cache and (allowed_decal or not base.startswith(("ads/", "decals/", "gh/"))):
            image = _vtf(self._read(base + ".vtf", 8 << 20))
            if image is not None:
                if self.favela and base == "models/props_street/bus_stop" and image.size == (512, 512):
                    _station_poster(image)
                if self.favela and base == "graffiti/graffiti_throwup_11a":
                    # Source DecalModulate stores neutral wall pixels at 50%
                    # grey. Approximate its contrast with glTF alpha blending.
                    values = [min(255, 2 * abs(i - 127)) for i in range(256)]
                    image.putalpha(image.convert("L").point(values))
                self.cache[key] = key, image.convert("RGB" if mode == "OPAQUE" else "RGBA"), mode
        if key not in self.cache:
            kind = _surface(base)
            key = "gh/" + kind
            if key not in self.cache:
                image, mode = texture(kind, favela=self.favela)
                self.cache[key] = key, image, mode
        self.aliases[name] = key
        return self.cache[key]
