// The socket-grid convention (src/socket-grid.ts) against Shooter's rules (crates/shooter-sim/src/robot.rs): socket
// numbering, the asset frame, quarter turns and joint frames. Shooter tests its own parts on it (kits/test/robot.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { FACES, QUARTER_TURN, SOCKET_FACES, apply, faceGrid, mountTransform, partCuboid, partSockets, revoluteFrames } from "../src/socket-grid.ts";

const cross = (a: number[], b: number[]) => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!].map((c) => c || 0);

test("sockets follow Shooter's numbering and sit on their faces, one per cell", () => {
  const cells = [1, 2, 4];
  const sockets = partSockets(cells, FACES);
  // Shooter's frame(): the arm on PosY at (side - 1, 0) and on NegY at (0, right - 1); a back socket, NegX (2, 0).
  assert.equal(sockets.find((s) => s.face === "PosY" && s.u === 3 && s.v === 0)!.id, 8 + 8 + 3);
  assert.equal(sockets.find((s) => s.face === "NegX" && s.u === 2 && s.v === 0)!.id, 8 + 2);
  assert.deepEqual(faceGrid("NegY", cells), [1, 4]);
  const cuboid = partCuboid(cells);
  assert.deepEqual(cuboid, { min: [-0.1, 0, -0.3], max: [0.1, 0.8, 0.1] });
  for (const socket of sockets) {
    assert.deepEqual(cross(socket.uAxis, socket.vAxis), socket.normal, `${socket.face}: u x v is the normal`);
    const axis = socket.normal.findIndex((c) => c !== 0);
    const plane = socket.normal[axis]! > 0 ? cuboid.max[axis]! : cuboid.min[axis]!;
    assert.ok(Math.abs(socket.position[axis]! - plane) < 1e-9, `${socket.face} (${socket.u}, ${socket.v}) is on its face`);
    for (let k = 0; k < 3; k += 1) if (k !== axis) {
      const offset = (socket.position[k]! - cuboid.min[k]!) / 0.2;
      assert.ok(Math.abs(offset - Math.floor(offset) - 0.5) < 1e-9, `${socket.face} (${socket.u}, ${socket.v}) is at a cell centre`);
    }
  }
  // The base cell (0, 0) of the mount face is the origin.
  assert.deepEqual(sockets.find((s) => s.face === "NegZ" && s.u === 0 && s.v === 0)!.position, [0, 0, 0]);
});

test("a quarter turn on a socket turns the footprint as Shooter's footprint() does", () => {
  const socket = partSockets([2, 2, 4], ["PosZ"]).find((s) => s.u === 0 && s.v === 0)!;
  // A 1 x 2 base at no turn reserves (u, v + 1); a quarter turn reserves (u - 1, v), i.e. (i, j) -> (-j, i).
  const cellCentre = (transform: ReturnType<typeof mountTransform>, i: number, j: number) => apply(transform, [i * 0.2, 0, -j * 0.2]);
  assert.deepEqual(cellCentre(mountTransform(socket), 0, 1).map((c) => Math.round(c * 1e6) / 1e6), [0, 0.8, -0.2]);
  assert.deepEqual(cellCentre(mountTransform(socket, { yaw: QUARTER_TURN, pitch: 0, roll: 0 }), 0, 1).map((c) => Math.round(c * 1e6) / 1e6 || 0), [-0.2, 0.8, 0]);
});

const near = (a: readonly number[], b: readonly number[]) => a.every((c, k) => Math.abs(c - b[k]!) < 1e-9);

test("revolute frames: the child on the moving socket gets the same pivot and axis in its own frame", () => {
  const top = partSockets([1, 1, 1], SOCKET_FACES.TOP)[0]!;
  // A hinge pitches about x and a rotor turns about the socket's normal, both half a cell up.
  const hinge = { name: "hinge", node: "hinge", origin: [0, 0.1, 0], axis: [1, 0, 0], movingSockets: [0] }, rotor = { ...hinge, name: "rotor", node: "rotor", axis: [0, 1, 0] };
  assert.deepEqual(revoluteFrames(hinge, top), { anchorA: [0, 0.1, 0], axisA: [1, 0, 0], anchorB: [0, -0.1, 0], axisB: [1, 0, 0] });
  // A child turned a quarter on the rotor still turns about its own up axis; on the hinge the axis turns with it.
  assert.deepEqual(revoluteFrames(rotor, top, { yaw: QUARTER_TURN, pitch: 0, roll: 0 }).axisB, [0, 1, 0]);
  const turned = revoluteFrames(hinge, top, { yaw: QUARTER_TURN, pitch: 0, roll: 0 });
  assert.ok(near(turned.axisB, [0, 0, 1]) || near(turned.axisB, [0, 0, -1]), `${turned.axisB}`);
  // Mapped back through the mount, body B's anchor is body A's.
  assert.ok(near(apply(mountTransform(top, { yaw: QUARTER_TURN, pitch: 0, roll: 0 }), turned.anchorB), hinge.origin));
});
