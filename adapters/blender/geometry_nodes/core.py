"""The core of the reviewed Geometry Nodes library (Decisions 5.1.i1101 and 5.1.i1122, docs/geometry-nodes.md).

The library is this directory: this module and one module per family of groups (`starter.py`, ...). Every module is
Python that builds real Geometry Nodes trees through bpy, so a change to a group is a reviewable text diff. This module
holds what every family shares:

- the tree-building helpers (`socket`, `tree`, `node`, `link`) and `Builder`, which writes arithmetic on fields as
  Math nodes, so a family reads like the formula it builds;
- the **building blocks**: small groups that family groups use as nested group nodes (`BLOCKS`). A block is never run
  as a step; the listing names it with role `block`. The first is Seeded Value, the seed function (Decision 5.1.i1121).

A family module defines `FAMILY`, `GROUPS`, `GEOMETRY_KINDS` and `build(core)`, which adds its groups to the session
(after `build_blocks()`) and returns them by name. A group's identity is the SHA-256 of this module and its own
family module (src/geometry-nodes.ts), so editing one family leaves the other families' cached runs valid.

To inspect or reshape the groups in a live Blender (Decision 5.1.7), write the library as a .blend with
`bun scripts/geometry-nodes.ts library --blend <file>`. A change found there goes back into the Python.

Group rules, checked by test/blender/recipes/geometry-nodes.test.ts:
- every group and block has a description, and every interface socket a unique name and a description;
- a group's inputs are geometry or single values of the supported socket types (float, integer, boolean, vector,
  colour, string) and its outputs are geometry; every geometry socket declares its kind in the family's
  GEOMETRY_KINDS (asset-tooling#1106);
- every number a group draws comes from Seeded Value: no group or block uses Blender's Random Value node. Built-in
  nodes that take a seed (Distribute Points on Faces) are fed one;
- no group reads files, objects, collections, images, the scene frame or the network.
"""

from __future__ import annotations

import bpy

LIBRARY_ID = "asset-tooling.geometry-nodes"
# Bump when the same group name and inputs would build different geometry; the digests change with any edit anyway.
LIBRARY_VERSION = 1

INT_MAX = 2147483647

SEEDED_VALUE = "Seeded Value"
BLOCKS = (SEEDED_VALUE,)
# 2^24: the seed function keeps a hash's low 24 bits, which a float32 holds exactly.
SEEDED_RANGE = 16777216


def socket(tree, name, in_out, socket_type, description, default=None, minimum=None, maximum=None, subtype=None):
    item = tree.interface.new_socket(name, in_out=in_out, socket_type=socket_type)
    item.description = description
    if subtype is not None:
        item.subtype = subtype
    if minimum is not None:
        item.min_value = minimum
    if maximum is not None:
        item.max_value = maximum
    if default is not None:
        item.default_value = default
    return item


def tree(name, description, modifier=True):
    if name in bpy.data.node_groups:
        raise RuntimeError(f"the library group {name!r} already exists in this session")
    group = bpy.data.node_groups.new(name, "GeometryNodeTree")
    group.description = description
    group.is_modifier = modifier
    return group


def node(group, kind, location, label=None, **properties):
    made = group.nodes.new(kind)
    made.location = location
    if label:
        made.label = label
    for key, value in properties.items():
        setattr(made, key, value)
    return made


def link(group, output, input):
    group.links.new(output, input)


# --- Building blocks --------------------------------------------------------------------------------------------


def build_seeded_value():
    """seeded(seed, slot, index) = hash(index, hash(slot, seed)) mod 2^24 / 2^24, mapped to [Min, Max).

    `hash` is Blender's Hash Value node on integers, Bob Jenkins' lookup3: hash(value, seed) =
    lookup3(lookup3(value), seed). src/seeded.ts and adapters/blender/seeded.py compute the same numbers, bit for bit,
    in float32 (test/blender/recipes/geometry-nodes.test.ts)."""
    group = tree(
        SEEDED_VALUE,
        "The library's seed function (Decision 5.1.i1121): a number in [Min, Max) decided by Seed, Slot and Index "
        "alone. Slot names what the number is for, so two uses of one seed differ; Index (by default each element's "
        "index) gives every element its own number.",
        modifier=False,
    )
    socket(group, "Seed", "INPUT", "NodeSocketInt", "The seed the caller was given.", 0, -INT_MAX - 1, INT_MAX)
    socket(group, "Slot", "INPUT", "NodeSocketInt", "Which number of the seed this is, fixed per use.", 0, -INT_MAX - 1, INT_MAX)
    index = socket(group, "Index", "INPUT", "NodeSocketInt", "The element the number is for.", 0, -INT_MAX - 1, INT_MAX)
    index.default_input = "INDEX"
    socket(group, "Min", "INPUT", "NodeSocketFloat", "The smallest value.", 0.0)
    socket(group, "Max", "INPUT", "NodeSocketFloat", "The value approached but not reached.", 1.0)
    socket(group, "Value", "OUTPUT", "NodeSocketFloat", "The seeded number.")

    group_in = node(group, "NodeGroupInput", (-900, 0))
    group_out = node(group, "NodeGroupOutput", (500, 0))
    slot = node(group, "FunctionNodeHashValue", (-650, 150), label="hash(slot, seed)", data_type="INT")
    link(group, group_in.outputs["Slot"], slot.inputs["Value"])
    link(group, group_in.outputs["Seed"], slot.inputs["Seed"])
    element = node(group, "FunctionNodeHashValue", (-450, 0), label="hash(index, ·)", data_type="INT")
    link(group, group_in.outputs["Index"], element.inputs["Value"])
    link(group, slot.outputs["Hash"], element.inputs["Seed"])
    # Floored modulo of a signed 32-bit hash keeps its low 24 bits as a non-negative integer.
    low = node(group, "FunctionNodeIntegerMath", (-250, 0), label="low 24 bits", operation="FLOORED_MODULO")
    link(group, element.outputs["Hash"], low.inputs[0])
    low.inputs[1].default_value = SEEDED_RANGE
    unit = node(group, "ShaderNodeMath", (-50, 0), label="[0, 1)", operation="DIVIDE")
    link(group, low.outputs[0], unit.inputs[0])
    unit.inputs[1].default_value = float(SEEDED_RANGE)
    span = node(group, "ShaderNodeMath", (-50, -200), label="Max - Min", operation="SUBTRACT")
    link(group, group_in.outputs["Max"], span.inputs[0])
    link(group, group_in.outputs["Min"], span.inputs[1])
    scaled = node(group, "ShaderNodeMath", (150, 0), operation="MULTIPLY")
    link(group, unit.outputs[0], scaled.inputs[0])
    link(group, span.outputs[0], scaled.inputs[1])
    value = node(group, "ShaderNodeMath", (350, 0), operation="ADD")
    link(group, scaled.outputs[0], value.inputs[0])
    link(group, group_in.outputs["Min"], value.inputs[1])
    link(group, value.outputs[0], group_out.inputs["Value"])
    return group


def build_blocks():
    """Add every building block to the session; returns them by name, in BLOCKS order."""
    blocks = {block.name: block for block in (build_seeded_value(),)}
    if tuple(blocks) != BLOCKS:
        raise RuntimeError(f"the library built the blocks {tuple(blocks)}, expected {BLOCKS}")
    return blocks


# --- Builder: field arithmetic as nodes -------------------------------------------------------------------------


class F:
    """A float field: arithmetic on it adds Math nodes to its builder's tree."""

    def __init__(self, builder, output):
        self.b, self.s = builder, output

    def _binary(self, operation, other, swap=False):
        return self.b.math(operation, other, self) if swap else self.b.math(operation, self, other)

    def __add__(self, other): return self._binary("ADD", other)
    def __radd__(self, other): return self._binary("ADD", other, True)
    def __sub__(self, other): return self._binary("SUBTRACT", other)
    def __rsub__(self, other): return self._binary("SUBTRACT", other, True)
    def __mul__(self, other): return self._binary("MULTIPLY", other)
    def __rmul__(self, other): return self._binary("MULTIPLY", other, True)
    def __truediv__(self, other): return self._binary("DIVIDE", other)
    def __rtruediv__(self, other): return self._binary("DIVIDE", other, True)
    def __pow__(self, other): return self._binary("POWER", other)
    def __neg__(self): return self.b.math("MULTIPLY", self, -1.0)


class V:
    """A vector field."""

    def __init__(self, builder, output):
        self.b, self.s = builder, output

    def __add__(self, other): return self.b.vmath("ADD", self, other)
    def __sub__(self, other): return self.b.vmath("SUBTRACT", self, other)

    def __mul__(self, other):
        if isinstance(other, V):
            return self.b.vmath("MULTIPLY", self, other)
        return self.b.vscale(self, other)

    __rmul__ = __mul__


class Inside:
    """`with builder.part(name, description):` builds what is written under it as a group of its own, used by one node.

    Blender works over a whole tree for every node and link that is added to it, so a tree of 2,000 nodes takes a minute
    to build and ten of 200 take two seconds (asset-tooling#1451). A part needs no list of sockets: a value from outside
    that is used in it becomes an input, and a value of it that is used outside becomes an output. The parts of a tree
    follow one another as its nodes do, so a value must be made before the part that uses it is closed, and a node made
    outside a part is not fed from a later part whose own values hang on that node."""

    def __init__(self, builder, name, description):
        self.b, self.outer = builder, builder.t
        self.tree = tree(name, description, modifier=False)
        self.taken, self.given, self.later = {}, {}, []
        self.user = None  # the node outside, once the part is closed

    def __enter__(self):
        self.b.t = self.tree
        self.source, self.result = self.b.add("NodeGroupInput"), self.b.add("NodeGroupOutput")
        self.b.parts[self.tree.name] = self
        return self

    def __exit__(self, failed, *_):
        self.b.t = self.outer
        if failed:
            return
        self.user = self.b.add("GeometryNodeGroup", label=self.tree.name)
        self.user.node_tree = self.tree
        for item, value in self.taken.values():
            link(self.outer, value, named(self.user.inputs, item))
        for target, value in self.later:
            self.b.feed(target, value)

    def take(self, value):
        """A value of the tree outside as one of this part's inputs."""
        key = (value.node.name, value.identifier)
        if key not in self.taken:
            if self.user is not None:
                raise RuntimeError(f"{self.tree.name} is closed and cannot take {value.name} any more")
            item = self.tree.interface.new_socket(f"{len(self.taken) + 1} {value.name}", in_out="INPUT", socket_type=plain(value))
            self.taken[key] = item.identifier, value
        return named(self.source.outputs, self.taken[key][0])

    def give(self, value):
        """A value of this part, which is closed, as an output of its node outside."""
        key = (value.node.name, value.identifier)
        if key not in self.given:
            item = self.tree.interface.new_socket(f"{len(self.given) + 1} {value.name}", in_out="OUTPUT", socket_type=plain(value))
            self.given[key] = item.identifier
            link(self.tree, value, named(self.result.inputs, item.identifier))
        return named(self.user.outputs, self.given[key])


def named(sockets, identifier):
    return next(socket for socket in sockets if socket.identifier == identifier)


def plain(value):
    """The type of an interface socket that carries what a node's socket does."""
    return {
        "VALUE": "NodeSocketFloat", "INT": "NodeSocketInt", "BOOLEAN": "NodeSocketBool", "VECTOR": "NodeSocketVector",
        "ROTATION": "NodeSocketRotation", "GEOMETRY": "NodeSocketGeometry",
    }[value.type]


class Builder:
    """Writes a group's nodes. Values are F/V fields, node outputs or plain numbers (set as socket defaults)."""

    def __init__(self, group, seed=None):
        self.t, self.count = group, 0
        self.seed = seed
        self.parts = {}  # by the name of their tree

    def part(self, name, description):
        return Inside(self, name, description)

    def reach(self, value, target):
        """`value` as the tree `target` can use it: through the outputs of the parts it lies in, then the inputs of those
        that lie between. None while it lies in a part of `target` that is still open."""
        around = [target]
        while around[-1].name in self.parts:
            around.append(self.parts[around[-1].name].outer)
        while value.id_data not in around:
            part = self.parts[value.id_data.name]
            if part.user is None:
                return None
            value = part.give(value)
        for inner in reversed(around[:around.index(value.id_data)]):
            value = self.parts[inner.name].take(value)
        return value

    def add(self, kind, **properties):
        self.count += 1
        return node(self.t, kind, ((self.count % 40) * 220, -(self.count // 40) * 300), **properties)

    def feed(self, target, value):
        value = value.s if isinstance(value, (F, V)) else value
        if not hasattr(value, "is_output"):
            target.default_value = value
            return
        source = self.reach(value, target.id_data)
        if source is None:  # the part it lies in is open, and hands it on when it closes
            self.parts[self.t.name].later.append((target, value))
        else:
            link(target.id_data, source, target)

    def math(self, operation, a, b=None, c=None):
        made = self.add("ShaderNodeMath", operation=operation)
        for index, value in enumerate((a, b, c)):
            if value is not None:
                self.feed(made.inputs[index], value)
        return F(self, made.outputs[0])

    def vmath(self, operation, a, b=None):
        made = self.add("ShaderNodeVectorMath", operation=operation)
        self.feed(made.inputs[0], a)
        if b is not None:
            self.feed(made.inputs[1], b)
        if operation in ("DOT_PRODUCT", "LENGTH", "DISTANCE"):
            return F(self, made.outputs["Value"])
        return V(self, made.outputs[0])

    def vscale(self, a, scale):
        made = self.add("ShaderNodeVectorMath", operation="SCALE")
        self.feed(made.inputs[0], a)
        self.feed(made.inputs["Scale"], scale)
        return V(self, made.outputs[0])

    def const(self, value):
        made = self.add("ShaderNodeValue")
        made.outputs[0].default_value = value
        return F(self, made.outputs[0])

    def sin(self, a): return self.math("SINE", a)
    def cos(self, a): return self.math("COSINE", a)
    def abs(self, a): return self.math("ABSOLUTE", a)
    def floor(self, a): return self.math("FLOOR", a)
    def sqrt(self, a): return self.math("SQRT", a)
    def min(self, a, b): return self.math("MINIMUM", a, b)
    def max(self, a, b): return self.math("MAXIMUM", a, b)
    def atan2(self, y, x): return self.math("ARCTAN2", y, x)
    def gt(self, a, b): return self.math("GREATER_THAN", a, b)
    def modulo(self, a, b): return self.math("FLOORED_MODULO", a, b)

    def clamp01(self, a):
        made = self.add("ShaderNodeClamp")
        self.feed(made.inputs["Value"], a)
        return F(self, made.outputs[0])

    def smoothstep(self, edge0, edge1, x):
        made = self.add("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP", clamp=True)
        self.feed(made.inputs["Value"], x)
        self.feed(made.inputs["From Min"], edge0)
        self.feed(made.inputs["From Max"], edge1)
        return F(self, made.outputs["Result"])

    def mix(self, factor, a, b):
        return a + (b - a) * factor

    def xyz(self, x, y, z):
        made = self.add("ShaderNodeCombineXYZ")
        for index, value in enumerate((x, y, z)):
            self.feed(made.inputs[index], value)
        return V(self, made.outputs[0])

    def split(self, vector):
        made = self.add("ShaderNodeSeparateXYZ")
        self.feed(made.inputs[0], vector)
        return F(self, made.outputs[0]), F(self, made.outputs[1]), F(self, made.outputs[2])

    def seeded(self, low, high, slot, index=None, seed=None):
        """A Seeded Value in [low, high): `slot` fixes what the number is for; `index` defaults to each element's index
        (pass a field, such as a stratum's number, to share one value among elements); `seed` defaults to the
        builder's."""
        made = self.add("GeometryNodeGroup")
        made.node_tree = bpy.data.node_groups[SEEDED_VALUE]
        self.feed(made.inputs["Seed"], self.seed if seed is None else seed)
        self.feed(made.inputs["Slot"], slot)
        if index is not None:
            # An unlinked Index takes each element's index; a constant must be linked to replace it.
            self.feed(made.inputs["Index"], index if isinstance(index, F) else self.const(float(index)))
        self.feed(made.inputs["Min"], low)
        self.feed(made.inputs["Max"], high)
        return F(self, made.outputs["Value"])

    def noise(self, vector, scale, w):
        """Blender's 4D Perlin noise in [0, 1], one octave. `w` places the seed's slice (offset by seeded values).

        Gradient noise crosses 0.5 at every lattice point, so it reads about twice as fine as value noise of the same
        frequency: `scale` is in value-noise cells per metre and halved here. Its spread (standard deviation 0.127) is
        widened to value noise's (0.185)."""
        made = self.add("ShaderNodeTexNoise", noise_dimensions="4D")
        self.feed(made.inputs["Vector"], vector)
        self.feed(made.inputs["W"], w)
        self.feed(made.inputs["Scale"], scale * 0.5)
        made.inputs["Detail"].default_value = 0.0
        return self.clamp01((F(self, made.outputs["Fac"]) - 0.5) * 1.46 + 0.5)

    def position(self): return V(self, self.add("GeometryNodeInputPosition").outputs[0])
    def normal(self): return V(self, self.add("GeometryNodeInputNormal").outputs[0])
    def index(self): return F(self, self.add("GeometryNodeInputIndex").outputs[0])

    def attribute(self, name, vector=False):
        made = self.add("GeometryNodeInputNamedAttribute", data_type="FLOAT_VECTOR" if vector else "FLOAT")
        made.inputs["Name"].default_value = name
        return (V if vector else F)(self, made.outputs["Attribute"])

    def store(self, geometry, name, value, kind="FLOAT", domain="POINT"):
        made = self.add("GeometryNodeStoreNamedAttribute", data_type=kind, domain=domain)
        self.feed(made.inputs["Geometry"], geometry)
        made.inputs["Name"].default_value = name
        self.feed(made.inputs["Value"], value)
        return made.outputs["Geometry"]

    def blur(self, value, iterations):
        made = self.add("GeometryNodeBlurAttribute", data_type="FLOAT")
        self.feed(made.inputs["Value"], value)
        self.feed(made.inputs["Iterations"], iterations)
        return F(self, made.outputs["Value"])

    def sample_index(self, geometry, value, index):
        made = self.add("GeometryNodeSampleIndex", data_type="FLOAT", domain="POINT")
        self.feed(made.inputs["Geometry"], geometry)
        self.feed(made.inputs["Value"], value)
        self.feed(made.inputs["Index"], index)
        return F(self, made.outputs[0])

    def set_position(self, geometry, position):
        made = self.add("GeometryNodeSetPosition")
        self.feed(made.inputs["Geometry"], geometry)
        self.feed(made.inputs["Position"], position)
        return made.outputs["Geometry"]

    def repeat(self, iterations, items):
        """A repeat zone carrying float fields: (input node, output node, the items inside, the iteration number)."""
        start = self.add("GeometryNodeRepeatInput")
        end = self.add("GeometryNodeRepeatOutput")
        start.pair_with_output(end)
        end.repeat_items.clear()
        for name, initial in items:
            end.repeat_items.new("FLOAT", name)
            self.feed(start.inputs[name], initial)
        self.feed(start.inputs["Iterations"], iterations)
        inside = {name: F(self, start.outputs[name]) for name, _ in items}
        return start, end, inside, F(self, start.outputs["Iteration"])

    def join(self, *parts):
        """Several geometries as one, in the order given."""
        made = self.add("GeometryNodeJoinGeometry")
        for part in reversed(parts):  # a multi-input socket lists its links last made first
            self.feed(made.inputs["Geometry"], part)
        return made.outputs["Geometry"]

    def switch(self, which, no, yes):
        """One geometry or another. None is an empty one."""
        made = self.add("GeometryNodeSwitch", input_type="GEOMETRY")
        for name, value in (("Switch", which), ("False", no), ("True", yes)):
            if value is not None:
                self.feed(made.inputs[name], value)
        return made.outputs["Output"]

    def clean(self, geometry, pattern):
        """The geometry without the attributes whose names match `pattern`, such as "tree_*"."""
        made = self.add("GeometryNodeRemoveAttribute")
        self.feed(made.inputs["Geometry"], geometry)
        made.inputs["Pattern Mode"].default_value = "Wildcard"
        made.inputs["Name"].default_value = pattern
        return made.outputs["Geometry"]

    def either(self, test, yes, no):
        """`yes` where the test holds and `no` where it does not: exactly one of the two, in one node."""
        made = self.add("ShaderNodeMix", data_type="FLOAT", clamp_factor=False)
        for socket, value in ((0, test), (2, no), (3, yes)):
            self.feed(made.inputs[socket], value)
        return F(self, made.outputs[0])

    def same(self, a, k):
        """Whether two whole numbers are the same."""
        made = self.add("FunctionNodeCompare", data_type="FLOAT", operation="EQUAL")
        self.feed(made.inputs["A"], a)
        self.feed(made.inputs["B"], k)
        made.inputs["Epsilon"].default_value = .5
        return F(self, made.outputs["Result"])

    def whole(self, a): return self.floor(a + .5)

    def zone(self, iterations, items):
        return Zone(self, iterations, items)


class Zone:
    """A repeat zone that carries geometries: `inside` within it, `out` to hand one on, `result` after it, and the
    number of the repetition as `step`."""

    def __init__(self, b, iterations, items):
        self.b, start, self.end = b, b.add("GeometryNodeRepeatInput"), b.add("GeometryNodeRepeatOutput")
        start.pair_with_output(self.end)
        self.end.repeat_items.clear()
        for name, first in items.items():
            self.end.repeat_items.new("GEOMETRY", name)
            if first is not None:
                b.feed(start.inputs[name], first)
        b.feed(start.inputs["Iterations"], iterations)
        self.inside = {name: start.outputs[name] for name in items}
        self.result = {name: self.end.outputs[name] for name in items}
        self.step = F(b, start.outputs["Iteration"])

    def out(self, name, geometry):
        self.b.feed(self.end.inputs[name], geometry)


def material(name, rgb, roughness):
    """A material of one plain colour, for a slot, so that a viewer shows the part."""
    made = bpy.data.materials.new(name)
    made.diffuse_color = (*rgb, 1)
    if made.node_tree:
        shader = made.node_tree.nodes["Principled BSDF"]
        shader.inputs["Base Color"].default_value = made.diffuse_color
        shader.inputs["Roughness"].default_value = roughness
    return made
