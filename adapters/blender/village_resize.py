"""Interactive wall resizing for the Village Blender library."""

bl_info = {
    "name": "Village Resize",
    "author": "Asset Tooling",
    "version": (1, 4, 0),
    "blender": (5, 3, 0),
    "location": "View3D > Sidebar > Village",
    "category": "Object",
}

import json
import math
from copy import deepcopy
from functools import lru_cache
from importlib.resources import files

import bpy
from bpy_extras.view3d_utils import location_3d_to_region_2d
from mathutils import Vector

from . import village

AXES = ((0, -1), (1, 0), (0, 1), (-1, 0))
KINDS = {v: k for k, v in village.KINDS.items()}


def rows(plan, index):
    return [plan["wings"][index - 1]] if index else plan["levels"]


def read_plan(scene):
    """Fold live GN edits into the next resize, including per-bay finish changes."""
    plan = json.loads(scene["village_plan"])
    choices = {}
    for obj in scene.objects:
        if "village_row" not in obj:
            continue
        index, level, side, i = obj["village_row"].split(":")
        spec = rows(plan, int(index))[int(level)]
        value = obj.modifiers["Facade"].properties.inputs.Socket_2.value
        code = "O" if value == "Open Arcade" else KINDS[value.split()[1]]
        row = spec[side]
        spec[side] = row[: int(i)] + code + row[int(i) + 1 :]
        choices.setdefault((int(index), int(level), side), [None] * len(row))[int(i)] = value
    village.layout(plan)
    return plan, choices


def step(plan, choices, index, edge, grow):
    """Insert or remove matching columns on the two perpendicular faces."""
    plan, choices = deepcopy((plan, choices))
    levels = rows(plan, index)
    points = plan.get("outline")
    if points:
        before = village.outline.runs(points)
        for k in (edge, (edge + 1) % len(points)):
            for axis, v in enumerate(before[edge].normal):
                points[k][axis] += v if grow else -v
        after = village.outline.runs(points)
        if [e.turn for e in before] != [e.turn for e in after]:
            raise ValueError("Keep at least one bay per wall")
    for offset in (1, -1):
        if points:
            adjacent = (edge + offset) % len(points)
            side = str(adjacent)
            grow = after[adjacent].length > before[adjacent].length
        else:
            side = village.SIDES[(edge + offset) % 4]
        n = len(levels[0][side])
        start = offset == 1
        wings = [] if index else [w for w in plan.get("wings", []) if w["side"] == side]
        protected = {i for w in wings for i in (w["start"], w["start"] + 1)}
        if grow:
            at = 0 if start else n
        else:
            order = range(n) if start else reversed(range(n))
            at = next((i for i in order if i not in protected and levels[0][side][i] not in "DP"), None)
            if at is None:
                raise ValueError("No free bay beside this connection")
        for level, spec in enumerate(levels):
            row = list(spec[side])
            live = choices.get((index, level, side))
            if grow:
                neighbour = row[0 if start else -1]
                extra = {"O": "O", ".": "A", "D": "A", "P": "A"}.get(neighbour, ".")
                row.insert(at, extra)
                if live is not None:
                    live.insert(at, None)
            else:
                row.pop(at)
                if live is not None:
                    live.pop(at)
            spec[side] = "".join(row)
        for wing in wings:
            if wing["start"] >= at:
                wing["start"] += 1 if grow else -1
        if not index and side in plan.get("dormers", {}):
            slots = plan["dormers"][side]
            shift = (1 if grow else -1) if start else 0
            plan["dormers"][side] = [i + shift for i in slots if 0 < i + shift < len(levels[0][side]) - 1]
    village.layout(plan)
    return plan, choices


def handles(plan, origin):
    for i, block in enumerate(village.layout(plan)):
        if block.edges:
            for k, e in enumerate(block.edges):
                dx, dy = village.outline.DIRECTIONS[e.turn]
                axis = Vector((*e.normal, 0))
                point = Vector(
                    (
                        2 * e.x + dx * e.length,
                        2 * e.y + dy * e.length,
                        plan.get("height", 3 * len(block.levels)) * plan.get("storeys", 1),
                    )
                )
                yield i, k, point + axis * 0.45, axis
            continue
        if block.roof == "spire":
            continue
        for edge in range(1 if i else 4):
            axis = Vector((*AXES[(block.turn + edge) % 4], 0))
            extent = block.w if edge % 2 else block.d
            point = Vector((origin[0] + block.x, origin[1] + block.y, 3 * len(block.levels))) + axis * (
                extent + 0.45
            )
            yield i, edge, point, axis


def remove(pieces):
    meshes = {
        obj.data
        for obj in pieces
        if obj.get("village_asset", "").startswith(("Roof_RoundTiles", "Hip", "Envelope "))
    }
    bpy.data.batch_remove(ids=pieces)
    for mesh in meshes:
        if not mesh.users:
            bpy.data.meshes.remove(mesh)


class WallPreview:
    """Deform evaluated bays and their shared seams without editing library meshes."""

    def __init__(self, scene, index, edge, pieces):
        self.key = index, edge
        plan = json.loads(scene["village_plan"])
        block = village.layout(plan)[index]
        _, _, point, axis = next(h for h in handles(plan, scene["village_origin"]) if h[:2] == self.key)
        self.axis = axis
        half = block.edges[edge].length if block.edges else (block.d if edge % 2 else block.w)
        data = bpy.data.lattices.new("Wall preview")
        self.cage = bpy.data.objects.new("Wall preview", data)
        scene.collection.objects.link(self.cage)
        self.cage.hide_select = True
        self.cage.hide_render = True
        self.cage.hide_set(True)
        self.cage.location = point - axis * 0.45
        self.cage.rotation_euler.z = math.atan2(axis.y, axis.x)
        # One horizontal layer acts through all floors. Keep half a metre of
        # rigid trim at the moving wall and taper back to the next grid line.
        data.points_u = 9
        data.points_v = min(63, 4 * half + 9) if block.edges else 2
        data.points_w = 1
        data.interpolation_type_u = data.interpolation_type_v = "KEY_LINEAR"
        unit = data.points[1].co.x - data.points[0].co.x
        self.cage.scale = (0.5 / unit, (2 * half + 4) / (2 * data.points[-1].co.y), 1)
        self.weights = []
        for p in data.points:
            u, v, _ = p.co
            across = (abs(u) if block.edges else -u) / unit
            along = abs(v * self.cage.scale.y) - half if block.edges else 0
            weight = max(0, min(1, (4 - across) / 3, (2 - along) / 1.5))
            if weight:
                self.weights.append((p, u, weight * unit))
        self.roof = None
        self.mods = []
        self.offset = 0
        prefix = scene["village_name"] + " wing "
        for obj in pieces:
            if index and not obj.users_collection[0].name.startswith(f"{prefix}{index} ·"):
                continue
            mod = obj.modifiers.new("Wall preview", "LATTICE")
            mod.object = self.cage
            self.mods.append((obj, mod))
            if obj.get("village_asset") == "Hip":
                self.roof = obj, mod, obj.data, block

    def deform(self, metres):
        self.offset = metres
        for p, u, weight in self.weights:
            p.co_deform.x = u + 2 * metres * weight
        self.cage.data.update_tag()
        if self.roof:
            # Re-solve the moving eaves so ridges and valleys also travel
            # continuously, even when the nearest whole-bay plan changes.
            _, mod, base, block = self.roof
            edges = list(block.edges)
            for i in (self.key[1], (self.key[1] + 1) % len(edges)):
                e = edges[i]
                edges[i] = e._replace(x=e.x + self.axis.x * metres / 2, y=e.y + self.axis.y * metres / 2)
            try:
                mesh = village.outline.roof_geometry(tuple(edges), block.pitch, base.materials)
            except ValueError:
                # A singular intermediate intersection can still use the cage.
                mesh = base
            mod.show_viewport = mesh == base
            self.swap_roof(mesh)

    def swap_roof(self, mesh):
        obj, _, base, _ = self.roof
        previous = obj.data
        obj.data = mesh
        if previous != base and not previous.users:
            bpy.data.meshes.remove(previous)

    def clear(self):
        if self.roof:
            self.swap_roof(self.roof[2])
        for obj, mod in self.mods:
            obj.modifiers.remove(mod)
        data = self.cage.data
        bpy.data.objects.remove(self.cage, do_unlink=True)
        bpy.data.lattices.remove(data)


# Only a live modal gesture may offset a gizmo. Never persist interim coordinates.
previews = {}


class Drag:
    """Keep the original objects until release so Escape can restore them exactly."""

    def __init__(self, scene, index, edge):
        self.scene = scene
        self.index = index
        self.edge = edge
        self.saved_plan = scene["village_plan"]
        self.plan, self.choices = read_plan(scene)
        self.origin = list(scene["village_origin"])
        self.original = [o for o in scene.objects if "village_piece" in o]
        if (
            len(self.original) != scene["village_count"]
            or len({o["village_piece"] for o in self.original}) != len(self.original)
            or any(
                len(o.users_collection) != 1
                or len(o.users_scene) != 1
                or o.parent
                or o.animation_data
                or len(o.modifiers) > int("village_row" in o)
                for o in self.original
            )
        ):
            raise ValueError("Resize requires intact, unparented generated pieces")
        self.groups = [o.users_collection[0] for o in self.original]
        self.assets = {o.name: o for o in bpy.data.objects if o.asset_data}
        self.preview = []
        self.delta = 0
        self.active = scene.view_layers[0].objects.active
        self.requested = 0
        self.limit = ""
        self.bounds = {}

    def clear_preview(self):
        preview = previews.pop(self.scene, None)
        if preview:
            preview.clear()

    def slide(self, bays):
        if "footprint" in self.plan:
            if abs(bays - self.delta) < 0.000001:
                return ""
            try:
                plan = village.envelope.move(self.plan, self.edge, 2 * bays)
                block = village.layout(plan)[0]
                village.outline.roof_shape(block.edges, block.pitch, village.outline.packaged_solver())
            except ValueError as exc:
                return str(exc)
            return self.rebuild(plan, {}, bays, "")
        target = round(bays)
        limit = self.move(target)
        residual = 2 * (bays - self.delta)
        if not limit and abs(residual) > 0.0001:
            direction = residual > 0
            key = self.delta, direction
            if key not in self.bounds:
                try:
                    step(
                        json.loads(self.scene["village_plan"]) if self.delta else self.plan,
                        {},
                        self.index,
                        self.edge,
                        direction,
                    )
                    self.bounds[key] = ""
                except ValueError as exc:
                    self.bounds[key] = str(exc)
            limit = self.bounds[key]
            if not limit:
                if self.scene not in previews:
                    previews[self.scene] = WallPreview(
                        self.scene, self.index, self.edge, self.preview or self.original
                    )
                previews[self.scene].deform(residual)
                return ""
        self.clear_preview()
        return limit

    def move(self, target):
        if target == self.requested:
            return self.limit
        self.clear_preview()
        self.requested = target
        plan, choices = self.plan, self.choices
        delta = 0
        limit = ""
        for _ in range(abs(target)):
            try:
                candidate, live = step(plan, choices, self.index, self.edge, target > 0)
                if "outline" in candidate:
                    block = village.layout(candidate)[0]
                    village.outline.roof_shape(block.edges, block.pitch, village.outline.packaged_solver())
                plan, choices = candidate, live
            except ValueError as exc:
                limit = str(exc)
                break
            delta += 1 if target > 0 else -1
        self.limit = limit
        return self.rebuild(plan, choices, delta, limit)

    def rebuild(self, plan, choices, delta, limit):
        if delta == self.delta:
            return limit
        if not delta:
            self.cancel()
            return limit
        origin = self.origin.copy()
        if not self.index and "outline" not in plan and "footprint" not in plan:
            dx, dy = AXES[self.edge]
            origin = [origin[0] + dx * delta, origin[1] + dy * delta]
        pieces = []
        scene = self.scene
        name = scene["village_name"]
        roofs = scene.collection.children[name + " · Roof"]
        blocks = village.layout(plan)
        # Reuse the existing collections and avoid touching user-added objects.
        groups = {}

        def group(label, parent):
            dest = parent.children[label]
            temp = bpy.data.collections.new("Resize preview")
            groups[temp] = dest
            return temp

        try:
            for i, block in enumerate(blocks):
                label = f"{name} wing {i}" if i else name
                village.build_block(scene, label, block, self.assets, roofs, group, i)
            for temp, dest in groups.items():
                if dest.name in roofs.children:
                    village.finish_tiles(temp, plan.get("tiles", "Clay"))
                for obj in temp.objects:
                    obj.location += Vector((*origin, 0))
                    obj["village_piece"] = len(pieces)
                    pieces.append(obj)
                    if "village_row" in obj:
                        index, level, side, k = obj["village_row"].split(":")
                        value = choices[(int(index), int(level), side)][int(k)]
                        if value:
                            obj.modifiers["Facade"].properties.inputs.Socket_2.value = value
        except Exception:
            remove([obj for temp in groups for obj in temp.objects])
            raise
        else:
            if self.preview:
                remove(self.preview)
            else:
                for obj, dest in zip(self.original, self.groups, strict=True):
                    dest.objects.unlink(obj)
            for temp, dest in groups.items():
                for obj in temp.objects:
                    dest.objects.link(obj)
        finally:
            bpy.data.batch_remove(ids=list(groups))
        self.preview = pieces
        self.delta = delta
        scene["village_plan"] = json.dumps(plan)
        scene["village_origin"] = origin
        return limit

    def cancel(self):
        self.clear_preview()
        if self.preview:
            remove(self.preview)
            self.preview = []
            for obj, dest in zip(self.original, self.groups, strict=True):
                dest.objects.link(obj)
            self.scene["village_plan"] = self.saved_plan
            self.scene["village_origin"] = self.origin
            self.delta = 0
            if self.active:
                self.scene.view_layers[0].objects.active = self.active

    def finish(self):
        self.clear_preview()
        if not self.preview:
            return
        self.scene["village_count"] = len(self.preview)
        selected = self.active.get("village_row") if self.active else None
        shell = self.active.get("village_asset") if self.active else None
        floor = self.active.get("village_storey") if self.active else None
        remove(self.original)
        for obj in self.preview:
            obj.select_set(False)
            if (
                "footprint" in self.plan
                and obj.get("village_asset") == shell
                and obj.get("village_storey") == floor
            ):
                self.scene.view_layers[0].objects.active = obj
                obj.select_set(True)
            if "village_row" in obj:
                index, level, side, k = obj["village_row"].split(":")
                name = self.scene["village_name"]
                if int(index):
                    name += f" wing {index}"
                obj.name = f"{name} {int(level) + 1} {side} {int(k) + 1}"
                if obj["village_row"] == selected:
                    self.scene.view_layers[0].objects.active = obj
                    obj.select_set(True)
        camera = self.scene.camera
        review = self.scene.collection.children.get(self.scene["village_name"] + " · Review")
        if (
            self.scene.village_frame
            and camera
            and review
            and camera.name in review.objects
            and not (camera.animation_data or camera.parent or camera.constraints)
        ):
            village.frame(self.scene, village.layout(json.loads(self.scene["village_plan"])))


def controls(scene):
    result = list(handles(json.loads(scene["village_plan"]), scene["village_origin"]))
    preview = previews.get(scene)
    if preview:
        for i, (index, edge, point, axis) in enumerate(result):
            if (index, edge) == preview.key:
                result[i] = (index, edge, point + axis * preview.offset, axis)
    return result


class VILLAGE_OT_resize(bpy.types.Operator):
    bl_idname = "village.resize"
    bl_label = "Resize house"
    bl_description = "Drag to resize. Modular houses snap to whole bays. Escape cancels"
    bl_options = {"UNDO", "BLOCKING"}  # noqa: RUF012 - Blender registration flags

    handle: bpy.props.IntProperty()

    def invoke(self, context, event):
        index, edge, point, axis = controls(context.scene)[self.handle]

        def project(p):
            return location_3d_to_region_2d(context.region, context.region_data, p)

        end, start = project(point + axis * 2), project(point)
        if end is None or start is None:
            return {"CANCELLED"}
        self.unit = end - start
        if self.unit.length < 8:
            self.report({"WARNING"}, "Orbit the view to see this edge")
            return {"CANCELLED"}
        try:
            self.drag = Drag(context.scene, index, edge)
        except (ValueError, KeyError) as exc:
            self.report({"WARNING"}, str(exc))
            return {"CANCELLED"}
        self.start = Vector((event.mouse_x, event.mouse_y))
        context.window_manager.modal_handler_add(self)
        return {"RUNNING_MODAL"}

    def modal(self, context, event):
        if event.type in {"ESC", "RIGHTMOUSE", "WINDOW_DEACTIVATE"}:
            self.cancel(context)
            return {"CANCELLED"}
        if event.type == "MOUSEMOVE":
            pixels = Vector((event.mouse_x, event.mouse_y)) - self.start
            try:
                limit = self.drag.slide(pixels.dot(self.unit) / self.unit.length_squared)
            except (KeyError, ValueError, TypeError, RuntimeError, AttributeError) as exc:
                self.cancel(context)
                self.report({"ERROR"}, str(exc))
                return {"CANCELLED"}
            block = village.layout(json.loads(context.scene["village_plan"]))[self.drag.index]
            preview = previews.get(context.scene)
            travel = self.drag.delta * 2 + (preview.offset if preview else 0)
            free = block.roof == "envelope"
            action = "Release to keep" if free else "Release to snap"
            size = (
                f"{2 * block.w:.3f} × {2 * block.d:.3f} m"
                if free
                else f"Snap: {2 * block.w} × {2 * block.d} m"
            )
            context.area.header_text_set(
                f"{travel:+.3f} m    |    {size}    |    {limit or action}    ·    Esc cancels"
            )
            context.area.tag_redraw()
        if event.type == "LEFTMOUSE" and event.value == "RELEASE":
            context.area.header_text_set(None)
            self.drag.finish()
            return {"FINISHED"} if self.drag.delta else {"CANCELLED"}
        return {"RUNNING_MODAL"}

    def cancel(self, context):
        self.drag.cancel()
        context.area.header_text_set(None)
        context.area.tag_redraw()


class VILLAGE_GGT_edges(bpy.types.GizmoGroup):
    bl_idname = "VILLAGE_GGT_edges"
    bl_label = "Village walls"
    bl_space_type = "VIEW_3D"
    bl_region_type = "WINDOW"
    bl_options = {"3D", "PERSISTENT", "SHOW_MODAL_ALL"}  # noqa: RUF012 - Blender registration flags

    @classmethod
    def poll(cls, context):
        return (
            context.mode == "OBJECT" and "village_plan" in context.scene and context.scene.village_handles
        )

    def setup(self, context):
        self.arrows = []

    def draw_prepare(self, context):
        edges = controls(context.scene)
        while len(self.arrows) < len(edges):
            arrow = self.gizmos.new("GIZMO_GT_arrow_3d")
            arrow.scale_basis = 0.85
            arrow.line_width = 5
            arrow.draw_style = "NORMAL"
            arrow.alpha = 0.95
            arrow.color_highlight = (1, 0.95, 0.5)
            arrow.alpha_highlight = 1
            arrow.use_draw_modal = True
            arrow.target_set_operator("village.resize").handle = len(self.arrows)
            self.arrows.append(arrow)
        for i, arrow in enumerate(self.arrows):
            arrow.hide = i >= len(edges)
            if not arrow.hide:
                index, _, point, axis = edges[i]
                arrow.color = (1, 0.42, 0.04) if index else (0.06, 0.72, 1)
                matrix = axis.to_track_quat("Z", "Y").to_matrix().to_4x4()
                matrix.translation = point
                arrow.matrix_basis = matrix


@lru_cache(maxsize=1)
def has_solver():
    return files(__package__).joinpath(village.outline.WHEEL).is_file()


class VILLAGE_OT_from_face(bpy.types.Operator):
    bl_idname = "village.from_face"
    bl_label = "Build from footprint"
    bl_description = "Create a new scene from a horizontal right-angled face"
    bl_options = {"REGISTER", "UNDO"}  # noqa: RUF012

    mode: bpy.props.EnumProperty(
        name="Construction",
        items=[
            ("MODULAR", "Modular · 2 m", "Assemble kit bays"),
            ("FREE", "Top-down · metres", "Generate a continuous shell"),
        ],
    )
    storeys: bpy.props.IntProperty(name="Storeys", min=1, max=4, default=1)
    rooms: bpy.props.IntProperty(name="Rooms per floor", min=1, max=4, default=1)
    stairs: bpy.props.EnumProperty(name="Stair side", items=[("left", "Left", ""), ("right", "Right", "")])
    height: bpy.props.FloatProperty(name="Floor height", default=3, min=2.7, max=4.5, unit="LENGTH")
    spacing: bpy.props.FloatProperty(name="Window spacing", default=2.4, min=1.8, max=5, unit="LENGTH")
    finish: bpy.props.EnumProperty(name="Walls", items=[(k, k, "") for k in village.FINISHES])
    tiles: bpy.props.EnumProperty(name="Tiles", items=[(k, k, "") for k in village.TILES])
    pitch: bpy.props.IntProperty(name="Pitch (degrees)", default=40, min=20, max=60)

    @classmethod
    def poll(cls, context):
        return (
            "village_plan" in context.scene
            and has_solver()
            and context.mode == "OBJECT"
            and context.object is not None
            and context.object.type == "MESH"
        )

    def draw(self, context):
        self.layout.prop(self, "mode")
        if self.mode == "FREE":
            self.layout.prop(self, "storeys")
            self.layout.prop(self, "rooms")
            if self.storeys > 1 or self.rooms > 1:
                self.layout.label(text="Rectangular plans only")
            if self.storeys > 1:
                self.layout.prop(self, "stairs")
            self.layout.prop(self, "height")
            self.layout.prop(self, "spacing")
        else:
            self.layout.label(text="Snap the sketch to the 2 m grid")
        for key in ("finish", "tiles", "pitch"):
            self.layout.prop(self, key)

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        try:
            plan = village.outline.from_face(
                context.object, self.finish, self.tiles, self.pitch, metric=self.mode == "FREE"
            )
            if self.mode == "FREE":
                plan.update(
                    height=self.height,
                    spacing=self.spacing,
                    storeys=self.storeys,
                    rooms=self.rooms,
                    stairs=self.stairs,
                )
                if self.storeys > 1 and len(plan["footprint"]) == 4:
                    try:
                        village.layout(plan)
                    except ValueError:
                        plan["entry"] = (plan["entry"] + 1) % 4
            blocks = village.layout(plan)
            village.outline.roof_shape(blocks[0].edges, self.pitch, village.outline.packaged_solver())
        except (ValueError, FileNotFoundError) as exc:
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        assets = {o.name: o for o in bpy.data.objects if o.asset_data}
        name = next(f"House{i}" for i in range(1, 10000) if f"House{i}" not in bpy.data.scenes)
        scene = village.assemble(name, blocks, assets, self.tiles, plan)
        village.stage(scene, blocks)
        return {"FINISHED"}


class VILLAGE_OT_offset(bpy.types.Operator):
    bl_idname = "village.offset_wall"
    bl_label = "Move wall"
    bl_description = "Enter an exact distance. Positive moves out, negative moves in"
    bl_options = {"REGISTER", "UNDO"}  # noqa: RUF012

    edge: bpy.props.IntProperty(min=0, options={"HIDDEN"})
    distance: bpy.props.FloatProperty(name="Outward offset", unit="LENGTH", precision=3)

    @classmethod
    def poll(cls, context):
        return context.mode == "OBJECT" and "footprint" in json.loads(
            context.scene.get("village_plan", "{}")
        )

    def invoke(self, context, event):
        self.distance = 0
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        if self.edge >= len(controls(context.scene)) or abs(self.distance) < 0.00001:
            return {"CANCELLED"}
        drag = None
        try:
            drag = Drag(context.scene, 0, self.edge)
            limit = drag.slide(self.distance / 2)
            if limit:
                raise ValueError(limit)
        except (ValueError, KeyError, RuntimeError, TypeError, AttributeError) as exc:
            if drag:
                drag.cancel()
            self.report({"ERROR"}, str(exc))
            return {"CANCELLED"}
        drag.finish()
        return {"FINISHED"}


class VILLAGE_OT_cutaway(bpy.types.Operator):
    bl_idname = "village.cutaway"
    bl_label = "Inspect floor"
    bl_description = "Show the building up to this floor, or restore its roof"
    bl_options = {"UNDO"}  # noqa: RUF012

    floor: bpy.props.IntProperty(min=0)

    @classmethod
    def poll(cls, context):
        return "footprint" in json.loads(context.scene.get("village_plan", "{}"))

    def execute(self, context):
        scene = context.scene
        name = scene["village_name"]
        count = json.loads(scene["village_plan"]).get("storeys", 1)
        if self.floor > count:
            return {"CANCELLED"}
        groups = scene.collection.children
        groups[name + " · Roof"].hide_viewport = bool(self.floor)
        for i in range(2, count + 1):
            groups[f"{name} · Floor {i}"].hide_viewport = bool(self.floor and i > self.floor)
        return {"FINISHED"}


class VILLAGE_PT_resize(bpy.types.Panel):
    bl_label = "Resize house"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Village"

    @classmethod
    def poll(cls, context):
        return "village_plan" in context.scene

    def draw(self, context):
        scene = context.scene
        if has_solver():
            self.layout.operator("village.from_face")
        self.layout.prop(scene, "village_handles", toggle=True)
        self.layout.prop(scene, "village_frame")
        for i, block in enumerate(village.layout(json.loads(scene["village_plan"]))):
            if block.roof == "envelope":
                self.layout.label(text=f"Top-down · {2 * block.w:.3f} × {2 * block.d:.3f} m")
                self.layout.label(text="Free resize · Esc cancels")
                row = self.layout.row(align=True)
                row.operator("village.cutaway", text="Roof").floor = 0
                for level in range(1, block.levels[0].get("storeys", 1) + 1):
                    row.operator("village.cutaway", text=str(level)).floor = level
                column = self.layout.column(align=True)
                column.enabled = context.mode == "OBJECT"
                column.label(text="Move a wall by distance")
                for k, edge in enumerate(block.edges):
                    direction = ("-Y", "+X", "+Y", "-X")[edge.turn]
                    label = f"{k + 1}   {direction}    {2 * edge.length:g} m long"
                    column.operator("village.offset_wall", text=label).edge = k
                return
            label = f"Wing {i}" if i else "Main"
            self.layout.label(text=f"{label}    {block.w * 2} × {block.d * 2} m")
        self.layout.label(text="Release snaps to 2 m · Esc cancels")


CLASSES = (
    VILLAGE_OT_cutaway,
    VILLAGE_OT_offset,
    VILLAGE_OT_from_face,
    VILLAGE_OT_resize,
    VILLAGE_GGT_edges,
    VILLAGE_PT_resize,
)


def register():
    bpy.types.Scene.village_handles = bpy.props.BoolProperty(name="Show edge handles", default=True)
    bpy.types.Scene.village_frame = bpy.props.BoolProperty(name="Fit review camera", default=True)
    for cls in CLASSES:
        bpy.utils.register_class(cls)


def unregister():
    for cls in reversed(CLASSES):
        bpy.utils.unregister_class(cls)
    del bpy.types.Scene.village_handles
    del bpy.types.Scene.village_frame
