// Keyframe + procedural animation system for the chibi humanoid rig.
// Poses are partial maps of joint -> [rx, ry, rz] (radians) plus optional `pos` (hips offset [x,y,z])
// and `root` ([x,y,z] body offset, used for leaps). Missing joints fall back to the previous key.
import * as THREE from 'three';
import { JOINTS } from './humanoid.js';
import { clamp, lerp, smoothstep } from '../core/utils.js';

const ease = {
  linear: (t) => t,
  inOut: (t) => t * t * (3 - 2 * t),
  in: (t) => t * t * t,
  out: (t) => 1 - Math.pow(1 - t, 3),
  outBack: (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  snap: (t) => 1 - Math.pow(1 - t, 5),
};

const CHANNELS = [...JOINTS, 'pos', 'root'];
const zero = () => [0, 0, 0];
const _pathP = [0, 0, 0], _pathS = [0, 0, 0], _pathB = [0, 0, 0], _pathD = [0, 0, 0];

function resolveKeys(keys, base) {
  // carry forward missing channels so every key is complete. A channel taken verbatim from the base pose (`...P_IDLE`
  // spreads, or never keyed at all) is marked `live`: played with { live: true } it follows the character's own
  // pose of the moment instead (see Clip.sample)
  const out = [];
  let prev = {}, prevLive = {};
  for (const ch of CHANNELS) { prev[ch] = (base && base[ch]) ? base[ch].slice() : zero(); prevLive[ch] = true; }
  for (const k of keys) {
    const full = { t: k.t, e: k.e || 'inOut', live: {} };
    for (const ch of CHANNELS) {
      full[ch] = k[ch] ? k[ch].slice() : prev[ch].slice();
      full.live[ch] = k[ch] ? !!(base && k[ch] === base[ch]) : prevLive[ch];
    }
    out.push(full);
    prev = full; prevLive = full.live;
  }
  return out;
}

// the Hermite slopes of a key list (units per second from the neighbours; none at the ends and at `stop` keys) of the
// channels `chans`, into k.m
function hermiteSlopes(K, chans) {
  for (let i = 0; i < K.length; i++) {
    const k = K[i];
    k.m = {};
    for (const ch of chans) {
      if (i === 0 || i === K.length - 1 || k.stop) { k.m[ch] = [0, 0, 0]; continue; }
      const p = K[i - 1], n = K[i + 1], dt = Math.max(1e-4, n.t - p.t);
      k.m[ch] = [0, 1, 2].map((c) => (n[ch][c] - p[ch][c]) / dt);
    }
  }
}
// cubic Hermite between keys a and b of the channel ch (pa / pb: other end values, e.g. a live start) at time t, into o
function hermite(a, b, ch, t, o, pa = a[ch], pb = b[ch]) {
  const d = Math.max(1e-5, b.t - a.t), u = (t - a.t) / d, u2 = u * u, u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1, h10 = (u3 - 2 * u2 + u) * d, h01 = -2 * u3 + 3 * u2, h11 = (u3 - u2) * d;
  const ma = a.m[ch], mb = b.m[ch];
  for (let c = 0; c < 3; c++) o[c] = h00 * pa[c] + h10 * ma[c] + h01 * pb[c] + h11 * mb[c];
  return o;
}

export class Clip {
  // opts.curve = 'smooth': the keys are passed through with a cubic (Catmull-Rom) curve, so the motion keeps its
  // momentum through the keys instead of stopping at each one; keys marked `stop: true` (and the first / last key)
  // are held with zero velocity (impacts, the peak of a wind-up)
  // opts.path (two-handed axe): where the right fist takes the weapon, [{ t, grip, shaft, blade, d, stop }] — the grip
  // in the character's frame (metres: +X its left, +Y up, +Z forward), the shaft's way to the head, the side the blade
  // faces and how far down the shaft the left fist holds (d, else the clip's `grip`); passed through with the same
  // cubic curve, and the rig's arm IK follows it (see Animator.update)
  constructor(name, opts) {
    const { duration, keys, loop = false, events = [], base = null, expression = null, sword = null, curve = null, slerp = false, path = null } = opts;
    this.opts = opts;       // kept so a clip can be re-based for another weapon style (see restyleClip)
    this.name = name;
    this.duration = duration;
    this.loop = loop;
    this.keys = resolveKeys(keys, base);
    this.events = events; // [{t, name}]
    this.expression = expression;
    this.sword = sword; // [tStart, tEnd] window where the weapon trail is on
    this.slerp = slerp; // dense motion-capture keys: joints rotate between keys on the shortest path (see blendPose)
    if (path) {
      const d0 = opts.grip ?? GRIP_FIGHT;
      this.path = path.map((k) => ({ t: k.t, stop: !!k.stop, p: k.grip.slice(), s: k.shaft.slice(), b: k.blade.slice(), d: [k.d ?? d0, 0, 0] }));
      hermiteSlopes(this.path, ['p', 's', 'b', 'd']);
    }
    if (curve === 'smooth') {
      this.keys.forEach((k, i) => { k.stop = !!keys[i].stop; });
      hermiteSlopes(this.keys, CHANNELS);
      this.smooth = true;
    }
  }
  // the path at time t: the grip into `pos` (Vector3), the holder's rotation into `quat`; returns the left fist's d.
  // from = { p, s, b, d } takes the first key's place (the stroke starts where the fists are)
  samplePath(t, pos, quat, from = null) {
    const K = this.path;
    t = clamp(t, K[0].t, K[K.length - 1].t);
    let i = 0;
    while (i < K.length - 2 && K[i + 1].t < t) i++;
    const a = K[i], b = K[i + 1], f = i === 0 ? from : null;
    hermite(a, b, 'p', t, _pathP, f ? f.p : a.p);
    hermite(a, b, 's', t, _pathS, f ? f.s : a.s);
    hermite(a, b, 'b', t, _pathB, f ? f.b : a.b);
    hermite(a, b, 'd', t, _pathD, f ? [f.d, 0, 0] : a.d);
    pos.fromArray(_pathP);
    holderQuatInto(quat, _pathS, _pathB);
    return _pathD[0];
  }
  // live: a pose the key channels marked `live` are taken from (the character's own pose this frame), or null
  sample(t, out, live = null) {
    const K = this.keys;
    if (t <= K[0].t) { copyKey(K[0], out, live); return out; }
    if (t >= K[K.length - 1].t) { copyKey(K[K.length - 1], out, live); return out; }
    let i = 0;
    while (i < K.length - 1 && K[i + 1].t < t) i++;
    const a = K[i], b = K[i + 1];
    if (this.smooth) {
      // cubic Hermite between a and b with the keys' slopes (a live end: an eased blend to / from the live pose)
      const d = Math.max(1e-5, b.t - a.t), u = (t - a.t) / d, u2 = u * u, u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1, h10 = (u3 - 2 * u2 + u) * d, h01 = -2 * u3 + 3 * u2, h11 = (u3 - u2) * d;
      for (const ch of CHANNELS) {
        const o = out[ch];
        if (live && (a.live[ch] || b.live[ch])) {
          const pa = a.live[ch] ? live[ch] : a[ch], pb = b.live[ch] ? live[ch] : b[ch], s = h01;
          o[0] = pa[0] + (pb[0] - pa[0]) * s; o[1] = pa[1] + (pb[1] - pa[1]) * s; o[2] = pa[2] + (pb[2] - pa[2]) * s;
          continue;
        }
        const pa = a[ch], pb = b[ch], ma = a.m[ch], mb = b.m[ch];
        o[0] = h00 * pa[0] + h10 * ma[0] + h01 * pb[0] + h11 * mb[0];
        o[1] = h00 * pa[1] + h10 * ma[1] + h01 * pb[1] + h11 * mb[1];
        o[2] = h00 * pa[2] + h10 * ma[2] + h01 * pb[2] + h11 * mb[2];
      }
      return out;
    }
    const u = ease[b.e]((t - a.t) / Math.max(1e-5, b.t - a.t));
    if (this.slerp) { blendPose(a, b, u, out); return out; }
    for (const ch of CHANNELS) {
      const pa = live && a.live[ch] ? live[ch] : a[ch], pb = live && b.live[ch] ? live[ch] : b[ch], o = out[ch];
      o[0] = pa[0] + (pb[0] - pa[0]) * u;
      o[1] = pa[1] + (pb[1] - pa[1]) * u;
      o[2] = pa[2] + (pb[2] - pa[2]) * u;
    }
    return out;
  }
}
function copyKey(k, out, live) {
  for (const ch of CHANNELS) { const s = live && k.live[ch] ? live[ch] : k[ch], o = out[ch]; o[0] = s[0]; o[1] = s[1]; o[2] = s[2]; }
}

function copyPose(src, out) {
  for (const ch of CHANNELS) { const s = src[ch], o = out[ch]; o[0] = s[0]; o[1] = s[1]; o[2] = s[2]; }
}
export function emptyPose() {
  const p = {};
  for (const ch of CHANNELS) p[ch] = zero();
  return p;
}
// Blends two poses. Joint rotations far apart are slerped: lerping Euler angles is only right for similar poses,
// and turns a limb lifted about 90° (where two Euler angles swing against each other) into a twisted mess when
// e.g. the jog is blended with the walk or the stand. Of the two Euler triples of the result the one nearest to the
// plain lerp is written, so code adding offsets to the angles afterwards keeps working.
const _bqa = new THREE.Quaternion(), _bqb = new THREE.Quaternion(), _beu = new THREE.Euler(0, 0, 0, 'YXZ');
const _wrapNear = (v, ref) => { while (v - ref > Math.PI) v -= Math.PI * 2; while (v - ref < -Math.PI) v += Math.PI * 2; return v; };
function blendPose(a, b, w, out) {
  for (const ch of CHANNELS) {
    const pa = a[ch], pb = b[ch], o = out[ch];
    const l0 = pa[0] + (pb[0] - pa[0]) * w, l1 = pa[1] + (pb[1] - pa[1]) * w, l2 = pa[2] + (pb[2] - pa[2]) * w;
    const far = Math.abs(pb[0] - pa[0]) + Math.abs(pb[1] - pa[1]) + Math.abs(pb[2] - pa[2]) > 0.35;
    if (ch === 'pos' || ch === 'root' || w <= 0 || w >= 1 || !far) { o[0] = l0; o[1] = l1; o[2] = l2; continue; }
    _bqa.setFromEuler(_beu.set(pa[0], pa[1], pa[2], 'YXZ'));
    _bqb.setFromEuler(_beu.set(pb[0], pb[1], pb[2], 'YXZ'));
    _beu.setFromQuaternion(_bqa.slerp(_bqb, w), 'YXZ');
    const x = _beu.x, y = _beu.y, z = _beu.z;
    const ax = _wrapNear(x, l0), ay = _wrapNear(y, l1), az = _wrapNear(z, l2);
    const bx = _wrapNear(Math.PI - x, l0), by = _wrapNear(y + Math.PI, l1), bz = _wrapNear(z + Math.PI, l2);
    if (Math.abs(ax - l0) + Math.abs(ay - l1) + Math.abs(az - l2) <= Math.abs(bx - l0) + Math.abs(by - l1) + Math.abs(bz - l2)) { o[0] = ax; o[1] = ay; o[2] = az; }
    else { o[0] = bx; o[1] = by; o[2] = bz; }
  }
}

// ------------------------------------------------------------------ pose library
// Sword-on-shoulder relaxed idle
export const P_IDLE = {
  pos: [0, 0, 0],
  hips: [0, 0.08, 0], spine: [0.02, -0.04, 0], chest: [-0.02, -0.04, 0.0], neck: [0, 0, 0], head: [0.04, 0, 0],
  armR: [-0.45, 0.1, -0.32], elbowR: [-1.7, 0, 0], handR: [-0.5, -0.68, 0.3],
  armL: [0.08, 0, 0.22], elbowL: [-0.25, 0, 0], handL: [0, 0, 0.1],
  legL: [-0.04, 0.06, 0.07], kneeL: [0.06, 0, 0], footL: [0, 0, -0.03],
  legR: [0.05, -0.1, -0.08], kneeR: [0.08, 0, 0], footR: [-0.02, 0, 0.04],
};
// Battle stance: sword held forward-low, knees bent
export const P_BATTLE = {
  pos: [0, -0.045, 0],
  hips: [0, 0.42, 0], spine: [0.12, -0.18, 0], chest: [0.06, -0.14, 0], neck: [0, -0.05, 0], head: [-0.05, -0.08, 0],
  armR: [-0.7, 0.3, -0.3], elbowR: [-1.2, 0, 0], handR: [0.9, -0.5, 0.3],
  armL: [-0.35, 0, 0.32], elbowL: [-1.25, 0, 0], handL: [0, 0, 0],
  legL: [-0.42, -0.25, 0.12], kneeL: [0.48, 0, 0], footL: [-0.06, 0.2, 0],
  legR: [0.25, -0.4, -0.12], kneeR: [0.4, 0, 0], footR: [-0.05, 0.3, 0],
};
export const P_SIT = {
  pos: [0, -0.5, 0],
  hips: [-0.08, 0, 0], spine: [0.18, 0, 0], chest: [0.08, 0, 0], neck: [0, 0, 0], head: [0.12, 0, 0],
  armR: [-0.7, 0, -0.25], elbowR: [-0.95, 0, 0], handR: [0.2, 0.3, 1.35],
  armL: [-0.55, 0, 0.35], elbowL: [-1.0, 0, 0], handL: [0, 0, 0],
  legL: [-1.45, 0.35, 0.75], kneeL: [2.35, 0, 0], footL: [-0.3, 0, 0],
  legR: [-1.45, -0.35, -0.75], kneeR: [2.35, 0, 0], footR: [-0.3, 0, 0],
};
// riding a mount: straddling the saddle, knees bent along the flanks, both hands forward on the reins
export const P_RIDE = {
  pos: [0, 0, 0],
  hips: [0, 0, 0], spine: [0.14, 0, 0], chest: [0.04, 0, 0], neck: [0, 0, 0], head: [-0.12, 0, 0],
  armL: [-0.7, 0, 0.12], elbowL: [-0.95, 0, 0], handL: [0.25, 0, 0],
  armR: [-0.7, 0, -0.12], elbowR: [-0.95, 0, 0], handR: [0.25, 0, 0],
  legL: [-0.7, 0.35, 0.95], kneeL: [1.25, 0, 0], footL: [0.2, 0, -0.3],
  legR: [-0.7, -0.35, -0.95], kneeR: [1.25, 0, 0], footR: [0.2, 0, 0.3],
};
export const P_DEAD = {
  pos: [0, -0.52, -0.2],
  hips: [-1.45, 0.1, 0], spine: [0.08, 0, 0], chest: [0.05, 0, 0], neck: [0, 0, 0], head: [-0.2, 0.5, 0],
  armR: [-0.3, 0, -1.3], elbowR: [-0.3, 0, 0], handR: [0.2, 0, 0.4],
  armL: [-0.2, 0, 1.2], elbowL: [-0.4, 0, 0], handL: [0, 0, 0],
  legL: [0.1, 0, 0.2], kneeL: [0.25, 0, 0], footL: [0.3, 0, 0],
  legR: [-0.25, 0, -0.15], kneeR: [0.6, 0, 0], footR: [0.3, 0, 0],
};

// ---- dual blades: relaxed stance, arms loose at the sides and both blades angled down-back and out (a clear V
// seen from the follow camera, never crossing the legs); plus a low wide battle stance
export const P_DUAL_IDLE = {
  pos: [0, -0.015, 0],
  hips: [0, 0.06, 0.02], spine: [0.05, -0.03, -0.01], chest: [0.02, -0.03, 0], neck: [0, 0, 0], head: [0.04, 0, 0],
  armR: [0.05, 0, -0.3], elbowR: [-0.32, 0, 0], handR: [2.2, 0, -0.42],
  armL: [0.05, 0, 0.3], elbowL: [-0.32, 0, 0], handL: [2.2, 0, 0.42],
  legL: [-0.05, 0.08, 0.1], kneeL: [0.08, 0, 0], footL: [0, 0, -0.05],
  legR: [0.06, -0.12, -0.1], kneeR: [0.14, 0, 0], footR: [-0.02, 0, 0.05],
};
// arm poses used by the dual-blade run (right blade trailing low behind, left blade across the chest)
const DUAL_RUN = {
  armR: [0.5, 0.1, -0.22], elbowR: [-0.2, 0, 0], handR: [1.95, 0.1, -0.15],
  armL: [-0.3, 0, 0.15], elbowL: [-1.6, -1.1, 0], handL: [-1.6, 0, 0],   // forearm across the chest, reverse grip
};
const ARM_CH = ['armL', 'elbowL', 'handL', 'armR', 'elbowR', 'handR'];
const pick = (p, chans) => Object.fromEntries(chans.map((c) => [c, p[c]]));
// sword run: right arm swept back, blade trailing behind and a little up
const SWORD_RUN ={ armR: [0.4, 0.1, -0.35], elbowR: [-0.35, 0, 0], handR: [2.3, 0, -0.35] };

// ---- gait helpers (skinned rigs with rig.legGeo)
// foot path of one leg over the gait cycle u (0 = touch-down in front); z in model units (travel / zc), y in leg
// lengths above the standing ankle height: the planted foot slides
// back under the body (heel strike -> flat -> toe-off), the swing lifts the heel and carries the foot forward
const _footL = { z: 0, y: 0, pitch: 0 }, _footR = { z: 0, y: 0, pitch: 0 };
const _ik = [0, 0];
function footPath(u, D, travel, zc, lift, dir, out) {
  if (u < D) {
    const s = u / D;
    const toe = s > 0.55 ? ((s - 0.55) / 0.45) ** 2 : 0;
    out.z = zc + dir * travel * (0.5 - s);
    out.y = toe * 0.1;
    out.pitch = s < 0.15 ? -0.15 * (1 - s / 0.15) : toe;
  } else {
    const s = (u - D) / (1 - D);
    const e = s * s * (3 - 2 * s);
    out.z = zc + dir * travel * (e - 0.5);
    out.y = lift * 6.75 * s * (1 - s) * (1 - s) + 0.1 * (1 - s) ** 3;   // heel kick early, foot comes down in time
    out.pitch = (1 - e) - 0.15 * e;
  }
}
// 2-bone IK in the sagittal plane: ankle target (z forward, y up) relative to the hip joint -> [hip, knee]
// (hip negative = thigh forward, knee positive = bent, knee always in front)
export function legIK(z, y, T, S, out = [0, 0]) {
  let d = Math.hypot(z, y);
  const maxD = (T + S) * 0.998;
  if (d > maxD) { z *= maxD / d; y *= maxD / d; d = maxD; }
  d = Math.max(d, Math.abs(T - S) + 1e-3);
  const phi = Math.atan2(z, -y);
  const alpha = Math.acos(clamp((T * T + d * d - S * S) / (2 * T * d), -1, 1));
  out[0] = -(phi + alpha);
  out[1] = Math.PI - Math.acos(clamp((T * T + S * S - d * d) / (2 * T * S), -1, 1));
  return out;
}
export const P_DUAL_BATTLE = {
  pos: [0, -0.07, 0],
  hips: [0, 0.3, 0], spine: [0.2, -0.18, 0], chest: [0.08, -0.12, 0], neck: [0, -0.05, 0], head: [-0.1, -0.12, 0],
  armR: [-0.6, 0.25, -0.45], elbowR: [-1.25, 0, 0], handR: [0.55, -0.25, 0],
  armL: [-0.2, -0.2, 0.62], elbowL: [-0.85, 0, 0], handL: [1.95, 0.25, 0.15],
  legL: [-0.48, -0.25, 0.2], kneeL: [0.58, 0, 0], footL: [-0.08, 0.22, 0],
  legR: [0.3, -0.38, -0.2], kneeR: [0.46, 0, 0], footR: [-0.08, 0.3, 0],
};

// make library poses complete (all channels present)
export function fullPose(p) {
  for (const ch of CHANNELS) if (!p[ch]) p[ch] = zero();
  return p;
}

// ---- two-handed axe (the Fighter's axe of Fiesta): both fists on the long shaft. The left fist follows the shaft by
// the rig's IK (skinnedRig setTwoHand), so the poses and clips here place the right arm only (the fist nearer the
// head). axeHand() works out the right wrist for a wanted weapon direction: the shaft (towards the head) and the side
// the blade faces, both in the character's space (+X its left, +Y up, +Z forward), through hips / spine / chest / arm
// / elbow of the pose.
export function axeHand(p, shaft, blade) {
  const s = new THREE.Vector3(...shaft).normalize();
  const b = new THREE.Vector3(...blade);
  b.addScaledVector(s, -b.dot(s)).normalize();
  // the fist's frame: its +Z runs along the shaft to the head, the blade sits on its -X side
  const x = b.clone().negate(), y = s.clone().cross(x);
  const want = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, s));
  const chain = new THREE.Quaternion(), e = new THREE.Euler();
  for (const ch of ['hips', 'spine', 'chest', 'armR', 'elbowR']) {
    const r = p[ch] || [0, 0, 0];
    chain.multiply(new THREE.Quaternion().setFromEuler(e.set(r[0], r[1], r[2], 'YXZ')));
  }
  e.setFromQuaternion(chain.invert().multiply(want), 'YXZ');
  return [+e.x.toFixed(3), +e.y.toFixed(3), +e.z.toFixed(3)];
}
const axePose = (p, shaft, blade) => ({ ...p, handR: axeHand(p, shaft, blade) });
// Both stances stand on the average of the hero's motion-capture idle (with the motion capture the body keeps the
// idle and only the right arm is posed, off its chest: the fists land where they were designed only on that body; the
// strokes start and end on it too). The right arms are solved for where the fist should be (dev/poseSolve.js) and
// measured clear of the body (dev/axeCheck.js, with a margin).
const AXE_BODY = {
  pos: [0.001, -0.031, -0.026],
  hips: [0.17, -0.233, 0], spine: [-0.129, 0, 0], chest: [0.216, 0.001, 0.001], neck: [0.037, 0, 0], head: [-0.067, 0.193, -0.006],
  armL: [0.037, -0.049, 0.307], elbowL: [-0.536, 0, 0], handL: [-0.253, 0.022, -0.059],
  legL: [-0.524, -0.038, 0.251], kneeL: [0.423, 0, 0], footL: [-0.038, -0.13, -0.14],
  legR: [-0.067, -0.023, -0.254], kneeR: [0.329, 0, 0], footR: [-0.284, 0.228, 0.202],
};
// standing at ease: the skinned hero carries the axe on its back like Fiesta's Fighter (AXE_CARRY below, by the rig's
// arm IK); this arm is for rigs without that IK: the axe slanting across the front of the hips in both fists, the right
// fist at the right hip, the left one higher at the left of the belly, the head low out to the right, blade down
export const P_AXE_IDLE = axePose({ ...AXE_BODY, armR: [0.232, 0.433, -0.493], elbowR: [-1.585, 0, 0] },
  [-0.991, -0.35, -0.153], [0.046, -1, -0.195]);
// fighting: the axe levelled at the foe, the head forward and out to the right at chest height, blade down, the right
// fist in front of the belly and the left one at the left hip (the long end of the shaft passes outside it). AXE_GUARD:
// the right fist's grip there, as a key of a stroke's path (see Clip)
const AXE_GUARD = { grip: [-0.02, 1.02, 0.3], shaft: [-0.633, 0.174, 0.754], blade: [0, -1, 0] };
export const P_AXE_BATTLE = axePose({ ...AXE_BODY, armR: [-0.546, 0.875, -0.58], elbowR: [-1.362, 0, 0] }, AXE_GUARD.shaft, AXE_GUARD.blade);
// where the left fist holds the shaft, this far below the right one (the fight stance; a stroke's `grip` option or its
// path's d); with the axe on the back it lets go (see Animator.update)
const GRIP_FIGHT = 0.3;
// The axe on the back (Fiesta's Fighter at ease and running): the right fist carries it by the rig's arm IK (skinnedRig
// `carry`), riding at the right hip (hips frame, metres: +X left, +Y up, +Z forward) a little behind the body's middle,
// and the axe keeps one line in the hero's frame whatever the torso does in the stride: the head low beside the right
// knee, the shaft up across the back to behind the left shoulder (measured clear of the body over the whole jog cycle).
// Into the fight stance and back, the long end of the shaft stays behind the left side all the way.
// (the holder's rotation for a shaft and blade direction: its +Y along the shaft, the blade on its -X side)
const _hs = new THREE.Vector3(), _hb = new THREE.Vector3(), _hx = new THREE.Vector3(), _hz = new THREE.Vector3(), _hm = new THREE.Matrix4();
function holderQuatInto(out, shaft, blade) {
  _hs.fromArray(shaft).normalize(); _hb.fromArray(blade);
  _hb.addScaledVector(_hs, -_hb.dot(_hs));
  if (_hb.lengthSq() < 1e-8) { _hb.set(_hs.y, -_hs.x, 0); if (_hb.lengthSq() < 1e-8) _hb.set(1, 0, 0); }
  _hb.normalize();
  _hx.copy(_hb).negate(); _hz.crossVectors(_hx, _hs);
  return out.setFromRotationMatrix(_hm.makeBasis(_hx, _hs, _hz));
}
function holderQuat(shaft, blade) { return holderQuatInto(new THREE.Quaternion(), shaft, blade); }
const AXE_CARRY = { offset: new THREE.Vector3(-0.2, 0.05, -0.06), quat: holderQuat([-0.65, -0.55, 0.35], [0.2, -0.8, -0.4]) };

fullPose(P_IDLE); fullPose(P_BATTLE); fullPose(P_SIT); fullPose(P_RIDE); fullPose(P_DEAD); fullPose(P_DUAL_IDLE); fullPose(P_DUAL_BATTLE);
fullPose(P_AXE_IDLE); fullPose(P_AXE_BATTLE);

// weapon-holding arm layers for the motion-capture locomotion (joint -> rotation; absent joints keep the clip).
// `aim`: while moving, the hand's orientation relative to the chest is locked to the one of a designed pose
// (arm * elbow * hand of that pose), so the weapon keeps its look while the arm swings naturally.
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion();
const _eu = new THREE.Euler(0, 0, 0, 'YXZ');
const _aimOut = { L: null, R: null };
const _stance = [0, 0, 0];
function eulerQ(r, out) { return out.setFromEuler(_eu.set(r[0], r[1], r[2], 'YXZ')); }
function chainQ(p, side) {
  const q = new THREE.Quaternion();
  eulerQ(p['arm' + side], q); q.multiply(eulerQ(p['elbow' + side], _qc)); q.multiply(eulerQ(p['hand' + side], _qc));
  return q;
}
const WEAPON_ARMS = {
  // big sword: resting on the right shoulder when standing and while running
  sword: {
    idle: pick(P_IDLE, ['armR', 'elbowR', 'handR']),
    run: { armR: [-0.3, 0.2, -0.45], elbowR: [-2.1, 0, 0], handR: [-0.5, -0.68, 0.3] },
  },
  // dual blades: a relaxed V when standing; running keeps the natural arm swing with the blades reverse-gripped
  dual: {
    idle: pick(P_DUAL_IDLE, ['armL', 'elbowL', 'handL', 'armR', 'elbowR', 'handR']),
    // arms halfway between the clip's swing and the designed run pose (less swing: the blades stay clear)
    run: pick(DUAL_RUN, ['armL', 'elbowL', 'armR', 'elbowR']),
    runWeight: 0.5,
    aim: { L: chainQ(DUAL_RUN, 'L'), R: chainQ({ ...DUAL_RUN, handR: [1.55, 0.1, -0.5] }, 'R') },
  },
  // two-handed axe: the right arm in the fight stance (the left fist follows the shaft by IK); at ease and running the
  // rig's arm IK carries the axe on the back instead (see AXE_CARRY)
  axe: {
    idle: pick(P_AXE_BATTLE, ['armR', 'elbowR', 'handR']),
    run: pick(P_AXE_BATTLE, ['armR', 'elbowR', 'handR']),
  },
};

// Re-base a clip for another weapon style: every channel that was taken verbatim from a library pose
// (e.g. `...P_BATTLE`) is swapped for the matching channel of the style's pose. Hit reactions, pick-up,
// level-up etc. then keep their motion but hold the blades the way the style does.
const STYLE_POSES = {
  dual: new Map([[P_BATTLE, P_DUAL_BATTLE], [P_IDLE, P_DUAL_IDLE]]),
  axe: new Map([[P_BATTLE, P_AXE_BATTLE], [P_IDLE, P_AXE_IDLE]]),
};
const restyled = new Map();
function restyleClip(clip, style) {
  const key = clip.name + '|' + style;
  if (restyled.has(key)) return restyled.get(key);
  const map = STYLE_POSES[style];
  const o = clip.opts;
  const keys = o.keys.map((k) => {
    const out = { ...k };
    for (const ch of CHANNELS) for (const [from, to] of map) if (out[ch] && out[ch] === from[ch]) out[ch] = to[ch];
    return out;
  });
  const c = new Clip(clip.name, { ...o, keys, base: map.get(o.base) || o.base });
  restyled.set(key, c);
  return c;
}

const B = P_BATTLE;
const mix = (p, o) => ({ ...p, ...o });
// two-handed axe keys: the body (all of hips / spine / chest / armR / elbowR given) and where the weapon points: the
// right wrist is solved from it (axeHand). The blade faces the way the head travels: over the shoulder and down for a
// chop (chopEdge)
const AB = P_AXE_BATTLE;
const axk = (t, body, shaft, blade, o = {}) => ({ t, ...body, handR: axeHand(body, shaft, blade), ...o });
const chopEdge = (s) => [0, -s[2], s[1]];
// the axe's chop as a path for the right fist (see Clip): lifted from the fight stance with the head turning up and out
// to the right, over the shoulder with the fists sliding together (d), and down to the ground a little to the right
// of the foe, so the long end of the shaft swings past the left side and never through the body (every key searched
// and the whole stroke measured clear, dev/axeLab.js); the hit at 0.6
const AXE_CHOP = [
  { t: 0, ...AXE_GUARD },
  { t: 0.12, grip: [-0.06, 1.13, 0.28], shaft: [-0.61, 0.69, 0.4], blade: [-0.515, -0.7, 0.49], d: 0.27 },
  { t: 0.17, grip: [-0.09, 1.19, 0.24], shaft: [-0.464, 0.883, 0.076], blade: [-0.689, -0.386, 0.579], d: 0.25 },
  { t: 0.2, grip: [-0.1, 1.22, 0.18], shaft: [-0.2, 0.978, -0.03], blade: [-0.76, -0.19, 0.62], d: 0.24 },
  { t: 0.28, grip: [-0.1, 1.33, 0.08], shaft: [0.1, 0.992, -0.08], blade: [-0.72, 0.1, 0.68], d: 0.23 },
  { t: 0.42, grip: [-0.1, 1.45, -0.08], shaft: [0.324, 0.906, -0.272], blade: [-0.694, 0.423, 0.583], d: 0.22, stop: true },
  { t: 0.47, grip: [-0.1, 1.354, 0.149], shaft: [-0.332, 0.941, -0.058], blade: [-0.655, -0.186, 0.733], d: 0.24 },
  { t: 0.52, grip: [-0.1, 1.15, 0.4], shaft: [-0.69, 0.633, 0.352], blade: [-0.492, -0.766, 0.413], d: 0.26 },
  { t: 0.57, grip: [-0.086, 0.769, 0.518], shaft: [-0.827, -0.197, 0.526], blade: [0.15, -0.98, -0.132], d: 0.289 },
  { t: 0.6, grip: [-0.08, 0.62, 0.55], shaft: [-0.663, -0.5, 0.557], blade: [0.383, -0.866, -0.321] },
  { t: 0.67, grip: [-0.079, 0.586, 0.547], shaft: [-0.755, -0.557, 0.346], blade: [0.439, -0.821, -0.366], d: 0.301 },
  { t: 0.82, grip: [-0.08, 0.58, 0.53], shaft: [-0.722, -0.579, 0.379], blade: [0.45, -0.809, -0.378], stop: true },
  { t: 1.0, grip: [-0.05, 0.8, 0.42], shaft: [-0.766, 0.035, 0.642], blade: [-0.027, -0.999, 0.022] },
  { t: 1.25, ...AXE_GUARD },
];
// ... and the body that goes with it: raised high over the right shoulder, then chopped down in front on a long lunge
// (the arms are for rigs without the arm IK)
const AXE_CHOP_KEYS = [
  { t: 0, ...AB },
  axk(0.42, { pos: [0, -0.02, -0.06], hips: [-0.08, -0.35, 0], spine: [-0.2, -0.25, 0], chest: [-0.15, -0.15, 0], neck: [0, 0.25, 0], head: [0, 0.3, 0],
    armR: [-2.75, 0, -0.35], elbowR: [-1.1, 0, 0], legL: [-0.3, 0, 0.12], kneeL: [0.25, 0, 0], legR: [0.2, -0.3, -0.12], kneeR: [0.2, 0, 0] },
    [-0.25, 0.75, -0.6], chopEdge([-0.25, 0.75, -0.6]), { stop: true }),
  axk(0.6, { pos: [0, -0.15, 0.18], hips: [0.22, 0.05, 0], spine: [0.5, 0, 0], chest: [0.25, 0, 0], neck: [-0.1, 0, 0], head: [-0.25, 0, 0],
    armR: [-1.0, 0, 0.3], elbowR: [-0.35, 0, 0], legL: [-0.8, -0.1, 0.12], kneeL: [0.9, 0, 0], legR: [0.45, -0.2, -0.1], kneeR: [0.45, 0, 0] },
    [0.05, -0.65, 0.75], chopEdge([0.05, -0.65, 0.75])),
  axk(0.82, { pos: [0, -0.16, 0.18], hips: [0.23, 0.05, 0], spine: [0.52, 0, 0], chest: [0.26, 0, 0], neck: [-0.1, 0, 0], head: [-0.25, 0, 0],
    armR: [-0.95, 0, 0.3], elbowR: [-0.35, 0, 0] },
    [0.05, -0.7, 0.7], chopEdge([0.05, -0.7, 0.7]), { stop: true }),
  { t: 1.25, ...AB },
];
// keys (or a path) put on another clip's time line: [[time before, time after], ...], linearly in between (the poses
// stay the ones measured, only faster or slower)
const warpTimes = (keys, map) => keys.map((k) => {
  let i = 0;
  while (i < map.length - 2 && k.t > map[i + 1][0]) i++;
  const [a0, b0] = map[i], [a1, b1] = map[i + 1];
  return { ...k, t: b0 + (b1 - b0) * (k.t - a0) / (a1 - a0) };
});
// the axe's own versions of the sword skills that chop: Armor Break is the chop, quicker; Crushing Blow the chop
// raised through a leap and smashed down on landing (the leap as the sword's: 0.85 up, 0.6 forward)
const ARMOR_BREAK_T = [[0, 0], [0.42, 0.22], [0.6, 0.37], [0.82, 0.55], [1.25, 0.8]];
const MIGHTY_BLOW_T = [[0, 0], [0.42, 0.42], [0.6, 0.62], [0.82, 0.85], [1.25, 1.15]];
const MIGHTY_BLOW_KEYS = (() => {
  const keys = warpTimes(AXE_CHOP_KEYS, MIGHTY_BLOW_T);
  const at = (t) => keys.find((k) => Math.abs(k.t - t) < 1e-6);
  keys.splice(1, 0, { t: 0.18, ...AB, pos: [0, -0.18, 0], legL: [-0.9, 0, 0.1], kneeL: [1.4, 0, 0], footL: [0.3, 0, 0], legR: [-0.3, 0, -0.1], kneeR: [1.2, 0, 0], footR: [0.3, 0, 0] });
  Object.assign(at(0.42), { root: [0, 0.85, 0.35], legL: [-0.8, 0, 0.1], kneeL: [1.3, 0, 0], legR: [0.2, 0, -0.1], kneeR: [1.1, 0, 0] });
  for (const t of [0.62, 0.85, 1.15]) Object.assign(at(t), { root: [0, 0, 0.6] });
  return keys;
})();
// ... its path: the chop on this time line, except that crouched for the leap (the head lower) the fists go up
// straighter and a little further out, and coming down with the legs tucked the shaft stands upright a moment longer,
// clear of the pelvis (measured clear with the built axes and the poleaxe, whose ends differ in length)
const MIGHTY_BLOW_PATH = [
  { t: 0, ...AXE_GUARD },
  { t: 0.12, grip: [-0.06, 1.13, 0.28], shaft: [-0.61, 0.69, 0.4], blade: [-0.515, -0.7, 0.49], d: 0.27 },
  { t: 0.18, grip: [-0.104, 1.2, 0.271], shaft: [-0.355, 0.934, 0.033], blade: [-0.736, -0.301, 0.606], d: 0.246 },
  { t: 0.2, grip: [-0.13, 1.22, 0.24], shaft: [-0.098, 0.995, -0.015], blade: [-0.783, -0.068, 0.618], d: 0.24 },
  { t: 0.28, grip: [-0.1, 1.33, 0.08], shaft: [0.1, 0.992, -0.08], blade: [-0.72, 0.1, 0.68], d: 0.23 },
  { t: 0.42, grip: [-0.1, 1.45, -0.08], shaft: [0.324, 0.906, -0.272], blade: [-0.694, 0.423, 0.583], d: 0.22, stop: true },
  { t: 0.47, grip: [-0.1, 1.368, 0.124], shaft: [-0.011, 1, -0.001], blade: [-0.653, -0.007, 0.757], d: 0.234 },
  { t: 0.487, grip: [-0.1, 1.32, 0.2], shaft: [-0.544, 0.837, 0.064], blade: [-0.637, -0.353, 0.642], d: 0.25 },
  { t: 0.531, grip: [-0.1, 1.15, 0.4], shaft: [-0.69, 0.633, 0.352], blade: [-0.492, -0.766, 0.413], d: 0.26 },
  { t: 0.587, grip: [-0.086, 0.769, 0.518], shaft: [-0.827, -0.197, 0.526], blade: [0.15, -0.98, -0.132], d: 0.289 },
  { t: 0.62, grip: [-0.08, 0.62, 0.55], shaft: [-0.663, -0.5, 0.557], blade: [0.383, -0.866, -0.321] },
  { t: 0.693, grip: [-0.079, 0.586, 0.547], shaft: [-0.755, -0.557, 0.346], blade: [0.439, -0.821, -0.366], d: 0.301 },
  { t: 0.85, grip: [-0.08, 0.58, 0.53], shaft: [-0.722, -0.579, 0.379], blade: [0.45, -0.809, -0.378], stop: true },
  { t: 0.976, grip: [-0.05, 0.8, 0.42], shaft: [-0.766, 0.035, 0.642], blade: [-0.027, -0.999, 0.022] },
  { t: 1.15, ...AXE_GUARD },
];
const AXE_SKILL = { attack3: 'axe_armor_break', mighty_blow: 'axe_mighty_blow' };
// dual-blade skill poses: a slash with the right blade across to the left (the left blade drawn back high for the
// next one), and the mirror of it (for the flurry of Thousand Cuts)
const DB = P_DUAL_BATTLE;
const FL_R = { hips: [0, 0.55, 0], spine: [0.2, 0.4, 0], chest: [0.06, 0.22, 0], armR: [-1.45, 0, 0.75], elbowR: [-0.1, 0, 0], handR: [1.5, 0, 0], armL: [-1.35, 0, 1.2], elbowL: [-0.45, 0, 0], handL: [1.45, 0, 0] };
const FL_L = { hips: [0, -0.5, 0], spine: [0.2, -0.4, 0], chest: [0.06, -0.22, 0], armL: [-1.45, 0, -0.75], elbowL: [-0.1, 0, 0], handL: [1.5, 0, 0], armR: [-1.35, 0, -1.2], elbowR: [-0.45, 0, 0], handR: [1.45, 0, 0] };
const FL_LUNGE = (z) => ({ pos: [0, -0.1, z], legL: [-0.7, -0.1, 0.12], kneeL: [0.85, 0, 0], legR: [0.4, -0.2, -0.12], kneeR: [0.45, 0, 0] });

export const CLIPS = {
  // 3-hit basic combo — hand x≈1.5 makes the blade extend the forearm
  attack1: new Clip('attack1', {
    duration: 0.62, base: B, expression: 'angry', sword: [0.13, 0.36],
    events: [{ t: 0.25, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.14, e: 'out', pos: [0, -0.02, -0.03], hips: [0, -0.35, 0], spine: [-0.05, -0.3, 0], chest: [-0.1, -0.2, 0], armR: [-2.6, 0, -0.85], elbowR: [-0.35, 0, 0], handR: [1.0, 0, 0], armL: [-0.6, 0, 0.5], elbowL: [-1.3, 0, 0] },
      { t: 0.27, e: 'snap', pos: [0, -0.1, 0.14], hips: [0.05, 0.55, 0], spine: [0.3, 0.35, 0], chest: [0.2, 0.2, 0], armR: [-0.55, 0, 0.55], elbowR: [-0.1, 0, 0], handR: [1.35, 0, 0], armL: [0.3, 0, 0.7], elbowL: [-0.5, 0, 0], legL: [-0.7, -0.2, 0.1], kneeL: [0.8, 0, 0] },
      { t: 0.4, e: 'out', pos: [0, -0.09, 0.12], hips: [0.05, 0.62, 0], spine: [0.32, 0.4, 0], armR: [-0.45, 0, 0.65], handR: [1.4, 0, 0] },
      { t: 0.62, ...B },
    ],
  }),
  attack2: new Clip('attack2', {
    duration: 0.6, base: B, expression: 'angry', sword: [0.11, 0.34],
    events: [{ t: 0.23, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.12, e: 'out', hips: [0, 0.7, 0], spine: [0.1, 0.4, 0], chest: [0.05, 0.25, 0], armR: [-1.45, 0, 0.75], elbowR: [-0.5, 0, 0], handR: [1.5, 0, 0], armL: [-0.3, 0, 0.3], elbowL: [-1.5, 0, 0] },
      { t: 0.25, e: 'snap', pos: [0, -0.07, 0.1], hips: [0, -0.55, 0], spine: [0.15, -0.35, 0], chest: [0.05, -0.25, 0], armR: [-1.5, 0, -1.25], elbowR: [-0.05, 0, 0], handR: [1.5, 0, 0], armL: [0.1, 0, 0.9], elbowL: [-0.4, 0, 0], legL: [-0.55, -0.1, 0.1], kneeL: [0.6, 0, 0] },
      { t: 0.38, e: 'out', hips: [0, -0.65, 0], spine: [0.15, -0.42, 0], armR: [-1.45, 0, -1.4] },
      { t: 0.6, ...B },
    ],
  }),
  attack3: new Clip('attack3', {
    duration: 0.8, base: B, expression: 'angry', sword: [0.22, 0.46],
    events: [{ t: 0.36, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.22, e: 'out', pos: [0, 0.02, -0.05], hips: [-0.15, 0.1, 0], spine: [-0.25, 0, 0], chest: [-0.2, 0, 0], neck: [-0.1, 0, 0], armR: [-3.0, 0, -0.25], elbowR: [-0.9, 0, 0], handR: [0.2, 0, 0], armL: [-2.8, 0, 0.3], elbowL: [-1.2, 0, 0], legL: [-0.3, 0, 0.1], kneeL: [0.2, 0, 0] },
      { t: 0.37, e: 'snap', pos: [0, -0.16, 0.2], hips: [0.25, 0.1, 0], spine: [0.45, 0, 0], chest: [0.25, 0, 0], neck: [0.1, 0, 0], armR: [-0.8, 0, -0.1], elbowR: [-0.1, 0, 0], handR: [1.25, 0, 0], armL: [-0.75, 0, 0.15], elbowL: [-0.4, 0, 0], legL: [-0.95, 0, 0.1], kneeL: [1.05, 0, 0], legR: [0.55, -0.2, -0.1], kneeR: [0.5, 0, 0] },
      { t: 0.55, e: 'out', pos: [0, -0.15, 0.18], hips: [0.3, 0.1, 0], spine: [0.5, 0, 0], armR: [-0.6, 0, -0.1], elbowR: [-0.05, 0, 0], handR: [1.3, 0, 0] },
      { t: 0.8, ...B },
    ],
  }),
  // Power Slash: big wind-up to the right, wide horizontal sweep to the left
  power_slash: new Clip('power_slash', {
    duration: 1.0, base: B, expression: 'angry', sword: [0.34, 0.62],
    events: [{ t: 0.46, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.32, e: 'inOut', pos: [0, -0.14, -0.08], hips: [0, -1.0, 0], spine: [0.15, -0.45, 0], chest: [0.05, -0.3, 0], head: [0, 0.9, 0], armR: [-1.45, 0, -1.55], elbowR: [-0.25, 0, 0], handR: [1.5, 0, 0], armL: [-1.3, 0, 0.3], elbowL: [-1.4, 0, 0], legL: [-0.6, 0.3, 0.2], kneeL: [0.9, 0, 0], legR: [0.4, -0.5, -0.1], kneeR: [0.8, 0, 0] },
      { t: 0.48, e: 'snap', pos: [0, -0.1, 0.25], hips: [0.05, 0.9, 0], spine: [0.2, 0.45, 0], chest: [0.1, 0.3, 0], head: [0, -0.8, 0], armR: [-1.5, 0, 0.75], elbowR: [-0.05, 0, 0], handR: [1.5, 0, 0], armL: [0.2, 0, 1.2], elbowL: [-0.3, 0, 0], legL: [-0.8, -0.3, 0.1], kneeL: [0.9, 0, 0], legR: [0.5, -0.1, -0.2], kneeR: [0.3, 0, 0] },
      { t: 0.7, e: 'out', pos: [0, -0.1, 0.25], hips: [0.05, 1.05, 0], spine: [0.2, 0.5, 0], head: [0, -0.9, 0], armR: [-1.45, 0, 0.9] },
      { t: 1.0, ...B },
    ],
  }),
  // Mighty Blow: jump & overhead smash into the ground
  mighty_blow: new Clip('mighty_blow', {
    duration: 1.15, base: B, expression: 'angry', sword: [0.45, 0.66],
    events: [{ t: 0.62, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.18, e: 'out', pos: [0, -0.18, 0], hips: [0.2, 0.2, 0], spine: [0.3, 0, 0], armR: [-0.4, 0, -0.3], elbowR: [-0.9, 0, 0], handR: [0.9, 0, 0], legL: [-0.9, 0, 0.1], kneeL: [1.4, 0, 0], legR: [-0.3, 0, -0.1], kneeR: [1.2, 0, 0], footL: [0.3, 0, 0], footR: [0.3, 0, 0] },
      { t: 0.42, e: 'out', root: [0, 0.85, 0.35], pos: [0, 0, 0], hips: [-0.2, 0, 0], spine: [-0.35, 0, 0], chest: [-0.25, 0, 0], neck: [-0.15, 0, 0], armR: [-3.1, 0, -0.2], elbowR: [-1.0, 0, 0], handR: [0.1, 0, 0], armL: [-3.0, 0, 0.2], elbowL: [-1.3, 0, 0], legL: [-0.8, 0, 0.1], kneeL: [1.3, 0, 0], legR: [0.2, 0, -0.1], kneeR: [1.1, 0, 0] },
      { t: 0.62, e: 'in', root: [0, 0, 0.6], pos: [0, -0.28, 0.1], hips: [0.4, 0, 0], spine: [0.55, 0, 0], chest: [0.3, 0, 0], neck: [0.2, 0, 0], armR: [-0.7, 0, -0.1], elbowR: [-0.05, 0, 0], handR: [1.35, 0, 0], armL: [-0.7, 0, 0.1], elbowL: [-0.3, 0, 0], legL: [-1.25, 0, 0.15], kneeL: [1.7, 0, 0], legR: [0.5, 0, -0.1], kneeR: [1.4, 0, 0] },
      { t: 0.85, e: 'out', root: [0, 0, 0.6], pos: [0, -0.26, 0.1], hips: [0.4, 0, 0] },
      { t: 1.15, e: 'inOut', root: [0, 0, 0.6], ...B },
    ],
  }),
  // Whirlwind: two full spins with the sword extended
  whirlwind: new Clip('whirlwind', {
    duration: 1.2, base: B, expression: 'angry', sword: [0.15, 0.97],
    events: [{ t: 0.4, name: 'hit' }, { t: 0.8, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.15, e: 'out', pos: [0, -0.12, 0], hips: [0, 0.9, 0], spine: [0.1, 0.3, 0], armR: [-1.5, 0, -0.9], elbowR: [-0.05, 0, 0], handR: [1.5, 0, 0], armL: [-1.4, 0, 1.3], elbowL: [-0.2, 0, 0] },
      { t: 0.55, e: 'linear', pos: [0, -0.12, 0], hips: [0, 0.9 + Math.PI * 2, 0], spine: [0.1, 0.3, 0] },
      { t: 0.95, e: 'linear', pos: [0, -0.12, 0], hips: [0, 0.9 + Math.PI * 4, 0], spine: [0.1, 0.3, 0] },
      { t: 1.2, e: 'out', ...B, hips: [0, 0.42 + Math.PI * 4, 0] },
    ],
  }),
  // Leap strike: dash forward with a rising slash
  leap_strike: new Clip('leap_strike', {
    duration: 0.95, base: B, expression: 'angry', sword: [0.3, 0.56],
    events: [{ t: 0.44, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.14, e: 'out', pos: [0, -0.2, 0], spine: [0.45, 0, 0], armR: [0.5, 0, -0.5], elbowR: [-0.4, 0, 0], handR: [1.6, 0, 0], legL: [-0.9, 0, 0.1], kneeL: [1.3, 0, 0], legR: [0.2, 0, -0.1], kneeR: [1.2, 0, 0] },
      { t: 0.34, e: 'out', root: [0, 0.5, 1.5], pos: [0, 0, 0], hips: [-0.15, 0.3, 0], spine: [0.3, 0, 0], armR: [0.6, 0, -0.6], elbowR: [-0.2, 0, 0], handR: [1.6, 0, 0], armL: [0.6, 0, 0.5], legL: [-1.1, 0, 0.1], kneeL: [1.6, 0, 0], legR: [0.6, 0, -0.1], kneeR: [1.5, 0, 0] },
      { t: 0.46, e: 'snap', root: [0, 0.2, 2.4], hips: [-0.2, -0.3, 0], spine: [-0.25, -0.2, 0], chest: [-0.2, 0, 0], armR: [-2.8, 0, -0.4], elbowR: [-0.1, 0, 0], handR: [1.4, 0, 0], armL: [-0.4, 0, 1.0], legL: [-0.6, 0, 0.1], kneeL: [0.9, 0, 0], legR: [0.4, 0, -0.1], kneeR: [0.8, 0, 0] },
      { t: 0.62, e: 'in', root: [0, 0, 2.6], pos: [0, -0.1, 0], hips: [0.1, 0, 0], spine: [0.2, 0, 0], armR: [-2.2, 0, -0.5], elbowR: [-0.3, 0, 0] },
      { t: 0.95, e: 'inOut', root: [0, 0, 2.6], ...B },
    ],
  }),
  // Stun bash: pommel thrust (blade pointing back along the forearm)
  stun_bash: new Clip('stun_bash', {
    duration: 0.75, base: B, expression: 'angry',
    events: [{ t: 0.3, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.18, e: 'out', hips: [0, 0.7, 0], spine: [0, 0.4, 0], armR: [-0.3, 0, -0.6], elbowR: [-2.0, 0, 0], handR: [-1.5, 0, 0], armL: [-1.0, 0, 0.3], elbowL: [-1.8, 0, 0] },
      { t: 0.3, e: 'snap', pos: [0, -0.06, 0.2], hips: [0, -0.3, 0], spine: [0.3, -0.3, 0], armR: [-1.45, 0, -0.1], elbowR: [-0.2, 0, 0], handR: [-1.5, 0, 0], armL: [-1.4, 0, 0.1], elbowL: [-0.6, 0, 0], legL: [-0.7, 0, 0.1], kneeL: [0.7, 0, 0] },
      { t: 0.5, e: 'out', pos: [0, -0.06, 0.18] },
      { t: 0.75, ...B },
    ],
  }),
  // War cry / provoke
  provoke: new Clip('provoke', {
    duration: 1.1, base: B, expression: 'angry',
    events: [{ t: 0.35, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.2, e: 'out', pos: [0, -0.1, 0], spine: [0.35, 0, 0], chest: [0.2, 0, 0], armR: [-0.3, 0, -0.5], elbowR: [-1.2, 0, 0], armL: [-0.3, 0, 0.5], elbowL: [-1.5, 0, 0] },
      { t: 0.38, e: 'snap', pos: [0, 0.02, 0], hips: [0, 0, 0], spine: [-0.3, 0, 0], chest: [-0.25, 0, 0], neck: [-0.2, 0, 0], head: [-0.25, 0, 0], armR: [-0.4, 0, -1.3], elbowR: [-0.3, 0, 0], handR: [1.5, 0, 0], armL: [-0.4, 0, 1.3], elbowL: [-0.6, 0, 0], legL: [-0.4, 0, 0.35], legR: [0.2, 0, -0.35] },
      { t: 0.85, e: 'linear', pos: [0, 0.02, 0], spine: [-0.32, 0, 0], armR: [-0.45, 0, -1.35], armL: [-0.45, 0, 1.35] },
      { t: 1.1, ...B },
    ],
  }),
  // Buff: raise sword to the sky
  buff: new Clip('buff', {
    duration: 1.0, base: B,
    events: [{ t: 0.45, name: 'hit' }],
    keys: [
      { t: 0, ...B },
      { t: 0.3, e: 'out', pos: [0, -0.02, 0], hips: [0, 0, 0], spine: [-0.1, 0, 0], chest: [-0.12, 0, 0], head: [-0.35, 0, 0], armR: [-3.05, 0, -0.1], elbowR: [-0.05, 0, 0], handR: [1.5, 0, 0], armL: [-0.2, 0, 0.6], elbowL: [-0.8, 0, 0], legL: [0, 0, 0.1], kneeL: [0, 0, 0], legR: [0, 0, -0.1], kneeR: [0, 0, 0] },
      { t: 0.7, e: 'linear', pos: [0, -0.02, 0], spine: [-0.14, 0, 0], armR: [-3.1, 0, -0.08] },
      { t: 1.0, ...B },
    ],
  }),
  hit: new Clip('hit', {
    duration: 0.35, base: B, expression: 'hurt',
    keys: [
      { t: 0, ...B },
      { t: 0.08, e: 'snap', pos: [0, -0.02, -0.08], hips: [-0.15, 0.4, 0], spine: [-0.25, -0.1, 0], chest: [-0.15, 0, 0], head: [-0.3, 0.2, 0] },
      { t: 0.35, ...B },
    ],
  }),
  pickup: new Clip('pickup', {
    duration: 0.8, base: P_IDLE,
    events: [{ t: 0.4, name: 'hit' }],
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.35, e: 'out', pos: [0, -0.28, 0], spine: [0.6, 0, 0], chest: [0.3, 0, 0], head: [0.2, 0, 0], armL: [-1.1, 0, 0.15], elbowL: [-0.2, 0, 0], legL: [-0.9, 0, 0.1], kneeL: [1.5, 0, 0], legR: [-0.2, 0, -0.1], kneeR: [1.3, 0, 0], footL: [-0.5, 0, 0], footR: [-0.9, 0, 0] },
      { t: 0.5, pos: [0, -0.28, 0], spine: [0.6, 0, 0], armL: [-0.9, 0, 0.1] },
      { t: 0.8, ...P_IDLE },
    ],
  }),
  levelup: new Clip('levelup', {
    duration: 1.6, base: P_IDLE,
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.3, e: 'out', pos: [0, -0.1, 0], spine: [0.2, 0, 0], armL: [-0.3, 0, 0.3], elbowL: [-1.8, 0, 0] },
      { t: 0.55, e: 'outBack', root: [0, 0.35, 0], pos: [0, 0, 0], spine: [-0.2, 0, 0], head: [-0.3, 0, 0], armL: [-3.0, 0, 0.3], elbowL: [-0.1, 0, 0], handL: [0, 0, 0], legL: [-0.4, 0, 0.1], kneeL: [0.8, 0, 0], legR: [0.2, 0, -0.1], kneeR: [0.9, 0, 0] },
      { t: 0.8, e: 'in', root: [0, 0, 0], pos: [0, -0.08, 0], armL: [-3.0, 0, 0.3], legL: [0, 0, 0.1], kneeL: [0.2, 0, 0], legR: [0, 0, -0.1], kneeR: [0.2, 0, 0] },
      { t: 1.25, pos: [0, 0, 0], armL: [-2.9, 0, 0.35] },
      { t: 1.6, ...P_IDLE },
    ],
  }),
  // NPC gestures
  wave: new Clip('wave', {
    duration: 1.6, base: P_IDLE,
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.25, e: 'out', armL: [-0.3, 0, 2.5], elbowL: [-0.6, 0, 0], handL: [0, 0, -0.2] },
      { t: 0.5, armL: [-0.3, 0, 2.5], elbowL: [-0.2, 0, 0] },
      { t: 0.75, armL: [-0.3, 0, 2.5], elbowL: [-0.7, 0, 0] },
      { t: 1.0, armL: [-0.3, 0, 2.5], elbowL: [-0.2, 0, 0] },
      { t: 1.25, armL: [-0.3, 0, 2.5], elbowL: [-0.6, 0, 0] },
      { t: 1.6, ...P_IDLE },
    ],
  }),
  // ---- dual blades: 4-hit combo (right slash, left backhand, X-cross, spinning finisher)
  dual_attack1: new Clip('dual_attack1', {
    duration: 0.46, base: P_DUAL_BATTLE, expression: 'angry', sword: [0.08, 0.3],
    events: [{ t: 0.2, name: 'hit' }],
    keys: [
      { t: 0, ...P_DUAL_BATTLE },
      { t: 0.1, e: 'out', pos: [0, -0.05, -0.03], hips: [0, -0.55, 0], spine: [0.1, -0.35, 0], chest: [0.02, -0.2, 0], armR: [-1.35, 0, -1.35], elbowR: [-0.45, 0, 0], handR: [1.45, 0, 0], armL: [-0.45, 0, 0.45], elbowL: [-1.25, 0, 0], handL: [1.9, 0.2, 0.2] },
      { t: 0.22, e: 'snap', pos: [0, -0.09, 0.14], hips: [0, 0.65, 0], spine: [0.18, 0.45, 0], chest: [0.06, 0.25, 0], armR: [-1.45, 0, 0.75], elbowR: [-0.1, 0, 0], handR: [1.5, 0, 0], armL: [0.25, 0, 0.8], elbowL: [-0.6, 0, 0], legL: [-0.75, -0.2, 0.15], kneeL: [0.85, 0, 0] },
      { t: 0.32, e: 'out', pos: [0, -0.09, 0.14], hips: [0, 0.7, 0], spine: [0.2, 0.5, 0], armR: [-1.4, 0, 0.85], handR: [1.5, 0, 0] },
      { t: 0.46, ...P_DUAL_BATTLE },
    ],
  }),
  dual_attack2: new Clip('dual_attack2', {
    duration: 0.46, base: P_DUAL_BATTLE, expression: 'angry', sword: [0.08, 0.3],
    events: [{ t: 0.2, name: 'hit' }],
    keys: [
      { t: 0, ...P_DUAL_BATTLE },
      { t: 0.1, e: 'out', pos: [0, -0.05, -0.03], hips: [0, 0.75, 0], spine: [0.1, 0.4, 0], chest: [0.02, 0.2, 0], armL: [-1.35, 0, 1.35], elbowL: [-0.45, 0, 0], handL: [1.45, 0, 0], armR: [-0.5, 0, -0.35], elbowR: [-1.3, 0, 0], handR: [1.9, -0.2, -0.2] },
      { t: 0.22, e: 'snap', pos: [0, -0.09, 0.14], hips: [0, -0.45, 0], spine: [0.18, -0.45, 0], chest: [0.06, -0.25, 0], armL: [-1.45, 0, -0.75], elbowL: [-0.1, 0, 0], handL: [1.5, 0, 0], armR: [0.25, 0, -0.8], elbowR: [-0.6, 0, 0], legR: [-0.7, 0.2, -0.15], kneeR: [0.8, 0, 0], legL: [0.3, -0.2, 0.15], kneeL: [0.4, 0, 0] },
      { t: 0.32, e: 'out', pos: [0, -0.09, 0.14], hips: [0, -0.5, 0], spine: [0.2, -0.5, 0], armL: [-1.4, 0, -0.85], handL: [1.5, 0, 0] },
      { t: 0.46, ...P_DUAL_BATTLE },
    ],
  }),
  dual_attack3: new Clip('dual_attack3', {
    duration: 0.62, base: P_DUAL_BATTLE, expression: 'angry', sword: [0.16, 0.4],
    events: [{ t: 0.27, name: 'hit' }, { t: 0.32, name: 'hit' }],
    keys: [
      { t: 0, ...P_DUAL_BATTLE },
      { t: 0.15, e: 'out', pos: [0, 0.03, -0.05], hips: [0, 0.05, 0], spine: [-0.22, 0, 0], chest: [-0.15, 0, 0], head: [-0.2, 0, 0], armR: [-2.75, 0, -0.65], elbowR: [-0.55, 0, 0], handR: [1.2, 0, 0], armL: [-2.75, 0, 0.65], elbowL: [-0.55, 0, 0], handL: [1.2, 0, 0], legL: [-0.2, 0, 0.12], kneeL: [0.2, 0, 0], legR: [0.1, 0, -0.12], kneeR: [0.15, 0, 0] },
      { t: 0.3, e: 'snap', pos: [0, -0.15, 0.2], hips: [0.1, 0.05, 0], spine: [0.45, 0, 0], chest: [0.2, 0, 0], head: [0.1, 0, 0], armR: [-0.75, 0, 0.6], elbowR: [-0.1, 0, 0], handR: [1.45, 0, 0], armL: [-0.75, 0, -0.6], elbowL: [-0.1, 0, 0], handL: [1.45, 0, 0], legL: [-0.95, -0.1, 0.12], kneeL: [1.05, 0, 0], legR: [0.55, -0.2, -0.1], kneeR: [0.5, 0, 0] },
      { t: 0.44, e: 'out', pos: [0, -0.15, 0.2], spine: [0.48, 0, 0], armR: [-0.7, 0, 0.7], armL: [-0.7, 0, -0.7] },
      { t: 0.62, ...P_DUAL_BATTLE },
    ],
  }),
  dual_attack4: new Clip('dual_attack4', {
    duration: 0.82, base: P_DUAL_BATTLE, expression: 'angry', sword: [0.12, 0.72],
    events: [{ t: 0.36, name: 'hit' }, { t: 0.56, name: 'hit' }],
    keys: [
      { t: 0, ...P_DUAL_BATTLE },
      { t: 0.12, e: 'out', pos: [0, -0.13, 0], hips: [0, -0.9, 0], spine: [0.15, -0.4, 0], chest: [0.05, -0.2, 0], armR: [-1.5, 0, -1.3], elbowR: [-0.1, 0, 0], handR: [1.5, 0, 0], armL: [-1.5, 0, 1.3], elbowL: [-0.1, 0, 0], handL: [1.5, 0, 0], legL: [-0.5, 0, 0.25], kneeL: [0.6, 0, 0], legR: [0.2, 0, -0.25], kneeR: [0.5, 0, 0] },
      { t: 0.62, e: 'linear', root: [0, 0.18, 0], pos: [0, -0.13, 0], hips: [0, -0.9 + Math.PI * 2, 0], spine: [0.15, -0.4, 0], armR: [-1.5, 0, -1.35], armL: [-1.5, 0, 1.35] },
      { t: 0.82, e: 'out', root: [0, 0, 0], ...P_DUAL_BATTLE, hips: [0, 0.3 + Math.PI * 2, 0] },
    ],
  }),
  // ---- dual-blade skills (SKILLS twin_fang ... thousand_cuts)
  // Twin Fang: the right blade across, then the left one back
  dual_twinfang: new Clip('dual_twinfang', {
    duration: 0.62, base: DB, expression: 'angry', sword: [0.05, 0.44],
    events: [{ t: 0.16, name: 'hit' }, { t: 0.34, name: 'hit' }],
    keys: [
      { t: 0, ...DB },
      { t: 0.07, e: 'out', pos: [0, -0.05, -0.03], hips: [0, -0.5, 0], spine: [0.1, -0.3, 0], armR: [-1.35, 0, -1.35], elbowR: [-0.45, 0, 0], handR: [1.45, 0, 0], armL: [-0.45, 0, 0.45], elbowL: [-1.25, 0, 0] },
      { t: 0.17, e: 'snap', ...FL_LUNGE(0.1), ...FL_R },
      { t: 0.35, e: 'snap', ...FL_LUNGE(0.16), ...FL_L, armR: [0.25, 0, -0.8], elbowR: [-0.6, 0, 0] },
      { t: 0.46, e: 'out', ...FL_LUNGE(0.16), ...FL_L, armL: [-1.4, 0, -0.85], armR: [0.25, 0, -0.8], elbowR: [-0.6, 0, 0] },
      { t: 0.62, ...DB },
    ],
  }),
  // Venom Edge: both blades drawn back at the hips, then a lunging double thrust
  dual_venom: new Clip('dual_venom', {
    duration: 0.8, base: DB, expression: 'angry', sword: [0.22, 0.46],
    events: [{ t: 0.36, name: 'hit' }],
    keys: [
      { t: 0, ...DB },
      { t: 0.2, e: 'out', pos: [0, -0.1, -0.08], hips: [0, 0, 0], spine: [0.05, 0, 0], chest: [-0.05, 0, 0], armR: [0.35, 0, -0.35], elbowR: [-1.6, 0, 0], handR: [1.45, 0, 0], armL: [0.35, 0, 0.35], elbowL: [-1.6, 0, 0], handL: [1.45, 0, 0], legL: [-0.6, 0, 0.15], kneeL: [0.9, 0, 0], legR: [0.2, 0, -0.15], kneeR: [0.7, 0, 0] },
      { t: 0.36, e: 'snap', pos: [0, -0.14, 0.3], hips: [0.15, 0, 0], spine: [0.35, 0, 0], chest: [0.1, 0, 0], head: [0.05, 0, 0], armR: [-1.55, 0.15, 0.05], elbowR: [-0.05, 0, 0], handR: [1.45, 0, 0], armL: [-1.55, -0.15, -0.05], elbowL: [-0.05, 0, 0], handL: [1.45, 0, 0], legL: [-1.0, 0, 0.12], kneeL: [1.1, 0, 0], legR: [0.6, 0, -0.12], kneeR: [0.4, 0, 0] },
      { t: 0.52, e: 'out', pos: [0, -0.14, 0.3], spine: [0.37, 0, 0], armR: [-1.5, 0.12, 0.05], armL: [-1.5, -0.12, -0.05] },
      { t: 0.8, ...DB },
    ],
  }),
  // Wind Step: arms flung wide, a light hop with a twirl, landing low and ready
  dual_flourish: new Clip('dual_flourish', {
    duration: 1.0, base: DB, sword: [0.1, 0.72],
    events: [{ t: 0.55, name: 'hit' }],
    keys: [
      { t: 0, ...DB },
      { t: 0.15, e: 'out', pos: [0, -0.12, 0], armR: [-0.3, 0, -1.4], elbowR: [-0.2, 0, 0], handR: [1.5, 0, 0], armL: [-0.3, 0, 1.4], elbowL: [-0.2, 0, 0], handL: [1.5, 0, 0], legL: [-0.5, 0, 0.15], kneeL: [0.8, 0, 0], legR: [-0.3, 0, -0.15], kneeR: [0.7, 0, 0] },
      { t: 0.55, e: 'linear', root: [0, 0.3, 0], pos: [0, 0, 0], hips: [0, Math.PI * 2, 0], armR: [-0.4, 0, -1.5], elbowR: [-0.1, 0, 0], handR: [1.5, 0, 0], armL: [-0.4, 0, 1.5], elbowL: [-0.1, 0, 0], handL: [1.5, 0, 0], legL: [-0.2, 0, 0.1], kneeL: [0.4, 0, 0], legR: [0.1, 0, -0.1], kneeR: [0.3, 0, 0] },
      { t: 0.75, e: 'in', root: [0, 0, 0], pos: [0, -0.12, 0], hips: [0, Math.PI * 2 + 0.3, 0], spine: [0.25, 0, 0], armR: [-0.9, 0.3, -0.5], elbowR: [-1.2, 0, 0], handR: [0.5, 0, 0], armL: [-0.9, -0.3, 0.5], elbowL: [-1.2, 0, 0], handL: [0.5, 0, 0], legL: [-0.6, 0, 0.2], kneeL: [0.9, 0, 0], legR: [0.2, 0, -0.2], kneeR: [0.6, 0, 0] },
      { t: 1.0, ...DB, hips: [0, DB.hips[1] + Math.PI * 2, 0] },
    ],
  }),
  // Rending Cross: both blades high over the head, crossed — then torn down through the target in an X
  dual_cross: new Clip('dual_cross', {
    duration: 0.9, base: DB, expression: 'angry', sword: [0.26, 0.56],
    events: [{ t: 0.42, name: 'hit' }],
    keys: [
      { t: 0, ...DB },
      { t: 0.26, e: 'out', pos: [0, 0.04, -0.08], hips: [0, 0.05, 0], spine: [-0.28, 0, 0], chest: [-0.2, 0, 0], head: [-0.25, 0, 0], armR: [-2.9, 0, -0.75], elbowR: [-0.6, 0, 0], handR: [1.2, 0, 0], armL: [-2.9, 0, 0.75], elbowL: [-0.6, 0, 0], handL: [1.2, 0, 0], legL: [-0.25, 0, 0.12], kneeL: [0.25, 0, 0], legR: [0.15, 0, -0.12], kneeR: [0.2, 0, 0] },
      { t: 0.42, e: 'snap', pos: [0, -0.18, 0.24], hips: [0.12, 0.05, 0], spine: [0.5, 0, 0], chest: [0.22, 0, 0], head: [0.12, 0, 0], armR: [-0.7, 0, 0.75], elbowR: [-0.1, 0, 0], handR: [1.45, 0, 0], armL: [-0.7, 0, -0.75], elbowL: [-0.1, 0, 0], handL: [1.45, 0, 0], legL: [-1.0, -0.1, 0.12], kneeL: [1.1, 0, 0], legR: [0.6, -0.2, -0.1], kneeR: [0.5, 0, 0] },
      { t: 0.6, e: 'out', pos: [0, -0.18, 0.24], spine: [0.52, 0, 0], armR: [-0.65, 0, 0.85], armL: [-0.65, 0, -0.85] },
      { t: 0.9, ...DB },
    ],
  }),
  // Shadow Step: rising out of a crouch behind the target, both blades reversed and driven down into its back
  dual_backstab: new Clip('dual_backstab', {
    duration: 0.72, base: DB, expression: 'angry', sword: [0.14, 0.36],
    events: [{ t: 0.27, name: 'hit' }],
    keys: [
      { t: 0, ...DB, pos: [0, -0.22, 0], spine: [0.45, 0, 0], legL: [-0.9, 0, 0.15], kneeL: [1.4, 0, 0], legR: [-0.4, 0, -0.15], kneeR: [1.2, 0, 0] },
      { t: 0.14, e: 'out', pos: [0, 0.02, -0.05], hips: [0, 0, 0], spine: [-0.15, 0, 0], chest: [-0.1, 0, 0], armR: [-2.3, 0, -0.5], elbowR: [-1.3, 0, 0], handR: [2.0, 0, 0], armL: [-2.3, 0, 0.5], elbowL: [-1.3, 0, 0], handL: [2.0, 0, 0], legL: [-0.2, 0, 0.1], kneeL: [0.3, 0, 0], legR: [0, 0, -0.1], kneeR: [0.2, 0, 0] },
      { t: 0.27, e: 'snap', pos: [0, -0.16, 0.18], spine: [0.55, 0, 0], chest: [0.25, 0, 0], head: [0.1, 0, 0], armR: [-1.2, 0, -0.15], elbowR: [-0.4, 0, 0], handR: [2.0, 0, 0], armL: [-1.2, 0, 0.15], elbowL: [-0.4, 0, 0], handL: [2.0, 0, 0], legL: [-0.9, 0, 0.12], kneeL: [1.0, 0, 0], legR: [0.5, 0, -0.1], kneeR: [0.5, 0, 0] },
      { t: 0.44, e: 'out', pos: [0, -0.16, 0.18], spine: [0.57, 0, 0] },
      { t: 0.72, ...DB },
    ],
  }),
  // Blade Storm: two quick spins with both blades held out, the feet barely touching the ground
  dual_storm: new Clip('dual_storm', {
    duration: 1.4, base: DB, expression: 'angry', sword: [0.12, 1.2],
    events: [0.3, 0.55, 0.8, 1.05].map((t) => ({ t, name: 'hit' })),
    keys: [
      { t: 0, ...DB },
      { t: 0.12, e: 'out', pos: [0, -0.14, 0], hips: [0, -0.6, 0], spine: [0.12, -0.3, 0], armR: [-1.5, 0, -1.35], elbowR: [-0.1, 0, 0], handR: [1.5, 0, 0], armL: [-1.5, 0, 1.35], elbowL: [-0.1, 0, 0], handL: [1.5, 0, 0], legL: [-0.5, 0, 0.25], kneeL: [0.7, 0, 0], legR: [0.2, 0, -0.25], kneeR: [0.6, 0, 0] },
      { t: 0.62, e: 'linear', root: [0, 0.12, 0], pos: [0, -0.14, 0], hips: [0, -0.6 + Math.PI * 2, 0], spine: [0.12, -0.3, 0], armR: [-1.5, 0, -1.4], armL: [-1.5, 0, 1.4] },
      { t: 1.12, e: 'linear', root: [0, 0.12, 0], pos: [0, -0.14, 0], hips: [0, -0.6 + Math.PI * 4, 0], spine: [0.12, -0.3, 0], armR: [-1.5, 0, -1.4], armL: [-1.5, 0, 1.4] },
      { t: 1.4, e: 'out', root: [0, 0, 0], ...DB, hips: [0, 0.3 + Math.PI * 4, 0] },
    ],
  }),
  // Vanish: down into a crouch behind the crossed blades (the smoke takes the hero at the event)
  dual_vanish: new Clip('dual_vanish', {
    duration: 0.7, base: DB,
    events: [{ t: 0.3, name: 'hit' }],
    keys: [
      { t: 0, ...DB },
      { t: 0.3, e: 'out', pos: [0, -0.28, 0], spine: [0.5, 0, 0], chest: [0.2, 0, 0], head: [0.2, 0, 0], armR: [-1.2, 0.5, 0.3], elbowR: [-1.7, 0, 0], handR: [2.0, 0, 0], armL: [-1.2, -0.5, -0.3], elbowL: [-1.7, 0, 0], handL: [2.0, 0, 0], legL: [-1.0, 0, 0.2], kneeL: [1.6, 0, 0], legR: [-0.5, 0, -0.2], kneeR: [1.4, 0, 0] },
      { t: 0.5, e: 'inOut', pos: [0, -0.22, 0], spine: [0.45, 0, 0] },
      { t: 0.7, ...DB },
    ],
  }),
  // Thousand Cuts: right, left, right, left, right — then both blades high and a last cross
  dual_flurry: new Clip('dual_flurry', {
    duration: 1.34, base: DB, expression: 'angry', sword: [0.04, 1.12],
    events: [0.13, 0.28, 0.43, 0.58, 0.73, 1.0].map((t) => ({ t, name: 'hit' })),
    keys: [
      { t: 0, ...DB },
      { t: 0.05, e: 'out', ...FL_L, pos: [0, -0.06, 0] },
      { t: 0.14, e: 'snap', ...FL_LUNGE(0.06), ...FL_R },
      { t: 0.29, e: 'snap', ...FL_LUNGE(0.1), ...FL_L },
      { t: 0.44, e: 'snap', ...FL_LUNGE(0.14), ...FL_R },
      { t: 0.59, e: 'snap', ...FL_LUNGE(0.18), ...FL_L },
      { t: 0.74, e: 'snap', ...FL_LUNGE(0.22), ...FL_R },
      { t: 0.88, e: 'out', pos: [0, 0.02, 0.12], hips: [0, 0.05, 0], spine: [-0.25, 0, 0], chest: [-0.18, 0, 0], head: [-0.2, 0, 0], armR: [-2.9, 0, -0.75], elbowR: [-0.6, 0, 0], handR: [1.2, 0, 0], armL: [-2.9, 0, 0.75], elbowL: [-0.6, 0, 0], handL: [1.2, 0, 0], legL: [-0.25, 0, 0.12], kneeL: [0.25, 0, 0], legR: [0.15, 0, -0.12], kneeR: [0.2, 0, 0] },
      { t: 1.0, e: 'snap', pos: [0, -0.18, 0.3], hips: [0.12, 0.05, 0], spine: [0.5, 0, 0], chest: [0.22, 0, 0], head: [0.12, 0, 0], armR: [-0.7, 0, 0.75], elbowR: [-0.1, 0, 0], handR: [1.45, 0, 0], armL: [-0.7, 0, -0.75], elbowL: [-0.1, 0, 0], handL: [1.45, 0, 0], legL: [-1.0, -0.1, 0.12], kneeL: [1.1, 0, 0], legR: [0.6, -0.2, -0.1], kneeR: [0.5, 0, 0] },
      { t: 1.14, e: 'out', pos: [0, -0.18, 0.3], spine: [0.52, 0, 0], armR: [-0.65, 0, 0.85], armL: [-0.65, 0, -0.85] },
      { t: 1.34, ...DB },
    ],
  }),
  // ---- two-handed axe: Fiesta's Fighter combo, heavy and slow (the left fist follows the shaft by IK). The shaft is
  // long behind the right fist, so the strokes are measured clear of the body all the way (dev/axeLab.js)
  // 1: a wide sweep: wound up far round to the right, the whole body turns the axe across the front to the left on a
  // lunge; the fists keep the fight stance's hold, so the long end of the shaft stays outside the left hip throughout
  axe_attack1: new Clip('axe_attack1', {
    duration: 1.3, base: AB, expression: 'angry', sword: [0.42, 0.7], curve: 'smooth', grip: 0.3,
    events: [{ t: 0.45, name: 'swing' }, { t: 0.55, name: 'hit' }],
    keys: [
      { t: 0, ...AB },
      { t: 0.35, ...AB, stop: true, pos: [0.001, -0.09, -0.04], hips: [0.17, -1.0, 0], spine: [-0.03, -0.25, 0], chest: [0.216, -0.15, 0], neck: [0.037, 0.35, 0], head: [-0.067, 0.55, 0],
        legL: [-0.6, -0.04, 0.25], kneeL: [0.7, 0, 0], legR: [-0.15, -0.02, -0.25], kneeR: [0.6, 0, 0] },
      { t: 0.55, ...AB, pos: [0, -0.12, 0.08], hips: [0.2, 0.35, 0], spine: [0, 0.15, 0], chest: [0.25, 0.1, 0], neck: [0.037, -0.1, 0], head: [-0.067, -0.1, 0],
        legL: [-0.75, -0.1, 0.2], kneeL: [0.75, 0, 0], legR: [0.2, -0.3, -0.2], kneeR: [0.35, 0, 0] },
      { t: 0.78, ...AB, stop: true, pos: [0, -0.12, 0.1], hips: [0.17, 0.95, 0], spine: [-0.1, 0.35, 0], chest: [0.2, 0.25, 0], neck: [0.037, -0.45, 0], head: [-0.067, -0.5, 0],
        legL: [-0.7, -0.1, 0.2], kneeL: [0.7, 0, 0], legR: [0.25, -0.35, -0.2], kneeR: [0.4, 0, 0] },
      { t: 1.3, ...AB },
    ],
  }),
  // 2: the chop (AXE_CHOP / AXE_CHOP_KEYS)
  axe_attack2: new Clip('axe_attack2', {
    duration: 1.25, base: AB, expression: 'angry', sword: [0.46, 0.68], curve: 'smooth', grip: 0.3,
    events: [{ t: 0.47, name: 'swing' }, { t: 0.6, name: 'hit' }],
    path: AXE_CHOP, keys: AXE_CHOP_KEYS,
  }),
  // the skills that chop, in the axe's own versions (see AXE_SKILL): Armor Break, Crushing Blow
  axe_armor_break: new Clip('axe_armor_break', {
    duration: 0.8, base: AB, expression: 'angry', sword: [0.22, 0.46], curve: 'smooth', grip: 0.3,
    events: [{ t: 0.26, name: 'swing' }, { t: 0.37, name: 'hit' }],
    path: warpTimes(AXE_CHOP, ARMOR_BREAK_T), keys: warpTimes(AXE_CHOP_KEYS, ARMOR_BREAK_T),
  }),
  axe_mighty_blow: new Clip('axe_mighty_blow', {
    duration: 1.15, base: AB, expression: 'angry', sword: [0.45, 0.66], curve: 'smooth', grip: 0.3,
    events: [{ t: 0.5, name: 'swing' }, { t: 0.62, name: 'hit' }],
    path: MIGHTY_BLOW_PATH, keys: MIGHTY_BLOW_KEYS,
  }),
  // ---- idle showpieces for wandering NPCs (Sir Ratman, Robo)
  // courtly bow: right hand to the chest, left arm swept back
  bow: new Clip('bow', {
    duration: 2.2, base: P_IDLE,
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.45, e: 'out', armR: [-0.9, 0.5, 0.3], elbowR: [-1.9, 0, 0], armL: [0.5, 0, 0.35], elbowL: [-0.2, 0, 0], legR: [0.2, 0, -0.05], kneeR: [0.25, 0, 0] },
      { t: 0.9, e: 'inOut', pos: [0, -0.04, -0.03], spine: [0.45, 0, 0], chest: [0.25, 0, 0], head: [0.3, 0, 0], armR: [-0.95, 0.5, 0.3], elbowR: [-1.95, 0, 0], armL: [0.75, 0, 0.3], elbowL: [-0.15, 0, 0], legL: [-0.15, 0, 0.05], kneeL: [0.2, 0, 0], legR: [0.25, 0, -0.05], kneeR: [0.3, 0, 0] },
      { t: 1.5, e: 'linear', pos: [0, -0.04, -0.03], spine: [0.47, 0, 0], chest: [0.26, 0, 0], head: [0.32, 0, 0], armR: [-0.95, 0.5, 0.3], elbowR: [-1.95, 0, 0], armL: [0.78, 0, 0.3] },
      { t: 2.2, e: 'inOut', ...P_IDLE },
    ],
  }),
  // double-biceps flex
  flex: new Clip('flex', {
    duration: 2.6, base: P_IDLE,
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.4, e: 'outBack', pos: [0, -0.03, 0], spine: [-0.08, 0, 0], chest: [-0.12, 0, 0], head: [-0.15, 0, 0], armL: [0, 0, 1.45], elbowL: [0, 0, 1.75], armR: [0, 0, -1.45], elbowR: [0, 0, -1.75], legL: [0, 0, 0.18], legR: [0, 0, -0.18] },
      { t: 1.1, e: 'inOut', pos: [0, -0.04, 0], spine: [-0.06, 0.25, 0], chest: [-0.12, 0.15, 0], head: [-0.12, -0.3, 0], armL: [0, 0, 1.5], elbowL: [0, 0, 1.85], armR: [0, 0, -1.5], elbowR: [0, 0, -1.85], legL: [0, 0, 0.18], legR: [0, 0, -0.18] },
      { t: 1.9, e: 'inOut', pos: [0, -0.04, 0], spine: [-0.06, -0.25, 0], chest: [-0.12, -0.15, 0], head: [-0.12, 0.3, 0], armL: [0, 0, 1.5], elbowL: [0, 0, 1.9], armR: [0, 0, -1.5], elbowR: [0, 0, -1.9], legL: [0, 0, 0.18], legR: [0, 0, -0.18] },
      { t: 2.6, e: 'inOut', ...P_IDLE },
    ],
  }),
  // shade the eyes and scan the horizon
  lookout: new Clip('lookout', {
    duration: 3.2, base: P_IDLE,
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.45, e: 'out', armL: [-2.2, 0, 0.15], elbowL: [-1.85, 0, 0], handL: [0.3, 0, 0], head: [-0.18, 0.55, 0], neck: [0, 0.2, 0], spine: [0, 0.15, 0] },
      { t: 1.4, e: 'inOut', armL: [-2.2, 0, 0.15], elbowL: [-1.85, 0, 0], handL: [0.3, 0, 0], head: [-0.2, -0.55, 0], neck: [0, -0.2, 0], spine: [0, -0.15, 0] },
      { t: 2.4, e: 'inOut', armL: [-2.2, 0, 0.15], elbowL: [-1.85, 0, 0], handL: [0.3, 0, 0], head: [-0.15, 0.1, 0], neck: [0, 0.05, 0], spine: [0, 0, 0] },
      { t: 3.2, e: 'inOut', ...P_IDLE },
    ],
  }),
  // big stretch with both arms above the head
  stretch: new Clip('stretch', {
    duration: 2.4, base: P_IDLE,
    keys: [
      { t: 0, ...P_IDLE },
      { t: 0.6, e: 'out', root: [0, 0.04, 0], spine: [-0.22, 0, 0], chest: [-0.15, 0, 0], head: [-0.35, 0, 0], armL: [-2.95, 0, 0.25], elbowL: [-0.4, 0, 0], armR: [-2.95, 0, -0.25], elbowR: [-0.4, 0, 0] },
      { t: 1.4, e: 'inOut', root: [0, 0.05, 0], spine: [-0.24, 0, 0.12], chest: [-0.16, 0, 0.1], head: [-0.3, 0, 0.1], armL: [-3.0, 0, 0.3], elbowL: [-0.3, 0, 0], armR: [-3.0, 0, -0.2], elbowR: [-0.3, 0, 0] },
      { t: 2.4, e: 'inOut', ...P_IDLE },
    ],
  }),
  // death falls into P_DEAD and stays
  death: new Clip('death', {
    duration: 1.1, base: B, expression: 'hurt',
    keys: [
      { t: 0, ...B },
      { t: 0.2, e: 'out', pos: [0, -0.05, -0.05], hips: [-0.3, 0.2, 0], spine: [-0.35, 0, 0], head: [-0.4, 0, 0], armR: [-0.4, 0, -0.8], armL: [-0.4, 0, 0.8] },
      { t: 0.55, e: 'in', pos: [0, -0.4, -0.15], hips: [-0.8, 0.1, 0], spine: [-0.1, 0, 0], kneeL: [1.2, 0, 0], kneeR: [1.0, 0, 0], legL: [-0.6, 0, 0.1], legR: [-0.4, 0, -0.1] },
      { t: 0.85, e: 'out', ...P_DEAD },
      { t: 1.1, ...P_DEAD },
    ],
  }),
};

// generic clip names replaced by motion-capture clips on rigs that have them
const MOCAP_ALIAS = { hit: 'mc_Hit_Chest' };

// ------------------------------------------------------------------ animator
export class Animator {
  constructor(rig, { idlePose = P_IDLE, gait = 'sword' } = {}) {
    this.rig = rig;
    this.J = rig.joints;
    this.gait = gait;       // 'sword' (blade trails behind while running) | 'free' (both arms swing)
    this.idlePose = fullPose(idlePose);
    this.baseIdlePose = this.idlePose;
    this.battlePose = P_BATTLE;
    this.style = 'sword';   // weapon style: 'sword' | 'dual' (poses, run cycle and clip re-basing)
    this.groundSpeed = null; // m/s set by the controller (drives the step cadence); null = derive from speed
    this.gaitSpeed = 6.2;    // last real ground speed (the gait keeps its shape while blending out)
    this.lean = 0;          // turn lean (set by the controller from the yaw rate)
    this.air = 0; this.inAir = false; this.airVel = 0; this.landT = 0; this.landK = 0;
    this.t = 0;
    this.speed = 0;         // 0..1 locomotion blend (running)
    this.moveDir = 1;       // 1 forward, -1 backwards
    this.phase = 0;
    this.battle = 0;        // 0..1 blend towards battle stance
    this.battleTarget = 0;
    this.sit = 0; this.sitTarget = 0;
    this.ride = 0; this.rideTarget = 0;   // mounted pose blend
    this.dead = false;
    this.action = null;     // { clip, t, speed, weight, fadeIn, fadeOut, onEvent, firedEvents }
    this.base = emptyPose();
    this.act = emptyPose();
    this.out = emptyPose();
    this.tmp = emptyPose();
    this.blinkT = 2 + Math.random() * 3;
    this.expr = 'open';
    this.rootOffset = new THREE.Vector3();
    this.rootDelta = new THREE.Vector3();   // horizontal root motion this frame (local space)
    this.tailState = (rig.tails || []).map(() => ({ ang: 0, vel: 0, side: 0, sideVel: 0 }));
    this.lastRootPos = null;
    this.accel = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.lookYaw = 0;
    this.poseHook = null;   // optional (basePose, dt) => void, runs after locomotion, before actions are blended in
    this.crossfade = false; // blend interrupted clips into the next one (see play) instead of cutting
    this.shown = emptyPose();
  }

  setStyle(style) {
    if (style === this.style) return;
    this.style = style;
    this.idlePose = style === 'dual' ? P_DUAL_IDLE : style === 'axe' ? P_AXE_IDLE : this.baseIdlePose;
    this.battlePose = style === 'dual' ? P_DUAL_BATTLE : style === 'axe' ? P_AXE_BATTLE : P_BATTLE;
  }

  // live: channels the clip takes verbatim from its base pose follow this character's own pose instead (a wave moves
  // the arm, the rest of the body keeps breathing and shifting its weight)
  play(name, { speed = 1, onEvent = null, fadeIn = 0.06, fadeOut = 0.16, live = false } = {}) {
    if (this.mocap && MOCAP_ALIAS[name] && CLIPS[MOCAP_ALIAS[name]]) name = MOCAP_ALIAS[name];
    if (this.style === 'axe' && AXE_SKILL[name]) name = AXE_SKILL[name];
    let clip = CLIPS[name];
    if (!clip) return null;
    if (this.style !== 'sword' && STYLE_POSES[this.style] && !name.startsWith(this.style + '_') && !name.startsWith('mc_')) clip = restyleClip(clip, this.style);
    const prev = this.action;
    this.action = { clip, t: 0, speed, weight: prev ? prev.weight : 0, fadeIn, fadeOut, onEvent, fired: new Set(), done: false, live };
    // (a stroke takes a two-handed axe off the back into both fists; a level-up or a wave leaves it there)
    this.action.inHand = !!(clip.sword || clip.path || name.startsWith('axe_'));
    // (crossfade: a clip that interrupts another starts from the pose shown right now instead of jumping)
    if (this.crossfade && prev && !prev.done && prev.weight > 0.02) {
      const from = emptyPose();
      copyPose(this.shown, from);
      Object.assign(this.action, { weight: 1, from, xf: Math.max(fadeIn, 0.22) });
    }
    return this.action;
  }
  get busy() { return !!(this.action && !this.action.done && this.action.t < this.action.clip.duration - this.action.fadeOut * 0.5); }
  // where the right fist holds its weapon now, as a path key (the character's frame: grip, shaft and blade side)
  gripNow() {
    const r = this.rig, h = r.weaponHolder;
    r.root.updateMatrixWorld(true);
    const p = r.body.worldToLocal(h.getWorldPosition(new THREE.Vector3()));
    const q = r.body.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(h.getWorldQuaternion(new THREE.Quaternion()));
    return { p: p.toArray(), s: new THREE.Vector3(0, 1, 0).applyQuaternion(q).toArray(), b: new THREE.Vector3(-1, 0, 0).applyQuaternion(q).toArray(), d: r.twoHandState ? r.twoHandState.d : GRIP_FIGHT };
  }
  stop() { if (this.action) this.action.done = true; }
  // a soft stop: the running clip fades out over `fade` seconds
  release(fade = 0.3) { const a = this.action; if (a && !a.done && !a.release) { a.release = fade; a.relT = 0; } }

  die() { this.dead = true; this.play(this.mocap && CLIPS.mc_Death01 ? 'mc_Death01' : 'death'); }
  revive() { this.dead = false; this.action = null; }

  // ---------------------------------------------------------------- motion-capture locomotion
  // Rigs given a clip library (see mocap.js) stand, walk and run with real motion clips: idle / fight stance,
  // walk <-> jog blended by speed with a shared, phase-locked cycle whose playback rate follows the ground
  // speed (planted feet do not slide). Weapon holding arms are layered on top of the mocap body.
  useMocap(lib) {
    this.mocap = lib;
    this.mc = { idleT: Math.random() * 2, phase: 0, airT: 0, w: 0, stop: null };
    this.mcA = emptyPose(); this.mcB = emptyPose(); this.mcW = emptyPose();
  }
  armStyle() {
    if (this.gait === 'free') return null;
    if (this.style === 'dual' || this.style === 'axe') return this.style;
    return this.rig.weapon && this.rig.weapon.visible ? 'sword' : null;
  }
  mocapLocomotion(dt) {
    const J = this.base, C = this.mocap.clips, M = this.mocap.meta;
    const A = this.mcA, B = this.mcB, W = this.mcW;
    const s = this.speed, sc = this.rig.scale || 1;
    const G = this.rig.legGeo;
    const legW = (G ? G.thigh + G.shin : 0.75) * sc;
    const v = this.groundSpeed ?? s * 6.2;
    // (a hero pushing off from a stand starts with walking steps; the pace is kept while settling after a stop)
    if (v > 0.05) this.gaitSpeed = Math.max(0.3, v);
    const gv = this.gaitSpeed;
    // standing: relaxed idle, crossfading into a ready fight stance in combat
    this.mc.idleT += dt;
    C.Idle_Loop.sample(this.mc.idleT % C.Idle_Loop.duration, J);
    // (the axe fights from an upright stance with the weapon levelled: its body keeps the idle)
    if (this.battle > 0.01 && C.Sword_Idle && this.style !== 'axe') { C.Sword_Idle.sample(this.mc.idleT % C.Sword_Idle.duration, A); blendPose(J, A, this.battle, J); }
    // moving: walk <-> jog
    const walk = C.Walk_Loop, run = C.Jog_Fwd_Loop, mw = M.Walk_Loop, mr = M.Jog_Fwd_Loop;
    const natW = Math.max(0.3, mw.speedLeg * legW), natR = Math.max(1, mr.speedLeg * legW);
    // walk -> jog blend (heavy walkers set walkOnly: they stride faster instead of breaking into a jog)
    const k = this.walkOnly ? 0 : clamp((gv - natW * 1.15) / (natR * 0.7 - natW * 1.15), 0, 1);
    const rateW = clamp(gv / natW, 0.6, 1.9), rateR = clamp(gv / natR, 0.7, 1.6);
    const f = lerp(rateW / walk.duration, rateR / run.duration, k);   // gait cycles per second
    const mc = this.mc;
    let w = Math.min(1, s * 3.4);
    if (v > 0.05 && s > 0.01) {
      mc.phase += dt * f * (this.moveDir < 0 ? -0.8 : 1);
      mc.stop = null;
      mc.w = w;
    } else if (mc.w > 0.02) {
      // stopping: instead of freezing mid-stride, the step runs on to the next passing position (phase .25 / .75:
      // one foot planted under the body, the other beside it) while the gait blends into the stand
      if (!mc.stop) {
        const p0 = mc.phase, target = 0.25 + 0.5 * Math.ceil((p0 - 0.25 + 0.03) / 0.5);
        mc.stop = { t: 0, p0, dist: target - p0, dur: clamp((target - p0) / Math.max(f, 0.8), 0.16, 0.34), w0: mc.w };
      }
      const st = mc.stop;
      st.t = Math.min(st.dur, st.t + dt);
      const x = st.t / st.dur;
      mc.phase = st.p0 + st.dist * (1 - (1 - x) * (1 - x));        // eases into the planted position
      w = st.w0 * (1 - smoothstep(0.3, 1, x));
      if (x >= 1) mc.w = 0;
    } else { mc.stop = null; w = 0; }
    const ph = ((mc.phase % 1) + 1) % 1;
    walk.sample(((ph + mw.contact) % 1) * walk.duration, A);
    run.sample(((ph + mr.contact) % 1) * run.duration, B);
    blendPose(A, B, k, W);
    blendPose(J, W, w, J);
    // lean into turns
    const ln = this.lean * s;
    J.hips[2] -= ln * 0.4; J.spine[2] -= ln * 0.3; J.head[2] += ln * 0.25;
    // airborne: mid-air pose from the jump clip
    if (this.air > 0.001 && C.Jump_Loop) {
      this.mc.airT += dt;
      C.Jump_Loop.sample((0.35 + this.mc.airT * 0.7) % C.Jump_Loop.duration, A);
      blendPose(J, A, this.air * 0.85, J);
    } else this.mc.airT = 0;
    // weapon arms layered on the mocap body: channels a style defines replace the clip's, the others keep the
    // natural mocap arm swing (dual blades: arms swing, hands hold the blades in reverse grip along the forearms)
    const arms = this.armStyle();
    if (arms) {
      const set = WEAPON_ARMS[arms];
      const run = this.runOverride ? { ...set.run, ...this.runOverride } : set.run;
      const rw = set.runWeight ?? 1;
      // arms first (clip swing, partly pulled towards the style's run pose), then the hands
      for (const pass of [0, 1]) {
        for (const ch of ARM_CH) {
          const isHand = ch.startsWith('hand');
          if (isHand !== (pass === 1)) continue;
          const side = ch.slice(-1);
          const aimed = isHand && set.aim && set.aim[side];
          if (aimed && w > 0.001) {
            // the weapon keeps its orientation relative to the chest: hand = (arm * elbow)^-1 * aim
            eulerQ(J['arm' + side], _qa); eulerQ(J['elbow' + side], _qb);
            _qa.multiply(_qb);
            _qa.invert().multiply(set.aim[side]);
            _eu.setFromQuaternion(_qa, 'YXZ');
            _aimOut[side] = [_eu.x, _eu.y, _eu.z];
          }
          const idleC = set.idle[ch];
          const runC = aimed ? _aimOut[side] : run[ch];
          const k = aimed ? 1 : rw;
          if (!idleC && !runC) continue;
          const o = J[ch];
          if (aimed && idleC && w > 0.001) {
            // aimed hand: rotate between the stance grip and the aimed grip on the shortest path (lerping the
            // Euler angles would swing the blade through odd orientations while starting / stopping)
            for (let i = 0; i < 3; i++) _stance[i] = lerp(idleC[i], this.battlePose[ch][i], this.battle);
            eulerQ(_stance, _qa).slerp(eulerQ(runC, _qb), w);
            _eu.setFromQuaternion(_qa, 'YXZ');
            o[0] = _eu.x; o[1] = _eu.y; o[2] = _eu.z;
            continue;
          }
          for (let i = 0; i < 3; i++) {
            const m = o[i];
            const a = idleC ? lerp(idleC[i], this.battlePose[ch][i], this.battle) : m;
            o[i] = lerp(a, runC ? lerp(m, runC[i], k) : m, w);
          }
        }
      }
    }
    this.finishPose(J, dt);
  }

  // procedural locomotion pose into this.base
  locomotion(dt) {
    const J = this.base;
    const s = this.speed;
    // cadence follows the real ground speed so the feet do not slide: one full cycle (two steps) covers
    // strideLen metres (longer strides when running, scaled with the character's size)
    const v = this.groundSpeed ?? s * 6.2;
    const sc = this.rig.scale || 1;
    if (v > 0.3) this.gaitSpeed = v;                                 // gait shape holds while blending out
    const G = this.rig.legGeo;
    const strideLen = G
      ? (G.thigh + G.shin) * sc * Math.min(3.3, 1.2 + 0.32 * v / sc)
      : (1.3 + 1.4 * clamp((v - 1) / 5, 0, 1)) * sc;
    this.phase += dt * (v > 0.05 && s > 0.01 ? (Math.PI * 2 * v) / strideLen : 0) * (!G && this.moveDir < 0 ? 0.85 : 1);
    const ph = this.phase;
    const t = this.t;

    // idle / battle / sit blend
    const idle = this.idlePose;
    blendPose(idle, this.battlePose, this.battle, J);
    // breathing & weight shift
    const br = Math.sin(t * 2.1);
    J.spine[0] += br * 0.015;
    J.chest[0] -= br * 0.02;
    J.head[0] += Math.sin(t * 2.1 + 0.6) * 0.02;
    J.pos[1] += br * 0.004;
    J.hips[2] += Math.sin(t * 0.7) * 0.02 * (1 - this.battle);
    J.armL[2] += Math.sin(t * 2.1) * 0.02;
    if (this.battle > 0.01) {
      J.pos[1] += Math.sin(t * 5) * 0.008 * this.battle;
      J.armR[0] += Math.sin(t * 5 + 1) * 0.03 * this.battle;
    }

    if (s > 0.001) {
      const dir = this.moveDir;
      let sw, cw, legs, pos, runK = 1;
      if (G) {
        // foot-planted gait for skinned rigs: each foot follows a stance / swing path and the legs are solved
        // with 2-bone IK, so the planted foot stays on the ground and slides back exactly at ground speed.
        // Walking keeps a foot on the ground (pelvis highest over the stance leg); running has a flight phase,
        // a heel kick and the pelvis dipping on every landing.
        const legLen = G.thigh + G.shin;
        const vs = this.gaitSpeed / sc;                              // size-normalised speed
        runK = clamp((vs - 1.4) / 2.0, 0, 1);
        const strideLen = legLen * Math.min(3.3, 1.2 + 0.32 * vs);   // one cycle (two steps), model units
        const travelMax = legLen * lerp(0.8, 0.62, runK);
        const D = Math.max(travelMax / strideLen, lerp(0.58, 0.2, runK));    // stance share of the cycle
        const travel = Math.min(travelMax, D * strideLen);
        const u = ((ph / (Math.PI * 2)) % 1 + 1) % 1;
        const bobSign = lerp(1, -1, runK);
        const pelvis = legLen * (-lerp(0.06, 0.045, runK) + lerp(0.02, 0.03, runK) * bobSign * Math.cos(4 * Math.PI * (u - D / 2)));
        const hipsPitch = lerp(0.03, 0.08, runK) * dir;
        const zc = legLen * lerp(0.03, 0.07, runK) * dir;
        const lift = lerp(0.12, 0.42, runK);
        const ks = this.rig.hipY / 0.64;
        legs = {};
        const th = [0, 0];
        footPath(u, D, travel, zc, lift, dir, _footL);
        footPath((u + 0.5) % 1, D, travel, zc, lift, dir, _footR);
        // pelvis turns with the legs (the hip of the leading leg forward); that moves the hip joints fore / aft,
        // which the IK targets compensate so the planted foot does not skate
        const dual = this.style === 'dual' && this.gait !== 'free';
        const hipsYaw = (dual ? -0.1 : 0) + (dual ? 0.75 : 1) * clamp(-0.26 * (_footL.z - _footR.z) / legLen, -0.2, 0.2);
        for (let i = 0; i < 2; i++) {
          const f = i ? _footR : _footL;
          const jointZ = (i ? 1 : -1) * G.width * Math.sin(hipsYaw);
          const ty = G.ankle + f.y * legLen - (G.top + pelvis);
          legIK(f.z - jointZ, ty, G.thigh, G.shin, _ik);
          const side = i ? 'R' : 'L';
          legs['leg' + side] = [_ik[0] - hipsPitch, 0, i ? -0.04 : 0.04];
          legs['knee' + side] = [_ik[1], 0, 0];
          legs['foot' + side] = [f.pitch - (_ik[0] + _ik[1]), 0, 0];
          th[i] = -_ik[0];                                           // thigh angle, forward positive
        }
        legs.hips = [hipsPitch, hipsYaw, 0];
        sw = clamp((th[0] - th[1]) * 1.1, -1, 1);                    // +1 = left leg forward
        cw = Math.cos(2 * Math.PI * (u - D / 2));                    // +1 = over the left foot
        pos = [cw * 0.012, pelvis / ks, 0];
      } else {
        // procedural chibi rig: simple sine run cycle
        const stride = (0.55 + s * 0.45) * (dir < 0 ? 0.7 : 1);
        const leg = (p) => {
          const sn = Math.sin(p), cs = Math.cos(p);
          const hip = -sn * 0.72 * stride * dir;
          const knee = 0.12 + Math.max(0, cs) * 1.45 * stride + Math.max(0, -sn) * Math.max(0, -cs) * 0.35;
          const foot = -(hip + knee) * 0.82 + Math.max(0, sn) * Math.max(0, cs) * 0.9 - Math.max(0, cs) * 0.25;
          return [hip, knee, foot];
        };
        const [hL, kL, fL] = leg(ph), [hR, kR, fR] = leg(ph + Math.PI);
        sw = Math.sin(ph); cw = Math.cos(ph);
        legs = {
          legL: [hL, 0, 0.05], kneeL: [kL, 0, 0], footL: [fL, 0, 0], legR: [hR, 0, -0.05], kneeR: [kR, 0, 0], footR: [fR, 0, 0],
          hips: [0.06 * dir, this.style === 'dual' ? -sw * 0.12 - 0.1 : -sw * 0.16, 0],
        };
        pos = [sw * 0.012, -0.045 + Math.abs(cw) * 0.06 * stride, 0];
      }
      const lean = lerp(0.06, 0.2, runK) * dir * s;
      const run = {
        pos,
        hips: [legs.hips[0], legs.hips[1], cw * 0.035],
        spine: [lean, sw * 0.1, -cw * 0.02],
        chest: [0.04 + lean * 0.3, sw * 0.18, 0],
        neck: [0, -sw * 0.08, 0],
        head: [-lean * 1.1, -sw * 0.08, cw * 0.02],
        legL: legs.legL, kneeL: legs.kneeL, footL: legs.footL, legR: legs.legR, kneeR: legs.kneeR, footR: legs.footR,
        // free arm pumps against the legs (elbow bent more when running)
        armL: [sw * lerp(0.55, 0.85, runK) * dir, 0.1, 0.2], elbowL: [-lerp(0.35, 1.2, runK) - Math.max(0, -sw) * 0.4, 0, 0], handL: [0.1, 0, 0],
        // sword arm: arm swept back, blade trailing behind and a little up so it never scrapes the ground
        armR: [...SWORD_RUN.armR], elbowR: SWORD_RUN.elbowR, handR: SWORD_RUN.handR,
      };
      run.armR[0] -= sw * 0.1;
      if (this.gait === 'free') {
        // unarmed walkers swing both arms in opposition to the legs
        run.armR = [-sw * lerp(0.55, 0.85, runK) * dir, -0.1, -0.2]; run.elbowR = [-lerp(0.35, 1.2, runK) - Math.max(0, sw) * 0.4, 0, 0]; run.handR = [0.1, 0, 0];
      } else if (this.style === 'dual') {
        // assassin run: torso leaning in and turned slightly, right blade trailing low behind, left blade held
        // bent in front of the chest, pointing back along the forearm; arms only bob a little with the stride
        run.hips = [legs.hips[0], legs.hips[1], cw * 0.03];
        run.spine = [lean * 1.4, sw * 0.06 + 0.1, -cw * 0.02];
        run.chest = [0.08 + lean * 0.3, sw * 0.1 + 0.1, 0];
        run.head = [-lean * 1.6, -sw * 0.06 - 0.12, 0];
        run.armR = [...DUAL_RUN.armR]; run.armR[0] -= sw * 0.08; run.elbowR = DUAL_RUN.elbowR; run.handR = DUAL_RUN.handR;
        run.armL = [...DUAL_RUN.armL]; run.armL[0] += cw * 0.04; run.elbowL = DUAL_RUN.elbowL; run.handL = DUAL_RUN.handL;
      }
      if (this.runOverride) for (const k of Object.keys(this.runOverride)) if (run[k]) run[k] = this.runOverride[k];
      // foot-planted gaits need the full pose as soon as the character really moves (walkers run at s ~0.36)
      const w = Math.min(1, s * (G ? 3.4 : 1.8));
      for (const k of Object.keys(run)) {
        const a = J[k], b = run[k];
        a[0] += (b[0] - a[0]) * w; a[1] += (b[1] - a[1]) * w; a[2] += (b[2] - a[2]) * w;
      }
      // lean into turns (lean > 0 = turning left), stronger at speed
      const ln = this.lean * s;
      J.hips[2] -= ln * 0.5; J.spine[2] -= ln * 0.35; J.head[2] += ln * 0.3;
    }
    // airborne: tuck the legs while rising, reach down while falling; short squash on landing
    if (this.air > 0.001) {
      const up = clamp(this.airVel / 6, -1, 1);
      const k = this.air;
      const tuck = clamp(0.4 + up * 0.6, 0, 1);
      const air = {
        pos: [0, 0.02, 0], spine: [0.1 - up * 0.15, 0, 0], head: [-0.05 + up * 0.1, 0, 0],
        legL: [-0.95 * tuck - 0.2, 0, 0.08], kneeL: [0.35 + 1.25 * tuck, 0, 0], footL: [0.35 * tuck, 0, 0],
        legR: [0.3 - 0.35 * tuck, 0, -0.08], kneeR: [0.3 + 0.75 * tuck, 0, 0], footR: [0.25, 0, 0],
      };
      for (const key of Object.keys(air)) {
        const a = J[key], b = air[key];
        a[0] += (b[0] - a[0]) * k; a[1] += (b[1] - a[1]) * k; a[2] += (b[2] - a[2]) * k;
      }
    }
    this.finishPose(J, dt);
  }
  // shared tail of both locomotion paths: landing squash, sitting and riding
  finishPose(J, dt) {
    if (this.landT > 0) {
      const b = Math.sin((1 - this.landT / 0.22) * Math.PI) * this.landK;
      J.pos[1] -= 0.07 * b; J.kneeL[0] += 0.45 * b; J.kneeR[0] += 0.45 * b; J.legL[0] -= 0.22 * b; J.legR[0] -= 0.22 * b; J.spine[0] += 0.12 * b;
      J.footL[0] -= 0.2 * b; J.footR[0] -= 0.2 * b;
      this.landT = Math.max(0, this.landT - dt);
    }
    if (this.sit > 0.001) blendPose(J, P_SIT, this.sit, J);
    if (this.ride > 0.001) {
      blendPose(J, P_RIDE, this.ride, J);
      J.spine[0] += Math.sin(this.t * 2.1) * 0.012 * this.ride;
    }
  }
  // controller hooks: airborne state / landing impact
  setAirborne(on, velY = 0) {
    if (this.inAir && !on) { this.landT = 0.22; this.landK = clamp(-this.airVel / 7, 0.3, 1); }
    this.inAir = on;
    this.airVel = velY;
  }

  update(dt, rootWorldPos) {
    this.t += dt;
    this.battle += (this.battleTarget - this.battle) * (1 - Math.exp(-6 * dt));
    this.sit += (this.sitTarget - this.sit) * (1 - Math.exp(-5 * dt));
    this.ride += (this.rideTarget - this.ride) * (1 - Math.exp(-12 * dt));
    this.air += ((this.inAir ? 1 : 0) - this.air) * (1 - Math.exp(-(this.inAir ? 12 : 20) * dt));
    if (this.mocap) this.mocapLocomotion(dt); else this.locomotion(dt);
    if (this.poseHook) this.poseHook(this.base, dt);   // controllers layer their own posture on the locomotion pose

    let pose = this.base;
    const a = this.action;
    let expr = 'open';
    if (a && !a.done) {
      a.t += dt * a.speed;
      const c = a.clip;
      if (a.t < a.fadeIn) a.weight = Math.max(a.weight, a.t / a.fadeIn);
      else a.weight = 1;
      const endT = c.duration;
      if (!c.loop && !this.dead && a.t > endT - a.fadeOut) a.weight = Math.max(0, (endT - a.t) / a.fadeOut);
      if (a.release) { a.relT += dt; a.weight = Math.min(a.weight, Math.max(0, 1 - a.relT / a.release)); }
      for (const ev of c.events) {
        if (a.t >= ev.t && !a.fired.has(ev)) { a.fired.add(ev); a.onEvent && a.onEvent(ev.name); }
      }
      c.sample(Math.min(a.t, c.duration), this.act, a.live ? this.base : null);
      if (a.from && a.t < a.xf) blendPose(a.from, this.act, smoothstep(0, a.xf, a.t), this.act);
      // (the two-handed axe: clips made for other weapons — sword skills, motion-capture reactions — would swing it
      // about by the arms of a sword or of empty hands; they leave the arms in the stance, and a skill's path leads the
      // fist, see below)
      if (this.style === 'axe' && !this.dead && !c.name.startsWith('axe_')) {
        for (const ch of ARM_CH) { const s = this.base[ch], o = this.act[ch]; o[0] = s[0]; o[1] = s[1]; o[2] = s[2]; }
      }
      // (a stroke's path: where the right fist goes, from where the fists were when it began)
      if (c.path && this.style === 'axe' && this.rig.aim && !this.dead) {
        if (!a.gripFrom) a.gripFrom = this.gripNow();
        a.pathD = c.samplePath(a.t, this.rig.aim.pos, this.rig.aim.quat, a.gripFrom);
      }
      // root motion extraction (unweighted, horizontal)
      const r = this.act.root;
      if (!a.prevRoot) a.prevRoot = [0, 0, 0];
      this.rootDelta.set(r[0] - a.prevRoot[0], 0, r[2] - a.prevRoot[2]);
      a.prevRoot = [r[0], r[1], r[2]];
      if (c.expression) expr = c.expression;
      if (a.t >= endT) {
        if (c.loop) a.t %= endT;
        else if (!this.dead) { a.done = true; a.onEvent && a.onEvent('end'); }
      }
      if (a.release && a.relT >= a.release && !this.dead) a.done = true;
      if (!a.done || this.dead) {
        blendPose(this.base, this.act, this.dead ? 1 : a.weight, this.out);
        pose = this.out;
      }
      this.swordActive = c.sword && a.t >= c.sword[0] && a.t <= c.sword[1];
    } else this.swordActive = false;

    // apply
    const J = this.J;
    for (const name of JOINTS) {
      const r = pose[name];
      J[name].rotation.set(r[0], r[1], r[2], 'YXZ');
    }
    if (this.crossfade) copyPose(pose, this.shown);
    const ks = this.rig.hipY / 0.64;
    J.hips.position.set(pose.pos[0] * ks, this.rig.hipY + pose.pos[1] * ks, pose.pos[2] * ks);
    if (!(a && !a.done)) this.rootDelta.set(0, 0, 0);
    this.rootOffset.set(0, pose.root[1], 0);
    this.rig.body.position.copy(this.rootOffset);
    // the two-handed axe on the back (at ease and whenever running, like Fiesta's Fighter; standing or walking in a fight
    // it is in both fists): how much. It changes over in one quick swing — between the back and the front the shaft has
    // to pass the body, and a quick swing does not show that the way a slow one does
    const th = this.rig.twoHandState;
    if (this.style === 'axe' && th) {
      const want = this.speed > 0.45 || this.battleTarget < 0.5 ? 1 : 0;
      this.axeBack = this.axeBack === undefined ? want : clamp(this.axeBack + Math.sign(want - this.axeBack) * dt / 0.16, 0, 1);
    }
    const onBack = this.style === 'axe' && th ? smoothstep(0, 1, this.axeBack) : 0;
    // two-handed weapons: how firmly the left fist holds the shaft (w; with the axe on the back it lets go and swings)
    // and how far below the right fist (d)
    if (th) {
      let w = 1 - onBack, d = GRIP_FIGHT;
      if (a && !a.done && a.inHand) { w = lerp(w, 1, a.weight); d = lerp(d, a.pathD ?? a.clip.opts?.grip ?? GRIP_FIGHT, a.weight); }
      if (this.dead) w = 0;
      w *= (1 - this.sit) * (1 - this.ride);
      th.w += (w - th.w) * (1 - Math.exp(-30 * dt));
      th.d += (d - th.d) * (1 - Math.exp(-10 * dt));
    }
    // the axe carried on the back in the right fist (the rig's right-arm IK), the strokes take the arm back
    const carry = this.rig.carry;
    if (carry) {
      let w = 0;
      if (this.style === 'axe' && th) {
        w = onBack;
        if (a && !a.done && a.inHand) w *= 1 - a.weight;
        if (this.dead) w = 0;
        w *= (1 - this.sit) * (1 - this.ride);
        carry.offset.copy(AXE_CARRY.offset); carry.quat.copy(AXE_CARRY.quat);
      }
      carry.w = w;
    }
    // ... and a stroke with a path leads it along that (the same IK; the target was sampled with the clip above)
    const aim = this.rig.aim;
    if (aim) aim.w = a && !a.done && a.gripFrom && !this.dead ? a.weight * (1 - this.sit) * (1 - this.ride) : 0;
    if (this.rig.afterPose) this.rig.afterPose(); // skinned rigs retarget the joint pose onto their bones

    // facial expression + blinking
    if (this.dead) expr = 'hurt';
    this.blinkT -= dt;
    if (expr === 'open' && this.blinkT < 0.12) expr = 'blink';
    if (this.blinkT < 0) this.blinkT = 2 + Math.random() * 3.5;
    if (expr !== this.expr) { this.expr = expr; this.rig.setExpression(expr); }

    this.updateTails(dt, rootWorldPos);
  }

  // secondary motion for headband ribbon tails
  updateTails(dt, rootWorldPos) {
    const flaps = this.rig.flaps;
    if (flaps && flaps.length) {
      const J = this.J;
      const lf = Math.min(J.legL.rotation.x, J.legR.rotation.x), lb = Math.max(J.legL.rotation.x, J.legR.rotation.x);
      for (const f of flaps) {
        const target = f.dir > 0 ? Math.min(0, lf) * 0.85 - (this.speed * 0.12) : Math.max(0, lb) * 0.85 + this.speed * 0.25;
        f.vel = (f.vel || 0) + ((target - (f.ang || 0)) * 90 - (f.vel || 0) * 12) * dt;
        f.ang = (f.ang || 0) + f.vel * dt;
        f.pivot.rotation.x = f.ang;
      }
    }
    if (!this.rig.tails.length) return;
    if (rootWorldPos) {
      if (this.lastRootPos) {
        const v = rootWorldPos.clone().sub(this.lastRootPos).divideScalar(Math.max(dt, 1e-4));
        this.velocity.lerp(v, 1 - Math.exp(-8 * dt));
      }
      this.lastRootPos = rootWorldPos.clone();
    }
    const speed = Math.min(8, this.velocity.length());
    const t = this.t;
    this.rig.tails.forEach((tail, i) => {
      const st = this.tailState[i];
      const target = 0.25 + speed * 0.16 + (this.action && !this.action.done ? 0.35 : 0);
      st.vel += ((target - st.ang) * 40 - st.vel * 7) * dt;
      st.ang += st.vel * dt;
      tail.segs.forEach((seg, k) => {
        const flutter = Math.sin(t * (7 + speed) + k * 1.3 + i * 2) * (0.08 + speed * 0.05) * (k + 1) * 0.5;
        seg.rotation.x = -(k === 0 ? st.ang : st.ang * 0.3) + flutter;
        seg.rotation.z = tail.side * (k === 0 ? 0.25 : 0.05) + Math.sin(t * 3 + k + i) * 0.05;
      });
    });
  }
}
