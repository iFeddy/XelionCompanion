# XelionCompanion — Plan de Arquitectura y Ejecución

App Android (APK distribuido fuera de Play Store) que funciona como visor/companion 3D interactivo para el servidor privado de Fiesta Online (**XelionCore**).

## Estructura del Proyecto

```text
XelionCompanion/
├── PLAN.md                      # Este plan de ejecución y arquitectura
├── .gitignore
├── client/                      # Base 3D Three.js + Vite (adaptada de roumen-online) + Capacitor Android
│   ├── android/                 # Proyecto Android nativo generado por Capacitor
│   ├── public/                  # Assets base (.glb del personaje + animaciones mocap)
│   ├── src/
│   │   ├── main.js              # Bootstrap de Engine único + Router
│   │   ├── router.js            # Router de 4 pantallas + loop RAF central
│   │   ├── state.js             # Estado global de sesión y personaje activo
│   │   ├── services/            # apiClient (mock/API), assetManager, updater, pushService
│   │   ├── screens/             # loadingScreen, loginScreen, charactersScreen, roomScreen
│   │   ├── world/               # room.js (habitación 3D acotada) + colliders.js
│   │   ├── entities/            # Rig 3D, animaciones, outfit, armas, player (sin combate)
│   │   ├── core/                # Engine (optimizado móvil), Input (touch+mouse), FollowCamera
│   │   ├── game/                # game.js, data.js (ítems/equipo), saves.js (mock)
│   │   └── ui/                  # icons.js, portrait.js, style.css
│   └── capacitor.config.json
├── server/                      # API mínima conectada a BD espejo aislada de producción
│   ├── db/
│   │   └── schema.sql           # Esquema exportado con mysqldump --no-data desde XelionCore
│   └── ...
└── tools/                       # Scripts y plantillas de assets (.glb/manifest.json) y release (version.json/APK)
```

---

## Flujo de Pantallas (`client/src/screens/`)

```text
[ 1. Loading ] ──(OK / versión vigente)──► [ 2. Login ] ──(omite server select)──► [ 3. Characters ] ──(entrar)──► [ 4. Room ]
      │                                         ▲                                          ▲                           │
      └─(update obligatorio → descarga APK)     └──────────────(logout)────────────────────┴──────(cambiar PJ)─────────┘
```

1. **Loading (`loadingScreen.js`)**: chequeo de `version.json` (autoupdate), ping a la API y precarga de assets base (`player.glb` + mocap, y en el futuro `manifest.json` remoto con caché).
2. **Login (`loginScreen.js`)**: branding **Xelion Online**, inicio de sesión contra BD espejo (mock mientras se desarrolla), inicialización de FCM y salto directo a `Characters` (solo 1 servidor).
3. **Characters (`charactersScreen.js`)**: escena 3D con los personajes de la cuenta y su apariencia/equipo + creación de personajes nuevos.
4. **Room (`roomScreen.js`)**: habitación 3D acotada (`12m × 12m`) con click-to-move táctil, cámara orbital por arrastre + pinch-to-zoom, e inspección/cambio de equipamiento. Sin mundo abierto, ni monstruos, ni NPCs, ni combate.

---

## Orden de Ejecución y Roadmap

### Fase 1 — Inicialización y Poda
- [x] Crear estructura raíz (`server/db/`, `tools/`, `.gitignore`, `PLAN.md`) e inicializar Git.
- [x] Clonar `NoahWiedemer/roumen-online` en `client/` y eliminar `client/.git`.
- [x] Podar assets pesados (`public/art`, `public/music`, modelos de monstruos/bosses/mundo) y módulos de mundo abierto, combate, NPCs, misiones y dev viewers.
- [x] Instalar dependencias npm + Capacitor (`@capacitor/core`, `@capacitor/cli`, `@capacitor/android`).

### Fase 2 — Adaptación 3D y Router de 4 Pantallas
- [x] Crear `client/src/world/room.js` (habitación 3D acotada compatible con `FollowCamera`, `Player` y `NavGrid`).
- [x] Adaptar `colliders.js`, `engine.js` (sombras optimizadas para Android), `input.js` (gestos táctiles: tap, drag 1 dedo, pinch 2 dedos), `data.js` y `player.js` (sin combate).
- [x] Implementar `router.js`, `state.js`, capa `services/` (`apiClient`, `assetManager`, `updater`, `pushService`) y las 4 pantallas (`loading`, `login`, `characters`, `room`).
- [x] Compilar con `npm run build` y generar `client/android/` con `npx cap add android && npx cap sync android`.

### Fase 3 — Backend Espejo (`server/`) y Herramientas (`tools/`)
- [x] Crear esqueleto de API REST mínima en `server/` con endpoints `/api/health`, `/api/auth/login`, `/api/characters`, `/api/characters/:id/equipment` y `/api/push/register`.
- [ ] Exportar esquema desde XelionCore con `mysqldump --no-data` hacia `server/db/schema.sql` y levantar BD espejo aislada.
- [ ] Mapear consultas SQL reales en `server/src/index.js` y cambiar `USE_MOCK = false` en `client/src/services/apiClient.js`.

### Fase 4 — Funcionalidades Obligatorias para Distribución Android (APK fuera de Play Store)
1. **Firebase Cloud Messaging (FCM)**:
   - Agregar `google-services.json` en `client/android/app/`.
   - Instalar `@capacitor/push-notifications`.
   - Pedir permiso `POST_NOTIFICATIONS` en Android 13+ y registrar token FCM en `server/`.
2. **Autoupdate propio**:
   - Crear `release.keystore` único (fuera de Git, con backup).
   - Publicar `version.json` + APK firmado desde `tools/`.
   - Implementar descarga del APK e instalación nativa con `FileProvider` y permiso `REQUEST_INSTALL_PACKAGES`.
3. **Assets propios de Fiesta Online**:
   - Convertir `.nif`/`.shn` a `.glb` optimizados (`gltfpack`) y servirlos con `manifest.json` + caché local para actualizar sin recompilar el APK.
