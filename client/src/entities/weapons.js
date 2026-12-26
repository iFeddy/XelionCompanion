// Dual blades. Robo Blades: robosword.glb is loaded once and baked into the weapon convention used by the rigs
// (grip at the origin, blade along +Y, see humanoid.buildSword); they keep the model's own colours and get a red /
// blue glow (glowing cutting edge, fresnel rim, soft camera-facing aura). Right hand = red, left hand = blue.
// Shop dual blades (daggers, sabers, fangs) are built procedurally in the same convention.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const BASE = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
const MODELS = { robosword: BASE + 'models/robosword.glb' };
const LENGTH = 1.08;       // blade + hilt length in metres
const GRIP_AT = 0.874;     // grip centre as a fraction from the tip (-X) to the pommel (+X) in the source model
const BLADE_FROM = 0.23;   // local y where the blade leaves the guard
const PROCEDURAL = ['dagger', 'saber', 'fang'];

export const bladeTime = { value: 0 };

const templates = {};
const loading = {};
export function dualBladesReady(model = 'robosword') { return PROCEDURAL.includes(model) || !!templates[model]; }
export function preloadDualBlades(model = 'robosword') {
  if (templates[model]) return Promise.resolve(templates[model]);
  if (!loading[model]) loading[model] = new GLTFLoader().loadAsync(MODELS[model]).then((g) => (templates[model] = prepare(g.scene)));
  return loading[model];
}

function prepare(scene) {
  let src = null;
  scene.updateMatrixWorld(true);
  scene.traverse((o) => { if (!src && o.isMesh) src = o; });
  const geo = src.geometry.clone();
  geo.applyMatrix4(src.matrixWorld);
  geo.computeBoundingBox();
  const bb = geo.boundingBox, len0 = bb.max.x - bb.min.x, s = LENGTH / len0;
  geo.translate(-(bb.min.x + len0 * GRIP_AT), -(bb.min.y + bb.max.y) / 2, -(bb.min.z + bb.max.z) / 2);
  geo.rotateZ(-Math.PI / 2);          // tip (-X) -> +Y
  geo.scale(s, s, s);
  geo.computeBoundingBox();
  // glow mask: 0 on grip / guard, rising to 1 along the blade, a touch brighter towards the tip
  const p = geo.attributes.position;
  const mask = new Float32Array(p.count);
  const top = geo.boundingBox.max.y;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const t = THREE.MathUtils.smoothstep(y, BLADE_FROM, BLADE_FROM + 0.1);
    mask[i] = t * (0.75 + 0.25 * (y - BLADE_FROM) / (top - BLADE_FROM));
  }
  geo.setAttribute('glowMask', new THREE.BufferAttribute(mask, 1));
  const mat = src.material.clone();      // the model's own colours: dark blade, silver edge and guard
  return { geo, mat, top, spine: bladeSpine(geo, top) };
}

// centre line of the curved blade (average of the vertices in slices along Y) with its half width per slice
function bladeSpine(geo, top) {
  const N = 16, p = geo.attributes.position;
  const sx = new Float32Array(N + 1), sz = new Float32Array(N + 1), cnt = new Float32Array(N + 1);
  const lo = new Float32Array(N + 1).fill(Infinity), hi = new Float32Array(N + 1).fill(-Infinity);
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (y < BLADE_FROM) continue;
    const k = Math.round(((y - BLADE_FROM) / (top - BLADE_FROM)) * N);
    sx[k] += p.getX(i); sz[k] += p.getZ(i); cnt[k]++;
    lo[k] = Math.min(lo[k], p.getX(i)); hi[k] = Math.max(hi[k], p.getX(i));
  }
  const raw = [];
  for (let k = 0; k <= N; k++) {
    if (cnt[k] < 12) continue;             // sparse slices (tip) give an unstable centre
    raw.push({ c: new THREE.Vector3(sx[k] / cnt[k], BLADE_FROM + ((top - BLADE_FROM) * k) / N, sz[k] / cnt[k]), w: Math.min(0.1, (hi[k] - lo[k]) / 2) });
  }
  // smooth the centre line and widths
  return raw.map((p, i) => {
    const a = raw[Math.max(0, i - 1)], b = raw[Math.min(raw.length - 1, i + 1)];
    return { c: p.c.clone().multiplyScalar(2).add(a.c).add(b.c).multiplyScalar(0.25), w: (2 * p.w + a.w + b.w) / 4 };
  });
}

// soft glow ribbon along the blade spine, turned towards the camera around the blade axis (a smooth aura
// from every angle, like the reference) — `pad` widens it beyond the blade, `additive` for the bright core
function glowRibbon(spine, color, { pad, strength, phase, additive, straight = false }) {
  const n = spine.length;
  const center = [], tangent = [], side = [], along = [], halfW = [], idx = [];
  // a wide ribbon on the curved tip would fold over on its inner side (a visible crease): wide ones use the
  // blade's overall direction for their cross-section
  const chord = spine[n - 1].c.clone().sub(spine[0].c).normalize();
  for (let i = 0; i < n; i++) {
    const a = spine[Math.max(0, i - 1)].c, b = spine[Math.min(n - 1, i + 1)].c;
    const t = straight ? chord : b.clone().sub(a).normalize();
    for (const s of [-1, 1]) {
      center.push(spine[i].c.x, spine[i].c.y, spine[i].c.z);
      tangent.push(t.x, t.y, t.z);
      side.push(s); along.push(i / (n - 1)); halfW.push(spine[i].w + pad);
    }
    if (i < n - 1) { const q = i * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(center, 3));   // (bounds only; the shader places it)
  g.setAttribute('center', new THREE.Float32BufferAttribute(center, 3));
  g.setAttribute('tangent', new THREE.Float32BufferAttribute(tangent, 3));
  g.setAttribute('side', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('along', new THREE.Float32BufferAttribute(along, 1));
  g.setAttribute('halfW', new THREE.Float32BufferAttribute(halfW, 1));
  g.setIndex(idx);
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uColor: { value: new THREE.Color(color) }, uTime: bladeTime, uPhase: { value: phase }, uStrength: { value: strength }, uAdd: { value: additive ? 1 : 0 } },
    vertexShader: `attribute vec3 center; attribute vec3 tangent; attribute float side; attribute float along; attribute float halfW;
      varying float vSide; varying float vAlong;
      void main(){
        vec3 c = (modelViewMatrix * vec4(center, 1.0)).xyz;
        vec3 t = normalize((modelViewMatrix * vec4(tangent, 0.0)).xyz);
        vec3 s = cross(t, normalize(-c));
        s = length(s) > 1e-4 ? normalize(s) : vec3(1.0, 0.0, 0.0);
        gl_Position = projectionMatrix * vec4(c + s * side * halfW, 1.0);
        vSide = side; vAlong = along;
      }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime, uPhase, uStrength, uAdd; varying float vSide; varying float vAlong;
      void main(){
        float e = 1.0 - vSide * vSide;
        float across = e * e * exp(-vSide * vSide * 1.6);              // exactly zero at the ribbon edges
        float ends = smoothstep(0.0, 0.14, vAlong) * (1.0 - smoothstep(0.82, 1.0, vAlong));
        float flow = 0.72 + 0.28 * sin(vAlong * 13.0 - uTime * 4.5 + uPhase);
        float a = across * ends * flow * uStrength;
        gl_FragColor = uAdd > 0.5 ? vec4(uColor * a, a) : vec4(uColor, clamp(a, 0.0, 0.8));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  return mesh;
}

// the blade keeps its original texture; only the bright silver cutting edge picks up the glow colour (a hot
// edge line like in the reference) with a slow shimmer travelling up the blade
function bladeMaterial(base, color, phase) {
  const m = base.clone();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGlow = { value: new THREE.Color(color) };
    sh.uniforms.uTime = bladeTime;
    sh.uniforms.uPhase = { value: phase };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float glowMask;\nvarying float vGlow;\nvarying float vY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glowMask;\nvY = position.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uGlow;\nuniform float uTime, uPhase;\nvarying float vGlow;\nvarying float vY;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        {
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float edge = smoothstep(0.16, 0.42, lum) * vGlow;               // silver edge texels on the blade only
          float flow = 0.65 + 0.35 * sin(vY * 14.0 - uTime * 5.0 + uPhase);
          diffuseColor.rgb *= 1.0 - edge * 0.55;                          // the glowing edge reads saturated, not pink
          totalEmissiveRadiance += uGlow * edge * 1.5 * flow;
          totalEmissiveRadiance += uGlow * vGlow * 0.035;                 // faint inner light on the dark body
        }`);
  };
  m.customProgramCacheKey = () => 'dual-blade-v2';
  return m;
}

// additive glow shell around the blade (the mesh inflated along its normals). `power` shapes the fresnel: high =
// a thin bright rim hugging the silhouette, low = a soft halo. Moving bands and small twinkles make it shimmer.
function shellMaterial(color, strength, phase, power = 1.6, twinkle = 0, additive = true) {
  return new THREE.ShaderMaterial({
    // additive = light added (bright core); otherwise a coloured veil that keeps its hue on bright backgrounds
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.FrontSide,
    uniforms: {
      uColor: { value: new THREE.Color(color) }, uTime: bladeTime, uStrength: { value: strength }, uPhase: { value: phase },
      uPower: { value: power }, uTwinkle: { value: twinkle }, uAdd: { value: additive ? 1 : 0 },
    },
    vertexShader: `attribute float glowMask; varying float vM; varying vec3 vN; varying vec3 vV; varying float vY; varying vec3 vP;
      void main(){
        vM = glowMask; vY = position.y; vP = position;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `uniform vec3 uColor; uniform float uTime, uStrength, uPhase, uPower, uTwinkle, uAdd;
      varying float vM; varying vec3 vN; varying vec3 vV; varying float vY; varying vec3 vP;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      void main(){
        // interpolated normals are not unit length: clamp, or pow() of a negative base yields NaN (black specks)
        float fr = pow(clamp(1.0 - abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0), uPower);
        float wave = 0.7 + 0.3 * sin(vY * 9.0 - uTime * 4.0 + uPhase);
        float band = smoothstep(0.92, 1.0, sin(vY * 3.0 - uTime * 2.6 + uPhase)) * 0.8;   // a glint sliding up the blade
        float a = vM * fr * (wave + band) * uStrength;
        if (uTwinkle > 0.0) {
          vec2 cell = floor(vec2(vY * 34.0, (vP.x + vP.z) * 34.0));
          float tw = step(0.965, hash(cell + floor(uTime * 7.0 + uPhase)));
          a += vM * tw * uTwinkle;
        }
        gl_FragColor = uAdd > 0.5 ? vec4(uColor * a, a) : vec4(uColor, clamp(a, 0.0, 0.8));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
function inflated(geo, d) {
  const g = geo.clone();
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * d, p.getY(i) + n.getY(i) * d, p.getZ(i) + n.getZ(i) * d);
  return g;
}

// one glowing blade; userData.baseLocal / tipLocal feed the weapon trail
export function createDualBlade(color, { mirror = false, phase = 0, model = 'robosword' } = {}) {
  const T = templates[model];
  if (!T) throw new Error('dual blades not loaded — await preloadDualBlades() first');
  const g = new THREE.Group();
  g.name = 'dual-blade';
  const blade = new THREE.Mesh(T.geo, bladeMaterial(T.mat, color, phase));
  blade.castShadow = true;
  g.add(blade);
  // thin bright rim hugging the blade (with twinkles) + a soft camera-facing aura: a coloured veil and a brighter
  // additive core that the bloom pass spreads
  const rim = new THREE.Mesh(inflated(T.geo, 0.008), shellMaterial(color, 1.8, phase, 2.4, 1.1));
  rim.renderOrder = 6;
  const veil = glowRibbon(T.spine, color, { pad: 0.16, strength: 0.72, phase: phase + 1.7, additive: false, straight: true });
  const core = glowRibbon(T.spine, color, { pad: 0.05, strength: 0.85, phase, additive: true });
  g.add(rim, veil, core);
  if (mirror) g.scale.x = -1;
  g.userData.baseLocal = new THREE.Vector3(0, BLADE_FROM + 0.05, 0);
  g.userData.tipLocal = new THREE.Vector3(0, T.top - 0.02, 0);
  g.userData.color = new THREE.Color(color);
  return g;
}

// ------------------------------------------------------------------ shop dual blades (procedural)
// dagger: short straight double edge; saber: curved single edge with a knuckle bow; fang: dark serrated blade
// with a faint teal edge. `color` tints trails / sparks.
const _tw = {};
function twinMats() {
  if (_tw.steel) return _tw;
  _tw.steel = new THREE.MeshStandardMaterial({ color: '#d5dce5', metalness: 0.9, roughness: 0.22 });
  _tw.iron = new THREE.MeshStandardMaterial({ color: '#b3bac3', metalness: 0.85, roughness: 0.34 });
  _tw.dark = new THREE.MeshStandardMaterial({ color: '#3f454e', metalness: 0.8, roughness: 0.3 });
  _tw.brass = new THREE.MeshStandardMaterial({ color: '#c9a04a', metalness: 0.85, roughness: 0.3 });
  _tw.leather = new THREE.MeshStandardMaterial({ color: '#4a2e1c', roughness: 0.85 });
  _tw.teal = new THREE.MeshStandardMaterial({ color: '#3ad0b0', emissive: new THREE.Color('#1fd6a8'), emissiveIntensity: 1.4, roughness: 0.3 });
  return _tw;
}
function extrude(shape, depth, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 12 });
  g.translate(0, 0, -depth / 2);
  return g;
}
function add(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  parent.add(m);
  return m;
}
function buildTwinBlade(style) {
  const M = twinMats();
  const g = new THREE.Group();
  const base = 0.09;                 // where the blade leaves the guard
  let top;
  if (style === 'dagger') {
    const L = 0.42, W = 0.042;
    const s = new THREE.Shape();
    s.moveTo(-W, 0); s.lineTo(-W * 0.9, L * 0.72); s.lineTo(0, L); s.lineTo(W * 0.9, L * 0.72); s.lineTo(W, 0); s.lineTo(-W, 0);
    add(g, extrude(s, 0.008, 0.006), M.steel, 0, base, 0);
    add(g, new THREE.BoxGeometry(0.008, L * 0.7, 0.02), M.iron, 0, base + L * 0.36, 0);            // ridge
    add(g, new THREE.BoxGeometry(0.17, 0.025, 0.035), M.iron, 0, base - 0.01, 0);                   // crossguard
    for (const sx of [-1, 1]) add(g, new THREE.SphereGeometry(0.02, 10, 8), M.iron, sx * 0.09, base - 0.01, 0);
    top = base + L;
  } else if (style === 'saber') {
    const L = 0.68, W = 0.045;
    const s = new THREE.Shape();
    s.moveTo(-W * 0.6, 0);
    s.quadraticCurveTo(-W * 0.2, L * 0.6, W * 1.8, L);                   // curved back edge
    s.quadraticCurveTo(W * 2.2, L * 0.55, W, 0);                          // cutting edge
    s.lineTo(-W * 0.6, 0);
    add(g, extrude(s, 0.007, 0.006), M.iron, 0, base, 0);
    add(g, new THREE.CylinderGeometry(0.06, 0.06, 0.02, 16), M.brass, 0, base - 0.01, 0);           // disc guard
    const bow = new THREE.TorusGeometry(0.07, 0.009, 6, 20, Math.PI);                               // knuckle bow
    add(g, bow, M.brass, 0.055, -0.04, 0, 0, 0, -Math.PI / 2);
    top = base + L;
  } else {
    const L = 0.72, W = 0.05;
    const s = new THREE.Shape();
    s.moveTo(-W * 0.7, 0);
    // serrated back edge
    const teeth = 7;
    for (let i = 1; i <= teeth; i++) {
      const t = i / (teeth + 1);
      s.lineTo(-W * 0.7 - W * 0.55 * Math.sin(t * Math.PI) + (i % 2 ? -0.018 : 0.012), L * t);
    }
    s.quadraticCurveTo(W * 0.2, L * 1.02, W * 1.6, L);
    s.quadraticCurveTo(W * 1.6, L * 0.5, W, 0);
    s.lineTo(-W * 0.7, 0);
    add(g, extrude(s, 0.008, 0.006), M.dark, 0, base, 0);
    // faint teal cutting edge
    const e = new THREE.Shape();
    e.moveTo(W * 0.85, 0); e.quadraticCurveTo(W * 1.45, L * 0.5, W * 1.55, L * 0.97); e.quadraticCurveTo(W * 1.3, L * 0.5, W * 0.7, 0); e.lineTo(W * 0.85, 0);
    add(g, extrude(e, 0.012, 0.002), M.teal, 0, base, 0);
    add(g, new THREE.BoxGeometry(0.16, 0.03, 0.04), M.dark, 0, base - 0.01, 0);
    add(g, new THREE.OctahedronGeometry(0.026), M.teal, 0, base - 0.01, 0.025);
    top = base + L;
  }
  // grip + pommel
  add(g, new THREE.CylinderGeometry(0.02, 0.022, 0.16, 10), M.leather, 0, -0.02, 0);
  for (let i = 0; i < 4; i++) add(g, new THREE.TorusGeometry(0.022, 0.005, 5, 12), M.leather, 0, -0.08 + i * 0.04, 0, Math.PI / 2 + 0.25);
  add(g, new THREE.SphereGeometry(0.03, 10, 8), style === 'saber' ? M.brass : style === 'fang' ? M.dark : M.iron, 0, -0.11, 0);
  return { g, base, top };
}

// ------------------------------------------------------------------ two-handed battle axe (the Fighter's axe of Fiesta)
// A long shaft (golden up at the head, a teal grip wound with a dark band, a golden spear point at the end) under a
// big crescent head: a half-moon blade hanging from the socket (its horns curling back towards the shaft), a thin
// horn curving out on the other side and a short spike at the shaft's end, silver rings round the socket.
// In a hand holder the right fist grips at the origin with the shaft along +Y (head up) and the blade towards -X.
// userData.gripL: where the left fist holds the shaft (the rig's two-hand IK puts it there); baseLocal / tipLocal:
// the swing trail across the blade. look: { steel, edge, gold, shaft, grip, wrap } colours.
export const AXE_GRIP_L = -0.42;             // the left hand, this far down the shaft from the right one
function wrapTexture(grip, wrap) {
  const c = document.createElement('canvas');
  c.width = 64; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = grip; g.fillRect(0, 0, 64, 64);
  // a band wound round the grip: diagonal stripes (they meet at the seam, so it spirals)
  g.strokeStyle = wrap; g.lineWidth = 10;
  for (let k = -1; k <= 1; k++) { g.beginPath(); g.moveTo(k * 64 - 8, 72); g.lineTo(k * 64 + 72, -8); g.stroke(); }
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2;
  for (let k = -1; k <= 1; k++) { g.beginPath(); g.moveTo(k * 64 - 2, 72); g.lineTo(k * 64 + 78, -8); g.stroke(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 9);
  return t;
}
// axes from model files, turned into the same convention: the Poleaxe of the giant Goblin King (the user's Meshy
// model: its shaft runs along -X to the head, the blade hangs towards -Y). grip: the right fist's place along the
// model's X axis; scale: to the size of the built axes; axis: how far the model is moved across (x, z, metres) so its
// shaft runs along the holder's axis, through the fists (this one's shaft sits 2.4 cm towards the blade)
const AXE_MODELS = { goblin_poleaxe: { url: BASE + 'models/goblin_poleaxe.glb', scale: 0.9, grip: 0.15, axis: [0.0243, 0] } };
const axeTemplates = {}, axeLoading = {};
export function axeModelReady(id) { return !!axeTemplates[id]; }
export function preloadAxeModel(id) {
  if (axeTemplates[id]) return Promise.resolve(axeTemplates[id]);
  if (!axeLoading[id]) axeLoading[id] = new GLTFLoader().loadAsync(AXE_MODELS[id].url).then((g) => (axeTemplates[id] = g.scene));
  return axeLoading[id];
}
function modelAxe(id) {
  const spec = AXE_MODELS[id];
  const g = new THREE.Group();
  g.name = 'battle-axe';
  const m = axeTemplates[id].clone(true);
  m.rotation.z = -Math.PI / 2;
  m.scale.setScalar(spec.scale);
  m.position.set(spec.axis ? spec.axis[0] : 0, spec.grip * spec.scale, spec.axis ? spec.axis[1] : 0);
  m.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.add(m);
  const gripL = new THREE.Object3D();
  gripL.position.y = AXE_GRIP_L;
  g.add(gripL);
  g.userData.gripL = gripL;
  const ax = spec.axis ? spec.axis[0] : 0;
  g.userData.baseLocal = new THREE.Vector3(-0.05 + ax, 0.62, 0);
  g.userData.tipLocal = new THREE.Vector3(-0.4 + ax, 0.62, 0);
  return g;
}
export function buildBattleAxe(look = {}) {
  if (look.model && axeTemplates[look.model]) return modelAxe(look.model);
  const M = {
    steel: new THREE.MeshStandardMaterial({ color: look.steel || '#58677c', metalness: 0.92, roughness: 0.26 }),
    edge: new THREE.MeshStandardMaterial({ color: look.edge || '#e4ecf5', metalness: 0.95, roughness: 0.14 }),
    gold: new THREE.MeshStandardMaterial({ color: look.gold || '#d9a441', metalness: 0.9, roughness: 0.28 }),
    silver: new THREE.MeshStandardMaterial({ color: '#e9eef4', metalness: 0.9, roughness: 0.2 }),
    shaft: new THREE.MeshStandardMaterial({ color: look.shaft || '#e0913a', metalness: 0.55, roughness: 0.38 }),
    grip: new THREE.MeshStandardMaterial({ map: wrapTexture(look.grip || '#2f9f8e', look.wrap || '#153f3c'), metalness: 0.2, roughness: 0.55 }),
  };
  const g = new THREE.Group();
  g.name = 'battle-axe';
  // shaft: the golden upper part, the wound grip, collars, the spear point at the end
  add(g, new THREE.CylinderGeometry(0.02, 0.021, 0.7, 12), M.shaft, 0, 0.39, 0);
  add(g, new THREE.CylinderGeometry(0.023, 0.023, 0.7, 12), M.grip, 0, -0.29, 0);
  for (const y of [0.05, -0.64]) add(g, new THREE.CylinderGeometry(0.027, 0.027, 0.035, 12), M.gold, 0, y, 0);
  const point = new THREE.LatheGeometry([[0, -0.2], [0.018, -0.15], [0.03, -0.07], [0.026, -0.03], [0.014, 0]].map(([r, y]) => new THREE.Vector2(r, y)), 10);
  add(g, point, M.gold, 0, -0.655, 0);
  // the head: socket collar with silver rings, the end spike
  add(g, new THREE.CylinderGeometry(0.034, 0.034, 0.25, 12), M.gold, 0, 0.45, 0);
  for (const y of [0.33, 0.57]) add(g, new THREE.TorusGeometry(0.036, 0.009, 6, 16), M.silver, 0, y, 0, Math.PI / 2);
  add(g, new THREE.TorusGeometry(0.026, 0.007, 6, 14), M.gold, 0, 0.73, 0, Math.PI / 2);
  add(g, new THREE.ConeGeometry(0.03, 0.17, 4), M.steel, 0, 0.83, 0, 0, Math.PI / 4);
  // (blade and horn are drawn with the blade on +X and mirrored over to -X)
  const head = new THREE.Group();
  head.scale.x = -1;
  g.add(head);
  // the crescent blade (x outward from the shaft, y along it): the horns curl back towards the shaft
  const blade = (inset) => {
    const s = new THREE.Shape();
    const k = (x, y) => [0.03 + (x - 0.03) * inset, 0.45 + (y - 0.45) * inset];
    s.moveTo(...k(0.02, 0.31));
    s.quadraticCurveTo(...k(0.09, 0.24), ...k(0.1, 0.07));
    s.bezierCurveTo(...k(0.23, 0.1), ...k(0.37, 0.28), ...k(0.36, 0.45));
    s.bezierCurveTo(...k(0.35, 0.62), ...k(0.25, 0.77), ...k(0.11, 0.81));
    s.quadraticCurveTo(...k(0.09, 0.67), ...k(0.02, 0.58));
    s.lineTo(...k(0.02, 0.31));
    // (a small crescent cut through the blade near the socket)
    const h = new THREE.Path();
    h.moveTo(0.1, 0.4); h.quadraticCurveTo(0.2, 0.45, 0.1, 0.52); h.quadraticCurveTo(0.14, 0.46, 0.1, 0.4);
    s.holes.push(h);
    return s;
  };
  add(head, extrude(blade(1), 0.012, 0.006), M.edge);               // the bright cutting edge all round ...
  add(head, extrude(blade(0.88), 0.03, 0.008), M.steel);             // ... and the thick dark plate inside it
  // the horn on the other side, curving up towards the head's end
  const horn = new THREE.Shape();
  horn.moveTo(-0.02, 0.38); horn.lineTo(-0.02, 0.52);
  horn.quadraticCurveTo(-0.2, 0.54, -0.4, 0.64);
  horn.quadraticCurveTo(-0.23, 0.46, -0.02, 0.38);
  add(head, extrude(horn, 0.016, 0.006), M.steel);
  const gripL = new THREE.Object3D();
  gripL.position.y = AXE_GRIP_L;
  g.add(gripL);
  g.userData.gripL = gripL;
  g.userData.baseLocal = new THREE.Vector3(-0.05, 0.45, 0);
  g.userData.tipLocal = new THREE.Vector3(-0.35, 0.45, 0);
  g.userData.mats = M;
  return g;
}

// put a pair of blades into a rig's hand holders (right = glowR, left = glowL); returns { right, left }
export function attachDualBlades(rig, look = {}) {
  if (PROCEDURAL.includes(look.model)) {
    const make = (color, mirror) => {
      const { g, base, top } = buildTwinBlade(look.model);
      g.name = 'dual-blade';
      if (mirror) g.scale.x = -1;
      g.userData.baseLocal = new THREE.Vector3(0, base + 0.04, 0);
      g.userData.tipLocal = new THREE.Vector3(0, top - 0.02, 0);
      g.userData.color = new THREE.Color(color);
      return g;
    };
    const right = make(look.glowR || '#dfe6ee', false), left = make(look.glowL || '#dfe6ee', true);
    if (rig.weaponHolder) rig.weaponHolder.add(right);
    if (rig.weaponHolderL) rig.weaponHolderL.add(left);
    return { right, left };
  }
  const right = createDualBlade(look.glowR || '#ff2a3c', { phase: 0, model: look.model || 'robosword' });
  const left = createDualBlade(look.glowL || '#2a7bff', { mirror: true, phase: 2.1, model: look.model || 'robosword' });
  if (rig.weaponHolder) rig.weaponHolder.add(right);
  if (rig.weaponHolderL) rig.weaponHolderL.add(left);
  return { right, left };
}
