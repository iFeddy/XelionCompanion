// Real Fiesta Online (Gamebryo 20.0.0.4) 3D Avatar assembler + Bip01 procedural animator.
// Loads Fighter-m.glb (skinned Bip01), attaches Face002.glb + Hair000_* to Bip01 Head,
// attaches GiantSword.glb to RightHand, and swaps real Fiesta DDS textures served by server/.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';

const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
const loader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();

const cache = {
  body: null,
  face: null,
  hairFront: null,
  hairTop: null,
  weapon: null,
};
let loadingPromise = null;

export function fiestaAvatarReady() {
  return Boolean(cache.body);
}

export function preloadFiestaAvatar() {
  if (cache.body) return Promise.resolve(cache);
  if (!loadingPromise) {
    loadingPromise = Promise.all([
      loader.loadAsync(`${BASE}models/fiesta/Fighter-m.glb`).then((g) => (cache.body = g.scene)),
      loader.loadAsync(`${BASE}models/fiesta/Face002.glb`).then((g) => (cache.face = g.scene)).catch(() => null),
      loader.loadAsync(`${BASE}models/fiesta/Hair000_Front_L.glb`).then((g) => (cache.hairFront = g.scene)).catch(() => null),
      loader.loadAsync(`${BASE}models/fiesta/Hair000_Top_L.glb`).then((g) => (cache.hairTop = g.scene)).catch(() => null),
      loader.loadAsync(`${BASE}models/fiesta/GiantSword.glb`).then((g) => (cache.weapon = g.scene)).catch(() => null),
    ]).then(() => cache);
  }
  return loadingPromise;
}

function applyRemoteTexture(mesh, url) {
  texLoader.load(url, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false;
    tex.needsUpdate = true;
    const mat = mesh.material.clone();
    mat.map = tex;
    mat.needsUpdate = true;
    mesh.material = mat;
  });
}

class Bip01Animator {
  constructor(bones) {
    this.bones = bones;
    this.rest = {};
    for (const [k, b] of Object.entries(bones)) {
      if (b) this.rest[k] = { q: b.quaternion.clone(), p: b.position.clone() };
    }
    this.speed = 0;
    this.groundSpeed = 0;
    this.moveDir = 1;
    this.sitTarget = 0;
    this.sit = 0;
    this.jumpT = 0;
    this.weaponStyle = 'sword';
    this.t = 0;
    this.phase = 0;
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
  }

  _rot(name, x, y, z) {
    const b = this.bones[name];
    const r = this.rest[name];
    if (!b || !r) return;
    this._e.set(x, y, z, 'XYZ');
    this._q.setFromEuler(this._e);
    b.quaternion.copy(r.q).multiply(this._q);
  }

  update(dt) {
    this.t += dt;
    this.sit += (this.sitTarget - this.sit) * Math.min(1, dt * 8);
    const spd = this.speed;
    if (spd > 0.05) this.phase += dt * (4.5 + spd * 5.0);

    const breathe = Math.sin(this.t * 2.2) * 0.025;
    const walkSin = Math.sin(this.phase) * spd;
    const walkCos = Math.cos(this.phase) * spd;

    // Subtle idle breathing & walk cycle on Bip01 bones
    this._rot('spine', 0, 0, breathe + this.sit * 0.15);
    this._rot('head', 0, Math.sin(this.t * 0.9) * 0.04, -breathe * 0.5);

    this._rot('thighL', 0, 0, walkSin * 0.65 - this.sit * 1.15);
    this._rot('thighR', 0, 0, -walkSin * 0.65 - this.sit * 1.15);
    this._rot('calfL', 0, 0, Math.max(0, -walkCos) * 0.65 + this.sit * 1.3);
    this._rot('calfR', 0, 0, Math.max(0, walkCos) * 0.65 + this.sit * 1.3);

    this._rot('armL', 0, 0, -walkSin * 0.45);
    this._rot('armR', 0, 0, walkSin * 0.35);

    if (this.bones.pelvis && this.rest.pelvis) {
      const bob = Math.abs(Math.sin(this.phase)) * spd * 1.4 - this.sit * 14.0;
      this.bones.pelvis.position.copy(this.rest.pelvis.p);
      this.bones.pelvis.position.z += bob;
    }
  }
}

export function createFiestaAvatar(character = {}, apiBaseUrl = 'http://localhost:3001') {
  if (!cache.body) throw new Error('Fiesta avatar not preloaded');

  const root = new THREE.Group();
  root.name = `fiesta:${character.name || 'hero'}`;

  const bodyClone = SkeletonUtils.clone(cache.body);
  root.add(bodyClone);

  // Collect Bip01 bones and swap Body/Legs/Shoes textures from XelionOnline/reschar/Fighter-m/
  const boneByName = {};
  bodyClone.traverse((o) => {
    if (o.name) boneByName[o.name] = o;
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      const mName = (o.material?.name || o.name || '').toLowerCase();
      if (mName.includes('body')) {
        const bodyTex = character.fiestaEquips?.[7]?.inxName === 'BoneAttackArmor' ? 'ChainArmor.DDS' : 'Body.DDS';
        applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/${bodyTex}`);
      } else if (mName.includes('legs')) {
        applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/ChainPants.DDS`);
      } else if (mName.includes('shoes')) {
        applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/ChainBoots.DDS`);
      }
    }
  });

  // Attach Face + Hair directly onto Bip01 Head (compensating wrapper scale since child inherits bone scale)
  const headBone = boneByName['Bip01 Head'];
  if (headBone) {
    const attachHeadPart = (tpl, tintHex = null) => {
      if (!tpl) return;
      const part = tpl.clone(true);
      // Wrapper inside tpl already has scale=0.025 & rotation -90deg X; invert so it matches bone's NIF space!
      const inner = part.children[0] || part;
      inner.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          if (tintHex && o.material) {
            o.material = o.material.clone();
            o.material.color = new THREE.Color(tintHex);
          }
        }
      });
      headBone.add(inner);
    };
    attachHeadPart(cache.face);
    attachHeadPart(cache.hairFront, character.look?.hair || null);
    attachHeadPart(cache.hairTop, character.look?.hair || null);
  }

  // Attach GiantSword onto RightHand dummy if character has a weapon equipped
  const rightHand = boneByName['RightHand'] || boneByName['Bip01 R Hand'];
  const hasWeapon = Boolean(character.fiestaEquips?.[12] || character.fiestaEquips?.[13] || character.equipment?.weapon);
  if (rightHand && cache.weapon && hasWeapon) {
    const wClone = cache.weapon.clone(true);
    const inner = wClone.children[0] || wClone;
    inner.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    rightHand.add(inner);
  }

  // Ground the character cleanly at Y = 0 and face +Z
  bodyClone.rotation.y = Math.PI;
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(bodyClone);
  if (Number.isFinite(box.min.y)) {
    bodyClone.position.y -= box.min.y;
  }

  const anim = new Bip01Animator({
    pelvis: boneByName['Bip01 Pelvis'] || boneByName['Bip01'],
    spine: boneByName['Bip01 Spine1'] || boneByName['Bip01 Spine'],
    head: boneByName['Bip01 Head'],
    thighL: boneByName['Bip01 L Thigh'],
    calfL: boneByName['Bip01 L Calf'],
    thighR: boneByName['Bip01 R Thigh'],
    calfR: boneByName['Bip01 R Calf'],
    armL: boneByName['Bip01 L UpperArm'],
    armR: boneByName['Bip01 R UpperArm'],
  });

  return {
    root,
    anim,
    rig: { root, isFiesta: true, boneByName },
  };
}
