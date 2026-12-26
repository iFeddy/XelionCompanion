// Base 3D asset preloader + hook for future remote manifest.json caching (GLBs converted from .nif/.shn).
import { preloadPlayerModel, preloadSuit } from '../entities/playerModel.js';
import { preloadDualBlades } from '../entities/weapons.js';
import { preloadMocap } from '../entities/mocap.js';
import { preloadFiestaAvatar } from '../entities/fiestaAvatar.js';

let loaded = false;

export const assetManager = {
  async preloadBase(onProgress = () => {}) {
    if (loaded) {
      onProgress(100, 'Assets listos');
      return;
    }

    const tasks = [
      { pct: 35, label: 'Cargando modelos reales de Fiesta Online…', fn: () => preloadFiestaAvatar() },
      { pct: 60, label: 'Cargando modelo alternativo…', fn: () => preloadPlayerModel() },
      { pct: 80, label: 'Cargando animaciones…', fn: () => preloadMocap() },
      { pct: 95, label: 'Cargando equipamiento 3D…', fn: () => preloadDualBlades() },
    ];

    for (const t of tasks) {
      onProgress(t.pct, t.label);
      try {
        await t.fn();
      } catch (err) {
        console.warn(`[assetManager] Fallback en "${t.label}":`, err);
      }
    }

    loaded = true;
    onProgress(100, 'Assets listos');
  },

  // Future: compare remote manifest.json hashes against CacheStorage / Capacitor Filesystem
  async syncRemoteManifest(manifestUrl) {
    if (!manifestUrl) return { updated: 0 };
    try {
      const res = await fetch(manifestUrl, { cache: 'no-store' });
      if (!res.ok) return { updated: 0 };
      const manifest = await res.json();
      return { updated: 0, version: manifest.version || '0' };
    } catch (err) {
      console.warn('[assetManager] Manifest remoto no disponible:', err);
      return { updated: 0 };
    }
  },
};
