"""The seed function every procedural step draws its numbers from (Decision 5.1.i1121, asset-tooling#1121).

seeded(seed, slot, index) = hash(index, hash(slot, seed)) mod 2^24 / 2^24, where hash is Blender's Hash Value node on
integers: Bob Jenkins' lookup3, hash(value, seed) = lookup3(lookup3(value), seed). The Geometry Nodes library's Seeded
Value group (geometry_nodes/core.py) and src/seeded.ts compute the same numbers; test/blender/recipes/geometry-nodes.test.ts
compares all three bit for bit. Pure Python: a recipe loads it as a declared input, inside or outside Blender.
"""

import struct

MASK = 0xFFFFFFFF
SEEDED_RANGE = 16777216  # 2^24: the low 24 bits of a hash, which a float32 holds exactly


def _rotate(x, k):
    return ((x << k) | (x >> (32 - k))) & MASK


def _final(a, b, c):
    c ^= b; c = (c - _rotate(b, 14)) & MASK
    a ^= c; a = (a - _rotate(c, 11)) & MASK
    b ^= a; b = (b - _rotate(a, 25)) & MASK
    c ^= b; c = (c - _rotate(b, 16)) & MASK
    a ^= c; a = (a - _rotate(c, 4)) & MASK
    b ^= a; b = (b - _rotate(a, 14)) & MASK
    c ^= b; c = (c - _rotate(b, 24)) & MASK
    return c


def _word(value, name):
    if isinstance(value, bool) or not isinstance(value, int) or not -2147483648 <= value <= MASK:
        raise ValueError(f"{name} must be a 32-bit integer")
    return value & MASK


def lookup3(kx, ky=None):
    """lookup3 of one or two 32-bit words, as Blender's noise::hash computes it."""
    a = b = c = (0xDEADBEEF + ((1 if ky is None else 2) << 2) + 13) & MASK
    if ky is not None:
        b = (b + _word(ky, "ky")) & MASK
    a = (a + _word(kx, "kx")) & MASK
    return _final(a, b, c)


def hash_value(value, seed):
    """Blender's Hash Value node on an integer value with a seed, as an unsigned 32-bit number."""
    return lookup3(lookup3(_word(value, "value")), _word(seed, "seed"))


def seeded_unit(seed, slot, index):
    """The seed function in [0, 1)."""
    return (hash_value(index, hash_value(slot, seed)) % SEEDED_RANGE) / SEEDED_RANGE


def _f32(x):
    return struct.unpack("f", struct.pack("f", x))[0]


def seeded(seed, slot, index, minimum=0.0, maximum=1.0):
    """The seed function mapped to [minimum, maximum) in float32 arithmetic, as Seeded Value computes it."""
    low = _f32(minimum)
    span = _f32(_f32(maximum) - low)
    return _f32(_f32(seeded_unit(seed, slot, index) * span) + low)
