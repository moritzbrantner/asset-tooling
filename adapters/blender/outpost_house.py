"""Greyhaven Outpost house family: the Blender components of the composable house recipe (#1004).

The family (docs/outpost-house-recipe.md) builds whole houses from the Outpost kit's authored modules
(docs/outpost-kit.md) as separate components, so a designer can change one aspect and keep the rest. Its
parameters and seed groups are data (assets/recipes/outpost-house.json); the plan, the assemblies, the collision
proxies and the export are TypeScript (scripts/outpost-house-components.ts). This recipe is the Blender part:
one run per component, named by ``component``:

- ``module``: one authored module's geometry, as the kit lays it (its stone on the course grid, its roof tiles
  numbered down the slope), with untextured placeholder materials ``outpost-<material>`` instead of the kit's
  textured ones. No texture is generated, so no material parameter reaches it.
- ``materials``: the textured material set at one roofing, wear and palette: one quad per material
  ``outpost-<material>`` carrying the kit's numpy maps. No geometry.
- ``far-geometry``: the plan's far levels without their pictures: every module's ``lod2`` and ``lod3`` cards
  (the kit's ``far_cards``) laid out on one page, and the plan's block impostor (``impostor_shape``) with its own
  page, untextured. It reads only the plan.
- ``far-bake``: those two pages, baked (Cycles, the albedo) from the modules dressed with the ``materials``
  input, as the kit bakes its own: two quads, ``outpost-far`` and ``outpost-impostor``, carrying them.

The kit recipe (``outpost.py``), its shared helpers (``kit_common.py``) and its authored geometry
(``outpost-kit.blend``) are declared inputs ``outpost``, ``common`` and ``kit``; this recipe calls their
functions rather than repeating them, and changes none of the kit's own runs. A plan (``plan``, the
``outpost-house-plan-v1`` JSON) places the modules; ``far`` and ``materials`` are earlier components' GLBs.
No randomness.
"""
import json
import math
import re

import bpy

COMPONENTS = ("module", "materials", "far-geometry", "far-bake")
# Arguments beyond schemaVersion and component, and the declared inputs beyond the kit's three, per component.
COMPONENT_ARGUMENTS = {"module": {"part"}, "materials": {"roof", "wear", "palette"}, "far-geometry": set(), "far-bake": set()}
COMPONENT_INPUTS = {"module": {"kit"}, "materials": set(), "far-geometry": {"kit", "plan"}, "far-bake": {"kit", "plan", "far", "materials"}}
KIT_INPUTS = {"outpost", "common"}   # the materials read no geometry: a .blend edit never reruns them
PLAN_SCHEMA = "outpost-house-plan-v1"
# The palette's keys and the kit material each tints (its base-colour factor, sRGB): the lime plaster, the dark
# timber frame and the planks (the door leaf, the shutters, the gable louvres and the roof's boards).
PALETTE = {"plaster": "plaster", "timber": "timber", "planks": "wood"}
HEX = re.compile(r"^#[0-9a-f]{6}$")
# The materials a house draws, in the library's order; the roofing is shingle or slate.
LIBRARY = ("plaster", "stone", "timber", "wood", "roof", "iron", "glass", "soot")
PLACEHOLDER = re.compile(r"^outpost-([a-z]+)")
FAR_PAGE = "outpost-far"
IMPOSTOR_PAGE = "outpost-impostor"
PLAN_FRAME = "plan"   # the name the plan's frame is registered under in the kit's FRAMES

KIT = {"outpost": None}


def use_kit(outpost, common, kit):
    """Bind the kit recipe's namespace (``inputs.load_source("outpost")``, or ``runpy.run_path("outpost.py")`` in a
    live session) with its helpers and, unless ``kit`` is None (the materials read none), its geometry. The namespace
    itself is kept: the kit's functions read its globals."""
    outpost["use_common"](common)
    if kit is not None:
        outpost["use_geometry"](kit)
    KIT["outpost"] = outpost
    return outpost


def k(name):
    return KIT["outpost"][name]


def placeholder(name):
    """The untextured material ``outpost-<name>`` a module's faces keep until an assembly binds the textured one."""
    mat = bpy.data.materials.get(f"outpost-{name}")
    if mat is None:
        mat = bpy.data.materials.new(f"outpost-{name}")
        mat.use_nodes = True
        mat.use_backface_culling = True
    return mat


def undressed(part, collection, location=(0, 0, 0), yaw=0.0):
    """Authored module ``part`` laid as the kit's ``build`` lays it, without ``dress``: its placeholders become the
    untextured ``outpost-<material>`` (shingle stays shingle), then its stone is coursed and its roof tiles numbered,
    which read those names. Returns its root and the observations stored on it."""
    if part not in k("AUTHORED"):
        raise ValueError(f"outpost house: {part} is not one of the kit's authored modules")
    root, info = k("load_module")(part, collection)
    objects = [root] + list(root.children_recursive)
    for obj in objects:
        if obj.type != "MESH":
            continue
        materials = obj.data.materials
        for i, authored in enumerate(materials):
            match = PLACEHOLDER.match(authored.name) if authored else None
            if match is None or match.group(1) not in k("MATERIALS"):
                raise ValueError(f"{obj.name}: material {authored and authored.name} is not an outpost-<material> placeholder")
            materials[i] = placeholder(match.group(1))
            if authored.users == 0:
                bpy.data.materials.remove(authored)
    k("course_stone")(objects, part)
    if part in k("ROOFED"):
        k("roof_tiles")(objects)
    root.location = k("to_blender")(location)
    root.rotation_euler = (0, 0, math.radians(yaw))
    return root, info


def srgb(value):
    return tuple(int(value[i:i + 2], 16) / 255 for i in (1, 3, 5))


def library_materials(roof, wear, palette):
    """The kit's textured materials at ``roof``, ``wear`` and ``palette``, renamed ``outpost-<material>`` (their wear
    tag dropped): the kit's ``material`` with the palette's base-colour factors in place of its own."""
    materials = k("MATERIALS")
    for key, name in PALETTE.items():
        _, metallic, roughness, texture = materials[name]
        materials[name] = (srgb(palette[key]), metallic, roughness, texture)
    KIT["outpost"]["WEAR"] = float(wear)
    # Every roof unit stays: a baked missing unit repeats in every 1 m tile of every roof module, which reads as a grid
    # of holes on a whole roof. The game drops units per tile from the kit's wear masks (docs/outpost-kit.md#wear-masks);
    # the moss, grime and streaks of the wear stay baked.
    KIT["outpost"]["MISSING_SHARE"] = 0.0
    out = [k("material")(roof if name == "roof" else name) for name in LIBRARY]
    # Renamed only once every material is made: timber and the planks share the wood images, which ``material``
    # finds by their wear-tagged names.
    for mat in out:
        mat.name = mat.name.split("@")[0]
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image:
                node.image.name = node.image.name.split("@")[0]
    return out


def quads(name, materials, collection):
    """One 1 m quad per material, side by side: how a material set travels as a GLB."""
    import bmesh
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    for index, mat in enumerate(materials):
        mesh.materials.append(mat)
        corners = [k("to_blender")((index * 1.5 + x, 0, -y)) for x, y in ((0, 0), (1, 0), (1, 1), (0, 1))]
        face = bm.faces.new([bm.verts.new(c) for c in corners])
        face.material_index = index
        for loop, coord in zip(face.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[uv].uv = coord
    bm.to_mesh(mesh)
    bm.free()
    return obj


def read_plan(path):
    with open(path, encoding="utf8") as handle:
        plan = json.load(handle)
    if plan.get("schema") != PLAN_SCHEMA:
        raise ValueError(f"outpost house: the plan input is not an {PLAN_SCHEMA}")
    frame = plan["frame"]
    k("FRAMES")[PLAN_FRAME] = (float(frame["length"]), float(frame["span"]), float(frame["yaw"]))
    return plan


def mesh_objects(root):
    return [o for o in [root] + list(root.children_recursive) if o.type == "MESH"]


def place(plan, collection, build):
    """Every item of ``plan`` built by ``build(part, location, yaw)``: {part: [mesh objects]}."""
    placed = {}
    for item in plan["items"]:
        part = item["key"].split(".")[-1]
        root = build(part, item["translation"], item["yawDegrees"])
        root.scale = item.get("scale", [1, 1, 1])
        placed.setdefault(part, []).extend(mesh_objects(root))
    bpy.context.view_layer.update()
    return placed


def add_workroom_impostor(workroom, baked_faces, roof_faces):
    """Append the workroom's exterior shell at the planned wall axes."""
    orient = k("oriented")
    x0, z0, x1, z1 = workroom["bounds"]
    sign = 1 if workroom["side"] == "right" else -1
    outer = x1 if sign > 0 else x0
    eave, ridge = workroom["eaveHeight"], workroom["ridgeHeight"]
    mid = (z0 + z1) / 2
    down = math.hypot((z1 - z0) / 2, ridge - eave)
    for z, facing in ((z0, -1), (z1, 1)):
        baked_faces.append(orient([(x0, 0, z), (x1, 0, z), (x1, eave, z), (x0, eave, z)], (0, 0, facing)))
        points = orient([(x0, ridge, mid), (x1, ridge, mid), (x1, eave, z), (x0, eave, z)], (0, 1, facing))
        roof_faces.append((points, [(x, 0 if depth == mid else down) for x, _, depth in points]))
    baked_faces.append(orient([(outer, 0, z0), (outer, 0, z1), (outer, eave, z1), (outer, eave, z0)], (sign, 0, 0)))
    baked_faces.append(orient([(outer, eave, z0), (outer, eave, z1), (outer, ridge, mid)], (sign, 0, 0)))


def workroom_chimney_impostor(sides, yaw):
    """Keep the chimney's exterior face and silhouette with a triangular cross-section."""
    orient = k("oriented")
    yaw_point = k("yaw_point")
    local = [[yaw_point(p, -yaw) for p in face] for face in sides]
    outer = max(local, key=lambda face: sum(p[2] for p in face))
    inner = min(local, key=lambda face: sum(p[2] for p in face))
    heights = (min(p[1] for p in outer), max(p[1] for p in outer))
    foot, stack = (sorted((p for p in outer if p[1] == height), key=lambda p: p[0]) for height in heights)
    inner_foot, inner_stack = (tuple(sum(p[i] for p in inner if p[1] == height) / 2 for i in range(3))
                               for height in heights)
    # Work in the chimney's own frame so the unsimplified face always points
    # away from the building, including chimneys on a house's rear gable.
    faces = [outer,
             orient([foot[0], inner_foot, inner_stack, stack[0]], (-1, 0, 0)),
             orient([foot[1], inner_foot, inner_stack, stack[1]], (1, 0, 0)),
             orient([stack[0], stack[1], inner_stack], (0, 1, 0))]
    return [[yaw_point(point, yaw) for point in face] for face in faces]


def far_geometry(plan, collection):
    """The plan's far cards and block impostor, untextured, each page's UVs laid: roots ``far|<part>|<level>`` and
    ``impostor`` (children ``impostor.mesh``, baked, and ``impostor.roof``, the slopes on the roofing's tiles)."""
    cards = []
    for part in plan["parts"]:
        root, info = undressed(part, collection)
        bpy.context.view_layer.update()
        sources = mesh_objects(root)
        for level, faces in sorted(k("far_cards")(part, info, sources).items()):
            cards.append((part, level, k("far_object")(f"outpost.{part}.{level}.mesh", faces, collection)))
        for obj in [root] + list(root.children_recursive):
            bpy.data.objects.remove(obj)
    far = placeholder("far")
    objects = [card[2] for card in cards]
    for obj in objects:
        obj.data.materials.append(far)
    unwrap(objects, island_margin=0.004, pack=True)

    main_plan = {**plan, "items": [item for item in plan["items"] if not item.get("attachment")]}
    placed = place(main_plan, collection, lambda part, t, yaw: undressed(part, collection, t, yaw)[0])
    baked_faces, roof_faces = k("impostor_shape")(PLAN_FRAME, placed)
    workroom = plan.get("workroom")
    if workroom:
        # 14 triangles for the main shell and roof, seven for the chimney,
        # and eleven for the workroom. The far entry is baked on the facade.
        chimney_yaw = next(item["yawDegrees"] for item in main_plan["items"] if item["key"] == "outpost.kit.chimney")
        chimney = workroom_chimney_impostor(baked_faces[10:14], chimney_yaw)
        baked_faces = [baked_faces[i] for i in (0, 1, 2, 5, 6, 7)] + chimney
        add_workroom_impostor(workroom, baked_faces, roof_faces)
    elif plan.get("porch") or plan.get("entry"):
        # Recover the triangle budget from small main-roof fascia/soffits.
        omitted = {3, 4, 8, 9}
        if plan.get("porch") and plan.get("entry"):
            # Keep the combined shape within 32 triangles. Two far chimney
            # faces are less visible than the recess and porch roof silhouette.
            omitted.update((10, 11))
        baked_faces = [face for i, face in enumerate(baked_faces) if i not in omitted]
    if plan.get("entry") and not workroom:
        entry = plan["entry"]
        front = entry["facadeZ"]
        width = plan["footprint"]["width"] / 2
        # Replace the solid facade by the recessed wall and its returns. The
        # far impostor is a block, so the doorway itself remains a baked face.
        baked_faces = [face for face in baked_faces if not (
            len(face) == 4 and all(abs(point[2] - front) < 1e-5 for point in face)
            and min(point[1] for point in face) < 0.01 and max(point[1] for point in face) > 3.59)]
        orient = k("oriented")
        for left, right, z in ((-width, entry["left"], front),
                               (entry["right"], width, front),
                               (entry["left"], entry["right"], front - 1)):
            if right - left > 1e-6:
                baked_faces.append(orient([(left, 0, z), (right, 0, z), (right, 3.6, z), (left, 3.6, z)], (0, 0, 1)))
        for x, sign in ((entry["left"], 1), (entry["right"], -1)):
            baked_faces.append(orient([(x, 0, front - 1), (x, 0, front), (x, 3.6, front), (x, 3.6, front - 1)], (sign, 0, 0)))
    if plan.get("porch"):
        # Preserve the second roof and its two posts in the distant silhouette.
        # The main block generator assumes one roof, so the porch is appended
        # separately instead of inflating the main roof's bounds.
        porch = plan["porch"]
        x0, z0, x1, z1 = porch["bounds"]
        mid = (z0 + z1) / 2
        eave, ridge = 3.1, 3.58
        orient = k("oriented")
        for edge, sign in ((z0, -1), (z1, 1)):
            points = [(x0, ridge, mid), (x1, ridge, mid), (x1, eave, edge), (x0, eave, edge)]
            ordered = orient(points, (0, 1, sign * 0.5))
            roof_faces.append((ordered, [(x, abs(z - mid)) for x, _, z in ordered]))
        # In a combined recess/porch, retain the two roof slopes within the
        # same budget and omit the narrow porch-post cards at the farthest LOD.
        for x, y, z in ([] if plan.get("entry") else porch["supports"]):
            # A single front-facing card represents each narrow post at the
            # farthest LOD; real geometry remains in the nearer levels.
            half = 0.21
            baked_faces.append(orient([(x-half, y, z), (x+half, y, z),
                                        (x+half, 3.1, z), (x-half, 3.1, z)], (0, 0, 1)))
    for objs in placed.values():
        for obj in objs:
            bpy.data.objects.remove(obj)
    for obj in list(collection.objects):
        if obj.type == "EMPTY":
            bpy.data.objects.remove(obj)
    target = k("far_object")("impostor.mesh", baked_faces, collection)
    target.data.materials.append(placeholder("impostor"))
    unwrap([target], island_margin=0.02, pack=False)
    slopes = k("far_object")("impostor.roof", [points for points, _ in roof_faces], collection)
    slopes.data.materials.append(placeholder("shingle"))
    uv = slopes.data.uv_layers.active.data
    tile = k("TILE")["shingle"]
    for poly, (_, coords) in zip(slopes.data.polygons, roof_faces):
        for li, (u, v) in zip(poly.loop_indices, coords):
            uv[li].uv = (u / tile, -v / tile)

    roots, observations = [], []
    for part, level, obj in cards:
        obj.data.set_sharp_from_angle(angle=k("SHARP_ANGLE"))
        root = bpy.data.objects.new(f"far|{part}|{level}", None)
        collection.objects.link(root)
        obj.parent = root
        roots.append(root)
        observations.append({"part": part, "level": level, "triangles": triangles([obj])})
    impostor = bpy.data.objects.new("impostor", None)
    collection.objects.link(impostor)
    for obj in (target, slopes):
        obj.data.set_sharp_from_angle(angle=k("SHARP_ANGLE"))
        obj.parent = impostor
    roots.append(impostor)
    return roots, {"cards": observations, "impostor": {"triangles": triangles([target, slopes]), "baked": triangles([target]), "slopes": triangles([slopes])}}


def unwrap(objects, island_margin, pack):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=island_margin, area_weight=0.0, scale_to_bounds=False)
    if pack:
        bpy.ops.uv.pack_islands(margin=island_margin)
    bpy.ops.object.mode_set(mode="OBJECT")


def triangles(objects):
    return sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objects if o.type == "MESH")


def bake_image(name, size, dark=None):
    image = bpy.data.images.new(f"{name}-color", size, size, alpha=False)
    if dark is not None:
        image.generated_color = dark + (1.0,)
    image.colorspace_settings.name = "sRGB"
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Roughness"].default_value = 0.95
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = image
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    nodes.active = tex
    return image, mat


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def far_bake(plan, far_path, materials_path, collection):
    """Bake the far page and the impostor page of ``far_path``'s cards and impostor from the modules dressed with
    ``materials_path``'s library, as the kit bakes its own (``build_far_levels``, ``build_impostor``)."""
    library = import_glb(materials_path)
    names = {m.name for o in library if o.type == "MESH" for m in o.data.materials}
    roofs = [r for r in k("ROOFS") if f"outpost-{r}" in names]
    expected = {f"outpost-{name}" for name in LIBRARY if name != "roof"} | {f"outpost-{r}" for r in roofs}
    if len(roofs) != 1 or names != expected:
        raise ValueError(f"outpost house: the materials input must hold exactly {sorted(expected)}, not {sorted(names)}")
    roof = roofs[0]
    for obj in library:
        bpy.data.objects.remove(obj)
    imported = import_glb(far_path)
    # The far geometry's untextured placeholders step aside for the library's materials and the pages baked here.
    for mat in {m for o in imported if o.type == "MESH" for m in o.data.materials}:
        mat.name = f"{mat.name}.far-input"
    roots = {o.name: o for o in imported if o.type == "EMPTY"}

    def dressed(part, location=(0, 0, 0), yaw=0.0):
        root, _ = k("build")(part, collection, location, roof if part in k("ROOFED") else "shingle", yaw)
        return root

    def check_dressed(objects):
        for obj in objects:
            for mat in obj.data.materials:
                if mat.name not in expected:
                    raise ValueError(f"outpost house: {obj.name} was dressed with {mat.name}, which the materials input does not hold")

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.seed = 0

    far_image, far_mat = bake_image(FAR_PAGE, k("FAR_TEXTURE"), k("FAR_DARK"))
    cards = sorted((name.split("|")[1], name.split("|")[2], root) for name, root in roots.items() if name.startswith("far|"))
    for part in plan["parts"]:
        sources = mesh_objects(dressed(part))
        check_dressed(sources)
        bpy.context.view_layer.update()
        for _, level, root in [c for c in cards if c[0] == part]:
            (card,) = mesh_objects(root)
            card.data.materials.clear()
            card.data.materials.append(far_mat)
            bpy.ops.object.select_all(action="DESELECT")
            for source in sources:
                source.select_set(True)
            card.select_set(True)
            bpy.context.view_layer.objects.active = card
            bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=0.3,
                                max_ray_distance=0.6, margin=2, use_clear=False, target="IMAGE_TEXTURES")
        for obj in sources:
            bpy.data.objects.remove(obj)
        for obj in list(collection.objects):
            if obj.type == "EMPTY" and not obj.name.startswith(("far|", "impostor")):
                bpy.data.objects.remove(obj)

    impostor_image, impostor_mat = bake_image(IMPOSTOR_PAGE, k("IMPOSTOR_TEXTURE"))
    placed = place(plan, collection, dressed)
    for objs in placed.values():
        check_dressed(objs)
    target = next(o for o in mesh_objects(roots["impostor"]) if o.data.materials[0].name.startswith("outpost-impostor"))
    target.data.materials.clear()
    target.data.materials.append(impostor_mat)
    bpy.ops.object.select_all(action="DESELECT")
    for objs in placed.values():
        for obj in objs:
            obj.select_set(True)
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    # A combined workroom's planar far facade bakes the doorway one metre back.
    ray_distance = 1.6 if plan.get("workroom") and plan.get("entry") else 0.8
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"COLOR"}, use_selected_to_active=True, cage_extrusion=0.3,
                        max_ray_distance=ray_distance, margin=4, target="IMAGE_TEXTURES")
    for image in (far_image, impostor_image):
        image.file_format = "PNG"
        image.pack()
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj)
    return quads("outpost.house.pages", [far_mat, impostor_mat], collection), roof


def validate(arguments, inputs):
    if not isinstance(arguments, dict) or arguments.get("schemaVersion") != 1 or arguments.get("component") not in COMPONENTS:
        raise ValueError(f"outpost house arguments must be {{schemaVersion: 1, component: {' | '.join(COMPONENTS)}, ...}}")
    component = arguments["component"]
    expected = {"schemaVersion", "component"} | COMPONENT_ARGUMENTS[component]
    if set(arguments) != expected:
        raise ValueError(f"outpost house component {component} takes exactly the arguments {sorted(expected)}")
    expected_inputs = KIT_INPUTS | COMPONENT_INPUTS[component]
    if component == "module" and arguments.get("part") == "floor-tile":
        expected_inputs = expected_inputs | {"floor"}
    if set(inputs) != expected_inputs:
        raise ValueError(f"outpost house component {component} takes exactly the inputs {sorted(expected_inputs)}")
    if component == "materials":
        if arguments["roof"] not in ("shingle", "slate"):
            raise ValueError("outpost house materials: roof is shingle or slate")
        wear = arguments["wear"]
        if isinstance(wear, bool) or not isinstance(wear, (int, float)) or not 0 <= wear <= 1:
            raise ValueError("outpost house materials: wear is a number in [0, 1]")
        palette = arguments["palette"]
        if not isinstance(palette, dict) or set(palette) != set(PALETTE) or not all(isinstance(v, str) and HEX.match(v) for v in palette.values()):
            raise ValueError(f"outpost house materials: palette holds exactly {sorted(PALETTE)} as #rrggbb sRGB")


def export(output_path, objects, tangents):
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.ops.export_scene.gltf(
        filepath=output_path, export_format="GLB", use_selection=True, export_yup=True, export_texcoords=True,
        export_normals=True, export_tangents=tangents, export_vertex_color="NONE", export_animations=False, export_skins=False,
        export_morph=False, export_cameras=False, export_lights=False, export_extras=False)


def generate(output_path, arguments, inputs):
    validate(arguments, inputs)
    use_kit(inputs.load_source("outpost"), inputs.load_source("common"), inputs.get("kit"))
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    collection = bpy.context.scene.collection
    component = arguments["component"]
    result = {"recipe": "outpost-house-v1", "component": component}
    if component == "module":
        part = arguments["part"]
        if part == "floor-tile":
            floor = inputs.load_source("floor")
            original = KIT["outpost"]["material"]
            KIT["outpost"]["material"] = placeholder
            try:
                mesh = floor["build_tile"](KIT["outpost"], collection)
                mesh.name = "outpost.floor-tile.mesh"
            finally:
                KIT["outpost"]["material"] = original
            root = bpy.data.objects.new("outpost.floor-tile", None)
            collection.objects.link(root)
            mesh.parent = root
            info = {"collisionProxies": []}
        else:
            root, info = undressed(part, collection)
        objects = [root] + list(root.children_recursive)
        bpy.context.view_layer.update()
        points = [o.matrix_world @ v.co for o in objects if o.type == "MESH" for v in o.data.vertices]
        gltf = [(p.x, p.z, -p.y) for p in points]
        bounds = {"min": [round(min(p[i] for p in gltf), 6) for i in range(3)], "max": [round(max(p[i] for p in gltf), 6) for i in range(3)]}
        export(output_path, objects, True)
        materials = sorted({m.name for o in objects if o.type == "MESH" for m in o.data.materials})
        return {**result, "part": part, "triangleCount": triangles(objects), "bounds": bounds, "materials": materials,
                "generated": {"modules": 1, "textures": 0, "bakes": 0}, **info}
    if component == "materials":
        mats = library_materials(arguments["roof"], float(arguments["wear"]), arguments["palette"])
        obj = quads("outpost.house.materials", mats, collection)
        export(output_path, [obj], False)
        images = sorted({n.image.name for m in mats for n in m.node_tree.nodes if n.type == "TEX_IMAGE" and n.image})
        return {**result, "roof": arguments["roof"], "wear": arguments["wear"], "palette": arguments["palette"],
                "materials": [m.name for m in mats], "images": images, "generated": {"modules": 0, "textures": len(images), "bakes": 0}}
    if component == "far-geometry":
        plan = read_plan(inputs["plan"])
        roots, info = far_geometry(plan, collection)
        export(output_path, [o for r in roots for o in [r] + list(r.children_recursive)], False)
        return {**result, **info, "generated": {"modules": 0, "textures": 0, "bakes": 0}}
    plan = read_plan(inputs["plan"])
    obj, roof = far_bake(plan, inputs["far"], inputs["materials"], collection)
    export(output_path, [obj], False)
    return {**result, "roof": roof, "pages": [FAR_PAGE, IMPOSTOR_PAGE], "generated": {"modules": 0, "textures": 0, "bakes": 2}}
