// Loads real Fiesta Online / XelionCore SHN tables: ClassName, HairColorInfo, ItemInfo, ItemViewInfo.
import path from 'node:path';
import { readSHN } from './shn.js';

// Official Fiesta Online equip slot labels (matches XelionCore pkg/server/world/packet_helper.go)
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

// Approximate RGB hex for Fiesta's HairColorInfo names (until real HairColor DDS textures are imported)
function hairNameToHex(name = '') {
  const n = name.toLowerCase();
  if (n.includes('aqua') || n.includes('cyan')) return '#4fd1d9';
  if (n.includes('deep blue') || n.includes('navy')) return '#24469c';
  if (n.includes('blue')) return '#3b78e7';
  if (n.includes('red violet') || n.includes('magenta')) return '#b53a86';
  if (n.includes('violet') || n.includes('purple')) return '#7f52cc';
  if (n.includes('pink') || n.includes('rose')) return '#f07eb2';
  if (n.includes('crimson') || n.includes('red') || n.includes('ruby')) return '#c9303a';
  if (n.includes('orange') || n.includes('amber')) return '#e07a2c';
  if (n.includes('gold') || n.includes('yellow') || n.includes('blonde')) return '#ecc04e';
  if (n.includes('green') || n.includes('emerald') || n.includes('mint')) return '#3faa66';
  if (n.includes('brown') || n.includes('chestnut') || n.includes('choco')) return '#6e472b';
  if (n.includes('white') || n.includes('silver') || n.includes('ivory')) return '#e4e8f0';
  if (n.includes('gray') || n.includes('grey') || n.includes('ash')) return '#7f8796';
  if (n.includes('black') || n.includes('dark')) return '#22242d';
  return null;
}

export function loadXelionCatalog(dataDir) {
  const classes = new Map();
  const hairColors = new Map();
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
    for (const r of hcFile.rows) {
      hairColors.set(Number(r.ID), {
        id: Number(r.ID),
        indexName: r.IndexName || '',
        name: r.Name || `Color ${r.ID}`,
        texture: r.ColorTextureName || '',
        hex: hairNameToHex(r.Name),
      });
    }
  } catch (err) {
    console.warn('[catalog] HairColorInfo.shn error:', err.message);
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
      const linkFile = vw?.LinkFile && vw.LinkFile !== '-' ? vw.LinkFile : null;
      const texFile = vw?.TextureFile && vw.TextureFile !== '-' ? vw.TextureFile : null;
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
        linkFile,
        textureFile: texFile,
        mSetNo: vw?.MSetNo && vw.MSetNo !== '-' ? vw.MSetNo : null,
        fSetNo: vw?.FSetNo && vw.FSetNo !== '-' ? vw.FSetNo : null,
        iconFile: vw?.IconFile && vw.IconFile !== '-' ? vw.IconFile : null,
        iconIndex: Number(vw?.IconIndex || 0),
      });
    }
  } catch (err) {
    console.warn('[catalog] ItemInfo/ItemViewInfo.shn error:', err.message);
  }

  console.log(`[catalog] Cargado desde SHN: ${classes.size} clases, ${hairColors.size} colores de pelo, ${items.size} ítems.`);

  return {
    getClass(id) {
      return classes.get(Number(id)) || { id: Number(id), prefix: '', engName: `Class ${id}`, localName: `Clase ${id}` };
    },
    getHairColor(id) {
      return hairColors.get(Number(id)) || { id: Number(id), name: `Color #${id}`, hex: null };
    },
    getItem(id) {
      return items.get(Number(id)) || {
        id: Number(id),
        inxName: `item_${id}`,
        name: `Item #${id}`,
        equipSlot: 0,
        twoHand: false,
        demandLv: 1,
        linkFile: null,
      };
    },
    listHairColors() {
      return [...hairColors.values()];
    },
  };
}
