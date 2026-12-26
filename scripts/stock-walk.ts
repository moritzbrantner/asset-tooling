import { waterfront } from "./stock-waterfront.ts";
import { crossing } from "./stock-crossing.ts";
import RAPIER from "@dimforge/rapier3d-compat";
import { join } from "node:path";
import { navigation, roomPlan, type Placement, type Waypoint } from "./stock-library.ts";

type Box = { min: [number, number, number]; max: [number, number, number] };
type Slider = Box & { kind: string; travel: number[]; contact?: string };
type Building = {
  key: string;
  sliders?: Slider[];
  plan?: ReturnType<typeof roomPlan>;
  options: Placement;
  path: Waypoint[];
  contacts: (Box & { role: string; shape: string; boxes: Box[] })[];
};

export function traverse(boxes: Box[], path: Waypoint[], sz?: number) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  try {
    const [entrance, , start] = path[0]!;
    const ground: Box[] = sz === undefined ? [] : [{ min: [-3, -0.25, 1.9 * sz], max: [3, 0, 4 * sz] }];
    for (const {
      min: [x, y, z],
      max: [u, v, w],
    } of [...boxes, ...ground]) {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid((u - x) / 2, (v - y) / 2, (w - z) / 2).setTranslation(
          (x + u) / 2,
          (y + v) / 2,
          (z + w) / 2,
        ),
      );
    }
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(entrance, 0.906, start),
    );
    const player = world.createCollider(RAPIER.ColliderDesc.cuboid(0.28, 0.9, 0.28), body);
    const controller = world.createCharacterController(0.003);
    controller.enableAutostep(0.21, 0.025, false);
    controller.enableSnapToGround(0.24);
    world.step();
    let frames = 0;
    function move(x: number, z: number, y: number) {
      const start = body.translation();
      const limit = 180 + Math.ceil(Math.hypot(x - start.x, z - start.z) / 0.035);
      for (let i = 0; i < limit; i++) {
        const p = body.translation(),
          dx = x - p.x,
          dz = z - p.z;
        const distance = Math.hypot(dx, dz);
        if (distance < 0.018 && Math.abs(p.y - 0.9 - y) < 0.02) return;
        const speed = Math.min(1, 0.035 / Math.max(distance, 0.001));
        controller.computeColliderMovement(player, {
          x: dx * speed,
          y: controller.computedGrounded() ? -0.01 : -0.055,
          z: dz * speed,
        });
        const m = controller.computedMovement();
        body.setNextKinematicTranslation({ x: p.x + m.x, y: p.y + m.y, z: p.z + m.z });
        world.step();
        frames++;
      }
      throw new Error("Cannot reach " + [x, y, z] + " from " + JSON.stringify(body.translation()));
    }
    for (const [x, y, z] of path.slice(1)) move(x, z, y);
    return frames;
  } finally {
    world.free();
  }
}

if (import.meta.main) {
  await RAPIER.init();
  const { parts }: { parts: (Building & Parameters<typeof waterfront>[0][number])[] } = await Bun.file(
    join(process.argv[2]!, "parts.json"),
  ).json();
  console.log(checkContacts(parts));
  const interiors = parts.filter((p) => p.options.door !== undefined);
  if (!interiors.length) throw new Error("No interiors");
  for (const { key, options, contacts, path, plan, sliders } of interiors) {
    const boxes = contacts.find((c) => c.role === "collision")!.boxes;
    if (JSON.stringify(path) !== JSON.stringify(navigation(options))) throw new Error("Stale path for " + key);
    const run = (shapes: Box[]) => traverse(shapes, path, options.scale?.[1] ?? 1);
    const frames = run(boxes);
    if (JSON.stringify(plan) !== JSON.stringify(roomPlan(options))) throw new Error("Stale room plan for " + key);
    const barriers: Box[] = [
      { min: [-3, 0, 1.9 * (options.scale?.[1] ?? 1)], max: [3, 2.4, 2.1 * (options.scale?.[1] ?? 1)] },
    ];
    if (plan) {
      const doors = sliders?.filter((s) => s.kind === "door") ?? [];
      if (doors.length !== plan.rooms.filter((r) => r.use === "stair").length) throw new Error("Missing door controls");
      for (const door of doors) {
        const shift = (p: number[]) => p.map((v, i) => v + door.travel[i]!) as Box["min"];
        barriers.push({ min: shift(door.min), max: shift(door.max) });
      }
    }
    for (const barrier of barriers) {
      let stopped = false;
      try {
        run([...boxes, barrier]);
      } catch (error) {
        if (!String(error).includes("Cannot reach")) throw error;
        stopped = true;
      }
      if (!stopped) throw new Error("Controller walked through closed door");
    }
    console.log(key, frames, "frames,", barriers.length, "blocked controls stopped");
  }
  if (process.argv[3]) {
    const layout = await Bun.file(process.argv[3]).json();
    const plan = waterfront(parts, layout.seed, layout.waterfront);
    if (JSON.stringify(plan) !== JSON.stringify(layout.plan)) throw new Error("Stale waterfront");
    const { boxes, path } = crossing(parts, plan);
    const frames = traverse(boxes, path);
    const closed: Box = { min: [-2, 0, -0.12], max: [2, 2, 0.12] };
    try {
      traverse([...boxes, closed], path);
      throw new Error("Controller crossed a blocked bridge");
    } catch (error) {
      if (!String(error).includes("Cannot reach")) throw error;
    }
    console.log("Waterfront", frames, "frames, blocked crossing stopped");
  }
}

// Test every shipped proxy with the engine's actual shape queries. Hit and hurt
// regions are sensors, never solid barriers. Cylinders run along local X.
export function checkContacts(parts: { contacts: (Box & { role: string; shape: string; boxes?: Box[] })[] }[]) {
  const count: Record<string, number> = {};
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    for (const part of parts)
      for (const contact of part.contacts) {
        count[contact.role] = (count[contact.role] ?? 0) + 1;
        for (const {
          min: [a, b, c],
          max: [d, e, f],
        } of contact.boxes ?? [contact]) {
          const x = (d - a) / 2,
            y = (e - b) / 2,
            z = (f - c) / 2;
          const desc =
            contact.shape === "cylinder-x"
              ? RAPIER.ColliderDesc.cylinder(x, Math.max(y, z)).setRotation({
                  x: 0,
                  y: 0,
                  z: Math.SQRT1_2,
                  w: Math.SQRT1_2,
                })
              : RAPIER.ColliderDesc.cuboid(x, y, z);
          const center = { x: a + x, y: b + y, z: c + z };
          const collider = world.createCollider(
            desc.setSensor(contact.role !== "collision").setTranslation(center.x, center.y, center.z),
          );
          if (
            !collider.containsPoint(center) ||
            collider.containsPoint({ ...center, x: d + 0.01 }) ||
            collider.isSensor() !== (contact.role !== "collision")
          )
            throw new Error("Invalid " + contact.role + " volume");
          world.removeCollider(collider, false);
        }
      }
    return count;
  } finally {
    world.free();
  }
}
