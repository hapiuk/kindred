"""Kindred soft-canopy foliage (2026-12-27 scene-quality pass).

Replaces the faceted canopies of forest_tree_a/b, forest_tree_lod and garden_bush, and adds forest_tree_c and
garden_bush_flower for variety. Canopies are metaball clusters converted to mesh, lightly displaced, decimated to a mobile
budget, smooth-shaded, with CUSTOM NORMALS bent toward the crown's centre so the lobes shade as one soft cloud (the
painted look of the art-direction target) instead of polygon shards. Vertex colours carry a NEUTRAL tone (crevice/underside
occlusion + a little surface variation, ~0.003 local variation like the cat's non-fur maps); the hue comes from the material,
so the runtime can recolour a crown (blossom) without muddying it.

Run inside Blender (MCP execute_blender_code: exec(open(path).read())) or `blender -b -P assets/blender/canopy_trees.py`.
Works in its own collection 'Kindred canopy' and exports to public/room/. Then compress each export in place:
`npx gltf-transform meshopt <raw>.glb public/room/<name>.glb --level medium` (the runtime loader has the meshopt decoder).
"""
from math import cos, sin, tau, sqrt
from pathlib import Path
from random import Random
import bpy, bmesh
from mathutils import Vector, noise

ROOT = (Path(__file__).resolve().parents[2] / '.')
OUT = ROOT / 'public' / 'room'


def lin(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c)


class _Sc:
    """Our own collection in the CURRENT scene (MCP code runs with a fixed context, so a second scene is not reliable)."""
    def __init__(self):
        self.collection = bpy.data.collections.get('Kindred canopy') or bpy.data.collections.new('Kindred canopy')
        if self.collection.name not in bpy.context.scene.collection.children:
            bpy.context.scene.collection.children.link(self.collection)
        for o in list(self.collection.objects):
            bpy.data.objects.remove(o, do_unlink=True)


def scene():
    return _Sc()


def material(name, color, rough=.9):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*lin(color), 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = 0
    attr = next((n for n in nt.nodes if n.type == 'VERTEX_COLOR'), None) or nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Tint'
    mix = next((n for n in nt.nodes if n.type == 'MIX' and n.label == 'tint'), None)
    if not mix:
        mix = nt.nodes.new('ShaderNodeMix'); mix.label = 'tint'; mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1
    mix.inputs[6].default_value = (*lin(color), 1)
    nt.links.new(attr.outputs['Color'], mix.inputs[7])
    nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
    return m


def metaball_mesh(sc, name, balls, res=.06, thresh=.6):
    mb = bpy.data.metaballs.new(name + '_mb')
    mb.resolution = res; mb.render_resolution = res; mb.threshold = thresh
    for (x, y, z, r, sx, sy, sz) in balls:
        e = mb.elements.new(); e.co = (x, y, z); e.radius = r * 1.55  # BALL radius r => surface at ~.57r at threshold .6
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
    deselect()
    ob.select_set(True)
    for m in list(ob.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def lumpy(ob, strength, size, seed):
    """Leaf-clump relief: low-frequency noise along the normal (geometry, so silhouettes break up)."""
    me = ob.data
    off = Vector((seed * 3.1, seed * 1.7, seed * .9))
    me.calc_loop_triangles() if hasattr(me, 'calc_loop_triangles') else None
    for v in me.vertices:
        n = v.normal
        d = noise.noise(v.co / size + off) * .75 + noise.noise(v.co / (size * .45) + off * 2) * .25
        v.co += n * d * strength


def decimate(ob, tris):
    cur = sum(len(p.vertices) - 2 for p in ob.data.polygons)
    if cur > tris:
        m = ob.modifiers.new('dec', 'DECIMATE'); m.ratio = tris / cur
        apply_mods(ob)
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    bm.to_mesh(ob.data); bm.free()


def soft_normals(ob, centres, bend):
    """Custom normals: blend the true normal with the direction from the nearest weighted crown centre (soft cloud shading)."""
    me = ob.data
    for p in me.polygons: p.use_smooth = True
    out = []
    for v in me.vertices:
        best = None
        for c, sc_ in centres:
            d = (v.co - c)
            d = Vector((d.x / sc_[0], d.y / sc_[1], d.z / sc_[2]))
            if best is None or d.length < best[0]: best = (d.length, d)
        radial = best[1].normalized()
        out.append((v.normal * (1 - bend) + radial * bend).normalized())
    me.normals_split_custom_set_from_vertices(out)


def tint(ob, fn):
    me = ob.data
    a = me.color_attributes.get('Tint') or me.color_attributes.new('Tint', 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(me.vertices):
        r, g, b = fn(v)
        a.data[i].color = (r, g, b, 1)
    me.color_attributes.active_color = a


def canopy_tone(zmin, zmax, centres, seed):
    """Neutral tone: underside/crevice occlusion, sunlit top lift, faint warm-top / cool-bottom shift, ~0.003 grain."""
    rng = Random(seed)
    def f(v):
        h = (v.co.z - zmin) / max(1e-4, zmax - zmin)
        # crevice: vertex sitting much closer to a lobe centre than the lobe's radius => tucked between lobes
        occ = 1.0
        for c, s in centres:
            d = (v.co - c); k = sqrt((d.x / s[0]) ** 2 + (d.y / s[1]) ** 2 + (d.z / s[2]) ** 2)
            occ = min(occ, max(0, min(1, (k - .55) / .5)))
        occ = .45 + .55 * occ
        t = (.56 + .44 * h ** .8) * (.74 + .26 * occ) * (1 + rng.uniform(-.025, .025))
        warm = .04 * (h - .5)
        return (min(1, t * (1 + warm)), min(1, t * (1 + warm * .6)), min(1, t * (1 - warm * 1.4)))
    return f


def tube(sc, name, rings, sides, seed, color_fn=None, cap=True):
    """Trunk/branch: rings of (x,y,z,radius). Smooth, slight per-vertex wobble for bark relief."""
    rng = Random(seed)
    bm = bmesh.new(); prev = None; first = None
    for k, (x, y, z, r) in enumerate(rings):
        ring = []
        for i in range(sides):
            a = tau * i / sides + k * .21
            rr = r * (1 + rng.uniform(-.08, .08) + (.18 * max(0, 1 - k) if k == 0 else 0))
            ring.append(bm.verts.new((x + cos(a) * rr, y + sin(a) * rr, z)))
        if prev:
            for i in range(sides):
                j = (i + 1) % sides
                bm.faces.new((prev[i], prev[j], ring[j], ring[i]))
        else:
            first = ring
        prev = ring
    if cap: bm.faces.new(list(reversed(prev))[::-1])
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); sc.collection.objects.link(ob)
    for p in me.polygons: p.use_smooth = True
    return ob


def join(objs, name):
    deselect()
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    objs[0].name = name; objs[0].data.name = name
    return objs[0]


def trunk(sc, name, height, base_r, branches, seed, sides=9):
    """Flared, slightly leaning trunk plus a few branches that disappear into the crown."""
    rng = Random(seed)
    lean = Vector((rng.uniform(-.03, .03), rng.uniform(-.03, .03), 0))
    rings = []
    for k, t in enumerate((0, .05, .14, .35, .62, 1.0) if sides > 6 else (0, .1, .45, 1.0)):
        r = base_r * (1.55 if k == 0 else 1.18 if k == 1 and sides > 6 else 1 - .45 * t)
        rings.append((lean.x * t * height, lean.y * t * height, t * height, r))
    parts = [tube(sc, name + '_t', rings, sides, seed)]
    for i, (t, ang, length, up) in enumerate(branches):
        z0 = t * height; r0 = base_r * (1 - .45 * t) * .55
        dx, dy = cos(ang), sin(ang)
        pts = [(lean.x * t * height, lean.y * t * height, z0, r0)]
        for s in (.5, 1):
            pts.append((pts[0][0] + dx * length * s, pts[0][1] + dy * length * s, z0 + up * length * s, r0 * (1 - .55 * s)))
        parts.append(tube(sc, f'{name}_b{i}', pts, 6, seed + i))
    ob = join(parts, name)
    zmax = max(v.co.z for v in ob.data.vertices)
    tint(ob, lambda v: (lambda h: (h, h * .98, h * .95))(.62 + .38 * min(1, v.co.z / max(1e-3, zmax * .7)) * (1 + Random(int(v.co.x * 1e4 + v.co.y * 7e3)).uniform(-.03, .03))))
    return ob


def crown(sc, name, balls, tris, seed, bend=.42, res=.05, relief=(.05, .12), post=None):
    ob = metaball_mesh(sc, name, balls, res)
    lumpy(ob, relief[0], relief[1], seed)
    decimate(ob, tris)
    zs = [v.co.z for v in ob.data.vertices]
    centres = [(Vector((x, y, z)), (r * sx, r * sy, r * sz)) for (x, y, z, r, sx, sy, sz) in balls]
    tint(ob, canopy_tone(min(zs), max(zs), centres, seed))
    if post: post(ob)
    # bend toward a single crown centre (the cloud read), weighted with the lobes for silhouette relief
    zs = [v.co.z for v in ob.data.vertices]
    cx = sum(c[0].x for c in centres) / len(centres); cy = sum(c[0].y for c in centres) / len(centres)
    cz = (min(zs) + max(zs)) / 2
    ext = Vector((max(abs(v.co.x - cx) for v in ob.data.vertices), max(abs(v.co.y - cy) for v in ob.data.vertices), (max(zs) - min(zs)) / 2))
    soft_normals(ob, [(Vector((cx, cy, cz - ext.z * .25)), (ext.x, ext.y, ext.z))], bend)
    return ob


def claim(ob, name):
    other = bpy.data.objects.get(name)
    if other and other != ob: other.name = name + '_old'
    ob.name = name


def export(objs, fname):
    """Exports exactly `objs` through a temporary active collection (never depends on the session's selection)."""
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


def cluster(rng, cx, cy, cz, rx, ry, rz, n, rmin, rmax, squash=.85):
    """n lobes scattered on an ellipsoid shell, biased to the upper half."""
    out = []
    for i in range(n):
        a = tau * i / n + rng.uniform(-.35, .35)
        e = rng.uniform(-.25, .85)
        x = cx + cos(a) * rx * sqrt(1 - e * e) * rng.uniform(.75, 1)
        y = cy + sin(a) * ry * sqrt(1 - e * e) * rng.uniform(.75, 1)
        z = cz + e * rz
        r = rng.uniform(rmin, rmax)
        out.append((x, y, z, r, 1, 1, squash))
    return out


def build():
    sc = scene()
    leafA, leafB, leafC = material('Leaf', '598861'), material('LeafB', '84a85b'), material('LeafC', '6f9a5a')
    bark = material('Bark', '86624a', .95)
    neutral_leaf = material('Crown', 'ffffff')
    neutral_bark = material('BarkLOD', 'ffffff', .95)
    made = {}

    def tree(fname, trunk_h, base_r, branches, balls, tris, leaf, seed):
        t = trunk(sc, fname + '_bark', trunk_h, base_r, branches, seed)
        t.data.materials.append(bark); claim(t, 'Bark')
        c = crown(sc, fname + '_crown', balls, tris, seed)
        c.data.materials.append(leaf); claim(c, 'Crown')
        export([t, c], fname)
        made[fname] = (sum(len(p.vertices) - 2 for p in t.data.polygons), sum(len(p.vertices) - 2 for p in c.data.polygons))
        for o in (t, c): o.name = fname + ':' + o.name
        return t, c

    r = Random(11)
    # A: round broadleaf, the workhorse. Crown core + 7 shell lobes.
    ballsA = [(0, 0, 1.02, .42, 1.05, 1.05, .9)] + cluster(r, 0, 0, 1.02, .38, .36, .30, 7, .22, .30)
    tree('forest_tree_a', .95, .085, [(.58, .4, .28, 1.3), (.64, 2.6, .25, 1.3), (.72, 4.3, .22, 1.5)], ballsA, 700, leafA, 11)
    # B: taller oval, stacked tiers so it reads differently in the ring.
    r = Random(23)
    ballsB = [(0, 0, 1.05, .36, 1, 1, 1.1), (0.02, -.01, 1.45, .30, 1, 1, 1.0)] + cluster(r, 0, 0, 1.0, .30, .30, .26, 5, .2, .26) \
        + cluster(r, 0, 0, 1.48, .24, .24, .22, 4, .17, .22)
    tree('forest_tree_b', 1.35, .08, [(.5, 1.1, .3, 1.2), (.66, 3.9, .26, 1.1)], ballsB, 760, leafB, 23)
    # C: wide, spreading, two-lobed crown on a forked trunk (new silhouette; also the blossom tree).
    r = Random(37)
    ballsC = [(-.26, .05, 1.0, .34, 1.1, 1, .8), (.28, -.04, 1.06, .36, 1.1, 1, .8), (0, 0, 1.22, .30, 1, 1, .85)] \
        + cluster(r, 0, 0, 1.02, .58, .42, .22, 8, .18, .25, .8)
    tree('forest_tree_c', .95, .09, [(.45, .1, .36, 1.35), (.5, 3.3, .34, 1.4), (.62, 1.7, .26, 1.6), (.68, 4.9, .26, 1.5)], ballsC, 820, leafC, 37)

    # Blossom: the hollow's hero. Many small puffs (cherry clusters) on a wide dome, real pinks baked into the tint so the
    # crevices read deep rose and the tops near-white; material stays white. Forked trunk from C.
    r = Random(51)
    ballsP = [(-.2, .04, 1.02, .3, 1.1, 1, .75), (.24, -.03, 1.06, .32, 1.1, 1, .75), (0, 0, 1.2, .28, 1, 1, .8)] \
        + cluster(r, 0, 0, 1.06, .56, .44, .24, 11, .13, .18, .85) + cluster(r, 0, 0, 1.24, .32, .28, .14, 6, .12, .16, .85)
    deep, mid, pale = lin('b5507f'), lin('ec9dbd'), lin('fde0ea')
    def pinks(ob):
        me = ob.data; a = me.color_attributes['Tint']
        fr = Random(52)
        for i, v in enumerate(me.vertices):
            t0 = max(0, min(1, (a.data[i].color[0] - .42) / .58))
            col = [deep[k] + (mid[k] - deep[k]) * min(1, t0 * 1.6) for k in range(3)]
            if t0 > .62: col = [col[k] + (pale[k] - col[k]) * min(1, (t0 - .62) * 2.2) for k in range(3)]
            g = 1 + fr.uniform(-.03, .03)
            a.data[i].color = (*[min(1, x * g) for x in col], 1)
    pt = trunk(sc, 'blossom_bark', .95, .09, [(.45, .1, .36, 1.35), (.5, 3.3, .34, 1.4), (.62, 1.7, .26, 1.6), (.68, 4.9, .26, 1.5)], 37)
    pt.data.materials.append(material('BlossomBark', '6f4e3f', .95)); claim(pt, 'Bark')
    pc = crown(sc, 'blossom_crown', ballsP, 1100, 51, bend=.32, res=.04, relief=(.035, .07), post=pinks)
    pc.data.materials.append(material('Blossom', 'ffffff')); claim(pc, 'Crown')
    export([pt, pc], 'blossom_tree')
    made['blossom_tree'] = (sum(len(p.vertices) - 2 for p in pt.data.polygons), sum(len(p.vertices) - 2 for p in pc.data.polygons))
    for o in (pt, pc): o.name = 'blossom_tree:' + o.name

    # LOD: three-lobe crown, neutral tints (runtime sets sage/olive/blossom), ~150 tris crown.
    r = Random(5)
    t = trunk(sc, 'lod_bark', .9, .08, [], 5, sides=6)
    t.data.materials.append(neutral_bark); claim(t, 'Bark')
    ballsL = [(0, 0, 1.0, .42, 1, 1, .9), (-.2, .1, 1.18, .28, 1, 1, .9), (.22, -.08, 1.12, .3, 1, 1, .9), (.04, .2, .9, .26, 1, 1, .85)]
    c = crown(sc, 'lod_crown', ballsL, 112, 5, bend=.62, res=.08, relief=(.035, .18))
    c.data.materials.append(neutral_leaf); claim(c, 'Crown')
    export([t, c], 'forest_tree_lod')
    made['forest_tree_lod'] = (sum(len(p.vertices) - 2 for p in t.data.polygons), sum(len(p.vertices) - 2 for p in c.data.polygons))
    for o in (t, c): o.name = 'forest_tree_lod:' + o.name

    # Bushes: low clumpy domes. Real colour in the vertex tint (material white); flowering variant gets cream/pink specks.
    bush_mat = material('Bush', 'ffffff')
    def bush(fname, seed, flowers):
        rb = Random(seed)
        balls = [(0, 0, .16, .3, 1.15, 1.05, .8)] + cluster(rb, 0, 0, .18, .32, .28, .14, 6, .16, .22, .8)
        dark, light = lin('3f6e49'), lin('86ad62')
        def post(b):
            me = b.data; a = me.color_attributes['Tint']
            zs = [v.co.z for v in me.vertices]; z0, z1 = min(zs), max(zs)
            for i, v in enumerate(me.vertices):
                t0 = a.data[i].color[0]
                h = (v.co.z - z0) / (z1 - z0)
                col = [dark[k] + (light[k] - dark[k]) * min(1, max(0, h * .55 + (t0 - .55) * 1.3)) for k in range(3)]
                a.data[i].color = (*col, 1)
            if not flowers: return
            # Little daisies: a cupped 5-petal star (10 tris) on the upper surface, own vertices so the colour stays crisp.
            bm = bmesh.new(); bm.from_mesh(me); bm.verts.ensure_lookup_table()
            layer = bm.verts.layers.float_color['Tint']
            fr = Random(seed + 9)
            cand = [v for v in bm.verts if v.normal.z > .25 and (v.co.z - z0) / (z1 - z0) > .3]
            fr.shuffle(cand)
            for v in cand[:22]:
                n = v.normal.normalized(); t1 = n.orthogonal().normalized(); t2 = n.cross(t1)
                petal = lin('f7f1dc') if fr.random() < .7 else lin('f3b9cc')
                size = fr.uniform(.022, .032)
                c = bm.verts.new(v.co + n * .014); c[layer] = (*lin('f2c94c'), 1)
                ring = []
                for k in range(10):
                    ang = tau * k / 10 + fr.uniform(0, .6)
                    rr = size * (1 if k % 2 == 0 else .42)
                    q = bm.verts.new(v.co + n * (.006 + .006 * (k % 2 == 0)) + (t1 * cos(ang) + t2 * sin(ang)) * rr)
                    q[layer] = (*petal, 1); ring.append(q)
                for k in range(10):
                    bm.faces.new((c, ring[k], ring[(k + 1) % 10]))
            bm.to_mesh(me); bm.free()
            for p in me.polygons: p.use_smooth = True
        b = crown(sc, fname, balls, 380, seed, bend=.5, res=.045, relief=(.03, .08), post=post)
        b.data.materials.append(bush_mat)
        export([b], fname)
        made[fname] = (0, sum(len(p.vertices) - 2 for p in b.data.polygons))
    bush('garden_bush', 71, False)
    bush('garden_bush_flower', 83, True)
    return made


def soften_pine(sc):
    """woodland_pine (build_woodland.py) keeps its tiers but gets normals bent toward a cone around the trunk, so the tiers
    shade as soft rounded skirts instead of faceted shards. Idempotent: always starts from the true geometric normals."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(OUT / 'woodland_pine.glb'), merge_vertices=True)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == 'MESH']
    for o in new:
        for c in list(o.users_collection): c.objects.unlink(o)
        sc.collection.objects.link(o)
    for ob in meshes:
        me = ob.data
        me.transform(ob.matrix_world); ob.matrix_world.identity()
        for p in me.polygons: p.use_smooth = True
        zs = [v.co.z for v in me.vertices]; z0, z1 = min(zs), max(zs)
        # Per-face colour jitter split every vertex, which is what read as flat facets: weld colour + normal per position.
        groups = {}
        for v in me.vertices: groups.setdefault(tuple(round(c, 4) for c in v.co), []).append(v.index)
        ca = me.color_attributes.active_color
        if ca is not None:
            dom = ca.domain
            vals = [list(d.color) for d in ca.data]
            if dom == 'CORNER':
                per_v = {}
                for l in me.loops: per_v.setdefault(l.vertex_index, []).append(vals[l.index])
                vcol = {i: [sum(c[k] for c in cs) / len(cs) for k in range(4)] for i, cs in per_v.items()}
            else:
                vcol = {i: vals[i] for i in range(len(vals))}
            gcol = {}
            for key, ids in groups.items():
                cs = [vcol[i] for i in ids if i in vcol]
                if cs: gcol[key] = [sum(c[k] for c in cs) / len(cs) for k in range(4)]
            keyof = {i: key for key, ids in groups.items() for i in ids}
            if dom == 'CORNER':
                for l in me.loops: ca.data[l.index].color = gcol[keyof[l.vertex_index]]
            else:
                for i in range(len(vals)): ca.data[i].color = gcol[keyof[i]]
        gnorm = {key: sum((me.vertices[i].normal for i in ids), Vector()).normalized() for key, ids in groups.items()}
        out = []
        for v in me.vertices:
            vn = gnorm[tuple(round(c, 4) for c in v.co)]
            h = (v.co.z - z0) / (z1 - z0)
            radial = Vector((v.co.x, v.co.y, .0))
            if radial.length < 1e-4 or h < .2:   # trunk: welded smooth normal
                out.append(vn); continue
            radial = Vector((radial.x, radial.y, radial.length * .9)).normalized()
            out.append((vn * .3 + radial * .7).normalized())
        me.normals_split_custom_set_from_vertices(out)
    for o in new:
        if o.type != 'MESH': bpy.data.objects.remove(o, do_unlink=True)
    export(meshes, 'woodland_pine')
    n = sum(len(p.vertices) - 2 for o in meshes for p in o.data.polygons)
    for o in meshes: o.name = 'woodland_pine:' + o.name
    return n


if __name__ == '__main__' or True:
    made = build()
    sc = _Sc.__new__(_Sc); sc.collection = bpy.data.collections['Kindred canopy']
    print('canopy build', made, 'pine', soften_pine(sc))
