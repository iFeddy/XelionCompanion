// Base asset preloader (zero offline GLB converters: Fiesta .nif/.dds/.kf load natively on demand!).
import { preloadPlayerModel } from '../entities/playerModel.js';
import { preloadMocap } from '../entities/mocap.js';

let loaded = false;

export const assetManager = {
  async preloadBase(onProgress = () => {}) {
    if (loaded) {
      onProgress(100, 'Assets listos');
      return;
    }

    onProgress(55, 'Preparando motor Gamebryo NIF/DDS/KF…');
    try {
      // Keep fallback rig ready only in case a character has no fiestaRender metadata
      await Promise.all([preloadPlayerModel().catch(() => {}), preloadMocap().catch(() => {})]);
    } catch { /* ignore */ }

    loaded = true;
    onProgress(100, 'Motor listo');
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
