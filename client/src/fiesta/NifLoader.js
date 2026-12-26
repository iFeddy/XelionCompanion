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
  if (r.bool()) r.skip(36); // hasTexTransform
  return { source, clampMode, filterMode, uvSet };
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
        for (let t = 0; t < tc; t++) {
          if (!r.bool()) continue;
          const desc = readTexDesc(r);
          if (t === 0) baseTex = desc;
          if (t === 5) r.skip(24);
        }
        const nst = r.u32();
        for (let s = 0; s < nst; s++) if (r.bool()) { readTexDesc(r); r.u32(); }
        b = { ...b, ...base, applyMode, baseTex };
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
        const skipFloatGrp = () => {
          const n = r.u32();
          if (!n) return;
          const t = r.u32();
          r.skip(n * (t === 2 ? 16 : t === 3 ? 20 : 8));
        };
        const rn = r.u32();
        if (rn > 0) {
          const rt = r.u32();
          if (rt === 4) { skipFloatGrp(); skipFloatGrp(); skipFloatGrp(); }
          else r.skip(rn * (rt === 3 ? 32 : 20));
        }
        const tn = r.u32();
        if (tn > 0) {
          const tt = r.u32();
          r.skip(tn * (tt === 2 ? 40 : tt === 3 ? 28 : 16));
        }
        skipFloatGrp();
        break;
      }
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

/**
 * Instantiates a parsed NIF directly into Three.js objects in Gamebryo Z-up 1:1 coordinates.
 * @param {object} nif - Parsed NIF from parseNifBuffer()
 * @param {object} opts
 * @param {function} [opts.resolveTexUrl] - (texFileName) => full URL for external .dds
 * @param {object}   [opts.externalBones] - map of boneName -> THREE.Bone (for grafting set%03d.nif onto base skeleton!)
 * @param {boolean}  [opts.onlyLod0=true] - skip LOD1 / LOD2 subtrees
 * @param {string}   [opts.onlyPart=null] - if set ('body'|'leg'|'shoes'), only instantiate that LOD0 part mesh
 */
export async function buildNifObject(nif, {
  resolveTexUrl = null,
  externalBones = null,
  onlyLod0 = true,
  onlyPart = null,
  skipEmbeddedHead = false,
  keepEmbeddedNames = null,
} = {}) {
  const root = new THREE.Group();
  const boneByName = {};
  const meshes = [];
  const pendingSkins = [];
  const texLoads = [];

  const embeddedTexCache = new Map();
  const keepSet = keepEmbeddedNames ? new Set(keepEmbeddedNames.map((s) => s.toLowerCase())) : null;

  function buildNode(blockIdx, parentObj, partHint = '') {
    if (blockIdx < 0 || blockIdx >= nif.blocks.length) return null;
    const b = nif.blocks[blockIdx];
    if (!b || !b.translation) return null;
    const name = b.name || '';

    // Skip invisible 3DS Max bone visualization helpers, weapon trail planes, cameras/lights, and LOD1/LOD2
    if (b.type === 'NiCamera' || b.type === 'NiPointLight' || b.type === 'NiDirectionalLight' || b.type === 'NiAmbientLight' || b.type === 'NiSpotLight' || b.type === 'NiTextureEffect') return null;
    if ((b.type === 'NiTriShape' || b.type === 'NiTriStrips') && /^(Biped Object|Bone)/i.test(name)) return null;
    if (b.type === 'NiNode' && /^AfterImg/i.test(name)) return null;
    if (onlyLod0 && b.type === 'NiNode' && /^LOD[12]$/i.test(name)) return null;

    // In set200.nif (ChrBasicEquip), embedded #Face, #Hair*, and root EyeShape are hidden unless explicitly kept!
    if (skipEmbeddedHead && b.type === 'NiNode' && (/^#(Face|Hair)/i.test(name) || name === 'EyeShape')) {
      if (!keepSet || !keepSet.has(name.toLowerCase())) return null;
    }

    // Inside embedded #Face or #Hair nodes, keep only LOD00 (_00) child mesh when multiple LODs sit side by side
    if (onlyLod0 && b.type === 'NiNode' && /_(01|02|S01|S02)\s*$/i.test(name)) return null;

    const nextHint = /^(Body|Leg|Shoes|EyeShape|Face)/i.test(name) ? name.toLowerCase() : partHint;
    if (onlyPart && b.type === 'NiNode' && /^(Body|Leg|Shoes)$/i.test(name) && name.toLowerCase() !== onlyPart) {
      return null;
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
      let diffuse = [1, 1, 1];
      let alpha = 1;
      let alphaProp = null;
      for (const pi of b.properties || []) {
        const prop = nif.blocks[pi];
        if (!prop) continue;
        if (prop.type === 'NiTexturingProperty' && prop.baseTex?.source >= 0) {
          srcTex = nif.blocks[prop.baseTex.source];
        } else if (prop.type === 'NiMaterialProperty') {
          diffuse = prop.diffuse;
          alpha = prop.alpha;
        } else if (prop.type === 'NiAlphaProperty') {
          alphaProp = prop;
        }
      }

      const alphaBlend = alphaProp ? (alphaProp.flags & 1) !== 0 : false;
      const alphaTestEnabled = alphaProp ? (alphaProp.flags & 0x200) !== 0 : false;
      const alphaThresh = alphaProp ? Math.max(0.05, alphaProp.threshold / 255) : 0;
      const isEyeOverlay = nextHint === 'eyeshape';

      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(diffuse[0], diffuse[1], diffuse[2]),
        roughness: 0.78,
        metalness: 0.08,
        side: THREE.DoubleSide,
        transparent: alpha < 0.99 || isEyeOverlay || (alphaBlend && !alphaTestEnabled),
        opacity: alpha,
        ...(alphaTestEnabled || (alphaProp && !isEyeOverlay) ? { alphaTest: alphaThresh || 0.15 } : {}),
        ...(isEyeOverlay ? { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false } : {}),
      });

      const texFileName = srcTex?.fileName ? srcTex.fileName.replace(/\\/g, '/').split('/').pop() : '';
      mat.name = texFileName || nextHint || name;

      // External override URL takes priority over embedded NiPixelData (e.g. FaceTexture, EyeShape, Costume DDS)
      const overrideUrl = resolveTexUrl ? resolveTexUrl(texFileName, nextHint, srcTex?.useExternal ?? true) : null;
      if (overrideUrl) {
        texLoads.push(loadDdsTexture(overrideUrl).then((tex) => {
          if (tex) { mat.map = tex; mat.needsUpdate = true; }
        }));
      } else if (srcTex && !srcTex.useExternal && srcTex.pixelData >= 0) {
        if (!embeddedTexCache.has(srcTex.pixelData)) {
          embeddedTexCache.set(srcTex.pixelData, decodeNiPixelData(nif.blocks[srcTex.pixelData]));
        }
        const tex = embeddedTexCache.get(srcTex.pixelData);
        if (tex) { mat.map = tex; mat.needsUpdate = true; }
      }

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
          pendingSkins.push({ mesh: obj, skinInst, skinData });
        } else {
          obj = new THREE.Mesh(geo, mat);
        }
      } else {
        obj = new THREE.Mesh(geo, mat);
      }

      obj.name = name || nextHint || `mesh_${blockIdx}`;
      obj.castShadow = true;
      obj.receiveShadow = true;
      obj.userData.nifPart = nextHint;
      obj.userData.nifTexFile = texFileName;
      // For skinned meshes, vertices are transformed via bone.matrixWorld * Mb * v with Identity bindMatrix
      if (!obj.isSkinnedMesh) applyNifTransform(obj, b);
      parentObj.add(obj);
      meshes.push(obj);
      return obj;
    }

    // Node / Bone
    obj = externalBones ? new THREE.Group() : new THREE.Bone();
    obj.name = name || `node_${blockIdx}`;
    applyNifTransform(obj, b);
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
      for (const ci of childIds) buildNode(ci, obj, nextHint);
    }
    return obj;
  }

  for (const rIdx of nif.roots) buildNode(rIdx, root, '');

  // Bind every SkinnedMesh using exact NIF NiSkinData boneInverses + Identity bindMatrix!
  // In Three.js AttachedBindMode: worldPos = bone.matrixWorld * boneInverse * Identity * v
  const targetBones = externalBones || boneByName;
  for (const { mesh, skinInst, skinData } of pendingSkins) {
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
      mesh.bind(skel, new THREE.Matrix4());
    }
  }

  await Promise.all(texLoads);
  return { root, boneByName, meshes };
}
