// Screen 1: Loading — checks version.json (autoupdate), pings mirror API, and preloads base 3D assets.
export function createLoadingScreen({ uiRoot, state, services, router }) {
  return {
    renders3D: false,

    async mount() {
      uiRoot.innerHTML = `
        <div class="xc-screen xc-loading">
          <div class="xc-card xc-loading-box">
            <div class="xc-brand-badge">XELION ONLINE</div>
            <h1 class="xc-title">XelionCompanion</h1>
            <p class="xc-subtitle">Visor 3D Interactivo · v${state.appVersion}</p>
            <div class="xc-progress-track">
              <div class="xc-progress-fill" id="xc-load-fill"></div>
            </div>
            <div class="xc-load-status" id="xc-load-status">Iniciando…</div>
            <div id="xc-update-box" class="xc-update-box hidden"></div>
          </div>
        </div>
      `;

      const fill = uiRoot.querySelector('#xc-load-fill');
      const status = uiRoot.querySelector('#xc-load-status');
      const updateBox = uiRoot.querySelector('#xc-update-box');

      const setProgress = (pct, text) => {
        if (fill) fill.style.width = `${pct}%`;
        if (status) status.textContent = text;
      };

      try {
        setProgress(10, 'Verificando actualizaciones…');
        const upd = await services.updater.checkUpdate(state.versionUrl);
        if (upd.updateAvailable && upd.mandatory) {
          setProgress(100, `Nueva versión disponible: v${upd.latestVersion}`);
          updateBox.classList.remove('hidden');
          updateBox.innerHTML = `
            <p>Actualización obligatoria (${upd.currentVersion} → ${upd.latestVersion}).</p>
            ${upd.notes ? `<p class="xc-muted">${upd.notes}</p>` : ''}
            <button class="xc-btn xc-btn-primary" id="xc-btn-update">Descargar e instalar APK</button>
          `;
          updateBox.querySelector('#xc-btn-update')?.addEventListener('click', () => {
            services.updater.downloadAndInstall(upd.apkUrl);
          });
          return;
        }

        setProgress(22, 'Conectando con XelionCore…');
        await services.api.ping();

        if (state.manifestUrl) {
          setProgress(30, 'Sincronizando manifest de assets…');
          await services.assets.syncRemoteManifest(state.manifestUrl);
        }

        await services.assets.preloadBase((pct, text) => {
          setProgress(pct, text);
        });

        setProgress(100, '¡Listo!');
        await new Promise((r) => setTimeout(r, 220));
        await router.go('login');
      } catch (err) {
        console.error('[loadingScreen]', err);
        setProgress(100, `Error al iniciar: ${err.message}`);
        updateBox.classList.remove('hidden');
        updateBox.innerHTML = `<button class="xc-btn xc-btn-primary" id="xc-btn-retry">Reintentar</button>`;
        updateBox.querySelector('#xc-btn-retry')?.addEventListener('click', () => router.go('loading'));
      }
    },

    unmount() {},
  };
}
