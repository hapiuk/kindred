"""Kindred cottage washware. Run from repo root: blender -b -t 2 -P assets/blender/build_washroom.py.
Can also run in a live Blender; only replaces the Kindred Washware collection.
After exporting each GLB, use `gltf-transform meshopt <raw.glb> <final.glb> --quantization-volume scene`.
"""
import bpy
from pathlib import Path
from math import cos, sin, copysign, pi, tau
from mathutils import Vector, Matrix

ROOT = Path(__file__).resolve().parents[2]
COL = 'Kindred Washware'
old = bpy.data.collections.get(COL)
if old:
    for ob in list(old.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.collections.remove(old)
collection = bpy.data.collections.new(COL)
bpy.context.scene.collection.children.link(collection)
parts = []


def color(code):
    vals = [int(code[i:i+2], 16)/255 for i in (0, 2, 4)]
    return tuple((v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4) for v in vals) + (1,)


def mat(name, hexcolor, rough, metal=0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.diffuse_color = color(hexcolor)
    m.use_nodes = True
    node = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node.inputs['Base Color'].default_value = m.diffuse_color
    node.inputs['Roughness'].default_value = rough
    node.inputs['Metallic'].default_value = metal
    return m


ivory = mat('Buttermilk glaze', 'f5e6cc', .34)
sage = mat('Bay leaf enamel', '679789', .46)
deep = mat('Juniper enamel', '487a70', .49)
stone = mat('Pale celadon', 'c4d5bb', .37)
brass = mat('Satin aged brass', 'b98750', .42, .37)
dark = mat('Drain openings and gasket', '4a5147', .65)
oak = mat('Washware oak', 'c99a67', .76)
wood_dark = mat('Washware oak shadow', '976b48', .81)
cloth = mat('Clay linen', 'b66d57', .86)
cloth_trim = mat('Linen border', 'e4ba8e', .87)


def mark(ob, name, material, smooth=True):
    ob.name = name
    for group in list(ob.users_collection):
        group.objects.unlink(ob)
    collection.objects.link(ob)
    ob.data.materials.append(material)
    if smooth:
        for poly in ob.data.polygons:
            poly.use_smooth = True
    parts.append(ob)
    return ob


def mesh(name, v, f, m, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(v, [], f)
    data.update()
    ob = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(ob)
    return mark(ob, name, m, smooth)


def block(name, xyz, dim, rr, m):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz)
    ob = mark(bpy.context.object, name, m)
    ob.data.transform(Matrix.Diagonal(Vector((*dim, 1))))
    bevel = ob.modifiers.new('Rounded joinery', 'BEVEL')
    bevel.width, bevel.segments, bevel.harden_normals = rr, 3, True
    norm = ob.modifiers.new('Planar panels', 'WEIGHTED_NORMAL')
    norm.keep_sharp = True
    return ob


def shell(name, rings, m, n=40, exponent=1, offset=(0, 0), ripple=0, cap_bottom=True):
    """Rings run from the bottom exterior around a rolled lip into the well."""
    verts, faces = [], []
    ox, oy = offset
    for rx, ry, height in rings:
        for j in range(n):
            t = j*tau/n
            c, s = cos(t), sin(t)
            r = 1+ripple*cos(4*t)
            verts.append((ox+r*rx*copysign(abs(c)**exponent, c), oy+r*ry*copysign(abs(s)**exponent, s), height))
    for i in range(len(rings)-1):
        for j in range(n):
            k=(j+1)%n
            faces.append((i*n+j, i*n+k, (i+1)*n+k, (i+1)*n+j))
    if cap_bottom:
        faces.append(tuple(reversed(range(n))))
    faces.append(tuple(range((len(rings)-1)*n,len(rings)*n)))
    ob = mesh(name, verts, faces, m)
    for p in list(ob.data.polygons)[-(2 if cap_bottom else 1):]:
        p.use_smooth = False
    return ob


def cylinder(name, xyz, radius, height, m):
    bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=radius, depth=height, location=xyz)
    ob=mark(bpy.context.object, name, m)
    for p in ob.data.polygons:
        p.use_smooth = len(p.vertices) == 4
    return ob


def tube(name, points, radius, m, steps=14, sides=9):
    # Catmull-Rom sweep; constant section and actual metal silhouette (no curve tessellation defaults).
    p=list(map(Vector,points))
    def sample(t):
        i=min(int(t),len(p)-2); u=t-i
        a,b,c,d=p[max(i-1,0)],p[i],p[i+1],p[min(i+2,len(p)-1)]
        return .5*(2*b+(-a+c)*u+(2*a-5*b+4*c-d)*u*u+(-a+3*b-3*c+d)*u*u*u)
    vs=[]
    for j in range(steps+1):
        t=j*(len(p)-1)/steps; ctr=sample(t)
        forward=(sample(min(len(p)-1,t+.01))-sample(max(0,t-.01))).normalized()
        guide=Vector((1,0,0)) if abs(forward.x)<.85 else Vector((0,0,1))
        a=guide.cross(forward).normalized(); b=forward.cross(a)
        vs.extend([ctr+radius*(cos(k*tau/sides)*a+sin(k*tau/sides)*b) for k in range(sides)])
    fs=[(j*sides+k,j*sides+(k+1)%sides,(j+1)*sides+(k+1)%sides,(j+1)*sides+k) for j in range(steps) for k in range(sides)]
    fs.extend([tuple(reversed(range(sides))),tuple(range(steps*sides,(steps+1)*sides))])
    return mesh(name,vs,fs,m)


def drain(x,y,z):
    cylinder('Brass drain flange',(x,y,z+.003),.037,.006,brass)
    cylinder('Drain strainer',(x,y,z+.0064),.023,.004,dark)


def faucet(x,y,z,scale=1):
    s=scale
    cylinder('Tap rose',(x,y,z+.009*s),.048*s,.018*s,brass)
    tube('Gooseneck mixer',[(x,y,z+.016*s),(x,y,z+.17*s),(x,y-.042*s,z+.248*s),(x,y-.139*s,z+.25*s),(x,y-.19*s,z+.188*s)],.018*s,brass)
    cylinder('Mixer lever base',(x+.117*s,y,z+.02*s),.038*s,.038*s,brass)
    tube('Mixer lever',[(x+.103*s,y,z+.048*s),(x+.137*s,y,z+.052*s),(x+.178*s,y,z+.071*s)],.012*s,brass,6,8)


def bath():
    for x in (-.473,.473):
        for y in (-.195,.195):
            block('Turned feet',(x,y,.087),(.122,.104,.174),.038,brass)
    shell('Enamel skirt',[(.51,.232,.092),(.545,.253,.107),(.56,.26,.134),(.615,.293,.38),(.674,.335,.51),(.689,.347,.53),(.645,.302,.53),(.59,.27,.4),(.52,.216,.16)],sage,44,.69)
    shell('Rolled porcelain and tub well',[(.67,.331,.503),(.691,.347,.507),(.7,.36,.525),(.696,.354,.556),(.68,.339,.568),(.622,.29,.568),(.603,.277,.548),(.565,.247,.409),(.495,.211,.254),(.458,.186,.223),(.404,.166,.215)],ivory,44,.69,cap_bottom=False)
    drain(.327,0,.215)
    # Tap is fitted along the long side. Its spout aims over the inner rim.
    faucet(.345,.29,.564,.58)
    # Single folded terracotta towel across the opposite end, away from the faucet.
    block('Towel fold on lip',(-.558,-.16,.574),(.19,.151,.027),.013,cloth)
    towel=block('Towel drape',(-.599,-.222,.507),(.177,.025,.146),.012,cloth)
    towel.rotation_euler.x=-.19; towel.rotation_euler.z=-.31
    hem=block('Woven towel band',(-.6,-.214,.458),(.176,.027,.016),.006,cloth_trim)
    hem.rotation_euler.z=-.31


def sink():
    block('Recessed plinth',(0,0,.061),(.954,.527,.122),.023,wood_dark)
    block('Oak cabinet',(0,.014,.396),(1.062,.603,.635),.034,oak)
    block('Door reveal',(0,-.292,.42),(.984,.03,.606),.015,wood_dark)
    for x in (-.249,.249):
        block('Bevel framed door',(x,-.314,.419),(.478,.038,.586),.022,oak)
        block('Inset door panel',(x,-.333,.419),(.353,.024,.451),.015,wood_dark)
        block('Raised oak panel',(x,-.348,.419),(.318,.018,.419),.014,oak)
        hx=x*.39
        tube('Bail pull',[(hx,-.36,.489),(hx,-.393,.478),(hx,-.395,.421),(hx,-.36,.412)],.012,brass,8,8)
    # Same section transitions through a broad counter rim into a true deep bowl.
    shell('Farmhouse ceramic basin',[(.541,.376,.701),(.552,.388,.729),(.56,.394,.817),(.558,.389,.878),(.546,.381,.898),(.462,.294,.901),(.423,.244,.894),(.4,.223,.858),(.36,.192,.797),(.302,.149,.752),(.257,.106,.739)],ivory,40,.38,(0,.044))
    drain(0,.025,.74)
    faucet(0,.364,.886,1)


def fountain():
    # Tea-green countertop-style pet fountain: a scalloped ceramic reservoir,
    # small raised overflow spout, and a removable pale drinking rim.
    shell('Rubber foot and well seam',[(.209,.209,0),(.234,.234,.006),(.237,.237,.026),(.221,.221,.039)],dark,40,1,ripple=.04)
    shell('Juniper ceramic reservoir',[(.218,.218,.022),(.238,.238,.028),(.253,.253,.047),(.272,.272,.103),(.283,.283,.151),(.282,.282,.172),(.255,.255,.174),(.22,.22,.09)],sage,40,1,ripple=.04)
    shell('Cream scalloped drinking lip',[(.281,.281,.143),(.2965,.2965,.154),(.298,.298,.173),(.29,.29,.192),(.266,.266,.198),(.252,.252,.188),(.246,.246,.163),(.225,.225,.119),(.158,.158,.102)],ivory,40,1,ripple=.04)
    cylinder('Petal plinth',(0,.146,.193),.071,.08,stone)
    shell('Raised overflow neck',[(.057,.055,.206),(.057,.054,.23),(.046,.044,.304),(.049,.047,.336),(.043,.043,.355),(.024,.024,.362)],stone,24,1,(0,.146))
    tube('Brass spout',[(0,.146,.31),(0,.146,.394),(0,.102,.432),(0,.046,.428),(0,.018,.408)],.022,brass,13,10)
    # Three tiny filter status inlays, readable without high-frequency texture.
    for x in (-.028,0,.028):
        block('Glaze inlay',(x,-.286,.094),(.01,.007,.016),.003,stone)


def export(build):
    parts.clear()
    build()
    by_mat={}
    for ob in parts:
        by_mat.setdefault(ob.data.materials[0].name,[]).append(ob)
    assets=[]
    for name, group in by_mat.items():
        bpy.ops.object.select_all(action='DESELECT')
        for ob in group:
            ob.select_set(True); bpy.context.view_layer.objects.active=ob
            for mod in list(ob.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.context.view_layer.objects.active=group[0]
        if len(group)>1:
            bpy.ops.object.join()
        asset=bpy.context.view_layer.objects.active
        asset.name=f'{build.__name__}: {name}'
        assets.append(asset)
    bpy.ops.object.select_all(action='DESELECT')
    for ob in assets:
        ob.select_set(True)
        ob.data.calc_loop_triangles()
    path=ROOT/'public'/'room'/f'{build.__name__}.glb'
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_texcoords=False, export_normals=True)
    pts=[ob.matrix_world @ v.co for ob in assets for v in ob.data.vertices]
    bmin=[round(min(v[i] for v in pts),4) for i in range(3)]; bmax=[round(max(v[i] for v in pts),4) for i in range(3)]
    print(build.__name__, '\tbytes', path.stat().st_size, '\ttris',sum(len(ob.data.loop_triangles) for ob in assets), '\tmaterials',len(assets), '\tbounds', bmin,bmax)
    return assets


for build, x in ((bath,0),(sink,1.65),(fountain,2.85)):
    for asset in export(build):
        asset.location.x+=x
