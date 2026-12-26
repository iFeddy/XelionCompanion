#!/usr/bin/env node
// Pure Node.js Gamebryo 20.0.0.4 (.nif) -> glTF 2.0 Binary (.glb) converter for Fiesta Online / XelionCore.
// Supports NiNode, NiLODNode, NiTriShape/Data, NiTriStrips/Data, NiSkinInstance/Data/Partition,
// NiTexturingProperty, NiSourceTexture (+ external .dds -> PNG embedding via server/src/dds.js).
import fs from 'node:fs';
import path from 'node:path';
import { decodeDDS, encodePNG } from '../server/src/dds.js';

class Reader {
  constructor(buf, off = 0) {
    this.buf = buf;
    this.off = off;
  }
  u8() { const v = this.buf.readUInt8(this.off); this.off += 1; return v; }
  u16() { const v = this.buf.readUInt16LE(this.off); this.off += 2; return v; }
  i32() { const v = this.buf.readInt32LE(this.off); this.off += 4; return v; }
  u32() { const v = this.buf.readUInt32LE(this.off); this.off += 4; return v; }
  f32() { const v = this.buf.readFloatLE(this.off); this.off += 4; return v; }
  bool() { return this.u8() !== 0; }
  bytes(n) { const s = this.buf.subarray(this.off, this.off + n); this.off += n; return s; }
  skip(n) { this.off += n; }
  str() {
    const n = this.u32();
    const s = this.buf.toString('latin1', this.off, this.off + n);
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
  const name = r.str();
  const extraData = r.refs();
  const controller = r.i32();
  return { name, extraData, controller };
}

function readNiAVObject(r) {
  const base = readNiObjectNET(r);
  const flags = r.u16();
  const translation = r.vec3();
  const rotation = r.mat3(); // row-major 3x3
  const scale = r.f32();
  const properties = r.refs();
  const collision = r.i32();
  return { ...base, flags, translation, rotation, scale, properties, collision };
}

function readTexDesc(r) {
  const source = r.i32();
  const clampMode = r.u32();
  const filterMode = r.u32();
  const uvSet = r.u32();
  const hasTexTransform = r.bool();
  if (hasTexTransform) r.skip(4 * 9); // translation(2), tiling(2), wRot(1), type(4), offset(2) -> 2+2+1+1+2 = 8 floats + 1 u32 = 36 bytes
  return { source, clampMode, filterMode, uvSet };
}

function readNiGeometryData(r) {
  r.i32(); // unknownInt / groupId in 20.0.0.4
  const numVertices = r.u16();
  r.u8(); // keepFlags
  r.u8(); // compressFlags
  const hasVertices = r.bool();
  let vertices = null;
  if (hasVertices) {
    vertices = new Float32Array(numVertices * 3);
    for (let i = 0; i < numVertices * 3; i++) vertices[i] = r.f32();
  }
  const numUvSets = r.u16();
  const hasNormals = r.bool();
  let normals = null;
  if (hasNormals) {
    normals = new Float32Array(numVertices * 3);
    for (let i = 0; i < numVertices * 3; i++) normals[i] = r.f32();
  }
  const tspaceFlag = (numUvSets & 0xf000) !== 0;
  if (hasNormals && tspaceFlag) {
    r.skip(numVertices * 24); // binormals + tangents
  }
  r.vec3(); // center
  r.f32();  // radius
  const hasVertexColors = r.bool();
  let colors = null;
  if (hasVertexColors) {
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
  r.u16(); // consistencyFlags
  r.i32(); // additionalData
  return { numVertices, vertices, normals, colors, uvSets };
}

function readNiTimeController(r) {
  const next = r.i32();
  const flags = r.u16();
  const freq = r.f32();
  const phase = r.f32();
  const start = r.f32();
  const stop = r.f32();
  const target = r.i32();
  return { next, flags, freq, phase, start, stop, target };
}

export function parseNIF(filePath) {
  const buf = fs.readFileSync(filePath);
  const nl = buf.indexOf(0x0a);
  const r = new Reader(buf, nl + 1);

  const version = r.u32();
  const endian = r.u8();
  const userVersion = r.u32();
  const numBlocks = r.u32();
  const numTypes = r.u16();
  const typeNames = [];
  for (let i = 0; i < numTypes; i++) typeNames.push(r.str());
  const blockTypes = [];
  for (let i = 0; i < numBlocks; i++) blockTypes.push(typeNames[r.u16()]);
  // Gamebryo 20.0.0.4 header tail: numGroups (u32) + groups[numGroups] (u32)
  const numGroups = r.u32();
  for (let i = 0; i < numGroups; i++) r.u32();

  const blocks = new Array(numBlocks);

  for (let i = 0; i < numBlocks; i++) {
    const type = blockTypes[i];
    const startOff = r.off;
    let b = { type, index: i };

    switch (type) {
      case 'NiNode': {
        b = { ...b, ...readNiAVObject(r), children: r.refs(), effects: r.refs() };
        break;
      }
      case 'NiLODNode': {
        b = { ...b, ...readNiAVObject(r), children: r.refs(), effects: r.refs(), switchFlags: r.u16(), initialIndex: r.u32(), lodLevelData: r.i32() };
        break;
      }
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
        const hasShader = r.bool();
        if (hasShader) { r.str(); r.i32(); }
        b = { ...b, ...av, data, skin };
        break;
      }
      case 'NiTriShapeData': {
        const gd = readNiGeometryData(r);
        const numTris = r.u16();
        const numTriPoints = r.u32();
        const hasTris = r.bool();
        const triangles = hasTris ? new Uint16Array(numTris * 3) : new Uint16Array(0);
        if (hasTris) {
          for (let k = 0; k < numTris * 3; k++) triangles[k] = r.u16();
        }
        const numMatchGroups = r.u16();
        for (let m = 0; m < numMatchGroups; m++) {
          const cnt = r.u16();
          r.skip(cnt * 2);
        }
        b = { ...b, ...gd, triangles, numTriPoints };
        break;
      }
      case 'NiTriStripsData': {
        const gd = readNiGeometryData(r);
        const numTris = r.u16();
        const numStrips = r.u16();
        const stripLengths = new Uint16Array(numStrips);
        for (let k = 0; k < numStrips; k++) stripLengths[k] = r.u16();
        const hasPoints = r.bool();
        const tris = [];
        if (hasPoints) {
          for (let s = 0; s < numStrips; s++) {
            const len = stripLengths[s];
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
        b = { ...b, ...gd, triangles: new Uint16Array(tris), numTris };
        break;
      }
      case 'NiSkinInstance': {
        const data = r.i32();
        const skinPartition = r.i32();
        const skeletonRoot = r.i32();
        const bones = r.refs();
        b = { ...b, data, skinPartition, skeletonRoot, bones };
        break;
      }
      case 'NiSkinData': {
        const skinTransform = { rot: r.mat3(), trans: r.vec3(), scale: r.f32() };
        const numBones = r.u32();
        const hasVertexWeights = r.bool();
        const boneList = [];
        for (let k = 0; k < numBones; k++) {
          const rot = r.mat3();
          const trans = r.vec3();
          const scale = r.f32();
          const bCenter = r.vec3();
          const bRadius = r.f32();
          const numVerts = r.u16();
          const weights = [];
          if (hasVertexWeights) {
            for (let v = 0; v < numVerts; v++) {
              weights.push([r.u16(), r.f32()]);
            }
          }
          boneList.push({ rot, trans, scale, bCenter, bRadius, weights });
        }
        b = { ...b, skinTransform, boneList };
        break;
      }
      case 'NiSkinPartition': {
        const numParts = r.u32();
        for (let p = 0; p < numParts; p++) {
          const numVerts = r.u16();
          const numTris = r.u16();
          const numBones = r.u16();
          const numStrips = r.u16();
          const numWeightsPerVert = r.u16();
          r.skip(numBones * 2); // bones
          const hasVMap = r.bool();
          if (hasVMap) r.skip(numVerts * 2);
          const hasVW = r.bool();
          if (hasVW) r.skip(numVerts * numWeightsPerVert * 4);
          const stripLens = [];
          for (let s = 0; s < numStrips; s++) stripLens.push(r.u16());
          const hasFaces = r.bool();
          if (hasFaces) {
            if (numStrips > 0) {
              for (const sl of stripLens) r.skip(sl * 2);
            } else {
              r.skip(numTris * 6);
            }
          }
          const hasBoneIndices = r.bool();
          if (hasBoneIndices) r.skip(numVerts * numWeightsPerVert);
        }
        break;
      }
      case 'NiStringExtraData': {
        b = { ...b, name: r.str(), value: r.str() };
        break;
      }
      case 'NiTextKeyExtraData': {
        const name = r.str();
        const n = r.u32();
        for (let k = 0; k < n; k++) { r.f32(); r.str(); }
        b = { ...b, name };
        break;
      }
      case 'NiMaterialProperty': {
        const base = readNiObjectNET(r);
        const ambient = r.vec3();
        const diffuse = r.vec3();
        const specular = r.vec3();
        const emissive = r.vec3();
        const glossiness = r.f32();
        const alpha = r.f32();
        b = { ...b, ...base, ambient, diffuse, specular, emissive, glossiness, alpha };
        break;
      }
      case 'NiTexturingProperty': {
        const base = readNiObjectNET(r);
        const applyMode = r.u32();
        const textureCount = r.u32();
        let baseTex = null;
        for (let t = 0; t < textureCount; t++) {
          const hasTex = r.bool();
          if (!hasTex) continue;
          const desc = readTexDesc(r);
          if (t === 0) baseTex = desc;
          if (t === 5) r.skip(4 * 6); // bump map lumaScale, lumaOffset, mat(4)
        }
        const numShaderTex = r.u32();
        for (let s = 0; s < numShaderTex; s++) {
          const isUsed = r.bool();
          if (isUsed) { readTexDesc(r); r.u32(); }
        }
        b = { ...b, ...base, applyMode, baseTex };
        break;
      }
      case 'NiSourceTexture': {
        const base = readNiObjectNET(r);
        const useExternal = r.bool();
        let fileName = '';
        let pixelData = -1;
        if (useExternal) {
          fileName = r.str();
          r.i32(); // unknownLink
        } else {
          fileName = r.str();
          pixelData = r.i32();
        }
        r.u32(); // pixelLayout
        r.u32(); // useMipmaps
        r.u32(); // alphaFormat
        r.u8();  // isStatic
        r.bool(); // directRender (20.0.0.4)
        b = { ...b, ...base, useExternal, fileName, pixelData };
        break;
      }
      case 'NiPixelData': {
        const pixelFormat = r.u32();
        const bpp = r.u8();
        r.i32();    // rendererHint
        r.u32();    // extraData
        r.u8();     // flags
        r.u32();    // tiling
        r.skip(40); // 4 x ChannelData (10 bytes each in 20.0.0.4)
        const palette = r.i32();
        const numMipmaps = r.u32();
        r.u32();    // bytesPerPixel
        const mips = [];
        for (let m = 0; m < numMipmaps; m++) {
          mips.push({ w: r.u32(), h: r.u32(), off: r.u32() });
        }
        const numPixels = r.u32();
        const numFaces = r.u32();
        const raw = r.bytes(numPixels * Math.max(1, numFaces));
        b = { ...b, pixelFormat, bpp, palette, mips, raw };
        break;
      }
      case 'NiZBufferProperty': {
        b = { ...b, ...readNiObjectNET(r), flags: r.u16(), func: r.u32() };
        break;
      }
      case 'NiVertexColorProperty': {
        b = { ...b, ...readNiObjectNET(r), flags: r.u16(), vertexMode: r.u32(), lightingMode: r.u32() };
        break;
      }
      case 'NiAlphaProperty': {
        b = { ...b, ...readNiObjectNET(r), flags: r.u16(), threshold: r.u8() };
        break;
      }
      case 'NiStencilProperty': {
        b = { ...b, ...readNiObjectNET(r), enabled: r.u8(), func: r.u32(), ref: r.u32(), mask: r.u32(), fail: r.u32(), zfail: r.u32(), pass: r.u32(), drawMode: r.u32() };
        break;
      }
      case 'NiTransformController': {
        const tc = readNiTimeController(r);
        const interpolator = r.i32();
        b = { ...b, ...tc, interpolator };
        break;
      }
      case 'NiMultiTargetTransformController': {
        const tc = readNiTimeController(r);
        const numExtra = r.u16();
        r.skip(numExtra * 4);
        b = { ...b, ...tc };
        break;
      }
      case 'NiBoneLODController': {
        const tc = readNiTimeController(r);
        r.u32(); // lod
        r.u32(); // numLods
        const numNodeGroups = r.u32();
        for (let g = 0; g < numNodeGroups; g++) r.refs();
        const numShapeGroups = r.u32();
        for (let g = 0; g < numShapeGroups; g++) {
          const n = r.u32();
          r.skip(n * 8); // SkinInfo: shape (i32) + skinInstance (i32)
        }
        r.refs(); // shapeGroups2
        b = { ...b, ...tc };
        break;
      }
      case 'NiCollisionData': {
        r.i32(); // target
        r.u32(); // propagationMode
        r.u32(); // collisionMode
        const useABV = r.bool();
        if (useABV) {
          const bvType = r.u32();
          if (bvType === 0) r.skip(16); // sphere
          else if (bvType === 1) r.skip(12 + 36 + 12); // box
          else if (bvType === 2) r.skip(12 + 12 + 8); // capsule
          else if (bvType === 5) r.skip(16); // halfspace
        }
        break;
      }
      case 'NiAmbientLight': {
        const av = readNiAVObject(r);
        const affected = r.refs();
        r.f32(); // dimmer
        r.vec3(); r.vec3(); r.vec3(); // amb, diff, spec
        b = { ...b, ...av, affected };
        break;
      }
      case 'NiDirectionalLight': {
        const av = readNiAVObject(r);
        const affected = r.refs();
        r.f32(); // dimmer
        r.vec3(); r.vec3(); r.vec3();
        b = { ...b, ...av, affected };
        break;
      }
      default:
        throw new Error(`Unsupported NIF block type "${type}" at block ${i} (offset ${startOff}) in ${filePath}`);
    }
    blocks[i] = b;
    if (process.env.NIF_DEBUG) console.log(`  [${i}] ${type} ${startOff}..${r.off} (${b.name || b.fileName || ''})`);
  }

  const numRoots = r.u32();
  const roots = [];
  for (let i = 0; i < numRoots; i++) roots.push(r.i32());

  return { version, endian, userVersion, blocks, roots, bytesLeft: buf.length - r.off };
}

// Convert 3x3 row-major rotation matrix to unit quaternion [x, y, z, w]
function mat3ToQuat(m) {
  const m00 = m[0], m01 = m[1], m02 = m[2];
  const m10 = m[3], m11 = m[4], m12 = m[5];
  const m20 = m[6], m21 = m[7], m22 = m[8];
  const tr = m00 + m11 + m22;
  let x, y, z, w;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1.0) * 2;
    w = 0.25 * s;
    x = (m21 - m12) / s;
    y = (m02 - m20) / s;
    z = (m10 - m01) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1.0 + m00 - m11 - m22) * 2;
    w = (m21 - m12) / s;
    x = 0.25 * s;
    y = (m01 + m10) / s;
    z = (m02 + m20) / s;
  } else if (m11 > m22) {
    const s = Math.sqrt(1.0 + m11 - m00 - m22) * 2;
    w = (m02 - m20) / s;
    x = (m01 + m10) / s;
    y = 0.25 * s;
    z = (m12 + m21) / s;
  } else {
    const s = Math.sqrt(1.0 + m22 - m00 - m11) * 2;
    w = (m10 - m01) / s;
    x = (m02 + m20) / s;
    y = (m12 + m21) / s;
    z = 0.25 * s;
  }
  const len = Math.hypot(x, y, z, w) || 1;
  return [x / len, y / len, z / len, w / len];
}

function findTextureFile(texName, searchDirs) {
  if (!texName) return null;
  const base = path.basename(texName.replace(/\\/g, '/')).toLowerCase();
  for (const dir of searchDirs) {
    if (!fs.existsSync(dir)) continue;
    const hit = fs.readdirSync(dir).find((e) => e.toLowerCase() === base);
    if (hit) return path.join(dir, hit);
  }
  return null;
}

export function convertNifToGlb(nifPath, outGlbPath, { searchDirs = [], scale = 0.025 } = {}) {
  const nif = parseNIF(nifPath);
  const dirs = [path.dirname(nifPath), ...searchDirs];

  const binChunks = [];
  let binLen = 0;
  function pushBin(buf) {
    const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
    const pad = (4 - (b.length % 4)) % 4;
    const off = binLen;
    binChunks.push(b);
    if (pad) binChunks.push(Buffer.alloc(pad));
    binLen += b.length + pad;
    return { byteOffset: off, byteLength: b.length };
  }

  const bufferViews = [];
  const accessors = [];
  const images = [];
  const textures = [];
  const materials = [];
  const meshes = [];
  const skins = [];
  const nodes = [];

  const texCache = new Map();
  function addPngImage(pngBuf, name) {
    const bv = pushBin(pngBuf);
    const bvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: bv.byteOffset, byteLength: bv.byteLength });
    const imgIdx = images.length;
    images.push({ bufferView: bvIdx, mimeType: 'image/png', name });
    const texIdx = textures.length;
    textures.push({ source: imgIdx });
    return texIdx;
  }

  function decodeEmbeddedPixelData(pd, name) {
    if (!pd || !pd.mips || !pd.mips.length || !pd.raw) return -1;
    const { w, h } = pd.mips[0];
    // Build a synthetic 128-byte DDS header for DXT1 (4), DXT3 (5), DXT5 (6) or raw RGBA (1) / RGB (0)
    try {
      if (pd.pixelFormat === 4 || pd.pixelFormat === 5 || pd.pixelFormat === 6) {
        const fourcc = pd.pixelFormat === 4 ? 'DXT1' : pd.pixelFormat === 5 ? 'DXT3' : 'DXT5';
        const hdr = Buffer.alloc(128);
        hdr.write('DDS ', 0, 4, 'ascii');
        hdr.writeUInt32LE(124, 4);
        hdr.writeUInt32LE(h, 12);
        hdr.writeUInt32LE(w, 16);
        hdr.writeUInt32LE(0x4, 80); // DDPF_FOURCC
        hdr.write(fourcc, 84, 4, 'ascii');
        const dds = decodeDDS(Buffer.concat([hdr, pd.raw]));
        return addPngImage(encodePNG(dds.width, dds.height, dds.rgba), name || 'embedded.png');
      }
      if (pd.pixelFormat === 1 && pd.raw.length >= w * h * 4) {
        return addPngImage(encodePNG(w, h, pd.raw.subarray(0, w * h * 4)), name || 'embedded.png');
      }
      if (pd.pixelFormat === 0 && pd.raw.length >= w * h * 3) {
        const rgba = new Uint8Array(w * h * 4);
        for (let i = 0; i < w * h; i++) {
          rgba[i * 4] = pd.raw[i * 3];
          rgba[i * 4 + 1] = pd.raw[i * 3 + 1];
          rgba[i * 4 + 2] = pd.raw[i * 3 + 2];
          rgba[i * 4 + 3] = 255;
        }
        return addPngImage(encodePNG(w, h, rgba), name || 'embedded.png');
      }
    } catch (err) {
      console.warn(`[nif2glb] Embedded NiPixelData decode failed for ${name}:`, err.message);
    }
    return -1;
  }

  function getTextureIndex(srcBlock) {
    if (!srcBlock) return -1;
    const texName = srcBlock.fileName || '';
    const key = srcBlock.useExternal ? texName.toLowerCase() : `embedded:${srcBlock.index}`;
    if (key && texCache.has(key)) return texCache.get(key);

    let texIdx = -1;
    if (!srcBlock.useExternal && srcBlock.pixelData >= 0) {
      texIdx = decodeEmbeddedPixelData(nif.blocks[srcBlock.pixelData], path.basename(texName || `tex_${srcBlock.index}`));
    }
    if (texIdx < 0 && texName) {
      const file = findTextureFile(texName, dirs);
      if (file) {
        try {
          const dds = decodeDDS(fs.readFileSync(file));
          texIdx = addPngImage(encodePNG(dds.width, dds.height, dds.rgba), path.basename(file));
        } catch (err) {
          console.warn(`[nif2glb] Texture decode failed for ${file}:`, err.message);
        }
      }
    }
    if (texIdx >= 0 && key) texCache.set(key, texIdx);
    return texIdx;
  }

  function addAccessor(typedArr, type, componentType, target) {
    const bv = pushBin(typedArr);
    const bvIdx = bufferViews.length;
    bufferViews.push({ buffer: 0, byteOffset: bv.byteOffset, byteLength: bv.byteLength, ...(target ? { target } : {}) });
    const compPerElem = type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : type === 'VEC3' ? 3 : type === 'VEC4' ? 4 : 16;
    const count = typedArr.length / compPerElem;
    const acc = { bufferView: bvIdx, componentType, count, type };
    if (type === 'VEC3') {
      const min = [Infinity, Infinity, Infinity];
      const max = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < typedArr.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          if (typedArr[i + k] < min[k]) min[k] = typedArr[i + k];
          if (typedArr[i + k] > max[k]) max[k] = typedArr[i + k];
        }
      }
      acc.min = min;
      acc.max = max;
    }
    const idx = accessors.length;
    accessors.push(acc);
    return idx;
  }

  const blockToNode = new Map();
  const pendingSkins = [];
  const seenSkinnedTex = new Set();

  function buildNode(blockIdx) {
    if (blockIdx < 0 || blockIdx >= nif.blocks.length) return -1;
    if (blockToNode.has(blockIdx)) return blockToNode.get(blockIdx);
    const b = nif.blocks[blockIdx];
    if (!b || !b.translation) return -1;

    // Skip 3DS Max invisible bone/biped helper meshes & weapon trail planes
    const bName = b.name || '';
    if ((b.type === 'NiTriShape' || b.type === 'NiTriStrips') && (/^(Biped Object|Bone)/i.test(bName))) {
      return -1;
    }
    if (b.type === 'NiNode' && /^AfterImg/i.test(bName)) {
      return -1;
    }

    const nodeIdx = nodes.length;
    blockToNode.set(blockIdx, nodeIdx);
    const node = {
      name: bName || `${b.type}_${blockIdx}`,
      translation: b.translation,
      rotation: mat3ToQuat(b.rotation),
      scale: [b.scale, b.scale, b.scale],
    };
    nodes.push(node);

    // Geometry node
    if ((b.type === 'NiTriShape' || b.type === 'NiTriStrips') && b.data >= 0) {
      const gd = nif.blocks[b.data];
      if (gd && gd.vertices && gd.triangles && gd.triangles.length >= 3) {
        let srcTexBlock = null;
        let texFile = null;
        let diffuse = [1, 1, 1];
        let alpha = 1;
        let alphaTest = false;
        for (const pi of b.properties || []) {
          const prop = nif.blocks[pi];
          if (!prop) continue;
          if (prop.type === 'NiTexturingProperty' && prop.baseTex && prop.baseTex.source >= 0) {
            srcTexBlock = nif.blocks[prop.baseTex.source];
            if (srcTexBlock && srcTexBlock.fileName) texFile = srcTexBlock.fileName;
          } else if (prop.type === 'NiMaterialProperty') {
            diffuse = prop.diffuse;
            alpha = prop.alpha;
          } else if (prop.type === 'NiAlphaProperty') {
            alphaTest = true;
          }
        }

        // For character NIFs with LOD0/LOD1/LOD2 skinned duplicates of Body/Legs/Shoes, keep only LOD0 (first)
        const texKey = texFile ? path.basename(texFile.replace(/\\/g, '/')).toLowerCase() : '';
        const isDuplicateLod = b.skin >= 0 && texKey && seenSkinnedTex.has(texKey);
        if (b.skin >= 0 && texKey) seenSkinnedTex.add(texKey);

        if (!isDuplicateLod) {
          const texIdx = getTextureIndex(srcTexBlock);
          const matIdx = materials.length;
          const matName = texFile ? path.basename(texFile.replace(/\\/g, '/')) : (bName || `mat_${matIdx}`);
          const mat = {
            name: matName,
            doubleSided: true,
            pbrMetallicRoughness: {
              baseColorFactor: [diffuse[0], diffuse[1], diffuse[2], alpha],
              metallicFactor: 0.05,
              roughnessFactor: 0.85,
              ...(texIdx >= 0 ? { baseColorTexture: { index: texIdx } } : {}),
            },
            ...(alphaTest ? { alphaMode: 'MASK', alphaCutoff: 0.45 } : {}),
          };
          materials.push(mat);

          const attributes = {
            POSITION: addAccessor(gd.vertices, 'VEC3', 5126, 34962),
          };
          if (gd.normals) attributes.NORMAL = addAccessor(gd.normals, 'VEC3', 5126, 34962);
          if (gd.uvSets && gd.uvSets[0]) attributes.TEXCOORD_0 = addAccessor(gd.uvSets[0], 'VEC2', 5126, 34962);

          // Build glTF skinning attributes from NiSkinInstance + NiSkinData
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
                    // replace smallest weight if this one is larger
                    let minK = 0;
                    for (let k = 1; k < 4; k++) if (vWeights[vi * 4 + k] < vWeights[vi * 4 + minK]) minK = k;
                    if (w > vWeights[vi * 4 + minK]) {
                      vJoints[vi * 4 + minK] = bi;
                      vWeights[vi * 4 + minK] = w;
                    }
                  }
                }
              }
              // normalize weights per vertex
              for (let vi = 0; vi < nv; vi++) {
                const sum = vWeights[vi * 4] + vWeights[vi * 4 + 1] + vWeights[vi * 4 + 2] + vWeights[vi * 4 + 3];
                if (sum > 1e-6) {
                  for (let k = 0; k < 4; k++) vWeights[vi * 4 + k] /= sum;
                } else {
                  vWeights[vi * 4] = 1;
                }
              }

              attributes.JOINTS_0 = addAccessor(vJoints, 'VEC4', 5123, 34962);
              attributes.WEIGHTS_0 = addAccessor(vWeights, 'VEC4', 5126, 34962);
              pendingSkins.push({ nodeIdx, skinInst, skinData });
            }
          }

          const indices = addAccessor(gd.triangles, 'SCALAR', 5123, 34963);
          const meshIdx = meshes.length;
          meshes.push({
            name: matName || bName || `mesh_${meshIdx}`,
            primitives: [{ attributes, indices, material: matIdx }],
          });
          node.mesh = meshIdx;
        }
      }
    }

    // Children (for NiLODNode pick the closest/highest-detail LOD where range starts at 0)
    if (b.children && b.children.length) {
      let childIds = b.children;
      if (b.type === 'NiLODNode') {
        let bestIdx = b.children.length - 1;
        const lodData = b.lodLevelData >= 0 ? nif.blocks[b.lodLevelData] : null;
        if (lodData && lodData.levels && lodData.levels.length === b.children.length) {
          let minNear = Infinity;
          for (let k = 0; k < lodData.levels.length; k++) {
            if (lodData.levels[k][0] < minNear) {
              minNear = lodData.levels[k][0];
              bestIdx = k;
            }
          }
        }
        childIds = [b.children[bestIdx]];
      }
      const kids = [];
      for (const ci of childIds) {
        const cn = buildNode(ci);
        if (cn >= 0) kids.push(cn);
      }
      if (kids.length) node.children = kids;
    }

    return nodeIdx;
  }

  // Root wrapper converts Gamebryo Z-up -> glTF Y-up (-90 deg around X) and applies scale
  const rootChildren = [];
  for (const rIdx of nif.roots) {
    const n = buildNode(rIdx);
    if (n >= 0) rootChildren.push(n);
  }

  // Finalize glTF skins now that all bone nodes exist in blockToNode.
  // In glTF 2.0 / Three.js, SkinnedMesh applies: JointWorld * IBM * bindMatrix * v
  // where bindMatrix = W_wrapper * W_mesh. Since NIF NiSkinData.boneList[bi] transforms
  // mesh-local vertices directly into bone-local space (Mb_i), we MUST right-multiply:
  //   IBM_i = Mb_i * inv(W_wrapper * W_mesh)
  // so W_wrapper and W_mesh cancel cleanly and final vertices land at W_wrapper * (W_bone_i * Mb_i * v).
  const parentOf = new Map();
  for (const b of nif.blocks) {
    if (b.children) for (const c of b.children) parentOf.set(c, b.index);
  }
  const mul4 = (A, B) => {
    const C = new Array(16).fill(0);
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++)
      for (let k = 0; k < 4; k++) C[r * 4 + c] += A[r * 4 + k] * B[k * 4 + c];
    return C;
  };
  const trs4 = (rot, t, s) => [
    rot[0] * s, rot[1] * s, rot[2] * s, t[0],
    rot[3] * s, rot[4] * s, rot[5] * s, t[1],
    rot[6] * s, rot[7] * s, rot[8] * s, t[2],
    0, 0, 0, 1,
  ];
  const invRigidScale4 = (rot, t, s) => {
    const is = 1 / s;
    // R^T * (1/s), trans = -R^T * t / s
    const r00 = rot[0] * is, r01 = rot[3] * is, r02 = rot[6] * is;
    const r10 = rot[1] * is, r11 = rot[4] * is, r12 = rot[7] * is;
    const r20 = rot[2] * is, r21 = rot[5] * is, r22 = rot[8] * is;
    return [
      r00, r01, r02, -(r00 * t[0] + r01 * t[1] + r02 * t[2]),
      r10, r11, r12, -(r10 * t[0] + r11 * t[1] + r12 * t[2]),
      r20, r21, r22, -(r20 * t[0] + r21 * t[1] + r22 * t[2]),
      0, 0, 0, 1,
    ];
  };
  // Wrapper is rotation -90 deg around X: R_w = [1,0,0, 0,0,1, 0,-1,0], scale = scale
  const invWrapper = invRigidScale4([1, 0, 0, 0, 0, 1, 0, -1, 0], [0, 0, 0], scale);

  const nodeToBlock = new Map();
  for (const [bi, ni] of blockToNode.entries()) nodeToBlock.set(ni, bi);

  function invWorldMesh(blockIdx) {
    const chain = [];
    let cur = blockIdx;
    while (cur !== undefined && cur >= 0) { chain.unshift(cur); cur = parentOf.get(cur); }
    let invM = invWrapper;
    for (const id of chain) {
      const b = nif.blocks[id];
      if (b.translation) invM = mul4(invRigidScale4(b.rotation, b.translation, b.scale), invM);
    }
    return invM;
  }

  for (const { nodeIdx, skinInst, skinData } of pendingSkins) {
    const joints = skinInst.bones.map((bi) => blockToNode.get(bi)).filter((x) => x !== undefined);
    if (joints.length !== skinInst.bones.length) continue;

    const meshBlockIdx = nodeToBlock.get(nodeIdx);
    const invBind = invWorldMesh(meshBlockIdx);

    const ibm = new Float32Array(joints.length * 16);
    for (let bi = 0; bi < joints.length; bi++) {
      const bd = skinData.boneList[bi];
      const Mb = trs4(bd.rot, bd.trans, bd.scale);
      const M = mul4(Mb, invBind); // row-major 4x4
      // Write column-major for glTF MAT4
      const o = bi * 16;
      ibm[o + 0] = M[0];  ibm[o + 1] = M[4];  ibm[o + 2] = M[8];  ibm[o + 3] = M[12];
      ibm[o + 4] = M[1];  ibm[o + 5] = M[5];  ibm[o + 6] = M[9];  ibm[o + 7] = M[13];
      ibm[o + 8] = M[2];  ibm[o + 9] = M[6];  ibm[o + 10] = M[10]; ibm[o + 11] = M[14];
      ibm[o + 12] = M[3]; ibm[o + 13] = M[7]; ibm[o + 14] = M[11]; ibm[o + 15] = M[15];
    }

    const ibmAcc = addAccessor(ibm, 'MAT4', 5126);
    const skinIdx = skins.length;
    const skelNode = blockToNode.get(skinInst.skeletonRoot);
    skins.push({
      inverseBindMatrices: ibmAcc,
      joints,
      ...(skelNode !== undefined ? { skeleton: skelNode } : {}),
    });
    nodes[nodeIdx].skin = skinIdx;
  }

  const wrapperIdx = nodes.length;
  nodes.push({
    name: path.basename(nifPath, path.extname(nifPath)),
    rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2],
    scale: [scale, scale, scale],
    children: rootChildren,
  });

  const gltf = {
    asset: { version: '2.0', generator: 'XelionCompanion nif2glb' },
    scene: 0,
    scenes: [{ nodes: [wrapperIdx] }],
    nodes,
    meshes,
    ...(skins.length ? { skins } : {}),
    materials,
    ...(textures.length ? { textures } : {}),
    ...(images.length ? { images } : {}),
    accessors,
    bufferViews,
    buffers: [{ byteLength: binLen }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binBuf = Buffer.concat(binChunks);

  const totalLen = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 4, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);

  const jsonHdr = Buffer.alloc(8);
  jsonHdr.writeUInt32LE(jsonBuf.length, 0);
  jsonHdr.write('JSON', 4, 4, 'ascii');

  const binHdr = Buffer.alloc(8);
  binHdr.writeUInt32LE(binBuf.length, 0);
  binHdr.write('BIN\0', 4, 4, 'ascii');

  fs.mkdirSync(path.dirname(outGlbPath), { recursive: true });
  fs.writeFileSync(outGlbPath, Buffer.concat([header, jsonHdr, jsonBuf, binHdr, binBuf]));

  return {
    blocks: nif.blocks.length,
    bytesLeft: nif.bytesLeft,
    meshes: meshes.length,
    textures: images.length,
    outSize: totalLen,
  };
}

// CLI mode: node tools/nif2glb.mjs <input.nif> <output.glb> [extraTexDir...]
if (process.argv[1] && process.argv[1].endsWith('nif2glb.mjs') && process.argv.length >= 4) {
  const [, , inPath, outPath, ...extraDirs] = process.argv;
  const res = convertNifToGlb(inPath, outPath, { searchDirs: extraDirs });
  console.log(`Converted ${path.basename(inPath)} -> ${outPath}`, res);
}
