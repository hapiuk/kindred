"""Kindred opaque scenery meshes. Run with `blender -b -P assets/blender/garden-foliage.py` from the repo root.
Also executable in a live Blender session; removes/replaces only its own temporary collection.
"""
from pathlib import Path
from math import cos, sin, tau
from random import Random
import bpy
from mathutils import Vector

ROOT = Path.cwd()

def linear(c):
    return tuple((v / 255 / 12.92 if v < 11 else ((v / 255 + .055) / 1.055) ** 2.4) for v in c)

def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))

class Shape:
    def __init__(self):
        self.verts, self.faces, self.colors = [], [], []

    def point(self, p, col):
        self.verts.append(p)
        self.colors.append((*col, 1))
        return len(self.verts) - 1

    def skin(self, sides, rings, guides, palette, seed, caps=True, bottom_cap=True):
        rng = Random(seed)
        levels = []
        for r, (z, radius, cx, cy, height_wobble, width_wobble) in enumerate(rings):
            ring = []
            for i in range(sides):
                a = tau * (i + (r % 2) * .23) / sides
                k, l = guides[i]
                rr = radius * (1 + k * width_wobble)
                zv = z + l * height_wobble
                tone = max(0, min(1, r / max(1, len(rings) - 1) * .70 + .17 + .19 * k + rng.uniform(-.04, .04)))
                ring.append(self.point((cx + rr * cos(a), cy + rr * sin(a), zv), mix(*palette, tone)))
            levels.append(ring)
        if caps and bottom_cap:
            self.faces.append(tuple(reversed(levels[0])))
        for bottom, top in zip(levels, levels[1:]):
            for i in range(sides):
                j = (i + 1) % sides
                self.faces.append((bottom[i], bottom[j], top[j], top[i]))
        if caps:
            self.faces.append(tuple(levels[-1]))
        return levels

    def make(self, name, collection):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.verts, [], self.faces)
        mesh.update()
        color = mesh.color_attributes.new(name='Tint', type='FLOAT_COLOR', domain='POINT')
        for c, v in zip(color.data, self.colors):
            c.color = v
        for face in mesh.polygons:
            face.use_smooth = True
        obj = bpy.data.objects.new(name, mesh)
        collection.objects.link(obj)
        return obj

def brush(collection):
    mesh = Shape()
    colors = (linear((58, 103, 70)), linear((116, 151, 84)))
    tips = (linear((89, 133, 81)), linear((144, 173, 102)))
    guides = [(1,.3),(-.28,-.8),(.9,.76),(-.72,.46),(.6,-.4),(.32,-1),(-.38,-.3),(.83,.7),(-.55,.5),(.74,-.55),(.05,.52),(-.67,-.35)]
    shell = mesh.skin(12, [(0,.23,-.015,.015,0,.14),(.18,.43,0,0,.08,.18),(.37,.35,.025,0,.075,.24),(.56,.15,-.025,.04,.06,.28)], guides, colors, 44, bottom_cap=False)
    # Nested younger growth gives a lopsided outline and soft occlusion-colored pockets,
    # rather than making every hedge plant a uniformly lit radial lump.
    mesh.skin(6, [(.01,.135,-.24,.155,.005,.13),(.20,.232,-.29,.15,.05,.15),(.35,.10,-.32,.155,.035,.22)],
              guides[2:8], (linear((58,100,74)),linear((98,144,91))), 122, bottom_cap=False)
    mesh.skin(6, [(.045,.114,.23,-.175,.017,.15),(.27,.209,.26,-.19,.06,.17),(.42,.085,.285,-.19,.035,.24)],
              guides[:6], (linear((64,105,69)),linear((132,161,90))), 53, bottom_cap=False)
    # Narrow folded leaf clusters interrupt the surface. True cut silhouettes, no alpha textures.
    rng = Random(209)
    for i in range(12):
        a = tau * i / 12
        normal = Vector((cos(a), sin(a), .60)).normalized()
        side = Vector((-sin(a), cos(a), 0))
        up = normal.cross(side)
        p = Vector(mesh.verts[shell[2][i]]) + normal * rng.uniform(-.004,.024)
        turn = rng.uniform(-.70,.55)
        along = up*cos(turn) + side*sin(turn)
        cross = side*cos(turn) - up*sin(turn)
        leaf_length = rng.uniform(.105,.173)
        anchor = p - along * .047 + side * rng.uniform(-.05,.05)
        off = anchor + along * leaf_length * .53
        c = mix(*tips, rng.uniform(.22,.68))
        tip = mesh.point(anchor + along * leaf_length + normal*.027, c)
        left = mesh.point(off - cross * .030, c)
        heel = mesh.point(anchor - normal*.019, colors[0])
        right = mesh.point(off + cross * .030, c)
        mid = mesh.point(off + normal*.022, mix(c, tips[1], .38))
        mesh.faces.extend([(heel,right,mid),(right,tip,mid),(tip,left,mid),(left,heel,mid)])
    return [mesh.make('Bush · opaque foliage', collection)]

def distant_tree(collection):
    # Neutral vertex tints: runtime material supplies sage, olive or blossom color.
    canopy = Shape(); bark = Shape()
    canopy.skin(8, [(.57,.25,.013,0,.05,.26),(.86,.50,.015,0,.095,.18),
                    (1.13,.38,-.045,.025,.09,.22),(1.27,.13,-.065,.06,.048,.25)],
                [(1,.42),(-.18,-.50),(.75,1),(-.33,-.48),(.52,.68),(-.7,.20),(.76,-.70),(-.22,-.4)],
                ((.62,.67,.57),(1,1,.97)), 154)
    bark.skin(6, [(0,.126,0,0,0,.34),(.23,.074,.019,-.008,0,.19),(.89,.039,-.09,.06,.06,.20)],
              [(1,0),(-.1,-.76),(.46,.26),(-.45,1),(.5,.48),(-.39,-.4)], ((.56,.52,.49),(1,.95,.9)), 155, caps=False)
    return [bark.make('Bark', collection), canopy.make('Crown', collection)]

def export(output):
    collection = bpy.data.collections.new('Kindred foliage export (temporary)')
    bpy.context.scene.collection.children.link(collection)
    prior = list(bpy.context.selected_objects)
    active = bpy.context.view_layer.objects.active
    try:
        for name, build in [('garden_bush', brush), ('forest_tree_lod', distant_tree)]:
            for obj in bpy.context.selected_objects: obj.select_set(False)
            objs = build(collection)
            for obj in objs: obj.select_set(True)
            bpy.context.view_layer.objects.active = objs[0]
            bpy.ops.export_scene.gltf(filepath=str(output/f'{name}.glb'), export_format='GLB', use_selection=True,
                                      export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_yup=True)
            for obj in objs:
                mesh = obj.data
                bpy.data.objects.remove(obj, do_unlink=True)
                bpy.data.meshes.remove(mesh)
    finally:
        bpy.data.collections.remove(collection)
        for obj in prior: obj.select_set(True)
        bpy.context.view_layer.objects.active = active

if __name__ == '__main__':
    export(ROOT / 'public' / 'room')
