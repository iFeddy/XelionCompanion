// Browser-native Fiesta Online (.shmd + .ini + .HTD/.HTDG + .shbd + Gamebryo .nif/.dds/.bmp) Map Loader.
// Zero .glb/.png offline converters: renders MHBasic ("Cuarto Simple") and any resmap/ field 1:1 in Three.js.
import * as THREE from 'three';
import { fetchNif, buildNifObject } from './NifLoader.js';
import { loadDdsTexture, decodeBmpRgba } from './DdsDecoder.js';
import { NavGrid } from '../world/colliders.js';
import { disposeTree } from '../title/scenery.js';
import { clamp } from '../core/utils.js';

export const FIESTA_SCALE = 0.028; // Matches FiestaCharacterBuilder.js (1:1 character-to-world scale)
const TILE_UNITS = 50.0 / 8.0;     // 6.25 Fiesta units per .shbd collision tile (Zone.exe 0x0049DF70)

function parseShbdBuffer(arrayBuffer) {
  if (!arrayBuffer || arrayBuffer.byteLength < 8) return null;
  const dv = new DataView(arrayBuffer);
  const rowBytes = dv.getUint32(0, true);
  const heightTiles = dv.getUint32(4, true);
  const widthTiles = rowBytes * 8;
  const expected = 8 + rowBytes * heightTiles;
  if (rowBytes === 0 || heightTiles === 0 || arrayBuffer.byteLength < expected) return null;
  const data = new Uint8Array(arrayBuffer, 8, rowBytes * heightTiles);

  const isTileBlocked = (tx, ty) => {
    if (tx < 0 || ty < 0 || tx >= widthTiles || ty >= heightTiles) return true;
    const byteIdx = ty * rowBytes + (tx >> 3);
    return (data[byteIdx] & (1 << (tx & 7))) !== 0;
  };

  const worldToTile = (fx, fy) => [
    Math.floor((fx * 8.0) / 50.0),
    Math.floor((fy * 8.0) / 50.0),
  ];

  const tileToWorld = (tx, ty) => [
    (tx + 0.5) * TILE_UNITS,
    (ty + 0.5) * TILE_UNITS,
  ];

  const isWorldBlocked = (fx, fy) => {
    const [tx, ty] = worldToTile(fx, fy);
    return isTileBlocked(tx, ty);
  };

  const findNearestWalkableTile = (startTX, startTY, maxR = 64) => {
    if (!isTileBlocked(startTX, startTY)) return [startTX, startTY];
    for (let r = 1; r <= maxR; r++) {
      for (let x = startTX - r; x <= startTX + r; x++) {
        if (!isTileBlocked(x, startTY - r)) return [x, startTY - r];
        if (!isTileBlocked(x, startTY + r)) return [x, startTY + r];
      }
      for (let y = startTY - r + 1; y < startTY + r; y++) {
        if (!isTileBlocked(startTX - r, y)) return [startTX - r, y];
        if (!isTileBlocked(startTX + r, y)) return [startTX + r, y];
      }
    }
    return [startTX, startTY];
  };

  return {
    rowBytes,
    widthTiles,
    heightTiles,
    data,
    isTileBlocked,
    isWorldBlocked,
    worldToTile,
    tileToWorld,
    findNearestWalkableTile,
  };
}

function computeWalkableRegion(shbd, regenFX, regenFY) {
  if (!shbd) {
    return {
      spawnFX: regenFX,
      spawnFY: regenFY,
      minFX: regenFX - 1200,
      maxFX: regenFX + 1200,
      minFY: regenFY - 1200,
      maxFY: regenFY + 1200,
    };
  }

  const [rawTX, rawTY] = shbd.worldToTile(regenFX, regenFY);
  const [spTX, spTY] = shbd.findNearestWalkableTile(rawTX, rawTY, 96);
  const [spawnFX, spawnFY] = (spTX === rawTX && spTY === rawTY)
    ? [regenFX, regenFY]
    : shbd.tileToWorld(spTX, spTY);

  // Flood-fill connected walkable region from spawn (capped at 450k tiles so open-world cities stay bounded too)
  const w = shbd.widthTiles;
  const h = shbd.heightTiles;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(Math.min(w * h, 500000));
  let head = 0;
  let tail = 0;

  let minTX = spTX;
  let maxTX = spTX;
  let minTY = spTY;
  let maxTY = spTY;

  if (!shbd.isTileBlocked(spTX, spTY)) {
    const startIdx = spTY * w + spTX;
    visited[startIdx] = 1;
    queue[tail++] = startIdx;

    while (head < tail && tail < queue.length - 8) {
      const cur = queue[head++];
      const cx = cur % w;
      const cy = (cur / w) | 0;
      if (cx < minTX) minTX = cx;
      if (cx > maxTX) maxTX = cx;
      if (cy < minTY) minTY = cy;
      if (cy > maxTY) maxTY = cy;

      // Limit flood radius to ~3600 Fiesta units (~100m) around spawn so huge maps stay snappy
      if (Math.abs(cx - spTX) > 580 || Math.abs(cy - spTY) > 580) continue;

      const neighbors = [
        cx > 0 ? cur - 1 : -1,
        cx + 1 < w ? cur + 1 : -1,
        cy > 0 ? cur - w : -1,
        cy + 1 < h ? cur + w : -1,
      ];
      for (let k = 0; k < 4; k++) {
        const ni = neighbors[k];
        if (ni < 0 || visited[ni]) continue;
        const nx = ni % w;
        const ny = (ni / w) | 0;
        if (shbd.isTileBlocked(nx, ny)) continue;
        visited[ni] = 1;
        queue[tail++] = ni;
      }
    }
  }

  return {
    spawnFX,
    spawnFY,
    minFX: minTX * TILE_UNITS,
    maxFX: (maxTX + 1) * TILE_UNITS,
    minFY: minTY * TILE_UNITS,
    maxFY: (maxTY + 1) * TILE_UNITS,
  };
}

class ShbdColliders {
  constructor(shbd, playable, threeToFiestaXZ) {
    this.shbd = shbd;
    this.playable = playable;
    this.threeToFiestaXZ = threeToFiestaXZ;
    this.boxes = [];
    this.circles = [];
  }

  _pointBlocked(x, z) {
    if (Math.abs(x) > this.playable || Math.abs(z) > this.playable) return true;
    if (!this.shbd) return false;
    const { fx, fy } = this.threeToFiestaXZ(x, z);
    return this.shbd.isWorldBlocked(fx, fy);
  }

  blocked(x, z, r = 0.24) {
    if (this._pointBlocked(x, z)) return true;
    const probe = Math.min(r, 0.22);
    if (probe <= 0.02) return false;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      if (this._pointBlocked(x + Math.cos(a) * probe, z + Math.sin(a) * probe)) return true;
    }
    return false;
  }

  resolve(x, z, r = 0.3) {
    const P = this.playable;
    x = clamp(x, -P, P);
    z = clamp(z, -P, P);
    if (!this.shbd) return { x, z };

    const rad = Math.min(r, 0.24);
    for (let iter = 0; iter < 3; iter++) {
      let pushX = 0;
      let pushZ = 0;
      let hits = 0;
      for (let k = 0; k < 8; k++) {
        const a = (k * Math.PI) / 4;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        if (this._pointBlocked(x + ca * rad, z + sa * rad)) {
          pushX -= ca;
          pushZ -= sa;
          hits++;
        }
      }

      if (!hits && !this._pointBlocked(x, z)) break;

      const len = Math.hypot(pushX, pushZ);
      if (len > 1e-4) {
        const step = 0.09;
        x += (pushX / len) * step;
        z += (pushZ / len) * step;
      } else if (this._pointBlocked(x, z)) {
        // Center is inside a blocked tile: snap toward nearest walkable tile
        const { fx, fy } = this.threeToFiestaXZ(x, z);
        const [tx, ty] = this.shbd.worldToTile(fx, fy);
        const [nx, ny] = this.shbd.findNearestWalkableTile(tx, ty, 16);
        const [wfx, wfy] = this.shbd.tileToWorld(nx, ny);
        x += (wfx - fx) * FIESTA_SCALE;
        z -= (wfy - fy) * FIESTA_SCALE;
        break;
      }
    }

    return { x: clamp(x, -P, P), z: clamp(z, -P, P) };
  }
}

async function fetchArrayBufferOpt(url) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

function readHtdFloats(buf, count) {
  if (!buf || buf.byteLength < 4 + count * 4) return null;
  return new Float32Array(buf.slice(4, 4 + count * 4));
}

function makePackedSplatTexture(layersRgba, width, height) {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) {
        const src = layersRgba[c];
        if (!src) {
          out[dst + c] = 0;
          continue;
        }
        const sx = Math.min(src.width - 1, Math.floor((x / width) * src.width));
        const sy = Math.min(src.height - 1, Math.floor((y / height) * src.height));
        const sIdx = (sy * src.width + sx) * 4;
        // Fiesta blend BMPs are grayscale masks (R == G == B)
        out[dst + c] = src.rgba[sIdx];
      }
    }
  }
  const tex = new THREE.DataTexture(out, width, height, THREE.RGBAFormat);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

function createFiestaTerrainMaterial({ diffuseTextures, tileRepeats, maskTex0, maskTex1, hasVertexColors }) {
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
  white.colorSpace = THREE.SRGBColorSpace;
  white.needsUpdate = true;

  const zeroMask = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, THREE.RGBAFormat);
  zeroMask.needsUpdate = true;

  const tDiff = Array.from({ length: 6 }, (_, i) => {
    const t = diffuseTextures[i] || white;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.needsUpdate = true;
    return t;
  });

  const uRep = Array.from({ length: 6 }, (_, i) => tileRepeats[i] || 48.0);
  const layerCount = Math.min(6, diffuseTextures.length);

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.92,
    metalness: 0.02,
    vertexColors: Boolean(hasVertexColors),
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSplat0 = { value: tDiff[0] };
    shader.uniforms.uSplat1 = { value: tDiff[1] };
    shader.uniforms.uSplat2 = { value: tDiff[2] };
    shader.uniforms.uSplat3 = { value: tDiff[3] };
    shader.uniforms.uSplat4 = { value: tDiff[4] };
    shader.uniforms.uSplat5 = { value: tDiff[5] };
    shader.uniforms.uMask0 = { value: maskTex0 || zeroMask };
    shader.uniforms.uMask1 = { value: maskTex1 || zeroMask };
    shader.uniforms.uRep0 = { value: uRep[0] };
    shader.uniforms.uRep1 = { value: uRep[1] };
    shader.uniforms.uRep2 = { value: uRep[2] };
    shader.uniforms.uRep3 = { value: uRep[3] };
    shader.uniforms.uRep4 = { value: uRep[4] };
    shader.uniforms.uRep5 = { value: uRep[5] };
    shader.uniforms.uLayerCount = { value: layerCount };

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vSplatUv;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvSplatUv = uv;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vSplatUv;
        uniform sampler2D uSplat0, uSplat1, uSplat2, uSplat3, uSplat4, uSplat5;
        uniform sampler2D uMask0, uMask1;
        uniform float uRep0, uRep1, uRep2, uRep3, uRep4, uRep5;
        uniform float uLayerCount;`,
      )
      .replace(
        '#include <map_fragment>',
        `if (uLayerCount > 0.5) {
          vec4 col = texture2D(uSplat0, vSplatUv * uRep0);
          vec4 m0 = texture2D(uMask0, vSplatUv);
          vec4 m1 = texture2D(uMask1, vSplatUv);
          if (uLayerCount > 1.5) col = mix(col, texture2D(uSplat1, vSplatUv * uRep1), m0.r);
          if (uLayerCount > 2.5) col = mix(col, texture2D(uSplat2, vSplatUv * uRep2), m0.g);
          if (uLayerCount > 3.5) col = mix(col, texture2D(uSplat3, vSplatUv * uRep3), m0.b);
          if (uLayerCount > 4.5) col = mix(col, texture2D(uSplat4, vSplatUv * uRep4), m0.a);
          if (uLayerCount > 5.5) col = mix(col, texture2D(uSplat5, vSplatUv * uRep5), m1.r);
          diffuseColor.rgb *= col.rgb;
        }`,
      );
  };

  mat.customProgramCacheKey = () => `fiesta-terrain-splat-${layerCount}-${hasVertexColors ? 1 : 0}`;
  return { mat, ownedTextures: [white, zeroMask, maskTex0, maskTex1].filter(Boolean) };
}

function cloneStaticNifHierarchy(srcRoot) {
  const clone = srcRoot.clone(true);
  return clone;
}

export async function createFiestaMap(engine, mapData, apiBaseUrl = 'http://localhost:3001') {
  const fullUrl = (u) => (!u ? null : u.startsWith('http') ? u : `${apiBaseUrl}${u}`);
  const makeTexResolver = (dirRel) => (texFile, _hint, useExternal) => {
    if (!useExternal || !texFile) return null;
    return `${apiBaseUrl}/api/map-tex?dir=${encodeURIComponent(dirRel || '')}&mapDir=${encodeURIComponent(mapData.mapDirRel || '')}&file=${encodeURIComponent(texFile)}`;
  };

  const root = new THREE.Group();
  root.name = `world:fiesta:${mapData.mapName}`;
  const ownedDisposables = [];
  const updaters = [];

  // 1. Load .shbd collision grid & heightmaps (.HTD + .HTDG + vertexColor BMP) in parallel
  const tMeta = mapData.terrain;
  const gridW = tMeta?.width || 257;
  const gridH = tMeta?.height || 257;
  const stepX = tMeta?.oneBlockWidth || 50;
  const stepY = tMeta?.oneBlockHeight || 50;
  const totalVerts = gridW * gridH;

  const [shbdBuf, htdBuf, htdgBuf, vcolBuf] = await Promise.all([
    fetchArrayBufferOpt(fullUrl(mapData.shbdUrl)),
    fetchArrayBufferOpt(fullUrl(tMeta?.htdUrl)),
    fetchArrayBufferOpt(fullUrl(tMeta?.htdgUrl)),
    fetchArrayBufferOpt(fullUrl(tMeta?.vertexColorUrl)),
  ]);

  const shbd = parseShbdBuffer(shbdBuf);
  const region = computeWalkableRegion(shbd, mapData.regenX ?? 5658, mapData.regenY ?? 4244);

  const heights = readHtdFloats(htdBuf, totalVerts) || new Float32Array(totalVerts);
  const htdg = readHtdFloats(htdgBuf, totalVerts);
  if (htdg) {
    for (let i = 0; i < totalVerts; i++) heights[i] += htdg[i];
  }

  const sampleTerrainFZ = (fx, fy) => {
    const gx = clamp(fx / stepX, 0, gridW - 1.001);
    const gy = clamp(fy / stepY, 0, gridH - 1.001);
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const tx = gx - ix;
    const ty = gy - iy;
    const h00 = heights[iy * gridW + ix];
    const h10 = heights[iy * gridW + ix + 1];
    const h01 = heights[(iy + 1) * gridW + ix];
    const h11 = heights[(iy + 1) * gridW + ix + 1];
    const hx0 = h00 + (h10 - h00) * tx;
    const hx1 = h01 + (h11 - h01) * tx;
    return hx0 + (hx1 - hx0) * ty;
  };

  const centerFX = (region.minFX + region.maxFX) * 0.5;
  const centerFY = (region.minFY + region.maxFY) * 0.5;
  const baseFZ = sampleTerrainFZ(region.spawnFX, region.spawnFY);

  const fiestaToThree = (fx, fy, fz) => ({
    x: (fx - centerFX) * FIESTA_SCALE,
    y: (fz - baseFZ) * FIESTA_SCALE,
    z: -(fy - centerFY) * FIESTA_SCALE,
  });

  const threeToFiestaXZ = (tx, tz) => ({
    fx: centerFX + tx / FIESTA_SCALE,
    fy: centerFY - tz / FIESTA_SCALE,
  });

  // 2. Scene atmosphere & lighting from .shmd (bright sunlit Fiesta palette)
  const bg = mapData.lighting?.backgroundColor || [0.45, 0.72, 1.0];
  const fogArr = mapData.lighting?.fog || [0.6, 0.45, 0.72, 1.0];
  const skyColor = new THREE.Color(
    clamp(bg[0] ?? 0.45, 0, 1),
    clamp(bg[1] ?? 0.72, 0, 1),
    clamp(bg[2] ?? 1.0, 0, 1),
  );
  const fogColor = new THREE.Color(
    clamp(fogArr[1] ?? bg[0] ?? 0.5, 0, 1),
    clamp(fogArr[2] ?? bg[1] ?? 0.75, 0, 1),
    clamp(fogArr[3] ?? bg[2] ?? 1.0, 0, 1),
  );
  const frustumMeters = Math.max(95, (mapData.lighting?.frustum || 5000) * FIESTA_SCALE);

  engine.scene.background = skyColor;
  engine.scene.fog = new THREE.Fog(fogColor, frustumMeters * 0.55, frustumMeters * 1.65);
  engine.hemi.color.set('#e8f3ff');
  engine.hemi.groundColor.set('#7b6d58');
  engine.hemi.intensity = 1.25;
  engine.sun.color.set('#fff3dc');
  engine.sun.intensity = 2.35;
  engine.sunDir.set(-0.48, 0.82, 0.32).normalize();

  // Gamebryo Z-up -> Three.js Y-up root container (identical transform to FiestaCharacterBuilder.js!)
  const fiestaSpace = new THREE.Group();
  fiestaSpace.name = 'FiestaMapZUpToYUp';
  fiestaSpace.rotation.x = -Math.PI / 2;
  fiestaSpace.scale.setScalar(FIESTA_SCALE);

  const worldOffset = new THREE.Group();
  worldOffset.name = 'FiestaMapWorldOffset';
  worldOffset.position.set(-centerFX, -centerFY, -baseFZ);
  fiestaSpace.add(worldOffset);
  root.add(fiestaSpace);

  // 3. Build 257x257 heightmap terrain mesh with 6-layer splatting + vertex colors
  let terrainMesh = null;
  if (htdBuf && tMeta) {
    const pos = new Float32Array(totalVerts * 3);
    const nrm = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);

    let vcolDecoded = null;
    if (vcolBuf) {
      try { vcolDecoded = decodeBmpRgba(vcolBuf); } catch { /* ignore */ }
    }
    const cols = vcolDecoded ? new Float32Array(totalVerts * 3) : null;

    for (let iy = 0; iy < gridH; iy++) {
      for (let ix = 0; ix < gridW; ix++) {
        const vi = iy * gridW + ix;
        const fx = ix * stepX;
        const fy = iy * stepY;
        const fz = heights[vi];
        pos[vi * 3] = fx;
        pos[vi * 3 + 1] = fy;
        pos[vi * 3 + 2] = fz;

        uvs[vi * 2] = ix / (gridW - 1);
        uvs[vi * 2 + 1] = iy / (gridH - 1);

        const hL = heights[iy * gridW + Math.max(0, ix - 1)];
        const hR = heights[iy * gridW + Math.min(gridW - 1, ix + 1)];
        const hD = heights[Math.max(0, iy - 1) * gridW + ix];
        const hU = heights[Math.min(gridH - 1, iy + 1) * gridW + ix];
        const nx = (hL - hR) / (2 * stepX);
        const ny = (hD - hU) / (2 * stepY);
        const nz = 1.0;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nrm[vi * 3] = nx / nl;
        nrm[vi * 3 + 1] = ny / nl;
        nrm[vi * 3 + 2] = nz / nl;

        if (cols && vcolDecoded) {
          const cx = Math.min(vcolDecoded.width - 1, ix);
          const cy = Math.min(vcolDecoded.height - 1, iy);
          const ci = (cy * vcolDecoded.width + cx) * 4;
          // Soft blend with white so baked shadows add depth without crushing PBR lighting
          cols[vi * 3] = Math.min(1, (vcolDecoded.rgba[ci] / 255) * 1.15 + 0.12);
          cols[vi * 3 + 1] = Math.min(1, (vcolDecoded.rgba[ci + 1] / 255) * 1.15 + 0.12);
          cols[vi * 3 + 2] = Math.min(1, (vcolDecoded.rgba[ci + 2] / 255) * 1.15 + 0.12);
        }
      }
    }

    const quadCount = (gridW - 1) * (gridH - 1);
    const indices = new Uint32Array(quadCount * 6);
    let ptr = 0;
    for (let iy = 0; iy < gridH - 1; iy++) {
      for (let ix = 0; ix < gridW - 1; ix++) {
        const a = iy * gridW + ix;
        const b = a + 1;
        const c = a + gridW;
        const d = c + 1;
        indices[ptr++] = a;
        indices[ptr++] = b;
        indices[ptr++] = d;
        indices[ptr++] = a;
        indices[ptr++] = d;
        indices[ptr++] = c;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (cols) geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.setIndex(new THREE.BufferAttribute(indices, 1));

    const layers = (tMeta.layers || []).slice(0, 6);
    const [diffuseTextures, blendBuffers] = await Promise.all([
      Promise.all(layers.map((l) => loadDdsTexture(fullUrl(l.diffuseUrl)))),
      Promise.all(layers.map((l, idx) => (idx === 0 ? Promise.resolve(null) : fetchArrayBufferOpt(fullUrl(l.blendUrl))))),
    ]);

    const blendDecoded = blendBuffers.map((b) => {
      if (!b) return null;
      try { return decodeBmpRgba(b); } catch { return null; }
    });

    const maskTex0 = makePackedSplatTexture(
      [blendDecoded[1], blendDecoded[2], blendDecoded[3], blendDecoded[4]],
      256,
      256,
    );
    const maskTex1 = makePackedSplatTexture(
      [blendDecoded[5], null, null, null],
      256,
      256,
    );

    const tileRepeats = layers.map((l) => {
      const sc = Math.max(0.25, Number(l.uvScaleDiffuse || 5));
      return (l.width || gridW) / sc;
    });

    const { mat, ownedTextures } = createFiestaTerrainMaterial({
      diffuseTextures,
      tileRepeats,
      maskTex0,
      maskTex1,
      hasVertexColors: Boolean(cols),
    });

    terrainMesh = new THREE.Mesh(geo, mat);
    terrainMesh.name = 'FiestaTerrain';
    terrainMesh.receiveShadow = true;
    terrainMesh.castShadow = false;
    worldOffset.add(terrainMesh);
    ownedDisposables.push(geo, mat, ...ownedTextures);
  }

  // 4. Load Sky, Water, GroundObjects, and unique Prop NIFs in parallel
  const loadSingleNif = async (entry) => {
    const nif = await fetchNif(fullUrl(entry.url));
    return { nif, entry };
  };

  const [skyNifs, waterNifs, groundNifs, propNifs] = await Promise.all([
    Promise.all((mapData.sky || []).map(loadSingleNif)),
    Promise.all((mapData.water || []).map(loadSingleNif)),
    Promise.all((mapData.groundObjects || []).map(loadSingleNif)),
    Promise.all((mapData.props || []).map(loadSingleNif)),
  ]);

  // Sky dome (unlit, fog-exempt, tracks camera XZ)
  const skyGroup = new THREE.Group();
  skyGroup.name = 'FiestaSky';
  skyGroup.rotation.x = -Math.PI / 2;
  skyGroup.scale.setScalar(FIESTA_SCALE * 3.2);
  skyGroup.position.set(0, -14, 0);
  for (const { nif, entry } of skyNifs) {
    if (!nif) continue;
    const built = await buildNifObject(nif, {
      resolveTexUrl: makeTexResolver(entry.dirRel),
      externalBones: {},
    });
    built.root.traverse((o) => {
      if (o.isMesh && o.material) {
        const oldMat = o.material;
        const basic = new THREE.MeshBasicMaterial({
          map: oldMat.map || oldMat.uniforms?.uMap0?.value || null,
          color: oldMat.color || 0xffffff,
          side: THREE.DoubleSide,
          fog: false,
          depthWrite: false,
        });
        o.material = basic;
        o.castShadow = false;
        o.receiveShadow = false;
        o.renderOrder = -20;
        ownedDisposables.push(basic);
      }
    });
    skyGroup.add(built.root);
    if (built.update) updaters.push(built.update);
  }
  root.add(skyGroup);

  // Water NIFs (ocean + shoreline waves + pool water)
  for (const { nif, entry } of waterNifs) {
    if (!nif) continue;
    const built = await buildNifObject(nif, {
      resolveTexUrl: makeTexResolver(entry.dirRel),
      externalBones: {},
    });
    built.root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    worldOffset.add(built.root);
    if (built.update) updaters.push(built.update);
  }

  // GroundObjects (MHBasic.nif house/patio/pool/fence + mini_badak.nif distant seabed)
  const walkableGroundMeshes = [];
  for (const { nif, entry } of groundNifs) {
    if (!nif) continue;
    const built = await buildNifObject(nif, {
      resolveTexUrl: makeTexResolver(entry.dirRel),
      externalBones: {},
    });
    built.root.updateMatrixWorld(true);
    const localBox = new THREE.Box3().setFromObject(built.root);
    const isWalkableStructure = localBox.max.z > 100; // Exclude Z=-21 ocean seabed plane
    for (const m of built.meshes) {
      if (isWalkableStructure) {
        m.receiveShadow = true;
        m.castShadow = true;
        if (!m.material?.transparent) walkableGroundMeshes.push(m);
      } else {
        m.receiveShadow = false;
        m.castShadow = false;
      }
    }
    worldOffset.add(built.root);
    if (built.update) updaters.push(built.update);
  }

  // Prop instances from .shmd (flowers, trees, fences, house props, animated butterflies)
  const propsGroup = new THREE.Group();
  propsGroup.name = 'FiestaProps';
  worldOffset.add(propsGroup);

  for (const { nif, entry } of propNifs) {
    if (!nif || !entry.instances?.length) continue;
    const resolveTexUrl = makeTexResolver(entry.dirRel);
    const proto = await buildNifObject(nif, {
      resolveTexUrl,
      externalBones: {},
    });

    const applyInstanceTransform = (obj, inst) => {
      const [ix, iy, iz, qx, qy, qz, qw, sc] = inst;
      obj.position.set(ix, iy, iz);
      obj.quaternion.set(qx, qy, qz, qw).normalize();
      obj.scale.setScalar(sc > 0 ? sc : 1);
    };

    if (!proto.update) {
      // Static prop: reuse exact BufferGeometry & Material across all clones
      for (let idx = 0; idx < entry.instances.length; idx++) {
        const instObj = idx === 0 ? proto.root : cloneStaticNifHierarchy(proto.root);
        applyInstanceTransform(instObj, entry.instances[idx]);
        propsGroup.add(instObj);
      }
    } else {
      // Animated prop (e.g. fluttering butterflies): build per-instance controller with staggered phase!
      applyInstanceTransform(proto.root, entry.instances[0]);
      propsGroup.add(proto.root);
      updaters.push(proto.update);

      const extraInstances = await Promise.all(
        entry.instances.slice(1).map(async (inst, idx) => {
          const b = await buildNifObject(nif, { resolveTexUrl, externalBones: {} });
          applyInstanceTransform(b.root, inst);
          if (b.update) {
            // Advance initial phase so butterflies don't flap identically
            b.update(((idx + 1) * 0.41) % 3.7, null);
          }
          return b;
        }),
      );
      for (const b of extraInstances) {
        propsGroup.add(b.root);
        if (b.update) updaters.push(b.update);
      }
    }
  }

  engine.scene.add(root);
  root.updateMatrixWorld(true);

  // Precompute world-space XZ AABB of walkable GroundObjects (MHBasic.nif) for fast O(1) floor/ceiling culling
  const groundObjBox = new THREE.Box3();
  if (walkableGroundMeshes.length) {
    for (const m of walkableGroundMeshes) groundObjBox.expandByObject(m);
  }

  const downRay = new THREE.Raycaster();
  const upRay = new THREE.Raycaster();
  const DOWN_DIR = new THREE.Vector3(0, -1, 0);
  const UP_DIR = new THREE.Vector3(0, 1, 0);
  const rayOrigin = new THREE.Vector3();

  const terrainHeightAt = (x, z) => {
    const { fx, fy } = threeToFiestaXZ(x, z);
    return (sampleTerrainFZ(fx, fy) - baseFZ) * FIESTA_SCALE;
  };

  const inGroundObjXZ = (x, z, pad = 0.6) => (
    walkableGroundMeshes.length > 0 &&
    x >= groundObjBox.min.x - pad &&
    x <= groundObjBox.max.x + pad &&
    z >= groundObjBox.min.z - pad &&
    z <= groundObjBox.max.z + pad
  );

  const deckAt = (x, z, refY) => {
    if (!inGroundObjXZ(x, z)) return null;
    const baseH = terrainHeightAt(x, z);
    const probeTop = (refY !== undefined ? refY : baseH) + 1.35;
    rayOrigin.set(x, probeTop, z);
    downRay.set(rayOrigin, DOWN_DIR);
    downRay.near = 0.01;
    downRay.far = 5.5;
    const hits = downRay.intersectObjects(walkableGroundMeshes, false);
    let bestY = null;
    for (const h of hits) {
      if (h.point.y < baseH - 2.2) continue;
      if (bestY === null || h.point.y > bestY) bestY = h.point.y;
    }
    return bestY;
  };

  const groundAt = (x, z, refY) => {
    const baseH = terrainHeightAt(x, z);
    const deckY = deckAt(x, z, refY);
    return deckY !== null ? deckY : baseH;
  };

  const ceilingAt = (pos) => {
    if (!pos || !inGroundObjXZ(pos.x, pos.z, 1.2)) return null;
    rayOrigin.set(pos.x, pos.y + 1.05, pos.z);
    upRay.set(rayOrigin, UP_DIR);
    upRay.near = 0.05;
    upRay.far = 7.5;
    const hits = upRay.intersectObjects(walkableGroundMeshes, false);
    if (!hits.length) return null;
    return hits[0].point.y - 0.35;
  };

  const playable = Math.ceil(
    Math.max(
      Math.abs(region.maxFX - centerFX),
      Math.abs(region.minFX - centerFX),
      Math.abs(region.maxFY - centerFY),
      Math.abs(region.minFY - centerFY),
    ) * FIESTA_SCALE + 3.0,
  );

  const terrain = {
    size: playable * 2 + 2,
    heightAt: (x, z) => groundAt(x, z),
    groundAt,
    deckAt: (x, z) => deckAt(x, z),
    isWater: () => false, // Walkability is governed authoritatively by .shbd
    slopeAt: (x, z) => {
      const e = 0.35;
      const dx = (terrainHeightAt(x + e, z) - terrainHeightAt(x - e, z)) / (2 * e);
      const dz = (terrainHeightAt(x, z + e) - terrainHeightAt(x, z - e)) / (2 * e);
      return Math.hypot(dx, dz) * 0.45; // Let .shbd control steep walkable ramps
    },
  };

  const colliders = new ShbdColliders(shbd, playable, threeToFiestaXZ);
  const navCell = playable > 80 ? 0.65 : 0.4;
  const nav = new NavGrid(terrain, colliders, navCell);

  const spawnThree = fiestaToThree(region.spawnFX, region.spawnFY, sampleTerrainFZ(region.spawnFX, region.spawnFY));
  const spawnY = groundAt(spawnThree.x, spawnThree.z, spawnThree.y);

  const pickTargets = [terrainMesh, ...walkableGroundMeshes].filter(Boolean);

  function pickGround(raycaster, maxRefY = Infinity) {
    if (!pickTargets.length) return null;
    const hits = raycaster.intersectObjects(pickTargets, false);
    if (!hits.length) return null;
    // If clicking through a house roof from outside/above, prefer a walkable floor hit underneath!
    for (const h of hits) {
      if (h.point.y <= maxRefY + 2.4 && nav.nearestWalkable(h.point.x, h.point.z, 6)) {
        return h.point.clone();
      }
    }
    return hits[0].point.clone();
  }

  return {
    id: mapData.mapName,
    name: mapData.name || mapData.mapName,
    isFiestaMap: true,
    root,
    terrain,
    colliders,
    nav,
    halfSize: playable,
    ceilingAt,
    pickGround,
    spawn: { x: spawnThree.x, y: spawnY, z: spawnThree.z, rotY: 0 },
    update(dt, camera) {
      if (camera && skyGroup) {
        skyGroup.position.x = camera.position.x;
        skyGroup.position.z = camera.position.z;
      }
      for (let i = 0; i < updaters.length; i++) {
        updaters[i](dt, camera);
      }
    },
    dispose() {
      engine.scene.remove(root);
      disposeTree(root);
      for (const d of ownedDisposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
    },
  };
}
