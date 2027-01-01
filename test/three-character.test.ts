import test from "node:test";
import assert from "node:assert/strict";
import { AnimationClip, Group, Object3D, VectorKeyframeTrack } from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { characterAsset } from "../src/browser/three-character.ts";

test("a clip moves the nodes of each instance, named or not, and leaves the source alone", () => {
  const scene = new Group(), named = new Object3D(), unnamed = new Object3D();
  named.name = "Hip";
  scene.add(named, unnamed);
  // As GLTFLoader binds them: by the node's name, or by its uuid where it has none.
  const clip = new AnimationClip("Step", 1, [
    new VectorKeyframeTrack("Hip.position", [0, 1], [0, 0, 0, 2, 0, 0]),
    new VectorKeyframeTrack(`${unnamed.uuid}.position`, [0, 1], [0, 0, 0, 0, 4, 0]),
  ]);
  const asset = characterAsset({ scene, animations: [clip] } as unknown as GLTF);
  const one = asset.createInstance(), other = asset.createInstance();
  one.seek("Step", 0.5);
  other.seek("Step", 0.25);
  const places = (root: Object3D) => root.children.map((node) => node.position.toArray());
  assert.deepEqual(places(one.root), [[1, 0, 0], [0, 2, 0]]);
  assert.deepEqual(places(other.root), [[0.5, 0, 0], [0, 1, 0]]);
  assert.deepEqual(places(scene), [[0, 0, 0], [0, 0, 0]]);
});
