// Decoupled API client: runs against localStorage mock while USE_MOCK = true,
// and switches seamlessly to the mirror-DB Express API (server/) when USE_MOCK = false.
import { STARTING } from '../game/data.js';

export const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';
const MOCK_CHARS_KEY = 'xelion-companion-mock-chars-v1';

const DEFAULT_MOCK_CHARACTERS = [
  {
    id: 'char-1',
    name: 'Kaelen',
    className: 'Fighter',
    level: 45,
    look: { hair: '#c9303a', outfit: null },
    equipment: {
      weapon: 'sword_knight',
      armor: 'armor_plate',
      pants: 'pants_plate',
      boots: 'boots_plate',
      gloves: 'gloves_plate',
    },
    inventory: [...STARTING.inventory],
  },
  {
    id: 'char-2',
    name: 'Lyra',
    className: 'Ranger',
    level: 32,
    look: { hair: '#e9edf5', outfit: '#3d9a5a' },
    equipment: {
      weapon: 'robo_blades',
      armor: 'ranger_vest',
      pants: 'pants_leather',
      boots: 'boots_leather',
      gloves: 'gloves_leather',
    },
    inventory: [...STARTING.inventory],
  },
];

function readMockChars() {
  try {
    const raw = localStorage.getItem(MOCK_CHARS_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  writeMockChars(DEFAULT_MOCK_CHARACTERS);
  return structuredClone(DEFAULT_MOCK_CHARACTERS);
}

function writeMockChars(list) {
  try {
    localStorage.setItem(MOCK_CHARS_KEY, JSON.stringify(list));
  } catch { /* ignore */ }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

export function createApiClient(state) {
  const headers = () => {
    const h = { 'Content-Type': 'application/json' };
    if (state.session?.token) h.Authorization = `Bearer ${state.session.token}`;
    return h;
  };

  async function request(path, opts = {}) {
    const res = await fetch(`${state.apiBaseUrl}${path}`, {
      ...opts,
      headers: { ...headers(), ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  return {
    isMock: USE_MOCK,

    async ping() {
      if (USE_MOCK) {
        await delay(180);
        return { ok: true, mode: 'mock', server: 'XelionCore (Mirror Mock)' };
      }
      return request('/api/health');
    },

    async login(username, password) {
      const cleanUser = String(username || '').trim();
      if (!cleanUser) throw new Error('Ingresá tu usuario.');
      if (!password) throw new Error('Ingresá tu contraseña.');

      if (USE_MOCK) {
        await delay(260);
        return {
          token: `mock-token-${Date.now()}`,
          accountId: 1,
          username: cleanUser,
        };
      }
      return request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: cleanUser, password }),
      });
    },

    async getCharacters() {
      if (USE_MOCK) {
        await delay(160);
        return readMockChars();
      }
      const data = await request('/api/characters');
      return data.characters || data;
    },

    async createCharacter({ name, classId = 1, className = 'Fighter', gender = 1, hairType = 1, hairColor = 0, faceShape = 1, look = {} }) {
      const cleanName = String(name || '').trim();
      if (cleanName.length < 2 || cleanName.length > 16) {
        throw new Error('El nombre debe tener entre 2 y 16 caracteres.');
      }

      if (USE_MOCK) {
        await delay(220);
        const list = readMockChars();
        if (list.length >= 6) throw new Error('Máximo 6 personajes por cuenta.');
        if (list.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
          throw new Error('Ya existe un personaje con ese nombre.');
        }
        const created = {
          id: `char-${Date.now()}`,
          name: cleanName,
          classId,
          className,
          gender,
          level: 1,
          look: { hair: look.hair || null, outfit: look.outfit || null },
          equipment: { ...STARTING.equipment },
          inventory: [...STARTING.inventory],
        };
        list.push(created);
        writeMockChars(list);
        return created;
      }

      return request('/api/characters', {
        method: 'POST',
        body: JSON.stringify({ name: cleanName, classId, gender, hairType, hairColor, faceShape }),
      });
    },

    async equipItem(charId, slot, itemId) {
      if (USE_MOCK) {
        const list = readMockChars();
        const ch = list.find((c) => c.id === charId);
        if (ch) {
          if (itemId) ch.equipment[slot] = itemId;
          else delete ch.equipment[slot];
          writeMockChars(list);
        }
        return { ok: true };
      }
      return request(`/api/characters/${encodeURIComponent(charId)}/equipment`, {
        method: 'PATCH',
        body: JSON.stringify({ slot, itemId }),
      });
    },

    async registerPushToken(token, platform = 'android') {
      if (USE_MOCK) return { ok: true, mock: true };
      return request('/api/push/register', {
        method: 'POST',
        body: JSON.stringify({ token, platform }),
      });
    },

    async getMap(mapName = 'MHBasic') {
      return request(`/api/maps/${encodeURIComponent(mapName)}`);
    },
  };
}
