// XelionCompanion — entry point with a single WebGL Engine and 4-screen Router.
import { Engine } from './core/engine.js';
import { Audio } from './core/audio.js';
import { G } from './game/game.js';
import { Router } from './router.js';
import { createAppState } from './state.js';
import { createApiClient } from './services/apiClient.js';
import { assetManager } from './services/assetManager.js';
import { updater } from './services/updater.js';
import { pushService } from './services/pushService.js';

import { createLoadingScreen } from './screens/loadingScreen.js';
import { createLoginScreen } from './screens/loginScreen.js';
import { createCharactersScreen } from './screens/charactersScreen.js';
import { createRoomScreen } from './screens/roomScreen.js';

const canvas = document.getElementById('game');
const uiRoot = document.getElementById('screen-root');

const engine = new Engine(canvas, { shadows: true, bloom: false });
engine.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
engine.resize();

G.engine = engine;
G.scene = engine.scene;
G.camera = engine.camera;
G.audio = new Audio();
G.audio.sfxVol = 0.4;

const state = createAppState();
const api = createApiClient(state);

const router = new Router({
  engine,
  uiRoot,
  state,
  services: { api, assets: assetManager, updater, push: pushService },
  screens: {
    loading: createLoadingScreen,
    login: createLoginScreen,
    characters: createCharactersScreen,
    room: createRoomScreen,
  },
});

window.__xelion = { router, state, engine };
router.start();
router.go('loading');
