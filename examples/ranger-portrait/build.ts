// Portrait and directional walk sprites of the shipped Ranger (#142, humanoid source #110): the rolling
// `humanoid-ranger-male` release's default figure, made Blender-readable (meshopt/KTX2 decoded, neutral face morphs
// dropped, Idle_Loop and Walk_Loop attached from its base clip library), then rendered by the pinned Blender renderer.
//
//   bun examples/ranger-portrait/build.ts [--release <dir>]
//
// Without --release the needed release files are downloaded with `gh` into .artifacts/ranger-portrait/release.
import assert from "node:assert/strict";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {access,mkdir,readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {canonicalJson} from "../../src/canonical.js";
import {resolveAssetObject,storeAssetObject} from "../../src/asset-store.js";
import {createAssetRef,type AssetRef,type CanonicalJsonObject} from "../../src/operations.js";
import {generateAsset,verifyAsset} from "../../src/core.js";
import {kitGltfIO,makeBlenderReadable} from "../../src/blender-readable-gltf.js";
import {prepareDirectionalRenderDerivativeRecipes,prepareRenderDerivativeRecipe,readRenderDerivativeRecipeSource,RENDER_DERIVATIVE_PRESETS} from "../../src/render-derivative-recipes.js";
import {executeImageDecodeOperation,executeImageEncodePngOperation} from "../../src/image-codec-operations.js";
import {executeSpriteAtlasOperation,type SpriteDeclaration} from "../../src/sprite-atlas-operations.js";
import {writeIfChanged} from "../reconcile-file.js";

const RELEASE="humanoid-ranger-male",FIGURE="humanoid.ranger.male.default.gltf",CLIPS="humanoid.ranger.male.clips.base.glb",
 APPEARANCE="humanoid.ranger.male.default.humanoid-appearance.json";
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../.."),directory=path.join(root,".artifacts/ranger-portrait");
const argIndex=process.argv.indexOf("--release");
const releaseDir=argIndex>0?path.resolve(process.argv[argIndex+1]!):path.join(directory,"release");
const renderer=await readRenderDerivativeRecipeSource();
const pin={scriptSha256:renderer.sha256,blenderVersion:renderer.blenderVersion};
const evidence:Record<string,unknown>={};let renderStagesExecuted=0;
await mkdir(releaseDir,{recursive:true});

// The figure's .gltf names its .bin and KTX2 textures; fetch exactly those plus the base clip library and appearance.
if(!(await access(path.join(releaseDir,FIGURE)).then(()=>true,()=>false))) {
 execFileSync("gh",["release","download",RELEASE,"--repo","moritzbrantner/asset-tooling","--dir",releaseDir,"--clobber","-p",FIGURE,"-p",CLIPS,"-p",APPEARANCE,"-p","export.ref.json"],{stdio:"inherit"});
 const gltf=JSON.parse(await readFile(path.join(releaseDir,FIGURE),"utf8")) as {buffers:{uri:string}[];images:{uri:string}[]};
 const files=[...gltf.buffers.map(b=>b.uri),...gltf.images.map(i=>i.uri)];
 execFileSync("gh",["release","download",RELEASE,"--repo","moritzbrantner/asset-tooling","--dir",releaseDir,"--clobber",...files.flatMap(f=>["-p",f])],{stdio:"inherit"});
}
const sha256=async(file:string)=>createHash("sha256").update(await readFile(path.join(releaseDir,file))).digest("hex");
const exportRef=JSON.parse(await readFile(path.join(releaseDir,"export.ref.json"),"utf8").catch(()=>"null"));

const io=await kitGltfIO();
const figure=await io.read(path.join(releaseDir,FIGURE));
const conversion=await makeBlenderReadable(figure,{morphTargets:"drop-neutral",clips:{document:await io.read(path.join(releaseDir,CLIPS)),names:["Idle_Loop","Walk_Loop"]}});
// The game tints the white hair texture the eyebrows share (humanoid-appearance `eyebrows.followsHairTint`); the
// portrait applies the appearance's own `tint.brown` factor, as a consumer would, rather than render it untinted.
const appearance=JSON.parse(await readFile(path.join(releaseDir,APPEARANCE),"utf8")) as {eyebrows:{tintMaterials:string[]};tints:{id:string;baseColorFactor:[number,number,number,number]}[]};
const hairTint=appearance.tints.find(t=>t.id==="tint.brown")!;
for(const material of figure.getRoot().listMaterials()) if(appearance.eyebrows.tintMaterials.includes(material.getName())) material.setBaseColorFactor(hairTint.baseColorFactor);
const ranger=(await storeAssetObject(root,{bytes:Buffer.from(await io.writeBinary(figure)),kind:"scene",mediaType:"model/gltf-binary",metadata:{
 derivedFrom:{release:RELEASE,...(exportRef?{bundle:exportRef}:{}),figure:{path:FIGURE,sha256:await sha256(FIGURE)},clips:{path:CLIPS,sha256:await sha256(CLIPS)},
  appearance:{path:APPEARANCE,sha256:await sha256(APPEARANCE),hairTint:hairTint.id}},
 conversion:conversion as unknown as CanonicalJsonObject,
}})).asset;

async function render(id:string,prepared:{spec:unknown;sourceBytes:Buffer},metadata:CanonicalJsonObject) {
 const workspace=path.join(directory,id);await mkdir(workspace,{recursive:true});
 await writeIfChanged(path.join(workspace,"render_static_glb.py"),renderer.bytes);await writeIfChanged(path.join(workspace,"source.glb"),prepared.sourceBytes);
 const specPath=path.join(workspace,"asset.json");await writeIfChanged(specPath,Buffer.from(canonicalJson(prepared.spec as CanonicalJsonObject)+"\n"));
 const generated=await generateAsset(specPath),verified=await verifyAsset(specPath);
 if(generated.cache.status!=="hit") {renderStagesExecuted++;}
 const observations=generated.receipt.observations.script as CanonicalJsonObject;
 const image=(await storeAssetObject(root,{bytes:await readFile(path.join(workspace,"render.png")),kind:"image",mediaType:"image/png",
  metadata:{source:{...ranger},...metadata,rendererScriptSha256:renderer.sha256,sourceSpecSha256:generated.receipt.spec.sha256,render:observations}})).asset;
 evidence[id]={receipt:generated.receipt,verified:verified.status};
 return {image,observations};
}

// Portrait: a front bust at Idle_Loop 1 s, cropped through the chest. The figure stands at the origin facing +Z, about
// 1.8 m tall; the frame's pivot is the chin-line.
const portraitParameters={...RENDER_DERIVATIVE_PRESETS.portrait,samples:32,pose:{clip:"Idle_Loop",timeSeconds:1},
 framing:{type:"shared-orthographic",center:[0,1.6,0],horizontalSpan:.62,pivot:[0,1.5,0],overflow:"crop"}};
const portraitPrepared=await prepareRenderDerivativeRecipe(root,{assetId:"humanoid.ranger.male.portrait",source:ranger,parameters:portraitParameters,...pin});
const portrait=await render("portrait",portraitPrepared,{pose:{...portraitParameters.pose},clip:{...portraitPrepared.clip!}});
assert.equal((portrait.observations.framing as CanonicalJsonObject).cropped,true);

// Walk sprites: four declared directions x eight Walk_Loop times in one world frame, packed by the existing atlas.
const directions=[{id:"east",viewDirection:[1,.35,0]},{id:"north",viewDirection:[0,.35,-1]},{id:"south",viewDirection:[0,.35,1]},{id:"west",viewDirection:[-1,.35,0]}];
const walkParameters={...RENDER_DERIVATIVE_PRESETS.icon,width:112,height:208,samples:16,padding:.04,
 framing:{type:"shared-orthographic",center:[0,.95,0],horizontalSpan:1.4,pivot:[0,0,0]}};
const walk=await prepareDirectionalRenderDerivativeRecipes(root,{assetId:"humanoid.ranger.male.walk.sprite",source:ranger,parameters:walkParameters,directions,sequence:{clip:"Walk_Loop",frames:8},...pin});
const sprites:SpriteDeclaration[]=[],decoded:AssetRef[]=[],frames:{id:string;directionId:string;sampleId:string;timeSeconds:number;image:AssetRef}[]=[];
for(const entry of walk) {
 const id=`walk.${entry.directionId}.${entry.sampleId}`;
 const {image,observations}=await render(id,entry,{directionId:entry.directionId,sampleId:entry.sampleId,pose:{...entry.pose}});
 const pivot=observations.pivot as {x:number;y:number};
 frames.push({id,directionId:entry.directionId,sampleId:entry.sampleId,timeSeconds:entry.pose.timeSeconds,image});
 sprites.push({id,pivot:{x:pivot.x,y:pivot.y}});
 const frame=createAssetRef((await executeImageDecodeOperation(root,{inputs:{source:image}})).outputs.output);
 decoded.push(createAssetRef({...frame,metadata:{...frame.metadata,originalSource:{...image}}}));
}
const atlas=await executeSpriteAtlasOperation(root,{parameters:{width:1024,maxHeight:1024,padding:2,extrusion:1,trim:true,sprites},inputs:{sprites:decoded}});
const atlasPng=createAssetRef((await executeImageEncodePngOperation(root,{inputs:{source:createAssetRef(atlas.outputs.image)},parameters:{compressionLevel:9}})).outputs.output);
await writeIfChanged(path.join(directory,"walk.atlas.json"),await resolveAssetObject(root,createAssetRef(atlas.outputs.manifest)));
await writeIfChanged(path.join(directory,"walk.atlas.png"),await resolveAssetObject(root,atlasPng));

const outputs={schemaVersion:1,source:ranger,portrait:{image:portrait.image},walk:{clip:"Walk_Loop",frames,atlas:{manifest:createAssetRef(atlas.outputs.manifest),png:atlasPng}}};
await writeIfChanged(path.join(directory,"outputs.json"),Buffer.from(canonicalJson(outputs as unknown as CanonicalJsonObject)+"\n"));
await writeIfChanged(path.join(directory,"evidence.json"),Buffer.from(canonicalJson({schemaVersion:1,conversion,portraitParameters,walkParameters,directions,evidence} as unknown as CanonicalJsonObject)+"\n"));
console.log(JSON.stringify({conversion,walkFrames:frames.length,portraits:1,renderStagesExecuted,
 verified:Object.values(evidence).map(e=>(e as {verified:string}).verified).reduce((counts,status)=>({...counts,[status]:(counts[status]??0)+1}),{} as Record<string,number>)}));
