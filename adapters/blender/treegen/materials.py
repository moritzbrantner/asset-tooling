"""Generic TreeGen materials. They read the look from attributes the node groups store, so one
material serves every species and a GLB export keeps the colour (Col) even without these shaders.

  Col          viewer colour (bark with coarse furrows, leaf, shoot) FLOAT_COLOR
  bark_plate   bark ridge colour                               FLOAT_COLOR
  bark_furrow  furrow colour                                   FLOAT_COLOR
  bark_coord   seamless bark coordinate                        FLOAT_VECTOR
  bark_a       ridge scale, ridge stretch, furrow width        FLOAT_VECTOR
  bark_b       ridge wobble, lichen, lenticels                 FLOAT_VECTOR
  bark_c       ridge breaks, algae, moss                       FLOAT_VECTOR
  bark_top     weathered ridge-top colour                      FLOAT_COLOR
  bark_h       modelled relief (trunk and limbs)               FLOAT
  leaf_look    veins, translucency, roughness                  FLOAT_VECTOR
  leaf_rand    per shoot random (instance)   leaf_var  per leaf random
"""
import math

import bpy

from builder import B
from nodes import MAT_BARK, MAT_LEAF, MAT_TWIG, bark_color, bark_height


def _tree(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.node_tree.nodes.clear()
    try:
        mat.use_backface_culling = False
    except AttributeError:
        pass
    return mat, B(mat.node_tree)


def _attr(b, name, out="Vector"):
    return b.make("ShaderNodeAttribute", out=out, attribute_name=name, attribute_type="GEOMETRY")


def _output(b, shader):
    o = b.node("ShaderNodeOutputMaterial")
    b.L.new(shader, o.inputs["Surface"])


def build_bark():
    mat, b = _tree(MAT_BARK)
    plate, furrow = _attr(b, "bark_plate", "Color"), _attr(b, "bark_furrow", "Color")
    top = _attr(b, "bark_top", "Color")
    scale, zs, width = b.sep(_attr(b, "bark_a"))
    wobble, lichen, lenticels = b.sep(_attr(b, "bark_b"))
    breaks, algae, moss_amt = b.sep(_attr(b, "bark_c"))
    raw = _attr(b, "bark_coord")
    # the same relief the geometry is displaced by, here per pixel
    h = bark_height(b, raw, scale, zs, width, wobble, breaks)
    ridge = h
    col = bark_color(b, h, furrow, plate, top)
    flakes = b.noise3(b.vscale(raw, scale), 24.0, 6.0, 0.62)
    col = b.mixc(0.4, col, b.mixc(flakes, b.mixc(0.55, col, (0, 0, 0)), col))
    fibre = b.noise3(b.vmul(b.vscale(raw, scale), (1.0, 1.0, 0.15)), 14.0, 4.0, 0.5)
    col = b.mixc(b.mul(fibre, 0.2), col, (0.5, 0.48, 0.44), blend="SOFT_LIGHT")
    pos = b.make("ShaderNodeNewGeometry", out="Position")
    _, ny, nz = b.sep(b.make("ShaderNodeNewGeometry", out="Normal"))
    _, _, pz = b.sep(pos)
    # green algae deep in the furrows and on the weather side (-Y)
    an = b.noise3(pos, 5.0, 5.0, 0.6)
    amask = b.add(b.mul(b.maprange(h, 0.5, 0.1), 0.6), b.mul(b.maprange(ny, 0.2, -0.9), 0.55))
    amask = b.m("MULTIPLY", b.mul(amask, b.maprange(an, 0.35, 0.65)), algae, clamp=True)
    col = b.mixc(amask, col, b.mixc(an, (0.02, 0.04, 0.012), (0.05, 0.075, 0.02)))
    # birch: horizontal lenticels and black fissured patches, strongest low on the stem
    lent = b.maprange(b.noise3(b.vmul(raw, (0.6, 0.6, 14.0)), 2.0, 2.0, 0.5), 0.6, 0.66)
    col = b.mixc(b.mul(b.mul(lent, 0.85), lenticels), col, (0.05, 0.045, 0.04))
    patch = b.noise3(b.vmul(raw, (1.0, 1.0, 0.6)), 1.6, 3.0, 0.6)
    blk = b.maprange(b.add(patch, b.mul(b.maprange(pz, 2.0, 0.2), 0.22)), 0.68, 0.74)
    blk = b.mul(blk, lenticels)
    col = b.mixc(blk, col, (0.03, 0.03, 0.03))
    ridge = b.mix(lenticels, ridge, b.sub(1.0, blk))
    mn_ = b.noise3(pos, 1.6, 6.0, 0.65)
    moss = b.mul(b.mul(b.maprange(nz, 0.0, 0.8), b.maprange(mn_, 0.45, 0.62)), b.add(b.maprange(pz, 3.0, 0.0), 0.35))
    moss = b.m("MULTIPLY", moss, moss_amt, clamp=True)
    col = b.mixc(moss, col, b.mixc(mn_, (0.022, 0.04, 0.006), (0.06, 0.08, 0.012)))
    # pale lichen settles on the ridge tops
    lic = b.maprange(b.noise3(b.vscale(raw, 3.0), 2.5, 3.0, 0.6), 0.64, 0.72)
    lic = b.mul(b.mul(lic, lichen), b.add(0.3, b.mul(b.maprange(ridge, 0.5, 1.0), 0.7)))
    col = b.mixc(lic, col, (0.22, 0.25, 0.19))
    relief = b.add(b.mul(ridge, 0.85), b.mul(flakes, 0.15))
    bump = b.make("ShaderNodeBump", {"Height": relief, "Strength": 1.0,
                                     "Distance": b.mul(0.01, b.maprange(width, 0.0, 0.2, 0.15, 1.0))}, out="Normal")
    bsdf = b.make("ShaderNodeBsdfPrincipled", {"Base Color": col, "Roughness": 0.9, "Normal": bump}, out="BSDF")
    _output(b, bsdf)
    return mat


def build_leaf():
    mat, b = _tree(MAT_LEAF)
    base = _attr(b, "Col", "Color")
    veins_amt, transl, rough = b.sep(_attr(b, "leaf_look"))
    rnd = b.m("FRACT", b.add(_attr(b, "leaf_rand", "Fac"), b.mul(_attr(b, "leaf_var", "Fac"), 0.45)))
    hsv = b.make("ShaderNodeHueSaturation", {"Hue": b.add(0.49, b.mul(rnd, 0.025)), "Saturation": 1.0,
                                             "Value": b.add(0.85, b.mul(rnd, 0.3)), "Color": base}, out="Color")
    u, v, _ = b.sep(b.make("ShaderNodeUVMap", out="UV", uv_map="UVMap"))
    du = b.m("ABSOLUTE", b.sub(u, 0.5))
    mid = b.maprange(du, 0.03, 0.0, interp="SMOOTHSTEP")
    lat = b.m("SINE", b.mul(b.sub(b.mul(v, 9.0), b.mul(du, 7.0)), math.pi))
    lat = b.mul(b.maprange(lat, 0.86, 1.0), b.maprange(du, 0.48, 0.2))
    vein = b.mul(b.mx(mid, b.mul(lat, 0.6)), b.mn(veins_amt, 1.0))
    col = b.mixc(b.mul(vein, 0.35), hsv, (0.2, 0.26, 0.07))
    col = b.mixc(b.mul(b.maprange(du, 0.25, 0.5), 0.15), col, (0.14, 0.15, 0.03))
    col = b.mixc(b.mul(b.maprange(v, 0.3, 0.0), 0.4), col, (0, 0, 0))
    back = b.make("ShaderNodeNewGeometry", out="Backfacing")
    col = b.mixc(back, col, b.mixc(0.3, col, (0.13, 0.16, 0.09)))
    bump = b.make("ShaderNodeBump", {"Height": b.sub(1.0, vein), "Strength": 0.25, "Distance": 0.002}, out="Normal")
    pr = b.make("ShaderNodeBsdfPrincipled", {"Base Color": col, "Roughness": rough, "Normal": bump,
                                             "Specular IOR Level": 0.22}, out="BSDF")
    tcol = b.mixc(0.5, base, (0.3, 0.42, 0.05))
    tcol = b.mixc(1.0, tcol, (2.2, 2.2, 2.2), blend="MULTIPLY")
    tr = b.make("ShaderNodeBsdfTranslucent", {"Color": tcol, "Normal": bump}, out="BSDF")
    mixs = b.node("ShaderNodeMixShader")
    b.feed(mixs.inputs[0], transl)
    b.L.new(pr, mixs.inputs[1])
    b.L.new(tr, mixs.inputs[2])
    _output(b, mixs.outputs[0])
    return mat


def build_twig():
    mat, b = _tree(MAT_TWIG)
    base = _attr(b, "Col", "Color")
    n = b.noise3(b.make("ShaderNodeNewGeometry", out="Position"), 30.0, 3.0, 0.5)
    col = b.mixc(b.mul(n, 0.5), base, (0.03, 0.045, 0.015))
    _output(b, b.make("ShaderNodeBsdfPrincipled", {"Base Color": col, "Roughness": 0.7}, out="BSDF"))
    return mat


def build_all():
    # materials first: node groups reference them by name
    return [build_bark(), build_leaf(), build_twig()]
