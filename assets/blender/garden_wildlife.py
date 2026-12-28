"""Kindred front garden + wildlife (2026-12-27 scene-env pass).

Exports to public/room/ (then meshopt-compress each in place, see canopy_trees.py):
  garden_hedge.glb  - one clipped hedge module (1.0 x 0.5 x 0.6 m, flat clipped top, lumpy sides) for hedge runs.
  mailbox.glb       - lane-side mailbox on a post (rounded-top box, flag).
  signpost.glb      - fingerpost with two arrow boards and a cap.
  wild_deer.glb, wild_fox.glb, wild_rabbit.glb, wild_bird.glb - smooth metaball animals, ONE mesh + ONE vertex-coloured material
                      each, facing Blender -Y (three.js +Z), feet on z=0. No bones: the runtime animates legs/wings/heads in the
                      vertex shader from vertex position (src/scene/wildlife.ts), so each animal is a single draw call.

Same style as canopy_trees.py: metaballs -> mesh -> light relief -> decimate -> smooth shading; colour lives in the 'Tint' vertex
colour (material white), palette-matched to the garden (#598861, #84A85B, #8F6145).
Run inside Blender (MCP execute_blender_code: exec(open(path).read())).
"""
from math import cos, sin, tau, sqrt, pi
from pathlib import Path
from random import Random
import bpy, bmesh
from mathutils import Vector, noise

ROOT = (Path(__file__).resolve().parents[2] / '.')
OUT = ROOT / 'scratch' / 'env' / 'raw'
OUT.mkdir(parents=True, exist_ok=True)


def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)


class Sc:
    def __init__(self):
        self.collection = bpy.data.collections.get('Kindred garden wildlife') or bpy.data.collections.new('Kindred garden wildlife')
        if self.collection.name not in bpy.context.scene.collection.children:
            bpy.context.scene.collection.children.link(self.collection)
        for o in list(self.collection.objects):
            bpy.data.objects.remove(o, do_unlink=True)


def material(name, color='ffffff', rough=.9):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*lin(color), 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = 0
    attr = next((n for n in nt.nodes if n.type == 'VERTEX_COLOR'), None) or nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Tint'
    nt.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    return m


def metaball_mesh(sc, name, balls, res=.02, thresh=.6):
    mb = bpy.data.metaballs.new(name + '_mb')
    mb.resolution = res; mb.render_resolution = res; mb.threshold = thresh
    for (x, y, z, r, sx, sy, sz) in balls:
        e = mb.elements.new(); e.co = (x, y, z); e.radius = r * 1.55
        e.type = 'ELLIPSOID'; e.size_x, e.size_y, e.size_z = sx, sy, sz
    ob = bpy.data.objects.new(name + '_mbo', mb); sc.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get(); dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    bpy.data.objects.remove(ob, do_unlink=True); bpy.data.metaballs.remove(mb)
    out = bpy.data.objects.new(name, me); sc.collection.objects.link(out)
    return out


def deselect():
    for o in bpy.context.view_layer.objects:
        if o: o.select_set(False)


def apply_mods(ob):
    bpy.context.view_layer.objects.active = ob
    deselect(); ob.select_set(True)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def decimate(ob, tris):
    cur = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if cur > tris:
        m = ob.modifiers.new('dec', 'DECIMATE'); m.ratio = tris / cur
        apply_mods(ob)
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data); bm.free()
    for p in ob.data.polygons: p.use_smooth = True


def tint(ob, fn):
    me = ob.data
    a = me.color_attributes.get('Tint') or me.color_attributes.new('Tint', 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(me.vertices):
        a.data[i].color = (*fn(v.co, v.normal), 1)
    me.color_attributes.active_color = a


def export(objs, fname):
    tmp = bpy.data.collections.new('kindred_export_tmp')
    bpy.context.scene.collection.children.link(tmp)
    for o in objs: tmp.objects.link(o)
    lc = bpy.context.view_layer.layer_collection.children[tmp.name]
    prev = bpy.context.view_layer.active_layer_collection
    bpy.context.view_layer.active_layer_collection = lc
    try:
        bpy.ops.export_scene.gltf(filepath=str(OUT / f'{fname}.glb'), export_format='GLB', use_active_collection=True,
                                  use_selection=False, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                                  export_normals=True, export_materials='EXPORT', export_yup=True, export_apply=True)
    finally:
        bpy.context.view_layer.active_layer_collection = prev
        bpy.data.collections.remove(tmp)


def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def sstep(a, b, x):
    t = max(0, min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t)


def chain(p0, p1, r0, r1, n, squash=(1, 1, 1)):
    """Balls along a segment (a limb/neck/tail): at least n, and close enough that the surface reads as one smooth tube."""
    out = []
    length = sqrt(sum((p1[i] - p0[i]) ** 2 for i in range(3)))
    n = max(n, int(length / (min(r0, r1) * .55)) + 1)
    for k in range(n):
        t = k / max(1, n - 1)
        p = [p0[i] + (p1[i] - p0[i]) * t for i in range(3)]
        out.append((*p, r0 + (r1 - r0) * t, *squash))
    return out


def finish(sc, ob, name, tris, mat, color_fn, relief=0):
    if relief:
        for v in ob.data.vertices:
            v.co += v.normal * noise.noise(v.co * 9) * relief
    decimate(ob, tris)
    tint(ob, color_fn)
    ob.data.materials.clear(); ob.data.materials.append(mat)
    ob.name = name; ob.data.name = name
    return ob


# ----------------------------------------------------------------------------------------------------------------- garden props
def hedge(sc):
    rng = Random(7)
    balls = []
    for i in range(6):
        for j in range(2):
            for k in range(2):
                balls.append((-.42 + i * .168 + rng.uniform(-.03, .03), -.11 + j * .22 + rng.uniform(-.03, .03), .2 + k * .24, rng.uniform(.17, .21), 1, 1, .9))
    ob = metaball_mesh(sc, 'garden_hedge', balls, .035)
    # clip: flat top and flat ends (so modules butt into a continuous hedge), slight batter on the sides
    for v in ob.data.vertices:
        v.co.z = min(v.co.z, .6 - .012 * noise.noise(v.co * 6))
        v.co.x = max(-.5, min(.5, v.co.x))
        v.co.z = max(0, v.co.z)
        v.co.y *= 1 - .12 * (v.co.z / .6)
    for v in ob.data.vertices:  # small leafy relief on the sides only
        side = 1 - abs(v.normal.z)
        v.co += v.normal * noise.noise(v.co * 14) * .02 * side
    leaf = lin('598861'); light = lin('84a85b'); dark = lin('3f6b47')

    def col(p, n):
        h = max(0, min(1, p.z / .6))
        c = mix(dark, leaf, sstep(0, .45, h))
        c = mix(c, light, .55 * max(0, n.z) * h)
        g = .92 + .16 * noise.noise(p * 11)
        return tuple(x * g for x in c)
    return finish(sc, ob, 'garden_hedge', 900, material('Hedge'), col)


def rounded_box(sc, name, size, pos, bevel=.012, seg=2):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    ob = bpy.context.active_object
    for c in ob.users_collection: c.objects.unlink(ob)
    sc.collection.objects.link(ob)
    ob.scale = size
    bpy.context.view_layer.objects.active = ob; deselect(); ob.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    m = ob.modifiers.new('bev', 'BEVEL'); m.width = bevel; m.segments = seg; m.limit_method = 'NONE'
    apply_mods(ob)
    for p in ob.data.polygons: p.use_smooth = True
    ob.name = name
    return ob


def paint(ob, hexcol, jitter=.04, seed=1):
    c = lin(hexcol)
    tint(ob, lambda p, n: tuple(x * (1 + jitter * noise.noise(p * 23 + Vector((seed, 0, 0))) + .06 * n.z) for x in c))


def join(objs, name):
    deselect()
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name; objs[0].data.name = name
    return objs[0]


def mailbox(sc):
    post = rounded_box(sc, 'post', (.07, .07, 1.0), (0, 0, .5)); paint(post, '8f6145', .1, 2)
    box = rounded_box(sc, 'box', (.22, .36, .16), (0, 0, 1.0), .02, 3); paint(box, '4f7f8f', .03, 3)
    bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=.11, depth=.36, location=(0, 0, 1.08), rotation=(pi / 2, 0, 0))
    top = bpy.context.active_object
    for c in top.users_collection: c.objects.unlink(top)
    sc.collection.objects.link(top)
    for p in top.data.polygons: p.use_smooth = True
    paint(top, '4f7f8f', .03, 4)
    door = rounded_box(sc, 'door', (.205, .012, .2), (0, -.183, 1.04), .004); paint(door, '3f6a78', .02, 5)
    flag_pole = rounded_box(sc, 'flagp', (.015, .015, .2), (.12, .08, 1.12), .004); paint(flag_pole, 'c4623f', .02, 6)
    flag = rounded_box(sc, 'flag', (.012, .09, .06), (.12, .12, 1.2), .004); paint(flag, 'd9573f', .02, 7)
    brace = rounded_box(sc, 'brace', (.05, .26, .04), (0, 0, .9), .008); paint(brace, '8f6145', .1, 8)
    ob = join([post, box, top, door, flag_pole, flag, brace], 'mailbox')
    ob.data.materials.clear(); ob.data.materials.append(material('MailboxPaint', 'ffffff', .6))
    return ob


def signpost(sc):
    post = rounded_box(sc, 'post', (.08, .08, 1.5), (0, 0, .75)); paint(post, '8f6145', .1, 2)
    cap = rounded_box(sc, 'cap', (.13, .13, .04), (0, 0, 1.52), .01); paint(cap, '6e4a35', .05, 3)
    parts = [post, cap]
    for k, (z, dirn, ln, col) in enumerate([(1.3, 1, .56, 'd8b07a'), (1.08, -1, .5, 'c99c66')]):
        b = rounded_box(sc, f'board{k}', (ln, .03, .14), (dirn * (ln / 2 + .02), 0, z), .008)
        me = b.data  # arrow point: pinch the outer end
        for v in me.vertices:
            if v.co.x * dirn > ln / 2 - .07 + dirn * 0:
                pass
        bm = bmesh.new(); bm.from_mesh(me)
        for v in bm.verts:
            lx = v.co.x - dirn * (ln / 2 + .02)
            if lx * dirn > ln / 2 - .09:
                f = (lx * dirn - (ln / 2 - .09)) / .09
                v.co.z = z + (v.co.z - z) * (1 - .85 * f)
        bm.to_mesh(me); bm.free()
        paint(b, col, .05, 10 + k)
        parts.append(b)
    ob = join(parts, 'signpost')
    ob.data.materials.clear(); ob.data.materials.append(material('SignWood', 'ffffff', .85))
    return ob


# ---------------------------------------------------------------------------------------------------------------------- animals
def deer(sc):
    B = [(0, 0, .62, .16, 1, 2.2, 1.05), (0, -.22, .66, .17, 1, 1.1, 1.1), (0, .25, .64, .16, 1, 1.1, 1)]
    B += chain((0, -.33, .76), (0, -.45, .96), .075, .06, 5)
    B += [(0, -.5, 1.02, .085, .9, 1.2, .9), (0, -.6, .985, .05, .9, 1.3, .8)]
    B += [(s * .065, -.45, 1.12, .045, .5, .9, 1.4) for s in (-1, 1)]
    for s in (-1, 1):
        for y in (-.25, .27):
            B += chain((s * .085, y, .52), (s * .08, y + (.02 if y < 0 else -.03), .05), .055, .034, 6)
    B += [(0, .41, .72, .04, 1, 1.2, .9)]
    ob = metaball_mesh(sc, 'wild_deer', B, .016)
    tan, cream, dark, spot = lin('b5794a'), lin('efe2c8'), lin('3a2a22'), lin('f4e8d0')

    def col(p, n):
        c = tan
        belly = sstep(.6, .52, p.z) * sstep(.44, .5, p.z) * sstep(.1, .05, abs(p.x)) * (1 if abs(p.y) < .35 else 0)
        c = mix(c, cream, belly * .9)
        c = mix(c, cream, sstep(-.36, -.45, p.y) * sstep(.95, .85, p.z) * (1 if p.z > .7 else 0) * .7)  # throat
        c = mix(c, cream, sstep(.37, .43, p.y) * .9)  # tail / rump patch
        c = mix(c, dark, sstep(-.6, -.66, p.y))  # nose
        c = mix(c, dark, sstep(.09, .04, p.z))  # hooves
        c = mix(c, mix(tan, dark, .35), sstep(1.1, 1.17, p.z))  # ear tips
        if p.z > .7 and abs(p.y) < .3 and n.z > .3 and noise.noise(p * 26) > .38:
            c = spot  # fawn dapples along the back
        return c
    return finish(sc, ob, 'wild_deer', 1500, material('Deer'), col)


def fox(sc):
    B = [(0, 0, .2, .085, 1, 2.3, 1), (0, -.13, .22, .08, 1, 1.1, 1.1)]
    B += [(0, -.25, .27, .07, 1, 1.05, .95), (0, -.34, .25, .035, .9, 1.6, .8)]
    B += [(s * .045, -.23, .345, .03, .45, .6, 1.6) for s in (-1, 1)]
    for s in (-1, 1):
        for y in (-.13, .14):
            B += chain((s * .045, y, .17), (s * .042, y, .02), .03, .018, 5)
    B += chain((0, .2, .21), (0, .44, .14), .045, .06, 6)
    ob = metaball_mesh(sc, 'wild_fox', B, .01)
    orange, white, dark = lin('d9763a'), lin('f3ead8'), lin('3b2a24')

    def col(p, n):
        c = orange
        c = mix(c, white, sstep(.18, .13, p.z) * sstep(.1, .13, p.z) * sstep(.05, .02, abs(p.x)) * (1 if p.y < .15 else 0))  # belly
        c = mix(c, white, sstep(-.24, -.31, p.y) * (1 if p.z < .27 else 0) * .9)  # chin / cheeks
        c = mix(c, white, sstep(.41, .46, p.y))  # tail tip
        c = mix(c, dark, sstep(.09, .04, p.z) * (1 if p.y < .2 else 0))  # socks
        c = mix(c, dark, sstep(.36, .38, p.z))  # ear tips
        c = mix(c, dark, sstep(-.365, -.38, p.y))  # nose
        return c
    return finish(sc, ob, 'wild_fox', 1100, material('Fox'), col)


def rabbit(sc):
    B = [(0, .03, .11, .08, 1, 1.25, 1.05), (0, -.06, .14, .06, 1, 1, 1)]
    B += [(0, -.1, .19, .055, .95, 1.1, .95), (0, -.15, .18, .03, .9, 1, .8)]
    B += [(s * .022, -.075, .29, .022, .55, .8, 2.4) for s in (-1, 1)]
    B += [(s * .05, .07, .06, .045, .7, 1.4, .9) for s in (-1, 1)]  # haunches
    B += [(s * .03, -.08, .03, .02, .8, 1.4, 1.3) for s in (-1, 1)]  # fore paws
    B += [(0, .135, .12, .026, 1, 1, 1)]  # tail
    ob = metaball_mesh(sc, 'wild_rabbit', B, .007)
    fur, cream, white, dark = lin('a58a70'), lin('eadbc4'), lin('fbf6ee'), lin('4a3a30')

    def col(p, n):
        c = fur
        c = mix(c, cream, sstep(.09, .05, p.z) * sstep(.06, .02, abs(p.x)))
        c = mix(c, white, sstep(.12, .14, p.y))
        c = mix(c, mix(fur, dark, .3), sstep(.3, .34, p.z))
        c = mix(c, dark, sstep(-.165, -.175, p.y))
        g = 1 + .05 * noise.noise(p * 40)
        return tuple(x * g for x in c)
    return finish(sc, ob, 'wild_rabbit', 800, material('Rabbit'), col)


def bird(sc):
    B = [(0, 0, 0, .035, 1, 2, 1), (0, -.06, .022, .03, 1, 1, 1), (0, -.092, .02, .01, .8, 1.6, .7)]
    B += [(0, .085, .004, .02, 1.2, 1.8, .35)]  # tail
    for s in (-1, 1):
        B += [(s * .06, .005, .012, .035, 1.6, 1.1, .3), (s * .12, .015, .012, .028, 1.5, .9, .25), (s * .17, .03, .012, .018, 1.4, .8, .2)]
    ob = metaball_mesh(sc, 'wild_bird', B, .006)
    for v in ob.data.vertices: v.co.z += .1  # pivot below the body for convenience; runtime flies it
    back, wing, breast, beak = lin('6b5546'), lin('4f4038'), lin('e07a4f'), lin('e0b04a')

    def col(p, n):
        c = back
        c = mix(c, wing, sstep(.04, .08, abs(p.x)))
        c = mix(c, breast, sstep(.1, .08, p.z) * sstep(.03, .0, abs(p.x)) * (1 if p.y < .03 else 0))
        c = mix(c, beak, sstep(-.088, -.098, p.y))
        return c
    return finish(sc, ob, 'wild_bird', 500, material('Bird'), col)


def build():
    sc = Sc()
    made = {}
    for fn in (hedge, mailbox, signpost, deer, fox, rabbit, bird):
        ob = fn(sc)
        export([ob], ob.name)
        made[ob.name] = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    print(made)
    return made


if __name__ == '__main__' or True:
    build()
