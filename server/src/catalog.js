// Loads real Fiesta Online / XelionCore SHN tables:
// ClassName.shn, FaceInfo.shn, HairInfo.shn, HairColorInfo.shn (+ HDetail/*.tga real RGB), ItemInfo.shn, ItemViewInfo.shn.
import fs from 'node:fs';
import path from 'node:path';
import { readSHN } from './shn.js';

export const FIESTA_EQUIP_SLOTS = {
  1: { key: 'head', label: 'Casco' },
  2: { key: 'costume_head', label: 'Casco (Costume)' },
  7: { key: 'body', label: 'Armadura' },
  8: { key: 'costume_body', label: 'Armadura (Costume)' },
  9: { key: 'back', label: 'Espalda / Alas' },
  10: { key: 'left_hand', label: 'Mano Izq. / Escudo' },
  11: { key: 'costume_left_hand', label: 'Escudo (Costume)' },
  12: { key: 'right_hand', label: 'Arma Principal' },
  13: { key: 'costume_right_hand', label: 'Arma (Costume)' },
  15: { key: 'ring_l', label: 'Anillo Izq.' },
  16: { key: 'ring_r', label: 'Anillo Der.' },
  17: { key: 'costume_effect', label: 'Efecto / Aura' },
  18: { key: 'hip', label: 'Cola / Cadera' },
  19: { key: 'pants', label: 'Pantalones' },
  20: { key: 'costume_pants', label: 'Pantalones (Costume)' },
  21: { key: 'boots', label: 'Botas' },
  22: { key: 'costume_boots', label: 'Botas (Costume)' },
  24: { key: 'mouth', label: 'Boca' },
  25: { key: 'minimon_l', label: 'Minimon Izq.' },
  26: { key: 'eye', label: 'Ojos / Lentes' },
  27: { key: 'acc_head_a', label: 'Accesorio Cabeza' },
  28: { key: 'minimon_r', label: 'Minimon Der.' },
  29: { key: 'acc_shield', label: 'Escudo Acc.' },
  30: { key: 'talisman', label: 'Talismán' },
  31: { key: 'vanity_head', label: 'Gorro (Estilo)' },
  32: { key: 'vanity_eye', label: 'Lentes (Estilo)' },
  33: { key: 'vanity_mouth', label: 'Máscara (Estilo)' },
  34: { key: 'vanity_back', label: 'Alas / Espalda (Estilo)' },
  35: { key: 'vanity_body', label: 'Traje / Armadura (Estilo)' },
  36: { key: 'vanity_pants', label: 'Pantalones (Estilo)' },
  37: { key: 'vanity_boots', label: 'Botas (Estilo)' },
  38: { key: 'vanity_minimon_l', label: 'Minimon (Estilo)' },
  39: { key: 'vanity_hip', label: 'Cola (Estilo)' },
  40: { key: 'vanity_minimon_r', label: 'Mascota (Estilo)' },
  41: { key: 'vanity_effect', label: 'Efecto (Estilo)' },
  42: { key: 'vanity_left_hand', label: 'Mano Izq. (Estilo)' },
  43: { key: 'vanity_right_hand', label: 'Arma (Estilo)' },
  44: { key: 'vanity_shield', label: 'Escudo (Estilo)' },
};

// Base class group for Fiesta folder resolution (Fighter/Cleric/Archer/Mage/Joker/Sentinel)
export function getClassArchetype(classId) {
  const id = Number(classId || 1);
  if (id >= 1 && id <= 5) return { chrClassIdx: 0, folderBase: 'Fighter', short: 'F', group: 'FC', kfmPrefix: 'Fig' };
  if (id >= 6 && id <= 10) return { chrClassIdx: 1, folderBase: 'Cleric', short: 'C', group: 'FC', kfmPrefix: 'Cle' };
  if (id >= 11 && id <= 15) return { chrClassIdx: 2, folderBase: 'Archer', short: 'A', group: 'AM', kfmPrefix: 'Arc' };
  if (id >= 16 && id <= 20) return { chrClassIdx: 3, folderBase: 'Mage', short: 'M', group: 'AM', kfmPrefix: 'Mag' };
  if (id >= 21 && id <= 25) return { chrClassIdx: 4, folderBase: 'Joker', short: 'J', group: 'FC', kfmPrefix: 'Joker' };
  if (id >= 26 && id <= 30) return { chrClassIdx: 5, folderBase: 'Sentinel', short: 'S', group: 'FC', kfmPrefix: 'Sentinel' };
  return { chrClassIdx: 0, folderBase: 'Fighter', short: 'F', group: 'FC', kfmPrefix: 'Fig' };
}

// Decode UpEffect.shn by column index (UpEffect[0..11] and UpTexture[0..11] share unnamed array columns in Fiesta SHN)
function readUpEffectShn(filePath) {
  const map = new Map();
  const raw = fs.readFileSync(filePath);
  if (raw.length <= 36) return map;
  const data = Buffer.from(raw.subarray(36));
  let num = data.length & 0xff;
  for (let i = data.length - 1; i >= 0; i--) {
    data[i] ^= num;
    let nextNum = i & 0x0f;
    nextNum = (nextNum + 0x55) & 0xff;
    nextNum ^= ((i & 0xff) * 11) & 0xff;
    nextNum ^= num;
    nextNum ^= 0xaa;
    num = nextNum & 0xff;
  }
  let off = 4;
  const recordCount = data.readUInt32LE(off); off += 4;
  off += 4; // defaultRecordLen
  const colCount = data.readUInt32LE(off); off += 4;
  const cols = [];
  for (let c = 0; c < colCount; c++) {
    off += 48;
    const type = data.readUInt32LE(off); off += 4;
    const len = data.readInt32LE(off); off += 4;
    cols.push({ type, len });
  }
  for (let r = 0; r < recordCount && off + 2 <= data.length; r++) {
    const rowLen = data.readUInt16LE(off);
    let p = off + 2;
    const vals = [];
    for (const c of cols) {
      vals.push(c.len === 2 ? data.readUInt16LE(p) : data.readUInt8(p));
      p += c.len;
    }
    const id = Number(vals[0] || 0);
    if (id > 0) {
      map.set(id, {
        id,
        upEffects: vals.slice(1, 13),   // +1..+12 -> ItemEffect%03d.nif (0xff = none)
        upTextures: vals.slice(13, 25), // +1..+12 -> UpgradeTexEff%02d.nif (0xff = none)
      });
    }
    off += rowLen;
  }
  return map;
}

// Read real average RGB color from an uncompressed/RLE 24/32-bit TGA (reschar/HDetail/*.tga)
function readTgaAverageHex(tgaPath) {
  try {
    const buf = fs.readFileSync(tgaPath);
    if (buf.length < 18) return null;
    const idLen = buf[0];
    const imgType = buf[2];
    const w = buf.readUInt16LE(12);
    const h = buf.readUInt16LE(14);
    const bpp = buf[16];
    if ((imgType !== 2 && imgType !== 10) || (bpp !== 24 && bpp !== 32)) return null;
    const bytesPerPx = bpp / 8;
    let off = 18 + idLen;
    let sr = 0, sg = 0, sb = 0, count = 0;
    const total = w * h;

    if (imgType === 2) {
      for (let i = 0; i < total && off + bytesPerPx <= buf.length; i++) {
        sb += buf[off]; sg += buf[off + 1]; sr += buf[off + 2];
        off += bytesPerPx;
        count++;
      }
    } else {
      // RLE TGA
      while (count < total && off < buf.length) {
        const hdr = buf[off++];
        const run = (hdr & 0x7f) + 1;
        if (hdr & 0x80) {
          const b = buf[off], g = buf[off + 1], r = buf[off + 2];
          off += bytesPerPx;
          sr += r * run; sg += g * run; sb += b * run;
          count += run;
        } else {
          for (let k = 0; k < run && off + bytesPerPx <= buf.length; k++) {
            sb += buf[off]; sg += buf[off + 1]; sr += buf[off + 2];
            off += bytesPerPx;
            count++;
          }
        }
      }
    }
    if (!count) return null;
    const hex = (v) => Math.max(0, Math.min(255, Math.round(v / count))).toString(16).padStart(2, '0');
    return `#${hex(sr)}${hex(sg)}${hex(sb)}`;
  } catch {
    return null;
  }
}

function cleanStr(v) {
  const s = String(v || '').trim();
  return !s || s === '-' || s === '0' ? null : s;
}

export function loadXelionCatalog(dataDir, clientDir) {
  const classes = new Map();
  const hairColors = new Map();
  const hairs = new Map();
  const faces = new Map();
  const items = new Map();
  const basicEquips = new Map();
  const ivetTypes = new Map();
  const viewDummies = new Map();
  const maps = new Map();
  let upEffects = new Map();

  const resolveShnPath = (fileName) => {
    const p1 = path.join(dataDir, fileName);
    if (fs.existsSync(p1)) return p1;
    if (clientDir) {
      const p2 = path.join(clientDir, 'ressystem', fileName);
      if (fs.existsSync(p2)) return p2;
    }
    return null;
  };

  if (clientDir) {
    try {
      const cbePath = resolveShnPath('ChrBasicEquip.shn');
      if (cbePath) {
        const cbe = readSHN(cbePath);
        for (const r of cbe.rows) {
          basicEquips.set(Number(r.ChrClass), {
            mSetNo: Number(r.MSetNo || 200),
            fSetNo: Number(r.FSetNo || 200),
          });
        }
      }
    } catch (err) {
      console.warn('[catalog] ChrBasicEquip.shn error:', err.message);
    }
  }

  try {
    const ivetPath = resolveShnPath('ItemViewEquipTypeInfo.shn');
    if (ivetPath) {
      const ivetFile = readSHN(ivetPath);
      for (const r of ivetFile.rows) {
        const idx = Number(r.IVET_Index || 0);
        const rawState = r.HairVisibleState;
        const mask = typeof rawState === 'number'
          ? (rawState & 0xff)
          : (typeof rawState === 'string' && rawState.length > 0 ? (rawState.charCodeAt(0) & 0xff) : 0);
        const hideHairParts = [];
        if (mask & 0x80) hideHairParts.push('top');
        if (mask & 0x40) hideHairParts.push('front');
        if (mask & 0x30) hideHairParts.push('bottom');
        if (mask & 0x0c) hideHairParts.push('acc');
        ivetTypes.set(idx, {
          ivetIndex: idx,
          cosArmor: Boolean(r.CosArmor),
          cosPants: Boolean(r.CosPants),
          cosBoots: Boolean(r.CosBoots),
          hairMask: mask,
          hideHairParts,
        });
      }
    }
  } catch (err) {
    console.warn('[catalog] ItemViewEquipTypeInfo.shn error:', err.message);
  }

  try {
    const mapPath = resolveShnPath('MapInfo.shn');
    if (mapPath) {
      const mapFile = readSHN(mapPath);
      for (const r of mapFile.rows) {
        const mapName = String(r.MapName || '').trim();
        if (!mapName) continue;
        const entry = {
          id: Number(r.ID || 0),
          mapName,
          name: String(r.Name || mapName).trim(),
          folderName: String(r.MapFolderName || mapName).trim(),
          regenX: Number(r.RegenX || 5658),
          regenY: Number(r.RegenY || 4244),
          inSide: Number(r.InSide || 0),
          sight: Number(r.Sight || 1600),
        };
        maps.set(mapName.toLowerCase(), entry);
      }
    }
  } catch (err) {
    console.warn('[catalog] MapInfo.shn error:', err.message);
  }

  try {
    const upPath = resolveShnPath('UpEffect.shn');
    if (upPath) upEffects = readUpEffectShn(upPath);
  } catch (err) {
    console.warn('[catalog] UpEffect.shn error:', err.message);
  }

  try {
    const ivdPath = resolveShnPath('ItemViewDummy.shn');
    if (ivdPath) {
      const ivdFile = readSHN(ivdPath);
      // Exact 1:1 Fiesta.bin.asm @ 0x658b00..0x658e8c DummyType 1..29 jump table + 0x6559e0 sideMode ("Left"/"Right")
      const DUMMY_TYPE_TARGETS = {
        1: [{ boneName: 'HairLink', hideSideNode: null }],
        2: [{ boneName: 'HatAcc', hideSideNode: null }],
        3: [{ boneName: 'Back', hideSideNode: null }],
        4: [{ boneName: 'Eye', hideSideNode: null }],
        5: [{ boneName: 'Mouth', hideSideNode: null }],
        6: [{ boneName: 'Chest', hideSideNode: null }],
        7: [{ boneName: 'Chest_R', hideSideNode: null }],
        8: [{ boneName: 'Body', hideSideNode: null }],
        9: [{ boneName: 'Belt', hideSideNode: null }],
        10: [{ boneName: 'Tail', hideSideNode: null }],
        11: [{ boneName: 'LeftShoulder', hideSideNode: 'Right' }, { boneName: 'RightShoulder', hideSideNode: 'Left' }],
        12: [{ boneName: 'LeftShoulder', hideSideNode: 'Right' }],
        13: [{ boneName: 'RightShoulder', hideSideNode: 'Left' }],
        14: [{ boneName: 'LeftUpperArm', hideSideNode: 'Right' }, { boneName: 'RightUpperArm', hideSideNode: 'Left' }],
        15: [{ boneName: 'LeftUpperArm', hideSideNode: 'Right' }],
        16: [{ boneName: 'RightUpperArm', hideSideNode: 'Left' }],
        17: [{ boneName: 'LeftBracelet', hideSideNode: 'Right' }, { boneName: 'RightBracelet', hideSideNode: 'Left' }],
        18: [{ boneName: 'LeftBracelet', hideSideNode: 'Right' }],
        19: [{ boneName: 'RightBracelet', hideSideNode: 'Left' }],
        20: [{ boneName: 'LeftThigh', hideSideNode: 'Right' }, { boneName: 'RightThigh', hideSideNode: 'Left' }],
        21: [{ boneName: 'LeftThigh', hideSideNode: 'Right' }],
        22: [{ boneName: 'RightThigh', hideSideNode: 'Left' }],
        23: [{ boneName: 'LeftCalf', hideSideNode: 'Right' }, { boneName: 'RightCalf', hideSideNode: 'Left' }],
        24: [{ boneName: 'LeftCalf', hideSideNode: 'Right' }],
        25: [{ boneName: 'RightCalf', hideSideNode: 'Left' }],
        26: [{ boneName: 'LeftShoesAcc', hideSideNode: 'Right' }, { boneName: 'RightShoesAcc', hideSideNode: 'Left' }],
        27: [{ boneName: 'LeftShoesAcc', hideSideNode: 'Right' }],
        28: [{ boneName: 'RightShoesAcc', hideSideNode: 'Left' }],
        29: [{ boneName: 'World_Cos', hideSideNode: null }],
      };
      for (const r of ivdFile.rows) {
        const key = String(r.InxName || '').trim().toLowerCase();
        const nif = cleanStr(r.Nif);
        if (!key || !nif) continue;
        const dt = Number(r.DummyType || 0);
        const targets = DUMMY_TYPE_TARGETS[dt];
        if (!targets) continue;
        if (!viewDummies.has(key)) viewDummies.set(key, []);
        const tex = cleanStr(r.ArmorTexture);
        const isMale = Number(r.IsMale || 0);
        for (const t of targets) {
          viewDummies.get(key).push({
            isMale,
            dummyType: dt,
            boneName: t.boneName,
            hideSideNode: t.hideSideNode,
            nif,
            tex,
          });
        }
      }
    }
  } catch (err) {
    console.warn('[catalog] ItemViewDummy.shn error:', err.message);
  }

  try {
    const clsFile = readSHN(path.join(dataDir, 'ClassName.shn'));
    for (const r of clsFile.rows) {
      classes.set(Number(r.ClassID), {
        id: Number(r.ClassID),
        prefix: r.acPrefix || '',
        engName: r.acEngName || `Class ${r.ClassID}`,
        localName: r.acLocalName || r.acEngName || `Class ${r.ClassID}`,
      });
    }
  } catch (err) {
    console.warn('[catalog] ClassName.shn error:', err.message);
  }

  try {
    const hcFile = readSHN(path.join(dataDir, 'HairColorInfo.shn'));
    const hdetailDir = clientDir ? path.join(clientDir, 'reschar', 'HDetail') : null;
    for (const r of hcFile.rows) {
      const texName = cleanStr(r.ColorTextureName);
      let hex = null;
      if (texName && hdetailDir) {
        const tgaPath = path.join(hdetailDir, `${texName}.tga`);
        hex = readTgaAverageHex(tgaPath);
      }
      hairColors.set(Number(r.ID), {
        id: Number(r.ID),
        indexName: r.IndexName || '',
        name: r.Name || `Color ${r.ID}`,
        texture: texName,
        hex: hex || '#3a3540',
      });
    }
  } catch (err) {
    console.warn('[catalog] HairColorInfo.shn error:', err.message);
  }

  try {
    const hFile = readSHN(path.join(dataDir, 'HairInfo.shn'));
    for (const r of hFile.rows) {
      hairs.set(Number(r.ID), {
        id: Number(r.ID),
        indexName: r.IndexName || '',
        name: r.HairName || `Hair ${r.ID}`,
        front: cleanStr(r.acModelName_Front),
        frontTex: cleanStr(r.FrontTex),
        bottom: cleanStr(r.acModelName_Bottom),
        bottomTex: cleanStr(r.BottomTex),
        top: cleanStr(r.acModelName_Top),
        topTex: cleanStr(r.TopTex),
        acc: cleanStr(r.acModelName_Acc),
        accTex: cleanStr(r.Acc1Tex),
      });
    }
  } catch (err) {
    console.warn('[catalog] HairInfo.shn error:', err.message);
  }

  try {
    const fFile = readSHN(path.join(dataDir, 'FaceInfo.shn'));
    for (const r of fFile.rows) {
      faces.set(Number(r.ID), r);
    }
  } catch (err) {
    console.warn('[catalog] FaceInfo.shn error:', err.message);
  }

  try {
    const viewFile = readSHN(path.join(dataDir, 'ItemViewInfo.shn'));
    const viewByInx = new Map();
    const viewById = new Map();
    for (const v of viewFile.rows) {
      if (v.InxName) viewByInx.set(v.InxName, v);
      if (v.ID !== undefined) viewById.set(Number(v.ID), v);
    }

    const itemFile = readSHN(path.join(dataDir, 'ItemInfo.shn'));
    for (const r of itemFile.rows) {
      const id = Number(r.ID);
      const vw = viewByInx.get(r.InxName) || viewById.get(id) || null;
      items.set(id, {
        id,
        inxName: r.InxName || '',
        name: r.Name || r.InxName || `Item #${id}`,
        type: Number(r.Type || 0),
        equipSlot: Number(r.Equip || 0),
        weaponType: Number(r.WeaponType || 0),
        twoHand: Boolean(r.TwoHand),
        demandLv: Number(r.DemandLv || 1),
        minAtk: Number(r.MinWC || 0),
        maxAtk: Number(r.MaxWC || 0),
        ac: Number(r.AC || 0),
        equipType: Number(vw?.EquipType || 0),
        ivetIndex: Number(vw?.IVET_Index || 0),
        upEffect: Number(vw?.UpEffect || 0),
        linkFile: cleanStr(vw?.LinkFile),
        textureFile: cleanStr(vw?.TextureFile),
        mSetNo: Number(vw?.MSetNo || 0),
        fSetNo: Number(vw?.FSetNo || 0),
        iconFile: cleanStr(vw?.IconFile),
        iconIndex: Number(vw?.IconIndex || 0),
      });
    }
  } catch (err) {
    console.warn('[catalog] ItemInfo/ItemViewInfo.shn error:', err.message);
  }

  console.log(`[catalog] SHN cargados: ${classes.size} clases, ${faces.size} caras, ${hairs.size} pelos, ${hairColors.size} colores, ${items.size} ítems.`);

  return {
    getClass(id) {
      return classes.get(Number(id)) || { id: Number(id), prefix: '', engName: `Class ${id}`, localName: `Clase ${id}` };
    },
    getHair(id) {
      return hairs.get(Number(id)) || null;
    },
    getHairColor(id) {
      return hairColors.get(Number(id)) || { id: Number(id), name: `Color #${id}`, texture: null, hex: '#3a3540' };
    },
    getBasicSetNo(classId, gender) {
      const arch = getClassArchetype(classId);
      const row = basicEquips.get(arch.chrClassIdx);
      if (row) return gender === 0 ? row.fSetNo : row.mSetNo;
      return arch.chrClassIdx >= 4 ? 1 : 200;
    },
    getIvetInfo(ivetIndex) {
      return ivetTypes.get(Number(ivetIndex || 0)) || {
        ivetIndex: Number(ivetIndex || 0),
        cosArmor: false,
        cosPants: false,
        cosBoots: false,
        hairMask: 0,
        hideHairParts: [],
      };
    },
    getDummyAttachments(inxName, gender) {
      const key = String(inxName || '').trim().toLowerCase();
      const list = viewDummies.get(key);
      if (!list || !list.length) return [];
      const wantMale = gender === 0 ? 0 : 1;
      const exact = list.filter((e) => e.isMale === wantMale);
      return exact.length > 0 ? exact : list;
    },
    getUpgradeEffect(upEffectId, upgradeLevel) {
      const group = Number(upEffectId || 0);
      const lv = Number(upgradeLevel || 0);
      if (group <= 0 || lv < 1) return null;
      const row = upEffects.get(group);
      if (!row) return null;
      const idx = Math.min(12, Math.max(1, lv)) - 1;
      const effId = row.upEffects[idx];
      const texId = row.upTextures[idx];
      const itemEffectNif = (effId !== undefined && effId !== 0xff)
        ? `ItemEffect${String(effId).padStart(3, '0')}`
        : null;
      const texEffectNif = (texId !== undefined && texId !== 0xff && texId > 0)
        ? `UpgradeTexEff${String(texId).padStart(2, '0')}`
        : null;
      if (!itemEffectNif && !texEffectNif) return null;
      return { level: lv, itemEffectNif, texEffectNif };
    },
    getFace(faceShapeId, classId, gender) {
      // Exact Fiesta.bin @ 0x631050 + 0x656e20:
      // Reads FM_{Class}_{Gender} (0 = embedded #Face in set200, >=1 = Face%03d.nif)
      // and FT_{Class}_{Gender} directly (NO +1 offset!) -> {class}-{m|f}-face%03d.dds & EyeShape%03d.dds
      const row = faces.get(Number(faceShapeId));
      const arch = getClassArchetype(classId);
      const gKey = gender === 0 ? 'Female' : 'Male';
      const fm = Number(row?.[`FM_${arch.short}_${gKey}`] ?? 0);
      const ft = Number(row?.[`FT_${arch.short}_${gKey}`] ?? 0);
      return {
        id: Number(faceShapeId),
        name: row?.FaceName || `Face ${faceShapeId}`,
        modelNo: Math.max(0, fm),
        texNo: Math.max(0, ft),
      };
    },
    getItem(id) {
      return items.get(Number(id)) || {
        id: Number(id),
        inxName: `item_${id}`,
        name: `Item #${id}`,
        equipSlot: 0,
        twoHand: false,
        demandLv: 1,
        mSetNo: 0,
        fSetNo: 0,
        linkFile: null,
        textureFile: null,
      };
    },
    listHairColors() {
      return [...hairColors.values()];
    },
    getMap(mapName) {
      const key = String(mapName || '').trim().toLowerCase();
      return maps.get(key) || null;
    },
    listMaps() {
      return [...maps.values()];
    },
  };
}
