// Player controller: movement (click-to-move + WASD), combat, skills, inventory, progression
import * as THREE from 'three';
import { createFighter } from './fighter.js';
import { Trail } from './effects.js';
import { dualBladesReady, attachDualBlades, bladeTime, buildBattleAxe } from './weapons.js';
import { createMount, MOUNTS } from './mounts.js';
import { mocapReady, getMocap } from './mocap.js';
import { CLIPS } from './anim.js';
import { applyOutfit } from './outfit.js';

const OUTFIT_SLOTS = ['armor', 'pants', 'boots', 'gloves'];
import { G } from '../game/game.js';
import { clamp, dampAngle, angleDiff, lerp } from '../core/utils.js';
import {
  EXP_TABLE, MAX_LEVEL, FIGHTER_BASE, FIGHTER_GROWTH, STAT_NAMES, derivedStats, SKILLS, ITEMS, STARTING, EQUIP_SLOTS,
  SETS, setEffects,
} from '../game/data.js';
import { TOWN } from '../world/layout.js';
import { saveSlot, tintOf } from '../game/saves.js';

const RUN_SPEED = 6.2, WALK_SPEED = 2.4, GCD = 0.6;
// ground movement has a little momentum (m/s²): a quick push-off, a short run-out when the keys are released, a
// firm stop for attacks; the hero faces its motion and only pivots on the spot when (nearly) standing
const ACCEL = 34, BRAKE = 25, BRAKE_HARD = 80, PIVOT_SPEED = 1.2;
const DEBUFFS = ['slowed', 'hypnotized', 'stunned'];
const INV_SIZE = 120; // 5 pages x 24 (the inventory window scrolls through them)
// dual-blade techniques: the colours of poison and of the shadows (Shadow Step, Vanish)
const VENOM = new THREE.Color('#7dff4a'), SHADOW = new THREE.Color('#3a2a58'), SHADOW_HI = new THREE.Color('#8a6ac8');

export class Player {
  constructor(name = 'Ryou', look = {}, slot = 0) {
    const f = createFighter(tintOf(look));
    this.rig = f.rig; this.anim = f.anim; this.root = f.root;
    // skinned hero: stand / walk / run / jump with the motion-capture clips
    if (mocapReady() && this.rig.legGeo) this.anim.useMocap(getMocap());
    this.name = name;
    this.look = { hair: look.hair || null, outfit: look.outfit || null };
    this.slot = slot;          // character-select seat this hero is saved in
    this.title = 'Novice';
    this.isPlayer = true;
    this.radius = 0.4;
    this.height = 1.85;
    this.pos = new THREE.Vector3(TOWN.spawn.x, 0, TOWN.spawn.z);
    this.rotY = -0.52;         // new characters face the fountain & market
    this.velY = 0; this.airborne = false; this.jumpY = 0;
    this.vel = { x: 0, z: 0 };  // ground velocity (m/s)
    this.level = 1; this.exp = 0; this.statPoints = 1;
    this.alloc = { str: 0, end: 0, dex: 0, int: 0, spr: 0 };
    this.money = STARTING.money;
    this.stones = { ...STARTING.stones };
    this.inventory = new Array(INV_SIZE).fill(null);
    this.equipment = {};
    this.learned = new Set(['attack', 'pickup', 'sit']);
    this.skillbar = new Array(24).fill(null);
    this.skillbar[0] = { type: 'skill', id: 'attack' };
    this.skillbar[1] = { type: 'skill', id: 'pickup' };
    this.skillbar[9] = { type: 'skill', id: 'sit' };
    this.skillbar[10] = { type: 'item', id: 'hp_potion_s' };
    this.skillbar[11] = { type: 'item', id: 'sp_potion_s' };
    this.cooldowns = {};
    this.gcd = 0;
    this.buffs = [];
    this.target = null;
    this.autoAttack = false;
    this.path = null;
    this.running = true;
    this.state = 'idle';
    this.dead = false;
    this.comboIdx = 0;
    this.attackTimer = 0;
    this.pending = null;       // pending skill / interaction to perform when in range
    this.inCombatT = 0;
    this.regenT = 0;
    this.sitting = false;
    this.pathTimer = 0;
    this._fwd = new THREE.Vector3();
    this.trail = null;
    this.trailL = null;        // off-hand trail (dual blades)
    this.dual = null;          // { right, left } blade meshes once dual blades were equipped
    this.axe = null;           // the two-handed axe model while an axe is equipped
    this.flags = {};           // one-time story flags, e.g. 'gift:robo'
    this.mount = null;         // { kind, model } while riding
    this.stuckT = 0;
    for (const [id, n] of STARTING.inventory) this.addItem(id, n, true);
    for (const [slot, id] of Object.entries(STARTING.equipment)) this.equipment[slot] = id;
    this.setFx = setEffects(this.equipment);
    this.stats = derivedStats(this);
    this.hp = this.stats.maxHp; this.sp = this.stats.maxSp;
  }

  attach(scene) {
    scene.add(this.root);
    this.trail = new Trail(scene, '#fff4c8', 16);
    this.trailL = new Trail(scene, '#2a7bff', 16);
    this.applyWeaponLook();
    this.applyOutfit();
  }
  // equipped armour shows on the hero (see outfit.js)
  applyOutfit() { applyOutfit(this.rig, this.equipment, tintOf(this.look)); }
  isDual() { return ITEMS[this.equipment.weapon]?.weaponClass === 'dual'; }
  isAxe() { return ITEMS[this.equipment.weapon]?.weaponClass === 'axe'; }
  // the weapon a skill needs (SKILLS[id].weapon): 'dual' = a pair of dual blades, 'sword' = anything else (a sword or
  // a two-handed axe)
  weaponKind() { return this.isDual() ? 'dual' : 'sword'; }
  canUseWith(sk) { return !sk.weapon || sk.weapon === this.weaponKind(); }

  // ---------------------------------------------------------------- stats
  baseStats() {
    const s = {};
    for (const k of Object.keys(FIGHTER_BASE)) s[k] = Math.floor(FIGHTER_BASE[k] + FIGHTER_GROWTH[k] * (this.level - 1)) + this.alloc[k];
    return s;
  }
  equipStats() {
    const o = { atkMin: 1, atkMax: 2, def: 0, mdef: 0, hp: 0, sp: 0, str: 0, end: 0, dex: 0, int: 0, spr: 0 };
    for (const slot of EQUIP_SLOTS) {
      const id = this.equipment[slot];
      if (!id) continue;
      const it = ITEMS[id];
      if (it.atk) { o.atkMin = it.atk[0]; o.atkMax = it.atk[1]; }
      o.def += it.def || 0; o.hp += it.hp || 0; o.sp += it.sp || 0;
      for (const k of ['str', 'end', 'dex', 'int', 'spr']) o[k] += it[k] || 0;
    }
    return o;
  }
  totalStats() {
    const b = this.baseStats(), e = this.equipStats();
    return { str: b.str + e.str, end: b.end + e.end, dex: b.dex + e.dex, int: b.int + e.int, spr: b.spr + e.spr };
  }
  recalc() {
    const prevMax = this.stats ? this.stats.maxHp : 0;
    this.setFx = setEffects(this.equipment);
    this.syncSetBuffs();
    this.stats = derivedStats(this);
    for (const b of this.buffs) {
      if (b.data.def) this.stats.def = Math.round(this.stats.def * (1 + b.data.def));
      if (b.data.eva) this.stats.evasion += b.data.eva;
      if (b.data.crit) this.stats.crit = Math.min(0.6, this.stats.crit + b.data.crit);
    }
    this.hp = Math.min(this.hp, this.stats.maxHp);
    this.sp = Math.min(this.sp, this.stats.maxSp);
    G.emit('stats');
  }
  dmgMult() { let m = 1; for (const b of this.buffs) if (b.data.dmg) m += b.data.dmg; return m; }
  // what a skill costs and how long it recharges, with the worn sets' savings (the Hiebset)
  skillCost(sk) { return Math.max(0, Math.round((sk.sp || 0) * (1 - this.setFx.spCost))); }
  skillCd(sk) { return (sk.cd || 0) * (1 - this.setFx.cdCut); }
  // share of incoming damage that still lands (buffs with `ward` shield part of every blow)
  wardMult() { let m = 1; for (const b of this.buffs) if (b.data.ward) m *= 1 - b.data.ward; return m; }
  allocate(stat) {
    if (this.statPoints <= 0) return;
    this.statPoints--; this.alloc[stat]++;
    this.recalc();
    G.audio.play('click');
  }

  // ---------------------------------------------------------------- inventory
  addItem(id, n = 1, silent = false) {
    const it = ITEMS[id];
    if (!it) return n;
    const stack = it.stack || 1;
    for (let i = 0; i < INV_SIZE && n > 0; i++) {
      const s = this.inventory[i];
      if (s && s.id === id && s.n < stack) { const add = Math.min(n, stack - s.n); s.n += add; n -= add; }
    }
    for (let i = 0; i < INV_SIZE && n > 0; i++) {
      if (!this.inventory[i]) { const add = Math.min(n, stack); this.inventory[i] = { id, n: add }; n -= add; }
    }
    // a new mount goes straight onto the first free skill bar slot
    if (it.type === 'mount' && !silent && !this.skillbar.some((e) => e && e.type === 'item' && e.id === id)) {
      const free = this.skillbar.findIndex((e, i) => !e && i < 12);
      if (free >= 0) this.skillbar[free] = { type: 'item', id };
    }
    if (!silent) G.emit('inventory');
    if (n > 0 && !silent) G.msg('Your inventory is full.', 'warn');
    return n;
  }
  countItem(id) { return this.inventory.reduce((a, s) => a + (s && s.id === id ? s.n : 0), 0); }
  removeItem(id, n = 1) {
    for (let i = INV_SIZE - 1; i >= 0 && n > 0; i--) {
      const s = this.inventory[i];
      if (s && s.id === id) { const r = Math.min(n, s.n); s.n -= r; n -= r; if (s.n <= 0) this.inventory[i] = null; }
    }
    G.emit('inventory');
    return n === 0;
  }
  freeSlots() { return this.inventory.filter((s) => !s).length; }
  useInventorySlot(i) {
    const s = this.inventory[i];
    if (!s) return;
    const it = ITEMS[s.id];
    if (it.type === 'consumable' || it.type === 'mount') this.useItem(s.id);
    else if (['weapon', 'armor', 'helm', 'pants', 'boots', 'gloves', 'ring', 'necklace', 'earring'].includes(it.type)) this.equipFromSlot(i);
  }
  equipFromSlot(i) {
    const s = this.inventory[i];
    if (!s) return;
    const it = ITEMS[s.id];
    const slot = it.type;
    if ((it.lv || 1) > this.level && !this.cheat) { G.msg(`You need to be level ${it.lv} to equip ${it.name}.`, 'warn'); G.audio.play('error'); return; }
    const prev = this.equipment[slot];
    this.equipment[slot] = s.id;
    this.inventory[i] = prev ? { id: prev, n: 1 } : null;
    this.recalc();
    if (slot === 'weapon') { this.applyWeaponLook(); if (this.mount) this.setWeaponsHidden(true); }
    if (OUTFIT_SLOTS.includes(slot)) this.applyOutfit();
    G.audio.play('pickup');
    G.msg(`Equipped ${it.name}.`);
    G.emit('inventory');
    this.save();
  }
  unequip(slot) {
    const id = this.equipment[slot];
    if (!id) return;
    if (this.freeSlots() === 0) { G.msg('Your inventory is full.', 'warn'); return; }
    delete this.equipment[slot];
    this.addItem(id, 1);
    this.recalc();
    if (slot === 'weapon') { this.applyWeaponLook(); if (this.mount) this.setWeaponsHidden(true); }
    if (OUTFIT_SLOTS.includes(slot)) this.applyOutfit();
    G.emit('inventory');
  }
  // the hands closed round what they hold (skinned rigs; the left fist on a two-handed axe follows its grip by itself)
  fists(r, l) { if (this.rig.setGrip) { this.rig.setGrip('R', r); this.rig.setGrip('L', l); } }
  applyWeaponLook() {
    const it = ITEMS[this.equipment.weapon];
    const w = this.rig.weapon;
    this.fists(it ? 1 : 0, it && it.weaponClass === 'dual' ? 1 : 0);
    // two-handed axe: the axe in the right fist, the left fist on its shaft (IK), own stance / run / combo
    if (this.axe && (!it || it.weaponClass !== 'axe' || this.axeId !== this.equipment.weapon)) {
      this.axe.removeFromParent();
      this.axe = null;
      if (this.rig.setTwoHand) this.rig.setTwoHand(null);
    }
    if (it && it.weaponClass === 'axe') {
      if (!this.axe && this.rig.weaponHolder) {
        this.axe = buildBattleAxe(it.look);
        this.axeId = this.equipment.weapon;
        this.rig.weaponHolder.add(this.axe);
      }
      if (this.axe) { this.axe.visible = true; if (this.rig.setTwoHand) this.rig.setTwoHand(this.axe.userData.gripL); }
      if (w) w.visible = false;
      if (this.dual) this.dual.right.visible = this.dual.left.visible = false;
      this.anim.setStyle('axe');
      this.comboIdx = 0;
      if (this.trail) this.trail.setColor(it.look.trail || '#eef6ff');
      return;
    }
    // dual blades: one glowing blade per fist, own stance / run cycle / combo
    if (it && it.weaponClass === 'dual') {
      // a different pair was equipped: swap the blade models
      const wid = this.equipment.weapon;
      if (this.dual && this.dualId !== wid) { this.dual.right.removeFromParent(); this.dual.left.removeFromParent(); this.dual = null; }
      if (!this.dual && dualBladesReady(it.look.model || 'robosword')) { this.dual = attachDualBlades(this.rig, it.look); this.dualId = wid; }
      if (this.dual) this.dual.right.visible = this.dual.left.visible = true;
      if (w) w.visible = false;
      this.anim.setStyle('dual');
      this.comboIdx = 0;
      if (this.trail) this.trail.setColor(it.look.glowR);
      if (this.trailL) this.trailL.setColor(it.look.glowL);
      return;
    }
    if (this.dual) this.dual.right.visible = this.dual.left.visible = false;
    this.anim.setStyle('sword');
    if (!w) return;
    w.visible = !!it;
    if (!it) return;
    const look = it.look || {};
    const wid = this.equipment.weapon;
    const scale = wid === 'greatsword_flame' ? 1.15 : 1;
    w.scale.set(scale, scale, scale);
    w.traverse((o) => {
      if (!o.isMesh) return;
      if (o.material === this.rig.mats.steel || o.material === this._bladeMat) {
        if (!this._bladeMat) { this._bladeMat = o.material.clone(); }
        o.material = this._bladeMat;
      }
      if (o.material.emissive && o.material.emissiveIntensity > 1) o.visible = !!look.rune;
      if (o.material.emissive && o.material.emissiveIntensity > 1 && look.rune) { o.material.color.set(look.rune); o.material.emissive.set(look.rune); }
    });
    if (this._bladeMat) {
      this._bladeMat.color.set(look.blade || '#d9e0ea');
      this._bladeMat.metalness = wid === 'sword_wood' ? 0 : 0.95;
      this._bladeMat.roughness = wid === 'sword_wood' ? 0.8 : 0.22;
    }
    if (this.trail) this.trail.setColor(look.rune || '#fff4c8');
  }

  // ---------------------------------------------------------------- consumables
  useItem(id) {
    const it = ITEMS[id];
    if (!it || this.dead) return;
    if (this.countItem(id) <= 0) { G.msg(`You have no ${it.name}.`, 'warn'); G.audio.play('error'); return; }
    if (it.type === 'mount') { this.toggleMount(it.mount); return; }     // mount items are not used up
    const cdKey = 'item:' + (it.heal ? 'hp' : it.mana ? 'sp' : id);
    if (this.cooldowns[cdKey] > 0) { G.msg('That item is not ready yet.', 'warn'); return; }
    if (it.heal) { if (this.hp >= this.stats.maxHp) { G.msg('Your HP is already full.', 'warn'); return; } this.heal(it.heal); G.audio.play('potion'); }
    if (it.mana) { if (this.sp >= this.stats.maxSp) { G.msg('Your SP is already full.', 'warn'); return; } this.restoreSp(it.mana); G.audio.play('potion'); }
    if (it.regen) this.addBuff('well_fed', it.regenDur, { regenFlat: it.regen / it.regenDur });
    if (it.recall) { this.recall(); }
    this.cooldowns[cdKey] = it.cd || 1;
    this.cooldowns['item:' + id] = it.cd || 1;
    this.removeItem(id, 1);
  }
  useStone(kind) {
    if (this.dead || this.isStunned()) return;
    if (this.stones[kind] <= 0) { G.msg(`You have no ${kind.toUpperCase()} stones left. Visit the Healer in town.`, 'warn'); G.audio.play('error'); return; }
    const key = 'stone:' + kind;
    if (this.cooldowns[key] > 0) return;
    if (kind === 'hp') { if (this.hp >= this.stats.maxHp) return; this.heal(Math.round(this.stats.maxHp * 0.35 + 10)); }
    else { if (this.sp >= this.stats.maxSp) return; this.restoreSp(Math.round(this.stats.maxSp * 0.4 + 4)); }
    this.stones[kind]--;
    this.cooldowns[key] = 3;
    G.audio.play('potion');
    G.emit('stats');
  }
  heal(n) {
    const before = this.hp;
    this.hp = Math.min(this.stats.maxHp, this.hp + n);
    const d = Math.round(this.hp - before);
    if (d > 0) { G.fx.text(this.headPos(), '+' + d, 'heal'); G.fx.healSparkle(this.pos); }
  }
  restoreSp(n) {
    const before = this.sp;
    this.sp = Math.min(this.stats.maxSp, this.sp + n);
    const d = Math.round(this.sp - before);
    if (d > 0) { G.fx.text(this.headPos(), '+' + d, 'sp'); G.fx.healSparkle(this.pos, '#7fc8ff'); }
  }
  recall() {
    this.stopActions();
    G.fx.pillar(this.pos.clone(), '#8fd8ff', 1.2, 0.8, 6);
    G.audio.play('teleport');
    if (G.world && G.world.id !== 'roumen' && G.travel) { G.travel('roumen', { at: { x: TOWN.spawn.x, z: TOWN.spawn.z } }); return; }
    setTimeout(() => {
      this.teleport(TOWN.spawn.x, TOWN.spawn.z);
      G.fx.pillar(this.pos.clone(), '#8fd8ff', 1.2, 0.8, 6);
    }, 600);
  }
  teleport(x, z) {
    this.pos.set(x, G.terrain.groundAt(x, z), z);
    this.path = null;
    this.vel.x = this.vel.z = 0;
    G.cam.snap(this.pos);
  }

  // ---------------------------------------------------------------- mounts
  // summon / dismiss a mount (like in Fiesta: the summoning item stays in the bag; attacking dismounts)
  toggleMount(kind) {
    if (this.dead) return;
    if (this.mount) { const same = this.mount.kind === kind; this.dismount(); if (same) return; }
    if (this.inCombatT > 0) { G.msg('You cannot summon a mount during combat.', 'warn'); G.audio.play('error'); return; }
    if (this.airborne || this.inHouse) return;
    this.standUp();
    this.autoAttack = false; this.pending = null;
    const model = createMount(kind);
    model.root.position.copy(this.pos);
    model.root.rotation.y = this.rotY;
    this.root.parent.add(model.root);
    this.mount = { kind, model };
    this.anim.rideTarget = 1;
    this.anim.ride = 1;
    this.anim.stop();
    this.setWeaponsHidden(true);
    const at = this.pos.clone().add(new THREE.Vector3(0, 0.7, 0));
    G.fx.poof(at, '#fff6e0', 26);
    G.fx.ring(this.pos.clone(), { color: '#ffe39a', from: 0.4, to: 2.8, life: 0.55 });
    G.audio.play('buff');
    G.msg(`You summon your ${MOUNTS[kind].name}. (Use it again to dismount.)`);
    G.emit('mount');
  }
  dismount(quiet = false) {
    if (!this.mount) return;
    const m = this.mount.model;
    if (m.root.parent) m.root.parent.remove(m.root);
    m.root.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    this.mount = null;
    this.anim.rideTarget = 0;
    this.anim.ride = 0;
    this.root.rotation.x = 0;
    this.setWeaponsHidden(false);
    if (!quiet) {
      G.fx.poof(this.pos.clone().add(new THREE.Vector3(0, 0.7, 0)), '#fff6e0', 20);
      G.audio.play('close');
    }
    G.emit('mount');
  }
  setWeaponsHidden(hide) {
    if (!hide) { this.applyWeaponLook(); return; }
    if (this.rig.weapon) this.rig.weapon.visible = false;
    if (this.dual) this.dual.right.visible = this.dual.left.visible = false;
    if (this.axe) { this.axe.visible = false; if (this.rig.setTwoHand) this.rig.setTwoHand(null); }
    this.fists(0, 0);
  }
  moveSpeed() {
    if (this.mount) return this.running ? MOUNTS[this.mount.kind].speed : WALK_SPEED * 1.4;
    let k = 1;
    for (const b of this.buffs) if (b.data.speed) k += b.data.speed;
    return (this.running ? RUN_SPEED : WALK_SPEED) * k;
  }

  // ---------------------------------------------------------------- raccoon cheat (blue raccoon in the menu bar)
  // on: invulnerable, monsters ignore you, every hit knocks out, the Raccoon Stash in the inventory hands out any
  // item. Off: all of that is gone again, only the items taken from the stash stay.
  get cheat() { return !!this.flags.cheat; }
  setCheat(on) {
    this.flags.cheat = !!on;
    if (on) {
      for (const m of G.monsters.list) {
        if (m.isBoss && m.engaged) m.reset(false);
        else if (m.target === this) { m.target = null; m.state = 'return'; }
      }
      this.stunT = 0;
      if (this.spiral) this.spiral.removeFromParent();
      this.buffs = this.buffs.filter((b) => !DEBUFFS.includes(b.id));
      this.recalc();
      G.fx.pillar(this.pos.clone(), '#5ab4ff', 1.4, 0.8, 7);
      G.audio.play('buff');
      G.msg('Raccoon cheat ON: invulnerable, no monster aggro, one-hit knockouts, gear of any level. Take any item from the Raccoon Stash in your inventory.', 'skill');
    } else {
      G.audio.play('close');
      G.msg('Raccoon cheat OFF. The items you took stay in your bag.', 'skill');
    }
    G.emit('cheat', !!on);
    G.emit('buffs');
    G.emit('inventory');
    this.save();
  }

  // ---------------------------------------------------------------- buffs
  addBuff(id, dur, data = {}) {
    if (this.cheat && DEBUFFS.includes(id)) return;
    const ex = this.buffs.find((b) => b.id === id);
    if (ex) { ex.t = dur; ex.dur = dur; ex.data = data; }
    else this.buffs.push({ id, t: dur, dur, data });
    this.recalc();
    G.emit('buffs');
  }

  // ---------------------------------------------------------------- progression
  gainExp(n) {
    if (this.level >= MAX_LEVEL) return;
    this.exp += n;
    G.msg(`Obtained ${n} Exp.`, 'exp');
    while (this.level < MAX_LEVEL && this.exp >= EXP_TABLE[this.level]) {
      this.exp -= EXP_TABLE[this.level];
      this.levelUp();
    }
    G.emit('stats');
  }
  levelUp() {
    const before = this.baseStats();
    this.level++;
    this.statPoints++;
    const after = this.baseStats();
    this.recalc();
    this.hp = this.stats.maxHp; this.sp = this.stats.maxSp;
    const sm = STARTING.stoneMax(this.level);
    G.fx.pillar(this.pos.clone(), '#ffe45a', 2.4, 0.9, 10);
    G.fx.text(this.headPos().add(new THREE.Vector3(0, 0.6, 0)), 'LEVEL UP!', 'levelup');
    G.audio.play('levelup');
    if (!this.anim.busy && !this.sitting) this.anim.play('levelup');
    G.msg(`Congratulations! You have reached level ${this.level}.`, 'level');
    for (const k of Object.keys(before)) if (after[k] > before[k]) G.msg(`${STAT_NAMES[k]} increased by ${after[k] - before[k]}.`, 'stat');
    G.msg(`HP increased. SP increased. Stone capacity: ${sm.hp} / ${sm.sp}.`, 'stat');
    if (this.level >= 5) this.title = 'Apprentice';
    if (this.level >= 10) this.title = 'Brave';
    const newSkills = Object.entries(SKILLS).filter(([, s]) => s.level === this.level && s.cost);
    for (const [, s] of newSkills) G.msg(`New skill available at the Skill Master: ${s.name}.`, 'quest');
    G.emit('levelup', this.level);
    this.save();
  }

  // ---------------------------------------------------------------- combat
  headPos() {
    const lift = this.mount ? this.root.position.y - this.pos.y : 0;     // riding raises the head
    return new THREE.Vector3(this.pos.x, this.pos.y + this.height + 0.1 + lift, this.pos.z);
  }
  get groundY() { return this.pos.y; }

  setTarget(t) {
    if (this.target === t) return;
    this.target = t;
    if (!t) this.autoAttack = false;
    G.fx.showTarget(t, t && t.isNpc);
    G.emit('target', t);
  }
  attackTarget(t) {
    if (!t || t.dead) return;
    this.setTarget(t);
    this.autoAttack = true;
    this.pending = null;
    this.standUp();
    if (this.mount) this.dismount();
  }
  stopActions() {
    this.autoAttack = false; this.pending = null; this.path = null;
  }
  standUp() {
    if (this.sitting) { this.sitting = false; this.anim.sitTarget = 0; G.emit('buffs'); }
  }
  toggleSit() {
    if (this.dead) return;
    if (this.sitting) { this.standUp(); return; }
    if (this.anim.busy || this.airborne) return;
    if (this.mount) this.dismount();
    this.stopActions();
    this.sitting = true;
    this.anim.sitTarget = 1;
    G.emit('buffs');
  }

  meleeRange(t) { return this.radius + (t.radius || 0.5) + (this.isAxe() ? 1.5 : 1.25); }   // (the axe's long reach)

  // use a skillbar entry
  useSlot(entry) {
    if (!entry || this.dead) return;
    if (this.isStunned()) { G.msg('You cannot act right now!', 'warn'); return; }
    if (entry.type === 'item') { this.useItem(entry.id); return; }
    this.useSkill(entry.id);
  }

  useSkill(id) {
    const sk = SKILLS[id];
    if (!sk || this.dead) return;
    if (!this.learned.has(id)) { G.msg('You have not learned that skill.', 'warn'); return; }
    if (id === 'attack') {
      const t = this.target && !this.target.isNpc && !this.target.dead ? this.target : G.monsters.nearestTarget(this.pos, 12);
      if (!t) { G.msg('There is no target.', 'warn'); return; }
      this.attackTarget(t);
      return;
    }
    if (id === 'pickup') { G.loot.pickupNearest(this); return; }
    if (id === 'sit') { this.toggleSit(); return; }
    if (!this.canUseWith(sk)) { G.msg(`${sk.name} needs ${sk.weapon === 'dual' ? 'a pair of dual blades' : 'a sword or an axe'}.`, 'warn'); G.audio.play('error'); return; }
    if ((this.cooldowns[id] || 0) > 0) { G.msg(`${sk.name} is not ready yet.`, 'warn'); G.audio.play('error'); return; }
    if (this.sp < this.skillCost(sk)) { G.msg('Not enough SP.', 'warn'); G.audio.play('error'); return; }
    this.standUp();
    if (this.mount) this.dismount();
    if (sk.kind === 'melee') {
      let t = this.target && !this.target.isNpc && !this.target.dead ? this.target : null;
      if (!t) t = G.monsters.nearestTarget(this.pos, sk.dash ? sk.range + 2 : 8);
      if (!t) { G.msg('There is no target.', 'warn'); G.audio.play('error'); return; }
      this.setTarget(t);
      this.autoAttack = true;
      this.pending = { kind: 'skill', id };
      return;
    }
    // self / aoe / buff skills cast immediately
    this.pending = { kind: 'skill', id };
  }

  castSkill(id) {
    const sk = SKILLS[id];
    if (this.anim.busy || this.gcd > 0) return false;
    // (the weapon may have been changed while the hero walked up to the target)
    if ((this.cooldowns[id] || 0) > 0 || this.sp < this.skillCost(sk) || !this.canUseWith(sk)) { this.pending = null; return false; }
    this.sp -= this.skillCost(sk);
    this.cooldowns[id] = this.skillCd(sk);
    this.gcd = GCD;
    this.inCombatT = 6;
    this.anim.battleTarget = 1;
    const t = this.target;
    // Shadow Step: out of a puff of shadow and into one behind the target, before the stab
    if (t && !t.dead && sk.dash === 'behind') this.stepBehind(t);
    if (t && sk.kind === 'melee') this.faceTowards(t.pos, true);
    G.audio.play(sk.kind === 'buff' ? 'buff' : sk.kind === 'stealth' ? 'stealth' : id === 'provoke' ? 'shout' : 'swingBig');
    if (sk.kind === 'buff') G.fx.aura(this, sk.fx === 'buff_blue' ? '#6fb8ff' : sk.fx === 'buff_green' ? '#7dff8a' : sk.fx === 'buff_wind' ? '#a8ffe8' : '#ff5a4a', 1.2);
    let hitCount = 0;
    this.anim.play(sk.anim, {
      onEvent: (ev) => {
        if (ev !== 'hit') return;
        hitCount++;
        this.applySkill(id, sk, t, hitCount);
      },
    });
    this.swingColor = sk.fx === 'slash_orange' ? '#ffb055' : sk.fx === 'slash_red' ? '#ff5a4a' : sk.fx === 'slash_gold' ? '#ffe070' : sk.fx === 'whirl' ? '#bfe6ff' : null;
    this.pending = null;
    G.emit('stats');
    return true;
  }

  applySkill(id, sk, t, hitCount) {
    const fwd = new THREE.Vector3(Math.sin(this.rotY), 0, Math.cos(this.rotY));
    if (sk.kind === 'buff') {
      this.addBuff(sk.buff.id, sk.buff.dur * (1 + this.setFx.buffDur), sk.buff);
      G.msg(`${sk.name} activated.`, 'skill');
      if (sk.fx === 'buff_wind') G.fx.whirl(this.pos, '#b8ffe8');
      return;
    }
    if (sk.kind === 'stealth') { this.enterStealth(sk.dur); return; }
    if (id === 'provoke') {
      G.fx.warCry(this.pos);
      G.cam.addShake(0.4);
      for (const m of G.monsters.inRadius(this.pos, sk.aoe)) m.taunt(this);
      return;
    }
    if (sk.kind === 'aoe_self') {
      G.fx.whirl(this.pos, sk.fx === 'storm' ? this.bladeColor(hitCount % 2 ? 'R' : 'L') : undefined);
      for (const m of G.monsters.inRadius(this.pos, sk.aoe)) this.dealDamage(m, sk);
      return;
    }
    if (!t || t.dead) return;
    if (sk.aoe) {
      const c = t.pos.clone();
      G.fx.shockwave(new THREE.Vector3(c.x, t.groundY, c.z));
      G.cam.addShake(0.7);
      G.audio.play('stomp');
      for (const m of G.monsters.inRadius(c, sk.aoe)) {
        this.dealDamage(m, sk);
        if (sk.debuff && !m.dead) m.addDebuff(sk.debuff.id, sk.debuff.dur, sk.debuff);
      }
      return;
    }
    const pos = this.pos.clone().addScaledVector(fwd, 1.2); pos.y += 1;
    if (sk.fx && sk.fx.startsWith('slash')) G.fx.slashArc(pos, this.rotY, this.swingColor || '#ffd27a', 3.2, id === 'armor_break' ? 1.2 : 0);
    else if (sk.weapon === 'dual') this.dualSkillFx(sk, pos, hitCount);
    // (a sure critical: every blow of the skill, or its last one)
    const last = hitCount >= (sk.hits || 1);
    const hit = this.dealDamage(t, sk, 1, { crit: !!sk.critBonus || (!!sk.lastCrit && last) });
    if (hit && sk.debuff && !t.dead) {
      t.addDebuff(sk.debuff.id, sk.debuff.dur, sk.debuff);
      if (sk.debuff.id === 'stun') G.msg(`${t.name} is stunned!`, 'skill');
    }
    // poison / bleeding: once per use, as strong as the hero's attack
    if (hit && sk.dot && hitCount === 1 && !t.dead) {
      const st = this.stats;
      t.addDebuff(sk.dot.id, sk.dot.dur, { dps: ((st.atkMin + st.atkMax) / 2) * sk.dot.share * this.dmgMult() * (1 + this.setFx.skillDmg), from: this });
      G.fx.text(t.headPos().add(new THREE.Vector3(0, 0.45, 0)), sk.dot.id === 'poison' ? 'Poisoned!' : 'Bleeding!', sk.dot.id);
    }
    if (hit && this.isDual()) this.bladeSparks(t);
  }

  // the dual-blade techniques' slash arcs, in the colours of the blades (right / left)
  bladeColor(side) {
    const b = this.dual && (side === 'L' ? this.dual.left : this.dual.right);
    return b ? '#' + b.userData.color.getHexString() : '#9fe8ff';
  }
  dualSkillFx(sk, pos, hitCount) {
    const odd = hitCount % 2 === 1, fx = G.fx;
    if (sk.fx === 'twin') fx.slashArc(pos, this.rotY, this.bladeColor(odd ? 'R' : 'L'), 2.8, 0, odd ? 0.6 : -0.6);
    else if (sk.fx === 'venom') {
      fx.slashArc(pos, this.rotY, '#8aff5a', 2.2, 0.3);
      fx.particles.burst(pos.x, pos.y, pos.z, 18, { color: VENOM, speed: 3, life: 0.7, size: 0.3, grav: -2 });
    } else if (sk.fx === 'cross') {
      fx.slashArc(pos, this.rotY, '#ff3a5a', 3.4, 0, 0.8);
      fx.slashArc(pos, this.rotY, '#ff9aaa', 3.4, 0, -0.8);
    } else if (sk.fx === 'shadow') fx.slashArc(pos, this.rotY, '#b070ff', 2.6, 0.9, 0);
    else if (sk.fx === 'flurry') {
      if (hitCount >= (sk.hits || 1)) { fx.slashArc(pos, this.rotY, '#ffe070', 3.6, 0, 0.8); fx.slashArc(pos, this.rotY, '#fff4c0', 3.6, 0, -0.8); G.cam.addShake(0.3); }
      else fx.slashArc(pos, this.rotY, this.bladeColor(odd ? 'R' : 'L'), 2.3 + Math.random() * 0.6, 0, (odd ? 1 : -1) * (0.3 + Math.random() * 0.5));
    }
  }

  // ---------------------------------------------------------------- shadows (dual blades)
  // Shadow Step: the hero melts away and steps out of the shadows behind the target — at its back, else at the
  // nearest free spot round it
  stepBehind(t) {
    const face = t.rotY ?? Math.atan2(this.pos.x - t.pos.x, this.pos.z - t.pos.z);
    const d = (t.radius || 0.5) + this.radius + 0.35;
    for (const a of [Math.PI, Math.PI * 0.72, -Math.PI * 0.72, Math.PI / 2, -Math.PI / 2, 0]) {
      const x = t.pos.x + Math.sin(face + a) * d, z = t.pos.z + Math.cos(face + a) * d;
      if (!G.nav.isWalkable(x, z) || Math.abs(G.terrain.groundAt(x, z) - (t.groundY ?? t.pos.y)) > 1.5) continue;
      this.shadowPuff(14);
      this.pos.set(x, G.terrain.groundAt(x, z), z);
      this.vel.x = this.vel.z = 0; this.path = null;
      this.shadowPuff(22);
      G.audio.play('shadowstep');
      return true;
    }
    return false;
  }
  shadowPuff(n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.5;
      G.fx.particles.emit({
        x: this.pos.x + Math.cos(a) * r, y: this.pos.y + 0.2 + Math.random() * 1.5, z: this.pos.z + Math.sin(a) * r,
        vx: Math.cos(a) * (0.6 + Math.random()), vy: 0.4 + Math.random() * 0.8, vz: Math.sin(a) * (0.6 + Math.random()),
        life: 0.8, size: 0.55, endSize: 1.1, color: Math.random() < 0.6 ? SHADOW : SHADOW_HI, alpha: 0.55, drag: 2.2, grav: 0.3,
      });
    }
  }
  // Vanish: hidden for `dur` seconds (see the stealthed getter: ordinary monsters lose sight of the hero); the next
  // blow is an ambush (dealDamage) and ends it, so does a blow taken
  get stealthed() { return this.stealthT > 0; }
  enterStealth(dur) {
    this.stealthT = dur;
    this.autoAttack = false;
    this.addBuff('vanish', dur, {});
    for (const m of G.monsters.list) if (m.target === this && !m.isBoss && !m.dead) { m.target = null; m.state = 'return'; }
    this.shadowPuff(30);
    this.setStealthLook(true);
    G.msg('You vanish into the shadows.', 'skill');
  }
  endStealth(ambush) {
    if (!(this.stealthT > 0) && !this._stealthLook) return;
    this.stealthT = 0;
    if (this.buffs.some((b) => b.id === 'vanish')) { this.buffs = this.buffs.filter((b) => b.id !== 'vanish'); this.recalc(); G.emit('buffs'); }
    this.setStealthLook(false);
    this.shadowPuff(ambush ? 18 : 10);
  }
  // see-through while hidden (every material of the hero, the blades included)
  setStealthLook(on) {
    this._stealthLook = on;
    const mats = new Set();
    this.root.traverse((o) => { if ((o.isMesh || o.isSprite) && o.material) [].concat(o.material).forEach((m) => mats.add(m)); });
    for (const m of mats) {
      if (on) {
        if (!m.userData.stealth) m.userData.stealth = { t: m.transparent, o: m.opacity };
        m.transparent = true; m.opacity = m.userData.stealth.o * 0.25;
      } else if (m.userData.stealth) {
        m.transparent = m.userData.stealth.t; m.opacity = m.userData.stealth.o;
        delete m.userData.stealth;
      }
      m.needsUpdate = true;
    }
    if (this.rig.skinned) this.rig.skinned.castShadow = !on;
  }

  // returns true if hit; scale = damage factor for multi-hit swings; opts.crit = a sure critical hit
  dealDamage(m, sk = null, scale = 1, opts = {}) {
    if (!m || m.dead) return false;
    // (bosses can be out of reach for a moment: sitting on a throne, talking, blinking away)
    const immune = m.immune && m.immune();
    if (immune) {
      G.fx.text(m.headPos(), immune, 'miss');
      G.audio.play('miss');
      m.onAttacked(this, 0);
      return false;
    }
    // a blow out of hiding (Vanish) is an ambush: double damage, always critical; it ends the stealth
    const ambush = this.stealthT > 0;
    if (ambush) this.endStealth(true);
    if (this.cheat) {
      // one hit, one knockout
      const dmg = Math.ceil(m.hp);
      m.takeDamage(dmg, this, true);
      const hp = m.headPos(); hp.y -= 0.3;
      G.fx.text(hp, String(dmg), 'crit');
      const sp = m.pos.clone(); sp.y = m.groundY + m.height * 0.5;
      G.fx.hitSpark(sp, '#6ac0ff', true);
      G.audio.play('crit');
      return true;
    }
    const st = this.stats;
    const hitChance = clamp(0.88 + (st.aim - m.stats.evasion) * 0.012, 0.55, 0.98);
    if (!sk && !ambush && Math.random() > hitChance) {
      G.fx.text(m.headPos(), 'Miss', 'miss');
      G.audio.play('miss');
      m.onAttacked(this, 0);
      return false;
    }
    let base = st.atkMin + Math.random() * (st.atkMax - st.atkMin);
    if (sk) base = base * (sk.mult || 1) + (sk.flat || 0);
    let def = m.stats.def + (m.debuffDef || 0);
    let dmg = Math.max(1, base - def * 0.6) * this.dmgMult() * scale * (sk ? 1 + this.setFx.skillDmg : 1);
    const crit = !!opts.crit || ambush || Math.random() < st.crit;
    if (crit) dmg *= 1.6;
    if (ambush) dmg *= 2;
    dmg = Math.round(dmg * (0.92 + Math.random() * 0.16));
    m.takeDamage(dmg, this, crit);
    const hp = m.headPos(); hp.y -= 0.3;
    if (ambush) G.fx.text(hp.clone().setY(hp.y + 0.7), 'Ambush!', 'ambush');
    G.fx.text(hp, String(dmg), crit ? 'crit' : sk ? 'skill' : 'dmg');
    const sp = m.pos.clone(); sp.y = m.groundY + m.height * 0.5;
    G.fx.hitSpark(sp, crit ? '#ffb040' : '#fff2b0', crit || !!sk);
    G.audio.play(crit ? 'crit' : 'hit');
    if (crit) G.cam.addShake(0.35);
    return true;
  }

  // opts.sure: area attacks you failed to dodge always land (no evasion roll); opts.pierce: armour does not help
  takeDamage(dmg, from, opts = {}) {
    if (this.dead || this.cheat) return;
    const ev = this.stats.evasion;
    const aim = from.stats.aim;
    if (!opts.sure && Math.random() > clamp(0.9 + (aim - ev) * 0.01, 0.5, 0.97)) {
      G.fx.text(this.headPos(), 'Miss', 'miss');
      return;
    }
    // (a blow that lands drags the hero out of hiding)
    if (this.stealthT > 0) this.endStealth(false);
    // Raccoon Guard Ring (test ring): the hit lands, but does nothing
    if (EQUIP_SLOTS.some((s) => ITEMS[this.equipment[s]]?.guard)) {
      this.inCombatT = 6;
      this.anim.battleTarget = 1;
      this.standUp();
      G.fx.text(this.headPos(), '0', 'hurt');
      if (!this.target) this.setTarget(from);
      return;
    }
    const def = opts.pierce ? 0 : this.stats.def;
    let d = Math.max(1, Math.round((dmg - def * 0.5) * (0.9 + Math.random() * 0.2) * this.wardMult()));
    this.hp -= d;
    this.inCombatT = 6;
    this.anim.battleTarget = 1;
    this.standUp();
    G.fx.text(this.headPos(), String(d), 'hurt');
    G.audio.play('hurt');
    if (!this.anim.busy) this.anim.play('hit');
    if (!this.target || this.target.dead) { if (!this.target) this.setTarget(from); }
    if (this.hp <= 1 && this.lastBreath()) { /* the set pulled the hero back */ }
    else if (this.hp <= 0) this.die();
    G.emit('stats');
  }

  // Last Breath (the whole Hiebset): a blow that would leave the hero at 1 HP or less fills the HP up instead; then
  // it recharges (clock time kept in the flags: it runs on while the game is closed)
  lastBreathLeft() { return Math.max(0, ((this.flags.lastBreathAt || 0) + (this.setFx.lastBreath || 0) * 1000 - Date.now()) / 1000); }
  lastBreath() {
    if (!this.setFx.lastBreath || this.lastBreathLeft() > 0) return false;
    this.flags.lastBreathAt = Date.now();
    this.hp = this.stats.maxHp;
    const P = this.pos.clone();
    G.fx.pillar(P, '#ffd24a', 2.2, 1.1, 12);
    G.fx.shockwave(P, '#ffd24a');
    G.fx.aura(this, '#ffcf5a', 1.6);
    G.fx.text(this.headPos().add(new THREE.Vector3(0, 0.6, 0)), 'Last Breath!', 'levelup');
    G.audio.play('levelup');
    G.cam.addShake(0.4);
    G.msg('Last Breath! The Hiebset will not let you fall: your HP is full again. (It recharges in 5 minutes.)', 'skill');
    this.syncSetBuffs();
    this.save();
    return true;
  }
  // the worn sets among the buffs: the set's bonus (no countdown) and Last Breath recharging
  syncSetBuffs() {
    const fx = this.setFx, want = new Map();
    for (const [id, n] of Object.entries(fx.count)) if (SETS[id] && n >= SETS[id].bonus[0].n) want.set('set_' + id, { t: 9999, dur: 9999, data: { set: id, n, aura: true } });
    const left = this.lastBreathLeft();
    if (left > 0) want.set('last_breath', { t: left, dur: fx.lastBreath, data: { clock: true } });
    let changed = false;
    this.buffs = this.buffs.filter((b) => {
      if ((b.id.startsWith('set_') || b.id === 'last_breath') && !want.has(b.id)) { changed = true; return false; }
      return true;
    });
    for (const [id, v] of want) {
      const b = this.buffs.find((q) => q.id === id);
      if (!b) { this.buffs.push({ id, ...v }); changed = true; }
      else if (b.data.set && b.data.n !== v.data.n) { b.data = v.data; changed = true; }   // (a piece more or less)
    }
    if (changed) G.emit('buffs');
  }

  // stunned / hypnotised: no moving, attacking or using items for `dur` seconds (a spiral circles the head)
  stun(dur, kind = 'stun') {
    if (this.dead || this.cheat) return;
    this.stunT = Math.max(this.stunT || 0, dur);
    this.stopActions();
    this.standUp();
    this.dismount();
    this.anim.play('hit');
    this.addBuff(kind === 'hypno' ? 'hypnotized' : 'stunned', dur, {});
    G.fx.text(this.headPos().add(new THREE.Vector3(0, 0.3, 0)), kind === 'hypno' ? 'Hypnotized!' : 'Stunned!', 'ko');
    if (!this.spiral) this.spiral = makeSpiral();
    this.spiral.material.color.set(kind === 'hypno' ? '#ff7ae8' : '#ffe45a');
    this.root.add(this.spiral);
  }
  isStunned() { return (this.stunT || 0) > 0; }

  die() {
    this.hp = 0;
    this.dead = true;
    this.stunT = 0;
    this.stopActions();
    this.setTarget(null);
    this.sitting = false; this.anim.sitTarget = 0;
    this.dismount(true);
    this.anim.die();
    G.msg('You have been knocked out!', 'warn');
    G.emit('death');
  }
  revive() {
    this.dead = false;
    this.anim.revive();
    this.hp = Math.round(this.stats.maxHp * 0.5);
    this.sp = Math.round(this.stats.maxSp * 0.5);
    const s = (G.world && G.world.spawn) || TOWN.spawn;
    this.teleport(s.x, s.z);
    G.fx.pillar(this.pos.clone(), '#ffffff', 1.4, 0.8, 7);
    G.emit('stats');
  }

  faceTowards(p, instant = false) {
    const a = Math.atan2(p.x - this.pos.x, p.z - this.pos.z);
    if (instant) this.rotY = a; else this.faceGoal = a;
  }

  // ---------------------------------------------------------------- movement
  moveTo(x, z) {
    if (this.dead) return;
    this.standUp();
    const path = G.nav.findPath(this.pos.x, this.pos.z, x, z);
    if (!path) { G.audio.play('error'); return false; }
    this.path = path;
    this.stuckT = 0;
    return true;
  }

  update(dt) {
    const input = G.input;
    // timers
    for (const k in this.cooldowns) if (this.cooldowns[k] > 0) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);
    this.gcd = Math.max(0, this.gcd - dt);
    this.attackTimer = Math.max(0, this.attackTimer - dt);
    this.inCombatT = Math.max(0, this.inCombatT - dt);
    if (this.inCombatT <= 0 && !this.autoAttack) this.anim.battleTarget = 0;
    this.updateBuffs(dt);
    this.updateRegen(dt);
    // hidden (Vanish): the time runs out; a wisp of shadow now and then
    if (this.stealthT > 0) {
      this.stealthT -= dt;
      if (this.stealthT <= 0) this.endStealth(false);
      else if (Math.random() < dt * 5) G.fx.particles.emit({ x: this.pos.x + (Math.random() - 0.5) * 0.6, y: this.pos.y + 0.1 + Math.random() * 1.4, z: this.pos.z + (Math.random() - 0.5) * 0.6, vy: 0.5, life: 0.9, size: 0.4, endSize: 0.8, color: SHADOW, alpha: 0.35, drag: 1.5, grav: 0.2 });
    }
    if (this.stunT > 0) {
      this.stunT = Math.max(0, this.stunT - dt);
      this.spiral.position.set(0, this.height + 0.3, 0);
      this.spiral.material.rotation -= dt * 7;
      if (this.stunT <= 0) this.spiral.removeFromParent();
    }
    const stunned = this.stunT > 0;

    let moving = false;        // steering this frame (keys or a path)
    let want = null;           // the ground velocity asked for: unit direction + speed
    const busy = this.anim.busy;
    const slowed = this.buffs.some((b) => b.id === 'slowed') ? 0.6 : 1;

    if (!this.dead && !stunned) {
      // --- keyboard movement (camera relative; not during a cutscene, the hero only follows its path then)
      const locked = G.cutscene && G.cutscene.locked;
      let ix = 0, iz = 0;
      if (!locked) {
        if (input.down('KeyW')) iz += 1;
        if (input.down('KeyS')) iz -= 1;
        if (input.down('KeyA')) ix -= 1;
        if (input.down('KeyD')) ix += 1;
        if (input.leftHeld && input.buttons.has(2)) iz = 1; // both mouse buttons = run forward
        if (input.wasPressed('KeyZ')) { this.running = !this.running; G.msg(this.running ? 'Run mode.' : 'Walk mode.'); }
        if (input.wasPressed('Space')) this.jump();
      }

      if ((ix || iz) && !busy) {
        this.standUp();
        this.path = null;
        this.autoAttack = false;
        this.pending = this.pending && this.pending.kind === 'skill' && SKILLS[this.pending.id].kind !== 'melee' ? this.pending : null;
        const f = G.cam.forward(this._fwd);
        const rx = -f.z, rz = f.x; // right vector
        let dx = f.x * iz + rx * ix, dz = f.z * iz + rz * ix;
        const l = Math.hypot(dx, dz); dx /= l; dz /= l;
        // every direction is run facing forwards (S turns the hero around instead of backpedalling)
        want = { x: dx, z: dz, speed: this.moveSpeed() * slowed };
        moving = true;
      }

      // --- pending interactions / auto attack
      if (!moving && !locked) {
        const t = this.target;
        if (this.pending && this.pending.kind === 'skill' && SKILLS[this.pending.id].kind !== 'melee') {
          this.castSkill(this.pending.id);
        } else if (this.pending && this.pending.kind === 'npc') {
          const npc = this.pending.npc;
          const d = Math.hypot(npc.pos.x - this.pos.x, npc.pos.z - this.pos.z);
          if (d < 2.8) { this.path = null; this.faceTowards(npc.pos, true); this.pending = null; G.npcs.interact(npc); }
          else if (!this.path || this.pathTimer <= 0) { this.moveTo(npc.pos.x, npc.pos.z); this.pathTimer = 0.6; }
        } else if (this.pending && this.pending.kind === 'portal') {
          // walk into the vortex, then travel (or up to what is used like a portal: pt.approach metres in front)
          const pt = this.pending.portal, r = pt.group.rotation.y, ad = pt.approach ?? 2.2;
          const fx = pt.pos.x + Math.sin(r) * ad, fz = pt.pos.z + Math.cos(r) * ad;
          if (Math.hypot(fx - this.pos.x, fz - this.pos.z) < 1.9) { this.path = null; this.pending = null; this.faceTowards(pt.pos, true); G.usePortal && G.usePortal(pt); }
          else if (!this.path) { if (!this.moveTo(fx, fz)) this.pending = null; }
        } else if (this.pending && this.pending.kind === 'loot') {
          const l = this.pending.loot;
          if (l.removed) this.pending = null;
          else if (Math.hypot(l.pos.x - this.pos.x, l.pos.z - this.pos.z) < 1.6) { this.path = null; this.pending = null; G.loot.pickup(l, this); }
          else if (!this.path) this.moveTo(l.pos.x, l.pos.z);
        } else if (this.autoAttack && t && !t.dead && !t.isNpc) {
          const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
          const sk = this.pending && this.pending.kind === 'skill' ? SKILLS[this.pending.id] : null;
          const range = sk && sk.range ? (sk.dash ? sk.range : this.radius + t.radius + sk.range * 0.6) : this.meleeRange(t);
          if (d > range) {
            this.pathTimer -= dt;
            if (!this.path || this.pathTimer <= 0) {
              // approach a point in front of the target
              const ax = t.pos.x - (t.pos.x - this.pos.x) / d * (range * 0.7), az = t.pos.z - (t.pos.z - this.pos.z) / d * (range * 0.7);
              if (!this.moveTo(ax, az)) this.moveTo(t.pos.x, t.pos.z);
              this.pathTimer = 0.35;
            }
          } else {
            this.path = null;
            this.faceGoal = Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
            if (sk) this.castSkill(this.pending.id);
            else if (!busy && this.attackTimer <= 0 && this.gcd <= 0) this.basicAttack(t);
          }
        } else if (this.autoAttack && (!t || t.dead)) {
          this.autoAttack = false;
          this.pending = null;
        }
      }

      // --- path following: steer at the next waypoint, round the corner into the leg after it, ease into the last
      if (!moving && this.path && !busy) {
        const P = this.path;
        let d = Math.hypot(P[0][0] - this.pos.x, P[0][1] - this.pos.z);
        while (P.length && d < (P.length > 1 ? 0.6 : 0.12)) {
          P.shift();
          if (P.length) d = Math.hypot(P[0][0] - this.pos.x, P[0][1] - this.pos.z);
        }
        if (!P.length) this.path = null;
        else {
          const wp = P[0];
          let dx = (wp[0] - this.pos.x) / d, dz = (wp[1] - this.pos.z) / d;
          if (P[1] && d < 1.8) {
            const ex = P[1][0] - wp[0], ez = P[1][1] - wp[1], el = Math.hypot(ex, ez);
            if (el > 1e-3) {
              const k = (1 - d / 1.8) * 0.6;
              dx = dx * (1 - k) + (ex / el) * k; dz = dz * (1 - k) + (ez / el) * k;
              const l = Math.hypot(dx, dz); dx /= l; dz /= l;
            }
          }
          let rest = d;
          for (let i = 1; i < P.length; i++) rest += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]);
          want = { x: dx, z: dz, speed: Math.min(this.moveSpeed() * slowed, Math.sqrt(2 * BRAKE * 0.8 * rest) + 0.4) };
          moving = true;
        }
      }

      // --- root motion from skills (leaps / lunges)
      const rd = this.anim.rootDelta;
      if (rd.lengthSq() > 0) {
        const s = Math.sin(this.rotY), c = Math.cos(this.rotY);
        let wx = rd.x * c + rd.z * s, wz = -rd.x * s + rd.z * c;
        // do not run through the target
        const t = this.target;
        if (t && !t.dead) {
          const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
          const minD = this.radius + t.radius + 0.6;
          const adv = wx * (t.pos.x - this.pos.x) / d + wz * (t.pos.z - this.pos.z) / d;
          if (d - adv < minD) { const k = Math.max(0, (d - minD) / Math.max(adv, 1e-4)); wx *= k; wz *= k; }
        }
        this.tryMove(wx, wz);
      }
    }

    // --- ground velocity eases towards the one asked for (reversing brakes first), then moves the hero
    const V = this.vel;
    const tvx = want ? want.x * want.speed : 0, tvz = want ? want.z * want.speed : 0;
    let rate = ACCEL;
    if (!want) rate = busy || this.autoAttack ? BRAKE_HARD : BRAKE;
    else if (V.x * tvx + V.z * tvz < 0) rate = BRAKE;
    if (this.dead || stunned) { V.x = 0; V.z = 0; }
    else {
      const ddx = tvx - V.x, ddz = tvz - V.z, dd = Math.hypot(ddx, ddz), st = rate * dt;
      if (dd <= st) { V.x = tvx; V.z = tvz; } else { V.x += (ddx / dd) * st; V.z += (ddz / dd) * st; }
    }
    let speed = Math.hypot(V.x, V.z);
    if (speed > 1e-3 && dt > 1e-5) {
      const bx = this.pos.x, bz = this.pos.z;
      this.tryMove(V.x * dt, V.z * dt);
      const mx = (this.pos.x - bx) / dt, mz = (this.pos.z - bz) / dt, moved = Math.hypot(mx, mz);
      // blocked by a wall or the edge of the walkable ground: keep only the motion that really happened
      if (moved < speed * 0.9) { V.x = mx; V.z = mz; speed = moved; }
      if (this.path && want) {
        if (moved < want.speed * 0.2) { this.stuckT += dt; if (this.stuckT > 0.5) { this.path = null; this.stuckT = 0; } }
        else this.stuckT = 0;
      }
    } else speed = 0;
    // the hero faces where it is going, and turns towards a new direction on the spot only when (nearly) standing
    if (want) this.faceGoal = speed > PIVOT_SPEED ? Math.atan2(V.x, V.z) : Math.atan2(want.x, want.z);

    // facing (+ turn lean from the yaw rate)
    const prevRot = this.rotY;
    if (this.faceGoal !== undefined && !this.dead) this.rotY = dampAngle(this.rotY, this.faceGoal, 16, dt);
    const yawRate = dt > 1e-5 ? angleDiff(prevRot, this.rotY) / dt : 0;
    this.anim.lean += (clamp(yawRate * 0.1, -0.35, 0.35) - this.anim.lean) * (1 - Math.exp(-8 * dt));
    if (stunned) this.anim.lean = Math.sin(G.time * 4.5) * 0.22;      // dizzy sway

    // vertical: terrain + jump
    const gh = G.terrain.groundAt(this.pos.x, this.pos.z);
    if (this.airborne) {
      this.velY -= 18 * dt;
      this.jumpY += this.velY * dt;
      if (this.jumpY <= 0) { this.jumpY = 0; this.airborne = false; this.velY = 0; }
    }
    this.pos.y = gh + this.jumpY;

    // animation (riding: the mount runs, the rider sits in the saddle and rocks with it)
    const riding = !!this.mount;
    // (the gait follows the real ground speed: it eases in and out with the hero's momentum)
    this.anim.speed = riding ? 0 : clamp(speed / RUN_SPEED, 0, 1);
    this.anim.groundSpeed = riding ? 0 : speed;
    this.anim.setAirborne(this.airborne && !riding, this.velY);
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.rotY;
    if (riding) {
      const m = this.mount.model;
      m.root.position.copy(this.pos);
      m.root.rotation.y = this.rotY;
      m.update(dt, speed);
      m.root.updateMatrixWorld(true);
      m.seat.getWorldPosition(this._fwd);
      const top = this.rig.legGeo ? this.rig.legGeo.top : 0.85;
      this.root.position.set(this._fwd.x, this._fwd.y - top, this._fwd.z);
      this.root.rotation.set(m.body.rotation.x, this.rotY, 0, 'YXZ');
    }
    this.anim.update(dt, this.pos);
    if (this.airborne) this.rig.body.position.y += 0; // body offset handled by pos

    // weapon trails (dual blades: one coloured trail per blade)
    bladeTime.value = G.time;
    const pushTrail = (trail, w) => {
      w.updateWorldMatrix(true, false);
      const base = w.userData.baseLocal.clone().applyMatrix4(w.matrixWorld);
      const tip = w.userData.tipLocal.clone().applyMatrix4(w.matrixWorld);
      trail.push(base, tip, this.anim.swordActive);
    };
    if (this.isDual() && this.dual) {
      if (this.trail) pushTrail(this.trail, this.dual.right);
      if (this.trailL) pushTrail(this.trailL, this.dual.left);
    } else if (this.axe && this.axe.visible) {
      if (this.trail) pushTrail(this.trail, this.axe);
      if (this.trailL) this.trailL.push(this.pos, this.pos, false);
    } else {
      const w = this.rig.weapon;
      if (w && this.trail) {
        pushTrail(this.trail, w);
        if (this.anim.swordActive && this.swingColor) this.trail.setColor(this.swingColor);
        else if (!this.anim.swordActive) this.trail.setColor((ITEMS[this.equipment.weapon]?.look?.rune) || '#fff4c8');
      }
      if (this.trailL) this.trailL.push(this.pos, this.pos, false);   // let a leftover off-hand trail fade out
    }
  }

  jump() {
    if (this.airborne || this.anim.busy || this.sitting || this.dead) return;
    this.airborne = true;
    this.velY = 6.2;
    G.audio.play('jump');
  }

  tryMove(dx, dz) {
    const nx = this.pos.x + dx, nz = this.pos.z + dz;
    const ok = (x, z) => G.nav.isWalkable(x, z);
    let tx = nx, tz = nz;
    if (!ok(tx, tz)) {
      if (ok(nx, this.pos.z)) tz = this.pos.z;
      else if (ok(this.pos.x, nz)) tx = this.pos.x;
      else return;
    }
    const r = G.colliders.resolve(tx, tz, this.radius);
    if (!ok(r.x, r.z)) return;
    this.pos.x = r.x; this.pos.z = r.z;
  }

  basicAttack(t) {
    if (this.mount) this.dismount();
    if (this.isAxe()) { this.axeAttack(t); return; }
    const dual = this.isDual();
    // sword: 3-hit combo; dual blades: faster 4-hit combo (hits 3 and 4 strike twice for a bit less each)
    const n = dual ? 4 : 3;
    this.comboIdx = (this.comboIdx % n) + 1;
    // dual blades with motion clips: left stab, right stab, big right slash, big left slash (one hit each)
    const mc = dual && this.anim.mocap && CLIPS['mc_dual_' + this.comboIdx] ? 'mc_dual_' + this.comboIdx : null;
    const clip = mc || (dual ? 'dual_attack' : 'attack') + this.comboIdx;
    const perHit = dual ? (this.comboIdx >= 3 ? (mc ? 1.2 : 0.62) : 0.85) : 1;
    this.attackTimer = dual ? [0, 0.44, 0.44, 0.6, 0.8][this.comboIdx] - Math.min(0.12, this.stats.aim * 0.002) : 1.05 - Math.min(0.3, this.stats.aim * 0.004);
    this.inCombatT = 6;
    this.anim.battleTarget = 1;
    this.swingColor = null;
    G.audio.play(dual && this.comboIdx === 4 ? 'swingBig' : 'swing');
    this.anim.play(clip, {
      speed: mc ? 1 : dual ? 1.05 : 1.1,
      onEvent: (ev) => {
        if (ev === 'hit' && t && !t.dead) {
          const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
          if (d < this.meleeRange(t) + 0.8) this.dealDamage(t, null, perHit);
          if (dual) this.bladeSparks(t);
        }
      },
    });
  }
  // two-handed axe (Fiesta's Fighter): a slow two-hit combo, the wide sweep and the chop from above
  axeAttack(t) {
    this.comboIdx = (this.comboIdx % 2) + 1;
    this.attackTimer = 1.45 - Math.min(0.3, this.stats.aim * 0.004);
    this.inCombatT = 6;
    this.anim.battleTarget = 1;
    this.swingColor = null;
    const clip = 'axe_attack' + this.comboIdx;
    this.anim.play(clip, {
      onEvent: (ev) => {
        if (ev === 'swing') G.audio.play('swingBig');
        if (ev !== 'hit' || !t || t.dead) return;
        const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
        if (d < this.meleeRange(t) + 0.8) { this.dealDamage(t, null, 1); G.cam?.addShake(this.comboIdx === 2 ? 0.25 : 0.12); }
      },
    });
  }
  // coloured sparks from both blades on impact
  bladeSparks(t) {
    if (!this.dual || !G.fx) return;
    const p = t.pos.clone(); p.y = t.groundY + t.height * 0.55;
    for (const [col, side] of [[this.dual.right.userData.color, -1], [this.dual.left.userData.color, 1]]) {
      for (let i = 0; i < 7; i++) {
        const a = Math.random() * Math.PI * 2;
        G.fx.particles.emit({ x: p.x + side * 0.15, y: p.y, z: p.z, vx: Math.cos(a) * 3, vy: 1 + Math.random() * 2.5, vz: Math.sin(a) * 3, life: 0.45, size: 0.22, color: col, grav: 6, drag: 1.5 });
      }
    }
  }

  updateBuffs(dt) {
    let changed = false;
    for (let i = this.buffs.length - 1; i >= 0; i--) {
      const b = this.buffs[i];
      if (b.data.set) continue;                          // (a set's bonus lasts as long as the set is worn)
      if (b.data.clock) {                                // (Last Breath recharges by the clock)
        b.t = this.lastBreathLeft();
        if (b.t <= 0) { this.buffs.splice(i, 1); changed = true; if (this.setFx.lastBreath) G.msg('Last Breath is ready again.', 'skill'); }
        continue;
      }
      b.t -= dt;
      if (b.data.regenPct) this.hp = Math.min(this.stats.maxHp, this.hp + (this.stats.maxHp * b.data.regenPct / b.dur) * dt);
      if (b.data.regenFlat) this.hp = Math.min(this.stats.maxHp, this.hp + b.data.regenFlat * dt);
      if (b.t <= 0) { this.buffs.splice(i, 1); changed = true; }
    }
    if (changed) { this.recalc(); G.emit('buffs'); }
  }

  updateRegen(dt) {
    if (this.dead) return;
    this.regenT += dt;
    if (this.regenT < 1) return;
    this.regenT -= 1;
    const mult = (this.sitting ? 4 : 1) * (this.inCombatT > 0 ? 0.5 : 1.5);
    this.hp = Math.min(this.stats.maxHp, this.hp + this.stats.hpRegen * mult + (this.sitting ? this.stats.maxHp * 0.03 : 0));
    this.sp = Math.min(this.stats.maxSp, this.sp + this.stats.spRegen * mult + (this.sitting ? this.stats.maxSp * 0.04 : 0));
    G.emit('stats');
  }

  // ---------------------------------------------------------------- save / load
  save() {
    try {
      const data = {
        name: this.name, level: this.level, exp: this.exp, statPoints: this.statPoints, alloc: this.alloc, money: this.money,
        stones: this.stones, inventory: this.inventory, equipment: this.equipment, learned: [...this.learned], skillbar: this.skillbar,
        hp: this.hp, sp: this.sp, pos: [this.pos.x, this.pos.z], quests: G.quests ? G.quests.serialize() : null, title: this.title,
        world: G.world ? G.world.id : 'roumen', rotY: this.rotY, flags: this.flags, look: this.look,
      };
      saveSlot(this.slot, data);
    } catch { /* storage unavailable */ }
  }
  // restore from a slot's save data; false = a new hero (no data, or created on the terrace and never played)
  load(data) {
    if (!data || data.fresh) return false;
    Object.assign(this, {
      name: data.name || this.name, level: data.level, exp: data.exp, statPoints: data.statPoints, alloc: data.alloc, money: data.money,
      stones: data.stones, inventory: data.inventory, equipment: data.equipment, skillbar: data.skillbar, title: data.title || this.title,
    });
    this.learned = new Set(data.learned);
    // (saves from a smaller bag: the new slots are empty)
    if (!Array.isArray(this.inventory)) this.inventory = [];
    while (this.inventory.length < INV_SIZE) this.inventory.push(null);
    this.recalc();
    this.hp = Math.min(data.hp || this.stats.maxHp, this.stats.maxHp);
    this.sp = Math.min(data.sp || this.stats.maxSp, this.stats.maxSp);
    if (data.pos) this.pos.set(data.pos[0], 0, data.pos[1]);
    if (typeof data.rotY === 'number') this.rotY = data.rotY;
    this.flags = data.flags || {};
    this.syncSetBuffs();
    this._savedWorld = data.world || 'roumen';
    this._savedQuests = data.quests;
    return true;
  }
}

// two-armed spiral sprite shown over a stunned / hypnotised head (tinted per kind)
function makeSpiral() {
  const S = 128, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.translate(S / 2, S / 2);
  g.lineCap = 'round';
  for (let arm = 0; arm < 2; arm++) {
    g.beginPath();
    for (let i = 0; i <= 64; i++) {
      const t = i / 64, a = t * Math.PI * 4 + arm * Math.PI, r = t * S * 0.44;
      if (i) g.lineTo(Math.cos(a) * r, Math.sin(a) * r); else g.moveTo(0, 0);
    }
    g.strokeStyle = '#ffffff'; g.lineWidth = 8; g.stroke();
  }
  const tx = new THREE.CanvasTexture(c);
  tx.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tx, transparent: true, depthWrite: false }));
  s.scale.setScalar(0.55);
  s.renderOrder = 9;
  return s;
}
