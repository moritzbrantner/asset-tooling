// Hands and arms by handhold (https://github.com/Ozbrett/handhold, MIT), run without its page:
//   bun scripts/hands.ts <handhold checkout> <request.json> <answer.json>
// adapters/blender/hand_grips.py asks. All places and turns are in the person's exported space (metres, +Y up), a turn is
// [x, y, z, w] and measured from the rest pose.
//   grips: the prop's mesh, where the palm goes and which way fingers and thumb point -> finger turns and the prop in the hand
//   approach: per frame a place and the way the palm faces a surface -> which way round it the arm reaches it most easily
//   round: per frame a bar's own frame, +Z along it, and a grip in that frame -> the same for a grip already found. With several
//     ways to bring the bar, also which of them is easiest
//   arms: a wrist's place and the hand's turn per frame -> collarbone, upper arm, forearm and hand, inside a human's
//     range and moving on smoothly
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

type V3 = [number, number, number];
type Turn = [number, number, number, number];
type Rod = { a: V3; b: V3; radius: number };
type Request = {
  person: string;
  /** What every arm keeps out of: the clothed trunk, as rods. */
  trunk?: Rod[];
  grips?: { name: string; side: "left" | "right"; prop: string; at: V3; fingers: V3; thumb: V3; bar?: number; slant?: number; pose?: { wrist: number[]; aims: Record<string, V3[]> } }[];
  approach?: { side: "left" | "right"; frames: { at: V3; axis: V3; across: V3 }[] };
  round?: { side: "left" | "right"; grip: { at: V3; turn: Turn }; ways: { at: V3; turn: Turn }[][] };
  arms?: { side: "left" | "right"; loop?: boolean; frames: { at: V3; turn: Turn }[]; avoid?: Rod[] }[];
};

const [checkout, requestFile, answerFile] = process.argv.slice(2);
if (!checkout || !requestFile || !answerFile) throw new Error("usage: bun scripts/hands.ts <handhold checkout> <request.json> <answer.json>");
const from = (file: string) => import(path.resolve(checkout, "src", file));
const { Matrix4, Quaternion, Ray, Vector3 } = await import(path.resolve(checkout, "node_modules/three/build/three.module.js"));
const [{ loadCharacter }, { bakeToTriMesh, subsetBaked }, { locateHands }, { analyzeHandMesh }, { onOwnSkeleton }, { buildArmRig, solveArm }, { poseMatrices }] =
  await Promise.all(["check/load.ts", "app/loaders.ts", "core/hand/locate.ts", "core/hand/analyze.ts", "app/ownSkeleton.ts", "app/armIk.ts", "core/hand/model.ts"].map(from));

const request = JSON.parse(await readFile(requestFile, "utf8")) as Request;
const person = await loadCharacter(request.person), full = bakeToTriMesh(person), hands: Record<string, any> = {};
for (const found of locateHands(full.mesh, { character: true }).hands) {
  const baked = subsetBaked(full, found.keep), options = { flipPalm: found.flip };
  const own = onOwnSkeleton(person, full, found.keep, baked, analyzeHandMesh(baked.mesh, options), options);
  if (own.char && own.pivots) hands[found.handedness] = { ...own, baked };
}
/** The arm above a hand; the palm's own way at rest tells how far the forearm can still turn. */
const rods = (given: Rod[] = []) => given.map(({ a, b, radius }) => ({ a: vec(a), b: vec(b), radius }));
const armOf = (side: string) => {
  const { char, analysis } = hand(side), arm = buildArmRig(char, analysis.model.frame);
  if (!arm) throw new Error(`no ${side} arm`);
  arm.avoid = rods(request.trunk);
  return arm;
};
const hand = (side: string) => hands[side] ?? (() => { throw new Error(`${request.person}: no usable ${side} hand`); })();
const DEG = Math.PI / 180;
const vec = (v: V3) => new Vector3(...v);
const answer: { grips: Record<string, unknown>; turned?: { angle: number; way: number; cost: number; palm?: number; brought?: number }; arms: unknown[] } = { grips: {}, arms: [] };

/** How far a pose is from an easy one, about in degrees. */
const effort = (r: any) => r.miss + 0.15 * Math.abs(r.flex) + 0.4 * Math.abs(r.radial) + 0.1 * Math.abs(r.twist) + 0.3 * Math.abs(r.elbow) + 2000 * (r.short + r.overlap);

if (request.round) {
  const { side, grip, ways } = request.round, arm = armOf(side), one = new Vector3(1, 1, 1);
  const own = new Matrix4().compose(vec(grip.at), new Quaternion(...grip.turn), one), at = new Vector3(), turn = new Quaternion(), scale = new Vector3();
  let best: any;
  for (const [brought, frames] of ways.entries()) for (const way of [1, -1]) {
    for (let angle = 0; angle < 360; angle += 12) {
      const local = new Matrix4().makeRotationZ((angle * Math.PI) / 180).multiply(new Matrix4().makeRotationY(way < 0 ? Math.PI : 0)).multiply(own);
      let sum = 0, worst = 0;
      for (const f of frames) {
        const report: any = {};
        new Matrix4().compose(vec(f.at), new Quaternion(...f.turn), one).multiply(local).decompose(at, turn, scale);
        solveArm(arm, { position: at, turn: [0, 0, 0], handTurn: turn }, report);
        sum += effort(report) / frames.length;
        worst = Math.max(worst, effort(report));
      }
      if (!best || sum + 0.5 * worst < best.cost) best = { angle, way, brought, cost: sum + 0.5 * worst };
    }
  }
  solveArm(arm, null);
  answer.turned = best;
}

/**
 * How much of a fist a hand makes round a bar of ``radius`` along ``axis``: how far each finger goes round it from the palm (handhold's
 * own check of a grip asks for 150 degrees), how far the thumb comes round from the other side, and the palm's distance.
 */
function fist(model: any, wrist: any, angles: Float32Array, at: any, axis: any, radius: number) {
  const joints = poseMatrices(model, angles), to = (p: any, j: number) => p.clone().applyMatrix4(joints[j]).applyMatrix4(wrist).sub(at);
  const flat = (p: any) => p.addScaledVector(axis, -p.dot(axis)), palm = flat(model.frame.origin.clone().applyMatrix4(wrist).sub(at));
  const round = (finger: any) => {
    const chain = [palm.clone(), ...finger.joints.map((j: number) => flat(to(model.joints[j].position, j))), flat(to(finger.tip, finger.joints.at(-1)))];
    let angle = 0;
    for (let k = 1; k < chain.length; k++) angle += Math.atan2(new Vector3().crossVectors(chain[k - 1], chain[k]).dot(axis), chain[k - 1].dot(chain[k])) / DEG;
    return angle;
  };
  const long = model.fingers.filter((f: any) => !f.isThumb).map(round), way = Math.sign(long.reduce((a: number, b: number) => a + b, 0)) || 1;
  const wraps = long.map((a: number) => a * way), wrap = Math.min(...wraps), mean = wraps.reduce((a: number, b: number) => a + b, 0) / wraps.length;
  const thumb = -round(model.fingers.find((f: any) => f.isThumb)) * way, gap = palm.length() - radius;
  // A thick bar cannot be gone round as far. Where the palm touches it is the drawn skin's to say.
  const full = Math.max(110, 190 - 2600 * Math.max(radius - 0.012, 0));
  return { wrap, mean, thumb, gap, score: 3 * Math.min(wrap / full, 1) + 2 * Math.min(mean / full, 1) + 2.5 * Math.max(-0.5, Math.min(thumb / 80, 1)) - Math.max(gap - 0.045, 0) * 60 };
}

/** The hand model's own angles for fingers whose bones point along `aims`, from the knuckle on, in the resting hand's space. */
function aimed(model: any, aims: Record<string, V3[]>): Float32Array {
  const angles = new Float32Array(model.dofCount), along = new Vector3();
  for (const finger of model.fingers) {
    const want = aims[finger.name === "little" ? "pinky" : finger.name];
    if (!want) throw new Error(`no aim for the ${finger.name}`);
    finger.joints.forEach((j: number, k: number) => {
      const joint = model.joints[j], next = k + 1 < finger.joints.length ? model.joints[finger.joints[k + 1]].position : finger.tip;
      const goal = vec(want[Math.min(k + want.length - finger.joints.length, want.length - 1)]!).normalize();
      const off = () => along.copy(next).sub(joint.position).normalize().transformDirection(poseMatrices(model, angles)[j]).angleTo(goal);
      for (let step = 0.4; step > 0.002; step /= 2) for (let again = true; again;) {
        again = false;
        for (let d = 0; d < joint.dofs.length; d++) for (const way of [step, -step]) {
          const i = joint.dofStart + d, was = angles[i]!, before = off();
          angles[i] = Math.min(joint.dofs[d].max, Math.max(joint.dofs[d].min, was + way));
          if (off() < before - 1e-6) again = true; else angles[i] = was;
        }
      }
    });
  }
  return angles;
}

if (request.approach) {
  const { side, frames } = request.approach, { analysis } = hand(side), arm = armOf(side), { frame, fingers, joints, size } = analysis.model;
  // The hand's own fingers and thumb at rest, as aimedApproach reads them.
  const own = frame.up.clone().normalize(), across = new Vector3().crossVectors(frame.up, frame.normal).normalize();
  const root = joints[fingers.find((f: any) => f.isThumb).joints[0]].position.clone().sub(frame.origin);
  if (root.dot(across) < 0) across.negate();
  const palm = Math.sign(new Vector3().crossVectors(across, own).dot(frame.normal)) || 1;
  const basis = (y: any, x: any) => new Matrix4().makeBasis(x, y, new Vector3().crossVectors(x, y));
  const rest = basis(own, across).invert(), wrist = arm.wrist.clone().sub(frame.origin);
  let best: any;
  for (const way of [1]) {
    for (let angle = 0; angle < 360; angle += 15) {
      let sum = 0, worst = 0;
      for (const f of frames) {
        const axis = vec(f.axis).normalize(), ahead = vec(f.across).normalize().applyAxisAngle(axis, (angle * Math.PI) / 180);
        const thumb = new Vector3().crossVectors(ahead, axis).multiplyScalar(palm);
        const turn = basis(ahead, thumb).multiply(rest), report: any = {};
        // The bar lies across the roots of the fingers, a good third of the hand from the wrist.
        const at = vec(f.at).add(wrist.clone().applyMatrix4(turn)).addScaledVector(ahead, 0.05 * size);
        solveArm(arm, { position: at, turn: [0, 0, 0], handTurn: new Quaternion().setFromRotationMatrix(turn) }, report);
        const cost = effort(report);
        sum += cost / frames.length;
        worst = Math.max(worst, cost);
      }
      const cost = sum + 0.5 * worst;
      if (!best || cost < best.cost) best = { angle, way, cost: +cost.toFixed(2) };
    }
  }
  solveArm(arm, null);
  answer.turned = { ...best, palm };
}

if (request.grips?.length) {
  const [{ buildRiggedHand }, { SkinGuard }, { GraspObject }, { solveGrasp, aimedApproach }, { characterPoseJson }] =
    await Promise.all(["app/handRig.ts", "app/skinGuard.ts", "core/grasp/object.ts", "core/grasp/solver.ts", "app/exporter.ts"].map(from));
  for (const ask of request.grips) {
    const { analysis, char, baked } = hand(ask.side), prop = await loadCharacter(ask.prop), object = new GraspObject(bakeToTriMesh(prop).mesh);
    const guard = new SkinGuard(buildRiggedHand(baked, analysis), object), inside = vec(ask.at), bar = vec(ask.thumb).normalize(), found: any[] = [];
    // Round a bar every side is as good, but the search does not land equally well from each; and a bar may lie straight across
    // the palm or aslant, from the forefinger's middle to the heel of the hand.
    if (ask.pose) {
      // A grip set by hand: only its last millimetres are looked for.
      const wrist = new Matrix4().fromArray(ask.pose.wrist), angles = aimed(analysis.model, ask.pose.aims), clear = guard.clear(wrist, angles, { contact: 0.004, maxMove: 0.006 });
      const contacts = guard.contacts(clear.wrist, clear.angles, 0.0025), after = guard.measure(clear.wrist, clear.angles);
      const pose = characterPoseJson(char, analysis.model, { wrist: clear.wrist, angles: clear.angles } as any, ask.name, prop);
      answer.grips[ask.name] = {
        fingers: Object.fromEntries(pose.bones.map((bone: any) => [bone.name, bone.delta])), propInHand: pose.objectInHandBone,
        touching: [...new Set(contacts.filter((c: any) => c.finger >= 0).map((c: any) => analysis.model.fingers[c.finger].name))], segments: new Set(contacts.filter((c: any) => c.finger >= 0).map((c: any) => c.finger * 8 + c.link)).size,
        palm: contacts.some((c: any) => c.finger < 0), stable: true, skinMm: +(clear.after.worst * 1000).toFixed(2), spin: [0, 0, 0, 1], movedMm: +(clear.moved * 1000).toFixed(1),
        gapsMm: Object.fromEntries(Object.entries(after.gap).map(([part, gap]) => [part, +((gap as number) * 1000).toFixed(1)])), turned: clear.changes,
      };
      continue;
    }
    const slant = ask.slant ?? 9, ways = ask.bar ? [[0, slant - 9], [0, slant + 9], [1.6, slant], [1.6, slant + 18], [3.2, slant + 9], [4.8, slant - 9], [4.8, slant]] : [[0, 0]];
    for (const [round, aslant] of ways as [number, number][]) {
      const spin = new Quaternion().setFromAxisAngle(bar, round), fingers = vec(ask.fingers).normalize().applyQuaternion(spin);
      const facing = aimedApproach(analysis.model, { fingers, thumb: bar }).normal;
      const aim = { fingers: fingers.clone().applyAxisAngle(facing, aslant * DEG), thumb: bar.clone().applyAxisAngle(facing, aslant * DEG) };
      // The palm goes on the surface, not into the middle of the handle: look for it from the palm's side.
      const hit = object.bvh.raycastFirst(new Ray(inside.clone(), facing.clone()), 2 /* both sides */), point = hit ? hit.point.clone() : inside;
      for (const grasp of await solveGrasp(analysis.model, object, { gripPoint: point, gripNormal: facing, aim, com: point, mode: "any", friction: 0.6, maxResults: ask.bar ? 12 : 5 })) {
        found.push({ grasp, spin, score: ask.bar ? fist(analysis.model, grasp.wrist, grasp.angles, inside, bar, ask.bar).score + (grasp.stable ? 1 : 0) : grasp.score });
      }
    }
    // Keeping the drawn skin out of the prop takes the time, and it can spoil a grip: the most promising are carried through one
    // by one, until one is a whole fist.
    const good = ask.bar ? 13.2 : Infinity, tried: any[] = [];
    let best: any;
    for (const { grasp, spin } of found.sort((x, y) => y.score - x.score)) {
      if (tried.length >= (ask.bar ? 20 : 5) || best?.score >= good) break;
      const near = grasp.wrist.elements as number[];
      if (tried.some((was) => near.every((value, i) => Math.abs(value - was[i]) < 0.01))) continue;
      tried.push([...near]);
      const clear = guard.clear(grasp.wrist, grasp.angles, {}), contacts = guard.contacts(clear.wrist, clear.angles);
      const fingers = new Set(contacts.filter((c: any) => c.finger >= 0).map((c: any) => analysis.model.fingers[c.finger].name));
      const segments = new Set(contacts.filter((c: any) => c.finger >= 0).map((c: any) => c.finger * 8 + c.link)).size, palm = contacts.some((c: any) => c.finger < 0);
      const held = ask.bar ? fist(analysis.model, clear.wrist, clear.angles, inside, bar, ask.bar) : undefined;
      // Fingers on it with their whole length, not their tips; close to where it was asked to be; no skin inside it.
      const score = (held ? held.score : 0) + fingers.size * 0.6 + segments / 5 + (palm ? 1 : 0) - (ask.bar ? 0 : clear.moved / 0.012) - (clear.clear ? 0 : 5) + (grasp.stable ? 1 : 0);
      if (process.env.HANDS_DEBUG) console.error(ask.name, score.toFixed(2), JSON.stringify(held), "fingers", fingers.size, "segments", segments, "palm", palm, "moved", (clear.moved * 1000).toFixed(1), "stable", grasp.stable);
      if (!best || score > best.score) best = { spin, score, segments, held, grasp, clear, fingers: [...fingers], palm };
    }
    if (!best) throw new Error(`no grip of ${ask.name} for the ${ask.side} hand`);
    best.grasp.wrist.copy(best.clear.wrist);
    best.grasp.angles = best.clear.angles;
    const pose = characterPoseJson(char, analysis.model, best.grasp, ask.name, prop);
    answer.grips[ask.name] = {
      fingers: Object.fromEntries(pose.bones.map((bone: any) => [bone.name, bone.delta])), propInHand: pose.objectInHandBone,
      touching: best.fingers, segments: best.segments, ...(best.held ? { wrapDegrees: Math.round(best.held.wrap), thumbDegrees: Math.round(best.held.thumb), palmMm: +(best.held.gap * 1000).toFixed(1) } : {}), palm: best.palm, stable: best.grasp.stable, skinMm: +(best.clear.after.worst * 1000).toFixed(2), spin: best.spin.toArray(), movedMm: +(best.clear.moved * 1000).toFixed(1),
    };
  }
}

const STEP = 10;

/**
 * The elbow's side for every frame of a movement. handhold's solver finds the easiest elbow for one frame; from frame to
 * frame that can jump between two places as good as each other. So it is asked about every place round the arm's own line,
 * and the way through them is taken that stays easy and moves least. A loop is gone round twice, and the second lap kept.
 */
function elbows(arm: any, frames: { at: V3; turn: Turn }[], loop: boolean): any[] {
  const natural = arm.pole.clone(), sides: any[][] = [], costs: Float64Array[] = [], twists: Float64Array[] = [], bends: Float64Array[] = [];
  const count = 360 / STEP;
  let before: any, side: any;
  arm.limits.swivel = 0;
  for (const { at, turn } of frames) {
    const line = vec(at).sub(arm.shoulder).normalize();
    // One reference side is carried along with the line, so a place keeps its number from frame to frame.
    if (side) side.applyQuaternion(new Quaternion().setFromUnitVectors(before, line));
    else side = natural.clone().addScaledVector(line, -natural.dot(line));
    side.addScaledVector(line, -side.dot(line)).normalize();
    before = line;
    const down = natural.clone().addScaledVector(line, -natural.dot(line)), clear = down.length();
    const own: any[] = [], cost = new Float64Array(count), twist = new Float64Array(count), bend = new Float64Array(count);
    for (let k = 0; k < count; k++) {
      const place = side.clone().applyAxisAngle(line, k * STEP * DEG), report: any = {};
      arm.pole.copy(place);
      solveArm(arm, { position: vec(at), turn: [0, 0, 0], handTurn: new Quaternion(...turn) }, report);
      own.push(place);
      twist[k] = report.twist;
      bend[k] = report.flex;
      cost[k] = effort({ ...report, elbow: 0 }) + 0.6 * clear * (place.angleTo(down) / DEG);
    }
    sides.push(own);
    costs.push(cost);
    twists.push(twist);
    bends.push(bend);
  }
  const n = loop ? frames.length - 1 : frames.length, laps = loop ? 2 : 1;
  // After one lap the carried side need not meet itself again: that turn is spread over the lap.
  const drift = loop ? Math.atan2(new Vector3().crossVectors(sides[0]![0], sides[n]![0]).dot(before), sides[0]![0].dot(sides[n]![0])) / DEG : 0;
  let total = costs[0]!.slice();
  const back: Int16Array[] = [];
  for (let i = 1; i < n * laps; i++) {
    const [now, was] = [i % n, (i - 1) % n], next = new Float64Array(count), from = new Int16Array(count), shift = now === 0 ? drift : 0;
    for (let k = 0; k < count; k++) {
      let best = Infinity;
      for (let p = 0; p < count; p++) {
        const swing = Math.abs((((k - p) * STEP - shift + 540) % 360 + 360) % 360 - 180);
        const value = total[p]! + (swing / 4) ** 2 + ((twists[now]![k]! - twists[was]![p]!) / 6) ** 2 + ((bends[now]![k]! - bends[was]![p]!) / 6) ** 2;
        if (value < best) [best, from[k]] = [value, p];
      }
      next[k] = best + costs[now]![k]!;
    }
    total = next;
    back.push(from);
  }
  let k = total.indexOf(Math.min(...total));
  const path = [k];
  for (let i = back.length - 1; i >= 0; i--) path.unshift((k = back[i]![k]!));
  let chosen = path.slice(-n).map((place, i) => sides[i]![place].clone());
  // Between the ten-degree places the elbow glides.
  for (let pass = 0; pass < 3; pass++) {
    chosen = chosen.map((_, i) => {
      const sum = new Vector3();
      for (let w = -4; w <= 4; w++) {
        const j = loop ? (i + w + n) % n : Math.min(Math.max(i + w, 0), n - 1);
        sum.add(chosen[j]!);
      }
      return sum.normalize();
    });
  }
  arm.pole.copy(natural);
  return loop ? [...chosen, chosen[0]] : chosen;
}

/** Takes the edge off where a joint meets the end of its range: each turn becomes the middle of its neighbours', twice. */
function soften(frames: { turns: Turn[] }[], loop: boolean): void {
  const n = loop ? frames.length - 1 : frames.length;
  if (n < 5) return;
  for (let pass = 0; pass < 2; pass++) {
    const was = frames.map((frame) => frame.turns.map((turn) => new Quaternion(...turn)));
    for (let i = 0; i < n; i++) {
      const [a, b] = loop ? [(i - 1 + n) % n, (i + 1) % n] : [Math.max(i - 1, 0), Math.min(i + 1, n - 1)];
      if (!loop && (i === 0 || i === n - 1)) continue;
      frames[i]!.turns = was[i]!.map((turn, k) => turn.clone().slerp(was[a]![k]!.clone().slerp(was[b]![k]!, 0.5), 0.5).toArray() as Turn);
    }
    if (loop) frames[n]!.turns = frames[0]!.turns;
  }
}

for (const ask of request.arms ?? []) {
  const arm = armOf(ask.side);
  if (ask.avoid) arm.avoid.push(...rods(ask.avoid));
  const rest = [arm.clavicle, arm.upper, arm.fore, arm.hand].map((bone) => bone && bone.getWorldQuaternion(new Quaternion()).invert());
  const { swivel } = arm.limits, natural = arm.pole.clone(), side = elbows(arm, ask.frames, ask.loop ?? false);
  const solved = ask.frames.map(({ at, turn }, i) => {
    const report = {};
    arm.pole.copy(side[i]);
    solveArm(arm, { position: vec(at), turn: [0, 0, 0], handTurn: new Quaternion(...turn) }, report);
    const turns = [arm.clavicle, arm.upper, arm.fore, arm.hand].map((bone, k) => bone ? bone.getWorldQuaternion(new Quaternion()).multiply(rest[k]).toArray() : [0, 0, 0, 1]);
    return { turns, ...report };
  });
  soften(solved as { turns: Turn[] }[], ask.loop ?? false);
  answer.arms.push(solved);
  Object.assign(arm.limits, { swivel });
  arm.pole.copy(natural);
  solveArm(arm, null);
}
await writeFile(answerFile, JSON.stringify(answer));
