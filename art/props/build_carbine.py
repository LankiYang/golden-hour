"""Build the editable Solstice KR-7 hotel security prop and its runtime mesh.

Run with blender --background --python art/props/build_carbine.py.
The shape blocks are expressed in local art coordinates (right, forward, up).
The Blender scene keeps every panel and its editable bevel. The game export
consolidates these by attachment and shares one small tile of surface grain.
"""
import math
import os
import sys
import struct
import tempfile
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector, Matrix

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
from markings import markings

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'NONE'
scene.render.fps = 30
scene.name = 'SOLSTICE  /  Equipment workshop'
bpy.context.preferences.filepaths.save_version = 0
unit = 0.001
groups = {}
for key in ('Frame', 'Stock', 'Magazine', 'Muzzle', 'Optic', 'IndexPaddle'):
    collection = bpy.data.collections.new(key)
    scene.collection.children.link(collection)
    groups[key] = collection
section = 'Frame'


def grain_tile():
    # Tileable, low-amplitude coating grain. Scale varies by surface finish.
    n = 128
    random = np.random.default_rng(7163)
    fine = random.random((n, n)).astype(np.float32)
    mid = (fine + np.roll(fine, 1, 1) + np.roll(fine, 1, 0)) / 3
    height = fine * .51 + mid * .49
    dx = np.roll(height, -1, 1) - np.roll(height, 1, 1)
    dy = np.roll(height, -1, 0) - np.roll(height, 1, 0)
    rgb = np.dstack((dx*.23, dy*.23, np.ones_like(height)))
    rgb = (rgb / np.linalg.norm(rgb, axis=2, keepdims=True) + 1) * .5
    pixels = np.dstack((rgb, np.ones_like(height))).astype(np.float32)
    tile = bpy.data.images.new("Solstice | surface grain", width=n, height=n, alpha=False)
    tile.colorspace_settings.name = 'Non-Color'
    tile.pixels.foreach_set(pixels.reshape(-1))
    tile.update()
    tile.pack()
    return tile


tile = grain_tile()


def swatch(name, hex_color, metallic, roughness, grain=0):
    srgb = [int(hex_color[k:k+2], 16) / 255 for k in (0, 2, 4)]
    color = tuple(value/12.92 if value <= .04045 else ((value+.055)/1.055)**2.4 for value in srgb) + (1,)
    m = bpy.data.materials.new(name)
    m.diffuse_color = color
    m.use_nodes = True
    graph = m.node_tree
    surface = graph.nodes.get('Principled BSDF')
    surface.inputs['Base Color'].default_value = color
    surface.inputs['Metallic'].default_value = metallic
    surface.inputs['Roughness'].default_value = roughness
    if grain:
        texture = graph.nodes.new('ShaderNodeTexImage')
        texture.image = tile
        texture.location = (-450,-100)
        bump = graph.nodes.new('ShaderNodeNormalMap')
        bump.location = (-160,-80)
        bump.inputs['Strength'].default_value = grain
        graph.links.new(texture.outputs['Color'], bump.inputs['Color'])
        graph.links.new(bump.outputs['Normal'], surface.inputs['Normal'])
    return m


blue = swatch('01  /  Storm blue ceramic', '586F79', .51, .38, .42)
edge = swatch('02  /  Brushed titanium', '859396', .75, .36, .18)
carbon = swatch('03  /  Graphite enamel', '333E43', .48, .36, .37)
rubber = swatch('04  /  Soft basalt', '2A3031', .05, .72, .8)
gold = swatch('05  /  Burnished ochre', 'CA8949', .55, .36, .22)
dark = swatch('06  /  Deep blue recess', '172226', .40, .51)
ivory = swatch('07  /  Ivory print', 'E2DCC1', .12, .52)


def finish(name, vertices, faces, material, bevel=0, segments=2, smooth=False):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(unit*x for x in point) for point in vertices], [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    # Box project in art space, consistent grain across separate pieces.
    uv = mesh.uv_layers.new(name='Coating grain')
    for p in mesh.polygons:
        n = p.normal
        axis = max(range(3), key=lambda i: abs(n[i]))
        first, second = ((1,2),(0,2),(0,1))[axis]
        for loop in p.loop_indices:
            v = mesh.vertices[mesh.loops[loop].vertex_index].co
            uv.data[loop].uv = (v[first] * 17, v[second] * 17)
        p.use_smooth = smooth
    if smooth:
        mesh.set_sharp_from_angle(angle=math.radians(38))
    ob = bpy.data.objects.new(name, mesh)
    groups[section].objects.link(ob)
    mesh.materials.append(material)
    if bevel:
        b = ob.modifiers.new('Cast edge', 'BEVEL')
        b.width = bevel * unit
        b.segments = segments
        b.limit_method = 'ANGLE'
        b.angle_limit = .19
        b.harden_normals = True
        normals = ob.modifiers.new('Face-weighted normals', 'WEIGHTED_NORMAL')
        normals.keep_sharp = True
        normals.weight = 50
    return ob


def side(name, outline, width, mat, bevel=1.0, center=0, segments=2):
    """Extrude a drawn side silhouette along the lateral axis."""
    pts = [(x, y, z) for x in (center-width/2,center+width/2) for y,z in outline]
    n = len(outline)
    faces = [tuple(range(n))[::-1], tuple(range(n,2*n))]
    faces += [(i,(i+1)%n,n+(i+1)%n,n+i) for i in range(n)]
    return finish(name, pts, faces, mat, bevel, segments, True)


def loft(name, rings, mat, bevel=.65, segments=2):
    # Each section goes around its exterior. Artist-defined corner chamfers
    # survive silhouette changes and remain visible on the small runtime mesh.
    n = len(rings[0])
    faces = [tuple(reversed(range(n))), tuple(range((len(rings)-1)*n,len(rings)*n))]
    for a in range(len(rings)-1):
        for i in range(n):
            j = (i+1)%n
            faces.append((a*n+i,a*n+j,(a+1)*n+j,(a+1)*n+i))
    return finish(name, [v for ring in rings for v in ring], faces, mat, bevel, segments, True)


def section8(u, half, bottom, top, chamfer=4):
    c = min(chamfer,half*.8,(top-bottom)/3)
    return [(x,u,z) for x,z in ((-half+c,bottom),(half-c,bottom),(half,bottom+c),
        (half,top-c),(half-c,top),(-half+c,top),(-half,top-c),(-half,bottom+c))]


def shell(name, specs, mat, bevel=.65):
    return loft(name, [section8(*spec) for spec in specs], mat, bevel)


def round_ring(u, radius, z, sides=16):
    return [(radius*math.cos((i+.5)*2*math.pi/sides),u,
             z+radius*math.sin((i+.5)*2*math.pi/sides)) for i in range(sides)]


def band(name, sections, mat, sides=16, bevel=.35):
    return loft(name, [round_ring(u,r,z,sides) for u,r,z in sections], mat, bevel)


def bar(name, u1, z1, u2, z2, thick, width, mat, center=0, bevel=.55):
    length = math.hypot(u2-u1,z2-z1)
    dy,dz = -(z2-z1)*thick/(2*length),(u2-u1)*thick/(2*length)
    return side(name, [(u1+dy,z1+dz),(u2+dy,z2+dz),(u2-dy,z2-dz),
                       (u1-dy,z1-dz)], width,mat,bevel,center)


def fastener(name, x, u, z, r, face=carbon, groove=True):
    # Flush circular trim rivet with an engraved diagonal dash.
    n = 12
    s = 1 if x>0 else -1
    pts = [(u+r*math.cos(i*2*math.pi/n),z+r*math.sin(i*2*math.pi/n)) for i in range(n)]
    side(name,pts,1.05,face,.22,x)
    if groove:
        bar(name+' / slot',u-r*.48,z-r*.21,u+r*.48,z+r*.21,.65,.18,dark,
            center=x+s*.56,bevel=.06)


# Broad planes reflect the environment while inset seams break up the silhouette.
shell('Monocoque / pinched heel',
      [(-67,13,20,55,5),(-53,18,15,66,7),(72,19,15,69,6),
       (142,19,18,68,6),(170,17.5,21,63,5)],blue,1.45)
shell('Upper rail / recessed channel',
      [(-48,8.1,61,72,2),(-39,10.4,62,75,2),(157,10.3,61,75,2)],carbon,.6)
shell('Lower / stepped chassis',
      [(-36,13,0,30,5),(-10,15,-7,31,4),(77,14.8,-11,30,4),
       (96,18,-28,30,4),(145,18,-33,30,4),(163,14,-8,30,4)],carbon,1.4)
shell('Mag well / flared edge',[(95,18,-27,-20,2),(102,20,-34,-24,3),
       (147,20,-39,-28,3),(153,16,-32,-23,2)],blue,1)
for s in (-1,1):
    c=s*19.15
    side('Ceramic / stepped escutcheon',[(-43,37),(-43,44),(-30,57),(76,57),(86,51),
        (119,51),(131,43),(126,35),(-29,35)],2.6,blue,1.1,c)
    side('Panel / shadow gasket',[(-35,27),(126,27),(139,32),(141,34),(114,34),
        (105,31),(-34,31)],.8,dark,.2,s*18.8)
    side('Receiver / lower kick panel',[(81,9),(96,20),(150,20),(151,3),(145,-17),
        (102,-14)],2.6,carbon,1,s*16.8)
    # Short bronze cap makes the rear silhouette legible against dark interiors.
    side('Heel / copper inlay',[(-53,39),(-50,52),(-44,55),(-45,46),(-50,39)],
         1.25,gold,.4,s*16.6)
    for u,z,r in [(-36,39,2.55),(134,40,2.8),(93,3,2.25),(143,-15,2.1)]:
        fastener('Chassis / rivet',s*(20.55 if z>35 else 18.25),u,z,r)
    # Lower chassis badge and paired registration pips catch the side light.
    side('Chassis / channel plate',[(-26,10),(-20,17),(51,17),(51,12),(42,8),
         (-22,8)],1.05,dark,.45,s*15.15)
    side('Chassis / enamel slide',[(-19,11),(-14,14),(13,14),(16,12),(11,10)],
         1.25,edge,.38,s*15.82)
    for u in (29,37,45):
        bar('Chassis / enamel pips',u,11,u+1.9,14,.95,.6,gold,s*15.9,.1)
    side('Mag well / porcelain panel',[(103,7),(108,13),(142,13),(141,3),
         (135,-9),(106,-7)],.75,blue,.65,s*18.05)
    for k in range(3):
        bar('Mag well / recessed grip',109+k*8,-3,114+k*8,6,1.55,.55,carbon,
            s*18.55,.2)
    side('Upper / rear cuff',[(-61,29),(-60,51),(-54,61),(-46,64),
         (-44,59),(-48,54),(-49,31),(-53,25)],2,carbon,.7,s*16.7)
    for k in range(3):
        bar('Upper / cuff serration',-57.6+k*2,34,-56.6+k*2,46,1,.7,edge,
            s*17.95,.18)
# Raised asymmetric cowl over a dark, closed decorative inset on the ejection side.
side('Service cover / shadow reveal',[(6,47),(14,55),(77,55),(84,50),(78,37),
     (67,33),(13,33)],2, dark,.7,21)
side('Service cover / bevelled lip',[(9,47),(17,57),(76,57),(85,52),(81,47),
     (73,51),(21,51),(15,45)],2.3,edge,.95,22.1)
side('Service cover / stepped inner face',[(15,39),(20,47),(71,47),(77,44),
     (72,37),(64,35),(18,35)],2.2,carbon,.8,21.75)
for k in range(4):
    bar('Service cover / vents',49+k*5.4,37.3,51+k*5.4,43.6,1.1,.5,
        dark,23.1,.15)
side('Service cover / amber inspection tab',[(19,36.5),(29,36.5),(32,38.2),
     (23,38.2)],.5,gold,.1,23.12)

# Lapped fore-end: two open flank galleries and real negative spaces between
# the climbing ribs. A blue-black inset catches the silhouette through them.
shell('Fore end / inner liner',[(150,14,32,59,3),(166,15,28,62,5),
      (415,13.6,31.5,60,4),(433,12,34,57,3)],dark,.75)
shell('Fore end / faceted crown',[(144,15.4,54,66,4),(160,20,54,69,5),
      (405,20.2,55,68,5),(434,17,55,63,4)],blue,.9)
shell('Fore end / lower ridge',[(151,15.2,25,36,4),(163,19.3,23.8,36.2,4),
      (413,19,25,36.5,4),(433,15,31,41,3)],blue,.85)
for s in (-1,1):
    for k,u in enumerate((160,203,246,289,332,375,416)):
        side('Fore end / flying rib %02d'%k,[(u-8,35),(u+1,35),(u+13,55),
             (u+5,59),(u+1,57)],2.6,blue,.6,s*18.55)
    for k,u in enumerate((177,220,263,306,349,392)):
        side('Vent / inner louver %02d'%k,[(u,40),(u+10,40),(u+17,51),(u+6,51)],
             .8,carbon,.4,s*14.9)
    # Finger landing. Its staggered raised tread spans the support-hand contact.
    side('Fore end / rubber landing',[(187,27),(198,30),(299,30),(314,27),
         (303,24),(197,24)],2.2,rubber,.65,s*18.5)
    for k in range(7):
        u=202+k*14
        bar('Landing / embossed slash',u,25.35,u+2.5,28.2,1.1,.5,carbon,
            s*19.65,.18)
    for u in (164,414):
        fastener('Fore end / captive washer',s*19.85,u,60.4,2.15)
    side('Fore end / brass tally',[(366,62),(383,62),(388,65),(371,65)],1,gold,.35,s*19.7)
for i in range(16):
    u=154+i*16.8
    shell('Crown / dovetail %02d'%i,[(u,8,66,73,1.7),(u+5.6,9,66,75,1.8),
          (u+8.6,9,66,75,1.8)],carbon,.50)
for i in (0,1,2,3,4,5,6,7,8,9,10):
    u=-36+i*15.5
    shell('Deck / short rib %02d'%i,[(u,9.5,70,76.5,1.7),(u+6.1,10,70,76.5,1.7)],
          carbon,.5)
# Rear deck has an oval saddle and shallow wake-like cuts. It stays below
# the optical line and frames the mounted optic in a first-person view.
shell('Rear deck / sight saddle',[(-58,10.6,52,62,2),(-52,13,54,68.5,2.2),
      (-37,12.6,57,68.5,2.2),(-33,9.8,58,65,2)],carbon,.85)
for s in (-1,1):
    for i in range(3):
        bar('Rear saddle / notch',-52+i*4,60.5,-49+i*4,65.3,1.16,1.1,
            blue,s*12.65,.2)

# Index guard and soft grip. External grip follows the native hand pose.
side('Grip / sculpted core',[(1,5),(32,3),(35,-10),(24,-36),(11,-79),
     (10,-89),(2,-97),(-24,-96),(-30,-89),(-26,-80),(-12,-42),(-3,-16)],
     30,rubber,3.6,segments=3)
for s in (-1,1):
    side('Grip / wrap panel',[(-2,-14),(23,-13),(23,-24),(7,-78),(-1,-86),(-19,-85),
        (-19,-75),(-9,-40)],2,carbon,1.15,s*14.7)
    for k in range(6):
        z=-28-k*9
        u=(z+26)*.29
        bar('Grip / chevron A',u-4,z-1.5,u+3,z+2.3,1.8,1.1,rubber,s*15.8,.35)
        bar('Grip / chevron B',u+3,z+2.3,u+11,z-1.5,1.8,1.1,rubber,s*15.8,.35)
bar('Guard / bottom bridge',27,-39,86,-40,7.2,9,carbon,bevel=1.8)
bar('Guard / front buttress',86,-40,96,-20,7.7,10,carbon,bevel=1.7)
side('Grip / heel inset',[(-27,-88),(10,-88),(8,-97),(-23,-100),(-29,-97)],32,carbon,1.6)

# The standalone showroom asset has its own visible index paddle. The game
# uses its existing animated control and only mounts the replacement shell.
section='IndexPaddle'
side('Guard / curved index paddle',[(53,-3),(64,-3),(63,-11),(59,-16),
    (53,-22),(51,-27),(53,-30),(50,-31),(46,-28),(46,-23),(50,-16),
    (54,-10)],5.5,carbon,.95)
for s in (-1,1):
    bar('Paddle / light-catching tip',49,-26.5,51,-29,.9,.45,edge,s*2.72,.18)

# Art-defined shoulder furniture, with negative space visible from either side.
section='Stock'
band('Stock / connecting spine',[(-180,11,45),(-69,12,45),(-49,12.8,45)],carbon,16,.65)
band('Stock / receiver collar',[(-88,13.5,45),(-83.5,15.4,45),(-62,15.4,45),
     (-59,13,45)],carbon,12,.65)
band('Stock / ferrule',[(-68,15.9,45),(-65.8,15.9,45)],edge,12,.28)
for u in (-98,-93):
    band('Stock / recessed index band',[(u,12.5,45),(u+1.3,12.5,45)],dark,16,.17)
shell('Stock / comb buttress',[(-269,14.5,27,59,5),(-249,18,27,65,7),
      (-151,18,31,64,6),(-116,15,35,56,5),(-105,12.5,38,51,4)],blue,1.4)
side('Stock / underframe',[(-273,50),(-253,48),(-250,1),(-241,-17),(-147,31),
    (-121,34),(-125,20),(-236,-47),(-251,-60),(-270,-55)],24,carbon,2.6)
shell('Stock / cheek rest',[(-261,13.5,53,64,4),(-243,16,51,69,5),
      (-156,16,52,69,5),(-132,13.5,49,64,5)],rubber,1.6)
side('Stock / padded heel',[(-278,61),(-267,64),(-259,53),(-261,-48),(-252,-57),
     (-261,-65),(-278,-59),(-284,-38),(-283,43)],33,rubber,3.0,segments=3)
for s in (-1,1):
    side('Stock / long ceramic inset',[(-246,39),(-230,48),(-154,48),(-140,43),
         (-163,40),(-212,40),(-225,34),(-243,34)],1.7,carbon,.6,s*17.35)
    bar('Stock / slender bright piping',-228,47,-175,47,1.2,.6,edge,s*18.25,.2)
    fastener('Stock / heel badge',s*13.1,-256,-27,3.9,gold)
    fastener('Stock / cheek stud',s*18.6,-158,44.2,2.25)
    for k in range(5):
        u=-222+k*12
        bar('Stock / comb siping',u,54,u+5.6,62,1.0,1,rubber,s*15.85,.25)
    for k in range(3):
        u=-211+k*8
        bar('Stock / bronze identification',u,42.5,u+3.1,45.4,1.35,
            .65,gold,s*18.6,.2)
for k in range(8):
    z=-40+k*11.5
    u=-282+abs(z-7)*.038
    side('Stock / rear grip tread',[(u,z-2.5),(u+2.4,z-2.5),(u+2.4,z+2.5),
         (u-.8,z+2.5)],25,rubber,.9)

section='Magazine'
side('Magazine / crescent casing',[(99,-28),(146,-31),(152,-71),(161,-107),
     (180,-152),(176,-160),(144,-177),(135,-171),(120,-138),(107,-98),(98,-57)],
     27,carbon,2.4,segments=3)
side('Magazine / reinforced toe',[(137,-164),(175,-158),(181,-151),(186,-159),
     (182,-168),(145,-184),(136,-179)],32,rubber,1.65)
for s in (-1,1):
    side('Magazine / steel face',[(104,-49),(142,-50),(147,-75),(153,-99),
         (169,-145),(164,-152),(144,-156),(130,-129),(111,-77)],1.8,blue,1.3,s*13)
    for k in range(3):
        u=108+k*9
        side('Magazine / recessed flute',[(u,-57),(u+3.3,-58),(u+8.1,-84),(u+15,-110),
             (u+24,-135),(u+22,-140),(u+11,-111),(u+4.5,-82)],.7,carbon,.3,s*14.1)
    side('Magazine / amber band',[(133,-144),(166,-134),(169,-141),(136,-153)],
        1.45,gold,.45,s*14.4)
    for k in range(3):
        u=143+k*8
        bar('Magazine / band ticks',u,-144+(k*2),u+1.3,-141+(k*2),1.0,.35,dark,s*15.3,.12)

section='Muzzle'
band('Nose / collar',[(427,13.4,46),(433,15.5,46),(441,15.5,46),
     (444,12,46),(459,12,46)],carbon,16,.55)
band('Nose / copper seam',[(445,12.4,46),(447.2,12.4,46)],gold,20,.25)
band('Nose / front guard',[(451,11.5,46),(458,14.3,46),(475,14.3,46),(493,12,46),
     (500,11.8,46),(502,10.5,46)],carbon,12,.55)
# Closed nose face with a dark recessed insert; decorative external cap.
band('Nose / front inset',[(501.8,8.2,46),(502.25,8.1,46)],dark,18,.12)
for s in (-1,1):
    for k in range(3):
        u=460+k*6.5
        bar('Nose / fluting',u,43,u+2,50,1.9,.8,dark,s*13.85,.28)

section='Optic'
# Open optical surround for the asset viewer. The game keeps its interactive
# optic and native aiming reticle. No opaque imitation lens covers the view.
shell('Optic / quick shoe',[(52,13,76.5,85,2),(57,16,76.5,87,3),
      (106,15,76.5,87,3),(111,12,77,84,2)],carbon,.8)
shell('Optic / brick',[(56,11,83,93,2),(65,14,83,96,3),(101,13,83,95,3),
      (107,10,82,90,2)],blue,1.15)
for s in (-1,1):
    side('Optic / flared stanchion',[(73,89),(102,89),(101,119),(96,127),(84,128),
         (77,122)],4.3,carbon,1.25,s*15.4)
    side('Optic / burnished cheek',[(82,93),(97,93),(96,112),(93,118),(86,115)],
         1.15,blue,.65,s*17.5)
    fastener('Optic / small rivet',s*18.25,92,97,2,edge,False)
shell('Optic / bridge',[(82,14.3,121,127,2),(85,16.4,122,130,2.8),
      (96,16.2,121,130,2.7),(101,14.2,120,126,2)],carbon,.9)
shell('Optic / inset hood marker',[(86,3.6,129.3,130.6,.4),
      (90,3.6,129.3,130.6,.4)],gold,.22)

section='Frame'
for name, outline, ink in markings():
    for s in (-1,):
        # Local horizontal reverses on the opposite cheek so the crest and
        # lettering read naturally on both sides of the object.
        y0 = 2 if s>0 else 63
        profile = [(y0+s*x*61,38.3+y*61) for x,y in outline]
        side('Silkscreen / '+name, profile, .10, {'ivory':ivory,'gold':gold}[ink],
             bevel=0,center=s*20.54)

bpy.context.view_layer.update()
# Present a sensible initial view when opening the art file.
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type=='VIEW_3D':
            view=area.spaces.active
            view.clip_start=.001
            view.region_3d.view_distance=.98
            view.region_3d.view_location=(0,.10,-.007)
            view.region_3d.view_rotation=(Vector((0,.08,0))-Vector((-.9,.5,.34))).to_track_quat('-Z','Y')
            view.shading.color_type='MATERIAL'
            view.shading.light='STUDIO'
            view.shading.show_cavity=True
scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (.20,.20,.20)
blend = HERE/'hotel-carbine.blend'
bpy.ops.wm.save_as_mainfile(filepath=str(blend),compress=True)

def png_row(name, colors, tag):
    """Tiny indexed finish strip with exact sRGB or linear parameter bytes."""
    def chunk(kind, data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
    data = b'\x89PNG\r\n\x1a\n'
    data += chunk(b'IHDR',struct.pack('>IIBBBBB',len(colors),1,8,2,0,0,0))
    data += chunk(b'IDAT',zlib.compress(b'\0'+bytes(i for rgb in colors for i in rgb)))
    data += chunk(b'IEND',b'')
    with tempfile.TemporaryDirectory() as folder:
        path=Path(folder)/(name+'.png')
        path.write_bytes(data)
        image=bpy.data.images.load(str(path))
        image.name=name
        image.colorspace_settings.name=tag
        image.pack()
    return image


def shared_surface(materials):
    # The art file keeps seven editable finishes. A second UV set addresses
    # two seven-texel PBR strips so each attachment is a single draw call.
    colors,packed=[],[]
    for material in materials:
        p = material.node_tree.nodes.get('Principled BSDF')
        linear = list(p.inputs['Base Color'].default_value)[:3]
        encode = lambda x: round(255*(12.92*x if x<=.0031308 else 1.055*x**(1/2.4)-.055))
        colors.append(tuple(encode(x) for x in linear))
        packed.append((255,round(p.inputs['Roughness'].default_value*255),
                       round(p.inputs['Metallic'].default_value*255)))
    m = bpy.data.materials.new('Solstice / indexed PBR finishes')
    m.use_nodes=True
    tree=m.node_tree
    p=tree.nodes.get('Principled BSDF')
    coords=tree.nodes.new('ShaderNodeUVMap')
    coords.uv_map='Finish strip'
    def texture(image):
        tex=tree.nodes.new('ShaderNodeTexImage')
        tex.image=image
        tex.interpolation='Closest'
        tree.links.new(coords.outputs['UV'],tex.inputs['Vector'])
        return tex
    albedo=texture(png_row('Enamel swatches',colors,'sRGB'))
    orm=texture(png_row('Surface response',packed,'Non-Color'))
    tree.links.new(albedo.outputs['Color'],p.inputs['Base Color'])
    split=tree.nodes.new('ShaderNodeSeparateColor')
    tree.links.new(orm.outputs['Color'],split.inputs['Color'])
    tree.links.new(split.outputs['Green'],p.inputs['Roughness'])
    tree.links.new(split.outputs['Blue'],p.inputs['Metallic'])
    normal=tree.nodes.new('ShaderNodeTexImage')
    normal.image=tile
    normal_uv=tree.nodes.new('ShaderNodeUVMap')
    normal_uv.uv_map='Coating grain'
    tree.links.new(normal_uv.outputs['UV'],normal.inputs['Vector'])
    bump=tree.nodes.new('ShaderNodeNormalMap')
    bump.uv_map='Coating grain'
    bump.inputs['Strength'].default_value=.42
    tree.links.new(normal.outputs['Color'],bump.inputs['Color'])
    tree.links.new(bump.outputs['Normal'],p.inputs['Normal'])
    return m


# Flatten the evaluated workshop panels by attachment for the runtime.
runtime = bpy.data.collections.new('Runtime attachments')
scene.collection.children.link(runtime)
finishes = [blue,edge,carbon,rubber,gold,dark,ivory]
shared = shared_surface(finishes)
for collection in groups.values():
    for src in collection.objects:
        bevel=src.modifiers.get('Cast edge')
        if bevel:
            bevel.segments=2 if bevel.width>=.0012 else 1
bpy.context.view_layer.update()
deps = bpy.context.evaluated_depsgraph_get()
exports = []
for key, collection in groups.items():
    pieces = []
    for src in list(collection.objects):
        evaluated = src.evaluated_get(deps)
        mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=deps)
        index=finishes.index(src.data.materials[0])
        layer=mesh.uv_layers.new(name='Finish strip')
        for elem in layer.data:
            elem.uv=((index+.5)/len(finishes), .5)
        mesh.uv_layers.active_index=0
        mesh.materials.clear()
        mesh.materials.append(shared)
        ob = bpy.data.objects.new('runtime panel',mesh)
        runtime.objects.link(ob)
        pieces.append(ob)
    bpy.ops.object.select_all(action='DESELECT')
    for ob in pieces: ob.select_set(True)
    bpy.context.view_layer.objects.active = pieces[0]
    bpy.ops.object.join()
    out = bpy.context.object
    out.name = key
    out.data.name = key+' / merged'
    if key=='Magazine':
        pivot=Vector((0,.122,-.04))
        out.data.transform(Matrix.Translation(-pivot))
        out.location=pivot
    exports.append(out)
bpy.ops.object.select_all(action='DESELECT')
for ob in exports: ob.select_set(True)
bpy.context.view_layer.update()
output = ROOT/'assets/models/hotel-carbine.glb'
output.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(output),export_format='GLB',use_selection=True,
    export_texcoords=True, export_normals=True, export_tangents=False, export_yup=True,
    export_animations=False, export_extras=False, export_cameras=False, export_lights=False,
    export_meshopt_compression_enable=True, export_meshopt_extension='EXT_meshopt_compression')
for ob in exports:
    ob.data.calc_loop_triangles()
    print('SOLSTICE',ob.name,len(ob.data.loop_triangles),'triangles')
print('SOLSTICE_EXPORT',str(output),os.path.getsize(output))
