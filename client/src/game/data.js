// Item & equipment catalog for XelionCompanion (pruned of monsters, NPCs, quests and combat skills).
// Later this will map directly to XelionCore .shn / mirror DB item IDs.

export const ITEMS = {
  // ---- Weapons
  sword_wood: { name: 'Training Sword', type: 'weapon', icon: 'sword_wood', lv: 1, atk: [4, 7], desc: 'Espada de práctica básica.', look: { blade: '#b98a55', rune: null } },
  sword_bronze: { name: 'Bronze Sword', type: 'weapon', icon: 'sword_bronze', lv: 3, atk: [9, 14], desc: 'Hoja de bronce equilibrada.', look: { blade: '#d9a066', rune: null } },
  sword_iron: { name: 'Iron Broadsword', type: 'weapon', icon: 'sword_iron', lv: 6, atk: [16, 23], desc: 'Espada ancha de hierro.', look: { blade: '#d9e0ea', rune: null } },
  greatsword_flame: { name: 'Flame Greatsword', type: 'weapon', icon: 'greatsword_flame', lv: 9, atk: [26, 38], str: 2, desc: 'Runas de fuego brillan en la hoja.', look: { blade: '#e8e0dc', rune: '#ff6a1a' } },
  sword_knight: { name: 'Knight\'s Longsword', type: 'weapon', icon: 'sword_knight', lv: 12, atk: [36, 50], str: 3, dex: 2, desc: 'Acero bendito con zafiro.', look: { blade: '#eef4ff', rune: '#4fb0ff' } },
  twin_daggers: { name: 'Twin Daggers', type: 'weapon', weaponClass: 'dual', icon: 'twin_daggers', lv: 1, atk: [5, 9], dex: 1, desc: 'Par de dagas rápidas.', look: { model: 'dagger', glowR: '#e6edf5', glowL: '#e6edf5' } },
  robo_blades: { name: 'Twin Flame & Ice Blades', type: 'weapon', weaponClass: 'dual', icon: 'robo_blades', lv: 5, atk: [11, 17], dex: 2, desc: 'Hojas duales elementales.', look: { model: 'robosword', glowR: '#ff2a3c', glowL: '#2a7bff' } },
  axe_iron: { name: 'Iron Battle Axe', type: 'weapon', weaponClass: 'axe', icon: 'axe_iron', lv: 1, atk: [6, 11], str: 1, desc: 'Hacha de batalla a dos manos.', look: { steel: '#707a88', edge: '#d9dee6', gold: '#a8773c', shaft: '#8c5c34', grip: '#6b4a33', wrap: '#2e1f15', trail: '#f2f4f8' } },
  axe_moonreaver: { name: 'Moonreaver', type: 'weapon', weaponClass: 'axe', icon: 'axe_moonreaver', lv: 8, atk: [31, 46], str: 3, desc: 'Hacha templada bajo la luna.', look: { steel: '#3c4e7a', edge: '#d2e6ff', gold: '#e8c25a', shaft: '#d9b049', grip: '#2e7fb8', wrap: '#11304c', trail: '#9fd0ff' } },

  // ---- Armor & Outfits
  armor_cloth: { name: 'Padded Vest', type: 'armor', icon: 'armor_cloth', lv: 1, def: 3, desc: 'Chaleco inicial de tela.' },
  armor_leather: {
    name: 'Leather Cuirass', type: 'armor', icon: 'armor_leather', lv: 4, def: 8, hp: 10, desc: 'Coraza de cuero reforzado.',
    look: { color: '#8a5632', style: 'leather', trim: '#c99a4a', pieces: ['pauldronR', 'strap', 'belt'] },
  },
  armor_plate: {
    name: 'Crimson Plate', type: 'armor', icon: 'armor_plate', lv: 8, def: 16, hp: 30, desc: 'Armadura carmesí con detalles dorados.',
    look: { color: '#b0303a', style: 'metal', trim: '#e2b24a', pieces: ['pauldrons', 'chest', 'belt'] },
  },
  knight_plate: {
    name: 'Knight\'s Plate', type: 'armor', icon: 'knight_plate', lv: 10, def: 22, hp: 40, desc: 'Placas plateadas con esmalte azul.',
    look: { color: '#c9d2de', style: 'metal', trim: '#2f63c8', pieces: ['pauldrons', 'chest', 'belt'] },
  },
  traveler_tunic: {
    name: 'Traveler\'s Tunic', type: 'armor', icon: 'traveler_tunic', lv: 2, def: 5, desc: 'Túnica azul de viajero.',
    look: { color: '#3a64b8', style: 'cloth', trim: '#6a4a2a', pieces: ['belt'] },
  },
  ranger_vest: {
    name: 'Ranger Vest', type: 'armor', icon: 'ranger_vest', lv: 6, def: 11, dex: 1, desc: 'Cuero verde de explorador.',
    look: { color: '#4f6e38', style: 'leather', trim: '#c8a860', pieces: ['pauldronL', 'strap', 'belt'] },
  },

  // ---- Pants
  pants_leather: {
    name: 'Leather Greaves', type: 'pants', icon: 'pants_leather', lv: 3, def: 3, desc: 'Grebas flexibles de cuero.',
    look: { color: '#4d3020', style: 'leather', trim: '#c99a4a', pieces: ['knees'] },
  },
  pants_plate: {
    name: 'Plate Greaves', type: 'pants', icon: 'pants_plate', lv: 8, def: 8, desc: 'Grebas de acero.',
    look: { color: '#9aa4b0', style: 'metal', trim: '#e2b24a', pieces: ['knees'] },
  },
  knight_greaves: {
    name: 'Knight\'s Greaves', type: 'pants', icon: 'knight_greaves', lv: 10, def: 12, desc: 'Placas articuladas para piernas.',
    look: { color: '#c9d2de', style: 'metal', trim: '#2f63c8', pieces: ['knees'] },
  },

  // ---- Boots
  boots_leather: {
    name: 'Leather Boots', type: 'boots', icon: 'boots_leather', lv: 2, def: 2, desc: 'Botas cómodas de cuero.',
    look: { color: '#9a6638', style: 'leather' },
  },
  boots_plate: {
    name: 'Plate Boots', type: 'boots', icon: 'boots_plate', lv: 8, def: 5, desc: 'Botas con punta de acero.',
    look: { color: '#8e98a4', style: 'metal', trim: '#e2b24a', pieces: ['greaves'] },
  },
  knight_boots: {
    name: 'Knight\'s Sabatons', type: 'boots', icon: 'knight_boots', lv: 10, def: 7, desc: 'Escarpes de caballero.',
    look: { color: '#c9d2de', style: 'metal', trim: '#2f63c8', pieces: ['greaves'] },
  },

  // ---- Gloves
  gloves_leather: {
    name: 'Leather Gloves', type: 'gloves', icon: 'gloves_leather', lv: 2, def: 1, dex: 1, desc: 'Guantes de cuero firme.',
    look: { color: '#6a4228', style: 'leather', pieces: ['bracers'] },
  },
  gloves_plate: {
    name: 'Gauntlets', type: 'gloves', icon: 'gloves_plate', lv: 8, def: 4, str: 1, desc: 'Guanteletes blindados.',
    look: { color: '#9aa4b0', style: 'metal', trim: '#e2b24a', pieces: ['bracers'] },
  },

  // ---- Full 3D Suit (Hiebset)
  hieb_cuirass: {
    name: 'Hiebset Cuirass', type: 'armor', set: 'hieb', icon: 'hieb_cuirass', lv: 12, def: 30, hp: 70, str: 3,
    desc: 'Armadura de set completo.',
    look: { color: '#7a4228', style: 'leather', trim: '#8a5a1e', plate: { color: '#d8a83a', style: 'metal', trim: '#f4dc8a' }, pieces: ['pauldrons', 'belt'] },
  },
  hieb_vambraces: {
    name: 'Hiebset Vambraces', type: 'gloves', set: 'hieb', icon: 'hieb_vambraces', lv: 12, def: 9, str: 2,
    desc: 'Brazales dorados del set.',
    look: { color: '#d8a83a', style: 'metal', trim: '#8a5a1e', pieces: ['bracers'] },
  },
  hieb_leggings: {
    name: 'Hiebset Leggings', type: 'pants', set: 'hieb', icon: 'hieb_leggings', lv: 12, def: 16, hp: 30,
    desc: 'Pantalones reforzados del set.',
    look: { color: '#6e3a22', style: 'leather', trim: '#d8a83a', pieces: ['knees'] },
  },
  hieb_boots: {
    name: 'Hiebset Boots', type: 'boots', set: 'hieb', icon: 'hieb_boots', lv: 12, def: 10, dex: 2,
    desc: 'Botas del set completo.',
    look: { color: '#5a3420', style: 'leather', trim: '#2f9a94', pieces: ['greaves'] },
  },

  // ---- Accessories
  helm_iron: { name: 'Iron Circlet', type: 'helm', icon: 'helm_iron', lv: 7, def: 5, desc: 'Diadema de hierro.' },
  ring_ruby: { name: 'Ruby Ring', type: 'ring', icon: 'ring_ruby', lv: 10, str: 3, hp: 20, desc: 'STR +3, HP +20' },
  necklace_jade: { name: 'Jade Necklace', type: 'necklace', icon: 'necklace_jade', lv: 5, end: 2, hp: 15, desc: 'END +2, HP +15' },
  earring_silver: { name: 'Silver Earring', type: 'earring', icon: 'earring_silver', lv: 4, dex: 2, desc: 'DEX +2' },
};

export const EQUIP_SLOTS = ['helm', 'necklace', 'earring', 'weapon', 'armor', 'gloves', 'ring', 'pants', 'boots'];
export const EQUIP_SLOT_NAMES = {
  helm: 'Casco',
  necklace: 'Collar',
  earring: 'Aro',
  weapon: 'Arma',
  armor: 'Armadura',
  gloves: 'Guantes',
  ring: 'Anillo',
  pants: 'Pantalones',
  boots: 'Botas',
};

export const SETS = {
  hieb: {
    name: 'Hiebset',
    suit: 'hieb',
    pieces: ['hieb_cuirass', 'hieb_vambraces', 'hieb_leggings', 'hieb_boots'],
    bonus: [],
  },
};

export function setEffects(equipment = {}) {
  const count = {};
  for (const slot of EQUIP_SLOTS) {
    const it = ITEMS[equipment[slot]];
    if (it && it.set && it.type === slot) count[it.set] = (count[it.set] || 0) + 1;
  }
  return { count };
}

export const STARTING = {
  equipment: {
    weapon: 'sword_knight',
    armor: 'armor_plate',
    pants: 'pants_plate',
    boots: 'boots_plate',
    gloves: 'gloves_plate',
  },
  inventory: [
    'sword_wood',
    'greatsword_flame',
    'twin_daggers',
    'robo_blades',
    'axe_moonreaver',
    'armor_cloth',
    'armor_leather',
    'knight_plate',
    'traveler_tunic',
    'ranger_vest',
    'pants_leather',
    'knight_greaves',
    'boots_leather',
    'knight_boots',
    'gloves_leather',
    'hieb_cuirass',
    'hieb_vambraces',
    'hieb_leggings',
    'hieb_boots',
  ],
};
