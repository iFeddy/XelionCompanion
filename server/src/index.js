// XelionCompanion — Live REST API connected directly to XelionCore's MySQL database, SHN tables,
// and raw Fiesta Online client resources (reschar/, resitem/, resmenu/) with ZERO offline converters.
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';
import { loadXelionCatalog, FIESTA_EQUIP_SLOTS, getClassArchetype } from './catalog.js';
import { decodeDDS, cropRGBA, encodePNG } from './dds.js';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 3001);
const JWT_SECRET = process.env.JWT_SECRET || 'xelion-companion-local-dev-secret';
const DATA_DIR = process.env.XELION_DATA_DIR || '/Users/fedemac/Desktop/Xelion Online/XelionCore/data';
const CLIENT_DIR = process.env.XELION_CLIENT_DIR || '/Volumes/Barrucada/Juegos/XelionOnline';
const ICON_DIR = path.join(CLIENT_DIR, 'resmenu', 'Icon');

const catalog = loadXelionCatalog(DATA_DIR, CLIENT_DIR);

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS ?? 'lerd',
  database: process.env.DB_NAME || 'xelion_online',
  waitForConnections: true,
  connectionLimit: 10,
});

// Case-insensitive directory listing cache for fast Fiesta asset lookup on macOS/Linux
const dirCache = new Map();
function listDirLower(dir) {
  if (dirCache.has(dir)) return dirCache.get(dir);
  const map = new Map();
  try {
    for (const entry of fs.readdirSync(dir)) {
      map.set(entry.toLowerCase(), entry);
    }
  } catch { /* ignore */ }
  dirCache.set(dir, map);
  return map;
}

function resolveCaseInsensitive(baseDir, relParts) {
  let cur = baseDir;
  const resolvedParts = [];
  for (const rawPart of relParts) {
    if (!rawPart || rawPart === '.' || rawPart === '..') return null;
    const map = listDirLower(cur);
    const actual = map.get(rawPart.toLowerCase());
    if (!actual) return null;
    cur = path.join(cur, actual);
    resolvedParts.push(actual);
  }
  return { fullPath: cur, relPath: resolvedParts.join('/') };
}

// Replicate Fiesta.bin's asset path resolution:
// - resitem: Male/ or Female/ subfolder (0x9b0740 / 0x9b0750), plus root resitem/
// - reschar: _G_ -> Common/{M|F}/{FC|AM}, _S_ -> Common/{M|F}, _C_ -> Common, else class folder
function findClientAsset(name, ext, { charFolder, genderChar, classGroup, isItem = false }) {
  if (!name) return null;
  const baseName = /\.[a-z0-9]+$/i.test(name) ? name : `${name}.${ext}`;
  const genderFolder = genderChar === 'F' ? 'Female' : 'Male';
  const candidates = [];

  if (isItem) {
    candidates.push(['resitem', genderFolder, baseName]);
    candidates.push(['resitem', baseName]);
    candidates.push(['reschar', charFolder, baseName]);
    candidates.push(['reschar', 'Common', genderChar, baseName]);
    candidates.push(['reschar', 'Common', baseName]);
  } else {
    if (/^_G_/i.test(baseName)) {
      candidates.push(['reschar', 'Common', genderChar, classGroup, baseName]);
      candidates.push(['reschar', 'Common', genderChar, baseName]);
      candidates.push(['reschar', 'Common', baseName]);
    } else if (/^_S_/i.test(baseName)) {
      candidates.push(['reschar', 'Common', genderChar, baseName]);
      candidates.push(['reschar', charFolder, baseName.replace(/^_S_/i, '')]);
      candidates.push(['reschar', 'Common', baseName]);
    } else if (/^_C_/i.test(baseName)) {
      candidates.push(['reschar', 'Common', baseName]);
      candidates.push(['reschar', charFolder, baseName.replace(/^_C_/i, '')]);
    }
    candidates.push(['reschar', charFolder, baseName]);
    candidates.push(['reschar', 'Common', genderChar, classGroup, baseName]);
    candidates.push(['reschar', 'Common', genderChar, baseName]);
    candidates.push(['reschar', 'Common', baseName]);
  }

  for (const parts of candidates) {
    const hit = resolveCaseInsensitive(CLIENT_DIR, parts);
    if (hit) return `/api/res/${hit.relPath.split('/').map(encodeURIComponent).join('/')}`;
  }
  return null;
}

function md5Hex(s) {
  return crypto.createHash('md5').update(String(s)).digest('hex');
}

function authMiddleware(req, res, next) {
  const hdr = req.headers.authorization || '';
  const token = hdr.startsWith('Bearer ') ? hdr.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Token requerido.' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: 'Sesión inválida o expirada.' });
  }
}

async function hydrateCharacter(row) {
  const classId = Number(row.nClass ?? 1);
  const gender = Number(row.nGender ?? 1); // 1 = Male, 0 = Female
  const genderSuffix = gender === 0 ? 'f' : 'm';
  const genderChar = gender === 0 ? 'F' : 'M';
  const arch = getClassArchetype(classId);
  const charFolder = `${arch.folderBase}-${genderSuffix}`;
  const ctx = { charFolder, genderChar, classGroup: arch.group };

  const cls = catalog.getClass(classId);
  const hairInfo = catalog.getHair(row.nHairType ?? 0);
  const hairCol = catalog.getHairColor(row.nHairColor ?? 0);
  const faceInfo = catalog.getFace(row.nFaceShape ?? 1, classId, gender);

  // Load items from tItem: StorageType 8 (or 0 fallback) = Equipped, StorageType 9 = Inventory
  const [itemRows] = await pool.query(
    `SELECT nItemKey, nStorageType, nStorage, nItemID, nFlags
     FROM tItem
     WHERE nOwner = ? AND nStorageType IN (0, 8, 9)
     ORDER BY nStorageType, nStorage`,
    [row.nCharNo],
  );

  const fiestaEquips = {};
  const fiestaInventory = [];

  for (const ir of itemRows) {
    const meta = catalog.getItem(ir.nItemID);
    const setNo = gender === 0 ? (meta.fSetNo || meta.mSetNo) : (meta.mSetNo || meta.fSetNo);
    const slotNum = Number(ir.nStorage);
    const isItemNifSlot = [2, 9, 10, 11, 12, 13, 18, 24, 25, 26, 27, 28, 29, 31, 32, 33, 34, 38, 39, 40, 42, 43, 44].includes(slotNum);

    const enriched = {
      itemKey: Number(ir.nItemKey),
      itemId: Number(ir.nItemID),
      storageType: Number(ir.nStorageType),
      slot: slotNum,
      slotLabel: FIESTA_EQUIP_SLOTS[ir.nStorage]?.label || `Slot ${ir.nStorage}`,
      inxName: meta.inxName,
      name: meta.name,
      equipSlot: meta.equipSlot,
      equipType: meta.equipType,
      ivetIndex: meta.ivetIndex,
      twoHand: meta.twoHand,
      demandLv: meta.demandLv,
      minAtk: meta.minAtk,
      maxAtk: meta.maxAtk,
      ac: meta.ac,
      setNo,
      setNifUrl: setNo > 0 ? findClientAsset(`set${String(setNo).padStart(3, '0')}`, 'nif', ctx) : null,
      textureFile: meta.textureFile,
      textureUrl: meta.textureFile ? findClientAsset(meta.textureFile, 'dds', { ...ctx, isItem: isItemNifSlot }) : null,
      linkFile: meta.linkFile,
      linkNifUrl: meta.linkFile ? findClientAsset(meta.linkFile, 'nif', { ...ctx, isItem: isItemNifSlot }) : null,
      nifRef: meta.linkFile || (setNo > 0 ? `set${String(setNo).padStart(3, '0')}` : meta.textureFile) || null,
      iconFile: meta.iconFile,
      iconIndex: meta.iconIndex,
    };

    if (ir.nStorageType === 8 || ir.nStorageType === 0) {
      if (!fiestaEquips[ir.nStorage]) fiestaEquips[ir.nStorage] = enriched;
    } else if (ir.nStorageType === 9) {
      fiestaInventory.push(enriched);
    }
  }

  // Exact Fiesta.bin base NIF via ChrBasicEquip.shn (set200.nif for Fighter/Cleric/Archer/Mage, set001.nif for Joker/Sentinel)
  const basicSetNo = catalog.getBasicSetNo(classId, gender);
  const basicSetName = `set${String(basicSetNo).padStart(3, '0')}`;
  const baseNifUrl = findClientAsset(basicSetName, 'nif', ctx) || findClientAsset(charFolder, 'nif', ctx);

  // Exact Fiesta.bin @ 0x631050 + 0x656e20 Face & EyeShape resolution
  const faceModelName = faceInfo.modelNo > 0 ? `Face${String(faceInfo.modelNo).padStart(3, '0')}` : null;
  const faceTexName = `${arch.folderBase}-${genderSuffix}-face${String(faceInfo.texNo).padStart(3, '0')}`;
  const eyeTexName = `EyeShape${String(faceInfo.texNo).padStart(3, '0')}`;

  const faceTexUrl = findClientAsset(faceTexName, 'dds', ctx)
    || findClientAsset(`${arch.folderBase}-${genderSuffix}-face000`, 'dds', ctx)
    || findClientAsset(`${arch.folderBase}-${genderSuffix}-face001`, 'dds', ctx);
  const eyeTexUrl = findClientAsset(eyeTexName, 'dds', ctx)
    || findClientAsset('EyeShape001', 'dds', ctx)
    || findClientAsset('EyeShape000', 'dds', ctx);

  const hairParts = [];
  if (hairInfo) {
    for (const [partKey, modelField, texField] of [
      ['front', 'front', 'frontTex'],
      ['top', 'top', 'topTex'],
      ['bottom', 'bottom', 'bottomTex'],
      ['acc', 'acc', 'accTex'],
    ]) {
      const mName = hairInfo[modelField];
      if (!mName) continue;
      const isSkinned = /_S$/i.test(mName);
      const nifUrl = findClientAsset(mName, 'nif', ctx);
      const texUrl = hairInfo[texField] ? findClientAsset(hairInfo[texField], 'dds', ctx) : null;
      if (nifUrl || isSkinned) {
        hairParts.push({ part: partKey, model: mName, isSkinned, nifUrl, texUrl });
      }
    }
  }

  // Exact XelionCore visual priority (packet_helper.go WriteBasicCharInfo / ZonePlayer.WriteEquipment):
  // Vanity/Overlay slots (31..44) take priority over classic costume slots (8, 9, 11, 13, 18, 20, 22, 24, 26, 27).
  const pickSlot = (...slots) => {
    for (const s of slots) if (fiestaEquips[s]) return fiestaEquips[s];
    return null;
  };

  const mainWeapon = pickSlot(43, 13, 12);
  const offWeapon = pickSlot(44, 42, 29, 11, 10);
  const stance = mainWeapon ? (mainWeapon.twoHand ? 'Two' : 'One') : 'Non';
  const kfmBase = `${arch.kfmPrefix}-${genderSuffix}`;
  const findKf = (...names) => {
    for (const n of names) {
      const u = findClientAsset(n, 'kf', ctx);
      if (u) return u;
    }
    return null;
  };

  const classicBodyEq = pickSlot(8, 7);
  const classicLegsEq = pickSlot(20, 19);
  const classicBootsEq = pickSlot(22, 21);

  const vanityBodyEq = pickSlot(35, 8, 7);
  const vanityLegsEq = pickSlot(36, 20, 19);
  const vanityBootsEq = pickSlot(37, 22, 21);

  const buildOutfitLayer = (bodyEq, legsEq, bootsEq) => {
    // ItemViewEquipTypeInfo.shn: IVET_Index 10 / 15 have CosArmor=1, CosPants=1, CosBoots=1 (full-body costume suit!)
    const bodyIvet = bodyEq ? catalog.getIvetInfo(bodyEq.ivetIndex) : null;
    const isFullSuit = Boolean(
      bodyEq && bodyEq.setNifUrl
      && ((bodyIvet?.cosArmor && bodyIvet?.cosPants && bodyIvet?.cosBoots) || bodyEq.ivetIndex === 15),
    );
    if (isFullSuit) {
      return {
        isFullSuit: true,
        body: { setNifUrl: bodyEq.setNifUrl, texUrl: bodyEq.textureUrl },
        legs: { setNifUrl: bodyEq.setNifUrl, texUrl: bodyEq.textureUrl },
        boots: { setNifUrl: bodyEq.setNifUrl, texUrl: bodyEq.textureUrl },
      };
    }
    return {
      isFullSuit: false,
      body: { setNifUrl: bodyEq?.setNifUrl || null, texUrl: bodyEq?.textureUrl || null },
      legs: { setNifUrl: legsEq?.setNifUrl || null, texUrl: legsEq?.textureUrl || null },
      boots: { setNifUrl: bootsEq?.setNifUrl || null, texUrl: bootsEq?.textureUrl || null },
    };
  };

  const accOf = (eq) => {
    if (!eq?.linkNifUrl) return null;
    const ivet = catalog.getIvetInfo(eq.ivetIndex);
    return {
      name: eq.name,
      inxName: eq.inxName,
      nifUrl: eq.linkNifUrl,
      texUrl: eq.textureUrl || null,
      ivetIndex: eq.ivetIndex || 0,
      hideHairParts: ivet.hideHairParts,
    };
  };

  const effectOf = (eq) => {
    if (!eq?.inxName) return null;
    const dummies = catalog.getDummyAttachments(eq.inxName, gender);
    const attachments = [];
    for (const d of dummies) {
      if (!d.boneName) continue;
      const nifUrl = findClientAsset(d.nif, 'nif', ctx);
      if (!nifUrl) continue;
      const texUrl = d.tex ? findClientAsset(d.tex, 'dds', ctx) : null;
      attachments.push({ boneName: d.boneName, dummyType: d.dummyType, nifUrl, texUrl });
    }
    if (!attachments.length && eq.linkNifUrl) {
      attachments.push({ boneName: 'Chest', dummyType: 6, nifUrl: eq.linkNifUrl, texUrl: eq.textureUrl || null });
    }
    return attachments.length ? { name: eq.name, inxName: eq.inxName, attachments } : null;
  };

  const vanityOutfit = buildOutfitLayer(vanityBodyEq, vanityLegsEq, vanityBootsEq);
  const classicOutfit = buildOutfitLayer(classicBodyEq, classicLegsEq, classicBootsEq);

  const accessories = {
    hat: accOf(pickSlot(31, 27, 2)),
    eye: accOf(pickSlot(32, 26)),
    mouth: accOf(pickSlot(33, 24)),
    back: accOf(pickSlot(34, 9)),
    tail: accOf(pickSlot(39, 18)),
  };

  const classicAccessories = {
    hat: accOf(pickSlot(27, 2)),
    eye: accOf(pickSlot(26)),
    mouth: accOf(pickSlot(24)),
    back: accOf(pickSlot(9)),
    tail: accOf(pickSlot(18)),
  };

  const minimon = {
    vanityLeft: accOf(pickSlot(38, 25)),
    vanityRight: accOf(pickSlot(40, 28)),
    classicLeft: accOf(pickSlot(25)),
    classicRight: accOf(pickSlot(28)),
  };

  const cosEffect = {
    vanity: effectOf(pickSlot(41, 17)),
    classic: effectOf(pickSlot(17)),
  };

  const fiestaRender = {
    charFolder,
    genderChar,
    classGroup: arch.group,
    basicSetNo,
    baseNifUrl,
    face: {
      modelNo: faceInfo.modelNo,
      texNo: faceInfo.texNo,
      nifUrl: faceModelName ? findClientAsset(faceModelName, 'nif', ctx) : null,
      texUrl: faceTexUrl,
      eyeTexUrl,
    },
    hair: {
      id: Number(row.nHairType ?? 0),
      name: hairInfo?.name || 'Default',
      colorId: hairCol.id,
      colorName: hairCol.name,
      colorHex: hairCol.hex,
      detailTgaUrl: hairCol.texture ? findClientAsset(hairCol.texture, 'tga', { ...ctx, charFolder: 'HDetail' }) : null,
      parts: hairParts,
    },
    // Default outfit layer = exact 1:1 XelionCore visual equipment (including Vanity/Overlay slots 31..44)
    body: vanityOutfit.body,
    legs: vanityOutfit.legs,
    boots: vanityOutfit.boots,
    vanityOutfit,
    classicOutfit,
    accessories,
    classicAccessories,
    minimon,
    cosEffect,
    hasVanity: Boolean(
      fiestaEquips[31] || fiestaEquips[32] || fiestaEquips[33] || fiestaEquips[34]
      || fiestaEquips[35] || fiestaEquips[36] || fiestaEquips[37] || fiestaEquips[38]
      || fiestaEquips[39] || fiestaEquips[40] || fiestaEquips[41],
    ),
    rightHand: mainWeapon?.linkNifUrl || null,
    leftHand: offWeapon?.linkNifUrl || null,
    anims: {
      idle: findKf(`${kfmBase}_Bip01_NorStd_${stance}`, `${kfmBase}_Bip01_NorStd_One`, `${kfmBase}_Bip01_NorStd_Non`),
      run: findKf(`${kfmBase}_Bip01_Run_${stance}`, `${kfmBase}_Bip01_Run_Non`, `${kfmBase}_Bip01_Run_One`),
      walk: findKf(`${kfmBase}_Bip01_Walk_${stance}`, `${kfmBase}_Bip01_Walk_One`, `${kfmBase}_Bip01_Walk_Non`),
      sit: findKf(`${kfmBase}_Bip01_Emotion_ActSitKeep`, `${kfmBase}_Bip01_Emotion_ActSit`, `${kfmBase}_Bip01_Sit`),
      jumpStandStart: findKf(`${kfmBase}_Bip01_JumpStand_JumpStart`),
      jumpRunStart: findKf(`${kfmBase}_Bip01_JumpRun_JumpStart`, `${kfmBase}_Bip01_JumpStand_JumpStart`),
      jumpAir: findKf(`${kfmBase}_Bip01_Jump_DownHill`),
      jumpStandLand: findKf(`${kfmBase}_Bip01_JumpStand_Land`),
      jumpRunLand: findKf(`${kfmBase}_Bip01_JumpRun_Land`, `${kfmBase}_Bip01_JumpStand_Land`),
    },
  };

  return {
    id: String(row.nCharNo),
    charNo: Number(row.nCharNo),
    slot: Number(row.nSlotNo),
    name: row.sID,
    level: Number(row.nLevel),
    classId: cls.id,
    className: cls.localName,
    classEngName: cls.engName,
    race: Number(row.nRace ?? 1),
    gender,
    hairType: Number(row.nHairType ?? 0),
    hairColor: hairCol.id,
    hairColorName: hairCol.name,
    faceShape: Number(row.nFaceShape ?? 0),
    map: row.sLoginZone || 'Rou',
    money: Number(row.nMoney || 0),
    look: { hair: hairCol.hex, outfit: null },
    fiestaRender,
    fiestaEquips,
    fiestaInventory,
  };
}

// Raw Fiesta Online client asset serving (ZERO converters!)
const ALLOWED_RES_ROOTS = new Set(['reschar', 'resitem', 'resmenu', 'ressystem']);
app.get(/^\/api\/res\/(.+)$/, (req, res) => {
  const rawRel = decodeURIComponent(req.params[0] || '');
  const parts = rawRel.split('/').filter(Boolean);
  if (!parts.length || !ALLOWED_RES_ROOTS.has(parts[0].toLowerCase())) {
    return res.status(403).end();
  }
  const hit = resolveCaseInsensitive(CLIENT_DIR, parts);
  if (!hit) return res.status(404).end();
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.sendFile(hit.fullPath);
});

// Live 32x32 Fiesta icon PNG slicer (from resmenu/Icon/*.dds)
const iconAtlasCache = new Map();
const iconPngCache = new Map();
app.get('/api/icon/:file/:index', (req, res) => {
  const file = String(req.params.file || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const idx = Number(req.params.index);
  if (!file || !Number.isInteger(idx) || idx < 0 || idx > 255) return res.status(400).end();

  const cacheKey = `${file.toLowerCase()}:${idx}`;
  if (iconPngCache.has(cacheKey)) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(iconPngCache.get(cacheKey));
  }

  try {
    const atlasKey = file.toLowerCase();
    let atlas = iconAtlasCache.get(atlasKey);
    if (!atlas) {
      const hit = resolveCaseInsensitive(ICON_DIR, [`${file}.dds`]);
      if (!hit) return res.status(404).end();
      atlas = decodeDDS(fs.readFileSync(hit.fullPath));
      iconAtlasCache.set(atlasKey, atlas);
    }

    const cell = atlas.width >= 512 ? 64 : 32;
    const cols = Math.floor(atlas.width / cell);
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    if ((row + 1) * cell > atlas.height) return res.status(404).end();

    const cropped = cropRGBA(atlas.rgba, atlas.width, col * cell, row * cell, cell, cell);
    const png = encodePNG(cell, cell, cropped);
    iconPngCache.set(cacheKey, png);

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(png);
  } catch (err) {
    console.warn('[icon]', file, idx, err.message);
    return res.status(500).end();
  }
});

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, db: process.env.DB_NAME || 'xelion_online', server: 'XelionCore Live DB' });
  } catch (err) {
    res.status(503).json({ ok: false, db: 'disconnected', error: err.message });
  }
});

app.get('/api/catalog/hair-colors', (_req, res) => {
  res.json({ hairColors: catalog.listHairColors() });
});

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = String(username || '').trim();
  if (!cleanUser || !password) return res.status(400).json({ error: 'Usuario y contraseña requeridos.' });

  try {
    const [rows] = await pool.query(
      'SELECT nUserNo, sUserID, sUserPW, bIsBlock, bIsDelete FROM tUser WHERE sUserID = ? LIMIT 1',
      [cleanUser],
    );
    if (!rows.length) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });

    const user = rows[0];
    if (user.bIsDelete) return res.status(403).json({ error: 'Cuenta eliminada.' });
    if (user.bIsBlock) return res.status(403).json({ error: 'Cuenta bloqueada.' });

    const stored = String(user.sUserPW || '').trim();
    const valid = stored.toLowerCase() === md5Hex(password) || stored === String(password);
    if (!valid) return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });

    const token = jwt.sign(
      { accountId: Number(user.nUserNo), username: user.sUserID },
      JWT_SECRET,
      { expiresIn: '7d' },
    );

    return res.json({ token, accountId: Number(user.nUserNo), username: user.sUserID });
  } catch (err) {
    console.error('[login]', err);
    return res.status(500).json({ error: 'Error consultando la base de datos.' });
  }
});

app.get('/api/characters', authMiddleware, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT c.nCharNo, c.sID, c.nSlotNo, c.nLevel, c.sLoginZone, c.nMoney,
              s.nClass, s.nRace, s.nGender, s.nHairType, s.nHairColor, s.nFaceShape
       FROM tCharacter c
       LEFT JOIN tCharacterShape s ON s.nCharNo = c.nCharNo
       WHERE c.nUserNo = ? AND c.bDeleted = 0
       ORDER BY c.nSlotNo ASC, c.nCharNo ASC`,
      [req.user.accountId],
    );
    const characters = await Promise.all(rows.map(hydrateCharacter));
    return res.json({ characters });
  } catch (err) {
    console.error('[getCharacters]', err);
    return res.status(500).json({ error: 'Error al cargar personajes de XelionCore.' });
  }
});

app.post('/api/characters', authMiddleware, async (req, res) => {
  const { name, classId = 1, gender = 1, hairType = 5, hairColor = 0, faceShape = 5 } = req.body || {};
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2 || cleanName.length > 16) {
    return res.status(400).json({ error: 'El nombre debe tener entre 2 y 16 caracteres.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [dup] = await conn.query('SELECT nCharNo FROM tCharacter WHERE sID = ? AND bDeleted = 0 LIMIT 1', [cleanName]);
    if (dup.length) {
      await conn.rollback();
      return res.status(409).json({ error: 'Ya existe un personaje con ese nombre.' });
    }
    const [usedSlots] = await conn.query('SELECT nSlotNo FROM tCharacter WHERE nUserNo = ? AND bDeleted = 0', [req.user.accountId]);
    const taken = new Set(usedSlots.map((r) => Number(r.nSlotNo)));
    let freeSlot = -1;
    for (let s = 0; s < 6; s++) if (!taken.has(s)) { freeSlot = s; break; }
    if (freeSlot < 0) {
      await conn.rollback();
      return res.status(400).json({ error: 'Ya tenés los 6 slots ocupados.' });
    }

    const [ins] = await conn.query(
      `INSERT INTO tCharacter (sID, nUserNo, nSlotNo, nLevel, sLoginZone) VALUES (?, ?, ?, 1, 'Rou')`,
      [cleanName, req.user.accountId, freeSlot],
    );
    const charNo = ins.insertId;

    await conn.query(
      `INSERT INTO tCharacterShape (nCharNo, nClass, nRace, nGender, nHairType, nHairColor, nFaceShape)
       VALUES (?, ?, 1, ?, ?, ?, ?)`,
      [charNo, Number(classId) || 1, Number(gender) ? 1 : 0, Number(hairType) || 0, Number(hairColor) || 0, Number(faceShape) || 4],
    );

    await conn.commit();

    const [rows] = await pool.query(
      `SELECT c.nCharNo, c.sID, c.nSlotNo, c.nLevel, c.sLoginZone, c.nMoney,
              s.nClass, s.nRace, s.nGender, s.nHairType, s.nHairColor, s.nFaceShape
       FROM tCharacter c
       LEFT JOIN tCharacterShape s ON s.nCharNo = c.nCharNo
       WHERE c.nCharNo = ?`,
      [charNo],
    );
    return res.status(201).json(await hydrateCharacter(rows[0]));
  } catch (err) {
    await conn.rollback();
    console.error('[createCharacter]', err);
    return res.status(500).json({ error: 'No se pudo crear el personaje en XelionCore.' });
  } finally {
    conn.release();
  }
});

app.patch('/api/characters/:id/equipment', authMiddleware, async (req, res) => {
  res.json({ ok: true, charId: req.params.id, ...req.body });
});

app.post('/api/push/register', authMiddleware, async (req, res) => {
  const { token, platform = 'android' } = req.body || {};
  if (!token) return res.status(400).json({ error: 'Token FCM requerido.' });
  res.json({ ok: true, platform });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[XelionCompanion API] Conectado a ${process.env.DB_NAME || 'xelion_online'} en http://0.0.0.0:${PORT}`);
});
