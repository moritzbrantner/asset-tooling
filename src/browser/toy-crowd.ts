// A crowd of toy people in one draw call per model (https://github.com/moenarch-games/kit-characters/blob/main/kits/toy-people.md#a-crowd). The clips are baked once into a texture of joint
// matrices; every figure is an instance that says which clip it plays, from when and how fast, and has its own colours. It needs nothing but
// three.js and its WebGLRenderer, so a game can take this file as it is.
import {
  AnimationMixer, BufferAttribute, Color, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshDepthMaterial, NearestFilter, Quaternion, RGBADepthPacking, RGBAFormat, Vector3,
  type AnimationClip, type Material, type MeshStandardMaterial, type Object3D, type SkinnedMesh,
} from "three";

/** Where a clip lies in the baked texture: its first row, how many frames it has, and its length in seconds. */
export type BakedClip = { row: number; frames: number; seconds: number; loop: boolean };
export type BakedPoses = { texture: DataTexture; clips: Map<string, BakedClip>; joints: number };

const FRAMES_PER_SECOND = 15;
/** Texels a joint takes: the three upper rows of its matrix. */
const ROWS = 3;

/**
 * Bake `clips` for the skeleton of `figure`, a person as it was loaded, before anything moved it. Every person on the same skeleton
 * (`adult`, `broad` or `child`) can use the result.
 * Fifty short clips take about 2 MB of memory.
 */
export function bakePoses(figure: Object3D, clips: readonly AnimationClip[], loops: (name: string) => boolean = () => true): BakedPoses {
  const skinned = skinOf(figure), { bones } = skinned.skeleton, width = bones.length * ROWS, table = new Map<string, BakedClip>();
  let rows = 0;
  for (const clip of clips) { const frames = Math.max(2, Math.round(clip.duration * FRAMES_PER_SECOND) + 1); table.set(clip.name, { row: rows, frames, seconds: clip.duration, loop: loops(clip.name) }); rows += frames; }
  const data = new Float32Array(width * rows * 4), mixer = new AnimationMixer(figure), matrix = new Matrix4(), toMesh = new Matrix4();
  // From the joints' own places, not the file's inverse matrices: those also undo the packing of that one mesh's points.
  figure.updateMatrixWorld(true);
  toMesh.copy(skinned.matrixWorld).invert();
  const rest = bones.map((bone) => new Matrix4().multiplyMatrices(toMesh, bone.matrixWorld).invert());
  for (const clip of clips) {
    const { row, frames } = table.get(clip.name)!, action = mixer.clipAction(clip).play();
    for (let frame = 0; frame < frames; frame += 1) {
      action.time = Math.min(clip.duration * frame / (frames - 1), clip.duration - 1e-4);
      mixer.update(0);
      figure.updateMatrixWorld(true);
      toMesh.copy(skinned.matrixWorld).invert();
      bones.forEach((bone, joint) => {
        const e = matrix.multiplyMatrices(toMesh, bone.matrixWorld).multiply(rest[joint]!).elements;
        for (let k = 0; k < ROWS; k += 1) data.set([e[k]!, e[k + 4]!, e[k + 8]!, e[k + 12]!], ((row + frame) * width + joint * ROWS + k) * 4);
      });
    }
    action.stop();
  }
  mixer.uncacheRoot(figure);
  const texture = new DataTexture(data, width, rows, RGBAFormat, FloatType);
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return { texture, clips: table, joints: bones.length };
}

function skinOf(figure: Object3D): SkinnedMesh {
  let skinned: SkinnedMesh | undefined;
  figure.traverse((node) => { if ((node as SkinnedMesh).isSkinnedMesh) skinned = node as SkinnedMesh; });
  if (!skinned) throw new Error("the figure has no skin");
  return skinned;
}

const PARS = /* glsl */`
uniform highp sampler2D toyPoses; uniform highp sampler2D toyColours; uniform float toyTime;
attribute vec4 skinIndex; attribute vec4 skinWeight; attribute vec4 toyClip; attribute vec2 toyRate; attribute float _slot;
mat4 toyJoint(float joint, float row) {
  int x = int(joint) * ${ROWS}, y = int(row);
  vec4 a = texelFetch(toyPoses, ivec2(x, y), 0), b = texelFetch(toyPoses, ivec2(x + 1, y), 0), c = texelFetch(toyPoses, ivec2(x + 2, y), 0);
  return mat4(a.x, b.x, c.x, 0., a.y, b.y, c.y, 0., a.z, b.z, c.z, 0., a.w, b.w, c.w, 1.);
}
mat4 toySkin() {
  // toyClip: first row, frames, seconds, loops; toyRate: the moment it began and its pace.
  float at = (toyTime - toyRate.x) * toyRate.y / toyClip.z;
  at = toyClip.w > .5 ? fract(at) : clamp(at, 0., 1.);
  float frame = at * (toyClip.y - 1.), low = floor(frame), part = frame - low, high = min(low + 1., toyClip.y - 1.);
  mat4 m = mat4(0.);
  for (int k = 0; k < 4; k++) if (skinWeight[k] > 0.) m += skinWeight[k] * (toyJoint(skinIndex[k], toyClip.x + low) * (1. - part) + toyJoint(skinIndex[k], toyClip.x + high) * part);
  return m;
}`;

/** How a figure of the crowd stands and what it does. */
export type CrowdFigure = {
  position: Vector3; /** Radians about +Y; 0 looks along +Z. */ yaw?: number; scale?: number;
  clip: string; /** The clock's time when the clip began; give everyone another one, so nobody is in step. */ began?: number;
  /** The speed over the ground divided by the clip's own (`travel.metresPerSecond` times the scale), or 1. */ pace?: number;
};

export class ToyCrowd {
  readonly mesh: InstancedMesh;
  private readonly uniforms: { toyPoses: { value: DataTexture }; toyColours: { value: DataTexture }; toyTime: { value: number } };
  private readonly clip: InstancedBufferAttribute;
  private readonly rate: InstancedBufferAttribute;
  private readonly slots: number;
  private readonly matrix = new Matrix4();
  private readonly turn = new Quaternion();
  private readonly size = new Vector3();

  /** Up to `capacity` figures of one model, `person` (a GLB as it was loaded, of any level of detail), on the poses of its skeleton. */
  constructor(person: Object3D, private readonly poses: BakedPoses, readonly capacity: number, slots = 13) {
    const skinned = skinOf(person), geometry = skinned.geometry.clone(), material = (skinned.material as MeshStandardMaterial).clone();
    // The file packs the points into small numbers and undoes it in the skin: here they go back to metres once.
    person.updateMatrixWorld(true);
    const unpack = new Matrix4().copy(skinned.matrixWorld).invert().multiply(skinned.skeleton.bones[0]!.matrixWorld).multiply(skinned.skeleton.boneInverses[0]!), packed = geometry.getAttribute("position");
    const points = new BufferAttribute(new Float32Array(packed.count * 3), 3), point = new Vector3();
    for (let i = 0; i < packed.count; i += 1) { point.fromBufferAttribute(packed, i).applyMatrix4(unpack); points.setXYZ(i, point.x, point.y, point.z); }
    geometry.setAttribute("position", points);
    this.slots = slots;
    // Per figure a row of colours, one per slot; an alpha of 0 keeps the model's own.
    const colours = new DataTexture(new Float32Array(slots * capacity * 4), slots, capacity, RGBAFormat, FloatType);
    colours.minFilter = colours.magFilter = NearestFilter;
    this.uniforms = { toyPoses: { value: poses.texture }, toyColours: { value: colours }, toyTime: { value: 0 } };
    this.clip = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
    this.rate = new InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(DynamicDrawUsage);
    geometry.setAttribute("toyClip", this.clip); geometry.setAttribute("toyRate", this.rate);
    this.patch(material, true);
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    this.patch(depth, false);
    this.mesh.customDepthMaterial = depth;
  }

  private patch(material: Material, coloured: boolean) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      let vertex = shader.vertexShader.replace("#include <common>", `#include <common>\n${PARS}`)
        .replace("#include <begin_vertex>", "mat4 toyMatrix = toySkin();\nvec3 transformed = (toyMatrix * vec4(position, 1.)).xyz;");
      if (coloured) vertex = vertex.replace("#include <beginnormal_vertex>", "vec3 objectNormal = mat3(toySkin()) * normal;")
        .replace("#include <color_vertex>", "#include <color_vertex>\nvec4 toyColour = texelFetch(toyColours, ivec2(int(_slot + .5), gl_InstanceID), 0);\nif (toyColour.a > .5) vColor.rgb = toyColour.rgb;");
      shader.vertexShader = vertex;
    };
    material.customProgramCacheKey = () => `toy-crowd-${coloured}`;
  }

  /** Put figure `index` somewhere, or have it do something else. */
  set(index: number, { position, yaw = 0, scale = 1, clip, began = 0, pace = 1 }: CrowdFigure) {
    const baked = this.poses.clips.get(clip);
    if (!baked) throw new Error(`${clip} was not baked`);
    this.place(index, position, yaw, scale);
    this.clip.setXYZW(index, baked.row, baked.frames, baked.seconds, baked.loop ? 1 : 0);
    this.rate.setXY(index, began, pace);
    this.mesh.count = Math.max(this.mesh.count, index + 1);
    this.clip.needsUpdate = this.rate.needsUpdate = true;
  }

  /** Move figure `index` on, whatever it is doing. */
  place(index: number, position: Vector3, yaw = 0, scale = 1) {
    this.mesh.setMatrixAt(index, this.matrix.compose(position, this.turn.setFromAxisAngle(UP, yaw), this.size.setScalar(scale)));
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Give figure `index` other colours: slot number (the descriptor's `slots`) to colour. The rest stay the model's. */
  dress(index: number, colours: Readonly<Record<number, string>>) {
    const texture = this.uniforms.toyColours.value, data = texture.image.data as Float32Array, colour = new Color();
    for (let slot = 0; slot < this.slots; slot += 1) {
      const wanted = colours[slot], at = (index * this.slots + slot) * 4;
      if (wanted) { colour.set(wanted); data.set([colour.r, colour.g, colour.b, 1], at); } else data[at + 3] = 0;
    }
    texture.needsUpdate = true;
  }

  /** The clock of all of them, in seconds. */
  update(seconds: number) { this.uniforms.toyTime.value = seconds; }

  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as Material).dispose(); this.mesh.customDepthMaterial?.dispose(); this.uniforms.toyColours.value.dispose(); this.mesh.dispose(); }
}
const UP = new Vector3(0, 1, 0);
