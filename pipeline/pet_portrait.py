"""Matte a black/white render pair (pipeline/capture-pet-art.cjs) and frame it like a reference portrait.
The cat is scaled so its alpha bounding box has the reference's height and centred on the reference box,
on a transparent canvas of the reference's size (512x512 RGBA).
usage: pet_portrait.py <black.png> <white.png> <reference portrait.png> <out.png>"""
import os
import sys

from PIL import Image

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'website', 'tools'))
from matte_hero import matte  # noqa: E402  (alpha = 1 - (white - black), colour un-premultiplied)

black, white, ref_path, out = sys.argv[1:5]
im = matte(black, white)
ref = Image.open(ref_path).convert('RGBA')
rb = ref.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
sb = im.getchannel('A').point(lambda v: 255 if v > 8 else 0).getbbox()
cat = im.crop(sb)
k = (rb[3] - rb[1]) / cat.height
cat = cat.resize((round(cat.width * k), round(cat.height * k)), Image.LANCZOS)
canvas = Image.new('RGBA', ref.size, (0, 0, 0, 0))
cx, cy = (rb[0] + rb[2]) / 2, (rb[1] + rb[3]) / 2
canvas.alpha_composite(cat, (round(cx - cat.width / 2), round(cy - cat.height / 2)))
canvas.save(out, optimize=True)
print(os.path.basename(out), canvas.size, 'ref box', rb, '-> new box', canvas.getchannel('A').getbbox())
