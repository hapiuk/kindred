"""Procedural Kindred woodland accents, metres / Z-up in Blender. Run from any Blender Python console."""
from math import cos, sin, tau
from pathlib import Path
from random import Random
import bpy

ROOT = Path(globals().get('__file__', '')).resolve().parents[2]
OUT = ROOT / 'public' / 'room'


def linear(x):
    return x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4


class Model:
    def __init__(self, seed):
        self.v, self.f, self.c, self.s = [], [], [], []
        self.rand = Random(seed)

    def add(self, verts, faces, color, smooth=True, variation=.07):
        base = len(self.v)
        self.v.extend(verts)
        self.f.extend(tuple(base + i for i in f) for f in faces)
        rgb = tuple(linear(int(color[i:i + 2], 16) / 255) for i in (0, 2, 4))
        for _ in faces:
            gain = self.rand.uniform(1 - variation, 1 + variation)
            self.c.append((*[x * gain for x in rgb], 1))
            self.s.append(smooth)

    def rings(self, profile, n, color, wobble=.15, smooth=True):
        # Profile is (centre x, centre y, height, radius, aspect).
        angles = [tau * i / n for i in range(n)]
        r = [self.rand.uniform(1 - wobble, 1 + wobble) for _ in angles]
        vs = [(x + cos(a) * rad * u, y + sin(a) * rad * aspect * u, z)
              for x, y, z, rad, aspect in profile for a, u in zip(angles, r)]
        fs = [tuple(reversed(range(n)))]
        for j in range(len(profile) - 1):
            for k in range(n):
                a, b = j*n+k, j*n+(k+1)%n
                fs.append((a, b, b+n, a+n))
        fs.append(tuple(range(len(vs)-n, len(vs))))
        self.add(vs, fs, color, smooth, .12)

    def export(self, name):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.v, [], self.f)
        mesh.update()
        colors = mesh.color_attributes.new(name='Woodland pigments', type='FLOAT_COLOR', domain='CORNER')
        for p, c, smooth in zip(mesh.polygons, self.c, self.s):
            p.use_smooth = smooth
            for i in p.loop_indices:
                colors.data[i].color = c
        mat = bpy.data.materials.get('Kindred woodland pigments') or bpy.data.materials.new('Kindred woodland pigments')
        mat.use_nodes = True
        bsdf = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        bsdf.inputs['Roughness'].default_value = .92
        attr = next((n for n in mat.node_tree.nodes if n.type == 'VERTEX_COLOR'), None) or mat.node_tree.nodes.new('ShaderNodeVertexColor')
        attr.layer_name = colors.name
        mat.node_tree.links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
        mesh.materials.append(mat)
        ob = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(ob)
        # Isolated export; keep the live session's original selection and active object.
        old = list(bpy.context.selected_objects)
        active = bpy.context.view_layer.objects.active
        for item in old:
            item.select_set(False)
        try:
            ob.select_set(True)
            bpy.context.view_layer.objects.active = ob
            bpy.ops.export_scene.gltf(filepath=str(OUT / (name + '.glb')), use_selection=True, export_materials='EXPORT')
        finally:
            bpy.data.objects.remove(ob, do_unlink=True)
            bpy.data.meshes.remove(mesh)
            for item in old:
                item.select_set(True)
            bpy.context.view_layer.objects.active = active


def fern():
    m = Model(8)
    for k in range(6):
        a = k * tau / 6 + m.rand.uniform(-.2, .2)
        span, h = m.rand.uniform(.19, .30), m.rand.uniform(.19, .32)
        def at(t, w, lift):
            return (cos(a)*span*t - sin(a)*w, sin(a)*span*t + cos(a)*w, h*(1.75*t - .78*t*t) + lift)
        m.add([at(0,-.009,0), at(0,.009,0), at(.57,.007,0), at(1,0,0), at(.57,-.007,0)],
              [(0,1,2,4), (4,2,3)], '81a754', False)
        for j in range(1, 6):
            u = j/6.4
            for sign in (-1, 1):
                w = sign*(.071 - .041*u)*(1 if j > 1 else .75)
                verts = [at(u-.09, 0, 0), at(u, w*.66, .009), at(u+.085, w, .017),
                         at(u+.071, w*.25, .006), at(u+.013, w*.36, .025)]
                faces = [(0,1,4), (1,2,4), (2,3,4), (3,0,4)]
                if sign < 0:
                    faces = [f[::-1] for f in faces]
                m.add(verts, faces, ['5b9050','6fa15b','78a959','55925d'][k%4], False)
    m.export('woodland_fern')


def stone():
    m = Model(43)
    m.rings([(-.02,0,-.035,.18,.78),(0,0,.045,.265,.79),(.014,-.016,.147,.229,.78),(-.05,.008,.209,.13,.8)], 7, '8b9285', .21, False)
    m.rings([(.242,.067,-.018,.105,.83),(.254,.06,.054,.111,.77),(.236,.042,.102,.062,.8)], 6, 'a6a48e', .2, False)
    m.rings([(-.03,.022,.177,.122,.74),(-.06,.018,.208,.111,.79),(-.079,.008,.218,.072,.55)], 7, '729450', .37, False)
    m.export('woodland_stone')


def spire():
    m = Model(19)
    m.rings([(0,0,0,.015,1),(.008,0,.245,.012,1),(-.019,.004,.60,.007,1)], 5, '608057')
    for k in range(4):
        a=k*tau*.382
        v=lambda r,s,z:(cos(a)*r-sin(a)*s,sin(a)*r+cos(a)*s,z)
        z=.065+k*.042
        m.add([v(0,0,z),v(.095,.033,z+.065),v(.142,0,z+.12),v(.065,-.032,z+.06),v(.068,0,z+.095)],
              [(0,3,4),(3,2,4),(2,1,4),(1,0,4)], '739a59', False)
    for k in range(10):
        z=.277+k*.032
        a=k*tau*.382
        r=max(.020,.047-k*.0025)
        x,y=cos(a)*r*.85,sin(a)*r*.85
        m.rings([(x,y,z-.023,r*.43,.93),(x*1.30,y*1.3,z-.013,r*.8,.90),(x*.8,y*.8,z+.016,r*.66,.92),(x*.4,y*.4,z+.027,r*.25,1)],
                5,['a5669f','c485bf','d49fc9','d6acdd'][min(3,k//3)])
    m.export('woodland_spire')


def pine():
    m = Model(73)
    m.rings([(0,0,-.025,.19,1),(0,0,.16,.135,1),(.025,.012,.75,.082,1),(.047,0,1.5,.041,1)], 8, '815c49', .23)
    for j, (z,w,h) in enumerate(((.49,.62,.70),(.83,.54,.74),(1.14,.448,.73),(1.44,.337,.65),(1.72,.228,.61))):
        n, phase = 10, j*.26
        vs=[]
        for k,(up,mul) in enumerate(((0,.60),(.20,1),(.50,.66),(.76,.38),(1,.03))):
            for i in range(n):
                a = i*tau/n + phase
                r = w*mul*(1+m.rand.uniform(-.095,.095))
                zz = z+up*h+(.10 if i%2 else -.025)*(1-up)*(1 if k<2 else .5)
                vs.append((cos(a)*r+.038*j,sin(a)*r*.92,zz))
        fs=[tuple(reversed(range(n)))]
        for k in range(4):
            for i in range(n):
                a,b=k*n+i,k*n+(i+1)%n
                fs.append((a,b,b+n,a+n))
        fs.append(tuple(range(40,50)))
        m.add(vs, fs, ['486f56','4d785a','588463','608c65','6e996c'][j], True, .18)
    m.export('woodland_pine')


fern()
stone()
spire()
pine()
