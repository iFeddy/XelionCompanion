// Screen 3: Characters + Create Character — 3D pedestal showcase with touch-drag rotation,
// live appearance/equipment preview, and character creation modal.
import * as THREE from 'three';
import { createFighter } from '../entities/fighter.js';
import { buildFiestaCharacter } from '../fiesta/FiestaCharacterBuilder.js';
import { applyOutfit } from '../entities/outfit.js';
import { dualBladesReady, attachDualBlades, buildBattleAxe } from '../entities/weapons.js';
import { mocapReady, getMocap } from '../entities/mocap.js';
import { ITEMS } from '../game/data.js';
import { HAIR_COLORS, OUTFIT_COLORS, tintOf } from '../game/saves.js';
import { disposeTree } from '../title/scenery.js';

const CLASSES = [
  { id: 1, label: 'Luchador (Fighter)' },
  { id: 6, label: 'Clérigo (Cleric)' },
  { id: 11, label: 'Arquero (Archer)' },
  { id: 16, label: 'Mago (Mage)' },
  { id: 21, label: 'Joker (Trickster)' },
  { id: 26, label: 'Cruzado (Crusader)' },
];

export function createCharactersScreen({ engine, uiRoot, state, services, router }) {
  const root = new THREE.Group();
  root.name = 'screen:characters';

  let activeHero = null;
  let selectedIndex = 0;
  let rotY = 0;
  let dragging = false;
  let lastX = 0;
  let disposed = false;

  const onPointerDown = (e) => {
    if (e.target !== engine.canvas) return;
    dragging = true;
    lastX = e.clientX;
  };
  const onPointerMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    rotY += dx * 0.012;
  };
  const onPointerUp = () => { dragging = false; };

  function buildStage() {
    engine.scene.background = new THREE.Color('#0f1422');
    engine.scene.fog = new THREE.Fog('#0f1422', 12, 32);
    engine.hemi.color.set('#cde0ff');
    engine.hemi.groundColor.set('#3d322b');
    engine.hemi.intensity = 1.1;
    engine.sun.color.set('#ffe4bc');
    engine.sun.intensity = 2.4;
    engine.sunDir.set(-0.4, 0.85, 0.5).normalize();
    engine.setShadowFocus(new THREE.Vector3(0, 0, 0));

    // Circular stone pedestal
    const ped = new THREE.Mesh(
      new THREE.CylinderGeometry(1.55, 1.8, 0.32, 32),
      new THREE.MeshStandardMaterial({ color: '#39333a', roughness: 0.75, metalness: 0.15 }),
    );
    ped.position.y = -0.16;
    ped.receiveShadow = true;
    root.add(ped);

    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1.52, 0.04, 10, 48),
      new THREE.MeshStandardMaterial({ color: '#d8a94c', roughness: 0.35, metalness: 0.75 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.01;
    root.add(ring);

    const rimLight = new THREE.PointLight('#6fa6ff', 1.8, 10);
    rimLight.position.set(-2.2, 2.4, -2.2);
    root.add(rimLight);

    engine.scene.add(root);

    engine.camera.position.set(0, 1.55, 4.3);
    engine.camera.lookAt(0, 0.95, 0);
  }

  let loadToken = 0;

  async function showCharacter3D(character) {
    const token = ++loadToken;
    if (activeHero) {
      root.remove(activeHero.root);
      activeHero = null;
    }
    if (!character) return;

    let f = null;
    if (character.fiestaRender?.baseNifUrl) {
      try {
        f = await buildFiestaCharacter(character, state.apiBaseUrl);
      } catch (err) {
        console.warn('[charactersScreen] Native Fiesta build failed, falling back:', err);
      }
    }
    if (disposed || token !== loadToken) return;

    if (!f) {
      f = createFighter(tintOf(character.look));
      if (mocapReady() && f.rig.legGeo) f.anim.useMocap(getMocap());
      applyOutfit(f.rig, character.equipment || {}, tintOf(character.look));
      const wId = character.equipment?.weapon;
      const it = wId ? ITEMS[wId] : null;
      if (f.rig.sword) f.rig.sword.visible = false;
      if (it) {
        if (it.weaponClass === 'dual' && dualBladesReady(it.look?.model)) {
          attachDualBlades(f.rig, it.look);
          f.anim.weaponStyle = 'dual';
        } else if (it.weaponClass === 'axe') {
          const axe = buildBattleAxe(it.look || {});
          if (axe && f.rig.weaponHolder) f.rig.weaponHolder.add(axe);
          f.anim.weaponStyle = 'axe';
        } else if (f.rig.sword) {
          f.rig.sword.visible = true;
          f.anim.weaponStyle = 'sword';
        }
      }
    }

    rotY = 0;
    f.root.position.set(0, 0, 0);
    root.add(f.root);
    activeHero = f;
    renderUI();
  }

  function renderUI() {
    const chars = state.characters;
    const current = chars[selectedIndex] || null;

    uiRoot.innerHTML = `
      <div class="xc-screen xc-chars">
        <header class="xc-topbar">
          <div>
            <div class="xc-brand-mini">XELION ONLINE</div>
            <div class="xc-muted-sm">Cuenta: <strong>${esc(state.session?.username || 'Invitado')}</strong></div>
          </div>
          <button id="xc-logout-btn" class="xc-btn xc-btn-ghost xc-btn-sm">Salir</button>
        </header>

        <div class="xc-chars-hint">Arrastrá para girar el personaje</div>

        <footer class="xc-chars-dock">
          ${current ? `
            <div class="xc-selected-info">
              <div>
                <div class="xc-char-name">${esc(current.name)}</div>
                <div class="xc-char-meta">Nv. ${current.level} · ${esc(current.className || 'Fighter')} · ${current.gender === 0 ? 'Mujer' : 'Hombre'}${current.map ? ` · ${esc(current.map)}` : ''}</div>
              </div>
              <div style="display:flex;gap:8px;align-items:center;">
                ${activeHero?.rig?.hasVanity ? `<button id="xc-char-vanity" class="xc-btn xc-btn-ghost xc-btn-sm">${activeHero.rig.getShowVanity() ? 'Sin disfraz' : 'Con disfraz'}</button>` : ''}
                <button id="xc-enter-btn" class="xc-btn xc-btn-primary">Entrar</button>
              </div>
            </div>
          ` : `
            <div class="xc-selected-info">
              <div class="xc-muted">Todavía no tenés personajes en esta cuenta.</div>
            </div>
          `}

          <div class="xc-slot-strip">
            ${chars.map((c, i) => `
              <button class="xc-slot-pill ${i === selectedIndex ? 'active' : ''}" data-idx="${i}">
                <span class="xc-slot-name">${esc(c.name)}</span>
                <span class="xc-slot-lv">Nv.${c.level}</span>
              </button>
            `).join('')}
            ${chars.length < 6 ? `
              <button id="xc-create-open" class="xc-slot-pill xc-slot-new">+ Crear</button>
            ` : ''}
          </div>
        </footer>

        <div id="xc-create-modal" class="xc-modal hidden">
          <div class="xc-card xc-modal-card">
            <h2 class="xc-modal-title">Crear Personaje</h2>
            <form id="xc-create-form" class="xc-form">
              <label class="xc-label">
                Nombre
                <input id="xc-new-name" class="xc-input" type="text" maxlength="16" placeholder="Ej: Aether" required />
              </label>
              <label class="xc-label">
                Clase
                <select id="xc-new-class" class="xc-input">
                  ${CLASSES.map((cl) => `<option value="${cl.id}">${cl.label}</option>`).join('')}
                </select>
              </label>
              <label class="xc-label">
                Género
                <select id="xc-new-gender" class="xc-input">
                  <option value="1">Masculino</option>
                  <option value="0">Femenino</option>
                </select>
              </label>
              <div class="xc-label">
                Color de Pelo
                <div class="xc-swatches" id="xc-hair-swatches">
                  ${HAIR_COLORS.map((col, idx) => `
                    <button type="button" class="xc-swatch ${idx === 0 ? 'active' : ''}" data-col="${col || ''}" style="background:${col || 'linear-gradient(135deg,#3b82f6,#1d4ed8)'}"></button>
                  `).join('')}
                </div>
              </div>
              <div class="xc-label">
                Tinte Base
                <div class="xc-swatches" id="xc-outfit-swatches">
                  ${OUTFIT_COLORS.map((col, idx) => `
                    <button type="button" class="xc-swatch ${idx === 0 ? 'active' : ''}" data-col="${col || ''}" style="background:${col || 'linear-gradient(135deg,#e5e7eb,#9ca3af)'}"></button>
                  `).join('')}
                </div>
              </div>
              <div id="xc-create-err" class="xc-error hidden"></div>
              <div class="xc-modal-actions">
                <button type="button" id="xc-create-cancel" class="xc-btn xc-btn-ghost">Cancelar</button>
                <button type="submit" id="xc-create-submit" class="xc-btn xc-btn-primary">Crear</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    `;

    uiRoot.querySelector('#xc-logout-btn')?.addEventListener('click', () => {
      state.session = null;
      state.activeCharacter = null;
      router.go('login');
    });

    uiRoot.querySelectorAll('.xc-slot-pill[data-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedIndex = Number(btn.dataset.idx);
        showCharacter3D(state.characters[selectedIndex]);
        renderUI();
      });
    });

    uiRoot.querySelector('#xc-char-vanity')?.addEventListener('click', () => {
      if (activeHero?.rig?.setShowVanity) {
        activeHero.rig.setShowVanity(!activeHero.rig.getShowVanity());
        renderUI();
      }
    });

    uiRoot.querySelector('#xc-enter-btn')?.addEventListener('click', () => {
      const chosen = state.characters[selectedIndex];
      if (!chosen) return;
      state.activeCharacter = chosen;
      router.go('room', { character: chosen });
    });

    // Create modal logic
    const modal = uiRoot.querySelector('#xc-create-modal');
    let pickedHair = null;
    let pickedOutfit = null;

    uiRoot.querySelector('#xc-create-open')?.addEventListener('click', () => {
      modal.classList.remove('hidden');
      uiRoot.querySelector('#xc-new-name')?.focus();
    });
    uiRoot.querySelector('#xc-create-cancel')?.addEventListener('click', () => {
      modal.classList.add('hidden');
    });

    uiRoot.querySelectorAll('#xc-hair-swatches .xc-swatch').forEach((b) => {
      b.addEventListener('click', () => {
        uiRoot.querySelectorAll('#xc-hair-swatches .xc-swatch').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        pickedHair = b.dataset.col || null;
      });
    });
    uiRoot.querySelectorAll('#xc-outfit-swatches .xc-swatch').forEach((b) => {
      b.addEventListener('click', () => {
        uiRoot.querySelectorAll('#xc-outfit-swatches .xc-swatch').forEach((x) => x.classList.remove('active'));
        b.classList.add('active');
        pickedOutfit = b.dataset.col || null;
      });
    });

    uiRoot.querySelector('#xc-create-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = uiRoot.querySelector('#xc-create-err');
      const submitBtn = uiRoot.querySelector('#xc-create-submit');
      errEl.classList.add('hidden');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Creando…';

      try {
        const name = uiRoot.querySelector('#xc-new-name').value;
        const classId = Number(uiRoot.querySelector('#xc-new-class').value) || 1;
        const gender = Number(uiRoot.querySelector('#xc-new-gender')?.value ?? 1);
        const classObj = CLASSES.find((c) => c.id === classId) || CLASSES[0];
        const created = await services.api.createCharacter({
          name,
          classId,
          className: classObj.label,
          gender,
          look: { hair: pickedHair, outfit: pickedOutfit },
        });
        if (disposed) return;
        state.characters = [...state.characters, created];
        selectedIndex = state.characters.length - 1;
        showCharacter3D(created);
        renderUI();
      } catch (err) {
        errEl.textContent = err.message || 'No se pudo crear el personaje.';
        errEl.classList.remove('hidden');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Crear';
      }
    });
  }

  return {
    renders3D: true,

    async mount() {
      buildStage();
      engine.canvas.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);

      state.characters = await services.api.getCharacters();
      if (disposed) return;

      if (state.activeCharacter) {
        const idx = state.characters.findIndex((c) => c.id === state.activeCharacter.id);
        if (idx >= 0) selectedIndex = idx;
      }
      if (selectedIndex >= state.characters.length) selectedIndex = 0;

      showCharacter3D(state.characters[selectedIndex] || null);
      renderUI();
    },

    update(dt) {
      if (activeHero) {
        activeHero.root.rotation.y = rotY;
        activeHero.anim.speed = 0;
        activeHero.anim.update(dt, engine.camera);
      }
    },

    unmount() {
      disposed = true;
      engine.canvas.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      engine.scene.remove(root);
      disposeTree(root);
      activeHero = null;
    },
  };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
