// Dry, damp and wet soil from one procedural material (docs/material-appearances.md):
//   bun examples/material-appearances/build.ts
// Writes the shared height and normal, each state's colour and roughness as PNGs, and family.json to the ignored
// .artifacts/material-appearances/<family>/, after checking a cold rebuild and every single-state rebuild match.
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {mkdir,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {MATERIAL_APPEARANCE_PRESETS,executeMaterialAppearanceFamily} from "asset-tooling/recipes/material-appearances";
import {executeImageEncodePngOperation} from "asset-tooling/operations/image/codecs";
import {createAssetRef,type AssetRef} from "asset-tooling/operations";
import {resolveAssetObject} from "asset-tooling/operations/store";
import {canonicalJson} from "../../src/canonical.js";
import {writeIfChanged} from "../reconcile-file.js";

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),directory=path.join(root,".artifacts/material-appearances");
const family=MATERIAL_APPEARANCE_PRESETS.soilMoisture,output=path.join(directory,family.id);
await mkdir(output,{recursive:true});
const cold=await mkdtemp(path.join(tmpdir(),"material-appearances-example-"));
async function png(name:string,source:AssetRef) {
 const encoded=await executeImageEncodePngOperation(root,{inputs:{source},parameters:{compressionLevel:9}});
 await writeIfChanged(path.join(output,`${name}.png`),await resolveAssetObject(root,createAssetRef(encoded.outputs.output)));
}
try {
 const result=await executeMaterialAppearanceFamily(root,family);
 assert.deepEqual(await executeMaterialAppearanceFamily(cold,family),result);
 await png("shared.height",result.shared.height);await png("shared.normal",result.shared.normal);
 for(const s of result.states) {
  // A single-state rebuild must match the full family result.
  const single=await executeMaterialAppearanceFamily(root,family,{states:[s.id]});
  assert.deepEqual(single.states,[s]);assert.deepEqual(single.shared,result.shared);
  await png(`${s.id}.color`,s.outputs.color);await png(`${s.id}.roughness`,s.outputs.roughness);
  console.log(JSON.stringify({family:family.id,state:s.id,color:s.outputs.color.sha256,roughness:s.outputs.roughness.sha256}));
 }
 await writeIfChanged(path.join(output,"family.json"),Buffer.from(canonicalJson({schemaVersion:1,familySha256:result.familySha256,family:result.family,
  invariants:result.invariants,shared:result.shared,states:result.states.map(s=>({id:s.id,presetSha256:s.presetSha256,outputs:s.outputs}))} as never)+"\n"));
} finally {await rm(cold,{recursive:true,force:true});}
