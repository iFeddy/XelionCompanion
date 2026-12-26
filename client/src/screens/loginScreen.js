// Screen 2: Logo + Login — authenticates against mirror DB API (or mock),
// initializes FCM push registration, and skips server selection straight to Characters.
export function createLoginScreen({ uiRoot, state, services, router }) {
  let disposed = false;

  return {
    renders3D: false,

    async mount() {
      const savedUser = localStorage.getItem('xelion-last-user') || '';

      uiRoot.innerHTML = `
        <div class="xc-screen xc-login">
          <div class="xc-card xc-login-card">
            <div class="xc-brand-badge">FIESTA ONLINE · XELIONCORE</div>
            <h1 class="xc-title">Xelion Online</h1>
            <p class="xc-subtitle">Companion 3D</p>

            <form id="xc-login-form" class="xc-form">
              <label class="xc-label">
                Usuario
                <input id="xc-user" class="xc-input" type="text" autocomplete="username" placeholder="Tu cuenta de Xelion" value="${escapeAttr(savedUser)}" required />
              </label>
              <label class="xc-label">
                Contraseña
                <input id="xc-pass" class="xc-input" type="password" autocomplete="current-password" placeholder="••••••••" required />
              </label>
              <div id="xc-login-error" class="xc-error hidden"></div>
              <button type="submit" id="xc-login-btn" class="xc-btn xc-btn-primary xc-btn-full">
                Iniciar Sesión
              </button>
            </form>

            <div class="xc-login-footer">
              <span>Servidor: <strong>XelionCore</strong></span>
              <span>${services.api.isMock ? 'Modo Prueba Local (Mock)' : 'BD Espejo'}</span>
            </div>
          </div>
        </div>
      `;

      const form = uiRoot.querySelector('#xc-login-form');
      const userEl = uiRoot.querySelector('#xc-user');
      const passEl = uiRoot.querySelector('#xc-pass');
      const errEl = uiRoot.querySelector('#xc-login-error');
      const btnEl = uiRoot.querySelector('#xc-login-btn');

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errEl.classList.add('hidden');
        btnEl.disabled = true;
        btnEl.textContent = 'Ingresando…';

        try {
          const session = await services.api.login(userEl.value, passEl.value);
          if (disposed) return;
          state.session = session;
          try { localStorage.setItem('xelion-last-user', session.username); } catch { /* ignore */ }
          services.push.init(services.api).catch(() => {});
          // Single server: skip server select and go straight to Characters
          await router.go('characters');
        } catch (err) {
          if (disposed) return;
          errEl.textContent = err.message || 'No se pudo iniciar sesión.';
          errEl.classList.remove('hidden');
          btnEl.disabled = false;
          btnEl.textContent = 'Iniciar Sesión';
        }
      });
    },

    unmount() {
      disposed = true;
    },
  };
}

function escapeAttr(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
