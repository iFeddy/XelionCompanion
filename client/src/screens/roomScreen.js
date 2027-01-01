// Screen 4: Character Room — bounded 3D room with touch click-to-move, orbital camera,
// and live equipment/inventory inspection drawer (no open world, monsters, or combat).
import * as THREE from 'three';
import { G } from '../game/game.js';
import { createRoom } from '../world/room.js';
import { createFiestaMap } from '../fiesta/FiestaMapLoader.js';
import { Input } from '../core/input.js';
import { FollowCamera } from '../core/camera.js';
import { Player } from '../entities/player.js';
import { Effects } from '../entities/effects.js';
import { ITEMS, EQUIP_SLOTS, EQUIP_SLOT_NAMES } from '../game/data.js';
import { itemIcon } from '../ui/icons.js';

export function createRoomScreen({ engine, uiRoot, state, services, router }) {
  let room = null;
  let player = null;
  let input = null;
  let cam = null;
  let fx = null;
  let drawerOpen = false;

  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();

  function pickFloor(clientX, clientY) {
    const nx = (clientX / window.innerWidth) * 2 - 1;
    const ny = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(new THREE.Vector2(nx, ny), engine.camera);
    if (room?.pickGround) {
      return room.pickGround(raycaster, player ? player.pos.y : Infinity);
    }
    if (!raycaster.ray.intersectPlane(groundPlane, hitPoint)) return null;
    const limit = room.halfSize - 0.5;
    if (Math.abs(hitPoint.x) > limit || Math.abs(hitPoint.z) > limit) return null;
    return hitPoint.clone();
  }

  function renderHud() {
    const realEquips = Object.values(player.fiestaEquips || {});
    const realInv = player.fiestaInventory || [];
    const mapLabel = room?.isFiestaMap ? `${room.name} (${room.id})` : (player.map || 'Rou');

    uiRoot.innerHTML = `
      <div class="xc-room-hud">
        <div class="xc-room-top">
          <div class="xc-char-pill">
            <div class="xc-char-pill-name">${esc(player.name)}</div>
            <div class="xc-char-pill-meta">Nv. ${player.level} · ${esc(player.className)} · ${esc(mapLabel)}</div>
          </div>

          <div class="xc-room-actions">
            ${player.rig?.hasVanity ? `<button id="xc-btn-vanity" class="xc-btn xc-btn-ghost xc-btn-sm">${player.rig.getShowVanity() ? 'Ver sin disfraz' : 'Ver con disfraz'}</button>` : ''}
            <button id="xc-btn-equip" class="xc-btn xc-btn-primary xc-btn-sm">Equipo (${realEquips.length})</button>
            <button id="xc-btn-jump" class="xc-btn xc-btn-ghost xc-btn-sm">Saltar</button>
            <button id="xc-btn-sit" class="xc-btn xc-btn-ghost xc-btn-sm">${player.sitting ? 'Pararse' : 'Sentarse'}</button>
            <button id="xc-btn-chars" class="xc-btn xc-btn-ghost xc-btn-sm">Personajes</button>
          </div>
        </div>

        <div class="xc-room-tip">Tocá el piso para caminar · Arrastrá para girar cámara · Pellizcá para zoom</div>

        <aside id="xc-equip-drawer" class="xc-drawer ${drawerOpen ? 'open' : ''}">
          <div class="xc-drawer-head">
            <h3>Equipo real (XelionCore)</h3>
            <button id="xc-drawer-close" class="xc-btn xc-btn-ghost xc-btn-sm">✕</button>
          </div>

          ${realEquips.length ? `
            <div class="xc-drawer-section">
              <div class="xc-drawer-label">Equipado en BD (${realEquips.length} piezas)</div>
              <div class="xc-real-list">
                ${realEquips.map((it) => `
                  <div class="xc-real-item xc-real-item-row">
                    ${it.iconFile ? `<img class="xc-fiesta-icon" src="${state.apiBaseUrl}/api/icon/${encodeURIComponent(it.iconFile)}/${it.iconIndex}" alt="" />` : ''}
                    <div class="xc-real-item-body">
                      <div class="xc-real-item-top">
                        <strong>${esc(it.name)}</strong>
                        <span class="xc-slot-tag">${esc(it.slotLabel)}</span>
                      </div>
                      <div class="xc-real-item-sub">
                        ID #${it.itemId} · Nv.${it.demandLv}${it.nifRef ? ` · NIF: <code>${esc(it.nifRef)}</code>` : ''}
                      </div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          ${realInv.length ? `
            <div class="xc-drawer-section">
              <div class="xc-drawer-label">Inventario en BD (${realInv.length} ítems)</div>
              <div class="xc-real-list">
                ${realInv.map((it) => `
                  <div class="xc-real-item xc-real-item-row">
                    ${it.iconFile ? `<img class="xc-fiesta-icon" src="${state.apiBaseUrl}/api/icon/${encodeURIComponent(it.iconFile)}/${it.iconIndex}" alt="" />` : ''}
                    <div class="xc-real-item-body">
                      <div class="xc-real-item-top">
                        <strong>${esc(it.name)}</strong>
                        <span class="xc-slot-tag">Slot ${it.slot}</span>
                      </div>
                      <div class="xc-real-item-sub">ID #${it.itemId} · ${esc(it.inxName)}</div>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="xc-drawer-section">
            <div class="xc-drawer-label">Vista previa 3D (rig temporal hasta importar .nif)</div>
            <div class="xc-equip-grid">
              ${EQUIP_SLOTS.map((slot) => {
                const id = player.equipment[slot];
                const it = id ? ITEMS[id] : null;
                return `
                  <button class="xc-equip-slot ${it ? 'filled' : ''}" data-unequip="${slot}" title="${it ? esc(it.name) : EQUIP_SLOT_NAMES[slot]}">
                    <span class="xc-slot-tag">${EQUIP_SLOT_NAMES[slot]}</span>
                    ${it ? `<img class="xc-item-icon" src="${itemIcon(it.icon || id, 48)}" alt="" />` : '<span class="xc-slot-empty">—</span>'}
                    <span class="xc-item-name">${it ? esc(it.name) : 'Vacío'}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>

          <div class="xc-drawer-section">
            <div class="xc-drawer-label">Probar sets/armas 3D</div>
            <div class="xc-inv-grid">
              ${player.inventory.map((id) => {
                const it = ITEMS[id];
                if (!it) return '';
                const equipped = player.equipment[it.type] === id;
                return `
                  <button class="xc-inv-item ${equipped ? 'equipped' : ''}" data-equip="${id}" title="${esc(it.desc || it.name)}">
                    <img class="xc-item-icon" src="${itemIcon(it.icon || id, 48)}" alt="" />
                    <span class="xc-item-name">${esc(it.name)}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        </aside>
      </div>
    `;

    uiRoot.querySelector('#xc-btn-vanity')?.addEventListener('click', () => {
      if (player.rig?.setShowVanity) {
        player.rig.setShowVanity(!player.rig.getShowVanity());
        renderHud();
      }
    });
    uiRoot.querySelector('#xc-btn-equip')?.addEventListener('click', () => {
      drawerOpen = !drawerOpen;
      renderHud();
    });
    uiRoot.querySelector('#xc-drawer-close')?.addEventListener('click', () => {
      drawerOpen = false;
      renderHud();
    });
    uiRoot.querySelector('#xc-btn-jump')?.addEventListener('click', () => {
      const wasSitting = player.sitting;
      player.jump();
      if (wasSitting) renderHud();
    });
    uiRoot.querySelector('#xc-btn-sit')?.addEventListener('click', () => {
      player.toggleSit();
      renderHud();
    });
    uiRoot.querySelector('#xc-btn-chars')?.addEventListener('click', () => {
      router.go('characters');
    });

    uiRoot.querySelectorAll('[data-equip]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const itemId = btn.dataset.equip;
        const it = ITEMS[itemId];
        if (!it) return;
        player.equipItem(itemId);
        await services.api.equipItem(player.id, it.type, itemId).catch(() => {});
        renderHud();
      });
    });

    uiRoot.querySelectorAll('[data-unequip]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const slot = btn.dataset.unequip;
        if (!player.equipment[slot]) return;
        player.unequipSlot(slot);
        await services.api.equipItem(player.id, slot, null).catch(() => {});
        renderHud();
      });
    });
  }

  let disposed = false;

  return {
    renders3D: true,

    async mount(params = {}) {
      disposed = false;
      const character = params.character || state.activeCharacter || state.characters[0];
      if (!character) {
        await router.go('characters');
        return;
      }

      const targetMapName = params.mapName || 'MHBasic';

      uiRoot.innerHTML = `
        <div class="xc-screen xc-loading">
          <div class="xc-card xc-loading-box">
            <div class="xc-brand-badge">XELION ONLINE</div>
            <h2 class="xc-title" style="font-size:1.35rem;">Cargando ${esc(targetMapName)}…</h2>
            <p class="xc-subtitle">Ensamblando terreno, props .nif y colisiones .shbd</p>
          </div>
        </div>
      `;

      let loadedWorld = null;
      if (!services.api.isMock) {
        try {
          const mapData = await services.api.getMap(targetMapName);
          loadedWorld = await createFiestaMap(engine, mapData, state.apiBaseUrl);
        } catch (err) {
          console.warn(`[roomScreen] No se pudo cargar el mapa '${targetMapName}', usando cuarto base:`, err);
        }
      }
      if (disposed) {
        if (loadedWorld) loadedWorld.dispose();
        return;
      }

      room = loadedWorld || createRoom(engine);
      G.world = room;
      G.terrain = room.terrain;
      G.colliders = room.colliders;
      G.nav = room.nav;

      const sc = engine.sun.shadow.camera;
      const shadowSpan = room.isFiestaMap ? 22 : 12;
      sc.left = -shadowSpan;
      sc.right = shadowSpan;
      sc.top = shadowSpan;
      sc.bottom = -shadowSpan;
      sc.far = room.isFiestaMap ? 90 : 60;
      sc.updateProjectionMatrix();

      fx = new Effects(engine.scene);
      G.fx = fx;

      player = await Player.create(character, state.apiBaseUrl);
      if (disposed) return;

      if (room.spawn) {
        player.pos.set(room.spawn.x || 0, room.spawn.y || 0, room.spawn.z || 0);
        player.rotY = room.spawn.rotY || 0;
      }
      player.attach(engine.scene);
      G.player = player;

      input = new Input(engine.canvas);
      G.input = input;

      cam = new FollowCamera(engine.camera, room.terrain);
      cam.minDist = room.isFiestaMap ? 2.6 : 3.2;
      cam.maxDist = room.isFiestaMap ? 24 : 11.5;
      cam.dist = room.isFiestaMap ? 7.8 : 6.8;
      cam.targetDist = cam.dist;
      cam.pitch = 0.44;
      cam.yaw = Math.PI + 0.35;
      cam.ceiling = room.ceilingAt || null;
      cam.snap(player.pos);
      G.cam = cam;

      engine.setShadowFocus(player.pos);
      renderHud();
    },

    update(dt) {
      if (!player || !input || !cam) return;

      // Consume floor taps/clicks for click-to-move
      for (const c of input.consumeClicks()) {
        if (c.button !== 0) continue;
        const hit = pickFloor(c.x, c.y);
        if (hit && player.moveTo(hit.x, hit.z)) {
          fx.showClick(hit);
        }
      }

      player.update(dt);
      cam.update(dt, player.pos, input);
      if (room?.update) room.update(dt, engine.camera);
      engine.setShadowFocus(player.pos);
      fx.update(dt, engine.camera);
      input.endFrame();
    },

    unmount() {
      disposed = true;
      if (input) input.dispose();
      if (player) player.detach(engine.scene);
      if (fx && fx.group) engine.scene.remove(fx.group);
      if (room) room.dispose();

      G.input = null;
      G.cam = null;
      G.player = null;
      G.world = null;
      G.terrain = null;
      G.colliders = null;
      G.nav = null;
      G.fx = null;

      room = null;
      player = null;
      input = null;
      cam = null;
      fx = null;
    },
  };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
