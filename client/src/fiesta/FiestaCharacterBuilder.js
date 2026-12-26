// 1:1 Fiesta Online (Fiesta.bin) Native Character Assembler — ZERO .glb/.png converters!
// Loads raw set200.nif (ChrBasicEquip), set%03d.nif, Face%03d.nif, Hair*.nif, ResItem/*.nif, .dds, and .kf
// directly in Three.js using exact FaceLink, HairLink, Eye, Mouth, Back, Tail, RightHand, LeftHand bones.
import * as THREE from 'three';
import { fetchNif, buildNifObject } from './NifLoader.js';
import { loadDdsTexture, createModulate2xTexture } from './DdsDecoder.js';
import { fetchKf, applyKfPose } from './KfLoader.js';

const FIESTA_SCALE = 0.028; // ~1.45m tall Fiesta character in Y-up meters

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
    this.activeKey = null;
    this.clipTime = 0;
    this.crossfadeLeft = 0;
    this._rest = {};
    for (const [name, b] of Object.entries(boneByName)) {
      this._rest[name] = { p: b.position.clone(), q: b.quaternion.clone() };
    }
  }

  update(dt) {
    this.sit += (this.sitTarget - this.sit) * Math.min(1, dt * 8);

    let nextKey = 'idle';
    let timeScale = 1.0;

    if (this.speed > 0.45 && this.clips.run) {
      nextKey = 'run';
      timeScale = Math.max(0.85, Math.min(1.25, (this.groundSpeed || 4.8) / 4.8));
    } else if (this.speed > 0.08 && (this.clips.walk || this.clips.run)) {
      nextKey = this.clips.walk ? 'walk' : 'run';
      timeScale = Math.max(0.8, Math.min(1.25, (this.groundSpeed || 2.2) / 2.2));
    } else if (this.sit > 0.5 && this.clips.sit) {
      nextKey = 'sit';
      timeScale = 1.0;
    }

    const clip = this.clips[nextKey] || this.clips.idle || null;
    if (!clip) return;

    if (this.activeKey !== nextKey) {
      const wasActive = this.activeKey !== null;
      this.activeKey = nextKey;
      this.clipTime = 0;
      this.crossfadeLeft = wasActive ? 0.14 : 0;
    } else {
      // Monotonic phase advance — NEVER multiply total elapsed time by varying timeScale!
      this.clipTime += dt * timeScale;
    }

    let blendAlpha = 1.0;
    if (this.crossfadeLeft > 0 && dt > 0) {
      this.crossfadeLeft = Math.max(0, this.crossfadeLeft - dt);
      blendAlpha = Math.min(1, dt * 16);
    }

    applyKfPose(clip, this.clipTime, this.boneByName, this._rest, blendAlpha);
  }
}

export async function buildFiestaCharacter(character, apiBaseUrl = 'http://localhost:3001') {
  const fr = character?.fiestaRender;
  if (!fr || !fr.baseNifUrl) return null;

  const fullUrl = (u) => (u ? (u.startsWith('http') ? u : `${apiBaseUrl}${u}`) : null);

  const defaultTexResolver = (texFileName) => {
    if (!texFileName) return null;
    return fullUrl(`/api/res/reschar/${encodeURIComponent(fr.charFolder)}/${encodeURIComponent(texFileName)}`);
  };

  // Determine which embedded nodes in set200.nif to keep (if FaceModelNo === 0 or any _S hair matches embedded #Hair)
  const keepEmbeddedNames = [];
  const useEmbeddedFace = (fr.face?.modelNo ?? 0) === 0 || !fr.face?.nifUrl;
  if (useEmbeddedFace) keepEmbeddedNames.push('#Face', 'EyeShape');

  const embeddedHairModels = new Set();
  for (const hp of fr.hair?.parts || []) {
    if (hp.isSkinned && !hp.nifUrl) {
      keepEmbeddedNames.push(`#${hp.model}`);
      embeddedHairModels.add(hp.model.toLowerCase());
    }
  }

  // 1. Load & instantiate official base NIF from ChrBasicEquip.shn (set200.nif / set001.nif)
  // Contains exact Bip01 skeleton, FaceLink, HairLink, Eye, Mouth, Back, Tail, RightHand, LeftHand,
  // and embedded starter Body_set200.dds / Leg_set200.dds / Shoes_set200.dds!
  const baseNif = await fetchNif(fullUrl(fr.baseNifUrl));
  if (!baseNif) return null;

  const base = await buildNifObject(baseNif, {
    skipEmbeddedHead: true,
    keepEmbeddedNames,
    resolveTexUrl: (texFileName, part, useExternal) => {
      if (part === 'eyeshape' || /eyeshape/i.test(texFileName)) return fullUrl(fr.face?.eyeTexUrl);
      if (/^face/i.test(part)) return fullUrl(fr.face?.texUrl);
      // Keep embedded NiPixelData (Shoes_set200.dds, Leg_set200.dds, Body_set200.dds) unless external!
      if (!useExternal) return null;
      return defaultTexResolver(texFileName);
    },
  });

  // Index base LOD0 body/leg/shoes meshes & tint any embedded #Hair*_S meshes
  const baseParts = { body: [], leg: [], shoes: [] };
  for (const m of base.meshes) {
    const p = m.userData.nifPart;
    if (p === 'body' || p === 'leg' || p === 'shoes') baseParts[p].push(m);
  }

  // Helper to graft a set%03d.nif part onto base.boneByName (returns array of grafted meshes)
  const graftPart = async (partKey, setNifUrl, texUrl) => {
    if (!setNifUrl) return [];
    const setNif = await fetchNif(fullUrl(setNifUrl));
    if (!setNif) return [];

    const partObj = await buildNifObject(setNif, {
      externalBones: base.boneByName,
      onlyPart: partKey,
      resolveTexUrl: (texFileName, _part, useExternal) => {
        if (texUrl) return fullUrl(texUrl);
        return useExternal ? defaultTexResolver(texFileName) : null;
      },
    });

    const out = [];
    for (const m of partObj.meshes) {
      m.removeFromParent();
      base.root.add(m);
      out.push(m);
    }
    return out;
  };

  // Build BOTH outfit layers (classic & vanity) so user can toggle costumes instantaneously!
  const buildOutfitMeshes = async (layer) => {
    if (!layer) return { body: [], leg: [], shoes: [], baseTex: {} };
    const [body, leg, shoes] = await Promise.all([
      graftPart('body', layer.body?.setNifUrl, layer.body?.texUrl),
      graftPart('leg', layer.legs?.setNifUrl, layer.legs?.texUrl),
      graftPart('shoes', layer.boots?.setNifUrl, layer.boots?.texUrl),
    ]);
    return {
      body,
      leg,
      shoes,
      // If a slot has a texture override without a setNifUrl, apply it to base mesh
      baseTex: {
        body: !layer.body?.setNifUrl && layer.body?.texUrl ? await loadDdsTexture(fullUrl(layer.body.texUrl)) : null,
        leg: !layer.legs?.setNifUrl && layer.legs?.texUrl ? await loadDdsTexture(fullUrl(layer.legs.texUrl)) : null,
        shoes: !layer.boots?.setNifUrl && layer.boots?.texUrl ? await loadDdsTexture(fullUrl(layer.boots.texUrl)) : null,
      },
    };
  };

  const classicLayerDef = fr.classicOutfit || { body: fr.body, legs: fr.legs, boots: fr.boots };
  const vanityLayerDef = fr.vanityOutfit || classicLayerDef;
  const sameOutfit = JSON.stringify(classicLayerDef) === JSON.stringify(vanityLayerDef);

  const [classicLayer, vanityLayer] = sameOutfit
    ? [await buildOutfitMeshes(classicLayerDef), null]
    : await Promise.all([buildOutfitMeshes(classicLayerDef), buildOutfitMeshes(vanityLayerDef)]);

  // Remember original embedded base maps (Body_set200 / Leg_set200 / Shoes_set200)
  const origBaseMaps = new Map();
  for (const list of Object.values(baseParts)) {
    for (const m of list) origBaseMaps.set(m, m.material.map);
  }

  // 2. Attach Face%03d.nif directly to official FaceLink bone inside set200.nif!
  base.root.updateMatrixWorld(true);
  const faceLink = base.boneByName['FaceLink'];
  const hairLink = base.boneByName['HairLink'];
  const headBone = base.boneByName['Bip01 Head'];

  const getFallbackLink = (localOffset) => {
    if (!headBone) return null;
    const hwq = new THREE.Quaternion();
    headBone.getWorldQuaternion(hwq);
    const g = new THREE.Group();
    g.position.set(localOffset[0], localOffset[1], localOffset[2]);
    g.quaternion.copy(hwq).invert();
    headBone.add(g);
    return g;
  };

  const effectiveFaceLink = faceLink || getFallbackLink([3.003, -0.179, 0]);
  const effectiveHairLink = hairLink || getFallbackLink([6.393, 0.252, 0]);

  if (!useEmbeddedFace && fr.face?.nifUrl && effectiveFaceLink) {
    const faceNif = await fetchNif(fullUrl(fr.face.nifUrl));
    if (faceNif) {
      const faceObj = await buildNifObject(faceNif, {
        resolveTexUrl: (texFileName, part) => {
          if (part === 'eyeshape' || /eyeshape/i.test(texFileName)) return fullUrl(fr.face.eyeTexUrl);
          return fullUrl(fr.face.texUrl) || defaultTexResolver(texFileName);
        },
      });
      effectiveFaceLink.add(faceObj.root);
    }
  }

  // 3. Attach Hair parts (Front / Top / Bottom / Acc) directly to official HairLink bone!
  // Uses exact DirectX 9 D3DTOP_MODULATE2X (base_sRGB * detail_sRGB * 2) matching FxSkinningHairDetailMap!
  const hairTopRoots = [];
  const hairColorHex = fr.hair?.colorHex || null;

  const tintHairMeshes = (meshes) => {
    if (!hairColorHex) return;
    for (const m of meshes) {
      if (m.material.map) {
        m.material.map = createModulate2xTexture(m.material.map, hairColorHex);
        m.material.color.set('#ffffff');
        m.material.needsUpdate = true;
      } else {
        m.material.color.set(hairColorHex);
        m.material.needsUpdate = true;
      }
    }
  };

  if (embeddedHairModels.size > 0) {
    const embHairMeshes = base.meshes.filter((m) => /^hair/i.test(m.parent?.name || '') || /^#hair/i.test(m.parent?.parent?.name || ''));
    tintHairMeshes(embHairMeshes);
  }

  for (const hp of fr.hair?.parts || []) {
    if (!hp.nifUrl) continue;
    const hNif = await fetchNif(fullUrl(hp.nifUrl));
    if (!hNif) continue;

    if (hp.isSkinned) {
      const hObj = await buildNifObject(hNif, {
        externalBones: base.boneByName,
        resolveTexUrl: (texFileName) => fullUrl(hp.texUrl) || defaultTexResolver(texFileName),
      });
      tintHairMeshes(hObj.meshes);
      for (const m of hObj.meshes) {
        m.removeFromParent();
        base.root.add(m);
        if (hp.part === 'top') hairTopRoots.push(m);
      }
    } else if (effectiveHairLink) {
      const hObj = await buildNifObject(hNif, {
        resolveTexUrl: (texFileName) => fullUrl(hp.texUrl) || defaultTexResolver(texFileName),
      });
      tintHairMeshes(hObj.meshes);
      effectiveHairLink.add(hObj.root);
      if (hp.part === 'top') hairTopRoots.push(hObj.root);
    }
  }

  // 4. Attach Weapons (RightHand / LeftHand) & Vanity/Costume Accessories (Hat, Eye, Mouth, Back, Tail)
  const attachItemNif = async (bone, itemDef) => {
    if (!bone || !itemDef?.nifUrl) return null;
    const nif = await fetchNif(fullUrl(itemDef.nifUrl));
    if (!nif) return null;
    const obj = await buildNifObject(nif, {
      resolveTexUrl: (texFileName, _part, useExternal) => {
        if (itemDef.texUrl) return fullUrl(itemDef.texUrl);
        if (!useExternal) return null;
        return fullUrl(`/api/res/resitem/${encodeURIComponent(texFileName)}`);
      },
    });
    bone.add(obj.root);
    return obj.root;
  };

  const acc = fr.accessories || {};
  const [hatRoot, eyeRoot, mouthRoot, backRoot, tailRoot] = await Promise.all([
    attachItemNif(effectiveHairLink, acc.hat),
    attachItemNif(base.boneByName['Eye'], acc.eye),
    attachItemNif(base.boneByName['Mouth'], acc.mouth),
    attachItemNif(base.boneByName['Back'], acc.back),
    attachItemNif(base.boneByName['Tail'], acc.tail),
    attachItemNif(base.boneByName['RightHand'], fr.rightHand ? { nifUrl: fr.rightHand } : null),
    attachItemNif(base.boneByName['LeftHand'], fr.leftHand ? { nifUrl: fr.leftHand } : null),
  ]);

  const accessoryRoots = [hatRoot, eyeRoot, mouthRoot, backRoot, tailRoot].filter(Boolean);
  const hatHidesTopHair = Boolean(hatRoot && acc.hat?.ivetIndex === 2);

  // Switch between full 1:1 XelionCore Vanity/Style layer vs Classic base layer
  let showVanity = Boolean(fr.hasVanity);

  const applyLayerVisibility = (useVanity) => {
    showVanity = useVanity;
    const active = (useVanity && vanityLayer) ? vanityLayer : classicLayer;
    const inactive = (useVanity && vanityLayer) ? classicLayer : vanityLayer;

    if (inactive) {
      for (const partKey of ['body', 'leg', 'shoes']) {
        for (const m of inactive[partKey]) m.visible = false;
      }
    }

    for (const partKey of ['body', 'leg', 'shoes']) {
      const hasGrafted = active[partKey].length > 0;
      for (const m of active[partKey]) m.visible = true;
      for (const bm of baseParts[partKey]) {
        bm.visible = !hasGrafted;
        if (!hasGrafted) {
          bm.material.map = active.baseTex[partKey] || origBaseMaps.get(bm) || null;
          bm.material.needsUpdate = true;
        }
      }
    }

    for (const r of accessoryRoots) r.visible = useVanity;
    for (const hr of hairTopRoots) hr.visible = !(useVanity && hatHidesTopHair);
  };

  applyLayerVisibility(showVanity);

  // 5. Load real Gamebryo .kf animations (Idle, Run, Walk, Sit)
  const [idleClip, runClip, walkClip, sitClip] = await Promise.all([
    fetchKf(fullUrl(fr.anims?.idle)),
    fetchKf(fullUrl(fr.anims?.run)),
    fetchKf(fullUrl(fr.anims?.walk)),
    fetchKf(fullUrl(fr.anims?.sit)),
  ]);

  // 6. Wrap Gamebryo Z-up character ONCE into Three.js Y-up meters (ZERO double-scale!)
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

  // Apply frame 0 of idle immediately so character spawns in its exact Fiesta stance!
  anim.update(0);

  return {
    root,
    anim,
    rig: {
      root,
      isFiesta: true,
      hasVanity: Boolean(fr.hasVanity),
      boneByName: base.boneByName,
      getShowVanity: () => showVanity,
      setShowVanity: (v) => applyLayerVisibility(Boolean(v)),
    },
  };
}
