"""The Python copy of rust-kernels' ``hash-kernels`` v1 (moritzbrantner/rust-kernels#249, #253).

Integer-only, counter-based hashes and 64-bit key derivation, checked bit for bit against the crate's
conformance vectors (``test/fixtures/hash-kernels/hash-v1.json``, by ``test/hash-kernels.test.ts``,
which runs ``python3 -I adapters/python/hash_kernels.py conformance <file>``). The TypeScript copy is
``src/hash-kernels.ts``. Standard library only, so a Blender kit can load it as a Python input.

Conventions, as in the Rust reference: u32 and u64 values are non-negative ints; signed cell coordinates
enter as their two's-complement u32 bits (``ix & 0xFFFFFFFF``); all arithmetic wraps modulo 2**32 or
2**64; floats come only from finished hash bits, through ``unit_f32`` and ``unit_f64``.

``pcg3d`` and ``pcg4d`` mix fully across neighbouring inputs (the low 16 bits of each lane), but a flip of
an input's high bits reaches only the output's higher bits. Take values from the top bits (``unit_f32``,
``unit_f64`` or ``h >> (32 - n)`` for an n-bit choice), never with ``% n`` or a low-bit mask.
``derive_key``, ``stream_key`` and the 64-bit finalisers mix fully.
"""

import json
import struct
import sys

M32 = 0xFFFFFFFF
M64 = 0xFFFFFFFFFFFFFFFF
GOLDEN_GAMMA = 0x9E3779B97F4A7C15
KEY_DERIVATION_TAG = b"rust-kernels.derive_key.v1"
_PCG_MULTIPLIER = 1664525
_PCG_INCREMENT = 1013904223
_FNV64_OFFSET = 0xCBF29CE484222325
_FNV64_PRIME = 0x100000001B3


def pcg3d(v):
    """pcg3d (Jarzynski & Olano, JCGT 9(3), 2020): three u32 lanes in, three out."""
    x, y, z = ((c * _PCG_MULTIPLIER + _PCG_INCREMENT) & M32 for c in v)
    x = (x + y * z) & M32
    y = (y + z * x) & M32
    z = (z + x * y) & M32
    x ^= x >> 16
    y ^= y >> 16
    z ^= z >> 16
    x = (x + y * z) & M32
    y = (y + z * x) & M32
    z = (z + x * y) & M32
    return [x, y, z]


def pcg4d(v):
    """pcg4d (Jarzynski & Olano, JCGT 2020): four u32 lanes in and out."""
    x, y, z, w = ((c * _PCG_MULTIPLIER + _PCG_INCREMENT) & M32 for c in v)
    x = (x + y * w) & M32
    y = (y + z * x) & M32
    z = (z + x * y) & M32
    w = (w + y * z) & M32
    x ^= x >> 16
    y ^= y >> 16
    z ^= z >> 16
    w ^= w >> 16
    x = (x + y * w) & M32
    y = (y + z * x) & M32
    z = (z + x * y) & M32
    w = (w + y * z) & M32
    return [x, y, z, w]


def lowbias32(x):
    """Chris Wellons' lowbias32: a 32-bit bijective finaliser."""
    x &= M32
    x ^= x >> 16
    x = (x * 0x7FEB352D) & M32
    x ^= x >> 15
    x = (x * 0x846CA68B) & M32
    return x ^ (x >> 16)


def splitmix64(x):
    """SplitMix64 as a stateless function: mix(x + GOLDEN_GAMMA)."""
    z = (x + GOLDEN_GAMMA) & M64
    z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & M64
    z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & M64
    return z ^ (z >> 31)


def fmix64(x):
    """MurmurHash3's 64-bit finaliser: a bijection with fmix64(0) == 0."""
    x &= M64
    x ^= x >> 33
    x = (x * 0xFF51AFD7ED558CCD) & M64
    x ^= x >> 33
    x = (x * 0xC4CEB9FE1A85EC53) & M64
    return x ^ (x >> 33)


def _fnv(h, data):
    for byte in data:
        h = ((h ^ byte) * _FNV64_PRIME) & M64
    return h


def _field(h, data):
    return _fnv(_fnv(h, struct.pack("<Q", len(data))), data)


def _bytes(value):
    return value.encode("utf-8") if isinstance(value, str) else bytes(value)


def derive_key(parent, domain, label):
    """The key of ``label`` in ``domain`` below ``parent`` (strings are UTF-8): a versioned,
    domain-separated FNV-1a of ``field(tag) || parent (u64 LE) || field(domain) || field(label)``,
    finished with fmix64."""
    h = _field(_FNV64_OFFSET, KEY_DERIVATION_TAG)
    h = _fnv(h, struct.pack("<Q", parent & M64))
    h = _field(h, _bytes(domain))
    h = _field(h, _bytes(label))
    return fmix64(h)


def stream_key(key, stream):
    """An independent 64-bit key per numbered stream of ``key``: fmix64(key ^ splitmix64(stream))."""
    return fmix64((key & M64) ^ splitmix64(stream & M32))


def cell_hash2(key, ix, iy, stream):
    """128 hash bits for cell (ix, iy): pcg4d([ix, iy, k.lo, k.hi]) with k = stream_key(key, stream)."""
    k = stream_key(key, stream)
    return pcg4d([ix & M32, iy & M32, k & M32, k >> 32])


def cell_hash3(key, ix, iy, iz, stream):
    """128 hash bits for cell (ix, iy, iz): two pcg4d rounds, the second with k.hi folded in."""
    k = stream_key(key, stream)
    h = pcg4d([ix & M32, iy & M32, iz & M32, k & M32])
    return pcg4d([h[0], h[1], h[2], h[3] ^ (k >> 32)])


def cell_key2(key, ix, iy, stream):
    """A 64-bit key for cell (ix, iy): lanes 0 (low word) and 1 of cell_hash2."""
    h = cell_hash2(key, ix, iy, stream)
    return h[0] | (h[1] << 32)


def cell_key3(key, ix, iy, iz, stream):
    """A 64-bit key for cell (ix, iy, iz): lanes 0 (low word) and 1 of cell_hash3."""
    h = cell_hash3(key, ix, iy, iz, stream)
    return h[0] | (h[1] << 32)


def unit_f32(bits):
    """A uniform value in [0, 1) from the top 24 bits: exact, an f32, never 1."""
    return ((bits & M32) >> 8) * (1.0 / 16777216.0)


def unit_f64(bits):
    """A uniform value in [0, 1) from the top 53 bits: exact and never 1."""
    return ((bits & M64) >> 11) * (1.0 / 9007199254740992.0)


def _u64(text):
    return int(text, 16)


def _check(name, got, want, case):
    if got != want:
        raise AssertionError(f"{name}{case}: {got!r} != {want!r}")


def conformance(path):
    """Checks every vector of a hash-conformance v1 file; returns how many it checked."""
    with open(path, encoding="utf-8") as handle:
        data = json.load(handle)
    if data["schema"] != "rust-kernels.hash-conformance.v1":
        raise AssertionError(f"unknown schema {data['schema']}")
    _check("keyDerivationTag", bytes.fromhex(data["keyDerivationTag"]), KEY_DERIVATION_TAG, "")
    f = data["functions"]
    count = 0
    for name, fn in (("pcg3d", pcg3d), ("pcg4d", pcg4d)):
        for case in f[name]:
            _check(name, fn(case["in"]), case["out"], case["in"])
            count += 1
    for case in f["lowbias32"]:
        _check("lowbias32", lowbias32(case["in"]), case["out"], case["in"])
        count += 1
    for name, fn in (("splitmix64", splitmix64), ("fmix64", fmix64)):
        for case in f[name]:
            _check(name, fn(_u64(case["in"])), _u64(case["out"]), case["in"])
            count += 1
    for case in f["derive_key"]:
        c = case["in"]
        got = derive_key(_u64(c["parent"]), bytes.fromhex(c["domain"]), bytes.fromhex(c["label"]))
        _check("derive_key", got, _u64(case["out"]), c)
        count += 1
    for case in f["stream_key"]:
        c = case["in"]
        _check("stream_key", stream_key(_u64(c["key"]), c["stream"]), _u64(case["out"]), c)
        count += 1
    for case in f["cell_hash2"]:
        c = case["in"]
        _check("cell_hash2", cell_hash2(_u64(c["key"]), c["ix"], c["iy"], c["stream"]), case["out"], c)
        count += 1
    for case in f["cell_hash3"]:
        c = case["in"]
        _check("cell_hash3", cell_hash3(_u64(c["key"]), c["ix"], c["iy"], c["iz"], c["stream"]), case["out"], c)
        count += 1
    for case in f["unit_f32"]:
        _check("unit_f32", unit_f32(case["in"]), case["out"], case["in"])
        count += 1
    for case in f["unit_f64"]:
        _check("unit_f64", unit_f64(_u64(case["in"])), case["out"], case["in"])
        count += 1
    return count


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] != "conformance":
        sys.exit("usage: hash_kernels.py conformance <hash-v1.json>")
    print(json.dumps({"checked": conformance(sys.argv[2])}))
