// Companion Room Player controller: click-to-move, WASD, sit/jump, visual equipment & weapons.
// Stripped of all combat, skills, monsters, NPCs, loot, quests and open-world portals.
import * as THREE from 'three';
import { createFighter } from './fighter.js';
import { buildFiestaCharacter } from '../fiesta/FiestaCharacterBuilder.js';
import { dualBladesReady, attachDualBlades, bladeTime, buildBattleAxe } from './weapons.js';
import { mocapReady, getMocap } from './mocap.js';
import { applyOutfit } from './outfit.js';
import { G } from '../game/game.js';
import { clamp, dampAngle } from '../core/utils.js';
import { ITEMS, STARTING } from '../game/data.js';
import { tintOf } from '../game/saves.js';

const RUN_SPEED = 4.8;
const WALK_SPEED = 2.2;
const ACCEL = 28;
const BRAKE = 24;

export class Player {
  constructor(character = {}, prebuiltAvatar = null) {
    const look = character.look || {};
    const f = prebuiltAvatar || createFighter(tintOf(look));
    this.rig = f.rig;
    this.anim = f.anim;
    this.root = f.root;

    if (!this.rig.isFiesta && mocapReady() && this.rig.legGeo) this.anim.useMocap(getMocap());

    this.id = character.id || 'local-1';
    this.name = character.name || 'Aventurero';
    this.className = character.className || 'Fighter';
    this.level = character.level || 1;
    this.look = { hair: look.hair || null, outfit: look.outfit || null };
    this.radius = 0.4;
    this.height = 1.85;

    this.pos = new THREE.Vector3(0, 0, 0);
    this.rotY = 0;
    this.velY = 0;
    this.airborne = false;
    this.jumpY = 0;
    this.vel = { x: 0, z: 0 };

    this.walkMode = false;
    this.sitting = false;
    this.path = null;
    this.faceGoal = null;
    this._bladeMeshes = [];
    this._axeMesh = null;

    this.equipment = character.equipment ? { ...character.equipment } : { ...STARTING.equipment };
    this.inventory = Array.isArray(character.inventory) ? [...character.inventory] : [...STARTING.inventory];
    this.fiestaEquips = character.fiestaEquips || {};
    this.fiestaInventory = Array.isArray(character.fiestaInventory) ? character.fiestaInventory : [];
    this.map = character.map || 'Rou';
    this.gender = character.gender ?? 1;
    this.hairColorName = character.hairColorName || '';

    this.applyOutfit();
    this.applyWeaponLook();
  }

  static async create(character = {}, apiBaseUrl = 'http://localhost:3001') {
    let avatar = null;
    if (character?.fiestaRender?.baseNifUrl) {
      try {
        avatar = await buildFiestaCharacter(character, apiBaseUrl);
      } catch (err) {
        console.warn('[Player.create] Native Fiesta avatar failed, falling back:', err);
      }
    }
    return new Player(character, avatar);
  }

  attach(scene) {
    scene.add(this.root);
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.rotY;
  }

  detach(scene) {
    scene.remove(this.root);
  }

  applyOutfit() {
    if (this.rig.isFiesta) return;
    applyOutfit(this.rig, this.equipment, tintOf(this.look));
  }

  weaponKind() {
    const it = ITEMS[this.equipment.weapon];
    return (it && it.weaponClass) || 'sword';
  }

  equipItem(itemId) {
    const it = ITEMS[itemId];
    if (!it) return false;
    const slot = it.type;
    this.equipment[slot] = itemId;
    if (slot === 'weapon') this.applyWeaponLook();
    else this.applyOutfit();
    return true;
  }

  unequipSlot(slot) {
    if (!this.equipment[slot]) return;
    delete this.equipment[slot];
    if (slot === 'weapon') this.applyWeaponLook();
    else this.applyOutfit();
  }

  applyWeaponLook() {
    if (this.rig.isFiesta) return;
    const it = ITEMS[this.equipment.weapon];
    const kind = this.weaponKind();

    // Clean up previous attached weapons
    for (const m of this._bladeMeshes) m.removeFromParent();
    this._bladeMeshes = [];
    if (this._axeMesh) {
      this._axeMesh.removeFromParent();
      this._axeMesh = null;
    }

    const defSword = this.rig.weaponHolder && this.rig.weaponHolder.children.find((c) => c.name === 'defaultSword' || c.userData?.isDefaultSword);
    if (this.rig.sword) this.rig.sword.visible = false;
    if (defSword) defSword.visible = false;

    this.anim.weaponStyle = kind;
    if (!it) return;

    if (kind === 'dual') {
      if (dualBladesReady(it.look?.model)) {
        const pair = attachDualBlades(this.rig, it.look);
        if (pair?.right) this._bladeMeshes.push(pair.right);
        if (pair?.left) this._bladeMeshes.push(pair.left);
      }
      return;
    }

    if (kind === 'axe') {
      const axe = buildBattleAxe(it.look || {});
      if (axe && this.rig.weaponHolder) {
        this.rig.weaponHolder.add(axe);
        this._axeMesh = axe;
      }
      return;
    }

    // Default broadsword
    if (this.rig.sword) {
      this.rig.sword.visible = true;
      if (it.look?.blade) {
        this.rig.sword.traverse((o) => {
          if (o.isMesh && o.name === 'blade' && o.material?.color) {
            o.material.color.set(it.look.blade);
          }
        });
      }
    }
  }

  moveSpeed() {
    return this.walkMode ? WALK_SPEED : RUN_SPEED;
  }

  standUp() {
    if (!this.sitting) return;
    this.sitting = false;
    this.anim.sitTarget = 0;
  }

  toggleSit() {
    if (this.airborne) return;
    this.path = null;
    this.sitting = !this.sitting;
    this.anim.sitTarget = this.sitting ? 1 : 0;
  }

  jump() {
    if (this.airborne) return;
    const wasRunning = Math.hypot(this.vel.x, this.vel.z) > 1.2 || this.anim.speed > 0.25;
    this.standUp();
    this.airborne = true;
    this.velY = 6.2;
    this.anim.jumpT = 0.01;
    if (typeof this.anim.triggerJump === 'function') {
      this.anim.triggerJump(wasRunning);
    }
  }

  moveTo(x, z) {
    this.standUp();
    if (G.nav) {
      const p = G.nav.findPath(this.pos.x, this.pos.z, x, z);
      if (p && p.length) {
        this.path = p;
        return true;
      }
    }
    const clamped = G.colliders ? G.colliders.resolve(x, z, this.radius) : { x, z };
    this.path = [[clamped.x, clamped.z]];
    return true;
  }

  tryMove(nx, nz) {
    const r = G.colliders ? G.colliders.resolve(nx, nz, this.radius) : { x: nx, z: nz };
    this.pos.x = r.x;
    this.pos.z = r.z;
    this.pos.y = G.terrain ? G.terrain.groundAt(r.x, r.z, this.pos.y) : 0;
  }

  update(dt) {
    const inp = G.input;
    let want = null;
    let moving = false;

    // Optional WASD on desktop
    if (inp) {
      let ix = 0;
      let iz = 0;
      if (inp.down('KeyW')) iz += 1;
      if (inp.down('KeyS')) iz -= 1;
      if (inp.down('KeyA')) ix -= 1;
      if (inp.down('KeyD')) ix += 1;
      if (inp.wasPressed('Space')) this.jump();
      if (inp.wasPressed('KeyZ')) this.walkMode = !this.walkMode;

      if (ix || iz) {
        this.standUp();
        this.path = null;
        const f = G.cam ? G.cam.forward() : new THREE.Vector3(0, 0, -1);
        const rx = -f.z;
        const rz = f.x;
        let dx = f.x * iz + rx * ix;
        let dz = f.z * iz + rz * ix;
        const l = Math.hypot(dx, dz) || 1;
        want = { x: dx / l, z: dz / l, speed: this.moveSpeed() };
        moving = true;
      }
    }

    // Path following (click-to-move)
    if (!moving && this.path && this.path.length) {
      const P = this.path;
      let d = Math.hypot(P[0][0] - this.pos.x, P[0][1] - this.pos.z);
      while (P.length && d < (P.length > 1 ? 0.45 : 0.12)) {
        P.shift();
        if (P.length) d = Math.hypot(P[0][0] - this.pos.x, P[0][1] - this.pos.z);
      }
      if (!P.length) {
        this.path = null;
      } else {
        const wp = P[0];
        const dx = (wp[0] - this.pos.x) / d;
        const dz = (wp[1] - this.pos.z) / d;
        const maxSpd = this.moveSpeed();
        const arriveSpd = P.length === 1 ? Math.min(maxSpd, Math.max(0.9, d * 4.5)) : maxSpd;
        want = { x: dx, z: dz, speed: arriveSpd };
        moving = true;
      }
    }

    // Smooth acceleration & braking
    const tx = want ? want.x * want.speed : 0;
    const tz = want ? want.z * want.speed : 0;
    const rate = want ? ACCEL : BRAKE;
    const dvx = tx - this.vel.x;
    const dvz = tz - this.vel.z;
    const dv = Math.hypot(dvx, dvz);
    if (dv > 1e-4) {
      const step = Math.min(dv, rate * dt);
      this.vel.x += (dvx / dv) * step;
      this.vel.z += (dvz / dv) * step;
    }

    const spd = Math.hypot(this.vel.x, this.vel.z);
    if (spd > 0.02) {
      this.tryMove(this.pos.x + this.vel.x * dt, this.pos.z + this.vel.z * dt);
      const targetRot = Math.atan2(this.vel.x, this.vel.z);
      this.rotY = dampAngle(this.rotY, targetRot, 12, dt);
    } else {
      this.vel.x = 0;
      this.vel.z = 0;
    }

    // Jump physics
    if (this.airborne) {
      this.jumpY += this.velY * dt;
      this.velY -= 18 * dt;
      if (this.jumpY <= 0) {
        this.jumpY = 0;
        this.velY = 0;
        this.airborne = false;
        this.anim.jumpT = 0;
        if (typeof this.anim.triggerLand === 'function') {
          this.anim.triggerLand(spd > 0.8);
        }
      }
    }

    // Drive Animator
    const normSpeed = clamp(spd / RUN_SPEED, 0, 1);
    this.anim.speed += (normSpeed - this.anim.speed) * (1 - Math.exp(-10 * dt));
    this.anim.groundSpeed = spd;
    this.anim.moveDir = 1;
    this.anim.sitTarget = this.sitting ? 1 : 0;
    this.anim.update(dt, G.cam?.cam || G.camera || null);

    // Subtle glow pulse for dual blades
    if (this._bladeMeshes.length) bladeTime.value = G.time;

    this.root.position.set(this.pos.x, this.pos.y + this.jumpY, this.pos.z);
    this.root.rotation.y = this.rotY;
  }
}
