// Skinned humanoids from GLB files (auto-rigged meshes without animation clips) driven by the procedural
// Animator. The Animator poses an invisible proxy of the humanoid joint tree (same joints, identity rest
// orientations, limbs hanging straight down). After every pose the proxy rotations are retargeted onto the
// skeleton: a mapped bone gets proxyWorld * correction * bindWorld, where the correction turns the model's
// (A-)pose limb segments into the proxy's arms-down zero pose. Unmapped bones (clavicles, extra spine links,
// fingers, toes, cloth flaps) keep their bind-local rotation and simply follow their parent.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { JOINTS, buildSword, makeMats } from './humanoid.js';

const JOINT_PARENT = {
  spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  armL: 'chest', elbowL: 'armL', handL: 'elbowL', armR: 'chest', elbowR: 'armR', handR: 'elbowR',
  legL: 'hips', kneeL: 'legL', footL: 'kneeL', legR: 'hips', kneeR: 'legR', footR: 'kneeR',
};
const IDENT = new THREE.Quaternion();
const _te = new THREE.Euler(), _tq = new THREE.Quaternion();

// spec: { url, boneMap: {joint: boneName}, segmentEnd: {joint: boneName}, rootBone, recenter?, material?(mat),
//         tail?: { bones: [root .. tip], swing, lift, speed } (an unmapped tail that sways on its own: a wave running
//         down the chain, side to side and a little up and down; rig.tail.k / rig.tail.speed scale it) }
export async function loadSkinnedTemplate(spec) {
  const gltf = await new GLTFLoader().loadAsync(spec.url);
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  let skinned = null;
  scene.traverse((o) => { if (o.isSkinnedMesh && !skinned) skinned = o; });
  if (!skinned) throw new Error(`${spec.url}: no skinned mesh`);
  const rest = {};
  scene.traverse((o) => {
    if (!o.isBone) return;
    rest[o.name] = { q: o.getWorldQuaternion(new THREE.Quaternion()), p: o.getWorldPosition(new THREE.Vector3()), pos: o.position.clone() };
  });
  for (const b of [...Object.values(spec.boneMap), spec.rootBone]) if (!rest[b]) throw new Error(`${spec.url}: bone ${b} missing`);
  const down = new THREE.Vector3(0, -1, 0), up = new THREE.Vector3(0, 1, 0);
  const offset = {};
  for (const [joint, bone] of Object.entries(spec.boneMap)) {
    const c = new THREE.Quaternion();
    const end = spec.segmentEnd[joint];
    const endUp = spec.segmentUp && spec.segmentUp[joint];   // torso segments straightened to point up
    if (end) c.setFromUnitVectors(rest[end].p.clone().sub(rest[bone].p).normalize(), down);
    else if (endUp) c.setFromUnitVectors(rest[endUp].p.clone().sub(rest[bone].p).normalize(), up);
    offset[joint] = c.multiply(rest[bone].q);
  }
  if (spec.material) spec.material(skinned.material);
  // optional: move the model so the root bone stands on the origin (models are not always centred)
  const shift = spec.recenter ? new THREE.Vector3(-rest[spec.rootBone].p.x, 0, -rest[spec.rootBone].p.z) : new THREE.Vector3();
  const T = { spec, scene, rest, offset, shift, hipY: rest[spec.rootBone].p.y, groundFix: 0, height: 1 };
  // Models delivered in an action pose (bent / spread legs) get their limbs straightened by the retarget, which
  // lifts the feet out of or pushes them into the ground: pose a probe rig in the zero pose and measure the
  // skinned bounds so the feet stand exactly on y = 0 and the height is the real standing height.
  const probe = createSkinnedRig(T);
  probe.root.updateMatrixWorld(true);
  probe.skinned.computeBoundingBox();
  const bb = probe.skinned.boundingBox;
  T.groundFix = -bb.min.y;
  T.height = bb.max.y - bb.min.y;
  return T;
}

export function createSkinnedRig(T, look = {}, extra = {}) {
  const { boneMap, rootBone } = T.spec;
  const root = new THREE.Group();
  root.name = look.name || 'skinned';
  const scale = extra.scale || 1;           // uniform size factor (e.g. NPCs a few heads taller than the player)
  root.scale.setScalar(scale);
  const body = new THREE.Group();
  root.add(body);
  const model = SkeletonUtils.clone(T.scene);
  model.position.copy(T.shift);
  model.position.y += T.groundFix;
  body.add(model);
  const bones = {};
  let skinned = null;
  model.traverse((o) => {
    if (o.isBone) bones[o.name] = o;
    if (o.isSkinnedMesh) { skinned = o; o.castShadow = true; o.receiveShadow = false; o.frustumCulled = false; }
  });
  const order = [];
  (function walk(b) { order.push(b); for (const c of b.children) if (c.isBone) walk(c); })(bones[rootBone]);
  const jointOf = new Map(Object.entries(boneMap).map(([j, b]) => [bones[b], j]));

  // invisible proxy joints posed by the Animator (only rotations + the hips offset are read)
  const J = {};
  for (const name of JOINTS) {
    J[name] = new THREE.Group();
    J[name].name = name;
    if (JOINT_PARENT[name]) J[JOINT_PARENT[name]].add(J[name]);
  }

  // weapon holders in both fists: a frame under each hand bone carries the proxy hand orientation, so a weapon
  // placed in the holder sits exactly like on the procedural rig (grip at the origin, blade along local +Y). extra:
  // gripDrop = how far down the hand from the wrist, gripIn = how far out in front of the palm (+X is the right palm's
  // side, -X the left's), so the grip lies in the fist's curled fingers (see setGrip); a number, or [right, left]
  const mats = makeMats(look);
  const perSide = (v, side) => (Array.isArray(v) ? v[side === 'R' ? 0 : 1] : v);
  const holder = (side) => {
    const bone = bones[boneMap['hand' + side]];
    if (!bone) return null;
    const handFrame = new THREE.Group();
    handFrame.quaternion.copy(T.offset['hand' + side]).invert();
    bone.add(handFrame);
    const h = new THREE.Group();
    h.position.set((side === 'R' ? 1 : -1) * (perSide(extra.gripIn, side) ?? 0), -(perSide(extra.gripDrop, side) ?? 0.075), 0);
    h.rotation.x = Math.PI / 2;
    handFrame.add(h);
    return h;
  };
  // fists (rig.setGrip(side, 0..1)): the finger chains below each hand's segment end (the palm; unmapped bones keep
  // whatever local rotation they are given) curl about the hand frame's Z axis — the line of the knuckles — towards
  // the palm (+X for the right hand, -X for the left), the base joint, the middle one and the tip joint each by its own
  // angle. The thumb (the chain starting nearest the wrist) folds across the fingers towards the little finger instead:
  // about the palm's normal (X)
  const FINGER_CURL = [1.0, 1.35, 0.9], THUMB_CURL = [0.9, 0.5, 0.4];
  const fingerSets = {};
  for (const side of ['L', 'R']) {
    const hand = bones[boneMap['hand' + side]], end = T.spec.segmentEnd && bones[T.spec.segmentEnd['hand' + side]];
    const roots = end ? end.children.filter((c) => c.isBone) : [];
    if (!hand || !roots.length) continue;
    const frameQ = T.rest[hand.name].q.clone().multiply(T.offset['hand' + side].clone().invert());
    const knuckles = new THREE.Vector3(0, 0, 1).applyQuaternion(frameQ), palm = new THREE.Vector3(1, 0, 0).applyQuaternion(frameQ);
    const wrist = T.rest[hand.name].p;
    const thumb = roots.reduce((a, b) => (T.rest[a.name].p.distanceTo(wrist) <= T.rest[b.name].p.distanceTo(wrist) ? a : b));
    const list = [];
    for (const r of roots) {
      const isThumb = r === thumb, curl = isThumb ? THUMB_CURL : FINGER_CURL;
      for (let b = r, depth = 0; b && depth < curl.length; b = b.children.find((c) => c.isBone), depth++) {
        const axis = (isThumb ? palm : knuckles).clone().applyQuaternion(T.rest[b.parent.name].q.clone().invert());   // (parent's space)
        list.push({ b, bind: b.quaternion.clone(), axis, ang: curl[depth] * (isThumb || side === 'R' ? 1 : -1) });
      }
    }
    fingerSets[side] = list;
  }
  const _gq = new THREE.Quaternion();
  const setGrip = (side, k) => { for (const f of fingerSets[side] || []) f.b.quaternion.copy(_gq.setFromAxisAngle(f.axis, f.ang * k)).multiply(f.bind); };
  const weaponHolder = holder('R'), weaponHolderL = holder('L');
  let weapon = null;
  if (look.weapon === 'sword' && weaponHolder) {
    weapon = buildSword(mats, look.swordStyle || 'broad');
    weaponHolder.add(weapon);
  }

  // arm IK after every pose (armIK below): the left fist onto a two-handed weapon's shaft (setTwoHand), the right one
  // carrying it or leading it along a stroke's path (carry / aim)
  const AXIS_Y = new THREE.Vector3(0, 1, 0);
  const iv = () => new THREE.Vector3(), iq = () => new THREE.Quaternion();
  const _S = iv(), _E = iv(), _W = iv(), _P = iv(), _T = iv(), _D = iv(), _N = iv(), _El = iv(), _X = iv(), _U = iv(), _F = iv();
  const _L = iv(), _Y = iv(), _Xo = iv(), _Z = iv(), _sc = iv(), _cP = iv(), _cO = iv();
  const _Qg = iq(), _Qh = iq(), _Qc = iq(), _Qu = iq(), _Qf = iq(), _Qa = iq(), _Qb = iq(), _Qp = iq(), _Qw = iq(), _cQ = iq();
  const _M = new THREE.Matrix4();
  // a proxy joint frame (limbs: -Y down the segment, X the elbow's hinge) as a world rotation
  const segFrame = (dir, out) => {
    _Y.copy(dir).negate();
    _Xo.copy(_X).addScaledVector(_Y, -_X.dot(_Y)).normalize();
    _Z.crossVectors(_Xo, _Y);
    return out.setFromRotationMatrix(_M.makeBasis(_Xo, _Y, _Z));
  };
  // an arm's IK: puts the fist's weapon holder on a target frame (world). The elbow points back, out and a little down
  // from the chest (turning with the torso), forwards and down once the fist goes up to the shoulder or above; it keeps
  // some of its last direction, so it never flips over when the fist passes the line of that preferred direction. Both
  // arm segments are built on the elbow's hinge, and half of the wrist's twist goes into the forearm (no wringing skin)
  const armIK = (side) => {
    const chain = ['arm', 'elbow', 'hand'].map((j) => bones[boneMap[j + side]]);
    const hold = side === 'R' ? weaponHolder : weaponHolderL, hf = hold && hold.parent;
    if (!hf || chain.some((b) => !b)) return null;
    const hq = hf.quaternion.clone().multiply(hold.quaternion);          // the holder in hand-bone space
    const hqInv = hq.clone().invert(), hp = hold.position.clone().applyQuaternion(hf.quaternion);
    const off = ['arm', 'elbow', 'hand'].map((j) => T.offset[j + side]), handOffInv = off[2].clone().invert();
    const sx = side === 'R' ? -1 : 1;                                    // (chest space: +X its left, +Y up, +Z forward)
    const poleLow = new THREE.Vector3(0.5 * sx, -0.35, -1).normalize(), poleHigh = new THREE.Vector3(0.3 * sx, -0.1, 1).normalize();
    const last = new THREE.Vector3();                                    // the elbow's direction last frame (chest space)
    return {
      reset() { last.set(0, 0, 0); },
      solve(tP, tQ, w) {
        const [up, lo, hd] = chain;
        up.getWorldPosition(_S); lo.getWorldPosition(_E); hd.getWorldPosition(_W);
        const a = _S.distanceTo(_E), b = _E.distanceTo(_W);
        // where the hand bone has to be: its rotation puts the holder on the target's rotation, the wrist sits back
        // from the target by the holder's offset
        _Qh.copy(tQ).multiply(hqInv);
        hd.getWorldScale(_sc);
        _T.copy(hp).multiplyScalar(_sc.x).applyQuaternion(_Qh);
        _T.subVectors(tP, _T);
        _D.subVectors(_T, _S);
        const dist = THREE.MathUtils.clamp(_D.length(), Math.abs(a - b) + 1e-4, a + b - 1e-4);
        _D.normalize();
        // the elbow's side, from the chest's frame (world = root * proxy chest), plus some of last frame's side (both
        // without their part along shoulder -> wrist)
        root.getWorldQuaternion(_Qc); _Qc.multiply(qW.chest);
        const high = THREE.MathUtils.smoothstep((_T.y - _S.y) / (a + b), -0.3, 0.2);
        _N.copy(poleLow).lerp(poleHigh, high).normalize().applyQuaternion(_Qc);
        _N.addScaledVector(_D, -_N.dot(_D));
        if (last.lengthSq() > 0) {
          _L.copy(last).applyQuaternion(_Qc);
          _N.addScaledVector(_L.addScaledVector(_D, -_L.dot(_D)), 0.6);
        }
        if (_N.lengthSq() < 1e-6) { _N.set(0, -1, 0); _N.addScaledVector(_D, -_N.dot(_D)); }
        _N.normalize();
        last.copy(_N).applyQuaternion(_Qa.copy(_Qc).invert());
        const cosA = THREE.MathUtils.clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
        _El.copy(_S).addScaledVector(_D, a * cosA).addScaledVector(_N, a * sinA);            // the new elbow
        _W.copy(_S).addScaledVector(_D, dist);                                                // the wrist, as far as it reaches
        _X.crossVectors(_D, _N).normalize();                                                  // the elbow's hinge
        segFrame(_U.subVectors(_El, _S).normalize(), _Qu);
        segFrame(_F.subVectors(_W, _El).normalize(), _Qf);
        // half of the hand's twist about the forearm goes into the forearm
        _Qa.copy(_Qf).invert().multiply(_Qb.copy(_Qh).multiply(handOffInv));
        _Qf.multiply(_Qa.setFromAxisAngle(AXIS_Y, Math.atan2(_Qa.y, _Qa.w)));
        // bones: world = proxy * offset; local = parent's world^-1 * world, blended from the pose by w
        up.parent.getWorldQuaternion(_Qp);
        _Qw.copy(_Qu).multiply(off[0]);
        up.quaternion.slerp(_Qa.copy(_Qp).invert().multiply(_Qw), w);
        _Qp.multiply(up.quaternion);                                                           // (the upper arm's world, as set)
        _Qw.copy(_Qf).multiply(off[1]);
        lo.quaternion.slerp(_Qa.copy(_Qp).invert().multiply(_Qw), w);
        _Qp.multiply(lo.quaternion);
        hd.quaternion.slerp(_Qa.copy(_Qp).invert().multiply(_Qh), w);
        up.updateMatrixWorld(true);
      },
    };
  };
  const ikL = armIK('L'), ikR = armIK('R');
  // two-handed weapons (setTwoHand(grip)): the left fist's holder on the grip frame on the weapon, blended in by
  // twoHandState.w (0 = the left arm keeps its own pose, e.g. running with the weapon in one hand); d = how far down the
  // shaft from the right fist the left one holds (the grip frame is moved there)
  let twoHand = null;
  const twoHandState = { w: 1, d: 0.3 };
  function solveTwoHand() {
    if (!ikL || twoHandState.w <= 0.001) { if (ikL) ikL.reset(); return; }
    twoHand.position.y = -twoHandState.d;
    root.updateMatrixWorld(true);
    twoHand.getWorldQuaternion(_Qg); twoHand.getWorldPosition(_P);
    ikL.solve(_P, _Qg, twoHandState.w);
  }
  // a carried weapon (rig.carry, set by the Animator — the axe on the back): the right fist's holder at a fixed point
  // in the hips' frame (offset: proxy hips space, +X the left, +Y up, +Z forward, metres at scale 1) turned to a fixed
  // orientation in the character's frame (quat), blended in by w. The torso may sway and turn in the stride as it likes:
  // the fist rides on the hips and the weapon keeps its line, so it stays clear of the body
  const carry = { w: 0, offset: new THREE.Vector3(), quat: new THREE.Quaternion() };
  // ... or led along a path (rig.aim, set by the Animator from an axe stroke's path): the holder at a point of the
  // character's frame (the body group: +X its left, +Y up, +Z forward, metres at scale 1, rising with a leap) turned to
  // a rotation in that frame, blended in by w; the two targets are blended by their weights
  const aim = { w: 0, pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
  const _aP = iv(), _aQ = iq();
  function solveCarry() {
    const wc = carry.w > 0.001 ? carry.w : 0, wa = aim.w > 0.001 ? aim.w : 0;
    if (!ikR || !twoHand || !(wc || wa)) { if (ikR) ikR.reset(); return; }
    root.updateMatrixWorld(true);
    if (wc) {
      root.getWorldQuaternion(_cQ);
      bones[boneMap.hips].getWorldPosition(_cP);
      _cO.copy(carry.offset).multiplyScalar(root.getWorldScale(_sc).x).applyQuaternion(_Qa.copy(_cQ).multiply(qW.hips));
      _cP.add(_cO);
      _cQ.multiply(carry.quat);
    }
    if (wa) {
      body.localToWorld(_aP.copy(aim.pos));
      body.getWorldQuaternion(_aQ).multiply(aim.quat);
      if (wc) { const k = wa / (wa + wc); _cP.lerp(_aP, k); _cQ.slerp(_aQ, k); } else { _cP.copy(_aP); _cQ.copy(_aQ); }
    }
    ikR.solve(_cP, _cQ, Math.min(1, wc + wa));
  }

  const hipY = T.hipY;
  const qW = {};
  for (const name of JOINTS) qW[name] = new THREE.Quaternion();
  const charQ = new Map(order.map((b) => [b, new THREE.Quaternion()]));
  const rootRest = T.rest[rootBone].pos;
  // a tail swaying on its own: each link turns about the body's up (and side) axis, the wave lagging down the chain
  const ts = T.spec.tail;
  // (the wave's phase is summed up frame by frame: a changing speed — a fox breaking into a run — only changes how fast
  // it moves on, instead of jumping the phase by speed change * all the time since the page loaded, which made the tail
  // twitch about wildly)
  const tail = { k: 1, speed: 1, phase: Math.random() * 10, last: -1 };
  const tailOf = new Map(ts ? ts.bones.filter((n) => bones[n]).map((n, i) => [bones[n], { i, bind: bones[n].quaternion.clone() }]) : []);

  function afterPose() {
    for (const name of JOINTS) {
      const p = JOINT_PARENT[name];
      if (p) qW[name].multiplyQuaternions(qW[p], J[name].quaternion); else qW[name].copy(J[name].quaternion);
    }
    let tt = 0;
    if (tailOf.size) {
      const now = performance.now() / 1000;
      if (tail.last >= 0) tail.phase += Math.min(0.1, Math.max(0, now - tail.last)) * ts.speed * tail.speed;
      tail.last = now;
      tt = tail.phase;
    }
    for (const b of order) {
      const q = charQ.get(b);
      const pq = b.parent && b.parent.isBone ? charQ.get(b.parent) : IDENT;
      const j = jointOf.get(b);
      if (j) { q.multiplyQuaternions(qW[j], T.offset[j]); b.quaternion.copy(pq).invert().multiply(q); }
      else {
        const tl = tailOf.get(b);
        if (tl) {
          // (the sway is a rotation in the body's frame, carried into the link's parent space)
          _te.set(Math.sin(tt * 0.8 - tl.i * 0.5) * ts.lift * tail.k, Math.sin(tt - tl.i * 0.6) * ts.swing * tail.k, 0);
          _tq.setFromEuler(_te);
          b.quaternion.copy(pq).invert().multiply(_tq).multiply(pq).multiply(tl.bind);
        }
        q.multiplyQuaternions(pq, b.quaternion);
      }
    }
    const hp = J.hips.position;
    bones[rootBone].position.set(rootRest.x + hp.x, rootRest.y + hp.y - hipY, rootRest.z + hp.z);
    // (the right fist first — carried — then the left one to the grip where the weapon is now)
    const held = carry.w > 0.001 || aim.w > 0.001;
    if (held || carry.was) { solveCarry(); carry.was = held; }
    // (the left fist closes on the shaft as firmly as it holds it, and opens when it lets go)
    if (twoHand) { solveTwoHand(); setGrip('L', twoHandState.w); }
  }
  J.hips.position.set(0, hipY, 0);
  afterPose();

  // leg geometry for the Animator's foot IK (model units): thigh / shin lengths, height of the hip joint and
  // of the ankle above the ground in the zero pose (legs hanging straight down, soles on y = 0)
  const R = T.rest;
  const thigh = R[boneMap.legL].p.distanceTo(R[boneMap.kneeL].p);
  const shin = R[boneMap.kneeL].p.distanceTo(R[boneMap.footL].p);
  const legTop = R[boneMap.legL].p.y + T.groundFix;
  const legGeo = {
    thigh, shin, top: legTop, ankle: Math.max(0.02, legTop - thigh - shin),
    width: Math.abs(R[boneMap.legL].p.x - R[boneMap.legR].p.x) / 2,   // hip joint offset from the centre line
  };

  // attachment frames for rigid gear (armour pieces): a group under the joint's bone, oriented like the proxy
  // joint (limbs: -Y along the limb, +Z forward, +X to the character's left; torso: +Y up the spine)
  const frames = {};
  const jointFrame = (joint) => {
    if (frames[joint]) return frames[joint];
    const bone = bones[boneMap[joint]];
    if (!bone) return null;
    const f = new THREE.Group();
    f.name = 'frame:' + joint;
    f.quaternion.copy(T.offset[joint]).invert();
    bone.add(f);
    return (frames[joint] = f);
  };
  // bind-pose height range of the mesh (outfit shaders mask body regions by height)
  skinned.geometry.computeBoundingBox();
  const bindBox = skinned.geometry.boundingBox.clone();

  return {
    root, body, joints: J, mats, weapon, weaponHolder, weaponHolderL, skinned, bones, legGeo, jointFrame, bindBox, tail,
    tails: [], flaps: [], setExpression() {}, afterPose,
    setTwoHand(grip) { twoHand = grip || null; }, twoHandState, setGrip, carry, aim,
    hipY, height: T.height * scale, headRadius: 0.16 * scale, scale,
    portraitY: (extra.portraitY ?? T.height * 0.88) * scale, portraitDist: (extra.portraitDist ?? 0.72) * scale,
  };
}
