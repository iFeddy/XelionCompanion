// Static game data: progression, skills, items, monsters, NPCs, quests.

// ------------------------------------------------------------------ progression
export const MAX_LEVEL = 30;
export const EXP_TABLE = (() => {
  const t = [0, 10, 30, 60, 100, 150, 210, 280, 360, 450, 700];
  while (t.length <= MAX_LEVEL) t.push(Math.round(t[t.length - 1] * 1.3 + 150));
  return t; // EXP_TABLE[lv] = exp needed to go from lv to lv+1
})();

// Fighter base stats and per-level growth (fractional growth accumulates)
export const FIGHTER_BASE = { str: 6, end: 5, dex: 3, int: 1, spr: 1 };
export const FIGHTER_GROWTH = { str: 1, end: 1, dex: 0.5, int: 0.2, spr: 0.34 };
export const STAT_NAMES = { str: 'Strength', end: 'Endurance', dex: 'Dexterity', int: 'Intelligence', spr: 'Spirit' };

export function derivedStats(p) {
  const s = p.totalStats();
  const w = p.equipStats();
  const lv = p.level;
  return {
    maxHp: Math.round(22 + s.end * 5 + lv * 5 + w.hp),
    maxSp: Math.round(6 + s.spr * 2 + lv * 2 + w.sp),
    atkMin: Math.round(w.atkMin + s.str * 1.5),
    atkMax: Math.round(w.atkMax + s.str * 1.5),
    def: Math.round(w.def + s.end * 0.8),
    mdef: Math.round(w.mdef + s.spr * 0.8),
    aim: Math.round(s.dex * 1.2 + lv),
    evasion: Math.round(s.dex * 1.0 + lv * 0.5),
    crit: Math.min(0.4, 0.05 + s.spr * 0.004 + s.dex * 0.002),
    hpRegen: 0.6 + s.end * 0.06,
    spRegen: 0.25 + s.spr * 0.05,
  };
}

// ------------------------------------------------------------------ skills (Fighter)
// anim = animation clip; fx = effect id; mult/flat = damage (per hit of the clip); aoe = radius; range in metres;
// weapon = the weapon it needs ('sword': a sword or a two-handed axe, 'dual': a pair of dual blades; none = either).
// dot = damage over time on the target (share of the hero's average attack per second); critBonus / lastCrit = a sure
// critical hit (every hit / the last one); dash: true = leap at the target, 'behind' = appear behind it
export const SKILLS = {
  attack: { name: 'Attack', desc: 'Normal attack with your equipped weapon.', level: 1, sp: 0, cd: 0, kind: 'attack', icon: 'attack', learned: true },
  pickup: { name: 'Pick Up', desc: 'Pick up the nearest dropped item.', level: 1, sp: 0, cd: 0.5, kind: 'util', icon: 'pickup', learned: true },
  sit: { name: 'Rest', desc: 'Sit down to regenerate HP and SP faster. (Home)', level: 1, sp: 0, cd: 1, kind: 'util', icon: 'sit', learned: true },
  power_slash: {
    name: 'Power Slash', desc: 'A wide sweeping slash that hits your target hard.', level: 2, sp: 5, cd: 5, kind: 'melee', weapon: 'sword', anim: 'power_slash',
    mult: 1.35, flat: 12, range: 2.6, fx: 'slash_orange', icon: 'power_slash', cost: 60,
  },
  crushing_blow: {
    name: 'Crushing Blow', desc: 'Leap up and smash the ground, damaging enemies around the target and slowing them.', level: 4, sp: 8, cd: 12, kind: 'melee', weapon: 'sword', anim: 'mighty_blow',
    mult: 1.6, flat: 18, range: 2.6, aoe: 3.2, fx: 'shockwave', debuff: { id: 'slow', dur: 6 }, icon: 'mighty_blow', cost: 180,
  },
  iron_skin: {
    name: 'Iron Skin', desc: 'Harden your body. Defense +30% for 60 seconds.', level: 5, sp: 9, cd: 30, kind: 'buff', anim: 'buff',
    buff: { id: 'iron_skin', dur: 60, def: 0.3 }, fx: 'buff_blue', icon: 'iron_skin', cost: 240,
  },
  armor_break: {
    name: 'Armor Break', desc: 'A heavy downward cleave. Lowers the target\'s defense by 8 for 20 seconds.', level: 6, sp: 11, cd: 15, kind: 'melee', weapon: 'sword', anim: 'attack3',
    mult: 1.5, flat: 22, range: 2.6, debuff: { id: 'armor_break', dur: 20, def: -8 }, fx: 'slash_red', icon: 'stun_bash', cost: 320,
  },
  second_wind: {
    name: 'Second Wind', desc: 'Catch your breath and regenerate 40% HP over 12 seconds.', level: 7, sp: 12, cd: 60, kind: 'buff', anim: 'buff',
    buff: { id: 'second_wind', dur: 12, regenPct: 0.4 }, fx: 'buff_green', icon: 'second_wind', cost: 400,
  },
  provoke: {
    name: 'Provoke', desc: 'Let out a mighty war cry that draws the attention of all monsters nearby.', level: 8, sp: 10, cd: 8, kind: 'aoe_self', anim: 'provoke',
    aoe: 9, fx: 'war_cry', taunt: true, icon: 'provoke', cost: 500,
  },
  whirlwind: {
    name: 'Whirlwind', desc: 'Spin with your blade extended, hitting all enemies around you twice.', level: 9, sp: 16, cd: 12, kind: 'aoe_self', weapon: 'sword', anim: 'whirlwind',
    mult: 0.9, flat: 14, aoe: 3.4, hits: 2, fx: 'whirl', icon: 'whirlwind', cost: 700,
  },
  stun_bash: {
    name: 'Concussion', desc: 'Slam the pommel into your target, stunning it for 4 seconds.', level: 10, sp: 16, cd: 20, kind: 'melee', weapon: 'sword', anim: 'stun_bash',
    mult: 0.8, flat: 10, range: 2.4, debuff: { id: 'stun', dur: 4 }, fx: 'stars', icon: 'stun_bash', cost: 900,
  },
  berserk: {
    name: 'Berserk', desc: 'Enter a battle frenzy. Damage +25%, defense -10% for 30 seconds.', level: 11, sp: 14, cd: 120, kind: 'buff', anim: 'buff',
    buff: { id: 'berserk', dur: 30, dmg: 0.25, def: -0.1 }, fx: 'buff_red', icon: 'berserk', cost: 1100,
  },
  leap_strike: {
    name: 'Leap Strike', desc: 'Dash at a distant enemy and strike with a rising slash.', level: 12, sp: 18, cd: 14, kind: 'melee', weapon: 'sword', anim: 'leap_strike',
    mult: 1.7, flat: 26, range: 9, dash: true, fx: 'slash_gold', icon: 'leap_strike', cost: 1400,
  },
  // ---- dual blades: the art of Fiesta's Trickster — quick twin strikes, poison and bleeding, evasion, a step through
  // the shadows behind the target, stealth and ambushes (a pair of dual blades equipped)
  twin_fang: {
    name: 'Twin Fang', desc: 'Two lightning-fast slashes, one with each blade.', level: 2, sp: 4, cd: 5, kind: 'melee', weapon: 'dual', anim: 'dual_twinfang',
    mult: 0.8, flat: 7, range: 2.2, fx: 'twin', icon: 'twin_fang', cost: 60,
  },
  venom_edge: {
    name: 'Venom Edge', desc: 'A lunging thrust with poison-coated blades. The target takes poison damage every second for 8 seconds.', level: 4, sp: 7, cd: 10, kind: 'melee', weapon: 'dual', anim: 'dual_venom',
    mult: 1.1, flat: 10, range: 2.2, dot: { id: 'poison', dur: 8, share: 0.22 }, fx: 'venom', icon: 'venom_edge', cost: 180,
  },
  wind_step: {
    name: 'Wind Step', desc: 'Light as the wind: evasion +15, critical chance +10% and movement speed +20% for 20 seconds.', level: 5, sp: 9, cd: 45, kind: 'buff', weapon: 'dual', anim: 'dual_flourish',
    buff: { id: 'wind_step', dur: 20, eva: 15, crit: 0.1, speed: 0.2 }, fx: 'buff_wind', icon: 'wind_step', cost: 240,
  },
  rending_cross: {
    name: 'Rending Cross', desc: 'Both blades cross in a deep X-cut. The target bleeds for 6 seconds.', level: 6, sp: 10, cd: 12, kind: 'melee', weapon: 'dual', anim: 'dual_cross',
    mult: 1.5, flat: 18, range: 2.4, dot: { id: 'bleed', dur: 6, share: 0.3 }, fx: 'cross', icon: 'rending_cross', cost: 320,
  },
  shadow_step: {
    name: 'Shadow Step', desc: 'Melt into the shadows and step out behind a distant enemy, stabbing it in the back. A stab in the back is always critical.', level: 8, sp: 12, cd: 14, kind: 'melee', weapon: 'dual', anim: 'dual_backstab',
    mult: 1.4, flat: 22, range: 9, dash: 'behind', critBonus: true, fx: 'shadow', icon: 'shadow_step', cost: 500,
  },
  blade_storm: {
    name: 'Blade Storm', desc: 'Whirl through a storm of blades, hitting all enemies around you four times.', level: 9, sp: 16, cd: 14, kind: 'aoe_self', weapon: 'dual', anim: 'dual_storm',
    mult: 0.55, flat: 8, aoe: 3.3, hits: 4, fx: 'storm', icon: 'blade_storm', cost: 700,
  },
  vanish: {
    name: 'Vanish', desc: 'Vanish into a puff of smoke for 12 seconds: monsters lose track of you. Your next blow from hiding is an Ambush for double damage.', level: 10, sp: 12, cd: 40, kind: 'stealth', weapon: 'dual', anim: 'dual_vanish',
    dur: 12, fx: 'smoke', icon: 'vanish', cost: 900,
  },
  thousand_cuts: {
    name: 'Thousand Cuts', desc: 'A blinding flurry of six slashes on your target. The last cut is always critical.', level: 12, sp: 20, cd: 18, kind: 'melee', weapon: 'dual', anim: 'dual_flurry',
    mult: 0.6, flat: 11, range: 2.3, hits: 6, lastCrit: true, fx: 'flurry', icon: 'thousand_cuts', cost: 1400,
  },
};
// the Skill Master's lessons and the Skills window, by weapon (the Fighter's own techniques work with either)
export const SKILL_GROUPS = [
  { id: 'sword', name: 'Sword', skills: ['power_slash', 'crushing_blow', 'armor_break', 'whirlwind', 'stun_bash', 'leap_strike'] },
  { id: 'dual', name: 'Dual Blades', skills: ['twin_fang', 'venom_edge', 'wind_step', 'rending_cross', 'shadow_step', 'blade_storm', 'vanish', 'thousand_cuts'] },
  { id: 'fighter', name: 'Fighter (any weapon)', skills: ['iron_skin', 'second_wind', 'provoke', 'berserk'] },
];
export const SKILL_ORDER = SKILL_GROUPS.flatMap((g) => g.skills);

// ------------------------------------------------------------------ items
// type: consumable | material | weapon | armor | helm | pants | boots | gloves | ring | necklace | earring | quest
export const ITEMS = {
  hp_potion_s: { name: 'Small Red Potion', type: 'consumable', icon: 'hp_potion_s', heal: 60, cd: 2, price: 30, stack: 99, desc: 'Restores 60 HP.' },
  hp_potion_m: { name: 'Red Potion', type: 'consumable', icon: 'hp_potion_m', heal: 180, cd: 2, price: 120, stack: 99, desc: 'Restores 180 HP.' },
  hp_potion_l: { name: 'Large Red Potion', type: 'consumable', icon: 'hp_potion_l', heal: 450, cd: 2, price: 380, stack: 99, desc: 'Restores 450 HP.' },
  sp_potion_s: { name: 'Small Blue Potion', type: 'consumable', icon: 'sp_potion_s', mana: 25, cd: 2, price: 40, stack: 99, desc: 'Restores 25 SP.' },
  sp_potion_m: { name: 'Blue Potion', type: 'consumable', icon: 'sp_potion_m', mana: 80, cd: 2, price: 150, stack: 99, desc: 'Restores 80 SP.' },
  sp_potion_l: { name: 'Large Blue Potion', type: 'consumable', icon: 'sp_potion_l', mana: 200, cd: 2, price: 420, stack: 99, desc: 'Restores 200 SP.' },
  return_scroll: { name: 'Scroll of Return', type: 'consumable', icon: 'return_scroll', recall: true, cd: 10, price: 100, stack: 20, desc: 'Teleports you back to Roumen.' },
  bread: { name: 'Fresh Bread', type: 'consumable', icon: 'bread', regen: 60, regenDur: 10, cd: 10, price: 12, stack: 50, desc: 'Regenerates 60 HP over 10 seconds.' },
  apple: { name: 'Red Apple', type: 'consumable', icon: 'apple', regen: 30, regenDur: 6, cd: 6, price: 6, stack: 50, desc: 'Regenerates 30 HP over 6 seconds.' },

  slime_jelly: { name: 'Slime Jelly', type: 'material', icon: 'slime_jelly', price: 6, stack: 99, desc: 'Wobbly jelly. Sells for a few coppers.' },
  power_gel: { name: 'Power Gel', type: 'material', icon: 'power_gel', price: 95, stack: 99, desc: 'A lump of violet Power Slime with a scrap of its iron belt stuck in it. It hums faintly with the magic of the Tower of Iyzel.' },
  mushroom_spore: { name: 'Mushroom Spore', type: 'material', icon: 'mushroom_spore', price: 9, stack: 99, desc: 'A spotted piece of mushroom cap.' },
  bee_honey: { name: 'Wild Honey', type: 'material', icon: 'bee_honey', price: 16, stack: 99, desc: 'Sweet golden honey.' },
  bee_stinger: { name: 'Bee Stinger', type: 'material', icon: 'bee_stinger', price: 12, stack: 99, desc: 'Sharp! Handle with care.' },
  boar_tusk: { name: 'Boar Tusk', type: 'material', icon: 'boar_tusk', price: 28, stack: 99, desc: 'A small ivory tusk.' },
  boar_hide: { name: 'Boar Hide', type: 'material', icon: 'boar_hide', price: 22, stack: 99, desc: 'Bristly leather.' },
  imp_claw: { name: 'Imp Claw', type: 'material', icon: 'imp_claw', price: 22, stack: 99, desc: 'A hooked, bony claw.' },
  imp_wing: { name: 'Imp Ear-Wing', type: 'material', icon: 'imp_wing', price: 18, stack: 99, desc: 'Thin, leathery and a little twitchy.' },
  mushroom_cap: { name: 'Mushroom Cap', type: 'material', icon: 'mushroom_cap', price: 12, stack: 99, desc: 'A spotted cap, still springy.' },
  rat_whisker: { name: 'Rat Whisker', type: 'material', icon: 'rat_whisker', price: 10, stack: 99, desc: 'A long, wiry whisker. It smells faintly of mist.' },
  gilded_whisker: { name: 'Gilded Whisker', type: 'material', icon: 'gilded_whisker', price: 60, stack: 99, desc: 'A rat whisker stiff with gold dust from Vagel\'s halls. It jingles when you shake it.' },
  king_crown_shard: { name: 'Crown Shard', type: 'material', icon: 'king_crown_shard', price: 600, stack: 99, desc: 'A glittering shard of the Slime King\'s crown.' },
  cumbot_core: { name: 'Jingle Core', type: 'material', icon: 'cumbot_core', price: 1800, stack: 99, desc: 'The humming heart of Cumbot 9000. It still plays a faint tune if you shake it.' },
  fox_fur: { name: 'Crimson Fox Fur', type: 'material', icon: 'fox_fur', price: 40, stack: 99, desc: 'A tuft of snow-white fur with crimson tips. Soft as a cloud and warm as a campfire.' },
  shadow_fur: { name: 'Shadow Fox Fur', type: 'material', icon: 'shadow_fur', price: 85, stack: 99, desc: 'Fox fur dyed dark by the gloom of the Tower of Iyzel. It never quite catches the light.' },
  ectoplasm: { name: 'Ectoplasm', type: 'material', icon: 'ectoplasm', price: 70, stack: 99, desc: 'A cold wisp of what the Wailing Ghost was made of. It glows in the dark and sighs when nobody is listening.' },
  iron_heart: { name: 'Iron Heart', type: 'material', icon: 'iron_heart', price: 2600, stack: 99, desc: 'The glowing core from the Iron Warrior\'s breastplate. Still warm. Still a little angry.' },
  vagel_coin: { name: 'Coin of Avarice', type: 'material', icon: 'vagel_coin', price: 3500, stack: 99, desc: 'A heavy golden coin from Vagel\'s vault. Hold it to your ear and it whispers: "more".' },

  sword_wood: { name: 'Training Sword', type: 'weapon', icon: 'sword_wood', lv: 1, atk: [4, 7], price: 20, desc: 'A sturdy practice sword.', look: { blade: '#b98a55', rune: null } },
  sword_bronze: { name: 'Bronze Sword', type: 'weapon', icon: 'sword_bronze', lv: 3, atk: [9, 14], price: 300, desc: 'A reliable bronze blade.', look: { blade: '#d9a066', rune: null } },
  sword_iron: { name: 'Iron Broadsword', type: 'weapon', icon: 'sword_iron', lv: 6, atk: [16, 23], price: 1200, desc: 'Heavy, well balanced iron.', look: { blade: '#d9e0ea', rune: null } },
  greatsword_flame: { name: 'Flame Greatsword', type: 'weapon', icon: 'greatsword_flame', lv: 9, atk: [26, 38], str: 2, price: 4200, desc: 'Runes of fire glow along the blade.', look: { blade: '#e8e0dc', rune: '#ff6a1a' } },
  imp_blade: { name: 'Imp Fang Blade', type: 'weapon', icon: 'imp_blade', lv: 6, atk: [18, 26], dex: 2, price: 1600, desc: 'A jagged golden blade pried from an imp.', look: { blade: '#f0cf6a', rune: '#ff4a3a' } },
  sword_knight: { name: 'Knight\'s Longsword', type: 'weapon', icon: 'sword_knight', lv: 12, atk: [36, 50], str: 3, dex: 2, price: 9000, desc: 'Blessed steel with a sapphire in the hilt.', look: { blade: '#eef4ff', rune: '#4fb0ff' } },
  // dual blades: a weapon class of its own (one blade per hand, fast alternating combo)
  // shop dual blades (all weaker than Robo's gift)
  twin_daggers: { name: 'Twin Daggers', type: 'weapon', weaponClass: 'dual', icon: 'twin_daggers', lv: 1, atk: [5, 9], dex: 1, price: 90,
    desc: 'A pair of plain steel daggers. Light, quick and honest.', look: { model: 'dagger', glowR: '#e6edf5', glowL: '#e6edf5' } },
  twin_sabers: { name: 'Iron Twin Sabers', type: 'weapon', weaponClass: 'dual', icon: 'twin_sabers', lv: 3, atk: [8, 13], dex: 1, price: 520,
    desc: 'Curved iron sabers with brass knuckle bows, forged as a matched pair.', look: { model: 'saber', glowR: '#f2dca8', glowL: '#f2dca8' } },
  twin_fangs: { name: 'Steel Twin Fangs', type: 'weapon', weaponClass: 'dual', icon: 'twin_fangs', lv: 5, atk: [10, 15], dex: 2, price: 1450,
    desc: 'Dark serrated blades with a faint teal edge. Garrick\'s finest pair — still no match for a king\'s fangs.', look: { model: 'fang', glowR: '#6fffd8', glowL: '#6fffd8' } },
  robo_blades: { name: 'Robo Blades', type: 'weapon', weaponClass: 'dual', icon: 'robo_blades', lv: 1, atk: [11, 17], dex: 2, price: 2500,
    desc: 'Twin fangs of Robo, King of Beasts. One burns red like the setting sun, one glows blue like the deep sea.',
    look: { model: 'robosword', glowR: '#ff2a3c', glowL: '#2a7bff' } },
  twin_avarice: { name: 'Fangs of Avarice', type: 'weapon', weaponClass: 'dual', icon: 'twin_avarice', lv: 14, atk: [26, 36], dex: 3, price: 16000,
    desc: 'Forged from the hoard of Vagel, Goddess of Greed. One fang burns with her gold, the other with her corruption.',
    look: { model: 'fang', glowR: '#ffc83a', glowL: '#b04aff' } },
  // two-handed axes: a weapon class of their own (the Fighter's axe of Fiesta: slow, heavy two-handed swings that hit
  // about 1.4 times as hard as a sword of the level; the sword skills work with them)
  axe_iron: { name: 'Iron Battle Axe', type: 'weapon', weaponClass: 'axe', icon: 'axe_iron', lv: 1, atk: [6, 11], str: 1, price: 120,
    desc: 'A long-hafted crescent axe for both hands. Slow to swing, hard to stop.',
    look: { steel: '#707a88', edge: '#d9dee6', gold: '#a8773c', shaft: '#8c5c34', grip: '#6b4a33', wrap: '#2e1f15', trail: '#f2f4f8' } },
  axe_crescent: { name: 'Crescent War Axe', type: 'weapon', weaponClass: 'axe', icon: 'axe_crescent', lv: 4, atk: [15, 23], str: 1, price: 950,
    desc: 'Garrick\'s pride: a broad half-moon blade on a gilded haft, wound in teal leather.',
    look: { trail: '#bff6ea' } },
  axe_moonreaver: { name: 'Moonreaver', type: 'weapon', weaponClass: 'axe', icon: 'axe_moonreaver', lv: 8, atk: [31, 46], str: 3, price: 5400,
    desc: 'Its blade was quenched in moonlit sea water. Some say it still hums with the tide.',
    look: { steel: '#3c4e7a', edge: '#d2e6ff', gold: '#e8c25a', shaft: '#d9b049', grip: '#2e7fb8', wrap: '#11304c', trail: '#9fd0ff' } },
  // the Goblin King's reward for beating the Iron Warrior (the user's model; the name stays German, as the user wants)
  goblin_poleaxe: { name: 'Polaxt des riesigen Goblinkönigs', type: 'weapon', weaponClass: 'axe', icon: 'goblin_poleaxe', lv: 16, atk: [62, 86], str: 4, end: 2, price: 22000,
    desc: 'The Goblin King swung it back when he was a giant. (Long story.) A jade-green crescent trimmed in gold — still a bit heavy for normal people.',
    look: { model: 'goblin_poleaxe', trail: '#9dffb0' } },

  // ---- mounts (type 'mount': using the item summons or dismisses the mount; it is never used up)
  mount_raccoon: { name: 'Raccoon Whistle', type: 'mount', mount: 'raccoon', icon: 'mount_raccoon', price: 0,
    desc: 'Calls your raccoon friend. A chubby, cheerful ride. Use again to dismount. Attacking dismounts too.' },
  mount_donkey: { name: 'Donkey Bell', type: 'mount', mount: 'donkey', icon: 'mount_donkey', price: 0,
    desc: 'Rings for Nilo\'s donkey. Stubborn, but surprisingly quick. Use again to dismount. Attacking dismounts too.' },

  // ---- armour. `look` makes the piece visible on the hero (see entities/outfit.js): the region is recoloured as
  // cloth / leather / metal and `pieces` add rigid parts (pauldrons, chest, belt, strap, knees, greaves, bracers).
  // Helmets are never shown.
  armor_cloth: { name: 'Padded Vest', type: 'armor', icon: 'armor_cloth', lv: 1, def: 3, price: 25, desc: 'Better than nothing.' },
  armor_leather: { name: 'Leather Cuirass', type: 'armor', icon: 'armor_leather', lv: 4, def: 8, hp: 10, price: 420, desc: 'Hardened leather armor.',
    look: { color: '#8a5632', style: 'leather', trim: '#c99a4a', pieces: ['pauldronR', 'strap', 'belt'] } },
  armor_plate: { name: 'Crimson Plate', type: 'armor', icon: 'armor_plate', lv: 8, def: 16, hp: 30, price: 2600, desc: 'Red-lacquered plate with golden trim.',
    look: { color: '#b0303a', style: 'metal', trim: '#e2b24a', pieces: ['pauldrons', 'chest', 'belt'] } },
  helm_leather: { name: 'Leather Cap', type: 'helm', icon: 'helm_leather', lv: 3, def: 2, price: 150, desc: 'Keeps your spikes in place.' },
  helm_iron: { name: 'Iron Circlet', type: 'helm', icon: 'helm_iron', lv: 7, def: 5, price: 900, desc: 'A protective iron circlet.' },
  pants_leather: { name: 'Leather Greaves', type: 'pants', icon: 'pants_leather', lv: 3, def: 3, price: 180, desc: 'Flexible leg protection.',
    look: { color: '#4d3020', style: 'leather', trim: '#c99a4a', pieces: ['knees'] } },
  pants_plate: { name: 'Plate Greaves', type: 'pants', icon: 'pants_plate', lv: 8, def: 8, price: 1500, desc: 'Solid plate greaves.',
    look: { color: '#9aa4b0', style: 'metal', trim: '#e2b24a', pieces: ['knees'] } },
  boots_leather: { name: 'Leather Boots', type: 'boots', icon: 'boots_leather', lv: 2, def: 2, price: 120, desc: 'Comfortable walking boots.',
    look: { color: '#9a6638', style: 'leather' } },
  boots_plate: { name: 'Plate Boots', type: 'boots', icon: 'boots_plate', lv: 8, def: 5, price: 1300, desc: 'Heavy steel-capped boots.',
    look: { color: '#8e98a4', style: 'metal', trim: '#e2b24a', pieces: ['greaves'] } },
  gloves_leather: { name: 'Leather Gloves', type: 'gloves', icon: 'gloves_leather', lv: 2, def: 1, dex: 1, price: 110, desc: 'A firm grip.',
    look: { color: '#6a4228', style: 'leather', pieces: ['bracers'] } },
  gloves_plate: { name: 'Gauntlets', type: 'gloves', icon: 'gloves_plate', lv: 8, def: 4, str: 1, price: 1200, desc: 'Armored gauntlets.',
    look: { color: '#9aa4b0', style: 'metal', trim: '#e2b24a', pieces: ['bracers'] } },
  // Traveler set (cloth, blue)
  traveler_tunic: { name: 'Traveler\'s Tunic', type: 'armor', icon: 'traveler_tunic', lv: 2, def: 5, price: 140, desc: 'A sturdy blue tunic for long roads.',
    look: { color: '#3a64b8', style: 'cloth', trim: '#6a4a2a', pieces: ['belt'] } },
  traveler_pants: { name: 'Traveler\'s Trousers', type: 'pants', icon: 'traveler_pants', lv: 2, def: 2, price: 90, desc: 'Dark, hard-wearing trousers.',
    look: { color: '#34384e', style: 'cloth' } },
  traveler_shoes: { name: 'Traveler\'s Shoes', type: 'boots', icon: 'traveler_shoes', lv: 2, def: 1, price: 70, desc: 'Soft leather shoes, well walked in.',
    look: { color: '#6a4426', style: 'leather' } },
  // Ranger set (leather, forest green)
  ranger_vest: { name: 'Ranger Vest', type: 'armor', icon: 'ranger_vest', lv: 6, def: 11, dex: 1, price: 1400, desc: 'Green leather worn by the scouts of the Forest of Mist.',
    look: { color: '#4f6e38', style: 'leather', trim: '#c8a860', pieces: ['pauldronL', 'strap', 'belt'] } },
  ranger_pants: { name: 'Ranger Leggings', type: 'pants', icon: 'ranger_pants', lv: 6, def: 6, price: 900, desc: 'Supple leggings with padded knees.',
    look: { color: '#3c4a2c', style: 'leather', trim: '#c8a860', pieces: ['knees'] } },
  ranger_boots: { name: 'Ranger Boots', type: 'boots', icon: 'ranger_boots', lv: 6, def: 4, price: 700, desc: 'Quiet boots for the mossy trails.',
    look: { color: '#4e4226', style: 'leather' } },
  ranger_hood: { name: 'Ranger Hood', type: 'helm', icon: 'ranger_hood', lv: 6, def: 3, price: 650, desc: 'Keeps the mist out of your eyes.' },
  // Knight set (plate, silver with blue trim)
  knight_plate: { name: 'Knight\'s Plate', type: 'armor', icon: 'knight_plate', lv: 10, def: 22, hp: 40, price: 7200, desc: 'Polished silver plate with blue enamel trim.',
    look: { color: '#c9d2de', style: 'metal', trim: '#2f63c8', pieces: ['pauldrons', 'chest', 'belt'] } },
  knight_greaves: { name: 'Knight\'s Greaves', type: 'pants', icon: 'knight_greaves', lv: 10, def: 12, price: 4200, desc: 'Articulated plate for the legs.',
    look: { color: '#c9d2de', style: 'metal', trim: '#2f63c8', pieces: ['knees'] } },
  knight_boots: { name: 'Knight\'s Sabatons', type: 'boots', icon: 'knight_boots', lv: 10, def: 7, price: 3600, desc: 'Steel sabatons with shin guards.',
    look: { color: '#c9d2de', style: 'metal', trim: '#2f63c8', pieces: ['greaves'] } },
  knight_helm: { name: 'Knight\'s Helm', type: 'helm', icon: 'knight_helm', lv: 10, def: 7, price: 3000, desc: 'A visored silver helm.' },
  // the Hiebset: the armour of a warrior who died leaning against the rock beside a waterfall in the Forest of Mist
  // (the user's model; the set keeps its German name). Worn together it strengthens the skills and, once every five
  // minutes, pulls its wearer back from the brink (SETS.hieb); with every piece on, the hero wears the model itself.
  // One piece alone recolours its region like any armour (`plate`: the colours of its rigid pieces)
  hieb_cuirass: { name: 'Hiebset Cuirass', type: 'armor', set: 'hieb', icon: 'hieb_cuirass', lv: 12, def: 30, hp: 70, str: 3, end: 2, price: 11000,
    desc: 'Ribbed leather under gilded, spiked pauldrons. Whoever wore it last never took it off.',
    look: { color: '#7a4228', style: 'leather', trim: '#8a5a1e', plate: { color: '#d8a83a', style: 'metal', trim: '#f4dc8a' }, pieces: ['pauldrons', 'belt'] } },
  hieb_vambraces: { name: 'Hiebset Vambraces', type: 'gloves', set: 'hieb', icon: 'hieb_vambraces', lv: 12, def: 9, str: 2, dex: 2, price: 6500,
    desc: 'Gilded vambraces, dented by a thousand blows. They still want more.',
    look: { color: '#d8a83a', style: 'metal', trim: '#8a5a1e', pieces: ['bracers'] } },
  hieb_leggings: { name: 'Hiebset Leggings', type: 'pants', set: 'hieb', icon: 'hieb_leggings', lv: 12, def: 16, hp: 30, end: 2, price: 7500,
    desc: 'Heavy brown leggings under gilded tassets.',
    look: { color: '#6e3a22', style: 'leather', trim: '#d8a83a', pieces: ['knees'] } },
  hieb_boots: { name: 'Hiebset Boots', type: 'boots', set: 'hieb', icon: 'hieb_boots', lv: 12, def: 10, dex: 2, price: 6000,
    desc: 'Brown boots with teal wraps and iron cuffs. They know the way to the waterfall.',
    look: { color: '#5a3420', style: 'leather', trim: '#2f9a94', pieces: ['greaves'] } },
  goblin_crown: { name: 'Spare Goblin Crown', type: 'helm', icon: 'goblin_crown', lv: 15, def: 10, str: 2, dex: 2, hp: 25, price: 9000,
    desc: 'The Goblin King always carries a spare. "A king never fights without a crown. I never fight without two."' },
  ring_copper: { name: 'Copper Ring', type: 'ring', icon: 'ring_copper', lv: 1, str: 1, price: 200, desc: 'STR +1' },
  ring_ruby: { name: 'Ruby Ring', type: 'ring', icon: 'ring_ruby', lv: 10, str: 3, hp: 20, price: 5000, desc: 'STR +3, HP +20' },
  ring_avarice: { name: 'Ring of Avarice', type: 'ring', icon: 'ring_avarice', lv: 14, str: 3, dex: 3, hp: 40, price: 14000, desc: 'STR +3, DEX +3, HP +40. Vagel\'s own ring. It never stops asking for more.' },
  // always in Vagel's treasure chest: a legend of Fiesta, with the most ordinary stats in the world
  draco_ring: { name: 'Draco Ring', type: 'ring', icon: 'draco_ring', lv: 1, def: 1, hp: 3, price: 3, desc: 'DEF +1, HP +3. Drop rate 0.003% — greetings to Offi Fiesta!' },
  // Sir Ratman's trump card in the fight against Vagel (a keepsake: it cannot be sold)
  robo_card: { name: 'Robo S-Card', type: 'material', icon: 'robo_card', price: 0, keepsake: true,
    desc: 'S-rank. "The mighty Robo is the King of Beasts — only fools think he is a robot." A gift of the King of Beasts, passed on to you by Sir Ratman. When greed itself rises against you, it blazes up.' },
  // test ring, only in the Raccoon Stash (cheat): no damage taken, but monsters fight back and hits deal normal damage
  ring_raccoon: { name: 'Raccoon Guard Ring', type: 'ring', icon: 'ring_raccoon', lv: 1, guard: true, price: 0,
    desc: 'A test ring from the Raccoon Stash. Endless defense: you take no damage at all, yet monsters still fight you and your blows hit as hard as usual.' },
  necklace_jade: { name: 'Jade Necklace', type: 'necklace', icon: 'necklace_jade', lv: 5, end: 2, hp: 15, price: 900, desc: 'END +2, HP +15' },
  earring_silver: { name: 'Silver Earring', type: 'earring', icon: 'earring_silver', lv: 4, dex: 2, price: 700, desc: 'DEX +2' },
  foxfire_earring: { name: 'Foxfire Earring', type: 'earring', icon: 'foxfire_earring', lv: 11, dex: 3, str: 1, hp: 15, price: 5200,
    desc: 'DEX +3, STR +1, HP +15. A little crimson flame that never goes out — a gift of Yuki, the fox of the summit.' },
};
export const EQUIP_SLOTS = ['helm', 'necklace', 'earring', 'weapon', 'armor', 'gloves', 'ring', 'pants', 'boots'];
export const EQUIP_SLOT_NAMES = { helm: 'Head', necklace: 'Necklace', earring: 'Earring', weapon: 'Weapon', armor: 'Armor', gloves: 'Gloves', ring: 'Ring', pants: 'Pants', boots: 'Boots' };

// ------------------------------------------------------------------ armour sets
// Items with `set: id` count towards their set; each bonus holds from `n` pieces on and they add up: skillDmg = more
// damage from skills, spCost = share of their SP cost saved, cdCut = share of their cooldowns cut, buffDur = skill
// buffs last longer, lastBreath = the set's rescue (a blow that would leave the hero at 1 HP or less fills the HP up
// instead), then it recharges for that many seconds. suit: with every piece on, the hero wears the set's own model
// (entities/playerModel.js)
export const SETS = {
  hieb: {
    name: 'Hiebset', suit: 'hieb', pieces: ['hieb_cuirass', 'hieb_vambraces', 'hieb_leggings', 'hieb_boots'],
    bonus: [
      { n: 2, skillDmg: 0.2, spCost: 0.2, text: 'Skills deal 20% more damage and cost 20% less SP.' },
      { n: 4, skillDmg: 0.2, cdCut: 0.2, buffDur: 0.5, lastBreath: 300,
        text: 'Skills deal another 20% more damage, recharge 20% faster, and their buffs last 50% longer. Last Breath: a blow that would leave you at 1 HP or less fills your HP up instead (recharges in 5 minutes).' },
    ],
  },
};
// what the worn sets add up to: { skillDmg, spCost, cdCut, buffDur, lastBreath, count: { setId: pieces } }
export function setEffects(equipment = {}) {
  const fx = { skillDmg: 0, spCost: 0, cdCut: 0, buffDur: 0, lastBreath: 0, count: {} };
  for (const slot of EQUIP_SLOTS) {
    const it = ITEMS[equipment[slot]];
    if (it && it.set && it.type === slot) fx.count[it.set] = (fx.count[it.set] || 0) + 1;
  }
  for (const [id, n] of Object.entries(fx.count)) {
    for (const b of (SETS[id] && SETS[id].bonus) || []) {
      if (n < b.n) continue;
      for (const k of ['skillDmg', 'spCost', 'cdCut', 'buffDur']) fx[k] += b[k] || 0;
      if (b.lastBreath) fx.lastBreath = b.lastBreath;
    }
  }
  return fx;
}

// ------------------------------------------------------------------ monsters
export const MONSTERS = {
  slime: {
    name: 'Slime', baseLv: 1, hp: 26, atk: [5, 8], def: 1, exp: 3, copper: [6, 14], speed: 2.4, range: 1.3, atkCd: 1.9,
    aggressive: false, leash: 22, respawn: 14,
    drops: [['slime_jelly', 0.6], ['hp_potion_s', 0.06], ['apple', 0.05]],
  },
  mushroom: {
    name: 'Mushroom', baseLv: 3, hp: 58, atk: [9, 13], def: 4, exp: 9, copper: [12, 26], speed: 2.1, range: 1.5, atkCd: 2.0,
    aggressive: false, leash: 22, respawn: 16,
    drops: [['mushroom_spore', 0.5], ['mushroom_cap', 0.3], ['hp_potion_s', 0.08], ['sp_potion_s', 0.05], ['boots_leather', 0.02]],
  },
  imp: {
    name: 'Imp', baseLv: 5, hp: 105, atk: [14, 20], def: 7, exp: 20, copper: [22, 45], speed: 3.4, range: 1.6, atkCd: 1.8,
    aggressive: false, assist: 9, leash: 26, respawn: 18,
    drops: [['imp_claw', 0.45], ['imp_wing', 0.3], ['hp_potion_s', 0.08], ['sp_potion_s', 0.06], ['imp_blade', 0.02], ['gloves_leather', 0.03], ['earring_silver', 0.015]],
  },
  bee: {
    name: 'Honey Bee', baseLv: 5, hp: 92, atk: [14, 19], def: 6, exp: 18, copper: [20, 40], speed: 3.1, range: 1.6, atkCd: 1.7,
    aggressive: true, aggroRange: 7, leash: 26, respawn: 18, flying: true,
    drops: [['bee_honey', 0.4], ['bee_stinger', 0.25]],
  },
  boar: {
    name: 'Wild Boar', baseLv: 7, hp: 150, atk: [20, 28], def: 10, exp: 32, copper: [30, 60], speed: 3.4, range: 1.9, atkCd: 2.1,
    aggressive: true, aggroRange: 8, leash: 28, respawn: 20,
    drops: [['boar_tusk', 0.35], ['boar_hide', 0.4]],
  },
  // ---- rat-men of the Forest of Mist / Cyclone Hill (skinned model; ko = knocked out instead of killed).
  // The higher up the hill, the stronger, more aggressive and more deeply hypnotised (tier tint + glow).
  ratman: {
    name: 'Ratman', model: 'ratman_mob', variant: 'forest', ko: true, baseLv: 3, hp: 72, atk: [10, 15], def: 4, exp: 12, copper: [14, 30],
    speed: 2.6, range: 1.7, atkCd: 2.1, aggressive: false, leash: 24, respawn: 20,
    drops: [['rat_whisker', 0.5], ['hp_potion_s', 0.08], ['sp_potion_s', 0.05], ['bread', 0.05]],
  },
  ratman_digger: {
    name: 'Ratman Digger', model: 'ratman_mob', variant: 'digger', ko: true, baseLv: 6, hp: 130, atk: [16, 23], def: 7, exp: 26, copper: [26, 50],
    speed: 2.7, range: 1.7, atkCd: 2.0, aggressive: false, leash: 24, respawn: 20,
    drops: [['rat_whisker', 0.55], ['hp_potion_s', 0.1], ['sp_potion_s', 0.06], ['boots_leather', 0.02]],
  },
  ratman_hypno: {
    name: 'Hypnotized Ratman', model: 'ratman_mob', variant: 'hypno', ko: true, baseLv: 8, hp: 200, atk: [23, 31], def: 10, exp: 44, copper: [40, 75],
    speed: 2.9, range: 1.8, atkCd: 1.9, aggressive: true, aggroRange: 4.5, leash: 22, respawn: 22,
    drops: [['rat_whisker', 0.6], ['hp_potion_m', 0.08], ['sp_potion_m', 0.05], ['gloves_leather', 0.03]],
  },
  ratman_frenzy: {
    name: 'Frenzied Ratman', model: 'ratman_mob', variant: 'frenzy', ko: true, scale: 1.08, baseLv: 11, hp: 300, atk: [31, 41], def: 14, exp: 78, copper: [60, 110],
    speed: 3.1, range: 1.9, atkCd: 1.8, aggressive: true, aggroRange: 5, leash: 22, respawn: 24,
    drops: [['rat_whisker', 0.65], ['hp_potion_m', 0.1], ['sp_potion_m', 0.07], ['helm_iron', 0.02], ['necklace_jade', 0.015]],
  },
  // Rat Warriors (the user's Meshy "Ratman", skinned ratwarrior.glb with a broadsword): the best swordsmen of the
  // rat-folk, hypnotised like the rest. The higher up the hill, the more of them; they keep a war camp round the
  // summit's drum stage. Upright guard, a diagonal slash or a two-handed chop (entities/monsters/skinned.js)
  rat_warrior: {
    name: 'Rat Warrior', model: 'ratwarrior', variant: 'warrior', pose: 'warrior', attacks: ['rw_slash', 'rw_chop'], ko: true, scale: 1.12,
    baseLv: 10, hp: 290, atk: [30, 40], def: 13, exp: 72, copper: [55, 105],
    speed: 3.0, range: 2.1, atkCd: 2.2, aggressive: true, aggroRange: 5, leash: 22, respawn: 24,
    drops: [['rat_whisker', 0.5], ['hp_potion_m', 0.12], ['sp_potion_m', 0.08], ['knight_boots', 0.015], ['knight_greaves', 0.012], ['sword_knight', 0.008]],
  },
  // Crimson Foxes (the user's Fuchs.glb; model: entities/monsters/fox.js): fox-folk of the upper rings, white with
  // crimson tips, driven feral by the violet magic that seeps from the tower (Yuki of the summit calls them her
  // sisters). Quick and aggressive, and they call each other for help: claw swipe, double rake, pounce
  fox: {
    name: 'Crimson Fox', variant: 'crimson', attacks: ['fx_swipe', 'fx_rake', 'fx_pounce'],
    baseLv: 10, hp: 250, atk: [27, 37], def: 11, exp: 64, copper: [50, 95],
    speed: 3.6, range: 1.3, atkCd: 1.7, aggressive: true, aggroRange: 6, assist: 8, leash: 22, respawn: 22,
    drops: [['fox_fur', 0.5], ['hp_potion_m', 0.1], ['sp_potion_m', 0.08], ['earring_silver', 0.02], ['ranger_boots', 0.015]],
  },
  // ---- the Tower of Iyzel's own, spread through its halls in colours of their own: rat-men gilded by Vagel's hoard,
  // Rat Knights in the blue of the tower's crystals, imps steeped in her violet magic
  gilded_ratman: {
    name: 'Gilded Ratman', model: 'ratman_mob', variant: 'gilded', ko: true, scale: 1.05, baseLv: 15, hp: 560, atk: [44, 56], def: 18, exp: 150, copper: [110, 190],
    speed: 3.0, range: 1.9, atkCd: 1.9, aggressive: true, aggroRange: 5.5, leash: 20, respawn: 26,
    drops: [['rat_whisker', 0.4], ['gilded_whisker', 0.35], ['hp_potion_m', 0.12], ['hp_potion_l', 0.05], ['sp_potion_m', 0.08], ['knight_helm', 0.015]],
  },
  rat_knight: {
    name: 'Rat Knight', model: 'ratwarrior', variant: 'knight', pose: 'warrior', attacks: ['rw_slash', 'rw_chop'], ko: true, scale: 1.18,
    baseLv: 16, hp: 760, atk: [52, 66], def: 22, exp: 210, copper: [150, 250],
    speed: 3.0, range: 2.2, atkCd: 2.2, aggressive: true, aggroRange: 6, leash: 20, respawn: 28,
    drops: [['gilded_whisker', 0.3], ['hp_potion_l', 0.08], ['sp_potion_l', 0.05], ['knight_plate', 0.012], ['sword_knight', 0.015], ['ring_ruby', 0.01]],
  },
  isel_imp: {
    name: 'Iyzel Imp', look: { tint: '#b86bff', amount: 0.55, rim: '#d070ff', rimStrength: 0.5 },
    baseLv: 15, hp: 470, atk: [42, 54], def: 16, exp: 135, copper: [100, 175], speed: 3.6, range: 1.6, atkCd: 1.7,
    aggressive: true, aggroRange: 4.5, assist: 10, leash: 22, respawn: 24,
    drops: [['imp_claw', 0.45], ['imp_wing', 0.3], ['hp_potion_m', 0.12], ['sp_potion_m', 0.1], ['imp_blade', 0.02], ['earring_silver', 0.02]],
  },
  // the Wailing Ghost (the user's geist.glb; model + AI: entities/monsters/ghost.js), a wraith haunting the tower's
  // halls. It floats out of reach and never comes to blows: wailing spirit skulls from afar (they chill: slowed for a
  // moment), every third cast a fan of three, and now and then it fades away and back. range = the distance it keeps
  ghost: {
    name: 'Wailing Ghost', baseLv: 15, hp: 430, atk: [40, 52], def: 12, exp: 160, copper: [110, 190],
    speed: 2.6, range: 8, atkCd: 2.8, aggressive: true, aggroRange: 9, leash: 20, respawn: 28,
    drops: [['ectoplasm', 0.5], ['sp_potion_m', 0.12], ['hp_potion_m', 0.08], ['sp_potion_l', 0.04], ['necklace_jade', 0.015], ['earring_silver', 0.02]],
  },
  // Shadow Foxes: Yuki's strongest sisters, taken by the goddess and dyed dark in her tower's gloom — her hunting
  // hounds in the Entrance Hall and the Clockwork Chamber (the fox model in a violet shade, entities/monsters/fox.js)
  shadow_fox: {
    name: 'Shadow Fox', variant: 'shadow', attacks: ['fx_swipe', 'fx_rake', 'fx_pounce'],
    baseLv: 15, hp: 520, atk: [44, 58], def: 17, exp: 150, copper: [110, 190],
    speed: 3.8, range: 1.3, atkCd: 1.6, aggressive: true, aggroRange: 6, assist: 9, leash: 20, respawn: 26,
    drops: [['shadow_fur', 0.45], ['fox_fur', 0.2], ['hp_potion_m', 0.12], ['sp_potion_l', 0.04], ['earring_silver', 0.02], ['knight_boots', 0.012]],
  },
  // Hammer Boar of Cyclone Hill (skinned eber.glb + a maul, entities/monsters/hammerBoar.js): slow, long wind-up,
  // hits hard; neutral until attacked. Tier 1 and 2 of the hill
  hammer_boar: {
    name: 'Hammer Boar', model: 'eber', baseLv: 8, hp: 340, atk: [36, 46], def: 12, exp: 62, copper: [45, 85],
    speed: 2.1, range: 2.4, atkCd: 3.8, aggressive: false, leash: 24, respawn: 24,
    drops: [['boar_tusk', 0.45], ['boar_hide', 0.35], ['hp_potion_m', 0.1], ['sp_potion_m', 0.06], ['pants_plate', 0.015], ['boots_plate', 0.015]],
  },
  kingslime: {
    name: 'Slime King', baseLv: 9, hp: 950, atk: [26, 36], def: 11, exp: 320, copper: [700, 1200], speed: 2.2, range: 3.2, atkCd: 2.6,
    aggressive: true, aggroRange: 9, leash: 30, respawn: 150, boss: true,
    drops: [['king_crown_shard', 1], ['sword_knight', 0.3], ['ring_ruby', 0.25], ['hp_potion_m', 0.8]],
  },
  // Power Slime of the Windward Glade (the user's Powerschleim.glb, entities/monsters/powerSlime.js): a slime grown
  // big and strong on the violet magic that seeps from the Tower of Iyzel, belted with iron plates. Slow, heavy body slam
  power_slime: {
    name: 'Power Slime', baseLv: 13, hp: 540, atk: [38, 50], def: 16, exp: 125, copper: [95, 170], speed: 2.2, range: 2.0, atkCd: 2.9,
    aggressive: true, aggroRange: 6, leash: 24, respawn: 26,
    drops: [['power_gel', 0.55], ['hp_potion_m', 0.14], ['sp_potion_m', 0.1], ['hp_potion_l', 0.04], ['knight_helm', 0.02], ['ring_ruby', 0.02]],
  },
  // ... and their young, not yet swollen on the tower's magic: little Power Slimes wobbling through the Forest of Mist
  // and round the foot of the hill (the same model at half the size; neutral until attacked)
  power_slimelet: {
    name: 'Young Power Slime', scale: 0.55, baseLv: 4, hp: 95, atk: [11, 16], def: 5, exp: 17, copper: [16, 32], speed: 2.3, range: 1.4, atkCd: 2.6,
    aggressive: false, leash: 22, respawn: 18,
    drops: [['slime_jelly', 0.5], ['power_gel', 0.04], ['hp_potion_s', 0.08], ['sp_potion_s', 0.05], ['apple', 0.05]],
  },
  // mid boss in front of the Tower of Iyzel (AI + mechanics: entities/bosses/cumbot.js). leash = arena radius
  cumbot: {
    name: 'Cumbot 9000', baseLv: 15, hp: 5200, atk: [34, 46], def: 18, exp: 1800, copper: [2500, 4200], speed: 3.1, range: 2.2, atkCd: 2.8,
    aggressive: true, aggroRange: 13, leash: 30, respawn: 120, boss: true,        // respawn counted from the knockout
    drops: [['cumbot_core', 1], ['hp_potion_l', 0.7], ['sp_potion_l', 0.5], ['knight_helm', 0.15], ['ring_ruby', 0.2], ['necklace_jade', 0.25]],
  },
  // mid boss inside the Tower of Iyzel (the user's Meshy model and fighting clips; AI + skills: entities/bosses/
  // ironWarrior.js): the goddess's champion, a fist fighter on the rune circle of the Arcane Sanctum, the last hall
  // before her throne. leash = the sanctum's radius
  iron_warrior: {
    name: 'Iron Warrior', title: 'Champion of Iyzel', baseLv: 17, hp: 4800, atk: [48, 62], def: 22, exp: 3000, copper: [3500, 5500],
    speed: 3.3, range: 2.0, atkCd: 1.6, aggressive: true, aggroRange: 11, leash: 14, respawn: 180, boss: true,
    drops: [['iron_heart', 1], ['hp_potion_l', 0.6], ['sp_potion_l', 0.4], ['gloves_plate', 0.3], ['knight_plate', 0.12], ['ring_ruby', 0.15]],
  },
  // last boss of the Tower of Iyzel (AI, cutscenes and her Vault: entities/bosses/vagel.js). She waits on the throne;
  // after a short fight there she takes the hero into her Vault of Avarice for the real one. A caster: range is
  // the distance she likes to keep
  vagel: {
    name: 'Vagel', title: 'Goddess of Greed', baseLv: 18, hp: 7400, atk: [44, 58], def: 20, exp: 4200, copper: [6000, 9000],
    speed: 3.4, range: 12, atkCd: 2.1, aggressive: true, aggroRange: 0, leash: 80, respawn: 300, boss: true,
    drops: [['vagel_coin', 1], ['draco_ring', 1], ['ring_avarice', 0.4], ['twin_avarice', 0.3], ['hp_potion_l', 1], ['sp_potion_l', 0.8], ['knight_plate', 0.12]],
  },
  // her golden illusions in the vault (from 60%): they throw bolts, shatter at any blow and drop nothing
  vagel_image: {
    name: 'Avatar of Greed', baseLv: 18, hp: 1, atk: [44, 58], def: 0, exp: 0, copper: [0, 0],
    speed: 0, range: 12, atkCd: 3, aggressive: false, leash: 80, respawn: 9999, drops: [],
  },
};

export function monsterStats(type, lv) {
  const d = MONSTERS[type];
  const k = lv - d.baseLv;
  return {
    maxHp: Math.round(d.hp * Math.pow(1.25, k)),
    atk: [Math.round(d.atk[0] * Math.pow(1.12, k)), Math.round(d.atk[1] * Math.pow(1.12, k))],
    def: Math.round(d.def + k * 1.5),
    exp: Math.round(d.exp * Math.pow(1.2, k)),
    evasion: 2 + lv,
    aim: 4 + lv * 1.5,
  };
}

// ------------------------------------------------------------------ NPCs
// spot = key from town npcSpots; shop = list of item ids; roles: quest | shop | healer | skills | storage | talk
export const NPCS = [
  { id: 'chief', spot: 12, rot: 2.6, name: 'Oswin', title: 'Town Chief', look: 'elder', roles: ['quest'],
    greet: 'Welcome to Roumen, young fighter! Our harbour town has had troubles with monsters lately. Could you lend us your blade?' },
  { id: 'healer', spot: 1, rot: -2.4, name: 'Lina', title: 'Healer', look: 'healer', roles: ['healer', 'shop', 'quest'],
    shop: ['hp_potion_s', 'hp_potion_m', 'hp_potion_l', 'sp_potion_s', 'sp_potion_m', 'sp_potion_l'],
    greet: 'Hello dear! Hurt? I can refill your HP and SP stones, or sell you some potions.' },
  { id: 'merchant', spot: 15, rot: 3.0, name: 'Pim', title: 'Item Merchant', look: 'merchant', roles: ['shop', 'quest'],
    shop: ['hp_potion_s', 'sp_potion_s', 'return_scroll', 'bread', 'apple'],
    greet: 'Step right up! The finest goods in all of Roumen, at prices that won\'t empty your pouch.' },
  { id: 'smith', spot: 4, rot: 3.1, name: 'Garrick', title: 'Blacksmith', look: 'smith', roles: ['shop', 'quest'],
    shop: ['sword_wood', 'sword_bronze', 'sword_iron', 'greatsword_flame', 'twin_daggers', 'twin_sabers', 'twin_fangs', 'axe_iron', 'axe_crescent', 'axe_moonreaver', 'ring_copper'],
    greet: 'A fighter needs a proper blade. Have a look — every one of these was forged right here.' },
  { id: 'armorer', spot: 3, rot: 0, name: 'Helga', title: 'Armor Merchant', look: 'armorer', roles: ['shop'],
    shop: ['armor_cloth', 'traveler_tunic', 'traveler_pants', 'traveler_shoes', 'armor_leather', 'pants_leather', 'boots_leather', 'helm_leather', 'gloves_leather',
      'ranger_vest', 'ranger_pants', 'ranger_boots', 'ranger_hood', 'armor_plate', 'pants_plate', 'boots_plate', 'helm_iron', 'gloves_plate',
      'knight_plate', 'knight_greaves', 'knight_boots', 'knight_helm'],
    greet: 'Good armor keeps you alive. Good armor from Helga keeps you alive AND stylish.' },
  { id: 'skillmaster', spot: 5, rot: 0, name: 'Ren', title: 'Skill Master', look: 'master', roles: ['skills'],
    greet: 'Strength without technique is nothing. Show me you are ready and I will teach you.' },
  { id: 'storage', spot: 6, rot: 3.1, name: 'Rosa', title: 'Storage Keeper', look: 'storage', roles: ['talk'],
    greet: 'Your belongings are safe with me. (Storage is not available yet.)' },
  { id: 'guard1', spot: 7, rot: -1.2, name: 'Bram', title: 'Town Guard', look: 'guard', roles: ['talk'],
    greet: 'The ramp behind me leads up to the meadows. Slimes are harmless, mushrooms a bit grumpy — and the imps up north-east come in packs!' },
  { id: 'guard2', spot: 2, rot: 2.2, name: 'Tomas', title: 'Town Guard', look: 'guard', roles: ['quest'],
    greet: 'The stairs by the harbour lead up the east cliffs. Keep your eyes open up there, fighter.' },
  { id: 'kid', spot: 8, rot: 1.0, name: 'Mia', title: 'Villager', look: 'kid', roles: ['talk'],
    greet: 'The Teleport Gate is sooo pretty! Mister Otto says it won\'t open until the mages come back, though.' },
  { id: 'farmer', spot: 9, rot: 3.0, name: 'Hob', title: 'Farmer', look: 'farmer', roles: ['talk'],
    greet: 'Those mushrooms keep walking off the meadows above town. Walking! Can you believe it?' },
  { id: 'bard', spot: 10, rot: 3.0, name: 'Elio', title: 'Traveling Bard', look: 'bard', roles: ['talk'],
    greet: '♪ In Roumen town by the shining sea, a fighter\'s tale begins... ♪' },
  { id: 'harbor', spot: 11, rot: 2.4, name: 'Otto', title: 'Harbor Master', look: 'farmer', roles: ['talk'],
    greet: 'The pier leads to the old lighthouse. Strange lights have been swirling down there lately — nobody dares to step through.' },
  { id: 'captain', spot: 13, rot: 2.6, name: 'Marla', title: 'Ship Captain', look: 'armorer', roles: ['talk'],
    greet: 'My ship isn\'t ready to sail yet. Come back when the harbour is open for voyages!' },
  { id: 'sailor', spot: 14, rot: 3.6, name: 'Finn', title: 'Sailor', look: 'merchant', roles: ['talk'],
    greet: 'Arr, the sea breeze on this island is the best in all of Roumen.' },
  // stable keeper: gives the mounts through a short starter quest chain; his donkey waits next to him
  { id: 'stable', pos: [-34.5, 13.5], rot: 0.9, name: 'Nilo', title: 'Stable Keeper', look: 'farmer', roles: ['quest'], pet: 'donkey',
    greet: 'Still walking everywhere on foot? My critters could carry you — if you help us out a little first.' },

  // ---- Cyclone Hill / Forest of Mist (world: 'cyclone'; pos = world x,z instead of a Roumen map spot)
  // (his son, Prince Ratman, is Vagel's hostage in the Tower of Iyzel: that is why he cannot fight her himself. Coming
  // near him the first time plays his council with two of his soldiers: world/cyclone/council.js. He teaches every
  // skill too, like the Skill Master in Roumen, so nobody has to walk back through the portal for one)
  { id: 'sir_ratman', world: 'cyclone', pos: [6, 146], rot: Math.PI, name: 'Sir Ratman', title: 'Rat Knight', model: 'ratman', roles: ['quest', 'skills'],
    wander: { r: 9 }, art: '/art/sir_ratman.png',
    greet: 'My son is up there in the Tower of Iyzel, in that witch\'s gilded cage. And I can do nothing but wait.',
    firstGreet: 'Forgive an old knight his worries, friend... My son, Prince Ratman, is held hostage by Vagel, the Goddess of Greed, up in the Tower of Iyzel. I could take that tower apart stone by stone — but one wrong move, and she would hurt my boy.',
    greetLines: [
      'My son is up there in the Tower of Iyzel, in that witch\'s gilded cage. And I can do nothing but wait.',
      'I could take that tower apart stone by stone, friend. But the moment I move against Vagel, she hurts my boy.',
      'If I so much as raise my pickaxe against her, my son pays for it. My paws are tied.',
      'Vagel keeps my son like a coin in her purse: a hostage, so that I stay out of her way.',
      'She does not fear you, friend. Not yet. That is exactly why you can do what I cannot.',
      'Every night I look up at the Tower of Iyzel and count its windows. One of them is his.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'My son is home! The rat-folk will sing of you for generations, hero.',
      'Thanks to you, my people can finally live in peace again.',
      'My boy will not stop talking about how you beat a goddess. Neither will I, frankly.',
      'Robo\'s card served you well, I hear. The King of Beasts chose wisely when he trusted you.',
    ] } },
  // Sir Ratman's soldiers (rat-men in his colours): they stand guard at his camp once they have brought him the news
  // of his son (the council scene)
  { id: 'rat_sergeant', world: 'cyclone', pos: [2.6, 142.4], rot: 0.15, name: 'Whisk', title: 'Rat Sergeant', fullName: 'Sergeant Whisk', model: 'ratsoldier', roles: ['quest'],
    requiresFlag: 'scene:ratman_council',
    greet: 'Sergeant Whisk, at your service! The prince is a good lad. We will get him back — with your help.',
    greetLines: [
      'Sergeant Whisk, at your service! The prince is a good lad. We will get him back — with your help.',
      'I scouted the tower myself. Gold everywhere, and that witch laughing on her throne.',
      'Half our clan has gone strange up on the hill. That humming machine... it is not right.',
      'Sir Ratman has not slept a wink since they took the prince. Neither have I, frankly.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'The prince is home! I have not seen Sir Ratman smile like that in years.',
      'You beat a goddess. The whole clan owes you a round of cheese.',
    ] } },
  { id: 'rat_private', world: 'cyclone', pos: [9.6, 142.2], rot: -0.15, name: 'Nib', title: 'Rat Private', fullName: 'Private Nib', model: 'ratsoldier', roles: ['quest'],
    requiresFlag: 'scene:ratman_council',
    greet: 'Private Nib, sir! Er — ma\'am! Er... hello!',
    greetLines: [
      'Private Nib, sir! Er — ma\'am! Er... hello!',
      'I am not scared of the tower. I am... strategically nervous.',
      'The sergeant says a good soldier never runs. We ran the whole way here. Very fast.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'The prince told us everything! The card, the spirit of Robo, the goddess vanishing — incredible!',
      'I am still strategically nervous. But much less.',
    ] } },
  // Prince Ratman, Sir Ratman's son: at his father's side once the hero has freed him from Vagel's vault
  { id: 'prince_ratman', world: 'cyclone', pos: [9, 148.5], rot: Math.PI, name: 'Prince Ratman', title: 'Heir of the Rat-Folk', fullName: 'Prince Ratman', model: 'ratprince', roles: ['talk'],
    requiresFlag: 'prince:freed', art: '/art/prince_ratman.png',
    greet: 'Father says I should thank you properly. So: thank you, hero! Truly!',
    greetLines: [
      'Father says I should thank you properly. So: thank you, hero! Truly!',
      'Being a hostage was dreadful. Vagel counted her coins out loud. For hours. Every day.',
      'One day I will be a knight like my father. Maybe even a real one, with a real "Sir".',
      'That card you caught... I saw it blaze from inside my cage. I have never seen anything so bright.',
    ] },
  // Squeech and Chonk: two rat-men who wandered off from Sir Ratman's army to the Chill Cave east of the forest trail
  // (world/cyclone/chillCave.js), far too relaxed for Cumbot's hypnosis. They sit or lie about (still: the body stays
  // put; idle: a looping clip, entities/npcs.js). The cave is the first stop on the way from the camp: Squeech takes
  // Nib's slime errand in and has one of his own for the trail (Chonk would give one too, but that means sitting up)
  { id: 'squeech', world: 'cyclone', pos: [24.6, 131.7], rot: -1.25, name: 'Squeech', title: 'Herb Enthusiast', fullName: 'Squeech the Hazy', model: 'stoner', roles: ['quest'],
    still: true, idle: 'stoner_sit', outfit: 'beanie',
    firstGreet: 'Whoa... a visitor. Relax, friend, you are safe here. That machine\'s hypno-humming cannot reach a mind this... uh... what was I saying?',
    greet: 'Duuude. Welcome to the Chill Cave. Shoes off, worries off.',
    greetLines: [
      'Duuude. Have you ever, like, really looked at a mushroom? Tiny umbrellas. For nobody.',
      'The fog is not fog, man. It is the forest breathing out. ...Deep.',
      'Sir Ratman? Nah, we are on permanent leave. Medical reasons. Very medical.',
      'Every rat on this hill is hypnotised except us two. Coincidence? I think not, man.',
      'If you see a floating cheese, do not tell me. I want it to be a surprise.',
      'We grow our own herbs. For, uh... tea. Very strong tea.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'You freed the prince? Whoa. While we were sitting here? Respect, man. Sitting respect.',
      'Sir Ratman stopped by. He said "return to duty". We said "tomorrow". He said that yesterday.',
    ] } },
  { id: 'chonk', world: 'cyclone', pos: [24.2, 134.6], rot: -Math.PI / 2, name: 'Chonk', title: 'Professional Chiller', fullName: 'Chonk the Horizontal', model: 'stoner', roles: ['quest'],
    still: true, idle: 'stoner_lie', outfit: 'bandana',
    greet: '...Hey. I am not asleep. I am resting my eyes. From the inside.',
    greetLines: [
      '...Hey. I am not asleep. I am resting my eyes. From the inside.',
      'Do not mind me. I am guarding the ground. Somebody has to.',
      'Squeech says the clouds look like cheese. All of them. Every time.',
      '...Is it still today?',
      'I tried standing up once. It was not for me.',
      'Shhh... listen. The bong is telling a story.',
      'I would give you a quest, man. But then I would have to sit up. Ask Squeech.',
    ] },
  // der Unbekannte (the user's Meshy model, rigged with tools/autorig.py; the names stay German, as the user gave them):
  // an old prince who shut himself away in his Verlies behind a hidden cave in the Forest of Mist. He goes back and
  // forth between his bar and his slot machine and mutters at visitors (world/verlies/unbekannter.js)
  { id: 'unbekannter', world: 'verlies', pos: [-7.25, -1.6], rot: -Math.PI / 2, name: 'Unbekannter', title: 'Old Prince', fullName: 'Der Unbekannte',
    model: 'unbekannter', roles: ['talk'],
    firstGreet: '...A visitor? Here? Nobody finds this place. Hm. Everyone asks where the map is, but nobody asks how the dev is.',
    greet: 'I dedicated my life to this world. And what thanks do I get?',
    greetLines: [
      'I dedicated my life to this world. And what thanks do I get?',
      'Everyone asks where the map is, but nobody asks how the dev is.',
      'I had a kingdom once. Then I had a roadmap. Now I have a bar.',
      'You want advice? Never read the reviews. Especially not the ones in your own head.',
      'Every night I write patch notes for a world that never reads them.',
      'The machine and I have an understanding. It takes, I give. It is the healthiest relationship I have.',
      'Out there they call me nothing at all. In here I am the Unknown. It is a promotion.',
      'Do not tell anyone I am here. Nobody would believe you anyway.',
      'Sometimes I hear them walking past up in the forest. Left, left, right, quest. Never left, left, left.',
    ] },
  // Meister Rattenmensch and Anubis (the user's Meshy models, rigged with tools/autorig.py): dancing on and on on the
  // flat ground west of the foot of Cyclone Hill, off the trail (world/cyclone/layout.js DANCE_FLOOR). groove: the
  // motion-capture dance under their own moves, idle: those moves (entities/npcs.js)
  { id: 'master_ratman', world: 'cyclone', pos: [-48.3, 47.2], rot: 1.45, name: 'Meister Rattenmensch', title: 'Master of the Groove', fullName: 'Meister Rattenmensch',
    model: 'master_ratman', roles: ['talk'], still: true, idle: 'dance_disco', groove: 'mc_Dance_Loop',
    greet: 'Point to the sky. Point to the ground. That, young one, is the whole secret.',
    greetLines: [
      'Point to the sky. Point to the ground. That, young one, is the whole secret.',
      'That machine on the hill hums and hums. I never heard it. I only hear the beat.',
      'Sir Ratman asked me to teach his soldiers how to fight. I taught them this instead. They are much happier.',
      'A master never stops dancing. He only dances slower when nobody is watching.',
      'The rat-folk were born to groove. The hypnosis is just very bad music.',
    ] },
  { id: 'anubis', world: 'cyclone', pos: [-45.6, 44.6], rot: 1.75, name: 'Anubis', title: 'Dancer of the Sands', fullName: 'Anubis',
    model: 'anubis', roles: ['talk'], still: true, idle: 'dance_egypt', groove: 'mc_Dance_Loop',
    greet: 'Left arm up, right arm down. Now switch. You are a natural.',
    greetLines: [
      'Left arm up, right arm down. Now switch. You are a natural.',
      'The sands taught me to dance. The sands are very patient teachers.',
      'Walk like an Egyptian, traveller. Or do not walk at all.',
      'The master points at the sky. I point at the sky AND the ground. Twice the work.',
      'A waterfall, a friend and a beat. What else would a goddess need?',
    ] },
  // Robo, King of Beasts: waits where the forest trail meets Cyclone Hill and hands out the Robo Blades once
  { id: 'robo', world: 'cyclone', pos: [10, 47], rot: -1.18, name: 'Robo', title: 'King of Beasts', model: 'robo', roles: ['quest'],
    greetPose: 'flex', poses: ['lookout', 'stretch', 'flex'], art: '/art/robo.png',
    gift: {
      item: 'robo_blades',
      text: 'So, a cub found its way through the mist. Listen well: the rat-folk of this hill are my subjects too, and something has clouded their minds. They are not your enemy — they are lost. Take my old twin fangs. One burns like the setting sun, one like the deep sea. Use them to bring my people back, not to end them.',
      button: 'Accept the Robo Blades',
      done: 'The Robo Blades are yours now, cub. Two fangs, two hands — strike true, and spare the rat-folk.',
    },
    greet: 'The wind on Cyclone Hill carries many scents. Lately, most of them are fear.',
    greetLines: [
      'The wind on Cyclone Hill carries many scents. Lately, most of them are fear.',
      'I am Robo, King of Beasts. Every creature of this land is under my care — even the stubborn ones.',
      'Climb the hill, cub. Ring by ring, bridge by bridge.',
      'The rat-folk were never this restless. Something up there is pulling their strings.',
      'Sir Ratman talks too much, but his heart is in the right place. Listen to him.',
      'Yuki keeps watch on the summit. If the wind carries news, she hears it first. Tell her Robo sent you.',
    ] },
  // Yuki, the fox of the summit (the user's Fuchs.glb): keeps watch by the wind totem on top of Cyclone Hill, where the
  // rat-men no longer dare to come. Robo sends the hero up to her, she sends them on over the sky bridge; her sisters,
  // the Crimson Foxes of the upper rings, have gone feral on the tower's magic, and the strongest were taken into it
  { id: 'yuki', world: 'cyclone', pos: [-3.2, -35.2], rot: Math.PI, name: 'Yuki', title: 'Keeper of the Winds', fullName: 'Yuki the Fox', model: 'fox', roles: ['quest'],
    greetPose: 'bow', poses: ['lookout', 'stretch'], art: '/art/yuki.png',
    greet: 'The wind up here tells me everything, traveller. Lately it only talks about that tower.',
    greetLines: [
      'The wind up here tells me everything, traveller. Lately it only talks about that tower.',
      'My sisters of the hill have gone wild. Something in the air... violet, sweet and wrong.',
      'Robo sends his cubs up to me once they have climbed far enough. You have climbed far enough.',
      'From here I see the whole hill: the rings, the bridges, the rat-folk — and that machine, humming at the tower\'s gate.',
      'Foxes do not bow to goddesses. That is why she took my sisters instead.',
      'The rat-men will not come up here. Foxfire stings, and they remember it.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'The wind smells clean again. You did that, didn\'t you?',
      'My sisters are finding their way home, one by one. The foxes of this hill will not forget you.',
    ] } },
  // the Goblin King: steps in when the goddess sends a hypnotised horde after the hero at the tower's portal (the scene
  // in world/cyclone/goblinKing.js) and holds the sky bridge ever since, amid a heap of napping rat-men
  { id: 'goblin_king', world: 'cyclone', pos: [70, -40], rot: -Math.PI / 2, name: 'Goblin King', title: 'King of the Goblins', fullName: 'The Goblin King', model: 'goblinking', roles: ['quest'],
    requiresFlag: 'scene:goblin_king', greetPose: 'gk_nod', art: '/art/goblin_king.png',
    greet: 'The horde? Still napping. I checked. Twice.',
    greetLines: [
      'The horde? Still napping. I checked. Twice.',
      'They were fifty. I was one. Unfair. For them.',
      'I wake up at four, knock out rat-men until six, then breakfast. Discipline, hero.',
      'Would I lose? ... Nah. I\'d win.',
      'A king does not count his enemies. He counts the naps he hands out.',
      'Hypnotised or not, they are Sir Ratman\'s people. They get a nap, not a grave.',
      'Stand proud, hero. You are strong. Almost as strong as me.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'You beat the goddess herself? Hm. Not bad. I would have done it faster. Probably.',
      'The rat-men woke up without her whispering. Some of them even said thank you. Weird feeling.',
    ] } },
  // ... and in the tower: once the Iron Warrior has fallen he walks into the Arcane Sanctum (world/isel/goblinKing.js)
  // and stays by the stair up to the throne room, keeping the hero's back free: the quests of his list are handed in
  // to him (the poleaxe for the Iron Warrior), and he teaches every skill, like the Skill Master. logName: how the
  // quest log names him (there is a Goblin King on the sky bridge as well)
  { id: 'goblin_king_tower', world: 'isel', pos: [-49.5, -47.2], rot: -2.2, name: 'Goblin King', title: 'King of the Goblins', fullName: 'The Goblin King',
    logName: 'The Goblin King (Arcane Sanctum)', model: 'goblinking', roles: ['quest', 'skills'], requiresFlag: 'boss:iron', greetPose: 'gk_nod', art: '/art/goblin_king.png',
    greet: 'The iron man is taking a nap. I checked. Twice.',
    firstGreet: 'Go on ahead, hero — I keep your back free. Nothing from these halls follows you up to her throne while a king stands at this stair. And if you want a new trick for her, I can teach you one or two.',
    greetLines: [
      'Go on up, hero. I keep your back free down here. Nothing gets past a king.',
      'The iron man is taking a nap. I checked. Twice.',
      'Nah, I\'d win. ... Fine. You won. This time I will allow it.',
      'The one on the sky bridge? My body double. ... Kidding. I am just very fast.',
      'Her throne room is up those stairs. Knock politely. Then knock harder.',
      'I would come along, but a king guards the door. And this door looks very lonely.',
      'That iron man hit like a mountain. You hit back like two. Respect.',
    ],
    linesIf: { flag: 'prince:freed', lines: [
      'The goddess is gone and the prince is home. Not bad, hero. Not bad at all.',
      'I told everyone on the bridge you did it. Then I told them I helped. Kings may exaggerate.',
    ] } },
];

// ------------------------------------------------------------------ quests
export const QUESTS = {
  q_welcome: {
    name: 'Welcome to Roumen', giver: 'chief', turnin: 'healer', level: 1,
    text: 'The chief wants you to meet Lina the Healer. She will refill your HP and SP stones whenever you need.',
    goal: { type: 'talk', npc: 'healer' },
    reward: { exp: 8, copper: 50, items: [['hp_potion_s', 5]] },
    done: 'So the chief sent you! Nice to meet you. Come see me whenever you need your stones refilled or a potion.',
  },
  q_slimes: {
    name: 'Slime Trouble', giver: 'chief', level: 1, requires: ['q_welcome'],
    text: 'Slimes are bouncing around the western path above town. Take the ramp at the west end of the main street and defeat 5 Slimes.',
    goal: { type: 'kill', target: 'slime', count: 5 },
    reward: { exp: 30, copper: 120, items: [['sword_bronze', 1]] },
  },
  // stable keeper chain: raccoon mount first, then the (faster) donkey
  q_mount_raccoon: {
    name: 'A Raccoon Friend', giver: 'stable', level: 1,
    text: 'A young raccoon keeps getting chased by slimes on the western path above town. Defeat 5 Slimes so it feels safe again — then it will gladly carry you around.',
    goal: { type: 'kill', target: 'slime', count: 5 },
    reward: { exp: 25, copper: 60, items: [['mount_raccoon', 1]] },
  },
  q_mount_donkey: {
    name: 'The Stubborn Donkey', giver: 'stable', level: 2, requires: ['q_mount_raccoon'],
    text: 'Nilo\'s donkey refuses to set a hoof outside while mushrooms stomp around the northern meadows. Defeat 5 Mushrooms and it will be your loyal (and quick) companion.',
    goal: { type: 'kill', target: 'mushroom', count: 5 },
    reward: { exp: 60, copper: 150, items: [['mount_donkey', 1]] },
  },
  q_spores: {
    name: 'A Spore Harvest', giver: 'smith', level: 3,
    text: 'Garrick needs mushroom spores to temper his blades. Bring him 5 Mushroom Spores from the northern meadows.',
    goal: { type: 'collect', item: 'mushroom_spore', count: 5 },
    reward: { exp: 70, copper: 200, items: [['armor_leather', 1]] },
  },
  q_imps: {
    name: 'Imp Menace', giver: 'guard2', level: 5,
    text: 'Imps have been sneaking down the east cliffs near Sand Beach. Beware — when you hit one, its friends come running! Defeat 6 Imps.',
    goal: { type: 'kill', target: 'imp', count: 6 },
    reward: { exp: 220, copper: 500, items: [['sp_potion_m', 5]] },
  },
  q_claws: {
    name: 'Claws for Sale', giver: 'merchant', level: 5,
    text: 'Pim swears imp claws make excellent fishing hooks. Bring him 4 Imp Claws from the eastern loop.',
    goal: { type: 'collect', item: 'imp_claw', count: 4 },
    reward: { exp: 180, copper: 450, items: [['sword_iron', 1]] },
  },
  q_king: {
    name: 'The Slime King', giver: 'chief', level: 8, requires: ['q_slimes'],
    text: 'A giant crowned slime rules the northern meadows above the town. Defeat the Slime King and bring peace to Roumen!',
    goal: { type: 'kill', target: 'kingslime', count: 1 },
    reward: { exp: 900, copper: 3000, items: [['ring_ruby', 1]] },
  },
  // the way on: the portal to Cyclone Hill in the northern meadows (handed in on the other side, to Sir Ratman)
  q_to_cyclone: {
    name: 'The Misty Portal', giver: 'chief', turnin: 'sir_ratman', level: 4, requires: ['q_slimes'],
    text: 'Travellers say the old stone portal in the northern meadows, past the mushrooms, has woken up. Beyond it lies a forest full of mist — and a knight of the rat-folk who asks everyone who comes through for help. Go and find him. Roumen could use a friend on the other side.',
    goal: { type: 'talk', npc: 'sir_ratman' },
    reward: { exp: 90, copper: 250, items: [['return_scroll', 2]] },
    done: 'Oswin of Roumen sent you? Then Roumen has a kind heart. Welcome to the Forest of Mist, friend — I am afraid you come in dark days.',
  },
  // ---- Cyclone Hill and the Tower of Iyzel, stop by stop along the way up. Every quest giver asks for the monsters of
  // the stretch ahead — some of every kind that lives there — and they are handed in at the NEXT one along the way:
  //   Sir Ratman's camp (arrival) -> the Chill Cave next door (Nib's slimes) -> Robo at the foot of the hill (the
  //   forest) -> Yuki on the summit (rings 1 and 2, the Rat Warriors) -> the Goblin King at the tower's portal (ring 3,
  //   the glade, Cumbot; he takes them in at the end of his scene and hands over his list of the tower) -> the Goblin
  //   King in the Arcane Sanctum, who walks in once the Iron Warrior has fallen (the tower; his poleaxe) -> Sir Ratman
  //   (the goddess, the prince). turnin: who takes it (the first one is named in the quest log; the others are there for
  //   heroes who come back later); minLevel: the level to take it (a stop's quests can all be taken at once when the hero
  //   comes by; level = the level of the monsters); done: what the one who takes it says (per NPC).
  // Rewards follow the level plan: a stop's quests together with their kills bring the hero to the level of the next
  // stretch (about 40 % of the experience from quests); the gear is what the hero would not have yet (the Ranger set
  // in the forest, Crimson Plate and the Knight set on the hill, the Goblin King's crown and poleaxe in the tower).
  // reward.weapon: one weapon per weapon class, the one for the class the hero fights with is given (game/quests.js)
  // Sir Ratman's camp in the Forest of Mist
  q_prince: {
    name: 'The Hostage Prince', giver: 'sir_ratman', level: 18, minLevel: 3,
    text: 'My son, Prince Ratman, is Vagel\'s hostage. The Goddess of Greed keeps him in a cage of gold and magic in the Tower of Iyzel, and as long as she holds him, I cannot lift a paw against her. But you can. It is a long climb, friend — through the forest, up the hill, over the sky bridge and into her tower. Face her, and bring my boy home.',
    goal: { type: 'flag', flag: 'prince:freed', label: 'Free Prince Ratman' },
    reward: { exp: 3000, copper: 15000, items: [['hp_potion_l', 5], ['sp_potion_l', 5]] },
  },
  q_mist_slimes: {
    name: 'Bouncy Night Visitors', giver: 'rat_private', turnin: ['squeech', 'chonk', 'rat_private'], level: 3,
    text: 'Little violet slimes keep bouncing into our camp at night, sir! Er — ma\'am! They are very cute. And VERY bouncy. The sergeant says a soldier fears nothing, so I am... strategically asking you. Defeat 5 of the Young Power Slimes round the camp? The two lads in the Chill Cave just east of the trail keep complaining about them too — tell Squeech they are gone. He will not get up, though.',
    goal: { type: 'kill', target: 'power_slimelet', count: 5 },
    reward: { exp: 30, copper: 150, items: [['gloves_leather', 1], ['bread', 5]] },
    done: {
      squeech: 'Nib sent you? The little bouncy dudes are gone? Whoa. They kept eating our cheese, man. Here — we found these in the mist. I think.',
      chonk: '...Slimes gone. Cool. Nib left something for you. It is next to Squeech. No, I will not hand it to you. ...Fine.',
      rat_private: 'They are gone? Really? I mean — of course. I was just about to handle it myself. Strategically.',
    },
  },
  q_mist_rats: {
    name: 'Lost in the Mist', giver: 'sir_ratman', turnin: ['robo', 'sir_ratman'], level: 4,
    text: 'The humming from the hill has reached the forest, friend: my people wander the trees with clouded eyes and swing at anyone who comes near. Knock out 8 Ratmen — a good nap clears the head, nothing more. Then follow the trail north to the foot of Cyclone Hill, where Robo, the King of Beasts, keeps watch. Tell him the forest is quiet again.',
    goal: { type: 'kill', target: 'ratman', count: 8 },
    reward: { exp: 70, copper: 350, items: [['ranger_hood', 1], ['hp_potion_m', 2]] },
    done: {
      robo: 'The old knight sent you? Hm. The forest does smell calmer. You have good paws for a cub. Here — from Sir Ratman, and a little from me.',
      sir_ratman: 'They are sleeping it off? Good. Good! Thank you, friend.',
    },
  },
  q_mist_imps: {
    name: 'Imps in the Mist', giver: 'rat_sergeant', turnin: ['robo', 'rat_sergeant'], level: 5, minLevel: 4,
    text: 'Imps, friend. They came up from the cliffs, and now they nest in the forest and round the foot of the hill — and they never come alone: hit one and its friends come screaming. Defeat 6 Imps between here and the hill. Report to Robo when you reach him; word travels fast between us.',
    goal: { type: 'kill', target: 'imp', count: 6 },
    reward: { exp: 80, copper: 400, items: [['ranger_boots', 1]] },
    done: {
      robo: 'Whisk\'s imps. Yes, I heard them screaming all the way down here. Good hunting, cub. He left these boots for you.',
      rat_sergeant: 'Well fought! That is a soldier\'s work.',
    },
  },
  // the Chill Cave: Squeech has an errand of his own, for the rest of the trail
  q_cave_slimes: {
    name: 'The Wobbly Snack Patrol', giver: 'squeech', turnin: ['robo', 'squeech'], level: 5, minLevel: 3, requires: ['q_mist_slimes'],
    text: 'Okay so, like... more of those little slimes wobble along the trail, man. All the way up to the foot of the hill. And every time one bounces past, I get hungry. Could you defeat 6 of them out there? Then tell Robo — big wolf guy, cannot miss him — that Squeech says hi. Or do not. Whatever feels right.',
    goal: { type: 'kill', target: 'power_slimelet', count: 6 },
    reward: { exp: 60, copper: 300, items: [['ranger_pants', 1], ['sp_potion_m', 2]] },
    done: {
      robo: 'Squeech sent you? That rat has not stood up since the last full moon. ...Still, the trail is clear. Take these — they were left here for "the snack hero". I do not ask.',
      squeech: 'Duuude. The trail is jelly-free. Respect. Here, for the road.',
    },
  },
  // Robo at the foot of the hill: the first two rings and the swordsmen — handed in to Yuki on the summit
  q_diggers: {
    name: 'Diggers of the First Ring', giver: 'robo', turnin: ['yuki', 'robo'], level: 6, minLevel: 6,
    text: 'The first ring of the hill belongs to the diggers, cub — rat-men who tunnel for roots and shiny stones. Now they dig for a tune only they can hear. Knock out 8 Ratman Diggers. Then keep climbing: Yuki, the fox of the summit, sees the whole hill from up there. Tell her Robo sent you.',
    goal: { type: 'kill', target: 'ratman_digger', count: 8 },
    reward: { exp: 150, copper: 900, items: [['ranger_vest', 1], ['hp_potion_m', 3]] },
    done: {
      yuki: 'Robo\'s cub! He said you would come. The diggers are snoring down on the first ring — I can hear it from here. This is from him.',
      robo: 'The diggers are sleeping. Good work, cub. Now climb.',
    },
  },
  q_boars: {
    name: 'Hammers on the Hill', giver: 'robo', turnin: ['yuki', 'robo'], level: 8, minLevel: 6,
    text: 'The Hammer Boars have always been grumpy. Now they are grumpy AND deaf to reason — they smash anything that moves on the first and second ring. Defeat 6 of them. Watch the maul, cub: when it goes up, you go away.',
    goal: { type: 'kill', target: 'hammer_boar', count: 6 },
    reward: { exp: 230, copper: 1300, weapon: { sword: 'greatsword_flame', axe: 'axe_moonreaver' }, items: [['sp_potion_m', 3]] },
    done: {
      yuki: 'The boars! I could hear their mauls from up here. It is so much quieter now. Robo asked me to give you this — a weapon for your hands, he said.',
      robo: 'Six boars, and you are still standing. I am impressed, cub.',
    },
  },
  q_hypno: {
    name: 'Clouded Minds', giver: 'robo', turnin: ['yuki', 'robo'], level: 9, minLevel: 6,
    text: 'On the second ring the humming is louder. The rat-men there do not even blink anymore, and they go for whoever comes near. Knock out 8 Hypnotized Ratmen. Every one you put to sleep is one who will wake up free.',
    goal: { type: 'kill', target: 'ratman_hypno', count: 8 },
    reward: { exp: 280, copper: 1600, items: [['armor_plate', 1]] },
    done: {
      yuki: 'Eight more asleep on the second ring. Their dreams will be their own again. Take this — Robo would want you in proper armour.',
      robo: 'Clouded minds, put to rest. You have a kind strength, cub.',
    },
  },
  q_warriors: {
    name: 'Swords Without a Master', giver: 'robo', turnin: ['yuki', 'robo'], level: 11, minLevel: 6,
    text: 'The Rat Warriors were the finest swordsmen of the rat-folk, cub. Now they guard the upper rings for a tune only they can hear — a pair here and there on the second ring, more on the third, and a whole band of them at the foot of the stairs to the summit. Knock out 8 Rat Warriors on your way up. A good sleep clears the head; nothing more.',
    goal: { type: 'kill', target: 'rat_warrior', count: 8 },
    reward: { exp: 380, copper: 2200, weapon: { sword: 'sword_knight' }, items: [['knight_greaves', 1], ['hp_potion_m', 4]] },
    done: {
      yuki: 'You got past the swordsmen at the stairs. Not many do. Robo would be proud — here, this is from him.',
      robo: 'The Rat Warriors sleep, and not one of them is hurt. That is how a king\'s champion fights.',
    },
  },
  // Yuki on the summit: the third ring on the way back down to the sky bridge, her sisters, the glade and the machine —
  // handed in to the Goblin King, who steps in at the tower's portal once the machine is scrap
  q_frenzy: {
    name: 'The Frenzied Ring', giver: 'yuki', turnin: ['goblin_king', 'yuki'], level: 12, minLevel: 10,
    text: 'The third ring, right below us, is the worst. The rat-men there have heard that tune the longest — they are wild with it, stronger and faster than they have any right to be. The sky bridge starts on that ring, so your way leads through them anyway: knock out 10 Frenzied Ratmen. Whoever holds the bridge by then will know where to find me.',
    goal: { type: 'kill', target: 'ratman_frenzy', count: 10 },
    reward: { exp: 550, copper: 2600, items: [['knight_helm', 1], ['hp_potion_l', 2]] },
    done: {
      goblin_king: 'The fox says the third ring is snoring. Good. She left a helmet for you. I tried it on. It does not fit a king.',
      yuki: 'The frenzied ones are sleeping at last. The whole hill breathes easier.',
    },
  },
  q_foxes: {
    name: 'My Feral Sisters', giver: 'yuki', turnin: ['goblin_king', 'yuki'], level: 12, minLevel: 10,
    text: 'My sisters of the hill — the Crimson Foxes — have breathed the tower\'s violet air too long. They hunt anything that moves on the upper rings, even me; most of them prowl round the head of the sky bridge. Bring 8 of them down, and do not be too gentle: a sound beating clears a fox\'s head better than any charm. They will find their way home when they wake.',
    goal: { type: 'kill', target: 'fox', count: 8 },
    reward: { exp: 550, copper: 2600, items: [['foxfire_earring', 1]] },
    done: {
      goblin_king: 'The fox from the summit said a hero might come by with news of her sisters. She left this for you. I am a king, not a postman. ... But fine.',
      yuki: 'They are coming home, one by one, rubbing their heads. Thank you. Wear this — foxfire never goes out.',
    },
  },
  q_pslimes: {
    name: 'Swollen on Violet', giver: 'yuki', turnin: ['goblin_king', 'yuki'], level: 13, minLevel: 10,
    text: 'Look east, over the chasm: the Windward Glade. The slimes there have been drinking the magic that seeps from the tower until they grew as big as carts and belted themselves in iron. Defeat 8 Power Slimes — mind the body slam — and see what that magic has done to the glade.',
    goal: { type: 'kill', target: 'power_slime', count: 8 },
    reward: { exp: 750, copper: 3400, items: [['knight_boots', 1], ['sp_potion_l', 2]] },
    done: {
      goblin_king: 'Slimes. Big ones. Squished? Good. The fox said to pay you for it, so here. Kings pay their debts. Even other people\'s.',
      yuki: 'The glade will heal, now that they are gone. The wind already smells less sweet.',
    },
  },
  q_cumbot: {
    name: 'The Jolly Machine', giver: 'yuki', turnin: ['goblin_king', 'yuki'], level: 15, minLevel: 10,
    text: 'At the far end of the glade, before the gate of the Tower of Iyzel, stands a jolly-looking machine called Cumbot 9000. Its humming is what clouds the minds of the rat-folk, all over this hill. Shut it down! Beware: it lobs sticky milk bombs, and whoever stands in the path of its cannon stream forgets how to move for a moment.',
    goal: { type: 'kill', target: 'cumbot', count: 1 },
    reward: { exp: 950, copper: 5000, items: [['knight_plate', 1], ['hp_potion_l', 3]] },
    done: {
      goblin_king: 'The jingling machine is scrap. Good. The fox asked me to reward you for it. I said kings do not pay. Then I paid. Do not tell anyone.',
      yuki: 'The humming has stopped. For the first time in months I can hear the wind properly again.',
    },
  },
  // the Goblin King's list: the goddess's servants in her tower, hall by hall, and her champion. He presses it into the
  // hero's hands at the end of his scene (the hero goes straight into the tower); it is handed in to him in the Arcane
  // Sanctum, where he turns up once the Iron Warrior has fallen — or to Sir Ratman, once the prince is home
  q_gk_gilded: {
    name: 'Gold-Drunk Rats', giver: 'goblin_king', turnin: ['goblin_king_tower', 'sir_ratman'], level: 15, minLevel: 13,
    text: 'I keep the horde busy out here. In there, the goddess has rat-men of her own — dipped in her gold until they forgot their own names. They fill the first halls of the tower. Knock out 10 Gilded Ratmen. Gently. More or less. You will find me in there once her champion is down; a king does not miss the good part.',
    goal: { type: 'kill', target: 'gilded_ratman', count: 10 },
    reward: { exp: 600, copper: 4500, items: [['hp_potion_l', 4]] },
    done: {
      goblin_king_tower: 'Ten gilded rats, napping. Clean work.',
      sir_ratman: 'The Goblin King sent word: my gilded people are free of her gold, and not one of them harmed. Thank you, friend.',
    },
  },
  q_shadow_foxes: {
    name: 'Sisters in the Shadow', giver: 'goblin_king', turnin: ['goblin_king_tower', 'yuki', 'sir_ratman'], level: 15, minLevel: 13,
    text: 'The white fox from the summit asked me to pass something on. Foxes, she said — her strongest sisters, taken into that tower and dyed dark in its gloom to hunt for the goddess. Shadow Foxes. They prowl the Entrance Hall and the Clockwork Chamber. Bring down 6 of them; when her spell breaks, they will remember the way to the summit.',
    goal: { type: 'kill', target: 'shadow_fox', count: 6 },
    reward: { exp: 600, copper: 4500, items: [['sp_potion_l', 4], ['hp_potion_l', 2]] },
    done: {
      goblin_king_tower: 'Dark foxes running down the stairs, all shouting about the summit. Your doing? The white fox said you would say yes. Here.',
      yuki: 'My sisters are home, and their fur is turning white again. I will never forget this.',
      sir_ratman: 'Foxes came down past the camp this morning, bright as snow, heading for the summit. Yuki sent word that I should thank you. Consider yourself thanked!',
    },
  },
  q_gk_ghosts: {
    name: 'Wailing in the Halls', giver: 'goblin_king', turnin: ['goblin_king_tower', 'sir_ratman'], level: 15, minLevel: 13,
    text: 'Ghosts. Among the statues in her halls and out on the tower\'s outer stair. I do not do ghosts. Not because I am scared — because you cannot knock out something that is already... you know. They float out of reach and throw wailing skulls, and they fade away when you corner them. Send 6 Wailing Ghosts back to wherever ghosts go.',
    goal: { type: 'kill', target: 'ghost', count: 6 },
    reward: { exp: 650, copper: 5000, items: [['necklace_jade', 1], ['sp_potion_l', 3]] },
    done: {
      goblin_king_tower: 'The wailing has stopped? Good. I was not scared. I was... listening.',
      sir_ratman: 'The tower is quiet at night now, they say. No more wailing. Well done, friend.',
    },
  },
  q_gk_imps: {
    name: 'Imps in the Clockwork', giver: 'goblin_king', turnin: ['goblin_king_tower', 'sir_ratman'], level: 16, minLevel: 13,
    text: 'Imps. Violet ones. They nest in the gears of the tower and on its outer stair, and they never come alone — hit one, and its friends come screaming. Deal with 10 Iyzel Imps. I would, but I am busy standing here being awesome.',
    goal: { type: 'kill', target: 'isel_imp', count: 10 },
    reward: { exp: 650, copper: 5200, items: [['hp_potion_l', 3], ['sp_potion_l', 3]] },
    done: {
      goblin_king_tower: 'No more screaming from the clockwork. Nice.',
      sir_ratman: 'The imps are gone from her tower? Then the way is clearer for everyone. Thank you!',
    },
  },
  q_gk_knights: {
    name: 'The Rat Knights', giver: 'goblin_king', turnin: ['goblin_king_tower', 'sir_ratman'], level: 16, minLevel: 13,
    text: 'The goddess made knights of Sir Ratman\'s best swordsmen, glowing blue with her tower\'s magic, and set them in the Clockwork Chamber and at the door at the top of the outer stair. They are good. I am better. You? Let us find out. Knock out 8 Rat Knights.',
    goal: { type: 'kill', target: 'rat_knight', count: 8 },
    reward: { exp: 850, copper: 7000, items: [['goblin_crown', 1], ['hp_potion_l', 3]] },
    done: {
      goblin_king_tower: 'Eight knights, asleep. Here, a spare crown. I always carry two.',
      sir_ratman: 'My best swordsmen, free and unharmed... I owe you more than I can say. The Goblin King left this for you — a crown, of all things.',
    },
  },
  q_gk_iron: {
    name: 'The Iron Door', giver: 'goblin_king', turnin: ['goblin_king_tower', 'sir_ratman'], level: 17, minLevel: 13,
    text: 'Behind those knights, in her Arcane Sanctum, waits the goddess\'s champion: the Iron Warrior. Fists like anvils, armour like a fortress, and he only gets angrier when he is losing. Nobody reaches her throne past him. Well — I would. But it is your turn. Defeat the Iron Warrior, and I will come and see for myself. I might even bring you something heavy.',
    goal: { type: 'kill', target: 'iron_warrior', count: 1 },
    reward: { exp: 1200, copper: 10000, items: [['goblin_poleaxe', 1], ['hp_potion_l', 5], ['sp_potion_l', 3]] },
    done: {
      goblin_king_tower: 'You beat the iron man? ... Respect. Almost as good as me. Here — my old poleaxe, from back when I was a giant. Long story. Two hands, and swing from the hips.',
      sir_ratman: 'The goddess\'s own champion! The Goblin King told me all about it. Twice. Loudly. He left his old poleaxe for you — he says it is "a bit heavy for normal people".',
    },
  },
};

export const STARTING = {
  money: 180,
  stones: { hp: 15, sp: 7 },
  stoneMax: (lv) => ({ hp: 15 + lv * 2, sp: 7 + lv }),
  stonePrice: { hp: 4, sp: 6 },
  inventory: [['hp_potion_s', 10], ['sp_potion_s', 5], ['bread', 3], ['return_scroll', 1]],
  equipment: { weapon: 'sword_wood', armor: 'armor_cloth' },
};
