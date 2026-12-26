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

// Extract the inner NIF "Scene Root" (scale=1, identity rot) out of our glTF wrapper node
function extractNifSceneRoot(gltfScene) {
  const cloned = gltfScene.clone(true);
  const wrapper = cloned.children[0];
  const nifRoot = wrapper?.children[0] || wrapper || cloned;
  nifRoot.removeFromParent();
  return nifRoot;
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

    const breathe = Math.sin(this.t * 2.2) * 0.02;
    const walkSin = Math.sin(this.phase) * spd;
    const walkCos = Math.cos(this.phase) * spd;

    this._rot('spine', 0, 0, breathe + this.sit * 0.15);
    this._rot('head', 0, Math.sin(this.t * 0.9) * 0.03, -breathe * 0.5);

    this._rot('thighL', 0, 0, walkSin * 0.65 - this.sit * 1.15);
    this._rot('thighR', 0, 0, -walkSin * 0.65 - this.sit * 1.15);
    this._rot('calfL', 0, 0, Math.max(0, -walkCos) * 0.65 + this.sit * 1.3);
    this._rot('calfR', 0, 0, Math.max(0, walkCos) * 0.65 + this.sit * 1.3);

    this._rot('armL', 0, 0, -walkSin * 0.45);
    this._rot('armR', 0, 0, walkSin * 0.35);

    if (this.bones.pelvis && this.rest.pelvis) {
      const bob = Math.abs(Math.sin(this.phase)) * spd * 1.2 - this.sit * 14.0;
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

  // Pick real equipped textures from XelionCore DB (Costume overrides base Armor/Pants/Boots just like Fiesta.bin)
  const eq = character.fiestaEquips || {};
  const bodyTex = eq[8]?.textureFile || eq[7]?.textureFile || 'Body.DDS';
  const legsTex = eq[20]?.textureFile || eq[19]?.textureFile || 'ChainPants.DDS';
  const bootsTex = eq[22]?.textureFile || eq[21]?.textureFile || 'ChainBoots.DDS';

  const boneByName = {};
  bodyClone.traverse((o) => {
    if (o.name) boneByName[o.name] = o;
    if (o.isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
      const mName = (o.material?.name || o.name || '').toLowerCase();
      if (mName.includes('body')) {
        applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/${encodeURIComponent(bodyTex)}`);
      } else if (mName.includes('legs')) {
        applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/${encodeURIComponent(legsTex)}`);
      } else if (mName.includes('shoes')) {
        applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/${encodeURIComponent(bootsTex)}`);
      }
    }
  });

  // Compute bind world matrices inside the NIF root (before glTF wrapper) so we can orient Face/Hair upright
  bodyClone.updateMatrixWorld(true);
  const nifSceneRoot = bodyClone.children[0]?.children[0]; // "Scene Root" inside Fighter-m.glb
  const headBone = boneByName['Bip01 Head'];

  if (headBone && nifSceneRoot) {
    // Invert Bip01 Head's bind rotation relative to NIF Scene Root so world-up Face & Hair sit upright and face front (-Y in NIF = +Z in glTF)
    const rootQuat = new THREE.Quaternion();
    const headQuat = new THREE.Quaternion();
    nifSceneRoot.getWorldQuaternion(rootQuat);
    headBone.getWorldQuaternion(headQuat);
    const headInRootQuat = rootQuat.clone().invert().multiply(headQuat);

    const headAnchor = new THREE.Group();
    headAnchor.name = 'HeadAnchor';
    // Position along Bip01 Head bone (+X is up toward HeadNub at +6.63) so face neck meets body collar
    headAnchor.position.set(3.8, 0.2, 0);
    headAnchor.quaternion.copy(headInRootQuat).invert();
    headBone.add(headAnchor);

    const attachHeadPart = (tpl, tintHex = null, isFace = false) => {
      if (!tpl) return;
      const nifPart = extractNifSceneRoot(tpl);
      nifPart.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          if (isFace && (o.material?.name || '').toLowerCase().includes('face')) {
            const faceNum = String(Math.max(4, Math.min(30, (character.faceShape || 5)))).padStart(3, '0');
            applyRemoteTexture(o, `${apiBaseUrl}/api/texture/Fighter-m/Fighter-m-face${faceNum}.dds`);
          }
          if (tintHex && o.material) {
            o.material = o.material.clone();
            o.material.color = new THREE.Color(tintHex);
          }
        }
      });
      headAnchor.add(nifPart);
    };

    attachHeadPart(cache.face, null, true);
    attachHeadPart(cache.hairFront, character.look?.hair || null, false);
    attachHeadPart(cache.hairTop, character.look?.hair || null, false);
  }

  // Attach GiantSword (in NIF units, scale=1) directly to RightHand dummy
  const rightHand = boneByName['RightHand'] || boneByName['Bip01 R Hand'];
  const hasWeapon = Boolean(eq[12] || eq[13] || character.equipment?.weapon);
  if (rightHand && cache.weapon && hasWeapon) {
    const swordRoot = extractNifSceneRoot(cache.weapon);
    swordRoot.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    rightHand.add(swordRoot);
  }

  // Ground the character cleanly at Y = 0 (Fighter-m already faces +Z after nif2glb's -90° X transform!)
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
