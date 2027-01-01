// Browser-native Gamebryo 20.0.0.4 (.nif) parser & Three.js scene builder.
// Builds native THREE.Bone / THREE.Group / THREE.Mesh / THREE.SkinnedMesh directly in Gamebryo Z-up space
// (ZERO intermediate .glb conversion!).
import * as THREE from 'three';
import { decodeNiPixelData, loadDdsTexture } from './DdsDecoder.js';

export class BinReader {
  constructor(arrayBuffer, off = 0) {
    this.bytes = new Uint8Array(arrayBuffer);
    this.dv = new DataView(arrayBuffer);
    this.off = off;
  }
  u8() { const v = this.dv.getUint8(this.off); this.off += 1; return v; }
  u16() { const v = this.dv.getUint16(this.off, true); this.off += 2; return v; }
  i16() { const v = this.dv.getInt16(this.off, true); this.off += 2; return v; }
  i32() { const v = this.dv.getInt32(this.off, true); this.off += 4; return v; }
  u32() { const v = this.dv.getUint32(this.off, true); this.off += 4; return v; }
  f32() { const v = this.dv.getFloat32(this.off, true); this.off += 4; return v; }
  bool() { return this.u8() !== 0; }
  skip(n) { this.off += n; }
  sub(n) { const s = this.bytes.subarray(this.off, this.off + n); this.off += n; return s; }
  str() {
    const n = this.u32();
    if (n > this.bytes.length - this.off) throw new Error(`Invalid NIF string length ${n} at offset ${this.off}`);
    let s = '';
    for (let i = 0; i < n; i++) s += String.fromCharCode(this.bytes[this.off + i]);
    this.off += n;
    return s;
  }
  vec3() { return [this.f32(), this.f32(), this.f32()]; }
  mat3() {
    const m = new Array(9);
    for (let i = 0; i < 9; i++) m[i] = this.f32();
    return m;
  }
  refs() {
    const n = this.u32();
    const a = new Array(n);
    for (let i = 0; i < n; i++) a[i] = this.i32();
    return a;
  }
}

function readNiObjectNET(r) {
  return { name: r.str(), extraData: r.refs(), controller: r.i32() };
}

function readNiAVObject(r) {
  return {
    ...readNiObjectNET(r),
    flags: r.u16(),
    translation: r.vec3(),
    rotation: r.mat3(),
    scale: r.f32(),
    properties: r.refs(),
    collision: r.i32(),
  };
}

function readTexDesc(r) {
  const source = r.i32();
  const clampMode = r.u32();
  const filterMode = r.u32();
  const uvSet = r.u32();
  let texTransform = null;
  if (r.bool()) {
    const trans = [r.f32(), r.f32()];
    const scale = [r.f32(), r.f32()];
    const rot = r.f32();
    const method = r.u32();
    const center = [r.f32(), r.f32()];
    texTransform = { trans, scale, rot, method, center };
  }
  return { source, clampMode, filterMode, uvSet, texTransform };
}

function readNiGeometryData(r) {
  r.i32(); // groupId
  const numVertices = r.u16();
  r.u8(); r.u8(); // keepFlags, compressFlags
  let vertices = null;
  if (r.bool()) {
    vertices = new Float32Array(numVertices * 3);
    for (let i = 0; i < numVertices * 3; i++) vertices[i] = r.f32();
  }
  const numUvSets = r.u16();
  let normals = null;
  const hasNormals = r.bool();
  if (hasNormals) {
    normals = new Float32Array(numVertices * 3);
    for (let i = 0; i < numVertices * 3; i++) normals[i] = r.f32();
  }
  if (hasNormals && (numUvSets & 0xf000) !== 0) r.skip(numVertices * 24);
  r.vec3(); r.f32(); // center, radius
  let colors = null;
  if (r.bool()) {
    colors = new Float32Array(numVertices * 4);
    for (let i = 0; i < numVertices * 4; i++) colors[i] = r.f32();
  }
  const uvCount = numUvSets & 0x3f;
  const uvSets = [];
  for (let u = 0; u < uvCount; u++) {
    const arr = new Float32Array(numVertices * 2);
    for (let i = 0; i < numVertices * 2; i++) arr[i] = r.f32();
    uvSets.push(arr);
  }
  r.u16(); r.i32(); // consistencyFlags, additionalData
  return { numVertices, vertices, normals, colors, uvSets };
}

function readNiTimeController(r) {
  return { next: r.i32(), flags: r.u16(), freq: r.f32(), phase: r.f32(), start: r.f32(), stop: r.f32(), target: r.i32() };
}

function readNifFloatKeys(r) {
  const n = r.u32();
  if (!n) return { type: 0, keys: [] };
  const interp = r.u32();
  const keys = [];
  for (let i = 0; i < n; i++) {
    const t = r.f32(), v = r.f32();
    if (interp === 2) r.skip(8);
    else if (interp === 3) r.skip(12);
    keys.push({ t, v });
  }
  return { type: interp, keys };
}

function readNifVec3Keys(r) {
  const n = r.u32();
  if (!n) return { type: 0, keys: [] };
  const interp = r.u32();
  const keys = [];
  for (let i = 0; i < n; i++) {
    const t = r.f32();
    const v = [r.f32(), r.f32(), r.f32()];
    if (interp === 2) r.skip(24);
    else if (interp === 3) r.skip(12);
    keys.push({ t, v });
  }
  return { type: interp, keys };
}

function readNifQuatKeys(r) {
  const n = r.u32();
  if (!n) return { type: 0, keys: [] };
  const interp = r.u32();
  if (interp === 4) {
    return { type: 4, axes: [readNifFloatKeys(r), readNifFloatKeys(r), readNifFloatKeys(r)] };
  }
  const keys = [];
  for (let i = 0; i < n; i++) {
    const t = r.f32();
    const w = r.f32(), x = r.f32(), y = r.f32(), z = r.f32();
    if (interp === 3) r.skip(12);
    keys.push({ t, q: [x, y, z, w] });
  }
  return { type: interp, keys };
}

function readPSysModifier(r) {
  return { name: r.str(), order: r.u32(), target: r.i32(), active: r.bool() };
}

function readPSysData(r) {
  const gd = readNiGeometryData(r);
  const nv = gd.numVertices;
  if (r.bool()) r.skip(nv * 4); // hasRadii
  const numActive = r.u16();
  if (r.bool()) r.skip(nv * 4); // hasSizes
  if (r.bool()) r.skip(nv * 16); // hasRotations
  if (r.bool()) r.skip(nv * 4); // hasRotationAngles
  if (r.bool()) r.skip(nv * 12); // hasRotationAxes
  r.skip(nv * 28); // NiParticleInfo[nv]
  if (r.bool()) r.skip(nv * 4); // hasRotationSpeeds
  r.u16(); r.u16(); // numAdded, addedBase
  return { ...gd, numActive };
}

export function parseNifHeader(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  let nl = 0;
  while (nl < bytes.length && bytes[nl] !== 0x0a) nl++;
  const r = new BinReader(arrayBuffer, nl + 1);
  const version = r.u32();
  const endian = r.u8();
  const userVersion = r.u32();
  const numBlocks = r.u32();
  const numTypes = r.u16();
  const typeNames = [];
  for (let i = 0; i < numTypes; i++) typeNames.push(r.str());
  const blockTypes = [];
  for (let i = 0; i < numBlocks; i++) blockTypes.push(typeNames[r.u16()]);
  const numGroups = r.u32();
  for (let i = 0; i < numGroups; i++) r.u32();
  return { r, version, endian, userVersion, numBlocks, blockTypes };
}

export function parseNifBuffer(arrayBuffer) {
  const { r, version, numBlocks, blockTypes } = parseNifHeader(arrayBuffer);
  const blocks = new Array(numBlocks);

  for (let i = 0; i < numBlocks; i++) {
    const type = blockTypes[i];
    let b = { type, index: i };

    switch (type) {
      case 'NiNode':
        b = { ...b, ...readNiAVObject(r), children: r.refs(), effects: r.refs() };
        break;
      case 'NiSortAdjustNode':
        b = { ...b, ...readNiAVObject(r), children: r.refs(), effects: r.refs(), sortingMode: r.u32() };
        break;
      case 'NiBillboardNode':
        b = { ...b, ...readNiAVObject(r), children: r.refs(), effects: r.refs(), billboardMode: r.u16() };
        break;
      case 'NiLODNode':
        b = { ...b, ...readNiAVObject(r), children: r.refs(), effects: r.refs(), switchFlags: r.u16(), initialIndex: r.u32(), lodLevelData: r.i32() };
        break;
      case 'NiRangeLODData': {
        const lodCenter = r.vec3();
        const n = r.u32();
        const levels = [];
        for (let k = 0; k < n; k++) levels.push([r.f32(), r.f32()]);
        b = { ...b, lodCenter, levels };
        break;
      }
      case 'NiTriShape':
      case 'NiTriStrips': {
        const av = readNiAVObject(r);
        const data = r.i32();
        const skin = r.i32();
        if (r.bool()) { r.str(); r.i32(); }
        b = { ...b, ...av, data, skin };
        break;
      }
      case 'NiTriShapeData': {
        const gd = readNiGeometryData(r);
        const numTris = r.u16();
        r.u32(); // numTriPoints
        const hasTris = r.bool();
        const triangles = hasTris ? new Uint16Array(numTris * 3) : new Uint16Array(0);
        if (hasTris) for (let k = 0; k < numTris * 3; k++) triangles[k] = r.u16();
        const mg = r.u16();
        for (let m = 0; m < mg; m++) r.skip(r.u16() * 2);
        b = { ...b, ...gd, triangles };
        break;
      }
      case 'NiTriStripsData': {
        const gd = readNiGeometryData(r);
        r.u16(); // numTris
        const numStrips = r.u16();
        const lens = new Uint16Array(numStrips);
        for (let k = 0; k < numStrips; k++) lens[k] = r.u16();
        const tris = [];
        if (r.bool()) {
          for (let s = 0; s < numStrips; s++) {
            const len = lens[s];
            const pts = new Uint16Array(len);
            for (let k = 0; k < len; k++) pts[k] = r.u16();
            for (let k = 0; k < len - 2; k++) {
              const a = pts[k], c1 = pts[k + 1], c2 = pts[k + 2];
              if (a === c1 || c1 === c2 || a === c2) continue;
              if ((k & 1) === 0) tris.push(a, c1, c2);
              else tris.push(a, c2, c1);
            }
          }
        }
        b = { ...b, ...gd, triangles: new Uint16Array(tris) };
        break;
      }
      case 'NiSkinInstance':
        b = { ...b, data: r.i32(), skinPartition: r.i32(), skeletonRoot: r.i32(), bones: r.refs() };
        break;
      case 'NiSkinData': {
        const skinTransform = { rot: r.mat3(), trans: r.vec3(), scale: r.f32() };
        const numBones = r.u32();
        const hasWeights = r.bool();
        const boneList = [];
        for (let k = 0; k < numBones; k++) {
          const rot = r.mat3(), trans = r.vec3(), scale = r.f32();
          r.vec3(); r.f32(); // bound sphere
          const nv = r.u16();
          const weights = [];
          if (hasWeights) for (let v = 0; v < nv; v++) weights.push([r.u16(), r.f32()]);
          boneList.push({ rot, trans, scale, weights });
        }
        b = { ...b, skinTransform, boneList };
        break;
      }
      case 'NiSkinPartition': {
        const np = r.u32();
        for (let p = 0; p < np; p++) {
          const nv = r.u16(), nt = r.u16(), nb = r.u16(), ns = r.u16(), nw = r.u16();
          r.skip(nb * 2);
          if (r.bool()) r.skip(nv * 2);
          if (r.bool()) r.skip(nv * nw * 4);
          const sl = [];
          for (let s = 0; s < ns; s++) sl.push(r.u16());
          if (r.bool()) {
            if (ns > 0) for (const l of sl) r.skip(l * 2);
            else r.skip(nt * 6);
          }
          if (r.bool()) r.skip(nv * nw);
        }
        break;
      }
      case 'NiStringExtraData':
        b = { ...b, name: r.str(), value: r.str() };
        break;
      case 'NiTextKeyExtraData': {
        const name = r.str();
        const n = r.u32();
        for (let k = 0; k < n; k++) { r.f32(); r.str(); }
        b = { ...b, name };
        break;
      }
      case 'NiMaterialProperty': {
        const base = readNiObjectNET(r);
        b = { ...b, ...base, ambient: r.vec3(), diffuse: r.vec3(), specular: r.vec3(), emissive: r.vec3(), glossiness: r.f32(), alpha: r.f32() };
        break;
      }
      case 'NiTexturingProperty': {
        const base = readNiObjectNET(r);
        const applyMode = r.u32();
        const tc = r.u32();
        let baseTex = null;
        const slots = new Array(tc).fill(null);
        for (let t = 0; t < tc; t++) {
          if (!r.bool()) continue;
          const desc = readTexDesc(r);
          slots[t] = desc;
          if (t === 0) baseTex = desc;
          if (t === 5) r.skip(24);
        }
        const nst = r.u32();
        const shaderSlots = [];
        for (let s = 0; s < nst; s++) {
          if (r.bool()) {
            const desc = readTexDesc(r);
            const mapId = r.u32();
            shaderSlots.push({ desc, mapId });
          }
        }
        b = { ...b, ...base, applyMode, baseTex, slots, shaderSlots };
        break;
      }
      case 'NiSourceTexture': {
        const base = readNiObjectNET(r);
        const useExternal = r.bool();
        const fileName = r.str();
        const pixelData = useExternal ? (r.i32(), -1) : r.i32();
        r.skip(14); // pixelLayout(4), useMipmaps(4), alphaFormat(4), isStatic(1), directRender(1)
        b = { ...b, ...base, useExternal, fileName, pixelData };
        break;
      }
      case 'NiPixelData': {
        const pixelFormat = r.u32();
        const bpp = r.u8();
        r.skip(13 + 40); // rendererHint, extraData, flags, tiling, 4x ChannelData
        const palette = r.i32();
        const nm = r.u32();
        r.u32(); // bytesPerPixel
        const mips = [];
        for (let m = 0; m < nm; m++) mips.push({ w: r.u32(), h: r.u32(), off: r.u32() });
        const np = r.u32();
        const nf = Math.max(1, r.u32());
        const raw = r.sub(np * nf);
        b = { ...b, pixelFormat, bpp, palette, mips, raw };
        break;
      }
      case 'NiZBufferProperty':
        b = { ...b, ...readNiObjectNET(r), flags: r.u16(), func: r.u32() };
        break;
      case 'NiVertexColorProperty':
        b = { ...b, ...readNiObjectNET(r), flags: r.u16(), vertexMode: r.u32(), lightingMode: r.u32() };
        break;
      case 'NiAlphaProperty':
        b = { ...b, ...readNiObjectNET(r), flags: r.u16(), threshold: r.u8() };
        break;
      case 'NiStencilProperty':
        b = { ...b, ...readNiObjectNET(r), enabled: r.u8(), func: r.u32(), ref: r.u32(), mask: r.u32(), fail: r.u32(), zfail: r.u32(), pass: r.u32(), drawMode: r.u32() };
        break;
      case 'NiTransformController':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32() };
        break;
      case 'NiMultiTargetTransformController': {
        const tc = readNiTimeController(r);
        r.skip(r.u16() * 4);
        b = { ...b, ...tc };
        break;
      }
      case 'NiBoneLODController': {
        const tc = readNiTimeController(r);
        r.u32(); r.u32();
        const ng = r.u32();
        for (let g = 0; g < ng; g++) r.refs();
        const nsg = r.u32();
        for (let g = 0; g < nsg; g++) r.skip(r.u32() * 8);
        r.refs();
        b = { ...b, ...tc };
        break;
      }
      case 'NiCollisionData': {
        r.skip(12);
        if (r.bool()) {
          const bv = r.u32();
          if (bv === 0) r.skip(16);
          else if (bv === 1) r.skip(60);
          else if (bv === 2) r.skip(32);
          else if (bv === 5) r.skip(16);
        }
        break;
      }
      case 'NiCamera': {
        const av = readNiAVObject(r);
        r.skip(2 + 24 + 1 + 20 + 4); // flags, 6x frustum, ortho, 4x viewport + lodAdjust, scene ref
        r.refs(); // screenPolygons
        r.refs(); // screenTextures
        b = { ...b, ...av };
        break;
      }
      case 'NiPalette': {
        const hasAlpha = r.bool();
        const numEntries = r.u32();
        const entries = r.sub(numEntries * 4);
        b = { ...b, hasAlpha, numEntries, entries };
        break;
      }
      case 'NiTextureEffect': {
        const av = readNiAVObject(r);
        r.bool(); // switchState (NiDynamicEffect)
        r.refs(); // affectedNodes
        r.skip(36 + 12 + 16); // modelProjMat, modelProjTrans, filter, clamp, texType, coordGen
        const sourceTexture = r.i32();
        r.skip(1 + 16); // clippingPlane, plane (vec3 + f32)
        b = { ...b, ...av, sourceTexture };
        break;
      }
      case 'NiAmbientLight':
      case 'NiDirectionalLight': {
        const av = readNiAVObject(r);
        r.bool(); // switchState (NiDynamicEffect)
        r.refs(); // affectedNodes
        r.skip(40); // dimmer + ambient + diffuse + specular
        b = { ...b, ...av };
        break;
      }
      case 'NiPointLight': {
        const av = readNiAVObject(r);
        r.bool();
        r.refs();
        r.skip(40 + 12); // NiLight + const/lin/quad attenuation
        b = { ...b, ...av };
        break;
      }
      case 'NiSpotLight': {
        const av = readNiAVObject(r);
        r.bool();
        r.refs();
        r.skip(40 + 12 + 12); // NiPointLight + outerSpotAngle, innerSpotAngle, exponent
        b = { ...b, ...av };
        break;
      }
      case 'NiTransformInterpolator': {
        const translation = r.vec3();
        const w = r.f32(), x = r.f32(), y = r.f32(), z = r.f32();
        const scale = r.f32();
        const data = r.i32();
        b = { ...b, translation, rotation: [x, y, z, w], scale, data };
        break;
      }
      case 'NiTransformData': {
        const rotations = readNifQuatKeys(r);
        const translations = readNifVec3Keys(r);
        const scales = readNifFloatKeys(r);
        b = { ...b, rotations, translations, scales };
        break;
      }
      case 'NiPoint3Interpolator': {
        const value = r.vec3();
        const data = r.i32();
        b = { ...b, value, data };
        break;
      }
      case 'NiFloatInterpolator': {
        const value = r.f32();
        const data = r.i32();
        b = { ...b, value, data };
        break;
      }
      case 'NiBoolInterpolator':
      case 'NiBoolTimelineInterpolator': {
        const value = r.u8();
        const data = r.i32();
        b = { ...b, value, data };
        break;
      }
      case 'NiPathInterpolator': {
        const flags = r.u16();
        const bankDir = r.i32();
        const maxBankAngle = r.f32();
        const smoothing = r.f32();
        const followAxis = r.i16();
        const pathData = r.i32();
        const percentData = r.i32();
        b = { ...b, flags, bankDir, maxBankAngle, smoothing, followAxis, pathData, percentData };
        break;
      }
      case 'NiPosData': {
        b = { ...b, translations: readNifVec3Keys(r) };
        break;
      }
      case 'NiFloatData': {
        b = { ...b, floats: readNifFloatKeys(r) };
        break;
      }
      case 'NiBoolData': {
        const n = r.u32();
        if (n > 0) { r.u32(); r.skip(n * 5); }
        break;
      }
      case 'NiColorData': {
        const n = r.u32();
        const keys = [];
        if (n > 0) {
          const interp = r.u32();
          for (let k = 0; k < n; k++) {
            const t = r.f32();
            const rgba = [r.f32(), r.f32(), r.f32(), r.f32()];
            if (interp === 2) r.skip(32);
            else if (interp === 3) r.skip(12);
            keys.push({ t, rgba });
          }
        }
        b = { ...b, keys };
        break;
      }
      case 'NiDitherProperty':
      case 'NiSpecularProperty':
        b = { ...b, ...readNiObjectNET(r), flags: r.u16() };
        break;
      case 'NiVisController':
      case 'NiAlphaController':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32() };
        break;
      case 'NiFlipController':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32(), texSlot: r.u32(), sources: r.refs() };
        break;
      case 'NiGeomMorpherController': {
        const tc = readNiTimeController(r);
        const morphFlags = r.u16();
        const data = r.i32();
        const alwaysUpdate = r.u8();
        const interpolators = r.refs();
        b = { ...b, ...tc, morphFlags, data, alwaysUpdate, interpolators };
        break;
      }
      case 'NiMorphData': {
        const numMorphs = r.u32();
        const numVertices = r.u32();
        const relativeTargets = r.u8();
        for (let m = 0; m < numMorphs; m++) {
          r.str(); // frameName
          r.f32(); // legacyWeight
          r.skip(numVertices * 12);
        }
        b = { ...b, numMorphs, numVertices, relativeTargets };
        break;
      }
      case 'NiMaterialColorController':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32(), targetColor: r.u16() };
        break;
      case 'NiTextureTransformController':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32(), shaderMap: r.bool(), texSlot: r.u32(), operation: r.u32() };
        break;
      case 'NiParticleSystem':
      case 'NiMeshParticleSystem': {
        const av = readNiAVObject(r);
        const data = r.i32();
        const skin = r.i32();
        if (r.bool()) { r.str(); r.i32(); }
        const worldSpace = r.bool();
        const modifiers = r.refs();
        b = { ...b, ...av, data, skin, worldSpace, modifiers };
        break;
      }
      case 'NiPSysData':
        b = { ...b, ...readPSysData(r) };
        break;
      case 'NiMeshPSysData': {
        const pd = readPSysData(r);
        const defaultPoolSize = r.u32();
        const fillPools = r.bool();
        const numGens = r.u32();
        r.skip(numGens * 4);
        const nodeGroups = r.i32();
        b = { ...b, ...pd, defaultPoolSize, fillPools, nodeGroups };
        break;
      }
      case 'NiPSysUpdateCtlr':
        b = { ...b, ...readNiTimeController(r) };
        break;
      case 'NiPSysEmitterCtlr':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32(), modifierName: r.str(), visInterpolator: r.i32() };
        break;
      case 'NiPSysModifierActiveCtlr':
      case 'NiPSysEmitterInitialRadiusCtlr':
      case 'NiPSysEmitterSpeedCtlr':
      case 'NiPSysEmitterLifeSpanCtlr':
      case 'NiPSysEmitterDeclinationCtlr':
      case 'NiPSysEmitterPlanarAngleCtlr':
      case 'NiPSysGravityStrengthCtlr':
        b = { ...b, ...readNiTimeController(r), interpolator: r.i32(), modifierName: r.str() };
        break;
      case 'NiPSysDragModifier': {
        const mod = readPSysModifier(r);
        const parent = r.i32();
        const dragAxis = r.vec3();
        const percentage = r.f32(), range = r.f32(), rangeFalloff = r.f32();
        b = { ...b, ...mod, parent, dragAxis, percentage, range, rangeFalloff };
        break;
      }
      case 'NiPSysPositionModifier':
        b = { ...b, ...readPSysModifier(r) };
        break;
      case 'NiPSysBoundUpdateModifier':
        b = { ...b, ...readPSysModifier(r), updateSkip: r.u16() };
        break;
      case 'NiPSysAgeDeathModifier':
        b = { ...b, ...readPSysModifier(r), spawnOnDeath: r.bool(), spawnModifier: r.i32() };
        break;
      case 'NiPSysColorModifier':
        b = { ...b, ...readPSysModifier(r), data: r.i32() };
        break;
      case 'NiPSysMeshUpdateModifier':
        b = { ...b, ...readPSysModifier(r), meshes: r.refs() };
        break;
      case 'NiPSysGrowFadeModifier':
        b = { ...b, ...readPSysModifier(r), growTime: r.f32(), growGen: r.u16(), fadeTime: r.f32(), fadeGen: r.u16() };
        break;
      case 'NiPSysSpawnModifier': {
        const mod = readPSysModifier(r);
        r.skip(2 + 4 + 2 + 2 + 16);
        b = { ...b, ...mod };
        break;
      }
      case 'NiPSysRotationModifier': {
        const mod = readPSysModifier(r);
        r.skip(16 + 1 + 1 + 12);
        b = { ...b, ...mod };
        break;
      }
      case 'NiPSysGravityModifier': {
        const mod = readPSysModifier(r);
        const gravityObj = r.i32();
        const gravityAxis = r.vec3();
        const decay = r.f32(), strength = r.f32(), forceType = r.u32(), turbulence = r.f32(), turbScale = r.f32();
        b = { ...b, ...mod, gravityObj, gravityAxis, decay, strength, forceType, turbulence, turbScale };
        break;
      }
      case 'NiPSysBoxEmitter': {
        const mod = readPSysModifier(r);
        const speed = r.f32(), speedVar = r.f32(), declination = r.f32(), declVar = r.f32(), planar = r.f32(), planarVar = r.f32();
        const color = [r.f32(), r.f32(), r.f32(), r.f32()];
        const radius = r.f32(), radiusVar = r.f32(), life = r.f32(), lifeVar = r.f32();
        const emitterObj = r.i32();
        const width = r.f32(), height = r.f32(), depth = r.f32();
        b = { ...b, ...mod, speed, speedVar, declination, declVar, planar, planarVar, color, radius, radiusVar, life, lifeVar, emitterObj, width, height, depth };
        break;
      }
      case 'NiPSysSphereEmitter': {
        const mod = readPSysModifier(r);
        const speed = r.f32(), speedVar = r.f32(), declination = r.f32(), declVar = r.f32(), planar = r.f32(), planarVar = r.f32();
        const color = [r.f32(), r.f32(), r.f32(), r.f32()];
        const radius = r.f32(), radiusVar = r.f32(), life = r.f32(), lifeVar = r.f32();
        const emitterObj = r.i32();
        const sphereRadius = r.f32();
        const d = sphereRadius * 2;
        b = { ...b, ...mod, speed, speedVar, declination, declVar, planar, planarVar, color, radius, radiusVar, life, lifeVar, emitterObj, sphereRadius, width: d, height: d, depth: d };
        break;
      }
      case 'NiPSysCylinderEmitter': {
        const mod = readPSysModifier(r);
        const speed = r.f32(), speedVar = r.f32(), declination = r.f32(), declVar = r.f32(), planar = r.f32(), planarVar = r.f32();
        const color = [r.f32(), r.f32(), r.f32(), r.f32()];
        const radius = r.f32(), radiusVar = r.f32(), life = r.f32(), lifeVar = r.f32();
        const emitterObj = r.i32();
        const cylRadius = r.f32(), height = r.f32();
        const d = cylRadius * 2;
        b = { ...b, ...mod, speed, speedVar, declination, declVar, planar, planarVar, color, radius, radiusVar, life, lifeVar, emitterObj, cylRadius, width: d, height, depth: d };
        break;
      }
      case 'NiPSysMeshEmitter': {
        const mod = readPSysModifier(r);
        const speed = r.f32(), speedVar = r.f32(), declination = r.f32(), declVar = r.f32(), planar = r.f32(), planarVar = r.f32();
        const color = [r.f32(), r.f32(), r.f32(), r.f32()];
        const radius = r.f32(), radiusVar = r.f32(), life = r.f32(), lifeVar = r.f32();
        const emitterMeshes = r.refs();
        const initialVelocityType = r.u32(), emissionType = r.u32(), emissionAxis = r.vec3();
        b = { ...b, ...mod, speed, speedVar, declination, declVar, planar, planarVar, color, radius, radiusVar, life, lifeVar, emitterObj: -1, emitterMeshes, initialVelocityType, emissionType, emissionAxis, width: 1.5, height: 1.5, depth: 1.5 };
        break;
      }
      case 'NiColorExtraData':
        b = { ...b, name: r.str(), rgba: [r.f32(), r.f32(), r.f32(), r.f32()] };
        break;
      case 'NiFloatExtraData':
        b = { ...b, name: r.str(), value: r.f32() };
        break;
      case 'NiIntegerExtraData':
        b = { ...b, name: r.str(), value: r.i32() };
        break;
      case 'NiBooleanExtraData':
        b = { ...b, name: r.str(), value: r.bool() };
        break;
      default:
        throw new Error(`Unsupported NIF block "${type}" at #${i}`);
    }
    blocks[i] = b;
  }

  const numRoots = r.u32();
  const roots = [];
  for (let i = 0; i < numRoots; i++) roots.push(r.i32());
  return { version, blocks, roots };
}

function nifMat3ToThreeMatrix4(m, t = [0, 0, 0], s = 1) {
  const mat = new THREE.Matrix4();
  mat.set(
    m[0] * s, m[1] * s, m[2] * s, t[0],
    m[3] * s, m[4] * s, m[5] * s, t[1],
    m[6] * s, m[7] * s, m[8] * s, t[2],
    0, 0, 0, 1,
  );
  return mat;
}

function applyNifTransform(obj, b) {
  obj.position.set(b.translation[0], b.translation[1], b.translation[2]);
  const rm = nifMat3ToThreeMatrix4(b.rotation);
  obj.quaternion.setFromRotationMatrix(rm);
  obj.scale.setScalar(b.scale);
}

const nifCache = new Map();

export function fetchNif(url) {
  if (!url) return Promise.resolve(null);
  if (nifCache.has(url)) return nifCache.get(url);
  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`NIF HTTP ${res.status}: ${url}`);
      return res.arrayBuffer();
    })
    .then((buf) => parseNifBuffer(buf))
    .catch((err) => {
      console.warn('[NifLoader]', err.message);
      nifCache.delete(url);
      return null;
    });
  nifCache.set(url, p);
  return p;
}

function evalNifFloatKeyGroup(group, t) {
  const keys = group?.keys;
  if (!keys || !keys.length) return null;
  if (keys.length === 1 || t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].t && t <= keys[i + 1].t) {
      const f = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
      return keys[i].v + (keys[i + 1].v - keys[i].v) * f;
    }
  }
  return last.v;
}

function evalNifVec3KeyGroup(group, t, out) {
  const keys = group?.keys;
  if (!keys || !keys.length) return false;
  if (keys.length === 1 || t <= keys[0].t) {
    out.set(keys[0].v[0], keys[0].v[1], keys[0].v[2]);
    return true;
  }
  const last = keys[keys.length - 1];
  if (t >= last.t) {
    out.set(last.v[0], last.v[1], last.v[2]);
    return true;
  }
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].t && t <= keys[i + 1].t) {
      const f = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
      out.set(
        keys[i].v[0] + (keys[i + 1].v[0] - keys[i].v[0]) * f,
        keys[i].v[1] + (keys[i + 1].v[1] - keys[i].v[1]) * f,
        keys[i].v[2] + (keys[i + 1].v[2] - keys[i].v[2]) * f,
      );
      return true;
    }
  }
  return false;
}

const _nifQa = new THREE.Quaternion();
const _nifQb = new THREE.Quaternion();
const _nifEul = new THREE.Euler();
const _camWorld = new THREE.Vector3();

function evalNifQuatKeyGroup(rk, t, out) {
  if (!rk) return false;
  if (rk.type === 4 && rk.axes) {
    const rx = evalNifFloatKeyGroup(rk.axes[0], t) ?? 0;
    const ry = evalNifFloatKeyGroup(rk.axes[1], t) ?? 0;
    const rz = evalNifFloatKeyGroup(rk.axes[2], t) ?? 0;
    _nifEul.set(rx, ry, rz, 'XYZ');
    out.setFromEuler(_nifEul);
    return true;
  }
  const keys = rk.keys;
  if (!keys || !keys.length) return false;
  if (keys.length === 1 || t <= keys[0].t) {
    out.set(keys[0].q[0], keys[0].q[1], keys[0].q[2], keys[0].q[3]).normalize();
    return true;
  }
  const last = keys[keys.length - 1];
  if (t >= last.t) {
    out.set(last.q[0], last.q[1], last.q[2], last.q[3]).normalize();
    return true;
  }
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].t && t <= keys[i + 1].t) {
      const f = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
      _nifQa.set(keys[i].q[0], keys[i].q[1], keys[i].q[2], keys[i].q[3]).normalize();
      _nifQb.set(keys[i + 1].q[0], keys[i + 1].q[1], keys[i + 1].q[2], keys[i + 1].q[3]).normalize();
      out.copy(_nifQa).slerp(_nifQb, f);
      return true;
    }
  }
  return false;
}

function wrapCtrlTime(ctrl, elapsed, particleLife = 0) {
  const start = Number.isFinite(ctrl.start) ? ctrl.start : 0;
  const stop = Number.isFinite(ctrl.stop) ? ctrl.stop : start;
  const span = stop - start;
  if (span <= 1e-4) return start;
  // For NiMeshParticleSystem instances, local time is the particle's age [0..particleLife),
  // which respawns at 0 on every particle rebirth even when ctrl has CYCLE_CLAMP (0x0c)!
  const localElapsed = particleLife > 0
    ? (((elapsed % particleLife) + particleLife) % particleLife)
    : elapsed;
  const t = localElapsed * (ctrl.freq || 1) + (ctrl.phase || 0);
  // cycleType bits (flags >> 1) & 3: 0 = LOOP, 1 = REVERSE, 2 = CLAMP
  const cycle = ((ctrl.flags || 0) >> 1) & 3;
  if (cycle === 2) return Math.max(start, Math.min(stop, start + t));
  return start + (((t % span) + span) % span);
}

function applyTextureClampMode(tex, clampMode = 3, rawSrgb = false) {
  if (!tex) return null;
  // Gamebryo TexClampMode: 0 = CLAMP_S_CLAMP_T, 1 = CLAMP_S_WRAP_T, 2 = WRAP_S_CLAMP_T, 3 = WRAP_S_WRAP_T
  const wantS = (clampMode === 2 || clampMode === 3) ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  const wantT = (clampMode === 1 || clampMode === 3) ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  const wantSpace = rawSrgb ? THREE.NoColorSpace : tex.colorSpace;
  if (tex.wrapS === wantS && tex.wrapT === wantT && tex.colorSpace === wantSpace) return tex;
  const cloned = tex.clone();
  cloned.image = tex.image;
  cloned.colorSpace = wantSpace;
  cloned.flipY = tex.flipY;
  cloned.wrapS = wantS;
  cloned.wrapT = wantT;
  cloned.generateMipmaps = tex.generateMipmaps;
  cloned.minFilter = tex.minFilter;
  cloned.magFilter = tex.magFilter;
  cloned.needsUpdate = true;
  return cloned;
}

function makeSlotUvState(desc) {
  const tt = desc?.texTransform;
  return {
    trans: tt ? new THREE.Vector2(tt.trans[0], tt.trans[1]) : new THREE.Vector2(0, 0),
    scale: tt ? new THREE.Vector2(tt.scale[0], tt.scale[1]) : new THREE.Vector2(1, 1),
    center: tt ? new THREE.Vector2(tt.center[0], tt.center[1]) : new THREE.Vector2(0.5, 0.5),
    rot: tt ? tt.rot : 0,
  };
}

let _white1x1 = null;
function getWhite1x1() {
  if (!_white1x1) {
    _white1x1 = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    _white1x1.needsUpdate = true;
  }
  return _white1x1;
}

let _unitQuadGeo = null;
function getUnitQuadGeo() {
  if (!_unitQuadGeo) _unitQuadGeo = new THREE.PlaneGeometry(1, 1);
  return _unitQuadGeo;
}

// Exact Fiesta.bin.asm (NiD3DDefaultShader::ConstructPipeline @ 0x8db200..0x8db3df) 3-stage D3D9 VFX shader:
//   - Textures sampled in raw D3D9 sRGB (NoColorSpace, D3DSAMP_SRGBTEXTURE = FALSE)
//   - BaseMap   (slot 0): ColorOp = D3DTOP_MODULATE,   AlphaOp = D3DTOP_MODULATE   (a = uOpacity * t0.a)
//   - DarkMap   (slot 1): ColorOp = D3DTOP_MODULATE,   AlphaOp = D3DTOP_SELECTARG2 (DOES NOT multiply t1.a!)
//   - DetailMap (slot 2): ColorOp = D3DTOP_MODULATE2X, AlphaOp = CURRENT           (DOES NOT multiply t2.a!)
function createGamebryoMultiStageVfxMaterial({
  color,
  opacity,
  isAdditive,
  s0,
  s1,
  s2,
}) {
  const white = getWhite1x1();
  const uniforms = {
    uColor: { value: color.clone() },
    uOpacity: { value: opacity },
    uHas0: { value: 0 },
    uHas1: { value: 0 },
    uHas2: { value: 0 },
    uMap0: { value: white },
    uMap1: { value: white },
    uMap2: { value: white },
    uTr0: { value: s0.trans }, uSc0: { value: s0.scale }, uCt0: { value: s0.center }, uRt0: { value: s0.rot },
    uTr1: { value: s1.trans }, uSc1: { value: s1.scale }, uCt1: { value: s1.center }, uRt1: { value: s1.rot },
    uTr2: { value: s2.trans }, uSc2: { value: s2.scale }, uCt2: { value: s2.center }, uRt2: { value: s2.rot },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uHas0, uHas1, uHas2;
      uniform sampler2D uMap0, uMap1, uMap2;
      uniform vec2 uTr0, uSc0, uCt0; uniform float uRt0;
      uniform vec2 uTr1, uSc1, uCt1; uniform float uRt1;
      uniform vec2 uTr2, uSc2, uCt2; uniform float uRt2;
      varying vec2 vUv;

      vec2 xformUv(vec2 uv, vec2 tr, vec2 sc, vec2 ct, float rt) {
        vec2 p = uv - ct;
        if (abs(rt) > 1e-5) {
          float c = cos(rt), s = sin(rt);
          p = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
        }
        p *= sc;
        return p + ct + tr;
      }

      void main() {
        vec3 srgb = uColor;
        float a = uOpacity;

        if (uHas0 > 0.5) {
          vec4 t0 = texture2D(uMap0, xformUv(vUv, uTr0, uSc0, uCt0, uRt0));
          srgb *= t0.rgb;
          a *= t0.a;
        }
        if (uHas1 > 0.5) {
          vec4 t1 = texture2D(uMap1, xformUv(vUv, uTr1, uSc1, uCt1, uRt1));
          srgb *= t1.rgb;
        }
        if (uHas2 > 0.5) {
          vec4 t2 = texture2D(uMap2, xformUv(vUv, uTr2, uSc2, uCt2, uRt2));
          srgb *= t2.rgb * 2.0;
        }

        if (a <= 0.003) discard;
        vec3 lin = pow(max(srgb, vec3(0.0)), vec3(1.45));
        gl_FragColor = vec4(lin, clamp(a, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });

  mat.userData.vfxSlots = [s0, s1, s2];
  return mat;
}

// Camera-facing billboard particle material using raw D3D9 sRGB math (matches Fiesta.bin NiPSysData!)
function createD3dParticleBillboardMaterial({ color, isAdditive }) {
  const white = getWhite1x1();
  return new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: white },
      uHasMap: { value: 0 },
      uColor: { value: color.clone() },
      uOpacity: { value: 1.0 },
      uRot: { value: 0.0 },
    },
    vertexShader: `
      uniform float uRot;
      varying vec2 vUv;
      void main() {
        vUv = vec2(uv.x, 1.0 - uv.y);
        vec4 mvCenter = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        float sx = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
        float c = cos(uRot), s = sin(uRot);
        vec2 rotPos = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
        mvCenter.xy += rotPos * sx;
        gl_Position = projectionMatrix * mvCenter;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        vec4 t = uHasMap > 0.5 ? texture2D(uMap, vUv) : vec4(1.0);
        vec3 srgb = uColor * t.rgb;
        float a = uOpacity * t.a;
        if (a <= 0.003) discard;
        vec3 lin = pow(max(srgb, vec3(0.0)), vec3(1.45));
        gl_FragColor = vec4(lin, clamp(a, 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: isAdditive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
}

// Deterministic pseudo-random [0..1) for stable multi-particle seeding
function detRand(seed) {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

// Exact Fiesta.bin Pass1 Outline shader (shader/Skinning.fx FxSkinningBaseMapWithOutLine @ offset 28444..30024 + PgLine.vsh):
//   - Extrudes vertices along normal by 0.10 NIF units (DEF c72.z = 0.1f @ byte 30020)
//   - Renders backfaces (D3DCULL_CCW -> THREE.BackSide) with black ink color (c72.w = 0.0f)
//   - Samples BaseSampler alpha (ps_1_1 @ byte 28584) so alpha-cutout hair, wings, and clothes keep exact contours!
const FIESTA_OUTLINE_NIF_WIDTH = 0.105;

function createFiestaOutlineMaterial({
  outlineWidth = FIESTA_OUTLINE_NIF_WIDTH,
  alphaTest = 0.15,
  opacity = 1.0,
} = {}) {
  const white = getWhite1x1();
  return new THREE.ShaderMaterial({
    uniforms: {
      uOutlineWidth: { value: outlineWidth },
      uColor: { value: new THREE.Color(0x050408) },
      uOpacity: { value: opacity },
      uAlphaTest: { value: alphaTest },
      uHasMap: { value: 0 },
      uMap: { value: white },
    },
    vertexShader: `
      uniform float uOutlineWidth;
      varying vec2 vUv;
      #include <common>
      #include <skinning_pars_vertex>
      void main() {
        vUv = uv;
        #include <beginnormal_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        vec3 n = length(objectNormal) > 1e-5 ? normalize(objectNormal) : vec3(0.0);
        transformed += n * uOutlineWidth;
        #include <project_vertex>
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uAlphaTest;
      uniform float uHasMap;
      uniform sampler2D uMap;
      varying vec2 vUv;
      void main() {
        if (uHasMap > 0.5) {
          float texA = texture2D(uMap, vUv).a;
          if (texA < uAlphaTest) discard;
        }
        gl_FragColor = vec4(uColor, uOpacity);
      }
    `,
    side: THREE.BackSide,
    transparent: opacity < 0.99,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
}

function nodeHasEfExtraData(nif, b) {
  for (const ei of b.extraData || []) {
    const ed = nif.blocks[ei];
    if (ed && typeof ed.name === 'string' && /#EF/i.test(ed.name)) return true;
    if (ed && typeof ed.value === 'string' && /#EF|NOOUTLINE/i.test(ed.value)) return true;
  }
  return false;
}

/**
 * Instantiates a parsed NIF directly into Three.js objects in Gamebryo Z-up 1:1 coordinates.
 * @param {object} nif - Parsed NIF from parseNifBuffer()
 * @param {object} opts
 * @param {function} [opts.resolveTexUrl] - (texFileName) => full URL for external .dds
 * @param {object}   [opts.externalBones] - map of boneName -> THREE.Bone (for grafting set%03d.nif onto base skeleton!)
 * @param {boolean}  [opts.onlyLod0=true] - skip LOD1 / LOD2 subtrees
 * @param {string}   [opts.onlyPart=null] - if set ('body'|'leg'|'shoes'), only instantiate that LOD0 part mesh
 * @param {boolean}  [opts.enableOutline=false] - attach official Fiesta Pass1 cartoon outline (respecting NOOUTLINE / #EF)
 */
export async function buildNifObject(nif, {
  resolveTexUrl = null,
  externalBones = null,
  onlyLod0 = true,
  onlyPart = null,
  skipEmbeddedHead = false,
  keepEmbeddedNames = null,
  enableOutline = false,
} = {}) {
  const root = new THREE.Group();
  const boneByName = {};
  const meshes = [];
  const eyeBlinkObjs = [];
  const billboards = [];
  const updaters = [];
  const psysUpdaters = [];
  const pendingSkins = [];
  const texLoads = [];

  const embeddedTexCache = new Map();
  const keepSet = keepEmbeddedNames ? new Set(keepEmbeddedNames.map((s) => s.toLowerCase())) : null;

  function resolveSourceTexture(srcTex, nextHint, clampMode, assignFn, rawSrgb = false) {
    if (!srcTex) return;
    const texFileName = srcTex.fileName ? srcTex.fileName.replace(/\\/g, '/').split('/').pop() : '';
    const overrideUrl = resolveTexUrl ? resolveTexUrl(texFileName, nextHint, srcTex.useExternal ?? true) : null;
    if (overrideUrl) {
      texLoads.push(loadDdsTexture(overrideUrl).then((tex) => {
        if (tex) assignFn(applyTextureClampMode(tex, clampMode, rawSrgb));
      }));
    } else if (!srcTex.useExternal && srcTex.pixelData >= 0) {
      if (!embeddedTexCache.has(srcTex.pixelData)) {
        const pdBlock = nif.blocks[srcTex.pixelData];
        if (pdBlock && !pdBlock._cachedTex) {
          pdBlock._cachedTex = decodeNiPixelData(pdBlock);
        }
        embeddedTexCache.set(srcTex.pixelData, pdBlock?._cachedTex || null);
      }
      const tex = embeddedTexCache.get(srcTex.pixelData);
      if (tex) assignFn(applyTextureClampMode(tex, clampMode, rawSrgb));
    }
  }

  function registerTransformControllers(ctrlIdx, targetObj, phaseOffset = 0, particleLife = 0) {
    let cur = ctrlIdx;
    while (cur >= 0 && cur < nif.blocks.length) {
      const ctrl = nif.blocks[cur];
      if (!ctrl) break;
      if (ctrl.type === 'NiTransformController' && ctrl.interpolator >= 0) {
        const ip = nif.blocks[ctrl.interpolator];
        const td = ip && ip.data >= 0 ? nif.blocks[ip.data] : null;
        if (td) {
          updaters.push((elapsed) => {
            const t = wrapCtrlTime(ctrl, elapsed + phaseOffset, particleLife);
            evalNifVec3KeyGroup(td.translations, t, targetObj.position);
            evalNifQuatKeyGroup(td.rotations, t, targetObj.quaternion);
            const sc = evalNifFloatKeyGroup(td.scales, t);
            if (sc !== null && Number.isFinite(sc) && Math.abs(sc) < 1e6) {
              targetObj.scale.setScalar(sc);
            }
          });
        }
      }
      cur = ctrl.next ?? -1;
    }
  }

  function registerMaterialControllers(matProp, texProp, mat, phaseOffset = 0, particleLife = 0) {
    const vfxSlots = mat.userData?.vfxSlots || null;
    let cur = matProp?.controller ?? -1;
    while (cur >= 0 && cur < nif.blocks.length) {
      const ctrl = nif.blocks[cur];
      if (!ctrl) break;
      if (ctrl.type === 'NiAlphaController' && ctrl.interpolator >= 0) {
        const ip = nif.blocks[ctrl.interpolator];
        const fd = ip && ip.data >= 0 ? nif.blocks[ip.data] : null;
        if (fd?.floats?.keys?.length) {
          mat.transparent = true;
          updaters.push((elapsed) => {
            const v = evalNifFloatKeyGroup(fd.floats, wrapCtrlTime(ctrl, elapsed + phaseOffset, particleLife));
            if (v === null) return;
            const clamped = Math.max(0, Math.min(1, v));
            if (mat.uniforms?.uOpacity) mat.uniforms.uOpacity.value = clamped;
            else mat.opacity = clamped;
          });
        }
      } else if (ctrl.type === 'NiMaterialColorController' && ctrl.interpolator >= 0) {
        const ip = nif.blocks[ctrl.interpolator];
        const pd = ip && ip.data >= 0 ? nif.blocks[ip.data] : null;
        if (pd?.translations?.keys?.length) {
          const tmpC = new THREE.Vector3();
          updaters.push((elapsed) => {
            if (evalNifVec3KeyGroup(pd.translations, wrapCtrlTime(ctrl, elapsed + phaseOffset, particleLife), tmpC)) {
              const col = mat.uniforms?.uColor ? mat.uniforms.uColor.value : mat.color;
              if (col) {
                col.setRGB(
                  Math.max(0, Math.min(1, tmpC.x)),
                  Math.max(0, Math.min(1, tmpC.y)),
                  Math.max(0, Math.min(1, tmpC.z)),
                );
              }
            }
          });
        }
      }
      cur = ctrl.next ?? -1;
    }

    let tcur = texProp?.controller ?? -1;
    while (tcur >= 0 && tcur < nif.blocks.length) {
      const ctrl = nif.blocks[tcur];
      if (!ctrl) break;
      if (ctrl.type === 'NiTextureTransformController' && ctrl.interpolator >= 0) {
        const ip = nif.blocks[ctrl.interpolator];
        const fd = ip && ip.data >= 0 ? nif.blocks[ip.data] : null;
        if (fd?.floats?.keys?.length) {
          const op = ctrl.operation;
          const slotIdx = ctrl.texSlot ?? 0;
          if (vfxSlots && slotIdx >= 0 && slotIdx < vfxSlots.length) {
            const st = vfxSlots[slotIdx];
            const rotUniform = mat.uniforms[`uRt${slotIdx}`];
            updaters.push((elapsed) => {
              const v = evalNifFloatKeyGroup(fd.floats, wrapCtrlTime(ctrl, elapsed + phaseOffset, particleLife));
              if (v === null) return;
              if (op === 0) st.trans.x = v;
              else if (op === 1) st.trans.y = v;
              else if (op === 2 && rotUniform) rotUniform.value = v;
              else if (op === 3) st.scale.x = v;
              else if (op === 4) st.scale.y = v;
            });
          } else if (slotIdx === 0) {
            updaters.push((elapsed) => {
              if (!mat.map) return;
              const v = evalNifFloatKeyGroup(fd.floats, wrapCtrlTime(ctrl, elapsed + phaseOffset, particleLife));
              if (v === null) return;
              if (op === 0) mat.map.offset.x = v;
              else if (op === 1) mat.map.offset.y = v;
              else if (op === 2) mat.map.rotation = v;
              else if (op === 3) mat.map.repeat.x = v;
              else if (op === 4) mat.map.repeat.y = v;
            });
          }
        }
      }
      tcur = ctrl.next ?? -1;
    }
  }

  function getEmitterBirthRate(b) {
    let cur = b.controller ?? -1;
    while (cur >= 0 && cur < nif.blocks.length) {
      const ctrl = nif.blocks[cur];
      if (!ctrl) break;
      if (ctrl.type === 'NiPSysEmitterCtlr' && ctrl.interpolator >= 0) {
        const ip = nif.blocks[ctrl.interpolator];
        if (ip && Number.isFinite(ip.value) && ip.value > 0 && Math.abs(ip.value) < 1e4) {
          return ip.value;
        }
        const fd = ip && ip.data >= 0 ? nif.blocks[ip.data] : null;
        if (fd?.floats?.keys?.length) return Math.max(1, fd.floats.keys[0].v);
      }
      cur = ctrl.next ?? -1;
    }
    return 6;
  }

  function buildParticleGroup(b, parentObj, nextHint) {
    let srcTex = null;
    let clampMode = 3;
    let emissive = [1, 0.55, 0.2];
    let diffuse = [1, 1, 1];
    let alphaProp = null;
    for (const pi of b.properties || []) {
      const prop = nif.blocks[pi];
      if (!prop) continue;
      if (prop.type === 'NiTexturingProperty' && prop.baseTex?.source >= 0) {
        srcTex = nif.blocks[prop.baseTex.source];
        clampMode = prop.baseTex.clampMode ?? 3;
      } else if (prop.type === 'NiMaterialProperty') {
        emissive = prop.emissive;
        diffuse = prop.diffuse;
      } else if (prop.type === 'NiAlphaProperty') {
        alphaProp = prop;
      }
    }

    let boxEmit = null;
    let growFade = null;
    let colorMod = null;
    let meshUpd = null;
    let gravMod = null;
    let rotMod = null;
    for (const mi of b.modifiers || []) {
      const mod = nif.blocks[mi];
      if (!mod) continue;
      if (mod.type === 'NiPSysBoxEmitter' || mod.type === 'NiPSysSphereEmitter' || mod.type === 'NiPSysCylinderEmitter' || mod.type === 'NiPSysMeshEmitter') boxEmit = mod;
      else if (mod.type === 'NiPSysGrowFadeModifier') growFade = mod;
      else if (mod.type === 'NiPSysColorModifier' && mod.data >= 0) colorMod = nif.blocks[mod.data];
      else if (mod.type === 'NiPSysMeshUpdateModifier') meshUpd = mod;
      else if (mod.type === 'NiPSysGravityModifier') gravMod = mod;
      else if (mod.type === 'NiPSysRotationModifier') rotMod = mod;
    }

    const birthRate = getEmitterBirthRate(b);
    const pd = b.data >= 0 ? nif.blocks[b.data] : null;
    const maxCap = Math.max(4, Math.min(28, pd?.defaultPoolSize || pd?.numVertices || 24));

    // 1. NiMeshParticleSystem (e.g. _C_Cos_Eff_Fire_WC.nif Object01 flame column, Plane05 wisps, Plane06 streaks, Cylinder02)
    if (b.type === 'NiMeshParticleSystem' && meshUpd?.meshes?.length) {
      const tplIdx = meshUpd.meshes[0];
      const holder = new THREE.Group();
      holder.name = b.name || `mesh_psys_${b.index}`;
      applyNifTransform(holder, b);
      parentObj.add(holder);

      const life = Math.max(0.35, boxEmit?.life || 1.33);
      const baseRadius = Math.max(0.05, boxEmit?.radius || 1.0);
      const radVar = boxEmit?.radiusVar || 0;
      const spd = boxEmit?.speed || 0;
      const spdVar = boxEmit?.speedVar || 0;
      const hw = (boxEmit?.width || 0) * 0.5;
      const hh = (boxEmit?.height || 0) * 0.5;
      const hd = (boxEmit?.depth || 0) * 0.5;
      const count = Math.max(2, Math.min(maxCap, Math.round(birthRate * life)));

      for (let k = 0; k < count; k++) {
        const seed = b.index * 37 + k * 13;
        const phase = (k / count) * life;
        // Pass particleLife = life so CLAMP controllers respawn infinitely every `life` seconds!
        const inst = buildNode(tplIdx, holder, nextHint, phase, true, life);
        if (!inst) continue;

        const rScale = Math.max(0.1, baseRadius + (detRand(seed + 1) * 2 - 1) * radVar);
        inst.scale.multiplyScalar(rScale);
        if (rotMod) {
          inst.rotation.z = detRand(seed + 2) * Math.PI * 2;
        }
        const rx = (detRand(seed + 3) * 2 - 1) * hw;
        const ry = (detRand(seed + 4) * 2 - 1) * hh;
        const rz = (detRand(seed + 5) * 2 - 1) * hd;
        const pSpd = Math.max(0, spd + (detRand(seed + 6) * 2 - 1) * spdVar);

        if (hw > 0.05 || hh > 0.05 || pSpd > 0.05) {
          updaters.push((elapsed) => {
            const age = ((elapsed + phase) % life + life) % life;
            inst.position.set(rx, ry, rz + pSpd * age);
          });
        } else {
          inst.position.set(rx, ry, rz);
        }
      }
      return holder;
    }

    // 2. Sprite/Quad NiParticleSystem (e.g. SuperSpray01 world-space spiral trail, SuperSpray08 fireball cluster, SuperSpray03 core flash)
    const emitterMarker = new THREE.Group();
    emitterMarker.name = `${b.name || 'psys'}_emitter`;
    const emitNode = (boxEmit && boxEmit.emitterObj >= 0) ? nif.blocks[boxEmit.emitterObj] : null;
    if (emitNode && emitNode.translation && emitNode.name !== parentObj.name) {
      emitterMarker.position.set(emitNode.translation[0], emitNode.translation[1], emitNode.translation[2]);
    } else {
      applyNifTransform(emitterMarker, b);
    }
    parentObj.add(emitterMarker);

    const isWorldTrail = Boolean(b.worldSpace);
    const container = isWorldTrail ? new THREE.Group() : emitterMarker;
    if (isWorldTrail) {
      container.name = `${b.name || 'psys'}_world_trail`;
      root.add(container);
    }

    const dstBlend = alphaProp ? ((alphaProp.flags >> 5) & 0x0f) : 0;
    const isAdditive = !alphaProp || dstBlend === 0;
    const eLum = Math.max(emissive[0], emissive[1], emissive[2]);
    const baseColor = eLum > 0.1
      ? new THREE.Color(emissive[0], emissive[1], emissive[2])
      : new THREE.Color(diffuse[0], diffuse[1], diffuse[2]);

    const life = Math.max(0.25, boxEmit?.life || 0.9);
    const baseRadius = Math.max(1.0, boxEmit?.radius || 4.5);
    const radVar = boxEmit?.radiusVar || 0;
    const speed = boxEmit?.speed || 0;
    const speedVar = boxEmit?.speedVar || 0;
    const decl = boxEmit?.declination || 0;
    const declVar = boxEmit?.declVar || 0;
    const planar = boxEmit?.planar || 0;
    const planarVar = boxEmit?.planarVar || 0;
    const hw = (boxEmit?.width || 0.4) * 0.5;
    const hh = (boxEmit?.height || 0.4) * 0.5;
    const hd = (boxEmit?.depth || 0) * 0.5;
    const growT = growFade ? Math.max(0, growFade.growTime) : life * 0.15;
    const fadeT = growFade ? Math.max(0, growFade.fadeTime) : life * 0.35;
    const gx = gravMod ? gravMod.gravityAxis[0] * gravMod.strength : 0;
    const gy = gravMod ? gravMod.gravityAxis[1] * gravMod.strength : 0;
    const gz = gravMod ? gravMod.gravityAxis[2] * gravMod.strength : 0;

    const count = Math.max(4, Math.min(maxCap, Math.round(birthRate * life)));
    const quadGeo = getUnitQuadGeo();
    const particles = [];

    for (let k = 0; k < count; k++) {
      const seed = b.index * 53 + k * 19;
      const pMat = createD3dParticleBillboardMaterial({ color: baseColor, isAdditive });
      const pMesh = new THREE.Mesh(quadGeo, pMat);
      pMesh.frustumCulled = false;

      const th = decl + (detRand(seed + 1) * 2 - 1) * declVar;
      const ph = planar + (detRand(seed + 2) * 2 - 1) * planarVar;
      const sp = Math.max(0, speed + (detRand(seed + 3) * 2 - 1) * speedVar);
      const sinTh = Math.sin(th);
      const vx = sp * sinTh * Math.cos(ph);
      const vy = sp * sinTh * Math.sin(ph);
      const vz = sp * Math.cos(th);

      const ox = (detRand(seed + 4) * 2 - 1) * hw;
      const oy = (detRand(seed + 5) * 2 - 1) * hh;
      const oz = (detRand(seed + 6) * 2 - 1) * hd;
      const pRad = Math.max(0.8, baseRadius + (detRand(seed + 7) * 2 - 1) * radVar);
      const rot0 = rotMod ? detRand(seed + 8) * Math.PI * 2 : 0;
      const rotSpd = rotMod ? (detRand(seed + 9) * 2 - 1) * 2.4 : 0;

      // NiPSysData stores radius (half-width), so quad diameter = 2 * pRad!
      pMesh.scale.setScalar(pRad * 2.0);
      container.add(pMesh);
      particles.push({
        mesh: pMesh,
        mat: pMat,
        phase: (k / count) * life,
        prevAge: -1,
        spawnPos: new THREE.Vector3(),
        ox, oy, oz,
        vx, vy, vz,
        pRad,
        rot0,
        rotSpd,
      });
    }

    resolveSourceTexture(srcTex, nextHint, clampMode, (tex) => {
      for (const p of particles) {
        p.mat.uniforms.uMap.value = tex;
        p.mat.uniforms.uHasMap.value = 1;
      }
    }, true);

    const colorKeys = colorMod?.keys?.length ? colorMod.keys : null;
    const emitWorldTmp = new THREE.Vector3();
    const emitRootTmp = new THREE.Vector3();

    psysUpdaters.push((elapsed) => {
      if (isWorldTrail) {
        emitterMarker.getWorldPosition(emitWorldTmp);
        emitRootTmp.copy(emitWorldTmp);
        root.worldToLocal(emitRootTmp);
      }

      for (const p of particles) {
        const age = ((elapsed + p.phase) % life + life) % life;
        if (isWorldTrail && (p.prevAge < 0 || age < p.prevAge)) {
          p.spawnPos.copy(emitRootTmp);
        }
        p.prevAge = age;

        const halfT2 = 0.5 * age * age;
        p.mesh.position.set(
          p.spawnPos.x + p.ox + p.vx * age + gx * halfT2,
          p.spawnPos.y + p.oy + p.vy * age + gy * halfT2,
          p.spawnPos.z + p.oz + p.vz * age + gz * halfT2,
        );

        let cr = baseColor.r;
        let cg = baseColor.g;
        let cb = baseColor.b;
        let alpha = 1.0;

        if (colorKeys) {
          const firstK = colorKeys[0];
          const lastK = colorKeys[colorKeys.length - 1];
          // Normalize age over colorKeys range [0 .. lastK.t] (Gamebryo NiPSysColorModifier uses normalized 0..1 age!)
          const normAge = (lastK.t <= 1.01 && life > 0.01) ? (age / life) : age;
          if (normAge <= firstK.t) {
            [cr, cg, cb, alpha] = firstK.rgba;
          } else if (normAge >= lastK.t) {
            [cr, cg, cb, alpha] = lastK.rgba;
          } else {
            for (let i = 0; i < colorKeys.length - 1; i++) {
              if (normAge >= colorKeys[i].t && normAge <= colorKeys[i + 1].t) {
                const f = (normAge - colorKeys[i].t) / Math.max(1e-5, colorKeys[i + 1].t - colorKeys[i].t);
                const c0 = colorKeys[i].rgba;
                const c1 = colorKeys[i + 1].rgba;
                cr = c0[0] + (c1[0] - c0[0]) * f;
                cg = c0[1] + (c1[1] - c0[1]) * f;
                cb = c0[2] + (c1[2] - c0[2]) * f;
                alpha = c0[3] + (c1[3] - c0[3]) * f;
                break;
              }
            }
          }
        }

        let sizeScale = 1.0;
        if (growT > 1e-4 && age < growT) {
          const g = age / growT;
          sizeScale *= 0.35 + 0.65 * g;
        }
        if (fadeT > 1e-4 && age > life - fadeT && !colorKeys) {
          alpha *= Math.max(0, (life - age) / fadeT);
        }

        p.mat.uniforms.uColor.value.setRGB(cr, cg, cb);
        p.mat.uniforms.uOpacity.value = Math.max(0, Math.min(1, alpha));
        p.mat.uniforms.uRot.value = p.rot0 + p.rotSpd * age;
        p.mesh.scale.setScalar(p.pRad * 2.0 * sizeScale);
      }
    });

    return emitterMarker;
  }

  function buildNode(blockIdx, parentObj, partHint = '', phaseOffset = 0, ignoreAppCulled = false, particleLife = 0, noOutline = false) {
    if (blockIdx < 0 || blockIdx >= nif.blocks.length) return null;
    const b = nif.blocks[blockIdx];
    if (!b || !b.translation) return null;
    const name = b.name || '';
    const nextHint = /^(Body|Leg|Shoes|EyeShape|Face)/i.test(name) ? name.toLowerCase() : partHint;
    const isEyeNode = name === 'EyeShape' || nextHint === 'eyeshape';
    // Exact Fiesta.bin Find_EF_ExtraData @ 0x643540: skip outline on NOOUTLINE subtrees & #EF extra data nodes!
    const nextNoOutline = noOutline || /^NOOUTLINE$/i.test(name) || particleLife > 0 || nodeHasEfExtraData(nif, b);

    // Skip invisible 3DS Max bone visualization helpers, weapon trail planes, cameras/lights, and LOD1/LOD2
    if (b.type === 'NiCamera' || b.type === 'NiPointLight' || b.type === 'NiDirectionalLight' || b.type === 'NiAmbientLight' || b.type === 'NiSpotLight' || b.type === 'NiTextureEffect') return null;
    if ((b.type === 'NiTriShape' || b.type === 'NiTriStrips') && /^(Biped Object|Bone)/i.test(name)) return null;
    if (b.type === 'NiNode' && /^AfterImg/i.test(name)) return null;
    if (onlyLod0 && b.type === 'NiNode' && /^LOD[12]$/i.test(name)) return null;

    // In set200.nif (ChrBasicEquip), embedded #Face, #Hair*, and root EyeShape are hidden unless explicitly kept!
    if (skipEmbeddedHead && b.type === 'NiNode' && (/^#(Face|Hair)/i.test(name) || name === 'EyeShape')) {
      if (!keepSet || !keepSet.has(name.toLowerCase())) return null;
    }

    // Honor Gamebryo NiAVObject::APP_CULLED (flags & 1):
    // - EyeShape has flags=0x11 (culled at rest in Fiesta.bin, toggled visible ONLY during eye blinks!)
    // - VFX template subtrees (Group01..07) and unused #Face/#Hair meshes have flags & 1 !== 0
    if (!ignoreAppCulled && (b.flags & 1) !== 0 && !isEyeNode) {
      if (!keepSet || !keepSet.has(name.toLowerCase())) return null;
    }

    // Inside embedded #Face or #Hair nodes, keep only LOD00 (_00) child mesh when multiple LODs sit side by side
    if (onlyLod0 && b.type === 'NiNode' && /_(01|02|S01|S02)\s*$/i.test(name)) return null;

    if (onlyPart && b.type === 'NiNode' && /^(Body|Leg|Shoes)$/i.test(name) && name.toLowerCase() !== onlyPart) {
      return null;
    }

    if (b.type === 'NiParticleSystem' || b.type === 'NiMeshParticleSystem') {
      return buildParticleGroup(b, parentObj, nextHint);
    }

    let obj = null;

    if ((b.type === 'NiTriShape' || b.type === 'NiTriStrips') && b.data >= 0) {
      const gd = nif.blocks[b.data];
      if (!gd || !gd.vertices || !gd.triangles || gd.triangles.length < 3) return null;

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(gd.vertices.slice(), 3));
      if (gd.normals) geo.setAttribute('normal', new THREE.BufferAttribute(gd.normals.slice(), 3));
      if (gd.uvSets?.[0]) geo.setAttribute('uv', new THREE.BufferAttribute(gd.uvSets[0].slice(), 2));
      geo.setIndex(new THREE.BufferAttribute(gd.triangles.slice(), 1));
      if (!gd.normals) geo.computeVertexNormals();

      // Material & texture properties
      let srcTex = null;
      let texProp = null;
      let matProp = null;
      let diffuse = [1, 1, 1];
      let emissive = [0, 0, 0];
      let alpha = 1;
      let alphaProp = null;
      let vcolLightingMode = 1;
      for (const pi of b.properties || []) {
        const prop = nif.blocks[pi];
        if (!prop) continue;
        if (prop.type === 'NiTexturingProperty') {
          texProp = prop;
          if (prop.baseTex?.source >= 0) srcTex = nif.blocks[prop.baseTex.source];
        } else if (prop.type === 'NiMaterialProperty') {
          matProp = prop;
          diffuse = prop.diffuse;
          emissive = prop.emissive || [0, 0, 0];
          alpha = prop.alpha;
        } else if (prop.type === 'NiAlphaProperty') {
          alphaProp = prop;
        } else if (prop.type === 'NiVertexColorProperty') {
          vcolLightingMode = prop.lightingMode;
        }
      }

      const alphaBlend = alphaProp ? (alphaProp.flags & 1) !== 0 : false;
      const dstBlend = alphaProp ? ((alphaProp.flags >> 5) & 0x0f) : 7; // 0 = ONE (Additive!)
      const isAdditive = alphaBlend && dstBlend === 0;
      const alphaTestEnabled = alphaProp ? (alphaProp.flags & 0x200) !== 0 : false;
      const alphaThresh = alphaProp ? Math.max(0.05, alphaProp.threshold / 255) : 0;
      const isEyeOverlay = nextHint === 'eyeshape';
      const emissiveLum = Math.max(emissive[0], emissive[1], emissive[2]);
      const isUnlitVfx = !isEyeOverlay && (isAdditive || (alphaBlend && (emissiveLum > 0.25 || vcolLightingMode === 0)));

      const texFileName = srcTex?.fileName ? srcTex.fileName.replace(/\\/g, '/').split('/').pop() : '';
      const wantOutline = enableOutline
        && !nextNoOutline
        && !isUnlitVfx
        && !isEyeOverlay
        && alpha >= 0.5;
      let outlineMat = null;

      let mat;
      if (isUnlitVfx) {
        const vfxCol = emissiveLum > 0.12
          ? new THREE.Color(emissive[0], emissive[1], emissive[2])
          : new THREE.Color(diffuse[0], diffuse[1], diffuse[2]);
        const d0 = texProp?.slots?.[0] || texProp?.baseTex || null;
        const d1 = texProp?.slots?.[1] || null;
        const d2 = texProp?.slots?.[2] || null;
        const s0 = makeSlotUvState(d0);
        const s1 = makeSlotUvState(d1);
        const s2 = makeSlotUvState(d2);

        mat = createGamebryoMultiStageVfxMaterial({
          color: vfxCol,
          opacity: alpha,
          isAdditive,
          s0,
          s1,
          s2,
        });
        mat.name = texFileName || nextHint || name;

        if (d0 && d0.source >= 0) {
          resolveSourceTexture(nif.blocks[d0.source], nextHint, d0.clampMode ?? 3, (tex) => {
            mat.uniforms.uMap0.value = tex;
            mat.uniforms.uHas0.value = 1;
          }, true);
        }
        if (d1 && d1.source >= 0) {
          resolveSourceTexture(nif.blocks[d1.source], nextHint, d1.clampMode ?? 3, (tex) => {
            mat.uniforms.uMap1.value = tex;
            mat.uniforms.uHas1.value = 1;
          }, true);
        }
        if (d2 && d2.source >= 0) {
          resolveSourceTexture(nif.blocks[d2.source], nextHint, d2.clampMode ?? 3, (tex) => {
            mat.uniforms.uMap2.value = tex;
            mat.uniforms.uHas2.value = 1;
          }, true);
        }
      } else {
        const cutoff = (alphaTestEnabled || (alphaProp && !isEyeOverlay && !alphaBlend)) ? (alphaThresh || 0.15) : 0;
        mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(diffuse[0], diffuse[1], diffuse[2]),
          roughness: 0.78,
          metalness: 0.08,
          side: THREE.DoubleSide,
          transparent: alpha < 0.99 || isEyeOverlay || (alphaBlend && !alphaTestEnabled),
          opacity: alpha,
          ...(cutoff > 0 ? { alphaTest: cutoff } : {}),
          ...(isEyeOverlay ? { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false } : {}),
        });
        mat.name = texFileName || nextHint || name;

        if (wantOutline) {
          const localScale = (b.skin >= 0) ? 1.0 : Math.max(0.1, b.scale || 1.0);
          outlineMat = createFiestaOutlineMaterial({
            outlineWidth: FIESTA_OUTLINE_NIF_WIDTH / localScale,
            alphaTest: cutoff > 0 ? cutoff : 0.1,
            opacity: alpha,
          });
        }

        const baseClamp = texProp?.baseTex?.clampMode ?? 3;
        resolveSourceTexture(srcTex, nextHint, baseClamp, (tex) => {
          mat.map = tex;
          mat.needsUpdate = true;
          if (outlineMat) {
            outlineMat.uniforms.uMap.value = tex;
            outlineMat.uniforms.uHasMap.value = 1;
          }
        });
      }

      registerMaterialControllers(matProp, texProp, mat, phaseOffset, particleLife);

      let outlineMesh = null;
      if (b.skin >= 0) {
        const skinInst = nif.blocks[b.skin];
        const skinData = skinInst && skinInst.data >= 0 ? nif.blocks[skinInst.data] : null;
        if (skinInst && skinData && skinInst.bones.length === skinData.boneList.length) {
          const nv = gd.numVertices;
          const vJoints = new Uint16Array(nv * 4);
          const vWeights = new Float32Array(nv * 4);
          const vCount = new Uint8Array(nv);

          for (let bi = 0; bi < skinData.boneList.length; bi++) {
            for (const [vi, w] of skinData.boneList[bi].weights) {
              if (vi >= nv || w <= 0) continue;
              const c = vCount[vi];
              if (c < 4) {
                vJoints[vi * 4 + c] = bi;
                vWeights[vi * 4 + c] = w;
                vCount[vi] = c + 1;
              } else {
                let minK = 0;
                for (let k = 1; k < 4; k++) if (vWeights[vi * 4 + k] < vWeights[vi * 4 + minK]) minK = k;
                if (w > vWeights[vi * 4 + minK]) {
                  vJoints[vi * 4 + minK] = bi;
                  vWeights[vi * 4 + minK] = w;
                }
              }
            }
          }
          for (let vi = 0; vi < nv; vi++) {
            const sum = vWeights[vi * 4] + vWeights[vi * 4 + 1] + vWeights[vi * 4 + 2] + vWeights[vi * 4 + 3];
            if (sum > 1e-6) for (let k = 0; k < 4; k++) vWeights[vi * 4 + k] /= sum;
            else vWeights[vi * 4] = 1;
          }

          geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(vJoints, 4));
          geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(vWeights, 4));

          obj = new THREE.SkinnedMesh(geo, mat);
          obj.frustumCulled = false;
          if (outlineMat) {
            outlineMesh = new THREE.SkinnedMesh(geo, outlineMat);
            outlineMesh.name = `${name || nextHint || `mesh_${blockIdx}`}_outline`;
            outlineMesh.frustumCulled = false;
            outlineMesh.castShadow = false;
            outlineMesh.receiveShadow = false;
          }
          pendingSkins.push({ mesh: obj, outlineMesh, skinInst, skinData });
        } else {
          obj = new THREE.Mesh(geo, mat);
        }
      } else {
        obj = new THREE.Mesh(geo, mat);
      }

      obj.name = name || nextHint || `mesh_${blockIdx}`;
      obj.castShadow = !isUnlitVfx && !isEyeOverlay;
      obj.receiveShadow = !isUnlitVfx && !isEyeOverlay;
      obj.userData.nifPart = nextHint;
      obj.userData.nifTexFile = texFileName;
      if (!obj.isSkinnedMesh) {
        applyNifTransform(obj, b);
        if (b.controller >= 0) registerTransformControllers(b.controller, obj, phaseOffset, particleLife);
        if (outlineMat) {
          outlineMesh = new THREE.Mesh(geo, outlineMat);
          outlineMesh.name = `${obj.name}_outline`;
          outlineMesh.castShadow = false;
          outlineMesh.receiveShadow = false;
          obj.add(outlineMesh);
        }
      } else if (outlineMesh) {
        parentObj.add(outlineMesh);
      }
      if (outlineMesh) obj.userData.outlineMesh = outlineMesh;
      parentObj.add(obj);
      meshes.push(obj);
      return obj;
    }

    // Node / BillboardNode / Bone
    obj = externalBones ? new THREE.Group() : new THREE.Bone();
    obj.name = name || `node_${blockIdx}`;
    applyNifTransform(obj, b);
    if (name === 'EyeShape') {
      // Exact Fiesta.bin blink eyelid node (APP_CULLED = 0x11 at rest; flashed true only during blinks!)
      obj.visible = false;
      eyeBlinkObjs.push(obj);
    }
    if (b.type === 'NiBillboardNode') {
      billboards.push(obj);
    }
    if (b.controller >= 0) {
      registerTransformControllers(b.controller, obj, phaseOffset, particleLife);
    }
    parentObj.add(obj);
    if (name && !boneByName[name]) boneByName[name] = obj;

    if (b.children && b.children.length) {
      let childIds = b.children;
      if (b.type === 'NiLODNode') {
        let bestIdx = b.children.length - 1;
        const lodData = b.lodLevelData >= 0 ? nif.blocks[b.lodLevelData] : null;
        if (lodData?.levels?.length === b.children.length) {
          let minNear = Infinity;
          for (let k = 0; k < lodData.levels.length; k++) {
            if (lodData.levels[k][0] < minNear) { minNear = lodData.levels[k][0]; bestIdx = k; }
          }
        }
        childIds = [b.children[bestIdx]];
      }
      for (const ci of childIds) buildNode(ci, obj, nextHint, phaseOffset, ignoreAppCulled, particleLife, nextNoOutline);
    }
    return obj;
  }

  for (const rIdx of nif.roots) buildNode(rIdx, root, '');

  // Bind every SkinnedMesh (+ its Pass1 outline SkinnedMesh) using exact NIF NiSkinData boneInverses + Identity bindMatrix!
  const targetBones = externalBones || boneByName;
  for (const { mesh, outlineMesh, skinInst, skinData } of pendingSkins) {
    const bones = [];
    const inverses = [];
    for (let bi = 0; bi < skinInst.bones.length; bi++) {
      const srcBoneBlock = nif.blocks[skinInst.bones[bi]];
      const bName = srcBoneBlock?.name || '';
      const boneObj = targetBones[bName] || boneByName[bName];
      if (!boneObj) continue;
      const bd = skinData.boneList[bi];
      bones.push(boneObj);
      inverses.push(nifMat3ToThreeMatrix4(bd.rot, bd.trans, bd.scale));
    }
    if (bones.length) {
      const skel = new THREE.Skeleton(bones, inverses);
      const ident = new THREE.Matrix4();
      mesh.bind(skel, ident);
      if (outlineMesh) outlineMesh.bind(skel, ident);
    }
  }

  let elapsed = 0;
  const hasAnim = updaters.length > 0 || psysUpdaters.length > 0 || billboards.length > 0;
  const update = hasAnim ? (dt, camera = null) => {
    elapsed += dt;
    for (let i = 0; i < updaters.length; i++) updaters[i](elapsed);
    if (psysUpdaters.length > 0) {
      root.updateMatrixWorld(true);
      for (let i = 0; i < psysUpdaters.length; i++) psysUpdaters[i](elapsed);
    }
    if (camera && billboards.length > 0) {
      camera.getWorldPosition(_camWorld);
      for (let i = 0; i < billboards.length; i++) {
        billboards[i].lookAt(_camWorld);
      }
    }
  } : null;

  await Promise.all(texLoads);
  return { root, boneByName, meshes, eyeBlinkObjs, update };
}
