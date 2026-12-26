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
};

// Base class group for Fiesta folder resolution (Fighter/Cleric/Archer/Mage/Joker/Sentinel)
export function getClassArchetype(classId) {
  const id = Number(classId || 1);
  if (id >= 1 && id <= 5) return { folderBase: 'Fighter', short: 'F', group: 'FC', kfmPrefix: 'Fig' };
  if (id >= 6 && id <= 10) return { folderBase: 'Cleric', short: 'C', group: 'FC', kfmPrefix: 'Cle' };
  if (id >= 11 && id <= 15) return { folderBase: 'Archer', short: 'A', group: 'AM', kfmPrefix: 'Arc' };
  if (id >= 16 && id <= 20) return { folderBase: 'Mage', short: 'M', group: 'AM', kfmPrefix: 'Mag' };
  if (id >= 21 && id <= 25) return { folderBase: 'Joker', short: 'J', group: 'FC', kfmPrefix: 'Jok' };
  if (id >= 26 && id <= 30) return { folderBase: 'Sentinel', short: 'S', group: 'FC', kfmPrefix: 'Sen' };
  return { folderBase: 'Fighter', short: 'F', group: 'FC', kfmPrefix: 'Fig' };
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
        twoHand: Boolean(r.TwoHand),
        demandLv: Number(r.DemandLv || 1),
        minAtk: Number(r.MinWC || 0),
        maxAtk: Number(r.MaxWC || 0),
        ac: Number(r.AC || 0),
        equipType: Number(vw?.EquipType || 0),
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
    getFace(faceShapeId, classId, gender) {
      const row = faces.get(Number(faceShapeId));
      const arch = getClassArchetype(classId);
      const gKey = gender === 0 ? 'Female' : 'Male';
      const fm = Number(row?.[`FM_${arch.short}_${gKey}`] || 1);
      const ft = Number(row?.[`FT_${arch.short}_${gKey}`] || 1);
      // In Fiesta.bin: Face%03d.nif (1-indexed, fallback 001/002), {class}-{m|f}-face%03d.dds
      return {
        id: Number(faceShapeId),
        name: row?.FaceName || `Face ${faceShapeId}`,
        modelNo: Math.max(1, fm),
        texNo: Math.max(1, ft + 1), // FaceInfo FT starts at 0.. -> face001..face030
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
  };
}
