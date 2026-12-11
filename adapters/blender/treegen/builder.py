"""Small helpers for building Geometry Nodes and shader node trees from Python."""
import bpy

GROUP_PREFIX = "TreeGen · "

F, I, V, G, BO, COL = ("NodeSocketFloat", "NodeSocketInt", "NodeSocketVector", "NodeSocketGeometry",
                       "NodeSocketBool", "NodeSocketColor")


def inp(name, typ, default=None, lo=None, hi=None, desc=""):
    return dict(name=name, typ=typ, default=default, lo=lo, hi=hi, desc=desc)


def out(name, typ=G, desc=""):
    return dict(name=name, typ=typ, desc=desc)


def _rgba(v):
    return (*v, 1.0) if isinstance(v, (tuple, list)) and len(v) == 3 else v


class B:
    """Builder for one node tree. Values may be sockets (linked) or constants (set as defaults)."""

    def __init__(self, nt):
        self.nt, self.N, self.L = nt, nt.nodes, nt.links
        self.count = 0

    def node(self, t, **props):
        n = self.N.new(t)
        for k, v in props.items():
            setattr(n, k, v)
        n.location = ((self.count % 40) * 220, -(self.count // 40) * 320)
        self.count += 1
        return n

    @staticmethod
    def sock(coll, key, typ=None):
        avail = [s for s in coll if getattr(s, "enabled", True)]
        if isinstance(key, int):
            return avail[key]
        c = [s for s in avail if s.name == key or s.identifier == key]
        if typ:
            c = [s for s in c if s.type == typ] or c
        if not c:
            raise KeyError(f"{key!r} not in {[(s.name, s.type) for s in avail]}")
        return c[0]

    def feed(self, s, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.L.new(v, s)
        elif v is not None:
            s.default_value = _rgba(v) if s.type == "RGBA" else v

    def set(self, node, key, val, typ=None):
        s = self.sock(node.inputs, key, typ)
        self.feed(s, val)
        return s

    def make(self, t, ins=None, out=0, **props):
        n = self.node(t, **props)
        for k, v in (ins or {}).items():
            key, typ = k if isinstance(k, tuple) else (k, None)
            self.set(n, key, v, typ)
        return n if out is None else self.sock(n.outputs, out)

    # --- math --------------------------------------------------------------
    def m(self, op, a, b=None, c=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        for s, v in zip([s for s in n.inputs if s.enabled], (a, b, c)):
            self.feed(s, v)
        return n.outputs[0]

    def add(self, a, b): return self.m("ADD", a, b)
    def sub(self, a, b): return self.m("SUBTRACT", a, b)
    def mul(self, a, b): return self.m("MULTIPLY", a, b)
    def div(self, a, b): return self.m("DIVIDE", a, b)
    def pw(self, a, b): return self.m("POWER", a, b)
    def rad(self, a): return self.m("RADIANS", a)
    def mx(self, a, b): return self.m("MAXIMUM", a, b)
    def mn(self, a, b): return self.m("MINIMUM", a, b)

    def v(self, op, a, b=None, c=None, scale=None):
        n = self.node("ShaderNodeVectorMath", operation=op)
        vecs = [s for s in n.inputs if s.enabled and s.type == "VECTOR"]
        for s, val in zip(vecs, (a, b, c)):
            self.feed(s, val)
        if scale is not None:
            self.feed(self.sock(n.inputs, "Scale"), scale)
        if op in ("DOT_PRODUCT", "LENGTH", "DISTANCE"):
            return self.sock(n.outputs, "Value")
        return self.sock(n.outputs, "Vector")

    def vadd(self, a, b): return self.v("ADD", a, b)
    def vsub(self, a, b): return self.v("SUBTRACT", a, b)
    def vmul(self, a, b): return self.v("MULTIPLY", a, b)
    def vscale(self, a, s): return self.v("SCALE", a, scale=s)
    def norm(self, a): return self.v("NORMALIZE", a)
    def dot(self, a, b): return self.v("DOT_PRODUCT", a, b)

    def xyz(self, x=0.0, y=0.0, z=0.0):
        return self.make("ShaderNodeCombineXYZ", {"X": x, "Y": y, "Z": z})

    def sep(self, vec):
        n = self.make("ShaderNodeSeparateXYZ", {"Vector": vec}, out=None)
        return n.outputs["X"], n.outputs["Y"], n.outputs["Z"]

    def mix(self, f, a, b, dtype="FLOAT", blend="MIX"):
        n = self.node("ShaderNodeMix", data_type=dtype)
        if dtype == "RGBA":
            n.blend_type = blend
        typ = {"FLOAT": "VALUE", "VECTOR": "VECTOR", "RGBA": "RGBA"}[dtype]
        self.set(n, "Factor", f, "VALUE")
        self.set(n, "A", a, typ)
        self.set(n, "B", b, typ)
        return self.sock(n.outputs, "Result", typ)

    def mixc(self, f, a, b, blend="MIX"):
        return self.mix(f, a, b, "RGBA", blend)

    def maprange(self, x, a, b, c=0.0, d=1.0, clamp=True, interp="LINEAR"):
        n = self.node("ShaderNodeMapRange", clamp=clamp, interpolation_type=interp)
        for k, val in zip(("Value", "From Min", "From Max", "To Min", "To Max"), (x, a, b, c, d)):
            self.set(n, k, val, "VALUE")
        return self.sock(n.outputs, "Result")

    def noise3(self, vec, scale=1.0, detail=2.0, rough=0.5, out="Fac"):
        return self.make("ShaderNodeTexNoise", {"Vector": vec, "Scale": scale, "Detail": detail, "Roughness": rough},
                         out=out, noise_dimensions="3D")

    # --- geometry ----------------------------------------------------------
    def const_int(self, v):
        return self.node("FunctionNodeInputInt", integer=int(v)).outputs[0]

    def rnd(self, lo, hi, seed, ident=None):
        n = self.node("FunctionNodeRandomValue", data_type="FLOAT")
        self.set(n, "Min", lo, "VALUE")
        self.set(n, "Max", hi, "VALUE")
        self.set(n, "Seed", seed)
        if ident is not None:
            # an unlinked ID input means "index", whatever its value: link a constant
            self.set(n, "ID", ident if isinstance(ident, bpy.types.NodeSocket) else self.const_int(ident))
        return self.sock(n.outputs, "Value")

    def rbool(self, p, seed):
        n = self.node("FunctionNodeRandomValue", data_type="BOOLEAN")
        self.set(n, "Probability", p)
        self.set(n, "Seed", seed)
        return self.sock(n.outputs, "Value")

    def rint(self, lo, hi, seed):
        n = self.node("FunctionNodeRandomValue", data_type="INT")
        self.set(n, "Min", lo, "INT")
        self.set(n, "Max", hi, "INT")
        self.set(n, "Seed", seed)
        return self.sock(n.outputs, "Value")

    def rvec(self, lo, hi, seed):
        n = self.node("FunctionNodeRandomValue", data_type="FLOAT_VECTOR")
        self.set(n, "Min", lo, "VECTOR")
        self.set(n, "Max", hi, "VECTOR")
        self.set(n, "Seed", seed)
        return self.sock(n.outputs, "Value", "VECTOR")

    def cmp(self, op, a, b, dtype="FLOAT"):
        n = self.node("FunctionNodeCompare", data_type=dtype, operation=op)
        typ = {"FLOAT": "VALUE", "INT": "INT"}[dtype]
        self.set(n, "A", a, typ)
        self.set(n, "B", b, typ)
        return n.outputs[0]

    def band(self, a, b):
        return self.make("FunctionNodeBooleanMath", {0: a, 1: b}, operation="AND")

    def named(self, name, dtype="FLOAT"):
        n = self.node("GeometryNodeInputNamedAttribute", data_type=dtype)
        self.set(n, "Name", name)
        return self.sock(n.outputs, "Attribute")

    def store(self, geo, name, val, dtype="FLOAT", domain="POINT", sel=None):
        n = self.node("GeometryNodeStoreNamedAttribute", data_type=dtype, domain=domain)
        self.set(n, "Geometry", geo)
        self.set(n, "Name", name)
        self.set(n, "Value", val)
        if sel is not None:
            self.set(n, "Selection", sel)
        return n.outputs[0]

    def param(self):
        n = self.node("GeometryNodeSplineParameter")
        return n.outputs["Factor"], n.outputs["Length"]

    def index(self):
        return self.node("GeometryNodeInputIndex").outputs[0]

    def position(self):
        return self.node("GeometryNodeInputPosition").outputs[0]

    def join(self, *geos):
        n = self.node("GeometryNodeJoinGeometry")
        for g in geos:
            self.L.new(g, n.inputs[0])
        return n.outputs[0]

    def separate(self, geo, sel, domain="CURVE"):
        n = self.node("GeometryNodeSeparateGeometry", domain=domain)
        self.set(n, "Geometry", geo)
        self.set(n, "Selection", sel)
        return n.outputs["Selection"]

    def set_material(self, geo, material_name):
        n = self.node("GeometryNodeSetMaterial")
        self.set(n, "Geometry", geo)
        self.sock(n.inputs, "Material").default_value = bpy.data.materials[material_name]
        return n.outputs[0]


def new_group(name, description, inputs, outputs):
    """(Re)create a Geometry Nodes group whose interface carries a description, defaults and limits."""
    full = GROUP_PREFIX + name
    old = bpy.data.node_groups.get(full)
    if old:
        old.nodes.clear()
        old.interface.clear()
        ng = old
    else:
        ng = bpy.data.node_groups.new(full, "GeometryNodeTree")
    ng.description = description
    try:
        ng.is_modifier = True
    except AttributeError:
        pass
    for spec in inputs:
        s = ng.interface.new_socket(spec["name"], in_out="INPUT", socket_type=spec["typ"])
        s.description = spec["desc"]
        if spec["default"] is not None and hasattr(s, "default_value"):
            s.default_value = _rgba(spec["default"]) if spec["typ"] == COL else spec["default"]
        if spec["lo"] is not None and hasattr(s, "min_value"):
            s.min_value = spec["lo"]
        if spec["hi"] is not None and hasattr(s, "max_value"):
            s.max_value = spec["hi"]
    for spec in outputs:
        s = ng.interface.new_socket(spec["name"], in_out="OUTPUT", socket_type=spec["typ"])
        s.description = spec["desc"]
    b = B(ng)
    gi = b.node("NodeGroupInput")
    go = b.node("NodeGroupOutput")
    return ng, b, gi.outputs, go.inputs
