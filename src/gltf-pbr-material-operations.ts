/// <reference path="./gltf-validator.d.ts" />
import { readDependencyLockSha256 } from "./dependency-lock.js";
import { NodeIO, Root, VERSION, type Texture, type TextureInfo } from "@gltf-transform/core";
import { version as validatorVersion } from "gltf-validator";
import path from "node:path";
import { resolveAssetObject, storeAssetObject } from "./asset-store.js";
import { sha256Bytes } from "./hash.js";
import { captureToolIdentity } from "./tool.js";
import { createAssetOperationDescriptor, createAssetOperationBuildIdentity, createAssetRef, normalizeAssetOperationResult,
  type AssetRef } from "./operations.js";
import { PBR_MATERIAL_MEDIA_TYPE, parsePbrMaterialDocument } from "./material-operations.js";
import { RGBA8_IMAGE_MEDIA_TYPE, parseRgba8Image, encodeRgba8Image, type Rgba8Image } from "./image-rgba8.js";
import { LINEAR_RGBA8_IMAGE_MEDIA_TYPE, parseLinearRgba8Image } from "./image-linear-rgba8.js";
import { IMAGE_ENCODE_PNG_OPERATION, executeImageEncodePngOperation, probeImageCodecImplementation } from "./image-codec-operations.js";
import { extractRgba8Channel, combineRgba8Channels } from "./image-channels.js";
import { convolveRgba8 } from "./image-convolution.js";
import { GLTF_BASE_COLOR_OPERATION, GLTF_MIN_FILTERS, gltfSamplerSchema, normalizeGltfMaterialFields, normalizeGltfSampler, selectNamedGltfMaterial, applyGltfSampler,
  type GltfMaterialFields, type GltfMinFilter, type GltfSampler } from "./gltf-material-operations.js";
import { checkStaticGltfAccessorBudget, parseCheckedGltfBytes, validateGltf, gltfSummary } from "./gltf-processing.js";

type Invocation = { parameters?:unknown; inputs?:unknown; runtime?:unknown };
/**
 * `sampler` is optional: without it each slot keeps the sampler of the texture it replaces, and an
 * empty slot gets linear magnification and `linear-mipmap-linear` minification with repeat wraps.
 * `occlusionStrength` is optional: given, the ORM red channel fills the occlusion slot; absent, the
 * slot is only updated where the source already packed occlusion into the replaced ORM (#872).
 */
export type GltfPbrMaterialParameters = GltfMaterialFields & {sampler?:GltfSampler<GltfMinFilter>;normalScale:number;metallicFactor:number;roughnessFactor:number;occlusionStrength?:number};
const ROLES = ["baseColor","normal","orm"] as const;
type Role = typeof ROLES[number];
const REQUIRED = ["materialName","baseColorFactor","texCoord","alpha","normalScale","metallicFactor","roughnessFactor"];
const OPTIONAL = ["sampler","occlusionStrength"];
const UNIT = {type:"number",minimum:0,maximum:1};
const DEFAULT_SAMPLER:GltfSampler<GltfMinFilter> = {magFilter:"linear",minFilter:"linear-mipmap-linear",wrapS:"repeat",wrapT:"repeat"};
const baseSchema=GLTF_BASE_COLOR_OPERATION.parameterSchema;
export const GLTF_PBR_MATERIAL_OPERATION = createAssetOperationDescriptor({
  schemaVersion:1,id:"scene.material.pbr",version:"2",label:"Apply an existing complete PBR texture set",category:"material.composition",
  inputs:[{id:"source",assetKinds:["scene","mesh"],mediaTypes:["model/gltf-binary"]},
    {id:"material",assetKinds:["material"],mediaTypes:[PBR_MATERIAL_MEDIA_TYPE]},
    {id:"base-color",assetKinds:["image"],mediaTypes:[RGBA8_IMAGE_MEDIA_TYPE]},
    {id:"normal",assetKinds:["image"],mediaTypes:[RGBA8_IMAGE_MEDIA_TYPE]},
    {id:"orm",assetKinds:["image"],mediaTypes:[LINEAR_RGBA8_IMAGE_MEDIA_TYPE]}],
  outputs:[{id:"output",assetKinds:["scene","mesh"],mediaTypes:["model/gltf-binary"]}],
  parameterSchema:{...baseSchema,required:REQUIRED,
    properties:{...baseSchema.properties as Record<string,unknown>,texCoord:{type:"integer",const:0},sampler:gltfSamplerSchema(GLTF_MIN_FILTERS),
      normalScale:{type:"number",minimum:0,maximum:8},metallicFactor:UNIT,roughnessFactor:UNIT,occlusionStrength:UNIT}},
});
function parameters(value:unknown):GltfPbrMaterialParameters {
  if(!value || typeof value!=="object" || Array.isArray(value) || ![Object.prototype,null].includes(Object.getPrototypeOf(value))) throw new Error("PBR parameters must be an object");
  const raw=value as Record<string,unknown>;
  if(Object.keys(raw).some(key=>!REQUIRED.includes(key) && !OPTIONAL.includes(key)) || REQUIRED.some(key=>!Object.hasOwn(raw,key))) throw new Error(`PBR parameters require exactly ${REQUIRED.join(", ")}, optionally ${OPTIONAL.join(", ")}`);
  const {materialName,baseColorFactor,texCoord,alpha}=normalizeGltfMaterialFields(raw);
  if(texCoord!==0) throw new Error("PBR profile requires authored UV0 tangents and texCoord 0");
  const scalar=(key:string,max:number)=>{const n=raw[key];if(typeof n!=="number" || !Number.isFinite(n) || n<0 || n>max) throw new Error(`${key} must be finite in 0..${max}`);return n;};
  return {materialName,baseColorFactor,texCoord,...(Object.hasOwn(raw,"sampler")?{sampler:normalizeGltfSampler(raw.sampler,GLTF_MIN_FILTERS)}:{}),alpha,
    normalScale:scalar("normalScale",8),metallicFactor:scalar("metallicFactor",1),roughnessFactor:scalar("roughnessFactor",1),
    ...(Object.hasOwn(raw,"occlusionStrength")?{occlusionStrength:scalar("occlusionStrength",1)}:{})};
}
async function checked(root:string,invocation:Invocation) {
  if(typeof root!=="string" || !path.isAbsolute(root)) throw new Error("PBR root must be absolute");
  const p=parameters(invocation.parameters);
  const codec=await probeImageCodecImplementation(IMAGE_ENCODE_PNG_OPERATION,invocation.runtime??{});
  const build=createAssetOperationBuildIdentity({operation:GLTF_PBR_MATERIAL_OPERATION,parameters:p,inputs:invocation.inputs??{},
    implementation:{id:"gltf-transform-pbr-bundle",version:"2",gltfTransform:VERSION,validator:validatorVersion(),pngCodec:codec.implementation,
      dependencyLockSha256:await readDependencyLockSha256(),tool:await captureToolIdentity()}});
  const source=createAssetRef(build.inputs.source),bundle=createAssetRef(build.inputs.material);
  if(source.byteLength>64*1024*1024 || bundle.byteLength>8*1024*1024) throw new Error("PBR source/material exceeds byte budget");
  const doc=parsePbrMaterialDocument(await resolveAssetObject(root,bundle));
  const refs:Record<Role,AssetRef>={baseColor:createAssetRef(build.inputs["base-color"]),normal:createAssetRef(build.inputs.normal),orm:createAssetRef(build.inputs.orm)};
  let pixels=0;
  for(const role of ROLES) {
    const declared=doc.textures[role],ref=refs[role];
    if(!declared || ref.sha256!==declared.sha256 || ref.byteLength!==declared.byteLength || ref.mediaType!==declared.mediaType) throw new Error(`PBR ${role} must match its complete bundle reference`);
    if(declared.width>4096 || declared.height>4096 || ref.byteLength>128*1024*1024) throw new Error("PBR texture exceeds dimension/encoded-byte budget");
    pixels+=declared.width*declared.height;
  }
  if(pixels>16777216) throw new Error("PBR textures exceed total decoded pixel budget (16777216)");
  const sourceBytes=await resolveAssetObject(root,source);
  const {json}=await new NodeIO().setAllowNetwork(false).setStrictResources(true).binaryToJSON(sourceBytes);
  checkStaticGltfAccessorBudget(json,"PBR");
  const imported=await parseCheckedGltfBytes(source,sourceBytes,Object.create(null),false);
  const selected=selectNamedGltfMaterial(imported.document,p.materialName,p.texCoord);
  if(selected.material.getNormalTextureInfo() && selected.material.getNormalTextureInfo()!.getTexCoord()!==0) throw new Error("PBR source normal texture must use its authored UV0 tangent frame");
  if(selected.primitives.some(primitive=>!primitive.getAttribute("NORMAL") || !primitive.getAttribute("TANGENT"))) throw new Error("PBR normal texture requires authored source normals and tangents");
  // The budgeted bundle dimensions must match native headers before pixel allocation.
  const images:Record<Role,Rgba8Image>={baseColor:parseRgba8Image(await resolveAssetObject(root,refs.baseColor),doc.textures.baseColor!),
    normal:parseRgba8Image(await resolveAssetObject(root,refs.normal),doc.textures.normal!),orm:parseLinearRgba8Image(await resolveAssetObject(root,refs.orm),doc.textures.orm!)};
  for(const role of ROLES) {
    const image=images[role];
    // Normal and ORM alpha are unused data, never coverage.
    if(role!=="baseColor") for(let i=3;i<image.pixels.length;i+=4) if(image.pixels[i]!==255) throw new Error("PBR data channels must be opaque");
  }
  return {p,build,codec,source,bundle,doc,refs,images,...imported,...selected};
}
export async function createGltfPbrMaterialOperationBuildIdentity(root:string,invocation:Invocation={}) {return (await checked(root,invocation)).build;}
export async function executeGltfPbrMaterialOperation(root:string,invocation:Invocation={}) {
  const prepared=await checked(root,invocation),{p,source,bundle,refs,images,doc,document,io,material,primitives,build}=prepared;
  // What the selected material held before, so samplers carry over and orphans can be pruned.
  const replaced={baseColor:material.getBaseColorTexture(),normal:material.getNormalTexture(),orm:material.getMetallicRoughnessTexture(),occlusion:material.getOcclusionTexture()};
  const encoded:Partial<Record<Role,AssetRef>>={},textures:Partial<Record<Role,Texture>>={};
  let imagesAdded=0,imagesReused=0;
  for(const role of ROLES) {
    let input=refs[role];
    if(role==="normal") {
      const axis=doc.conventions.normal!.yAxis;
      switch(axis) {
        case "negative": {
          const image=images.normal,green=convolveRgba8(extractRgba8Channel(image,"green"),{width:1,height:1,weights:[-1],divisor:1,bias:255});
          const positive=combineRgba8Channels({red:extractRgba8Channel(image,"red"),green,blue:extractRgba8Channel(image,"blue"),alpha:extractRgba8Channel(image,"alpha")});
          input=(await storeAssetObject(root,{bytes:encodeRgba8Image(positive),kind:"image",mediaType:RGBA8_IMAGE_MEDIA_TYPE,
            metadata:{operation:"scene.material.pbr",sourceSha256:refs.normal.sha256,materialSha256:bundle.sha256,normalYAxis:"positive",channelColorSpace:"linear"}})).asset;
          break;
        }
        case "positive": break;
        default: {const unreachable:never=axis;throw new Error(`Unsupported normal axis: ${unreachable}`);}
      }
    }
    const png=createAssetRef((await executeImageEncodePngOperation(root,{inputs:{source:input},parameters:{compressionLevel:9},runtime:prepared.codec.runtime})).outputs.output);
    const bytes=await resolveAssetObject(root,png);encoded[role]=png;
    const existing=document.getRoot().listTextures().find(t=>t.getMimeType()==="image/png" && t.getImage() && sha256Bytes(t.getImage()!)===png.sha256);
    if(existing) {textures[role]=existing;imagesReused++;} else {textures[role]=document.createTexture(role).setMimeType("image/png").setImage(bytes);imagesAdded++;}
  }
  material.setBaseColorTexture(textures.baseColor!).setBaseColorFactor(p.baseColorFactor).setAlphaMode(p.alpha.mode).setAlphaCutoff(p.alpha.mode==="MASK"?p.alpha.cutoff:.5)
    .setNormalTexture(textures.normal!).setNormalScale(p.normalScale).setMetallicRoughnessTexture(textures.orm!).setMetallicFactor(p.metallicFactor).setRoughnessFactor(p.roughnessFactor);
  const slot=(info:TextureInfo,had:boolean)=>{info.setTexCoord(0);if(p.sampler) applyGltfSampler(info,p.sampler);else if(!had) applyGltfSampler(info,DEFAULT_SAMPLER);};
  slot(material.getBaseColorTextureInfo()!,Boolean(replaced.baseColor));slot(material.getNormalTextureInfo()!,Boolean(replaced.normal));
  const orm=material.getMetallicRoughnessTextureInfo()!;slot(orm,Boolean(replaced.orm));
  // Occlusion only when asked for, or where the source packed it into the ORM image being replaced.
  const occlusion=p.occlusionStrength!==undefined || (replaced.occlusion!==null && replaced.occlusion===replaced.orm);
  if(occlusion) {
    material.setOcclusionTexture(textures.orm!);
    if(p.occlusionStrength!==undefined) material.setOcclusionStrength(p.occlusionStrength);
    const info=material.getOcclusionTextureInfo()!;info.setTexCoord(0);
    if(p.sampler) applyGltfSampler(info,p.sampler);
    else if(!replaced.occlusion) info.setMagFilter(orm.getMagFilter()).setMinFilter(orm.getMinFilter()).setWrapS(orm.getWrapS()).setWrapT(orm.getWrapT());
  }
  let imagesPruned=0;
  for(const texture of new Set(Object.values(replaced))) if(texture && texture.listParents().every(parent=>parent instanceof Root)) {texture.dispose();imagesPruned++;}
  const bytes=await io.writeBinary(document);await validateGltf(bytes,"glb",Object.create(null),"scene.material.pbr output");
  const output=(await storeAssetObject(root,{bytes,kind:source.kind,mediaType:"model/gltf-binary",metadata:{operation:"scene.material.pbr",sourceSha256:source.sha256,materialSha256:bundle.sha256,
    textureSources:ROLES.map(role=>({role,sha256:refs[role].sha256})),materialName:p.materialName,normalYAxis:"positive",ormChannels:{red:"ambient-occlusion",green:"roughness",blue:"metallic"}}})).asset;
  return normalizeAssetOperationResult(GLTF_PBR_MATERIAL_OPERATION,{outputs:{output},observations:{build,...gltfSummary(document),affectedPrimitives:primitives.length,
    encodedTextures:encoded,sourceNormalYAxis:doc.conventions.normal!.yAxis,normalYAxis:"positive",texturePixels:ROLES.map(role=>({role,width:images[role].width,height:images[role].height})),
    pngEncodesExecuted:3,imagesAdded,imagesReused,imagesPruned,occlusionTexture:occlusion,selectedTextureBytes:selectedTextureBytes(encoded,images),sourceChannelDecodedBytes:ROLES.reduce((sum,role)=>sum+images[role].pixels.byteLength,0),parameters:p}});
}
function selectedTextureBytes(encoded:Partial<Record<Role,AssetRef>>,images:Record<Role,Rgba8Image>) {
  const seen=new Set<string>();let encodedBytes=0,decodedRgba8Bytes=0;
  for(const role of ROLES) {const ref=encoded[role]!;if(!seen.has(ref.sha256)) {seen.add(ref.sha256);encodedBytes+=ref.byteLength;decodedRgba8Bytes+=images[role].pixels.byteLength;}}
  return {uniqueImages:seen.size,encodedBytes,decodedRgba8Bytes};
}
