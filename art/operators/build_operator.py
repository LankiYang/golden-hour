"""Author the Meridian hotel response operator in Blender, in metres and facing -Y.

Run with blender -b -P art/operators/build_operator.py from any working directory.
The source blend retains separate named construction pieces and the export has a
single weighted render mesh. Team swatches are intentionally independent.
"""
from pathlib import Path
import math
import sys

import bpy
from mathutils import Vector
from math import pi, sin, cos

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))
sys.dont_write_bytecode = True
from motion import animate

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = "METRIC"
scene.render.fps = 24
scene.world = bpy.data.worlds.new("Atelier neutral")
scene.world.color = (.25, .25, .25)
V = Vector

# All authored swatches use sRGB values. glTF expects linear baseColorFactor.
def linear(v):
    v = v / 255.0
    return v / 12.92 if v < .04045 else ((v + .055) / 1.055) ** 2.4

def material(name, hexcolor, roughness, metallic=0):
    rgb = bytes.fromhex(hexcolor)
    color = [linear(c) for c in rgb] + [1]
    m = bpy.data.materials.new(name)
    m.diffuse_color = color
    m.use_nodes = True
    p = m.node_tree.nodes.get("Principled BSDF")
    p.inputs["Base Color"].default_value = color
    p.inputs["Roughness"].default_value = roughness
    p.inputs["Metallic"].default_value = metallic
    return m

fabric = material("TeamFabric", "557889", .88)
shell = material("TeamShell", "6D8996", .47, .16)
accent = material("TeamAccent", "9ED9CF", .36, .2)
web = material("Charcoal webbing", "323C40", .86)
shadow = material("Midnight softshell", "33464C", .91)
plate = material("Graphite ceramic", "39484C", .40, .20)
rim = material("Pewter edge", "828D89", .43, .48)
gold = material("Brushed champagne hardware", "BEA477", .36, .63)
lens = material("Petrol polarized glass", "174D59", .17, .48)
light = material("Ivory identification", "E0D9BC", .57, .10)
# Bone weighting: each vertex may map to 1-2 joints. The low resolution rings
# across joint transitions interpolate the weighting of the underlying garment.
objects = []
bone_data = {}
def bone(name, head, tail, parent=None):
    bone_data[name] = (V(head), V(tail), parent)

bone("root", (0,0,0),(0,0,.14))
bone("pelvis",(0,0,.88),(0,0,1.15),"root")
bone("chest",(0,0,1.15),(0,-.018,1.49),"pelvis")
bone("neck",(0,-.018,1.49),(0,-.027,1.56),"chest")
bone("head",(0,-.027,1.56),(0,-.027,1.79),"neck")
for side, sign in [("L",1),("R",-1)]:
    shoulder=(sign*.205,-.008,1.449)
    elbow=(sign*(.256 if sign>0 else .267),-.155 if sign>0 else -.098,1.204 if sign>0 else 1.178)
    wrist=(.078,-.446,1.237) if sign>0 else (-.102,-.226,1.242)
    hand=(.062,-.490,1.255) if sign>0 else (-.075,-.255,1.245)
    hip=(sign*.114,.012,.917)
    knee=(sign*.129,-.031+sign*.013,.516)
    ankle=(sign*.137,.020+sign*.040,.117)
    toe=(sign*.143,-.137+sign*.04,.061)
    for name,a,b,par in [
        ("UpperArm",shoulder,elbow,"chest"),("Forearm",elbow,wrist,"UpperArm."+side),
        ("Hand",wrist,hand,"Forearm."+side),("Thigh",hip,knee,"pelvis"),
        ("Shin",knee,ankle,"Thigh."+side),("Foot",ankle,toe,"Shin."+side)]:
        bone(name+"."+side,a,b,par)
bone("WeaponSocket",(-.075,-.255,1.245),(-.075,-.315,1.245),"Hand.R")

def normalized(groups):
    return {k:v for k, v in groups.items() if v>.00001}

def mesh(name, coords, faces, mat, weights, smooth=()):
    geo=bpy.data.meshes.new(name)
    geo.from_pydata(coords,[],faces)
    geo.materials.append(mat)
    geo.update()
    obj=bpy.data.objects.new(name,geo)
    scene.collection.objects.link(obj)
    if smooth is True:
        for p in geo.polygons: p.use_smooth=True
    elif smooth:
        for i in smooth: geo.polygons[i].use_smooth=True
    if isinstance(weights,str):
        g=obj.vertex_groups.new(name=weights)
        g.add(list(range(len(coords))),1,"REPLACE")
    else:
        groups={}
        for idx,d in enumerate(weights):
            if isinstance(d,str): d={d:1}
            for n,w in normalized(d).items():
                if n not in groups: groups[n]=obj.vertex_groups.new(name=n)
                groups[n].add([idx],w,"REPLACE")
    objects.append(obj)
    return obj

def closed_rings(name,rings,mat,weights,smooth=True):
    # Input rings are CCW viewed from +Z (or looking back along the loft).
    n=len(rings[0]); count=len(rings)
    coords=[v for ring in rings for v in ring]
    faces=[tuple(reversed(range(n)))]
    for j in range(count-1):
        for i in range(n):
            a=j*n+i
            faces.append((a,j*n+(i+1)%n,(j+1)*n+(i+1)%n,a+n))
    faces.append(tuple(range((count-1)*n,count*n)))
    if isinstance(weights,list) and len(weights)==count:
        weights=[w for w in weights for _ in range(n)]
    return mesh(name,coords,faces,mat,weights,range(1,len(faces)-1) if smooth else ())

def body(name, profile, mat, weight, n=18,power=1,facets=0):
    # Section values are z, width radius, depth radius, center y, optional center x.
    rings=[]
    for i,row in enumerate(profile):
        z,w,d,cy,*rest=row; cx=rest[0] if rest else 0
        ring=[]
        for j in range(n):
            t=2*pi*j/n
            ss=math.copysign(abs(sin(t))**power,sin(t))
            cc=math.copysign(abs(cos(t))**power,cos(t))
            fold=1+facets*cos(5*t+.55*i)*cos(.92*i)
            ring.append((cx+w*ss*fold,cy-d*cc*fold,z))
        rings.append(ring)
    return closed_rings(name,rings,mat,weight)

def strip(name,points,width,depth,material,weights):
    # Sewn flat tape whose width follows a caller-defined 3-D vector.
    pts=[V(p) for p in points]; wide=V(width)
    rings=[]
    for i,p in enumerate(pts):
        axis=(pts[min(i+1,len(pts)-1)]-pts[max(0,i-1)]).normalized()
        transverse=(wide-wide.dot(axis)*axis).normalized()*wide.length/2
        normal=axis.cross(transverse).normalized()*depth/2
        rings.append([p-transverse-normal,p+transverse-normal,p+transverse+normal,p-transverse+normal])
    return closed_rings(name,rings,material,weights,False)

def piping(name,points,r,mat,weights,n=6):
    pts=list(map(V,points)); rings=[]
    for i,p in enumerate(pts):
        axis=(pts[min(i+1,len(pts)-1)]-pts[max(0,i-1)]).normalized()
        ref=V((0,0,1)) if abs(axis.z)<.83 else V((1,0,0))
        a=axis.cross(ref).normalized()*r
        b=axis.cross(a).normalized()*r
        rings.append([p+a*cos(2*pi*j/n)+b*sin(2*pi*j/n) for j in range(n)])
    return closed_rings(name,rings,mat,weights)

def panel(name,outline,depth_vector,mat,weight,bevel=.10):
    # Outline lies on the visible surface, extrusion goes towards cloth.
    # Autoset winding for consistent backface culling on each body side.
    pts=list(map(V,outline)); dv=V(depth_vector)
    normal=(pts[1]-pts[0]).cross(pts[2]-pts[1])
    if normal.dot(dv)>0: pts.reverse()
    c=sum(pts,V((0,0,0)))/len(pts)
    sections=[[c+(p-c)*(1-bevel)+dv for p in pts],
              [p+dv*.70 for p in pts],[p+dv*.25 for p in pts],
              [c+(p-c)*(1-bevel) for p in pts]]
    return closed_rings(name,sections,mat,weight,False)

def front(name,coords,y,depth,mat,weight,bevel=.11):
    return panel(name,[(x,y,z) for x,z in coords],(0,depth,0),mat,weight,bevel)
def rect(name,x,y,z,w,h,depth,mat,weight,cut=.13,back=False):
    a=w/2;b=h/2;c=min(w,h)*cut
    xy=[(-a+c,-b),(a-c,-b),(a,-b+c),(a,b-c),(a-c,b),(-a+c,b),(-a,b-c),(-a,-b+c)]
    return front(name,[(x+i,z+j) for i,j in xy],y,-abs(depth) if back else abs(depth),mat,weight)
def side_plate(name,s,x,y,z,w,h,thickness,mat,owner,slant=0):
    points=[(-.42,-.5),(.35,-.5),(.50,-.29),(.50,.27),(.32,.5),(-.30,.5),(-.50,.27),(-.5,-.26)]
    return panel(name,[(x+s*slant*j,y+i*w,z+j*h) for i,j in points],(-s*thickness,0,0),mat,owner)
def ellipsoid(name,center,scale,mat,weight,n=14,rings=8):
    x,y,z=center; w,d,h=scale
    return body(name,[(z+h*sin(-pi/2+(j+.04)*pi/(rings+.08)),w*cos(-pi/2+(j+.04)*pi/(rings+.08)),d*cos(-pi/2+(j+.04)*pi/(rings+.08)),y,x) for j in range(rings+1)],mat,weight,n)
def sleeve(name,bn,levels,mat,n=14,fold=0):
    a,t,_=bone_data[bn]; axis=(t-a).normalized()
    right=V((1,0,0)); right=(right-axis*axis.dot(right)).normalized()
    around=axis.cross(right)
    rings=[]; weights=[]
    for i,(u,w,d,*rest) in enumerate(levels):
        c=a+(t-a)*u; wr=rest[0] if rest else bn
        ring=[]
        for j in range(n):
            ang=j*2*pi/n
            g=1+fold*sin(3*ang+1.75*i)*cos(i*.6)
            ring.append(c+right*(w*g*cos(ang))+around*(d*g*sin(ang)))
        rings.append(ring); weights.append(wr)
    return closed_rings(name,rings,mat,weights)

def chevron(name,x,y,z,size,mat,owner,back=False):
    # Hotel wayfinding motif, laid in enamel like the lobby's architectural details.
    q=[(-1,.65),(0,-.17),(1,.65),(1,.23),(0,-.58),(-1,.23)]
    return front(name,[(x+a*size,z+b*size) for a,b in q],y,-.003 if back else .003,mat,owner,.035)

# Soft layers under the carrier. Separated hems and gathered cloth read from
# medium distance; the waist remains deformable during the locomotion cycles.
body("01 | quilted undersuit",[(.824,.147,.090,.017),(.855,.178,.108,.019),(.94,.180,.114,.016),
 (1.007,.169,.108,.018),(1.054,.164,.101,.015),(1.086,.172,.104,.011),(1.11,.162,.094,.009),
 (1.16,.176,.109,.004),(1.25,.198,.122,-.002),(1.34,.210,.130,-.005),(1.418,.229,.116,-.012),
 (1.449,.203,.101,-.014),(1.493,.084,.079,-.019)],fabric,
 ["pelvis"]*7+[{"pelvis":.55,"chest":.45}]+["chest"]*5,n=22,power=.93,facets=.028)
body("02 | standing rib knit collar",[(1.454,.097,.080,-.022),(1.472,.095,.080,-.025),
 (1.480,.093,.082,-.026),(1.508,.082,.076,-.025),(1.531,.072,.069,-.025)],shadow,["chest","chest","chest","neck","neck"])
body("03 | high neck seal",[(1.49,.066,.071,-.025),(1.525,.073,.078,-.027),(1.566,.08,.082,-.028),(1.583,.067,.068,-.027)],web,["neck","neck","head","head"])
body("04 | pleated waist sash",[(.951,.179,.116,.016),(.968,.183,.119,.016),(.979,.184,.121,.016),
 (1.011,.179,.119,.014),(1.026,.179,.113,.015)],web,"pelvis",n=24,power=.78)
rect("05 | cast belt closure",0,-.112,.992,.087,.043,.016,rim,"pelvis")
rect("06 | belt lock enamel",0,-.119,.992,.054,.023,.009,plate,"pelvis")
for s in [-1,1]:
    strip("Sash keeper",[(s*.120,-.085,.968),(s*.123,-.089,1.019)],(.015,0,0),.008,shadow,"pelvis")

# Carrier: body-wrapped shell, anatomically tapered front plates, side seams,
# collar binding, shoulder yokes and contrasting stitched borders.
body("07 | contoured carrier",[(1.075,.164,.114,.008),(1.099,.180,.128,.006),
 (1.17,.193,.134,.001),(1.267,.205,.142,-.005),(1.335,.209,.144,-.006),
 (1.391,.190,.135,-.011),(1.427,.165,.121,-.014),(1.448,.125,.104,-.012)],
 plate,["pelvis",{"pelvis":.65,"chest":.35},{"pelvis":.15,"chest":.85}]+["chest"]*5,n=22,power=.78)
front("08 | sternum ceramic bezel",[(-.152,1.263),(-.176,1.344),(-.128,1.416),(-.073,1.439),
 (.073,1.439),(.128,1.416),(.176,1.344),(.152,1.263),(.081,1.232),(-.081,1.232)],-.149,.029,web,"chest",.09)
for s in [-1,1]:
    front("09 | sculpted chest wing",[(s*x,z) for x,z in [(.010,1.260),(.081,1.246),(.144,1.274),(.164,1.343),
     (.125,1.402),(.074,1.426),(.014,1.415)]],-.161,.027,shell,"chest",.12)
    strip("Chest wing inlay",[(s*.017,-.161,1.274),(s*.080,-.162,1.257),(s*.137,-.161,1.282)],
     (.001,0,.006),.003,accent,"chest")
    strip("Load yoke",[(s*.135,-.128,1.367),(s*.135,-.113,1.424),(s*.127,-.080,1.451),
     (s*.121,-.018,1.474),(s*.120,.042,1.460),(s*.126,.094,1.428),(s*.14,.116,1.362)],
     (.048,0,0),.011,web,"chest")
    strip("Yoke woven stripe",[(s*.129,-.12,1.421),(s*.126,-.077,1.459),(s*.12,-.015,1.481),(s*.119,.046,1.467)],
     (.009,0,0),.004,light,"chest")
    rect("Quick adjuster",s*.135,-.135,1.404,.043,.024,.014,gold,"chest",.18)
    for j in range(3):
        z=1.115+j*.043
        points=[(s*.152,-.108,z),(s*.183,-.074,z+.002),(s*.195,-.020,z+.005),
                (s*.194,.033,z+.005),(s*.180,.084,z+.002),(s*.149,.111,z)]
        strip("Flank elastic binding",points,(0,0,.017),.006,web,"chest")
chevron("10 | collar badge",-.057,-.167,1.360,.027,gold,"chest")
chevron("11 | collar badge echo",-.057,-.167,1.344,.021,light,"chest")
for j in range(3):
    rect("Division service marks",.064+j*.012,-.166,1.353,.007,.021-.003*j,.003,light,"chest",.1)
# Three overlapping pouches with lifted flaps, edge binding and buckle tabs.
for i,x in enumerate([-.102,0,.102]):
    y=-.151 + (.010 if i!=1 else 0); z=1.173+(i==0)*.009
    rect("12 | field pocket body",x,y,z,.094,.139,.035,fabric,"chest",.13)
    rect("13 | tailored pocket lid",x,y-.012,z+.034,.097,.059,.021,shell,"chest",.18)
    rect("14 | press-stud tab",x,y-.017,z+.009,.020,.038,.010,web,"chest")
    rect("15 | press-stud face",x,y-.023,z+.007,.011,.013,.008,gold,"chest")
    strip("Pocket lower welting",[(x-.032,y-.003,z-.051),(x,y-.005,z-.056),(x+.032,y-.003,z-.051)],(0,0,.005),.003,web,"chest")
# Back hydration case with pronounced inverted arch, stamped seams and handles.
rect("16 | rear panel spacer",0,.153,1.269,.306,.302,.044,web,"chest",.16,True)
rect("17 | compact shell pack",0,.184,1.286,.276,.289,.057,shell,"chest",.19,True)
rect("18 | rear service flap",0,.192,1.317,.226,.132,.024,plate,"chest",.18,True)
chevron("19 | dorsal enamel crest",0,.195,1.33,.050,accent,"chest",True)
chevron("20 | dorsal enamel line",0,.195,1.307,.036,rim,"chest",True)
strip("Pack lift loop",[(-.061,.145,1.409),(-.047,.133,1.466),(0,.130,1.475),(.047,.133,1.466),(.061,.145,1.409)],
 (0,.018,0),.012,web,"chest")
for s in [-1,1]:
    strip("Pack harness binding",[(s*.111,.172,1.395),(s*.120,.185,1.353),(s*.118,.184,1.225),(s*.10,.172,1.166)],
     (.014,0,0),.008,web,"chest")
    rect("Pack rear keeper",s*.113,.190,1.252,.026,.019,.009,gold,"chest",.15,True)
    for i in range(2):
        rect("Pack fold",s*.053,.187,1.207+i*.021,.084,.008,.006,web,"chest",.15,True)

# Headgear: forward visor sits within the helmet, with stepped cheek geometry
# and side-returning glazing. Highlights are narrow enamel edges, not an emissive
# face, so the operator remains grounded in the hotel's lighting.
body("21 | hood and balaclava",[(1.514,.071,.073,-.025),(1.539,.078,.084,-.030),
 (1.575,.087,.092,-.034),(1.623,.096,.098,-.030),(1.670,.102,.101,-.025),
 (1.716,.098,.101,-.018),(1.747,.080,.082,-.014),(1.766,.044,.055,-.016)],shadow,"head",n=24,power=.91)
helm=[(1.637,.108,.106,-.010),(1.658,.115,.113,-.013),(1.689,.117,.120,-.017),
      (1.726,.115,.119,-.016),(1.753,.104,.111,-.016),(1.779,.081,.091,-.015),
      (1.797,.053,.059,-.013),(1.804,.015,.022,-.013)]
body("22 | swept ballistic crown",helm,shell,"head",n=24,power=.94)
# A molded central spine gives the crown a directional silhouette in plan view.
panel("23 | helmet crown keel",[(-.028,-.114,1.746),(-.022,-.085,1.779),(-.019,-.031,1.806),
 (-.020,.025,1.801),(-.023,.065,1.773),(.023,.065,1.773),(.020,.025,1.801),(.019,-.031,1.806),
 (.022,-.085,1.779),(.028,-.114,1.746)],(0,0,-.005),plate,"head",.07)

def visor_band(name,angles,radii,center_y,top,bottom,depth,mat):
    rings=[]
    for a in angles:
        f=abs(a)/max(angles); x=radii[0]*sin(a); y=center_y-radii[1]*cos(a)
        upper=top(f); lower=bottom(f)
        nx=sin(a)*depth;ny=-cos(a)*depth
        rings.append([(x-nx,y-ny,lower+.002),(x,y,lower),(x,y,upper),(x-nx,y-ny,upper-.002)])
    # At the front the sweep points towards +X; sides run around that axis.
    return closed_rings(name,[ring[::-1] for ring in rings],mat,"head",False)
angles=[math.radians(a) for a in [-87,-73,-59,-43,-28,-12,0,12,28,43,59,73,87]]
visor_band("24 | wraparound visor gasket",angles,(.114,.134),-.021,
 lambda f:1.701-.025*f**1.58,lambda f:1.613+.024*f,.010,web)
visor_band("25 | faceted lens",angles,(.115,.137),-.020,
 lambda f:1.687-.019*f**1.58,lambda f:1.627+.018*f,.006,lens)
visor_band("26 | milled brow edge",angles,(.117,.140),-.019,
 lambda f:1.710-.035*f**1.5,lambda f:1.694-.033*f**1.5,.010,plate)
visor_band("27 | visor seal piping",angles,(.117,.140),-.020,
 lambda f:1.696-.031*f**1.55,lambda f:1.693-.031*f**1.55,.004,gold)
# Small peripheral foil ticks follow the glazing, leaving the center visually calm.
for s in [-1,1]:
    for z in [1.65,1.656]:
        pts=[(s*.075,-.126,z),(s*.088,-.109,z+.002),(s*.096,-.094,z+.003)]
        piping("Sight glass peripheral etch",pts,.00135,rim,"head",5)
    # top shell graphics follow each side of the swept shell.
    strip("Helmet directional ivory inlay",[(s*.075,-.094,1.747),(s*.080,-.040,1.776),
         (s*.081,.017,1.772),(s*.073,.065,1.742)],(.006,0,0),.0025,light,"head")
    side_plate("28 | ear cup isolator",s,s*.123,-.008,1.647,.101,.122,.027,web,"head")
    side_plate("29 | ear cup ceramic",s,s*.131,-.013,1.646,.079,.094,.012,shell,"head")
    side_plate("Ear cover enamel",s,s*.134,-.014,1.645,.049,.058,.005,plate,"head")
    for j in range(3):
        piping("Ear vent slit",[(s*.135,-.027,1.630+j*.010),(s*.135,-.002,1.635+j*.010)],.0018,rim,"head",5)
    # Mandible sides set the cranial silhouette; the front mask is carried by
    # flexible hood underneath and is independent from the visor.
    panel("30 | angular mandible",[(s*.111,-.044,1.624),(s*.096,-.082,1.640),
       (s*.078,-.123,1.627),(s*.058,-.137,1.601),(s*.029,-.121,1.555),
       (s*.066,-.081,1.555),(s*.097,-.047,1.580)],(-s*.015,.003,0),shell,"head",.14)
    piping("Jaw gasket",[(s*.096,-.085,1.640),(s*.078,-.129,1.630),(s*.056,-.142,1.602),
          (s*.032,-.131,1.570)],.0025,web,"head")
front("31 | mask front shield",[(-.060,1.615),(-.038,1.625),(.038,1.625),(.060,1.615),
 (.043,1.572),(.020,1.557),(-.020,1.557),(-.043,1.572)],-.139,.019,plate,"head",.18)
for i in range(3):
    w=.070-i*.012
    rect("Breather grille",0,-.1405,1.602-i*.010,w,.004,.003,web,"head",.22)
for s in [-1,1]:
    rect("Hinge mark",s*.043,-.14,1.608,.005,.010,.003,gold,"head")
chevron("Helmet front insignia",0,-.142,1.713,.013,light,"head")
# Rear rim and nape panels keep the back as intentionally finished as the face.
rect("32 | nape armor",0,.106,1.658,.128,.063,.021,plate,"head",.18,True)
rect("Nape reflective tape",0,.109,1.667,.080,.010,.004,accent,"head",.15,True)

# Joints and layered extremities. Deliberately asymmetrical boot placement and
# pockets, over-fabric segmented pads and gussets keep the stance human.
for s,side in [(1,"L"),(-1,"R")]:
    upper="UpperArm."+side; fore="Forearm."+side; hand="Hand."+side
    thigh="Thigh."+side; shin="Shin."+side; foot="Foot."+side
    weight_shoulder={"chest":.27,upper:.73}; weight_elbow={upper:.47,fore:.53}
    sleeve("33 | shaped jacket sleeve "+side,upper,[
        (-.10,.069,.066,weight_shoulder),(.03,.084,.085,weight_shoulder),(.17,.092,.086),
        (.30,.085,.081),(.43,.077,.072),(.56,.076,.071),(.60,.079,.072),
        (.68,.072,.067),(.77,.069,.066),(.85,.074,.064),(.90,.063,.059),
        (1.00,.059,.057,weight_elbow),(1.07,.050,.052,weight_elbow)],fabric,n=16,fold=.035)
    shoulder=bone_data[upper][0]; elbow=bone_data[fore][0]; wrist=bone_data[hand][0]
    sy=shoulder.y-.030
    side_plate("34 | contoured shoulder base "+side,s,s*.278,sy,1.411,.165,.170,.041,web,upper,.025)
    side_plate("35 | floating deltoid plate "+side,s,s*.287,sy,1.421,.153,.139,.033,shell,upper,.023)
    side_plate("36 | shoulder team enamel "+side,s,s*.290,sy+.002,1.438,.113,.051,.008,accent,upper,.025)
    # Front shoulder seam and under-sleeve band.
    sleeve("37 | sleeve band "+side,upper,[(.485,.081,.075),(.512,.082,.076),(.558,.081,.075)],web,n=16)
    sleeve("38 | sleeve identification tape "+side,upper,[(.520,.083,.077),(.537,.083,.077)],light,n=16)
    sleeve("39 | gathered forearm "+side,fore,[(-.055,.055,.051,weight_elbow),(.00,.062,.062,weight_elbow),
        (.12,.066,.063),(.22,.059,.059),(.30,.065,.064),(.41,.059,.060),(.49,.061,.059),
        (.64,.052,.053),(.75,.048,.048),(.88,.041,.042),(.95,.045,.046),(1.02,.039,.039)],fabric,n=16,fold=.06)
    side_plate("40 | elbow cup "+side,s,elbow.x+s*.058,elbow.y,elbow.z+.008,.103,.109,.023,plate,fore)
    sleeve("41 | vambrace soft inner "+side,fore,[(.37,.060,.062),(.42,.065,.067),(.64,.058,.061),
        (.73,.055,.056),(.81,.050,.054)],plate,n=12)
    for a,b,m in [(.44,.48,web),(.71,.75,web),(.685,.701,accent)]:
        sleeve("Vambrace keeper "+side,fore,[(a,.067-(a-.44)*.043,.067-(a-.44)*.032),
              (b,.067-(b-.44)*.043,.067-(b-.44)*.032)],m,n=14)
    sleeve("42 | wrist glove gaiter "+side,fore,[(.885,.046,.046),(.923,.047,.047),(1.025,.043,.043)],shadow,n=16)
    # Compact cupped hands: independent knuckle ridges and bent padded fingers
    # wrap each grip, while the thumb emerges from the inward edge of the palm.
    a,b,_=bone_data[hand]; mid=(a+b)*.5
    ellipsoid("43 | glove palm "+side,mid,(.046,.047,.043),web,hand,n=16)
    for j in range(4):
        offset=(j-1.5)*.0142
        # Right palm is nearer the upright grip, left hand supports the fore-end.
        if s<0:
            pts=[(b.x-.023,b.y+.012,b.z+.028+offset),(b.x-.029,b.y-.014,b.z+.027+offset),
                 (b.x-.019,b.y-.032,b.z+.019+offset),(b.x+.003,b.y-.035,b.z+.011+offset)]
        else:
            pts=[(b.x+.020,b.y+.008+offset,b.z+.001),(b.x+.022,b.y+.001+offset,b.z+.030),
                 (b.x+.007,b.y-.003+offset,b.z+.044),(b.x-.012,b.y-.005+offset,b.z+.043)]
        piping("44 | padded glove digit "+side,pts,.0095,shadow,hand,n=7)
        ellipsoid("Knuckle insert "+side,pts[1],(.008,.009,.009),plate,hand,n=8,rings=4)
    p=(b.x-s*.024,b.y+.009,b.z+.014)
    piping("45 | opposed glove thumb "+side,[p,(p[0]-s*.012,p[1]-.018,p[2]+.012),
      (p[0]-s*.009,p[1]-.031,p[2]+.003)],.012,web,hand,n=8)

    boundary={thigh:.45,shin:.55}
    sleeve("46 | articulated trouser thigh "+side,thigh,[(-.13,.088,.096,{"pelvis":.68,thigh:.32}),
      (-.025,.105,.116,{"pelvis":.3,thigh:.7}),(.09,.109,.116),(.24,.106,.104),
      (.37,.099,.101),(.46,.094,.101),(.55,.093,.091),(.68,.082,.084),
      (.75,.087,.085),(.82,.080,.079),(.90,.080,.078),(.98,.074,.070,boundary),
      (1.04,.068,.069,boundary)],shadow,n=18,fold=.048)
    sleeve("47 | articulated trouser shin "+side,shin,[
       (-.07,.067,.067,boundary),(.01,.076,.073,boundary),(.09,.073,.076),
       (.15,.083,.082),(.23,.079,.083),(.30,.081,.085),(.42,.074,.077),
       (.55,.065,.072),(.64,.067,.072),(.72,.059,.061),(.76,.064,.064),
       (.83,.058,.060),(.92,.054,.061),(1.04,.047,.053)],shadow,n=16,fold=.052)
    # Tailored side inserts taper down to the knee.
    hip,knee,_=bone_data[thigh]
    side_plate("48 | bellows cargo pocket "+side,s,s*.223,-.004,.766,.128,.175,.038,fabric,thigh,-.014)
    side_plate("49 | cargo pocket flap "+side,s,s*.230,-.003,.815,.135,.073,.017,shell,thigh,-.012)
    side_plate("Cargo pocket tab "+side,s,s*.231,-.010,.782,.018,.041,.012,web,thigh)
    side_plate("Cargo pocket tab clasp "+side,s,s*.235,-.009,.780,.013,.012,.006,gold,thigh)
    sleeve("50 | thigh pocket retainer "+side,thigh,[(.539,.094,.096),(.587,.093,.094)],web,n=16)
    # The moulded knee pad is offset from the cloth and follows the shin as it flexes.
    kx,ky,kz=knee
    shape=[(-.052,-.075),(.029,-.082),(.060,-.057),(.068,.032),(.044,.072),
           (-.039,.075),(-.065,.045),(-.070,-.040)]
    front("51 | knee neoprene surround "+side,[(kx+x, kz+z) for x,z in shape],ky-.087,.027,web,shin,.12)
    front("52 | formed knee cup "+side,[(kx+x*.85,kz+z*.86) for x,z in shape],ky-.097,.025,shell,shin,.21)
    for i in [-1,0,1]:
        rect("Knee relief",kx,ky-.100,kz+i*.017,.076-abs(i)*.009,.005,.004,plate,shin)
    for i,(u,r) in enumerate([(.18,.084),(.40,.078)]):
        sleeve("Knee keeper "+side,shin,[(u,r,r+.003),(u+.035,r-.001,r+.002)],web,n=16)
    # Lace-up boot: heel counter, separate outsole and toe welt, tongue and eyelets.
    ax,ay,az=bone_data[foot][0]
    body("53 | welted boot sole "+side,[(.013,.065,.139,ay-.054,ax),(.019,.073,.146,ay-.057,ax),
      (.039,.075,.150,ay-.056,ax),(.050,.071,.146,ay-.056,ax)],plate,foot,n=20,power=.65)
    body("54 | fitted leather boot "+side,[(.043,.070,.142,ay-.056,ax),(.056,.071,.145,ay-.057,ax),
      (.072,.072,.138,ay-.055,ax),(.090,.068,.125,ay-.047,ax),(.110,.063,.103,ay-.030,ax),
      (.130,.059,.080,ay-.016,ax),(.161,.057,.065,ay-.005,ax),(.184,.061,.066,ay-.003,ax),
      (.204,.060,.062,ay,ax)],web,foot,n=20,power=.79,facets=.018)
    body("55 | rubberized toe welt "+side,[(.046,.072,.133,ay-.068,ax),(.053,.073,.134,ay-.068,ax),
      (.066,.070,.127,ay-.066,ax)],shadow,foot,n=20,power=.74)
    body("56 | ankle cuff "+side,[(.178,.062,.067,ay-.004,ax),(.184,.064,.069,ay-.004,ax),
      (.201,.063,.068,ay-.004,ax),(.207,.060,.064,ay-.003,ax)],plate,foot,n=16)
    for i in range(4):
        zz=.088+i*.021; yy=ay-[.161,.134,.109,.087][i]
        for dx in [-1,1]:
            piping("57 | boot cross lace "+side,[(ax+dx*.035,yy+.004,zz),(ax-dx*.030,yy+.012,zz+.014)],.0026,rim,foot)
            ellipsoid("Boot eyelet "+side,(ax+dx*.036,yy+.004,zz),(.0042,.003,.0042),gold,foot,n=8,rings=4)
    for i in range(5):
        y=ay-.153+i*.047
        side_plate("Outsole tread "+side,s,ax+s*.072,y,.026,.024,.013,.008,shadow,foot)
# A soft fixed radio cable follows the chest yoke under the helmet; it remains a
# separate editable piece in the workshop file.
piping("58 | coiled comm lead",[(-.106,.007,1.494),(-.142,.010,1.459),(-.165,.007,1.425),
       (-.195,-.053,1.376),(-.167,-.102,1.345),(-.135,-.145,1.328)],.0047,web,"chest",8)

# Original floor-service number microtype uses seven-segment forms as actual
# inlaid foil geometry. The short marks survive minification without textures.
segments={"a":(0,.5,.54,.10),"g":(0,0,.53,.09),"d":(0,-.5,.54,.10),
          "b":(.27,.25,.085,.43),"c":(.27,-.25,.085,.43),
          "e":(-.27,-.25,.085,.43),"f":(-.27,.25,.085,.43)}
def digit(char,x,y,z,height,owner,back=False):
    for key in {"0":"abcdef","7":"abc"}[char]:
        dx,dz,w,h=segments[key]
        rect("Engraved floor identifier "+char,x+dx*height,y,z+dz*height,w*height,h*height,.0018,light,owner,.22,back)
# Rear textile ID has sufficient contrast under the hotel crosslighting.
rect("59 | rear operator ID",.037,.195,1.278,.079,.029,.005,web,"chest",.15,True)
digit("0",.023,.198,1.278,.016,"chest",True)
digit("7",.041,.198,1.278,.016,"chest",True)

# Tailoring is defined on the actual tapered trouser sections so the dart paths
# follow the leg, including at the seam shared with the articulated knee.
for sign, side in [(1,"L"),(-1,"R")]:
    bn="Thigh."+side
    a,b,_=bone_data[bn]
    widths=[(.09,.109,.116),(.24,.106,.104),(.37,.099,.101),(.46,.094,.101),
            (.55,.093,.091),(.68,.082,.084),(.75,.087,.085),(.82,.080,.079),(.90,.080,.078)]
    def leg_surface(u,theta,clearance=.0025):
        for first,second in zip(widths,widths[1:]):
            if u<=second[0]: break
        t=(u-first[0])/(second[0]-first[0])
        w=first[1]*(1-t)+second[1]*t+clearance
        d=first[2]*(1-t)+second[2]*t+clearance
        c=a.lerp(b,u)
        return c+V((sign*w*sin(theta),-d*cos(theta),0))
    sf=[(.14,.66),(.24,.78),(.43,.73),(.61,.63),(.76,.45),(.85,.29)]
    inside=[(.85,.15),(.76,.23),(.64,.33),(.47,.39),(.32,.44),(.18,.46)]
    panel("60 | woven thigh reinforcement "+side,[leg_surface(u,t,.0038) for u,t in sf+inside],
          (-sign*.003,.004,0),fabric,bn,.035)
    piping("61 | inseam welt "+side,[leg_surface(u,t,.0045) for u,t in inside],.0019,web,bn,6)
    for u,ang in [(.60,-.34),(.68,-.30),(.74,-.15)]:
        pts=[leg_surface(u,ang-.35,.003),leg_surface(u+.020,ang-.08,.003),
             leg_surface(u-.012,ang+.19,.003)]
        piping("62 | tailored knee dart "+side,pts,.0021,web,bn,6)
    side_plate("63 | reflective shoulder flash "+side,sign,sign*.290,-.088,1.419,.060,.020,.008,light,"UpperArm."+side,.023)
    # Moulded visor levers pick out the side profile from three-quarter views.
    side_plate("64 | visor mounting cleat "+side,sign,sign*.106,-.070,1.708,.067,.038,.011,plate,"head",.012)
    piping("65 | helmet shell contrast seam",[(sign*.098,-.076,1.739),
        (sign*.102,-.027,1.753),(sign*.101,.020,1.748),(sign*.093,.063,1.726)],.0024,web,"head",6)

# A shared tile normal map gives woven garments a close-range surface without
# hand-painting different maps per faction. The 96 px repeat is packed into the
# source blend and GLB; mip filtering removes subpixel detail at distance.
tile=96
image=bpy.data.images.new("Woven ripstop normal",width=tile,height=tile,alpha=False)
image.colorspace_settings.name="Non-Color"
def weave(x,y):
    x%=tile; y%=tile
    warp=.70*cos(2*pi*x/6)*(.65+.35*cos(2*pi*y/12))
    weft=.63*cos(2*pi*y/6)*(.65-.35*cos(2*pi*x/12))
    guard=.33*max(0,cos(2*pi*x/48))**18+.33*max(0,cos(2*pi*y/48))**18
    return warp+weft+guard
pixels=[]
for y in range(tile):
    for x in range(tile):
        normal=V((-.44*(weave(x+1,y)-weave(x-1,y)),-.44*(weave(x,y+1)-weave(x,y-1)),1)).normalized()
        pixels.extend([normal.x*.5+.5,normal.y*.5+.5,normal.z*.5+.5,1])
image.pixels.foreach_set(pixels)
image.pack()
for mat,strength in [(shadow,.49),(fabric,.51),(web,.34)]:
    nodes=mat.node_tree.nodes
    normal=nodes.new("ShaderNodeNormalMap")
    normal.inputs["Strength"].default_value=strength
    tex=nodes.new("ShaderNodeTexImage")
    tex.image=image
    tex.interpolation="Linear"
    mat.node_tree.links.new(tex.outputs["Color"],normal.inputs["Color"])
    mat.node_tree.links.new(normal.outputs["Normal"],nodes["Principled BSDF"].inputs["Normal"])
# Cap the lower opening with trouser cloth: this is the portion that becomes
# visible between the inner thighs when the character breaks into a stride.
under=objects[0].data
under.materials.append(shadow)
for poly in under.polygons:
    if poly.center.z<.944: poly.material_index=1
for obj in objects:
    geo=obj.data
    uv=geo.uv_layers.new(name="Cloth grain")
    for poly in geo.polygons:
        ax=max(range(3),key=lambda i:abs(poly.normal[i]))
        for li in poly.loop_indices:
            v=geo.vertices[geo.loops[li].vertex_index].co
            u,t=((v.y,v.z) if ax==0 else (v.x,v.z) if ax==1 else (v.x,v.y))
            uv.data[li].uv=(u*16,t*16)

# The workshop file keeps individual elements editable. Runtime carries exactly
# one mesh and one armature, with just the distinct surface materials as groups.
arm = bpy.data.armatures.new("Meridian skeleton")
rig = bpy.data.objects.new("Meridian Operator",arm)
scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active=rig
rig.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
for name,(head,tail,parent) in bone_data.items():
    b=arm.edit_bones.new(name)
    b.head=head; b.tail=tail
    if parent: b.parent=arm.edit_bones[parent]
bpy.ops.object.mode_set(mode="OBJECT")
rig.show_in_front=False
arm.display_type="STICK"
rig["design"]="Meridian / Hotel Response / 07"
rig["team_materials"]="TeamFabric, TeamShell, TeamAccent"
rig["team_ember_srgb"]="#A7825C, #C09668, #F4AE65"
rig["world_units"]="metres"
rig["front"]="Blender -Y / glTF +Z"
for obj in objects:
    obj.parent=rig
    mod=obj.modifiers.new("Garment skeleton","ARMATURE")
    mod.object=rig
actions=animate(rig)
for window in bpy.context.screen.areas:
    if window.type=="VIEW_3D":
        space=window.spaces.active
        space.shading.color_type="MATERIAL"
        space.region_3d.view_distance=2.8
        space.region_3d.view_location=(0,0,.95)
        space.region_3d.view_rotation=V((-.95,3.1,-.39)).to_track_quat("-Z","Y")
scene.tool_settings.transform_pivot_point="MEDIAN_POINT"
bpy.ops.object.select_all(action="DESELECT")
bpy.context.view_layer.objects.active=rig
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(HERE/"Meridian-Operator.blend"),compress=True)

for obj in objects: obj.select_set(True)
bpy.context.view_layer.objects.active=objects[0]
bpy.ops.object.join()
render_mesh=bpy.context.view_layer.objects.active
render_mesh.name="Operator | field kit"
render_mesh.data.name="Meridian suit"
rig.select_set(True)
export=ROOT/"assets"/"models"/"hotel-operator.glb"
export.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(export),export_format="GLB",use_selection=True,
    export_animations=True,export_animation_mode="ACTIONS",export_frame_range=False,
    export_anim_slide_to_zero=True,export_optimize_animation_size=True,
    export_all_influences=False,export_texcoords=True,export_normals=True,
    export_tangents=False,export_cameras=False,export_lights=False,export_extras=True)
print("MERIDIAN_OUTPUT",export,export.stat().st_size,"bytes",len(bone_data),"joints",actions)
