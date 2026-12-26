// Bounded 3D room scene for XelionCompanion: tiled floor, warm rug, corner pillars,
// colliders and NavGrid so the character walks smoothly with click-to-move and no open world.
import * as THREE from 'three';
import { Colliders, NavGrid } from './colliders.js';
import { disposeTree } from '../title/scenery.js';

const HALF_SIZE = 6;       // 12m x 12m room
const WALK_LIMIT = 5.2;    // walkable half-extent inside the walls

function makeFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');

  // Warm stone-and-wood checker tiles inspired by Fiesta interiors
  g.fillStyle = '#3c3530';
  g.fillRect(0, 0, 512, 512);

  const tiles = 4;
  const s = 512 / tiles;
  for (let y = 0; y < tiles; y++) {
    for (let x = 0; x < tiles; x++) {
      const alt = (x + y) % 2 === 0;
      g.fillStyle = alt ? '#564c44' : '#4a413b';
      g.fillRect(x * s + 3, y * s + 3, s - 6, s - 6);
      // subtle highlight border
      g.strokeStyle = alt ? 'rgba(255,240,215,0.08)' : 'rgba(0,0,0,0.16)';
      g.lineWidth = 2;
      g.strokeRect(x * s + 5, y * s + 5, s - 10, s - 10);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

function makeRugTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');

  g.fillStyle = '#6f222d';
  g.fillRect(0, 0, 512, 512);

  // Gold ornamental border
  g.strokeStyle = '#d4a64a';
  g.lineWidth = 18;
  g.strokeRect(24, 24, 464, 464);

  g.strokeStyle = '#9e3540';
  g.lineWidth = 6;
  g.strokeRect(48, 48, 416, 416);

  // Center emblem diamond
  g.save();
  g.translate(256, 256);
  g.rotate(Math.PI / 4);
  g.strokeStyle = 'rgba(212, 166, 74, 0.55)';
  g.lineWidth = 8;
  g.strokeRect(-72, -72, 144, 144);
  g.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createRoom(engine) {
  const root = new THREE.Group();
  root.name = 'world:room';

  // Cozy interior atmosphere
  engine.scene.background = new THREE.Color('#141824');
  engine.scene.fog = new THREE.Fog('#141824', 18, 48);
  engine.hemi.color.set('#d9e5ff');
  engine.hemi.groundColor.set('#5a4636');
  engine.hemi.intensity = 1.05;
  engine.sun.color.set('#ffe7c2');
  engine.sun.intensity = 2.2;
  engine.sunDir.set(-0.45, 0.85, 0.35).normalize();

  // Floor
  const floorTex = makeFloorTexture();
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(HALF_SIZE * 2, HALF_SIZE * 2),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85, metalness: 0.05 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  root.add(floor);

  // Outer plinth border (gives visual framing in space)
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(HALF_SIZE * 2 + 0.6, 0.4, HALF_SIZE * 2 + 0.6),
    new THREE.MeshStandardMaterial({ color: '#2b2522', roughness: 0.9 }),
  );
  plinth.position.y = -0.21;
  plinth.receiveShadow = true;
  root.add(plinth);

  // Central rug
  const rugTex = makeRugTexture();
  const rug = new THREE.Mesh(
    new THREE.PlaneGeometry(5.6, 4.2),
    new THREE.MeshStandardMaterial({ map: rugTex, roughness: 0.92 }),
  );
  rug.rotation.x = -Math.PI / 2;
  rug.position.y = 0.008;
  rug.receiveShadow = true;
  root.add(rug);

  // Low decorative perimeter curb + 4 corner lanterns/pillars (keeps camera view unobstructed)
  const curbMat = new THREE.MeshStandardMaterial({ color: '#5c4d42', roughness: 0.8 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#c89b44', roughness: 0.45, metalness: 0.55 });
  const glowMat = new THREE.MeshStandardMaterial({ color: '#ffdf9e', emissive: '#ffaa3b', emissiveIntensity: 1.6, roughness: 0.2 });

  const wallLen = HALF_SIZE * 2 + 0.2;
  const wallH = 0.45;
  const wallT = 0.3;
  const edges = [
    [0, -HALF_SIZE, wallLen, wallT],
    [0, HALF_SIZE, wallLen, wallT],
    [-HALF_SIZE, 0, wallT, wallLen],
    [HALF_SIZE, 0, wallT, wallLen],
  ];
  for (const [x, z, w, d] of edges) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, d), curbMat);
    m.position.set(x, wallH / 2, z);
    m.castShadow = true;
    m.receiveShadow = true;
    root.add(m);
  }

  const corners = [
    [-HALF_SIZE + 0.3, -HALF_SIZE + 0.3],
    [HALF_SIZE - 0.3, -HALF_SIZE + 0.3],
    [-HALF_SIZE + 0.3, HALF_SIZE - 0.3],
    [HALF_SIZE - 0.3, HALF_SIZE - 0.3],
  ];
  for (const [cx, cz] of corners) {
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 2.2, 10), curbMat);
    pillar.position.set(cx, 1.1, cz);
    pillar.castShadow = true;
    pillar.receiveShadow = true;
    root.add(pillar);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.26, 0.16, 10), trimMat);
    cap.position.set(cx, 2.24, cz);
    root.add(cap);

    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10), glowMat);
    orb.position.set(cx, 2.48, cz);
    root.add(orb);
  }

  // Warm accent point light in the center of the room
  const warmLight = new THREE.PointLight('#ffca88', 1.4, 16, 1.6);
  warmLight.position.set(0, 4.2, 0);
  root.add(warmLight);

  engine.scene.add(root);

  // Minimal terrain contract required by Player, FollowCamera and NavGrid
  const terrain = {
    size: HALF_SIZE * 2 + 2,
    heightAt: () => 0,
    groundAt: () => 0,
    isWater: () => false,
    slopeAt: () => 0,
  };

  const colliders = new Colliders(WALK_LIMIT);
  for (const [cx, cz] of corners) {
    colliders.addCircle(cx, cz, 0.45);
  }

  const nav = new NavGrid(terrain, colliders, 0.5);

  return {
    id: 'room',
    name: 'Habitación',
    root,
    terrain,
    colliders,
    nav,
    halfSize: HALF_SIZE,
    spawn: { x: 0, z: 0, rotY: 0 },
    dispose() {
      engine.scene.remove(root);
      disposeTree(root);
      floorTex.dispose();
      rugTex.dispose();
    },
  };
}
