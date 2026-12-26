// Firebase Cloud Messaging (FCM) service stub for sideloaded Android APKs.
// Phase 4: add google-services.json, install @capacitor/push-notifications,
// request POST_NOTIFICATIONS on Android 13+, and send FCM token to server/.
import { Capacitor } from '@capacitor/core';

export const pushService = {
  initialized: false,

  async init(apiClient) {
    if (this.initialized) return;
    if (!Capacitor.isNativePlatform()) {
      this.initialized = true;
      return;
    }

    // Native FCM registration hook (enabled once @capacitor/push-notifications + google-services.json are added)
    console.info('[pushService] Plataforma nativa detectada; listo para enlazar FCM.');
    this.initialized = true;
    void apiClient;
  },
};
