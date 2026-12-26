// Browser-native Gamebryo 20.0.0.4 (.kf) animation parser & real-time B-spline / keyframe evaluator.
// Drives Fiesta Online's Bip01 skeleton directly with original .kf clips (ZERO conversion!).
import * as THREE from 'three';
import { parseNifHeader } from './NifLoader.js';

const isInvalid = (v) => !Number.isFinite(v) || Math.abs(v) > 1e30;

function readPaletteString(paletteStr, offset) {
  if (!paletteStr || offset < 0 || offset >= paletteStr.length) return '';
  const end = paletteStr.indexOf('\0', offset);
  return end >= 0 ? paletteStr.slice(offset, end) : paletteStr.slice(offset);
}

function readFloatKeyGroup(r) {
  const numKeys = r.u32();
  if (numKeys === 0) return { type: 0, keys: [] };
  const interp = r.u32();
  const keys = [];
  for (let i = 0; i < numKeys; i++) {
    const t = r.f32();
    const v = r.f32();
    if (interp === 2) r.skip(8);
    else if (interp === 3) r.skip(12);
    keys.push({ t, v });
  }
  return { type: interp, keys };
}

function readQuatKeyGroup(r) {
  const numKeys = r.u32();
  if (numKeys === 0) return { type: 0, keys: [] };
  const interp = r.u32();
  if (interp === 4) {
    const axes = [readFloatKeyGroup(r), readFloatKeyGroup(r), readFloatKeyGroup(r)];
    return { type: 4, axes };
  }
  const keys = [];
  for (let i = 0; i < numKeys; i++) {
    const t = r.f32();
    const w = r.f32(), x = r.f32(), y = r.f32(), z = r.f32();
    if (interp === 3) r.skip(12);
    keys.push({ t, q: [x, y, z, w] });
  }
  return { type: interp, keys };
}

function readVec3KeyGroup(r) {
  const numKeys = r.u32();
  if (numKeys === 0) return { type: 0, keys: [] };
  const interp = r.u32();
  const keys = [];
  for (let i = 0; i < numKeys; i++) {
    const t = r.f32();
    const v = [r.f32(), r.f32(), r.f32()];
    if (interp === 2) r.skip(24);
    else if (interp === 3) r.skip(12);
    keys.push({ t, v });
  }
  return { type: interp, keys };
}

export function parseKfBuffer(arrayBuffer) {
  const { r, numBlocks, blockTypes } = parseNifHeader(arrayBuffer);
  const blocks = new Array(numBlocks);

  for (let i = 0; i < numBlocks; i++) {
    const type = blockTypes[i];
    let b = { type, index: i };

    switch (type) {
      case 'NiControllerSequence': {
        const name = r.str();
        const numControlled = r.u32();
        r.u32(); // arrayGrowBy
        const controlled = [];
        for (let k = 0; k < numControlled; k++) {
          const interpolator = r.i32();
          const controller = r.i32();
          const stringPalette = r.i32();
          const nodeNameOffset = r.i32();
          const propTypeOffset = r.i32();
          const ctrlTypeOffset = r.i32();
          const ctrlIdOffset = r.i32();
          const interpIdOffset = r.i32();
          controlled.push({ interpolator, controller, stringPalette, nodeNameOffset, propTypeOffset, ctrlTypeOffset, ctrlIdOffset, interpIdOffset });
        }
        const weight = r.f32();
        const textKeys = r.i32();
        const cycleType = r.u32();
        const frequency = r.f32();
        const startTime = r.f32();
        const stopTime = r.f32();
        const manager = r.i32();
        const accumRootName = r.str();
        r.i32(); // stringPalette ref in 20.0.0.4
        b = { ...b, name, controlled, weight, textKeys, cycleType, frequency, startTime, stopTime, manager, accumRootName };
        break;
      }
      case 'NiStringPalette': {
        const palette = r.str();
        r.u32(); // length duplicate
        b = { ...b, palette };
        break;
      }
      case 'NiTransformInterpolator': {
        const translation = [r.f32(), r.f32(), r.f32()];
        const w = r.f32(), x = r.f32(), y = r.f32(), z = r.f32();
        const scale = r.f32();
        const data = r.i32();
        b = { ...b, translation, rotation: [x, y, z, w], scale, data };
        break;
      }
      case 'NiTransformData': {
        const rotations = readQuatKeyGroup(r);
        const translations = readVec3KeyGroup(r);
        const scales = readFloatKeyGroup(r);
        b = { ...b, rotations, translations, scales };
        break;
      }
      case 'NiBSplineCompTransformInterpolator': {
        const startTime = r.f32();
        const stopTime = r.f32();
        const splineData = r.i32();
        const basisData = r.i32();
        const translation = [r.f32(), r.f32(), r.f32()];
        const w = r.f32(), x = r.f32(), y = r.f32(), z = r.f32();
        const scale = r.f32();
        const transHandle = r.u32();
        const rotHandle = r.u32();
        const scaleHandle = r.u32();
        const transOffset = r.f32();
        const transHalfRange = r.f32();
        const rotOffset = r.f32();
        const rotHalfRange = r.f32();
        const scaleOffset = r.f32();
        const scaleHalfRange = r.f32();
        b = {
          ...b, startTime, stopTime, splineData, basisData,
          translation, rotation: [x, y, z, w], scale,
          transHandle, rotHandle, scaleHandle,
          transOffset, transHalfRange, rotOffset, rotHalfRange, scaleOffset, scaleHalfRange,
        };
        break;
      }
      case 'NiBSplineData': {
        const numFloat = r.u32();
        const floatPts = new Float32Array(numFloat);
        for (let k = 0; k < numFloat; k++) floatPts[k] = r.f32();
        const numCompact = r.u32();
        const compactPts = new Int16Array(numCompact);
        for (let k = 0; k < numCompact; k++) compactPts[k] = r.i16();
        b = { ...b, floatPts, compactPts };
        break;
      }
      case 'NiBSplineBasisData': {
        const numControlPoints = r.u32();
        b = { ...b, numControlPoints };
        break;
      }
      case 'NiBoolInterpolator': {
        const value = r.u8();
        const data = r.i32();
        b = { ...b, value, data };
        break;
      }
      case 'NiBoolData': {
        const numKeys = r.u32();
        if (numKeys > 0) {
          r.u32(); // interpolation type
          r.skip(numKeys * 5); // f32 time + u8 value
        }
        break;
      }
      case 'NiFloatInterpolator': {
        const value = r.f32();
        const data = r.i32();
        b = { ...b, value, data };
        break;
      }
      case 'NiFloatData': {
        readFloatKeyGroup(r);
        break;
      }
      case 'NiTextKeyExtraData': {
        const name = r.str();
        const n = r.u32();
        for (let k = 0; k < n; k++) { r.f32(); r.str(); }
        b = { ...b, name };
        break;
      }
      default:
        throw new Error(`Unsupported KF block "${type}" at #${i}`);
    }
    blocks[i] = b;
  }

  const numRoots = r.u32();
  for (let i = 0; i < numRoots; i++) r.i32();

  const seq = blocks.find((b) => b.type === 'NiControllerSequence');
  const duration = seq ? Math.max(0.01, (seq.stopTime || 1) - (seq.startTime || 0)) : 1;

  // Pre-resolve bone tracks
  const tracks = [];
  if (seq) {
    for (const cb of seq.controlled) {
      const palBlock = cb.stringPalette >= 0 ? blocks[cb.stringPalette] : null;
      const boneName = readPaletteString(palBlock?.palette, cb.nodeNameOffset);
      const interp = cb.interpolator >= 0 ? blocks[cb.interpolator] : null;
      if (!boneName || !interp) continue;
      if (interp.type === 'NiTransformInterpolator' || interp.type === 'NiBSplineCompTransformInterpolator') {
        tracks.push({ boneName, interp });
      }
    }
  }

  return {
    name: seq?.name || 'clip',
    startTime: seq?.startTime || 0,
    stopTime: seq?.stopTime || duration,
    duration,
    tracks,
    blocks,
    bytesLeft: arrayBuffer.byteLength - r.off,
  };
}

// Exact Gamebryo NiBSplineBasis::Compute (Fiesta.bin @ 0x7efb70):
// Clamped (open uniform) cubic B-spline over knot vector [0, 0, 0, 0, 1, 2, ..., n-3, n-3, n-3, n-3].
// Evaluates exact Cox-de Boor degree-3 basis functions for ALL n >= 4 (including n=4, 5, 6 and boundary spans!).
const _basisW = [0, 0, 0, 0];
const _basisNext = [0, 0, 0, 0];

function computeClampedCubicBasis(numCtrl, uNorm) {
  const maxSpan = numCtrl - 3;
  const uClamped = Math.max(0, Math.min(1, uNorm));
  const u = uClamped * maxSpan;
  const span = uClamped >= 1 ? (numCtrl - 1) : (Math.floor(u) + 3);
  const knot = (j) => (j <= 3 ? 0 : j >= numCtrl ? maxSpan : j - 3);

  _basisW[0] = 0; _basisW[1] = 0; _basisW[2] = 0; _basisW[3] = 1;
  for (let p = 1; p <= 3; p++) {
    for (let k = 0; k < 4; k++) {
      const i = span - 3 + k;
      const d1 = knot(i + p) - knot(i);
      const d2 = knot(i + p + 1) - knot(i + 1);
      let v = 0;
      if (d1 > 0 && _basisW[k] !== 0) v += ((u - knot(i)) / d1) * _basisW[k];
      if (d2 > 0 && k + 1 < 4 && _basisW[k + 1] !== 0) v += ((knot(i + p + 1) - u) / d2) * _basisW[k + 1];
      _basisNext[k] = v;
    }
    _basisW[0] = _basisNext[0];
    _basisW[1] = _basisNext[1];
    _basisW[2] = _basisNext[2];
    _basisW[3] = _basisNext[3];
  }
  return span - 3;
}

// Clamped cubic B-spline evaluation (degree 3) over compact Int16 control points (NiBSplineData @ 0x7f02f0)
function evalCompactBSpline(compactPts, handle, numCtrl, dim, offset, halfRange, uNorm, out) {
  if (
    handle === 0xffff ||
    handle === 0xffffffff ||
    numCtrl < 4 ||
    !compactPts ||
    handle + numCtrl * dim > compactPts.length ||
    isInvalid(offset) ||
    isInvalid(halfRange)
  ) {
    return false;
  }
  const i0 = computeClampedCubicBasis(numCtrl, uNorm);
  const inv32767 = halfRange / 32767.0;
  for (let d = 0; d < dim; d++) out[d] = 0;
  for (let k = 0; k < 4; k++) {
    const base = handle + (i0 + k) * dim;
    const wk = _basisW[k];
    if (wk === 0) continue;
    for (let d = 0; d < dim; d++) {
      const val = compactPts[base + d] * inv32767 + offset;
      out[d] += val * wk;
    }
  }
  return true;
}

function evalFloatKeys(group, t) {
  const keys = group?.keys;
  if (!keys || !keys.length) return null;
  if (keys.length === 1 || t <= keys[0].t) return keys[0].v;
  if (t >= keys[keys.length - 1].t) return keys[keys.length - 1].v;
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].t && t <= keys[i + 1].t) {
      const f = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
      return keys[i].v + (keys[i + 1].v - keys[i].v) * f;
    }
  }
  return keys[keys.length - 1].v;
}

function evalVec3Keys(group, t, out) {
  const keys = group?.keys;
  if (!keys || !keys.length) return false;
  if (keys.length === 1 || t <= keys[0].t) {
    out[0] = keys[0].v[0]; out[1] = keys[0].v[1]; out[2] = keys[0].v[2];
    return true;
  }
  const last = keys[keys.length - 1];
  if (t >= last.t) {
    out[0] = last.v[0]; out[1] = last.v[1]; out[2] = last.v[2];
    return true;
  }
  for (let i = 0; i < keys.length - 1; i++) {
    if (t >= keys[i].t && t <= keys[i + 1].t) {
      const f = (t - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
      out[0] = keys[i].v[0] + (keys[i + 1].v[0] - keys[i].v[0]) * f;
      out[1] = keys[i].v[1] + (keys[i + 1].v[1] - keys[i].v[1]) * f;
      out[2] = keys[i].v[2] + (keys[i + 1].v[2] - keys[i].v[2]) * f;
      return true;
    }
  }
  return false;
}

const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _eul = new THREE.Euler();
const _tmpV = [0, 0, 0];
const _tmpQ = [0, 0, 0, 1];
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();

function evalTrackTransform(kf, boneName, interp, localT, uNorm, accumName, rest, outPos, outQuat) {
  let hasPos = false;
  let hasQuat = false;

  // Gamebryo NiControllerSequence accumulation rule:
  // accumRootName ("Bip01") stays pinned in-place at (0,0,0) while "Bip01 NonAccum" drives
  // the real pelvis height, vertical stride drop, breathing sway, and torso yaw/tilt!
  const isAccumRoot = boneName === accumName || boneName === 'Bip01';

  if (interp.type === 'NiBSplineCompTransformInterpolator') {
    const sd = interp.splineData >= 0 ? kf.blocks[interp.splineData] : null;
    const bd = interp.basisData >= 0 ? kf.blocks[interp.basisData] : null;
    const numCtrl = bd?.numControlPoints || 0;

    if (isAccumRoot) {
      outPos.set(0, 0, 0);
      hasPos = true;
    } else if (sd?.compactPts && numCtrl >= 4 && evalCompactBSpline(sd.compactPts, interp.transHandle, numCtrl, 3, interp.transOffset, interp.transHalfRange, uNorm, _tmpV)) {
      outPos.set(_tmpV[0], _tmpV[1], _tmpV[2]);
      hasPos = true;
    } else if (!isInvalid(interp.translation[0])) {
      outPos.set(interp.translation[0], interp.translation[1], interp.translation[2]);
      hasPos = true;
    }

    if (sd?.compactPts && numCtrl >= 4 && evalCompactBSpline(sd.compactPts, interp.rotHandle, numCtrl, 4, interp.rotOffset, interp.rotHalfRange, uNorm, _tmpQ)) {
      // Gamebryo NiQuaternion stores (w, x, y, z)
      const len = Math.hypot(_tmpQ[0], _tmpQ[1], _tmpQ[2], _tmpQ[3]) || 1;
      outQuat.set(_tmpQ[1] / len, _tmpQ[2] / len, _tmpQ[3] / len, _tmpQ[0] / len);
      hasQuat = true;
    } else if (!isInvalid(interp.rotation[3])) {
      outQuat.set(interp.rotation[0], interp.rotation[1], interp.rotation[2], interp.rotation[3]).normalize();
      hasQuat = true;
    }
  } else if (interp.type === 'NiTransformInterpolator') {
    const td = interp.data >= 0 ? kf.blocks[interp.data] : null;

    if (isAccumRoot) {
      outPos.set(0, 0, 0);
      hasPos = true;
    } else if (td && evalVec3Keys(td.translations, localT, _tmpV)) {
      outPos.set(_tmpV[0], _tmpV[1], _tmpV[2]);
      hasPos = true;
    } else if (!isInvalid(interp.translation[0])) {
      outPos.set(interp.translation[0], interp.translation[1], interp.translation[2]);
      hasPos = true;
    }

    const rk = td?.rotations;
    if (rk && rk.type === 4 && rk.axes) {
      const rx = evalFloatKeys(rk.axes[0], localT) ?? 0;
      const ry = evalFloatKeys(rk.axes[1], localT) ?? 0;
      const rz = evalFloatKeys(rk.axes[2], localT) ?? 0;
      _eul.set(rx, ry, rz, 'XYZ');
      outQuat.setFromEuler(_eul);
      hasQuat = true;
    } else if (rk && rk.keys?.length) {
      const keys = rk.keys;
      if (keys.length === 1 || localT <= keys[0].t) {
        outQuat.set(...keys[0].q).normalize();
      } else if (localT >= keys[keys.length - 1].t) {
        outQuat.set(...keys[keys.length - 1].q).normalize();
      } else {
        for (let i = 0; i < keys.length - 1; i++) {
          if (localT >= keys[i].t && localT <= keys[i + 1].t) {
            const f = (localT - keys[i].t) / Math.max(1e-6, keys[i + 1].t - keys[i].t);
            _qa.set(...keys[i].q).normalize();
            _qb.set(...keys[i + 1].q).normalize();
            outQuat.copy(_qa).slerp(_qb, f);
            break;
          }
        }
      }
      hasQuat = true;
    } else if (!isInvalid(interp.rotation[3])) {
      outQuat.set(interp.rotation[0], interp.rotation[1], interp.rotation[2], interp.rotation[3]).normalize();
      hasQuat = true;
    }
  }

  if (!hasPos && rest) outPos.copy(rest.p);
  if (!hasQuat && rest) outQuat.copy(rest.q);
  return { hasPos: hasPos || Boolean(rest), hasQuat: hasQuat || Boolean(rest) };
}

export function applyKfPose(kf, elapsedTime, boneByName, restPose = null, blendAlpha = 1.0, loop = true) {
  if (!kf || !kf.tracks.length) return;
  const dur = kf.duration || 1;
  const wrapped = loop
    ? (((elapsedTime % dur) + dur) % dur)
    : Math.max(0, Math.min(dur, elapsedTime));
  const localT = kf.startTime + wrapped;
  const uNorm = wrapped / dur;
  const seq = kf.blocks.find((b) => b.type === 'NiControllerSequence');
  const accumName = seq?.accumRootName || 'Bip01';

  for (const { boneName, interp } of kf.tracks) {
    const bone = boneByName[boneName];
    if (!bone) continue;
    const rest = restPose ? restPose[boneName] : null;
    const { hasPos, hasQuat } = evalTrackTransform(kf, boneName, interp, localT, uNorm, accumName, rest, _tmpPos, _tmpQuat);

    if (blendAlpha >= 0.999) {
      if (hasPos) bone.position.copy(_tmpPos);
      if (hasQuat) bone.quaternion.copy(_tmpQuat);
    } else {
      if (hasPos) bone.position.lerp(_tmpPos, blendAlpha);
      if (hasQuat) bone.quaternion.slerp(_tmpQuat, blendAlpha);
    }
  }
}

const kfCache = new Map();

export function fetchKf(url) {
  if (!url) return Promise.resolve(null);
  if (kfCache.has(url)) return kfCache.get(url);
  const p = fetch(url)
    .then((res) => {
      if (!res.ok) throw new Error(`KF HTTP ${res.status}: ${url}`);
      return res.arrayBuffer();
    })
    .then((buf) => parseKfBuffer(buf))
    .catch((err) => {
      console.warn('[KfLoader]', err.message);
      kfCache.delete(url);
      return null;
    });
  kfCache.set(url, p);
  return p;
}
