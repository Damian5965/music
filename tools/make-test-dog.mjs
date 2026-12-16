// Тестовый GLB: скиннинговая низкополигональная собака (волк) + 42 клипа с именами из модели Gray Wolf.
// ВАЖНО: скелет в покое должен быть вытянут вдоль +Z, лапы на y≈0 — тогда нормализация в dog.js сработает верно.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

globalThis.FileReader = class { readAsArrayBuffer(blob){ blob.arrayBuffer().then(b => { this.result = b; this.onloadend && this.onloadend(); }); } };
globalThis.Blob = globalThis.Blob || class {};

const NAMES = [
  'idle','walk','trot','run','runleft','runright','sneak','sneakleft','sneakright','jump','jmpinplace','lay','idlelay','laytosleep','sleep','sleeptoidle','getup',
  'attack1','attack2','attack3','backward','backwardleft','backwardright','damagefront','damageleft','damageright','deathleft','deathright','eat','growl','threat','howl','scratch',
  'swim','swimleft','swimright','trotleft','trotright','walkleft','walkright','turnleft','turnright'
];

// ---------- скелет ----------
// Ось +Z — вперёд (нос), +Y — вверх. Длина ~2.1 м, высота ~1.15 м, лапы у y=0.
const bones = {};
const mk = (name, parent, x, y, z) => {
  const b = new THREE.Bone();
  b.name = name;
  b.position.set(x, y, z);
  if (parent) parent.add(b);
  b.userData.rest = [x, y, z];
  bones[name] = b;
  return b;
};
const root = mk('root', null, 0, 0, 0);
const hips = mk('hips', root, 0, 0.82, -0.55);
const spine = mk('spine', hips, 0, 0.06, 0.5);
const chest = mk('chest', spine, 0, 0.04, 0.45);
const neck = mk('neck', chest, 0, 0.18, 0.32);
const head = mk('head', neck, 0, 0.12, 0.3);
const jaw = mk('jaw', head, 0, -0.08, 0.2);
const tail1 = mk('tail1', hips, 0, 0.14, -0.22);
const tail2 = mk('tail2', tail1, 0, -0.16, -0.4);
const legFL = mk('legFL', chest, 0.2, -0.14, 0.22);
const legFR = mk('legFR', chest, -0.2, -0.14, 0.22);
const legBL = mk('legBL', hips, 0.19, -0.12, -0.05);
const legBR = mk('legBR', hips, -0.19, -0.12, -0.05);

const list = Object.values(bones);
const idx = (b) => list.indexOf(b);

// ---------- геометрия: составная низкополигональная собака, привязанная к костям ----------
const parts = [];
const addPart = (geo, bone, sx = 1, sy = 1, sz = 1, ox = 0, oy = 0, oz = 0, rx = 0, ry = 0, rz = 0) => {
  geo.scale(sx, sy, sz);
  if (rx) geo.rotateX(rx);
  if (ry) geo.rotateY(ry);
  if (rz) geo.rotateZ(rz);
  geo.translate(ox, oy, oz);
  // world-позиция кости (rest)
  const wp = new THREE.Vector3();
  bone.getWorldPosition(wp);
  geo.translate(wp.x, wp.y, wp.z);
  const pos = geo.attributes.position;
  const count = pos.count;
  const si = new Array(count * 4).fill(0);
  const sw = new Array(count * 4).fill(0);
  const bi = idx(bone);
  for (let i = 0; i < count; i++) { si[i * 4] = bi; sw[i * 4] = 1; }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  geo.deleteAttribute('uv');
  parts.push(geo);
  return geo;
};
// туловище
addPart(new THREE.CapsuleGeometry(0.24, 0.62, 4, 10), spine, 1, 1, 1, 0, 0.02, 0.05, Math.PI / 2);
addPart(new THREE.CapsuleGeometry(0.27, 0.42, 4, 10), chest, 1, 1.04, 1, 0, 0.0, 0.0, Math.PI / 2);
addPart(new THREE.SphereGeometry(0.26, 10, 8), hips, 1.0, 0.95, 1.25, 0, 0, -0.02);
// шея и голова
addPart(new THREE.CylinderGeometry(0.13, 0.19, 0.34, 8), neck, 1, 1, 1, 0, 0.06, 0.08, 1.0);
addPart(new THREE.SphereGeometry(0.165, 10, 8), head, 1.0, 0.92, 1.15, 0, 0.02, 0.06);
addPart(new THREE.CapsuleGeometry(0.075, 0.2, 4, 8), head, 1, 0.8, 1, 0, -0.04, 0.26, Math.PI / 2);
addPart(new THREE.SphereGeometry(0.045, 8, 6), head, 1, 1, 1, 0, -0.02, 0.42);
for (const s of [-1, 1]) {
  addPart(new THREE.ConeGeometry(0.075, 0.19, 5), head, 1, 1, 0.6, s * 0.11, 0.19, -0.02);
}
addPart(new THREE.BoxGeometry(0.1, 0.05, 0.2), jaw, 1, 1, 1, 0, -0.03, 0.28);
// ноги
const legGeo = (bone, len) => {
  const g = new THREE.CapsuleGeometry(0.062, len, 4, 8);
  addPart(g, bone, 1, 1, 1, 0, -len / 2 - 0.02, 0);
  const paw = new THREE.SphereGeometry(0.075, 8, 6);
  const wp = new THREE.Vector3(); bone.getWorldPosition(wp);
  paw.scale(1, 0.6, 1.35);
  paw.translate(wp.x, 0.045, wp.z + 0.04);
  const cnt = paw.attributes.position.count;
  paw.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(cnt * 4).fill(0).map((_, i) => i % 4 === 0 ? idx(bone) : 0), 4));
  paw.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(cnt * 4).fill(0).map((_, i) => i % 4 === 0 ? 1 : 0), 4));
  paw.deleteAttribute('uv');
  parts.push(paw);
};
legGeo(legFL, 0.52); legGeo(legFR, 0.52); legGeo(legBL, 0.48); legGeo(legBR, 0.48);
// хвост
addPart(new THREE.CapsuleGeometry(0.055, 0.32, 4, 7), tail1, 1, 1, 1, 0, 0.0, -0.1, -0.85);
addPart(new THREE.CapsuleGeometry(0.042, 0.3, 4, 7), tail2, 1, 1, 1, 0, 0, -0.08, -0.55);

// слить все части в одну геометрию
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
const merged = BufferGeometryUtils.mergeGeometries(parts, false);
parts.forEach((p) => p.dispose());

const mat = new THREE.MeshStandardMaterial({ color: 0x8a7c6e, roughness: 0.92, metalness: 0.0 });
const mesh = new THREE.SkinnedMesh(merged, mat);
mesh.name = 'WolfMesh';
const skeleton = new THREE.Skeleton(list);
mesh.bind(skeleton);
root.add(mesh);
mesh.updateMatrixWorld(true);
// правильный bindMatrix (identity в мировых координатах сцены)
const scene = new THREE.Scene();
scene.add(root);
scene.updateMatrixWorld(true);
mesh.bind(skeleton, mesh.matrixWorld);

// ---------- анимации ----------
const clips = NAMES.map((name) => {
  const dur = name.startsWith('attack') ? 0.55 : name === 'howl' ? 2.2 : name === 'idle' ? 1.8 : name === 'sleep' ? 2.4 : name === 'laytosleep' ? 1.6 : name === 'getup' ? 1.2 : 1.0;
  const times = [];
  const N = 9;
  for (let i = 0; i <= N; i++) times.push((dur * i) / N);
  // какие кости шевелим и как
  const move = {};
  const rootPos = { yBias: 0, yAmp: 0, yPh: 0 };
  const add = (b, axis, amp, ph = 0, bias = 0) => {
    if (b === root && axis === 'y') { rootPos.yBias += bias; rootPos.yAmp += amp; rootPos.yPh = ph; return; }
    (move[b.name] ||= []).push({ axis, amp, ph, bias });
  };
  const isMove = /^(walk|trot|run|sneak|swim|backward|turn|jump|jmpinplace)/.test(name) || /^(walk|trot|run|sneak|swim|backward)(left|right)$/.test(name);
  const gait = /run/.test(name) ? 1.0 : /trot/.test(name) ? 0.75 : /walk/.test(name) ? 0.55 : /sneak/.test(name) ? 0.35 : /swim/.test(name) ? 0.7 : /backward/.test(name) ? 0.5 : 0;
  const dir = /left$/.test(name) ? -1 : /right$/.test(name) ? 1 : 0;
  if (gait) {
    add(legFL, 'x', 0.7 * gait, 0); add(legFR, 'x', 0.7 * gait, Math.PI);
    add(legBL, 'x', 0.7 * gait, Math.PI); add(legBR, 'x', 0.7 * gait, 0);
    add(spine, 'y', 0.08 * gait, 0); add(tail1, 'y', 0.2 * gait, 1);
    add(neck, 'x', 0.1 * gait, 0, gait > 0.8 ? -0.08 : 0);
    if (dir) add(root, 'z', 0, 0, dir * 0.22);
    if (name.startsWith('swim')) add(root, 'y', 0, 0, 0.18);
  }
  if (name === 'jump' || name === 'jmpinplace') {
    add(legFL, 'x', 0.6, 0, -0.5); add(legFR, 'x', 0.6, 0, -0.5);
    add(legBL, 'x', 0.6, 0, 0.4); add(legBR, 'x', 0.6, 0, 0.4);
    add(spine, 'x', 0.22, 0, -0.15);
    if (name === 'jump') add(root, 'y', 0, 0, 0.0);
  }
  if (/^attack/.test(name)) {
    const bi = Number(name.slice(-1)) || 1;
    add(head, 'x', 0.55, 0, 0.35); add(jaw, 'x', 0.5, 0, 0.3);
    add(spine, 'x', 0.25, 0, -0.15 + 0.05 * bi); add(legFL, 'x', 0.35, 0, -0.3 + 0.1 * bi);
    add(legBR, 'x', 0.25, 0, -0.1); add(tail1, 'x', 0.3, 0, 0.3);
  }
  if (name === 'growl' || name === 'threat') {
    const a = name === 'threat' ? 0.45 : 0.3;
    add(head, 'x', 0.18, 0, a); add(jaw, 'x', 0.25, 0, 0.2); add(spine, 'x', 0.12, 0, -0.1);
    add(neck, 'x', 0, 0, name === 'threat' ? 0.12 : 0.04); add(tail1, 'x', 0.2, 0, 0.35);
  }
  if (name === 'howl') {
    add(neck, 'x', 0.1, 0, -0.55); add(head, 'x', 0.12, 0, -0.5); add(jaw, 'x', 0.3, 0, 0.18);
    add(spine, 'x', 0.08, 0, -0.08); add(tail1, 'x', 0.2, 0, 0.2);
  }
  if (name === 'eat') {
    add(neck, 'x', 0.15, 0, 0.75); add(head, 'x', 0.2, 0, 0.45); add(jaw, 'x', 0.35, 0, 0.2);
    add(spine, 'x', 0.1, 0, 0.1);
  }
  if (name === 'scratch') {
    add(legBL, 'x', 0.45, 3, 0.2); add(legBR, 'x', 0.45, 0, 0.2); add(hips, 'y', 0.12, 0); add(tail1, 'y', 0.3, 0);
  }
  if (name === 'idle' || name === 'idlelay' || name === 'lay') {
    if (name === 'idle') { add(spine, 'x', 0.03, 0); add(tail1, 'y', 0.25, 0); add(neck, 'y', 0.08, 1); }
    else { add(root, 'y', 0, 0, -0.28); add(legFL, 'x', 0.08, 0, 0.9); add(legFR, 'x', 0.08, 0, 0.9); add(tail1, 'y', 0.15, 0); add(neck, 'x', 0, 0, 0.25); }
  }
  if (name === 'laytosleep') {
    add(root, 'y', 0, 0, -0.36); add(neck, 'x', 0.05, 0, 0.45); add(head, 'x', 0.08, 0, 0.3);
  }
  if (name === 'sleep') {
    add(root, 'y', 0, 0, -0.38); add(neck, 'x', 0.05, 0, 0.5); add(head, 'x', 0.06, 0, 0.35); add(spine, 'x', 0.05, 0, 0.05);
  }
  if (name === 'sleeptoidle') {
    add(root, 'y', 0, 0, -0.22); add(neck, 'x', 0.1, 0, 0.2); add(head, 'x', 0.1, 0, 0.1);
  }
  if (name === 'getup') {
    add(root, 'y', 0, 0, -0.08); add(legFL, 'x', 0.2, 0, 0.3); add(legFR, 'x', 0.2, Math.PI, 0.3);
  }
  if (/damage/.test(name) || /death/.test(name)) {
    const side = /left$/.test(name) ? 1 : /right$/.test(name) ? -1 : 0;
    add(spine, 'x', 0.3, 0, 0.2); add(head, 'x', 0.3, 0, 0.25); add(root, 'z', 0, 0, side * 0.22);
    if (/death/.test(name)) add(root, 'y', 0, 0, -0.55);
  }
  if (name === 'turnleft') add(root, 'z', 0, 0, -0.22);
  if (name === 'turnright') add(root, 'z', 0, 0, 0.22);

  const tracks = [];
  const quatTracks = new Map();
  // для каждой задействованной кости — quaternion-дорожка
  for (const b of list) {
    const mv = move[b.name];
    if (!mv) continue;
    const qs = [];
    for (const t of times) {
      const e = new THREE.Euler(0, 0, 0);
      for (const m of mv) {
        const v = (m.bias || 0) + Math.sin((t / dur) * Math.PI * 2 + m.ph) * m.amp;
        if (m.axis === 'x') e.x += v; else if (m.axis === 'y') e.y += v; else e.z += v;
      }
      const q = new THREE.Quaternion().setFromEuler(e);
      qs.push(q.x, q.y, q.z, q.w);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, qs));
  }
  if (name === 'jump' || name === 'jmpinplace') {
    const ys = times.map((t) => Math.sin((t / dur) * Math.PI) * (name === 'jump' ? 0.55 : 0.4));
    tracks.push(new THREE.VectorKeyframeTrack('root.position', times, ys.flatMap((y) => [0, y, 0])));
  }
  if (rootPos.yBias !== 0 || rootPos.yAmp !== 0) {
    const ys = times.map((t) => rootPos.yBias + rootPos.yAmp * Math.sin((t / dur) * Math.PI * 2 + rootPos.yPh));
    tracks.push(new THREE.VectorKeyframeTrack('root.position', times, ys.flatMap((y) => [0, y, 0])));
  }
  return new THREE.AnimationClip(name, dur, tracks);
});

const exporter = new GLTFExporter();
const glb = await new Promise((res, rej) => exporter.parse(scene, res, rej, { binary: true, animations: clips }));
const outPath = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public/assets/dog.glb'));
fs.writeFileSync(outPath, Buffer.from(glb));
console.log('written', outPath, glb.byteLength, 'clips', clips.length, 'bones', list.length);
