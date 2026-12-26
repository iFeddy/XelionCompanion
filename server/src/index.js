// XelionCOmpanion — Minimal REST API connected to the isolated XelionCore mirror DB.
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import mysql from 'mysql2/promise';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 3001);
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';

const pool = mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASS || '',
  database: process.env.DB_NAME || 'xelion_mirror',
  waitForConnections: true,
  connectionLimit: 10,
});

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

app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, db: 'connected', server: 'XelionCore Mirror' });
  } catch (err) {
    res.status(503).json({ ok: false, db: 'disconnected', error: err.message });
  }
});

// TODO: Ajustar nombres de tablas y columnas a tu server/db/schema.sql real de XelionCore
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Usuario y contraseña requeridos.' });

  // Placeholder hasta importar schema.sql real y definir hash de contraseñas de XelionCore
  const token = jwt.sign({ accountId: 1, username }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, accountId: 1, username });
});

app.get('/api/characters', authMiddleware, async (_req, res) => {
  // TODO: Consultar personajes reales + equipamiento en xelion_mirror usando req.user.accountId
  res.json({ characters: [] });
});

app.post('/api/characters', authMiddleware, async (req, res) => {
  const { name, className = 'Fighter', look = {} } = req.body || {};
  if (!name || String(name).trim().length < 2) {
    return res.status(400).json({ error: 'Nombre inválido.' });
  }
  // TODO: Insertar personaje en xelion_mirror respetando las columnas exactas de schema.sql
  res.status(201).json({
    id: `char-${Date.now()}`,
    name: String(name).trim(),
    className,
    level: 1,
    look,
    equipment: {},
    inventory: [],
  });
});

app.patch('/api/characters/:id/equipment', authMiddleware, async (req, res) => {
  const { slot, itemId } = req.body || {};
  // TODO: Persistir cambio de equipo en la tabla de inventario/equipo de xelion_mirror
  res.json({ ok: true, charId: req.params.id, slot, itemId });
});

app.post('/api/push/register', authMiddleware, async (req, res) => {
  const { token, platform = 'android' } = req.body || {};
  if (!token) return res.status(400).json({ error: 'Token FCM requerido.' });
  // TODO: Guardar token FCM asociado a req.user.accountId para enviar notificaciones push
  res.json({ ok: true, platform });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[XelionCOmpanion API] Escuchando en http://0.0.0.0:${PORT}`);
});
