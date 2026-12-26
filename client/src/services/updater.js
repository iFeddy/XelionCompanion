// Self-hosted APK autoupdate checker (version.json).
// Phase 4: wire Capacitor native plugin to download APK and launch FileProvider + REQUEST_INSTALL_PACKAGES.
import { APP_VERSION } from '../state.js';

function compareSemver(a, b) {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export const updater = {
  async checkUpdate(versionUrl) {
    if (!versionUrl) {
      return {
        updateAvailable: false,
        mandatory: false,
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        apkUrl: null,
        notes: '',
      };
    }

    try {
      const res = await fetch(versionUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const latest = data.version || APP_VERSION;
      const updateAvailable = compareSemver(latest, APP_VERSION) > 0;
      const mandatory = Boolean(data.minVersion && compareSemver(data.minVersion, APP_VERSION) > 0);
      return {
        updateAvailable,
        mandatory,
        currentVersion: APP_VERSION,
        latestVersion: latest,
        apkUrl: data.apkUrl || null,
        notes: data.notes || '',
      };
    } catch (err) {
      console.warn('[updater] No se pudo verificar version.json:', err);
      return {
        updateAvailable: false,
        mandatory: false,
        currentVersion: APP_VERSION,
        latestVersion: APP_VERSION,
        apkUrl: null,
        notes: '',
      };
    }
  },

  async downloadAndInstall(apkUrl) {
    if (!apkUrl) return;
    // Fallback for now: opens APK URL directly; in Phase 4 this triggers native FileProvider installer.
    window.open(apkUrl, '_blank');
  },
};
