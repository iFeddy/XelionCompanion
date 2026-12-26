// 1:1 Fiesta Online (Fiesta.bin) Native Character Assembler — ZERO .glb/.png converters!
// Loads raw .nif, .dds, and .kf files directly from XelionOnline via NifLoader, DdsDecoder, and KfLoader.
import * as THREE from 'three';
import { fetchNif, buildNifObject } from './NifLoader.js';
import { loadDdsTexture } from './DdsDecoder.js';
import { fetchKf, applyKfPose } from './KfLoader.js';

const FIESTA_SCALE = 0.028; // ~1.45m tall Fiesta chibi character in Y-up meters

class FiestaKfAnimator {
  constructor(boneByName, clips = {}) {
    this.boneByName = boneByName;
    this.clips = clips; // { idle, walk, run, sit }
    this.speed = 0;
    this.groundSpeed = 0;
    this.moveDir = 1;
    this.sitTarget = 0;
    this.sit = 0;
    this.jumpT = 0;
    this.t = 0;
    this._rest = {};
    for (const [name, b] of Object.entries(boneByName)) {
      this._rest[name] = { p: b.position.clone(), q: b.quaternion.clone() };
    }
  }

  update(dt) {
    this.t += dt;
    this.sit += (this.sitTarget - this.sit) * Math.min(1, dt * 8);

    let clip = this.clips.idle || null;
    let timeScale = 1.0;

    if (this.speed > 0.45 && this.clips.run) {
      clip = this.clips.run;
      timeScale = 0.85 + this.speed * 0.45;
    } else if (this.speed > 0.08 && (this.clips.walk || this.clips.run)) {
      clip = this.clips.walk || this.clips.run;
      timeScale = 0.75 + this.speed * 0.5;
    } else if (this.sit > 0.5 && this.clips.sit) {
      clip = this.clips.sit;
    }

    if (clip) {
      applyKfPose(clip, this.t * timeScale, this.boneByName);
    }
  }
}

export async function buildFiestaCharacter(character, apiBaseUrl = 'http://localhost:3001') {
  const fr = character?.fiestaRender;
  if (!fr || !fr.baseNifUrl) return null;

  const fullUrl = (u) => (u ? (u.startsWith('http') ? u : `${apiBaseUrl}${u}`) : null);

  // Helper to resolve default NIF-referenced DDS filenames inside reschar/{charFolder}
  const defaultTexResolver = (texFileName) => {
    if (!texFileName) return null;
    return fullUrl(`/api/res/reschar/${encodeURIComponent(fr.charFolder)}/${encodeURIComponent(texFileName)}`);
  };

  // 1. Load & instantiate base character NIF (skeleton Bip01 + default LOD0 Body/Leg/Shoes)
  const baseNif = await fetchNif(fullUrl(fr.baseNifUrl));
  if (!baseNif) return null;

  const base = await buildNifObject(baseNif, {
    resolveTexUrl: (texFileName, part) => {
      if (part === 'body' && fr.body?.texUrl) return fullUrl(fr.body.texUrl);
      if (part === 'leg' && fr.legs?.texUrl) return fullUrl(fr.legs.texUrl);
      if (part === 'shoes' && fr.boots?.texUrl) return fullUrl(fr.boots.texUrl);
      return defaultTexResolver(texFileName);
    },
  });

  // 2. Graft equipped set%03d.nif meshes onto base Bip01 skeleton (exact Fiesta.bin MSetNo/FSetNo behavior!)
  const graftSetPart = async (partKey, setNifUrl, texUrl) => {
    if (!setNifUrl) return;
    const setNif = await fetchNif(fullUrl(setNifUrl));
    if (!setNif) return;

    // Hide base mesh for this part
    for (const m of base.meshes) {
      if (m.userData.nifPart === partKey) m.visible = false;
    }

    const partObj = await buildNifObject(setNif, {
      externalBones: base.boneByName,
      onlyPart: partKey,
      resolveTexUrl: () => (texUrl ? fullUrl(texUrl) : null),
    });

    // Attach grafted skinned meshes directly under base.root (bound to base.boneByName with Identity bindMatrix!)
    for (const m of partObj.meshes) {
      m.removeFromParent();
      base.root.add(m);
      if (texUrl) {
        loadDdsTexture(fullUrl(texUrl)).then((tex) => {
          if (tex) { m.material.map = tex; m.material.needsUpdate = true; }
        });
      }
    }
  };

  await Promise.all([
    graftSetPart('body', fr.body?.setNifUrl, fr.body?.texUrl),
    graftSetPart('leg', fr.legs?.setNifUrl, fr.legs?.texUrl),
    graftSetPart('shoes', fr.boots?.setNifUrl, fr.boots?.texUrl),
  ]);

  // 3. Attach Face & Hair parts to Bip01 Head (upright & facing -Y in Gamebryo space)
  base.root.updateMatrixWorld(true);
  const headBone = base.boneByName['Bip01 Head'];
  if (headBone) {
    const headWorldQuat = new THREE.Quaternion();
    headBone.getWorldQuaternion(headWorldQuat);

    const headAnchor = new THREE.Group();
    headAnchor.name = 'HeadAnchor';
    // Bip01 Head local +X runs up the head toward HeadNub (+6.63); center Face at +3.6 so neck meets collar
    headAnchor.position.set(3.6, 0.25, 0);
    headAnchor.quaternion.copy(headWorldQuat).invert();
    headBone.add(headAnchor);

    // Face NIF (Face001/Face002 + FaceTexture + EyeShape)
    if (fr.face?.nifUrl) {
      const faceNif = await fetchNif(fullUrl(fr.face.nifUrl));
      if (faceNif) {
        const faceObj = await buildNifObject(faceNif, {
          resolveTexUrl: (texFileName, part) => {
            if (part === 'eyeshape' || /eyeshape/i.test(texFileName)) return fullUrl(fr.face.eyeTexUrl);
            return fullUrl(fr.face.texUrl) || defaultTexResolver(texFileName);
          },
        });
        headAnchor.add(faceObj.root);
      }
    }

    // Hair NIFs (Front / Top / Bottom / Acc) + real HairColorInfo HDetail RGB tint
    const hairTint = fr.hair?.colorHex ? new THREE.Color(fr.hair.colorHex) : null;
    for (const hp of fr.hair?.parts || []) {
      const hNif = await fetchNif(fullUrl(hp.nifUrl));
      if (!hNif) continue;
      const hObj = await buildNifObject(hNif, {
        resolveTexUrl: (texFileName) => fullUrl(hp.texUrl) || defaultTexResolver(texFileName),
      });
      if (hairTint) {
        // Blend HairColorInfo tint lightly over white/grayscale hair texture (emulating FxSkinningHairDetail)
        for (const m of hObj.meshes) {
          m.material.color.copy(hairTint).lerp(new THREE.Color('#ffffff'), 0.18);
          m.material.needsUpdate = true;
        }
      }
      headAnchor.add(hObj.root);
    }
  }

  // 4. Attach RightHand / LeftHand weapon NIFs (e.g. GiantSword.nif) directly in 1:1 NIF units!
  const attachWeapon = async (boneName, nifUrl) => {
    const bone = base.boneByName[boneName];
    if (!bone || !nifUrl) return;
    const wNif = await fetchNif(fullUrl(nifUrl));
    if (!wNif) return;
    const wObj = await buildNifObject(wNif, {
      resolveTexUrl: (texFileName) => fullUrl(`/api/res/resitem/${encodeURIComponent(texFileName)}`),
    });
    bone.add(wObj.root);
  };

  await Promise.all([
    attachWeapon('RightHand', fr.rightHand),
    attachWeapon('LeftHand', fr.leftHand),
  ]);

  // 5. Load real Gamebryo .kf animations (Idle, Run, Walk, Sit)
  const [idleClip, runClip, walkClip, sitClip] = await Promise.all([
    fetchKf(fullUrl(fr.anims?.idle)),
    fetchKf(fullUrl(fr.anims?.run)),
    fetchKf(fullUrl(fr.anims?.walk)),
    fetchKf(fullUrl(fr.anims?.sit)),
  ]);

  // 6. Wrap the entire Gamebryo Z-up character ONCE into Three.js Y-up meters (ZERO double-scale!)
  const root = new THREE.Group();
  root.name = `fiesta:${character.name || 'hero'}`;

  const fiestaSpace = new THREE.Group();
  fiestaSpace.name = 'FiestaZUpToYUp';
  fiestaSpace.rotation.x = -Math.PI / 2; // NIF +Z (up) -> +Y (up), NIF -Y (front) -> +Z (front)
  fiestaSpace.scale.setScalar(FIESTA_SCALE);
  fiestaSpace.add(base.root);
  root.add(fiestaSpace);

  const anim = new FiestaKfAnimator(base.boneByName, {
    idle: idleClip,
    run: runClip,
    walk: walkClip,
    sit: sitClip,
  });

  // Apply frame 0 of idle immediately so the character spawns in its exact Fiesta stance!
  anim.update(0);

  return {
    root,
    anim,
    rig: { root, isFiesta: true, boneByName: base.boneByName },
  };
}
