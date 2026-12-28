"""Blossom Hollow resting bench (2026-12-27 scene-quality pass) -> public/room/hollow_bench.glb.

A garden bench with bevelled, slightly irregular oak slats and curled, painted cast-iron sides (bevelled bezier curves
converted to mesh), smooth-shaded to sit beside the 8000-face cat instead of the six-box placeholder. ~2k tris, one
object per material. Blender Z-up metres; the runtime loader fits it to 0.86 m tall, base on the ground, centred.
Run inside Blender: exec(open(path).read()).
"""
from math import cos, sin, pi
from pathlib import Path
from random import Random
import bpy, bmesh
from mathutils import Vector

OUT = (Path(__file__).resolve().parents[2] / './public/room')


def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)


def mat(name, color, rough):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*lin(color), 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = 0
    return m


coll = bpy.data.collections.get('Kindred hollow props') or bpy.data.collections.new('Kindred hollow props')
if coll.name not in bpy.context.scene.collection.children:
    bpy.context.scene.collection.children.link(coll)
for o in list(coll.objects):
    bpy.data.objects.remove(o, do_unlink=True)

rng = Random(4)
wood, iron = mat('Bench oak', 'b98250', .82), mat('Bench iron', '3f4c43', .6)


def slat(name, length, w, t, loc, tilt):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co.x *= length; v.co.y *= w; v.co.z *= t
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(w, t) * .32, segments=2, affect='EDGES', profile=.5)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); coll.objects.link(ob)
    ob.location = loc; ob.rotation_euler = (tilt, rng.uniform(-.006, .006), rng.uniform(-.004, .004))
    for p in me.polygons: p.use_smooth = True
    return ob


def curve(name, pts, radius):
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'
    cu.bevel_depth = radius; cu.bevel_resolution = 1; cu.resolution_u = 4; cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER'); sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts):
        bp.co = p; bp.handle_left_type = bp.handle_right_type = 'AUTO'
    ob = bpy.data.objects.new(name, cu); coll.objects.link(ob)
    return ob


L = 1.25
parts_wood, parts_iron = [], []
# seat: four slats, depth y from -.21 (back) to +.21 (front), top at z=.42
for k, y in enumerate((-.165, -.055, .055, .165)):
    parts_wood.append(slat(f'seat{k}', L, .098, .036, (0, y, .41 + .004 * (k % 2)), 0))
# back: three slats reclined ~12 degrees
for k, z in enumerate((.54, .65, .76)):
    y = -.215 - (z - .45) * .21
    parts_wood.append(slat(f'back{k}', L - .02, .03, .085, (0, y, z), -.21))
# sides: front leg + armrest scroll + back leg running up into the back support (one curve per side, plus a seat rail)
for sx in (-.56, .56):
    parts_iron.append(curve('side', [Vector((sx, .19, 0)), Vector((sx, .2, .22)), Vector((sx, .18, .40)), Vector((sx, .21, .56)),
                                       Vector((sx, .12, .62)), Vector((sx, -.05, .60)), Vector((sx, -.20, .62))], .021))
    parts_iron.append(curve('back', [Vector((sx, -.16, 0)), Vector((sx, -.2, .2)), Vector((sx, -.24, .45)), Vector((sx, -.29, .66)),
                                       Vector((sx, -.32, .82)), Vector((sx, -.29, .86))], .021))
    parts_iron.append(curve('rail', [Vector((sx, .21, .385)), Vector((sx, 0, .38)), Vector((sx, -.23, .39))], .017))
    # little curl under the arm
    parts_iron.append(curve('curl', [Vector((sx, .2, .52)), Vector((sx, .1, .5)), Vector((sx, .06, .55)), Vector((sx, .1, .59))], .011))
# stretcher between the sides
parts_iron.append(curve('stretch', [Vector((-.56, .0, .12)), Vector((0, .0, .11)), Vector((.56, .0, .12))], .014))

dg = bpy.context.evaluated_depsgraph_get()


def bake(objs, name, material):
    meshes = []
    for o in objs:
        dg.update()
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=False, depsgraph=dg)
        me.transform(o.matrix_world)
        meshes.append(me)
    bm = bmesh.new()
    for me in meshes:
        bm.from_mesh(me); bpy.data.meshes.remove(me)
    out = bpy.data.meshes.new(name); bm.to_mesh(out); bm.free()
    for p in out.polygons: p.use_smooth = True
    out.materials.append(material)
    for o in objs:
        d = o.data; bpy.data.objects.remove(o, do_unlink=True)
        (bpy.data.curves if isinstance(d, bpy.types.Curve) else bpy.data.meshes).remove(d)
    ob = bpy.data.objects.new(name, out); coll.objects.link(ob)
    return ob


w = bake(parts_wood, 'Bench slats', wood)
i = bake(parts_iron, 'Bench sides', iron)

tmp = bpy.data.collections.new('kindred_export_tmp'); bpy.context.scene.collection.children.link(tmp)
for o in (w, i): tmp.objects.link(o)
prev = bpy.context.view_layer.active_layer_collection
bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[tmp.name]
try:
    bpy.ops.export_scene.gltf(filepath=str(OUT / 'hollow_bench.glb'), export_format='GLB', use_active_collection=True,
                              use_selection=False, export_normals=True, export_materials='EXPORT', export_yup=True)
finally:
    bpy.context.view_layer.active_layer_collection = prev
    bpy.data.collections.remove(tmp)
print('bench tris', sum(len(p.vertices) - 2 for p in w.data.polygons), sum(len(p.vertices) - 2 for p in i.data.polygons),
      [round(x, 2) for x in w.dimensions], [round(x, 2) for x in i.dimensions])
