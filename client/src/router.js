// Screen router managing a single persistent WebGL Engine across Loading, Login, Characters, and Room.
import * as THREE from 'three';
import { G } from './game/game.js';

export class Router {
  constructor({ engine, uiRoot, state, services, screens }) {
    this.engine = engine;
    this.uiRoot = uiRoot;
    this.state = state;
    this.services = services;
    this.screens = screens;
    this.current = null;
    this.currentName = null;
    this.clock = new THREE.Clock();
    this._raf = null;
    this._navId = 0;
  }

  async go(name, params = {}) {
    const navId = ++this._navId;

    if (this.current) {
      const prev = this.current;
      this.current = null;
      this.currentName = null;
      await prev.unmount?.();
      this.uiRoot.innerHTML = '';
    }

    if (navId !== this._navId) return;

    const factory = this.screens[name];
    if (!factory) throw new Error(`Pantalla desconocida: ${name}`);

    const screen = factory({
      engine: this.engine,
      uiRoot: this.uiRoot,
      state: this.state,
      services: this.services,
      router: this,
    });

    this.current = screen;
    this.currentName = name;
    await screen.mount(params);
  }

  start() {
    if (this._raf) return;
    this.clock.start();
    const tick = () => {
      this._raf = requestAnimationFrame(tick);
      const dt = Math.min(this.clock.getDelta(), 0.05);
      G.time += dt;
      if (this.current) {
        this.current.update?.(dt);
        if (this.current.renders3D !== false) {
          this.engine.render();
        }
      }
    };
    tick();
  }

  stop() {
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
  }
}
