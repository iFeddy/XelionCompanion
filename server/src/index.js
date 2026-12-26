// XelionCompanion — Live REST API connected directly to XelionCore's MySQL database & SHN tables.
import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';
import { loadXelionCatalog, FIESTA_EQUIP_SLOTS } from './catalog.js';
import { decodeDDS, cropRGBA, encodePNG } from './dds.js';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 3001);
const JWT_SECRET = process.env.JWT_SECRET || 'xelion-companion-local-dev-secret';
const DATA_DIR = process.env.XELION_DATA_DIR || '/Users/fedemac/Desktop/Xelion Online/XelionCore/data';
const CLIENT_DIR = process.env.XELION_CLIENT_DIR || '/Volumes/Barrucada/Juegos/XelionOnline';
const ICON_DIR = path.join(CLIENT_DIR, 'resmenu', 'Icon');

const iconAtlasCache = new Map();
const iconPngCache = new Map();

function findFileCaseInsensitive(dir, name) {
  if (!fs.existsSync(dir)) return null;
  const target = name.toLowerCase();
  const entries = fs.readdirSync(dir);
  const hit = entries.find((e) => e.toLowerCase() === target);
  return hit ? path.join(dir, hit) : null;
}

const catalog = loadXelionCatalog(DATA_DIR);

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS ?? 'lerd',
  database: process.env.DB_NAME || 'xelion_online',
  waitForConnections: true,
  connectionLimit: 10,
});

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

// Map Fiesta equipped items to the current 3D preview rig until .nif -> .glb assets are imported
function buildPreviewEquipment(fiestaEquips) {
  const eq = {};

  // Weapon priority: Costume RightHand (13) > RightHand (12) > LeftHand (10)
  const wItem = fiestaEquips[13] || fiestaEquips[12] || fiestaEquips[10];
  if (wItem) {
    const inx = (wItem.inxName || '').toLowerCase();
    if (inx.includes('axe')) eq.weapon = 'axe_moonreaver';
    else if (inx.includes('dual') || inx.includes('claw') || inx.includes('dagger')) eq.weapon = 'robo_blades';
    else if (wItem.twoHand || inx.includes('tsword')) eq.weapon = 'greatsword_flame';
    else eq.weapon = 'sword_knight';
  }

  // Armor priority: Costume Body (8) > Body (7)
  const body = fiestaEquips[8] || fiestaEquips[7];
  if (body) {
    const inx = (body.inxName || '').toLowerCase();
    if (inx.includes('plate') || inx.includes('chain') || inx.includes('armor')) eq.armor = 'knight_plate';
    else if (inx.includes('leather') || inx.includes('ranger')) eq.armor = 'armor_leather';
    else eq.armor = 'traveler_tunic';
  }

  // Pants: Costume Pants (20) > Pants (19)
  if (fiestaEquips[20] || fiestaEquips[19]) eq.pants = 'knight_greaves';
  // Boots: Costume Boots (22) > Boots (21)
  if (fiestaEquips[22] || fiestaEquips[21]) eq.boots = 'knight_boots';

  return eq;
}

async function hydrateCharacter(row) {
  const cls = catalog.getClass(row.nClass ?? 1);
  const hairCol = catalog.getHairColor(row.nHairColor ?? 0);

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
    const enriched = {
      itemKey: Number(ir.nItemKey),
      itemId: Number(ir.nItemID),
      storageType: Number(ir.nStorageType),
      slot: Number(ir.nStorage),
      slotLabel: FIESTA_EQUIP_SLOTS[ir.nStorage]?.label || `Slot ${ir.nStorage}`,
      inxName: meta.inxName,
      name: meta.name,
      equipSlot: meta.equipSlot,
      twoHand: meta.twoHand,
      demandLv: meta.demandLv,
      minAtk: meta.minAtk,
      maxAtk: meta.maxAtk,
      ac: meta.ac,
      nifRef: meta.linkFile || meta.mSetNo || meta.textureFile || null,
      linkFile: meta.linkFile || null,
      textureFile: meta.textureFile || null,
      iconFile: meta.iconFile,
      iconIndex: meta.iconIndex,
    };

    if (ir.nStorageType === 8 || ir.nStorageType === 0) {
      if (!fiestaEquips[ir.nStorage]) fiestaEquips[ir.nStorage] = enriched;
    } else if (ir.nStorageType === 9) {
      fiestaInventory.push(enriched);
    }
  }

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
    gender: Number(row.nGender ?? 1), // 1 = Male, 0 = Female
    hairType: Number(row.nHairType ?? 0),
    hairColor: Number(row.nHairColor ?? 0),
    hairColorName: hairCol.name,
    faceShape: Number(row.nFaceShape ?? 0),
    map: row.sLoginZone || 'Rou',
    money: Number(row.nMoney || 0),
    look: {
      hair: hairCol.hex,
      outfit: null,
    },
    equipment: buildPreviewEquipment(fiestaEquips),
    fiestaEquips,
    fiestaInventory,
  };
}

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

const texPngCache = new Map();
app.get('/api/texture/:folder/:file', (req, res) => {
  const folder = String(req.params.folder || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const file = String(req.params.file || '').replace(/[^a-zA-Z0-9_.-]/g, '');
  if (!folder || !file) return res.status(400).end();
  const key = `${folder}/${file}`.toLowerCase();
  if (texPngCache.has(key)) {
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(texPngCache.get(key));
  }
  try {
    const fileName = /\.(dds)$/i.test(file) ? file : `${file}.dds`;
    const searchDirs = [
      path.join(CLIENT_DIR, 'reschar', folder),
      path.join(CLIENT_DIR, 'reschar', 'Common', 'M', 'FC'),
      path.join(CLIENT_DIR, 'reschar', 'Common', 'M', 'AM'),
      path.join(CLIENT_DIR, 'reschar', 'Common', 'M'),
      path.join(CLIENT_DIR, 'reschar', 'Common', 'F', 'FC'),
      path.join(CLIENT_DIR, 'reschar', 'Common', 'F', 'AM'),
      path.join(CLIENT_DIR, 'reschar', 'Common', 'F'),
      path.join(CLIENT_DIR, 'reschar', 'Common'),
      path.join(CLIENT_DIR, 'resitem'),
    ];
    let full = null;
    for (const d of searchDirs) {
      full = findFileCaseInsensitive(d, fileName);
      if (full) break;
    }
    if (!full) return res.status(404).end();
    const dds = decodeDDS(fs.readFileSync(full));
    const png = encodePNG(dds.width, dds.height, dds.rgba);
    texPngCache.set(key, png);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(png);
  } catch (err) {
    console.warn('[texture]', folder, file, err.message);
    return res.status(500).end();
  }
});

app.get('/api/icon/:file/:index', (req, res) => {
  const file = String(req.params.file || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const idx = Number(req.params.index);
  if (!file || !Number.isInteger(idx) || idx < 0 || idx > 255) {
    return res.status(400).end();
  }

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
      const fullPath = findFileCaseInsensitive(ICON_DIR, `${file}.dds`);
      if (!fullPath) return res.status(404).end();
      atlas = decodeDDS(fs.readFileSync(fullPath));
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

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = String(username || '').trim();
  if (!cleanUser || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña requeridos.' });
  }

  try {
    const [rows] = await pool.query(
      'SELECT nUserNo, sUserID, sUserPW, bIsBlock, bIsDelete FROM tUser WHERE sUserID = ? LIMIT 1',
      [cleanUser],
    );
    if (!rows.length) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }

    const user = rows[0];
    if (user.bIsDelete) return res.status(403).json({ error: 'Cuenta eliminada.' });
    if (user.bIsBlock) return res.status(403).json({ error: 'Cuenta bloqueada.' });

    const stored = String(user.sUserPW || '').trim();
    const valid = stored.toLowerCase() === md5Hex(password) || stored === String(password);
    if (!valid) {
      return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
    }

    const token = jwt.sign(
      { accountId: Number(user.nUserNo), username: user.sUserID },
      JWT_SECRET,
      { expiresIn: '7d' },
    );

    return res.json({
      token,
      accountId: Number(user.nUserNo),
      username: user.sUserID,
    });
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
  const { name, classId = 1, gender = 1, hairType = 1, hairColor = 0, faceShape = 1 } = req.body || {};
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

    const [usedSlots] = await conn.query(
      'SELECT nSlotNo FROM tCharacter WHERE nUserNo = ? AND bDeleted = 0',
      [req.user.accountId],
    );
    const taken = new Set(usedSlots.map((r) => Number(r.nSlotNo)));
    let freeSlot = -1;
    for (let s = 0; s < 6; s++) {
      if (!taken.has(s)) { freeSlot = s; break; }
    }
    if (freeSlot < 0) {
      await conn.rollback();
      return res.status(400).json({ error: 'Ya tenés los 6 slots ocupados.' });
    }

    const [ins] = await conn.query(
      `INSERT INTO tCharacter (sID, nUserNo, nSlotNo, nLevel, sLoginZone)
       VALUES (?, ?, ?, 1, 'Rou')`,
      [cleanName, req.user.accountId, freeSlot],
    );
    const charNo = ins.insertId;

    await conn.query(
      `INSERT INTO tCharacterShape (nCharNo, nClass, nRace, nGender, nHairType, nHairColor, nFaceShape)
       VALUES (?, ?, 1, ?, ?, ?, ?)`,
      [charNo, Number(classId) || 1, Number(gender) ? 1 : 0, Number(hairType) || 1, Number(hairColor) || 0, Number(faceShape) || 1],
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
    const character = await hydrateCharacter(rows[0]);
    return res.status(201).json(character);
  } catch (err) {
    await conn.rollback();
    console.error('[createCharacter]', err);
    return res.status(500).json({ error: 'No se pudo crear el personaje en XelionCore.' });
  } finally {
    conn.release();
  }
});

app.patch('/api/characters/:id/equipment', authMiddleware, async (req, res) => {
  // Placeholder for live equip swap in tItem (storageType 8 <-> 9)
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
