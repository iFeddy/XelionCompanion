// Global reactive-lite application state for XelionCompanion
export const APP_VERSION = '0.1.0';

export function createAppState() {
  return {
    appVersion: APP_VERSION,
    apiBaseUrl: import.meta.env.VITE_API_URL || 'http://10.0.2.2:3001',
    versionUrl: import.meta.env.VITE_VERSION_URL || '',
    manifestUrl: import.meta.env.VITE_MANIFEST_URL || '',
    session: null,           // { token, username, accountId }
    characters: [],          // [{ id, name, className, level, look, equipment, inventory }]
    activeCharacter: null,
  };
}
