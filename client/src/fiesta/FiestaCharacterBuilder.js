// 1:1 Fiesta Online (Fiesta.bin) Native Character Assembler — ZERO .glb/.png converters!
// Loads raw set200.nif (ChrBasicEquip), set%03d.nif, Face%03d.nif, Hair*.nif, ResItem/*.nif, .dds, and .kf
// directly in Three.js using exact FaceLink, HairLink, Eye, Mouth, Back, Tail, RightHand, LeftHand bones.
import * as THREE from 'three';
import { fetchNif, buildNifObject } from './NifLoader.js';
import { loadDdsTexture, createModulate2xTexture } from './DdsDecoder.js';
import { fetchKf, applyKfPose } from './KfLoader.js';

const FIESTA_SCALE = 0.028; // ~1.45m tall Fiesta character in Y-up meters

class FiestaKfAnimator {
  constructor(boneByName, clips = {}, { eyeBlinkObjs = [], extraUpdaters = [] } = {}) {
    this.boneByName = boneByName;
    this.clips = clips;
    this.eyeBlinkObjs = eyeBlinkObjs;
    this.extraUpdaters = extraUpdaters;
    this.speed = 0;
    this.groundSpeed = 0;
    this.moveDir = 1;
    this.sitTarget = 0;
    this.sit = 0;
    this.jumpT = 0;
    this.airborne = false;
    this.jumpPhase = null; // 'start' | 'air' | 'land' | null
    this.isRunJump = false;
    this.activeKey = null;
    this.clipTime = 0;
    this.crossfadeLeft = 0;

    // Natural Fiesta eye-blink state: EyeShape stays hidden (open eyes!) and flashes 0.12s every ~3.6-4.8s
    this.blinkCountdown = 2.8;
    this.blinkHold = 0;
    this.blinkCycle = 0;

    this._rest = {};
    for (const [name, b] of Object.entries(boneByName)) {
      this._rest[name] = { p: b.position.clone(), q: b.quaternion.clone() };
    }
  }

  triggerJump(isRunning = false) {
    this.isRunJump = Boolean(isRunning);
    this.airborne = true;
    this.jumpPhase = 'start';
    // Force clean restart even if re-jumping right out of landing
    this.activeKey = null;
  }

  triggerLand(isRunning = false) {
    this.airborne = false;
    this.isRunJump = Boolean(isRunning);
    if (this.clips.jumpStandLand || this.clips.jumpRunLand) {
      this.jumpPhase = 'land';
      this.activeKey = null;
    } else {
      this.jumpPhase = null;
    }
  }

  update(dt, camera = null) {
    this.sit += (this.sitTarget - this.sit) * Math.min(1, dt * 8);

    // 1. Eye blink update (EyeShape visible ONLY during 0.12s blink pulse)
    if (this.eyeBlinkObjs.length > 0) {
      if (dt > 0) {
        if (this.blinkHold > 0) {
          this.blinkHold -= dt;
          if (this.blinkHold <= 0) {
            for (const o of this.eyeBlinkObjs) o.visible = false;
          }
        } else {
          this.blinkCountdown -= dt;
          if (this.blinkCountdown <= 0) {
            this.blinkHold = 0.12;
            this.blinkCycle = (this.blinkCycle + 1) % 5;
            this.blinkCountdown = 3.2 + this.blinkCycle * 0.45;
            for (const o of this.eyeBlinkObjs) o.visible = true;
          }
        }
      } else {
        for (const o of this.eyeBlinkObjs) o.visible = false;
      }
    }

    // 2. Tick attached NIF controllers & VFX particle emitters (Minimon, Fire Crystal, etc.)
    if (dt > 0 && this.extraUpdaters.length > 0) {
      for (let i = 0; i < this.extraUpdaters.length; i++) {
        this.extraUpdaters[i](dt, camera);
      }
    }

    // 3. Select active .kf sequence (Jump state machine takes priority over ground locomotion)
    let nextKey = 'idle';
    let timeScale = 1.0;
    let loopClip = true;

    if (this.jumpPhase === 'start') {
      const startKey = (this.isRunJump && this.clips.jumpRunStart) ? 'jumpRunStart' : 'jumpStandStart';
      const startClip = this.clips[startKey] || this.clips.jumpAir;
      if (startClip && this.clips[startKey]) {
        nextKey = startKey;
        timeScale = startKey === 'jumpStandStart' ? 1.35 : 1.15;
        loopClip = false;
        if (this.activeKey === startKey && this.clipTime >= startClip.duration * 0.85) {
          this.jumpPhase = this.airborne ? 'air' : null;
        }
      } else {
        this.jumpPhase = this.airborne ? 'air' : null;
      }
    }

    if (this.jumpPhase === 'air') {
      if (!this.airborne) {
        this.triggerLand(this.speed > 0.25);
      } else if (this.clips.jumpAir) {
        nextKey = 'jumpAir';
        timeScale = 1.0;
        loopClip = true;
      }
    }

    if (this.jumpPhase === 'land') {
      const landKey = (this.isRunJump && this.clips.jumpRunLand) ? 'jumpRunLand' : 'jumpStandLand';
      const landClip = this.clips[landKey] || this.clips.jumpStandLand;
      if (landClip) {
        nextKey = landKey;
        timeScale = 1.0;
        loopClip = false;
        const cancelEarly = this.speed > 0.35 && this.clipTime >= landClip.duration * 0.55;
        if (this.activeKey === nextKey && (this.clipTime >= landClip.duration || cancelEarly)) {
          this.jumpPhase = null;
        }
      } else {
        this.jumpPhase = null;
      }
    }

    if (!this.jumpPhase) {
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
    }

    const clip = this.clips[nextKey] || this.clips.idle || null;
    if (!clip) return;

    if (this.activeKey !== nextKey) {
      const wasActive = this.activeKey !== null;
      this.activeKey = nextKey;
      this.clipTime = 0;
      this.crossfadeLeft = wasActive ? (this.jumpPhase ? 0.08 : 0.14) : 0;
    } else {
      // Monotonic phase advance — NEVER multiply total elapsed time by varying timeScale!
      this.clipTime += dt * timeScale;
    }

    let blendAlpha = 1.0;
    if (this.crossfadeLeft > 0 && dt > 0) {
      this.crossfadeLeft = Math.max(0, this.crossfadeLeft - dt);
      blendAlpha = Math.min(1, dt * (this.jumpPhase ? 22 : 16));
    }

    applyKfPose(clip, this.clipTime, this.boneByName, this._rest, blendAlpha, loopClip);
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

  const embeddedHairPartByModel = new Map();
  for (const hp of fr.hair?.parts || []) {
    if (hp.isSkinned && !hp.nifUrl) {
      keepEmbeddedNames.push(`#${hp.model}`);
      embeddedHairPartByModel.set(hp.model.toLowerCase(), hp.part);
    }
  }

  // 1. Load & instantiate official base NIF from ChrBasicEquip.shn (set200.nif / set001.nif)
  const baseNif = await fetchNif(fullUrl(fr.baseNifUrl));
  if (!baseNif) return null;

  const base = await buildNifObject(baseNif, {
    skipEmbeddedHead: true,
    keepEmbeddedNames,
    enableOutline: true,
    resolveTexUrl: (texFileName, part, useExternal) => {
      if (part === 'eyeshape' || /eyeshape/i.test(texFileName)) return fullUrl(fr.face?.eyeTexUrl);
      if (/^face/i.test(part)) return fullUrl(fr.face?.texUrl);
      if (!useExternal) return null;
      return defaultTexResolver(texFileName);
    },
  });

  const eyeBlinkObjs = [...(base.eyeBlinkObjs || [])];
  const extraUpdaters = [];
  const registerNifObjUpdater = (nifObj) => {
    if (nifObj?.update) {
      extraUpdaters.push((dt, cam) => {
        if (nifObj.root.visible) nifObj.update(dt, cam);
      });
    }
  };
  registerNifObjUpdater(base);

  // Index base LOD0 body/leg/shoes meshes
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
      enableOutline: true,
      resolveTexUrl: (texFileName, _part, useExternal) => {
        if (texUrl) return fullUrl(texUrl);
        return useExternal ? defaultTexResolver(texFileName) : null;
      },
    });

    const out = [];
    for (const m of partObj.meshes) {
      m.removeFromParent();
      base.root.add(m);
      if (m.userData.outlineMesh) {
        m.userData.outlineMesh.removeFromParent();
        base.root.add(m.userData.outlineMesh);
      }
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
        enableOutline: true,
        resolveTexUrl: (texFileName, part) => {
          if (part === 'eyeshape' || /eyeshape/i.test(texFileName)) return fullUrl(fr.face.eyeTexUrl);
          return fullUrl(fr.face.texUrl) || defaultTexResolver(texFileName);
        },
      });
      effectiveFaceLink.add(faceObj.root);
      if (faceObj.eyeBlinkObjs?.length) eyeBlinkObjs.push(...faceObj.eyeBlinkObjs);
      registerNifObjUpdater(faceObj);
    }
  }

  // Ensure every EyeShape mesh starts hidden (open eyes on face texture!)
  for (const eo of eyeBlinkObjs) eo.visible = false;

  // 3. Attach Hair parts (Front / Top / Bottom / Acc) directly to official HairLink bone!
  const hairRootsByPart = { front: [], top: [], bottom: [], acc: [] };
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

  if (embeddedHairPartByModel.size > 0) {
    const embHairMeshes = [];
    for (const m of base.meshes) {
      const pName = m.parent?.name || '';
      const gpName = m.parent?.parent?.name || '';
      if (/^hair/i.test(pName) || /^#hair/i.test(gpName)) {
        embHairMeshes.push(m);
        const cleanModel = gpName.replace(/^#/, '').toLowerCase();
        const pk = embeddedHairPartByModel.get(cleanModel);
        if (pk && hairRootsByPart[pk]) hairRootsByPart[pk].push(m);
      }
    }
    tintHairMeshes(embHairMeshes);
  }

  for (const hp of fr.hair?.parts || []) {
    if (!hp.nifUrl) continue;
    const hNif = await fetchNif(fullUrl(hp.nifUrl));
    if (!hNif) continue;

    if (hp.isSkinned) {
      const hObj = await buildNifObject(hNif, {
        externalBones: base.boneByName,
        enableOutline: true,
        resolveTexUrl: (texFileName) => fullUrl(hp.texUrl) || defaultTexResolver(texFileName),
      });
      tintHairMeshes(hObj.meshes);
      for (const m of hObj.meshes) {
        m.removeFromParent();
        base.root.add(m);
        if (m.userData.outlineMesh) {
          m.userData.outlineMesh.removeFromParent();
          base.root.add(m.userData.outlineMesh);
        }
        if (hairRootsByPart[hp.part]) hairRootsByPart[hp.part].push(m);
      }
    } else if (effectiveHairLink) {
      const hObj = await buildNifObject(hNif, {
        enableOutline: true,
        resolveTexUrl: (texFileName) => fullUrl(hp.texUrl) || defaultTexResolver(texFileName),
      });
      tintHairMeshes(hObj.meshes);
      effectiveHairLink.add(hObj.root);
      if (hairRootsByPart[hp.part]) hairRootsByPart[hp.part].push(hObj.root);
    }
  }

  // 4. Attach Weapons (+5..+12 WUP01/WUP02 upgrade glow!), Armor Dummies (DummyType 1..29), Accessories, Minimon, and Costume Effects
  const isNodeUnderHiddenAncestor = (node, stopRoot) => {
    let cur = node;
    while (cur && cur !== stopRoot) {
      if (!cur.visible) return true;
      cur = cur.parent;
    }
    return false;
  };

  const attachItemNif = async (bone, itemDef, { hideSideNode = null, assetRoot = 'resitem', enableOutline = true } = {}) => {
    if (!bone || !itemDef?.nifUrl) return null;
    const nif = await fetchNif(fullUrl(itemDef.nifUrl));
    if (!nif) return null;
    const effectiveHide = hideSideNode ?? itemDef.hideSideNode ?? null;
    const obj = await buildNifObject(nif, {
      enableOutline,
      resolveTexUrl: (texFileName, _part, useExternal) => {
        if (itemDef.texUrl) return fullUrl(itemDef.texUrl);
        if (!useExternal) return null;
        if (assetRoot === 'reschar') return defaultTexResolver(texFileName);
        if (assetRoot === 'reseffect') return fullUrl(`/api/res/reseffect/${encodeURIComponent(texFileName)}`);
        return fullUrl(`/api/res/resitem/${encodeURIComponent(texFileName)}`);
      },
    });
    if (effectiveHide && obj.boneByName[effectiveHide]) {
      obj.boneByName[effectiveHide].visible = false;
    }

    // Exact Fiesta.bin.asm @ 0x658fad..0x659076: attach reseffect/ItemEffect%03d.nif onto active WUP01 / WUP02 weapon nodes!
    if (itemDef.upgradeEffectUrl) {
      const wupNodes = [];
      for (const [bName, bNode] of Object.entries(obj.boneByName)) {
        if (/^WUP0[12]$/i.test(bName) && !isNodeUnderHiddenAncestor(bNode, obj.root)) {
          wupNodes.push(bNode);
        }
      }
      const targets = wupNodes.length > 0 ? wupNodes : [obj.root];
      for (const wupTarget of targets) {
        await attachItemNif(wupTarget, { nifUrl: itemDef.upgradeEffectUrl }, { assetRoot: 'reseffect', enableOutline: false });
      }
    }

    bone.add(obj.root);
    registerNifObjUpdater(obj);
    return obj.root;
  };

  const attachLayeredItem = async (bone, vanityDef, classicDef, opts = {}) => {
    const same = JSON.stringify(vanityDef || null) === JSON.stringify(classicDef || null);
    if (same) {
      const r = await attachItemNif(bone, vanityDef, opts);
      return { vanityRoot: r, classicRoot: r };
    }
    const [vanityRoot, classicRoot] = await Promise.all([
      attachItemNif(bone, vanityDef, opts),
      attachItemNif(bone, classicDef, opts),
    ]);
    return { vanityRoot, classicRoot };
  };

  const resolveDummyBone = (boneName) => {
    if (boneName === 'HairLink') return effectiveHairLink;
    if (boneName === 'HatAcc') return base.boneByName['HatAcc'] || effectiveHairLink;
    if (boneName === 'World_Cos' || boneName === 'World') return base.root;
    return base.boneByName[boneName] || base.boneByName['Chest'] || base.root;
  };

  const attachDummySet = async (attachments, { enableOutline = false } = {}) => {
    if (!attachments?.length) return [];
    const roots = await Promise.all(
      attachments.map((att) => attachItemNif(resolveDummyBone(att.boneName), att, {
        hideSideNode: att.hideSideNode || null,
        assetRoot: 'reschar',
        enableOutline,
      })),
    );
    return roots.filter(Boolean);
  };

  const vAcc = fr.accessories || {};
  const cAcc = fr.classicAccessories || {};
  const mm = fr.minimon || {};
  const eff = fr.cosEffect || {};
  const chestBone = base.boneByName['Chest'] || base.boneByName['Bip01 Spine1'];
  // Exact Fiesta.bin.asm @ 0x657290: Weapon (parent=Bip01 R Hand) & Shield (parent=Bip01 L Hand)
  const weaponBone = base.boneByName['Weapon'] || base.boneByName['RightHand'];
  const shieldBone = base.boneByName['Shield'] || base.boneByName['LeftHand'];

  const vWeapons = fr.weapons?.vanity || {
    right: fr.rightHand ? { nifUrl: fr.rightHand } : null,
    left: fr.leftHand ? { nifUrl: fr.leftHand } : null,
  };
  const cWeapons = fr.weapons?.classic || vWeapons;

  const vOutfitDummies = fr.vanityOutfit?.dummies || [];
  const cOutfitDummies = fr.classicOutfit?.dummies || [];
  const sameOutfitDummies = JSON.stringify(vOutfitDummies) === JSON.stringify(cOutfitDummies);
  const sameEffect = JSON.stringify(eff.vanity || null) === JSON.stringify(eff.classic || null);

  const [
    hatLayer,
    eyeLayer,
    mouthLayer,
    backLayer,
    tailLayer,
    minimonLeftLayer,
    minimonRightLayer,
    rightWeaponLayer,
    leftWeaponLayer,
    vanityDummyRoots,
    classicDummyRoots,
    vanityEffectRoots,
    classicEffectRoots,
  ] = await Promise.all([
    attachLayeredItem(effectiveHairLink, vAcc.hat, cAcc.hat),
    attachLayeredItem(base.boneByName['Eye'], vAcc.eye, cAcc.eye),
    attachLayeredItem(base.boneByName['Mouth'], vAcc.mouth, cAcc.mouth),
    attachLayeredItem(base.boneByName['Back'], vAcc.back, cAcc.back),
    attachLayeredItem(base.boneByName['Tail'], vAcc.tail, cAcc.tail),
    attachLayeredItem(chestBone, mm.vanityLeft, mm.classicLeft, { hideSideNode: 'Right' }),
    attachLayeredItem(chestBone, mm.vanityRight, mm.classicRight, { hideSideNode: 'Left' }),
    attachLayeredItem(weaponBone, vWeapons.right, cWeapons.right),
    attachLayeredItem(shieldBone, vWeapons.left, cWeapons.left),
    attachDummySet(vOutfitDummies, { enableOutline: true }),
    sameOutfitDummies ? Promise.resolve(null) : attachDummySet(cOutfitDummies, { enableOutline: true }),
    attachDummySet(eff.vanity?.attachments, { enableOutline: false }),
    sameEffect ? Promise.resolve(null) : attachDummySet(eff.classic?.attachments, { enableOutline: false }),
  ]);

  const layeredPairs = [
    hatLayer,
    eyeLayer,
    mouthLayer,
    backLayer,
    tailLayer,
    minimonLeftLayer,
    minimonRightLayer,
    rightWeaponLayer,
    leftWeaponLayer,
  ];

  const resolveHiddenHairParts = (hatDef, hatObj) => {
    if (!hatObj || !hatDef) return new Set();
    if (Array.isArray(hatDef.hideHairParts)) return new Set(hatDef.hideHairParts);
    // Fallback from ItemViewEquipTypeInfo.shn HairVisibleState table
    const iv = Number(hatDef.ivetIndex || 0);
    if (iv === 1) return new Set(['top']);
    if (iv === 2 || iv === 3) return new Set(['top', 'front', 'acc']);
    if (iv === 4) return new Set(['top', 'front', 'bottom', 'acc']);
    return new Set();
  };

  // Switch between full 1:1 XelionCore Vanity/Style layer vs Classic base layer
  let showVanity = Boolean(fr.hasVanity);

  const setObjVisible = (o, v) => {
    o.visible = v;
    if (o.userData?.outlineMesh) o.userData.outlineMesh.visible = v;
  };

  const applyLayerVisibility = (useVanity) => {
    showVanity = useVanity;
    const active = (useVanity && vanityLayer) ? vanityLayer : classicLayer;
    const inactive = (useVanity && vanityLayer) ? classicLayer : vanityLayer;

    if (inactive) {
      for (const partKey of ['body', 'leg', 'shoes']) {
        for (const m of inactive[partKey]) setObjVisible(m, false);
      }
    }

    for (const partKey of ['body', 'leg', 'shoes']) {
      const hasGrafted = active[partKey].length > 0;
      for (const m of active[partKey]) setObjVisible(m, true);
      for (const bm of baseParts[partKey]) {
        setObjVisible(bm, !hasGrafted);
        if (!hasGrafted) {
          const nextMap = active.baseTex[partKey] || origBaseMaps.get(bm) || null;
          bm.material.map = nextMap;
          bm.material.needsUpdate = true;
          if (bm.userData?.outlineMesh?.material?.uniforms) {
            bm.userData.outlineMesh.material.uniforms.uMap.value = nextMap;
            bm.userData.outlineMesh.material.uniforms.uHasMap.value = nextMap ? 1 : 0;
          }
        }
      }
    }

    for (const pair of layeredPairs) {
      if (pair.vanityRoot === pair.classicRoot) {
        if (pair.vanityRoot) pair.vanityRoot.visible = Boolean(useVanity ? pair.vanityRoot : pair.classicRoot);
      } else {
        if (pair.vanityRoot) pair.vanityRoot.visible = useVanity;
        if (pair.classicRoot) pair.classicRoot.visible = !useVanity;
      }
    }

    if (sameOutfitDummies) {
      for (const r of vanityDummyRoots) setObjVisible(r, true);
    } else {
      for (const r of vanityDummyRoots) setObjVisible(r, useVanity);
      for (const r of (classicDummyRoots || [])) setObjVisible(r, !useVanity);
    }

    if (sameEffect) {
      for (const r of vanityEffectRoots) r.visible = true;
    } else {
      for (const r of vanityEffectRoots) r.visible = useVanity;
      for (const r of (classicEffectRoots || [])) r.visible = !useVanity;
    }

    const activeHatDef = useVanity ? vAcc.hat : cAcc.hat;
    const activeHatRoot = useVanity ? hatLayer.vanityRoot : hatLayer.classicRoot;
    const hiddenHair = resolveHiddenHairParts(activeHatDef, activeHatRoot);
    for (const [partKey, list] of Object.entries(hairRootsByPart)) {
      const vis = !hiddenHair.has(partKey);
      for (const hr of list) setObjVisible(hr, vis);
    }
  };

  applyLayerVisibility(showVanity);

  // 5. Load real Gamebryo .kf animations (Idle, Run, Walk, Sit, and all 5 Jump sequences!)
  const [
    idleClip,
    runClip,
    walkClip,
    sitClip,
    jumpStandStartClip,
    jumpRunStartClip,
    jumpAirClip,
    jumpStandLandClip,
    jumpRunLandClip,
  ] = await Promise.all([
    fetchKf(fullUrl(fr.anims?.idle)),
    fetchKf(fullUrl(fr.anims?.run)),
    fetchKf(fullUrl(fr.anims?.walk)),
    fetchKf(fullUrl(fr.anims?.sit)),
    fetchKf(fullUrl(fr.anims?.jumpStandStart)),
    fetchKf(fullUrl(fr.anims?.jumpRunStart)),
    fetchKf(fullUrl(fr.anims?.jumpAir)),
    fetchKf(fullUrl(fr.anims?.jumpStandLand)),
    fetchKf(fullUrl(fr.anims?.jumpRunLand)),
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
    jumpStandStart: jumpStandStartClip,
    jumpRunStart: jumpRunStartClip,
    jumpAir: jumpAirClip,
    jumpStandLand: jumpStandLandClip,
    jumpRunLand: jumpRunLandClip,
  }, {
    eyeBlinkObjs,
    extraUpdaters,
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
