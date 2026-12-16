// Процедурный город: кварталы, дома, парк с фонтаном-прудом, машины, лавочки, хот-доги.
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeRng, TAU, clamp, distToSegment } from './utils.js';
import {
  makeAsphaltTexture,
  makeSidewalkTexture,
  makeGrassTexture,
  makeFacadeTexture,
  makeRoofTexture,
  makeBrickTexture,
  makePoolTexture,
  makeStripeTexture,
  makeLabelTexture,
} from './textures.js';

export const N = 5; // кварталов в ряд
export const CELL = 76; // шаг сетки (квартал + улица)
export const BLOCK = 59; // размер квартала (с тротуаром)
export const CORE = 47; // ядро квартала (здания)
export const RING_HALF = 26.4; // радиус кольца тротуара (центр дорожки)
export const HALF = (N * CELL) / 2; // половина города
export const BOUND = HALF - 2.5; // граница, за которую нельзя
export const ROAD_HALF = (CELL - BLOCK) / 2; // полуширина улицы

export function blockCenter(i, j) {
  return { x: -HALF + CELL * (i + 0.5), z: -HALF + CELL * (j + 0.5) };
}

export function blockIndexAt(x, z) {
  const i = clamp(Math.floor((x + HALF) / CELL), 0, N - 1);
  const j = clamp(Math.floor((z + HALF) / CELL), 0, N - 1);
  return { i, j };
}

/** Точка на кольце тротуара квартала (t — периметр 0..8*RING_HALF) и касательная. */
export function ringPoint(i, j, t) {
  const c = blockCenter(i, j);
  const h = RING_HALF;
  const side = h * 2;
  const per = side * 4;
  t = ((t % per) + per) % per;
  const seg = Math.floor(t / side);
  const u = t - seg * side;
  switch (seg) {
    case 0:
      return { x: c.x - h + u, z: c.z + h, tx: 1, tz: 0 };
    case 1:
      return { x: c.x + h, z: c.z + h - u, tx: 0, tz: -1 };
    case 2:
      return { x: c.x + h - u, z: c.z - h, tx: -1, tz: 0 };
    default:
      return { x: c.x - h, z: c.z - h + u, tx: 0, tz: 1 };
  }
}

export const RING_PERIMETER = RING_HALF * 8;

/** Ближайшая точка кольца тротуара (по всему городу). */
export function nearestRingPoint(x, z) {
  const { i, j } = blockIndexAt(x, z);
  const c = blockCenter(i, j);
  // ближайшая из 4 сторон кольца
  const h = RING_HALF;
  const dx = x - c.x;
  const dz = z - c.z;
  const cands = [];
  // сторона +Z
  cands.push({ d: Math.abs(dz - h) + Math.abs(clamp(dx, -h, h) - dx), seg: 0, u: clamp(dx, -h, h) + h });
  // сторона +X
  cands.push({ d: Math.abs(dx - h) + Math.abs(clamp(dz, -h, h) - dz), seg: 1, u: h - clamp(dz, -h, h) });
  // сторона -Z
  cands.push({ d: Math.abs(dz + h) + Math.abs(clamp(dx, -h, h) - dx), seg: 2, u: h - clamp(dx, -h, h) });
  // сторона -X
  cands.push({ d: Math.abs(dx + h) + Math.abs(clamp(dz, -h, h) - dz), seg: 3, u: clamp(dz, -h, h) + h });
  cands.sort((a, b) => a.d - b.d);
  const best = cands[0];
  return { blockIdx: j * N + i, i, j, t: best.seg * h * 2 + best.u, d: best.d };
}

export const PARK = { i: 2, j: 2, radius: 14.2 };

/** Превращает BoxGeometry в «текстурный» бокс с UV, масштабированными под метры. */
function texturedBox(w, h, d, tile, tileRoof = tile) {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  // порядок граней BoxGeometry: +x, -x, +y, -y, +z, -z (по 4 вершины)
  const sizes = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ];
  for (let f = 0; f < 6; f++) {
    const [su, sv] = sizes[f];
    const t = f === 2 || f === 3 ? tileRoof : tile;
    for (let k = 0; k < 4; k++) {
      const idx = f * 4 + k;
      uv.setXY(idx, (uv.getX(idx) * su) / t, (uv.getY(idx) * sv) / t);
    }
  }
  uv.needsUpdate = true;
  return g;
}

export function buildCity(scene) {
  const rng = makeRng(20261216);
  const group = new THREE.Group();
  group.name = 'city';
  scene.add(group);

  // ---------- материалы ----------
  const asphaltTex = makeAsphaltTexture();
  const sidewalkTex = makeSidewalkTexture();
  const grassTex = makeGrassTexture();
  const roofTex = makeRoofTexture();
  const brickTex = makeBrickTexture();
  const poolTex = makePoolTexture();
  const stripeTex = makeStripeTexture();

  const M = {
    asphalt: new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.95, metalness: 0 }),
    sidewalk: new THREE.MeshStandardMaterial({ map: sidewalkTex, roughness: 0.9, metalness: 0 }),
    grass: new THREE.MeshStandardMaterial({ map: grassTex, roughness: 1, metalness: 0 }),
    roof: new THREE.MeshStandardMaterial({ map: roofTex, roughness: 0.95, metalness: 0 }),
    brick: new THREE.MeshStandardMaterial({ map: brickTex, roughness: 0.9 }),
    stripe: new THREE.MeshStandardMaterial({ map: stripeTex, roughness: 0.8, color: 0xffffff }),
    poolFloor: new THREE.MeshStandardMaterial({ map: poolTex, roughness: 0.6 }),
    water: new THREE.MeshStandardMaterial({
      color: 0x3fb6e8,
      transparent: true,
      opacity: 0.72,
      roughness: 0.15,
      metalness: 0.1,
      side: THREE.DoubleSide,
    }),
    trunk: new THREE.MeshStandardMaterial({ color: 0x6b4a2e, roughness: 1 }),
    leaves: new THREE.MeshStandardMaterial({ color: 0x3f8f3a, roughness: 0.95 }),
    leaves2: new THREE.MeshStandardMaterial({ color: 0x5aa83f, roughness: 0.95 }),
    pole: new THREE.MeshStandardMaterial({ color: 0x2e3338, roughness: 0.6, metalness: 0.5 }),
    lampGlow: new THREE.MeshStandardMaterial({ color: 0xfff3c4, emissive: 0xffe08a, emissiveIntensity: 1.6 }),
    tailLight: new THREE.MeshStandardMaterial({ color: 0xff3b3b, emissive: 0xaa1111, emissiveIntensity: 1.2 }),
    stone: new THREE.MeshStandardMaterial({ color: 0xb9b2a6, roughness: 0.85 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.85 }),
    woodDark: new THREE.MeshStandardMaterial({ color: 0x5f3c1c, roughness: 0.9 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9aa2ab, roughness: 0.35, metalness: 0.75 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fd2ff, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.65 }),
    tyre: new THREE.MeshStandardMaterial({ color: 0x16161a, roughness: 0.95 }),
    sausage: new THREE.MeshStandardMaterial({ color: 0xd9542b, roughness: 0.55 }),
    bun: new THREE.MeshStandardMaterial({ color: 0xe0a352, roughness: 0.8 }),
    mustard: new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.5 }),
    umbrella: new THREE.MeshStandardMaterial({ color: 0xff5d3b, side: THREE.DoubleSide, roughness: 0.8 }),
  };

  // стили фасадов
  const facadeMats = [
    new THREE.MeshStandardMaterial({ map: makeFacadeTexture(11, 205, 0.32), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: makeFacadeTexture(22, 28, 0.4), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: makeFacadeTexture(33, 145, 0.28), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: makeFacadeTexture(44, 262, 0.36), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: makeFacadeTexture(55, 45, 0.45), roughness: 0.9 }),
  ];

  // ---------- земля ----------
  const groundGeo = new THREE.PlaneGeometry(CELL * N + 60, CELL * N + 60);
  {
    const uv = groundGeo.attributes.uv;
    const size = CELL * N + 60;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (uv.getX(k) * size) / 5, (uv.getY(k) * size) / 5);
  }
  const ground = new THREE.Mesh(groundGeo, M.asphalt);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  group.add(ground);

  /** Геометрия стен дома (4 боковые грани) с UV в метрах (тайл = tile м) и отдельная геометрия крыши. */
  function buildingParts(w, h, d, tile, tileRoof) {
    // 4 стены как отдельные плоскости → сливаем
    const parts = [];
    const mk = (pw, rotY, ox, oz) => {
      const g = new THREE.PlaneGeometry(pw, h, 1, 1);
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setXY(k, (uv.getX(k) * pw) / tile, (uv.getY(k) * h) / tile);
      g.rotateY(rotY);
      g.translate(ox, h / 2, oz);
      parts.push(g);
    };
    mk(w, 0, 0, d / 2);
    mk(w, Math.PI, 0, -d / 2);
    mk(d, Math.PI / 2, w / 2, 0);
    mk(d, -Math.PI / 2, -w / 2, 0);
    const walls = BufferGeometryUtils.mergeGeometries(parts, false);
    // крыша
    const rg = new THREE.PlaneGeometry(w, d);
    const ruv = rg.attributes.uv;
    for (let k = 0; k < ruv.count; k++) ruv.setXY(k, (ruv.getX(k) * w) / tileRoof, (ruv.getY(k) * d) / tileRoof);
    rg.rotateX(-Math.PI / 2);
    rg.translate(0, h, 0);
    // дно
    const bg = new THREE.PlaneGeometry(w, d);
    bg.rotateX(Math.PI / 2);
    bg.translate(0, 0, 0);
    const roof = BufferGeometryUtils.mergeGeometries([rg, bg], false);
    return { walls, roof };
  }

  // ---------- коллайдеры ----------
  /** @type {{x:number,z:number,w:number,d:number,h:number,kind:string,rot?:number}[]} */
  const rects = [];
  /** @type {{x:number,z:number,r:number,kind:string}[]} */
  const circles = [];
  const benches = [];
  const carts = [];
  const trees = [];
  const lamps = [];
  const buildings = [];

  const addRect = (x, z, w, d, h, kind) => {
    rects.push({ x, z, w, d, h, kind });
  };

  const parkCenter = blockCenter(PARK.i, PARK.j);
  // Сборщики статики: копим пре-трансформированные геометрии и потом сливаем в один меш по материалу.
  const statics = new Map(); // key → { mat, geoms: [] }
  const addStatic = (key, mat, geom) => {
    let e = statics.get(key);
    if (!e) {
      e = { mat, geoms: [] };
      statics.set(key, e);
    }
    e.geoms.push(geom);
  };
  const M4 = new THREE.Matrix4();
  const Q = new THREE.Quaternion();
  const E = new THREE.Euler();
  const V3 = new THREE.Vector3();
  const S3 = new THREE.Vector3(1, 1, 1);
  /** Возвращает копию геометрии, трансформированную и покрашенную внутри группы с заданным поворотом/позицией. */
  const xform = (geom, x, y, z, rotY = 0, local = null) => {
    const g2 = geom.clone();
    // если задан local-поворот/смещение внутри группы (например, откинутая спинка лавочки)
    if (local) {
      E.set(local.rx || 0, local.ry || 0, local.rz || 0);
      Q.setFromEuler(E);
      V3.set(local.x || 0, local.y || 0, local.z || 0);
      M4.compose(V3, Q, S3);
      g2.applyMatrix4(M4);
    }
    E.set(0, rotY, 0);
    Q.setFromEuler(E);
    V3.set(x, y, z);
    M4.compose(V3, Q, S3);
    g2.applyMatrix4(M4);
    return g2;
  };

  let fountain = null;
  let water = null;

  const sausageGeo = new THREE.CapsuleGeometry(0.17, 0.5, 6, 12);
  const bunGeo = new THREE.CapsuleGeometry(0.24, 0.5, 6, 12);
  const cartBodyGeo = new THREE.BoxGeometry(1.6, 0.75, 0.95);
  const cartTopGeo = new THREE.BoxGeometry(1.75, 0.08, 1.05);
  const cartWheelGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.1, 12);
  const cartHandleGeo = new THREE.BoxGeometry(0.06, 0.06, 0.8);
  const cartPoleGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.3, 8);
  const cartUmbGeo = new THREE.ConeGeometry(1.35, 0.55, 14, 1, true);

  const benchSeatGeo = new THREE.BoxGeometry(2.2, 0.12, 0.62);
  const benchBackGeo = new THREE.BoxGeometry(2.2, 0.62, 0.1);
  const benchLegGeo = new THREE.BoxGeometry(0.12, 0.48, 0.55);

  const treeTrunkGeo = new THREE.CylinderGeometry(0.22, 0.34, 2.6, 7);
  const treeLeafGeo = new THREE.IcosahedronGeometry(1, 1);
  const lampPoleGeo = new THREE.CylinderGeometry(0.09, 0.13, 5, 7);
  const lampArmGeo = new THREE.BoxGeometry(0.09, 0.09, 1.3);
  const lampBulbGeo = new THREE.SphereGeometry(0.26, 12, 10);

  // ---------- кварталы ----------
  const sidewalkGeoms = [];
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = blockCenter(i, j);
      const isPark = i === PARK.i && j === PARK.j;

      // тротуарная плита квартала
      const g = texturedBox(BLOCK, 0.08, BLOCK, 2.2);
      g.translate(c.x, 0.04, c.z);
      sidewalkGeoms.push(g);

      if (isPark) {
        buildPark(c.x, c.z);
        continue;
      }

      // разбиваем ядро квартала на 1–4 здания
      const layout = pickLayout(rng);
      const placed = [];
      for (const cell of layout) {
        const bw = cell.w * rng();
        const bd = cell.d * rng();
        // немного «гуляем» внутри ячейки; координаты — абсолютные (центр квартала + смещение)
        const cx = c.x + cell.x + (rng() - 0.5) * (cell.w - bw) * 0.6;
        const cz = c.z + cell.z + (rng() - 0.5) * (cell.d - bd) * 0.6;
        const h = (cell.tall ? 16 : 7) + Math.floor(rng() * (cell.tall ? 26 : 16));
        placed.push({ x: cx, z: cz, w: bw, d: bd, h });
      }
      for (const b of placed) {
        const styleIdx = Math.floor(rng() * facadeMats.length);
        const { walls, roof } = buildingParts(b.w, b.h, b.d, 10, 6);
        walls.translate(b.x, 0.08, b.z);
        roof.translate(b.x, 0.08, b.z);
        addStatic('facade' + styleIdx, facadeMats[styleIdx], walls);
        addStatic('roof', M.roof, roof);
        buildings.push({ x: b.x, z: b.z, w: b.w, d: b.d, h: b.h });
        addRect(b.x, b.z, b.w, b.d, b.h, 'building');

        // крыша-надстройка (акцент) и трубы
        if (rng() < 0.55) {
          const rw = b.w * (0.25 + rng() * 0.25);
          const rd = b.d * (0.25 + rng() * 0.25);
          const rh = 1.2 + rng() * 2.2;
          const rx = b.x + (rng() - 0.5) * b.w * 0.3;
          const rz = b.z + (rng() - 0.5) * b.d * 0.3;
          const p1 = buildingParts(rw, rh, rd, 4, 6);
          p1.walls.translate(rx, b.h + 0.08, rz);
          p1.roof.translate(rx, b.h + 0.08, rz);
          addStatic('brick', M.brick, p1.walls);
          addStatic('roof', M.roof, p1.roof);
        }
        // дверь-вход на сторону улицы
        if (rng() < 0.6) {
          const dg = new THREE.BoxGeometry(2.2, 2.6, 0.25);
          const side = Math.floor(rng() * 4);
          const off = 0.13;
          let dx = b.x, dz = b.z, dry = 0;
          if (side === 0) dz = b.z + b.d / 2 + off;
          else if (side === 1) { dx = b.x + b.w / 2 + off; dry = Math.PI / 2; }
          else if (side === 2) dz = b.z - b.d / 2 - off;
          else { dx = b.x - b.w / 2 - off; dry = Math.PI / 2; }
          dg.translate(0, 1.38, 0);
          dg.rotateY(dry);
          dg.translate(dx, 0.08, dz);
          addStatic('door', M.woodDark, dg);
        }
      }
    }
  }

  // ---------- парк ----------
  function buildPark(cx, cz) {
    // газон
    const gg = texturedBox(CORE + 1, 0.12, CORE + 1, 3);
    const lawn = new THREE.Mesh(gg, M.grass);
    lawn.position.set(cx, 0.1, cz);
    lawn.receiveShadow = true;
    group.add(lawn);

    // пруд-фонтан
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(PARK.radius + 0.9, PARK.radius + 0.9, 0.5, 48), M.stone);
    basin.position.set(cx, 0.2, cz);
    basin.receiveShadow = true;
    group.add(basin);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(PARK.radius + 0.4, 40), M.poolFloor);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0.42, cz);
    group.add(floor);

    water = new THREE.Mesh(new THREE.CircleGeometry(PARK.radius + 0.4, 40), M.water);
    water.rotation.x = -Math.PI / 2;
    water.position.set(cx, 0.72, cz);
    group.add(water);

    // чаша фонтана в центре
    const fBase = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.9, 0.9, 24), M.stone);
    fBase.position.set(cx, 0.85, cz);
    fBase.castShadow = true;
    group.add(fBase);
    const fCol = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.45, 2.2, 12), M.stone);
    fCol.position.set(cx, 2.2, cz);
    group.add(fCol);
    const fBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 0.5, 0.55, 24), M.stone);
    fBowl.position.set(cx, 3.35, cz);
    fBowl.castShadow = true;
    group.add(fBowl);
    const fTop = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.8, 10), M.stone);
    fTop.position.set(cx, 3.95, cz);
    group.add(fTop);
    circles.push({ x: cx, z: cz, r: 2.9, kind: 'fountain' });

    // струи фонтана (частицы)
    const dropCount = 70;
    const dropGeo = new THREE.BufferGeometry();
    const dropPos = new Float32Array(dropCount * 3);
    dropGeo.setAttribute('position', new THREE.BufferAttribute(dropPos, 3).setUsage(THREE.DynamicDrawUsage));
    const drops = new THREE.Points(
      dropGeo,
      new THREE.PointsMaterial({ color: 0xcdeeff, size: 0.28, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    drops.frustumCulled = false;
    group.add(drops);
    const dropState = [];
    for (let k = 0; k < dropCount; k++) {
      dropState.push(newDropState());
    }
    function newDropState() {
      const a = Math.random() * TAU;
      const sp = 1.2 + Math.random() * 1.8;
      return {
        x: cx + Math.cos(a) * 0.15,
        y: 4.2,
        z: cz + Math.sin(a) * 0.15,
        vx: Math.cos(a) * sp * 0.5,
        vy: 2.6 + Math.random() * 2.2,
        vz: Math.sin(a) * sp * 0.5,
      };
    }
    fountain = { dropGeo, dropPos, dropState, dropCount, cx, cz };

    // дорожки к пруду
    for (let s = 0; s < 4; s++) {
      const path = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.06, 11), M.sidewalk);
      const a = (s * Math.PI) / 2;
      path.position.set(cx + Math.sin(a) * 19.6, 0.2, cz + Math.cos(a) * 19.6);
      path.rotation.y = a;
      path.receiveShadow = true;
      group.add(path);
    }

    // деревья в парке
    const treeSpots = [
      [-17, -17],
      [17, -17],
      [-17, 17],
      [17, 17],
      [-20, 0],
      [20, 0],
      [0, -20],
      [0, 20],
      [-12, -19],
      [12, 19],
      [-19, -12],
      [19, 12],
      [-19, 10],
      [19, -10],
    ];
    for (const [ox, oz] of treeSpots) addTree(cx + ox, cz + oz, 1.15 + rng() * 0.4);

    // лавочки у пруда
    for (let s = 0; s < 4; s++) {
      const a = (s * Math.PI) / 2 + Math.PI / 4;
      addBench(cx + Math.sin(a) * 16.6, cz + Math.cos(a) * 16.6, a + Math.PI, true);
    }
    // хот-дог тележка в парке
    addCart(cx - 12.5, cz + 21, 0.4);
    // киоск
    addKiosk(cx + 21.5, cz - 15, -Math.PI / 2, 'МОРОЖЕНОЕ');
  }

  // ---------- объекты ----------

  function addTree(x, z, scale = 1) {
    const rotY = rng() * TAU;
    const tg = treeTrunkGeo.clone();
    tg.scale(scale, scale, scale);
    tg.translate(0, 1.3, 0);
    tg.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY));
    tg.translate(x, 0.05, z);
    addStatic('trunk', M.trunk, tg);
    const blobs = [
      [0, 3.3, 0, 1.5],
      [0.8, 2.8, 0.3, 1.05],
      [-0.7, 2.9, -0.4, 1.0],
      [0.1, 4.1, -0.2, 0.95],
    ];
    for (let k = 0; k < blobs.length; k++) {
      const [bx, by, bz, r] = blobs[k];
      const lg = new THREE.IcosahedronGeometry(1, 1);
      lg.scale(r * scale, r * scale, r * scale);
      lg.translate(bx * scale, by * scale, bz * scale);
      lg.applyMatrix4(new THREE.Matrix4().makeRotationY(rotY));
      lg.translate(x, 0.05, z);
      addStatic(k % 2 ? 'leaves' : 'leaves2', k % 2 ? M.leaves : M.leaves2, lg);
    }
    circles.push({ x, z, r: 0.42 * scale, kind: 'tree' });
    trees.push({ x, z, r: 0.42 * scale });
  }

  function addLamp(x, z, rotY = 0) {
    addStatic('lampPole', M.pole, xform(lampPoleGeo, x, 2.55, z, rotY, { y: 0 }));
    addStatic('lampPole', M.pole, xform(lampArmGeo, x, 5.0, z, rotY, { x: 0, y: 0, z: 0.6 }));
    addStatic('lampBulb', M.lampGlow, xform(lampBulbGeo, x, 4.87, z, rotY, { z: 1.2 }));
    circles.push({ x, z, r: 0.28, kind: 'lamp' });
    lamps.push({ x, z });
  }


  function addBench(x, z, rotY = 0, inPark = false) {
    addStatic('benchWood', M.wood, xform(benchSeatGeo, x, 0.58, z, rotY));
    addStatic('benchWood', M.wood, xform(benchBackGeo, x, 0.96, z, rotY, { rx: -0.14, y: 0, z: -0.3 }));
    for (const sx of [-0.9, 0.9]) {
      addStatic('benchLeg', M.pole, xform(benchLegGeo, x, 0.33, z, rotY, { x: sx, y: 0, z: 0 }));
    }
    // коллайдер с учётом поворота (лавочки ставим кратно 45° — берём AABB)
    const w = Math.abs(Math.cos(rotY)) * 2.3 + Math.abs(Math.sin(rotY)) * 0.75;
    const d = Math.abs(Math.sin(rotY)) * 2.3 + Math.abs(Math.cos(rotY)) * 0.75;
    addRect(x, z, w, d, 1.0, 'bench');
    benches.push({ x, z, rotY, seatY: 0.56, inPark });
  }

  function addKiosk(x, z, rotY, label) {
    const place = (geom, lx, ly, lz, mat) => {
      const g2 = geom.clone();
      g2.translate(lx, ly, lz);
      g2.rotateY(rotY);
      g2.translate(x, 0.06, z);
      addStatic('kioskWood', mat, g2);
    };
    place(texturedBox(3.4, 2.7, 2.4, 1.6), 0, 1.35, 0, M.wood);
    place(new THREE.BoxGeometry(3.9, 0.22, 2.9), 0, 2.82, 0, M.brick);
    const fx = Math.sin(rotY), fz = Math.cos(rotY);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.8, 0.7),
      new THREE.MeshBasicMaterial({ map: makeLabelTexture(label, { bg: '#2b6cb0' }) }),
    );
    sign.position.set(x + fx * 1.22, 2.35 + 0.06, z + fz * 1.22);
    sign.rotation.y = rotY;
    group.add(sign);
    const win = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 1.0), M.glass);
    win.position.set(x + fx * 1.21, 1.55 + 0.06, z + fz * 1.21);
    win.rotation.y = rotY;
    group.add(win);
    const w = Math.abs(Math.cos(rotY)) * 3.5 + Math.abs(Math.sin(rotY)) * 2.5;
    const d = Math.abs(Math.sin(rotY)) * 3.5 + Math.abs(Math.cos(rotY)) * 2.5;
    addRect(x, z, w, d, 2.8, 'kiosk');
  }

  function addCart(x, z, rotY = 0) {
    const place = (geom, lx, ly, lz, mat, extra = null) => {
      const g2 = geom.clone();
      if (extra?.rx) g2.rotateX(extra.rx);
      if (extra?.rz) g2.rotateZ(extra.rz);
      g2.translate(lx, ly, lz);
      g2.rotateY(rotY);
      g2.translate(x, 0.06, z);
      addStatic('cart' + mat.uuid, mat, g2);
    };
    place(cartBodyGeo, 0, 0.95, 0, M.metal);
    place(cartTopGeo, 0, 1.36, 0, M.sausage);
    for (const sx of [-0.55, 0.55])
      for (const sz of [-0.5, 0.5]) place(cartWheelGeo, sx, 0.4, sz, M.tyre, { rx: Math.PI / 2 });
    place(cartHandleGeo, -0.9, 1.25, 0, M.pole);
    place(cartPoleGeo, 0.5, 2.4, -0.35, M.metal);
    place(cartUmbGeo, 0.5, 3.5, -0.35, M.umbrella);
    const fx = Math.sin(rotY), fz = Math.cos(rotY);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(1.5, 0.42),
      new THREE.MeshBasicMaterial({ map: makeLabelTexture('ХОТ-ДОГ', { bg: '#ffd23f', fg: '#7a2b00', w: 512, h: 144 }), side: THREE.DoubleSide }),
    );
    sign.position.set(x + fx * 0.5, 1.72 + 0.06, z + fz * 0.5);
    sign.rotation.y = rotY;
    group.add(sign);

    // парящая сосиска-приз (динамика)
    const prize = new THREE.Group();
    const sau = new THREE.Mesh(sausageGeo, M.sausage);
    sau.rotation.z = Math.PI / 2;
    sau.castShadow = true;
    prize.add(sau);
    const bun = new THREE.Mesh(bunGeo, M.bun);
    bun.rotation.z = Math.PI / 2;
    bun.scale.set(1, 0.95, 0.82);
    bun.position.y = -0.05;
    bun.castShadow = true;
    prize.add(bun);
    const sau2 = new THREE.Mesh(sausageGeo, M.sausage);
    sau2.rotation.z = Math.PI / 2;
    sau2.scale.set(0.86, 1.02, 0.86);
    sau2.position.y = 0.05;
    prize.add(sau2);
    const mus = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.42, 0.05), M.mustard);
    mus.position.set(0.05, 0.21, 0.12);
    mus.rotation.z = 0.3;
    prize.add(mus);
    prize.position.set(x, 2.05, z);
    group.add(prize);

    const w = Math.abs(Math.cos(rotY)) * 1.9 + Math.abs(Math.sin(rotY)) * 1.3;
    const d = Math.abs(Math.sin(rotY)) * 1.9 + Math.abs(Math.cos(rotY)) * 1.3;
    addRect(x, z, w, d, 1.5, 'cart');
    carts.push({ x, z, prize, taken: false, respawnAt: 0 });
  }

  // ---------- расстановка по городу ----------
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = blockCenter(i, j);
      const isPark = i === PARK.i && j === PARK.j;
      if (isPark) continue;
      const h = RING_HALF;
      // фонари по углам квартала (чуть внутри кольца)
      const cornerOff = h - 0.4;
      addLamp(c.x - cornerOff, c.z - cornerOff, 0.78);
      addLamp(c.x + cornerOff, c.z + cornerOff, 0.78 + Math.PI);
      // деревья вдоль тротуара
      if (rng() < 0.75) addTree(c.x - 12 + rng() * 4, c.z + h, 0.8 + rng() * 0.3);
      if (rng() < 0.75) addTree(c.x + 8 + rng() * 4, c.z - h, 0.8 + rng() * 0.3);
      // лавочки на тротуаре
      if (rng() < 0.5) addBench(c.x + (rng() - 0.5) * 20, c.z + h - 1.1, Math.PI);
      if (rng() < 0.5) addBench(c.x + (rng() - 0.5) * 20, c.z - h + 1.1, 0);
      // хот-дог тележки
      if (rng() < 0.45) addCart(c.x + h - 0.6, c.z + (rng() - 0.5) * 26, -Math.PI / 2 + (rng() - 0.5) * 0.3);
      else if (rng() < 0.35) addCart(c.x + (rng() - 0.5) * 26, c.z - h + 0.6, rng() * 0.4);
      // киоски
      if (rng() < 0.3) addKiosk(c.x - h + 0.8, c.z + (rng() - 0.5) * 24, Math.PI / 2, rng() < 0.5 ? 'ШАУРМА' : 'ПРОДУКТЫ');
      // фонтанчики/кусты у стен зданий (без коллайдеров — просто кусты)
    }
  }

  // ---------- парковка машин вдоль улиц ----------
  const carColors = [0xd94b4b, 0x3d7bd9, 0x51b85b, 0xe0b23a, 0xe8e6e1, 0x8a8f98, 0x7a4fd0, 0x2f3a4a, 0xf08a3c];
  const carBodyGeo = new THREE.BoxGeometry(1.9, 0.72, 4.3);
  const carCabinGeo = new THREE.BoxGeometry(1.66, 0.6, 2.2);
  const carWheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 12);
  const carGlassGeo = new THREE.BoxGeometry(1.5, 0.46, 0.06);
  const carLightGeo = new THREE.BoxGeometry(0.34, 0.16, 0.06);
  const carTailGeo = new THREE.BoxGeometry(0.34, 0.14, 0.06);
  const carMats = carColors.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.35 }));

  function addCar(x, z, rotY) {
    const matIdx = Math.floor(rng() * carMats.length);
    const colorKey = 'carBody' + matIdx;
    const c = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const place = (geom, lx, ly, lz, extraRot = null) => {
      const g2 = geom.clone();
      if (extraRot?.rx) g2.rotateX(extraRot.rx);
      if (extraRot?.rz) g2.rotateZ(extraRot.rz);
      g2.translate(lx, ly, lz);
      g2.rotateY(rotY);
      g2.translate(x, 0.06, z);
      return g2;
    };
    addStatic(colorKey, carMats[matIdx], place(carBodyGeo, 0, 0.66, 0));
    addStatic(colorKey, carMats[matIdx], place(carCabinGeo, 0, 1.22, -0.15));
    addStatic('carGlass', M.glass, place(carGlassGeo, 0, 1.24, 0.97));
    addStatic('carGlass', M.glass, place(carGlassGeo, 0, 1.24, -1.27));
    for (const sx of [-0.92, 0.92])
      for (const sz of [-1.35, 1.35]) {
        addStatic('carWheel', M.tyre, place(carWheelGeo, sx, 0.36, sz, { rz: Math.PI / 2 }));
      }
    for (const sx of [-0.62, 0.62]) {
      addStatic('carHead', M.lampGlow, place(carLightGeo, sx, 0.72, 2.17));
      addStatic('carTail', M.tailLight, place(carTailGeo, sx, 0.72, -2.17));
    }
    const w = Math.abs(c) * 2.0 + Math.abs(sn) * 4.5;
    const d = Math.abs(sn) * 2.0 + Math.abs(c) * 4.5;
    addRect(x, z, w, d, 1.6, 'car');
  }

  // Со стороны проезжей части у каждого квартала
  const ROAD_OFF = BLOCK / 2 + 2.6; // от центра квартала до оси припаркованной машины
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = blockCenter(i, j);
      // машины у южной(+Z) и северной(-Z) сторон квартала, между перекрёстками
      for (const sz of [1, -1]) {
        if (rng() < 0.82) {
          const cnt = rng() < 0.4 ? 2 : 1;
          const usedX = [];
          for (let k = 0; k < cnt; k++) {
            const ox = (rng() - 0.5) * 32;
            if (usedX.some((u) => Math.abs(u - ox) < 6.5)) continue;
            usedX.push(ox);
            addCar(c.x + ox, c.z + sz * ROAD_OFF, sz > 0 ? 0 : Math.PI);
          }
        }
      }
      // машины у восточной(+X) и западной(-X) стороны
      for (const sx of [1, -1]) {
        if (rng() < 0.8) {
          const ox = (rng() - 0.5) * 32;
          addCar(c.x + sx * ROAD_OFF, c.z + ox, sx > 0 ? Math.PI / 2 : -Math.PI / 2);
        }
      }
    }
  }

  // ---------- разметка ----------
  const whiteGeoms = [];
  const addWhite = (x, z, w, d) => {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    g.translate(x, 0.085, z);
    whiteGeoms.push(g);
  };
  // прерывистая осевая на улицах между перекрёстками
  for (let k = 0; k <= N; k++) {
    const linePos = -HALF + CELL * k; // центр улицы
    for (let m = 0; m < N; m++) {
      const start = -HALF + CELL * m + ROAD_HALF + 3;
      const end = -HALF + CELL * (m + 1) - ROAD_HALF - 3;
      for (let p = start; p < end - 2; p += 6.5) {
        addWhite(linePos, p + 1.5, 0.28, 3);
        addWhite(p + 1.5, linePos, 3, 0.28);
      }
    }
  }
  // пешеходные переходы у перекрёстков
  for (let k = 0; k <= N; k++) {
    for (let m = 0; m <= N; m++) {
      const ix = -HALF + CELL * k;
      const iz = -HALF + CELL * m;
      if (ix <= -HALF + 1 || ix >= HALF - 1 || iz <= -HALF + 1 || iz >= HALF - 1) continue;
      for (const side of [-1, 1]) {
        // переходы через «вертикальную» улицу (движение по X пересекает улицу вдоль Z)
        for (let s = -3; s <= 3; s++) {
          addWhite(ix + side * (ROAD_HALF + 1.3), iz + s * 1.5, 2.2, 0.75);
          addWhite(ix + s * 1.5, iz + side * (ROAD_HALF + 1.3), 0.75, 2.2);
        }
      }
    }
  }
  if (whiteGeoms.length) {
    const merged = BufferGeometryUtils.mergeGeometries(whiteGeoms, false);
    const stripes = new THREE.Mesh(merged, M.stripe);
    stripes.receiveShadow = true;
    group.add(stripes);
  }

  // ---------- тротуары (слитые) ----------
  {
    const merged = BufferGeometryUtils.mergeGeometries(sidewalkGeoms, false);
    const mesh = new THREE.Mesh(merged, M.sidewalk);
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  // ---------- сливаем статику ----------
  for (const [, e] of statics) {
    if (!e.geoms.length) continue;
    const merged = BufferGeometryUtils.mergeGeometries(e.geoms, false);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, e.mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    for (const g of e.geoms) g.dispose?.();
  }
  statics.clear();

  // ---------- вода/пруд ----------
  const pond = { x: parkCenter.x, z: parkCenter.z, r: PARK.radius - 1.2, y: 0.72 };

  // ---------- API ----------
  const api = {
    group,
    rects,
    circles,
    benches,
    carts,
    trees,
    lamps,
    buildings,
    parkCenter,
    pond,
    HALF,
    BOUND,
    RING_PERIMETER,
    blockCenter,
    blockIndexAt,
    ringPoint,
    nearestRingPoint,

    /** Точка внутри пруда? */
    inPond(x, z) {
      return (x - pond.x) ** 2 + (z - pond.z) ** 2 < pond.r * pond.r;
    },

    /** Высота поверхности земли в точке. */
    groundY(x, z) {
      const { i, j } = blockIndexAt(x, z);
      const c = blockCenter(i, j);
      const onB = Math.abs(x - c.x) < BLOCK / 2 && Math.abs(z - c.z) < BLOCK / 2;
      if (!onB) return 0.05;
      if (i === PARK.i && j === PARK.j) return 0.16;
      return 0.09;
    },

    /** Есть ли в точке вода (пруд). Возвращает глубину погружения 0..1. */
    waterDepth(x, z) {
      const d = Math.hypot(x - pond.x, z - pond.z);
      if (d > pond.r + 0.6) return 0;
      if (d < pond.r - 0.6) return 1;
      return clamp((pond.r + 0.6 - d) / 1.2, 0, 1);
    },

    /** Обзор состояния: сколько всего коллайдеров. */
    stats() {
      return { rects: rects.length, circles: circles.length, buildings: buildings.length, lamps: lamps.length, trees: trees.length, benches: benches.length, carts: carts.length };
    },

    /** Внутри ли точка квартала (не улицы)? */
    onBlock(x, z, margin = 0) {
      const { i, j } = blockIndexAt(x, z);
      const c = blockCenter(i, j);
      return Math.abs(x - c.x) < BLOCK / 2 + margin && Math.abs(z - c.z) < BLOCK / 2 + margin;
    },

    /**
     * Выталкивает круг (x,z,r) из препятствий. opts.ignore: Set видов коллайдеров, которые игнорируем.
     * opts.noBounds — не ограничивать границами города.
     * Возвращает {x, z, hit:boolean, hitKind}.
     */
    resolve(x, z, r, opts = {}) {
      const ignore = opts.ignore;
      let hit = false;
      let hitKind = null;
      let px = x;
      let pz = z;
      // границы
      if (!opts.noBounds) {
        const b = BOUND - r;
        if (px < -b) px = -b;
        if (px > b) px = b;
        if (pz < -b) pz = -b;
        if (pz > b) pz = b;
      }
      // прямоугольники (2 итерации для углов)
      for (let iter = 0; iter < 2; iter++) {
        for (let k = 0; k < rects.length; k++) {
          const rc = rects[k];
          if (ignore && ignore.has(rc.kind)) continue;
          const hw = rc.w / 2 + r;
          const hd = rc.d / 2 + r;
          const dx = px - rc.x;
          const dz = pz - rc.z;
          if (Math.abs(dx) >= hw || Math.abs(dz) >= hd) continue;
          const penX = hw - Math.abs(dx);
          const penZ = hd - Math.abs(dz);
          if (penX < penZ) {
            px += dx >= 0 ? penX : -penX;
          } else {
            pz += dz >= 0 ? penZ : -penZ;
          }
          hit = true;
          hitKind = rc.kind;
        }
        for (let k = 0; k < circles.length; k++) {
          const c = circles[k];
          if (ignore && ignore.has(c.kind)) continue;
          const dx = px - c.x;
          const dz = pz - c.z;
          const rr = c.r + r;
          const d2 = dx * dx + dz * dz;
          if (d2 >= rr * rr) continue;
          const d = Math.sqrt(d2) || 0.0001;
          px = c.x + (dx / d) * rr;
          pz = c.z + (dz / d) * rr;
          hit = true;
          hitKind = c.kind;
        }
      }
      if (!opts.noBounds) {
        const b = BOUND - r;
        px = clamp(px, -b, b);
        pz = clamp(pz, -b, b);
      }
      return { x: px, z: pz, hit, hitKind };
    },

    /** Есть ли прямая видимость между двумя точками (не пересекает ли отрезок здания). */
    lineOfSight(ax, az, bx, bz) {
      for (let k = 0; k < rects.length; k++) {
        const rc = rects[k];
        if (rc.kind !== 'building' && rc.kind !== 'kiosk') continue;
        // быстрая отсечка по AABB отрезка
        if (
          Math.max(ax, bx) < rc.x - rc.w / 2 ||
          Math.min(ax, bx) > rc.x + rc.w / 2 ||
          Math.max(az, bz) < rc.z - rc.d / 2 ||
          Math.min(az, bz) > rc.z + rc.d / 2
        )
          continue;
        // пересечение отрезка с AABB (slab method)
        const dx = bx - ax;
        const dz = bz - az;
        let tmin = 0;
        let tmax = 1;
        const p = [dx, dz];
        const o = [ax, az];
        const mn = [rc.x - rc.w / 2, rc.z - rc.d / 2];
        const mx = [rc.x + rc.w / 2, rc.z + rc.d / 2];
        let ok = true;
        for (let a = 0; a < 2; a++) {
          if (Math.abs(p[a]) < 1e-9) {
            if (o[a] < mn[a] || o[a] > mx[a]) ok = false;
          } else {
            let t1 = (mn[a] - o[a]) / p[a];
            let t2 = (mx[a] - o[a]) / p[a];
            if (t1 > t2) [t1, t2] = [t2, t1];
            tmin = Math.max(tmin, t1);
            tmax = Math.min(tmax, t2);
            if (tmin > tmax) ok = false;
          }
        }
        if (ok) return false;
      }
      return true;
    },

    update(dt, time) {
      // анимация призов-хотдогов
      for (const c of carts) {
        c.prize.rotation.y = time * 1.8;
        const s = c.taken ? 0.001 : 1 + Math.sin(time * 3 + c.x) * 0.06;
        c.prize.scale.setScalar(s);
        c.prize.position.y = 2.05 + Math.sin(time * 2.2 + c.z) * 0.12;
      }
      // струи фонтана
      if (fountain) {
        const { dropGeo: dg, dropPos: dp, dropState: ds, dropCount: dc, cx, cz } = fountain;
        for (let k = 0; k < dc; k++) {
          const d = ds[k];
          d.vy -= 9.8 * dt;
          d.x += d.vx * dt;
          d.y += d.vy * dt;
          d.z += d.vz * dt;
          if (d.y < 0.8) {
            const a = Math.random() * TAU;
            const sp = 1.2 + Math.random() * 1.8;
            d.x = cx + Math.cos(a) * 0.15;
            d.y = 4.2;
            d.z = cz + Math.sin(a) * 0.15;
            d.vx = Math.cos(a) * sp * 0.5;
            d.vy = 2.6 + Math.random() * 2.2;
            d.vz = Math.sin(a) * sp * 0.5;
          }
          dp[k * 3] = d.x;
          dp[k * 3 + 1] = d.y;
          dp[k * 3 + 2] = d.z;
        }
        dg.attributes.position.needsUpdate = true;
      }
      // лёгкая рябь воды
      if (water) {
        water.material.opacity = 0.7 + Math.sin(time * 2.1) * 0.05;
        water.position.y = 0.72 + Math.sin(time * 1.7) * 0.012;
      }
    },
  };

  return api;

  // ---------- вспомогательное ----------
  function pickLayout(r) {
    // раскладка ячеек внутри ядра квартала [-CORE/2, CORE/2]
    const half = CORE / 2 - 0.5;
    const t = r();
    if (t < 0.3) {
      // одно большое здание
      return [{ x: 0, z: 0, w: half * 2 * 0.92, d: half * 2 * 0.92, tall: true }];
    }
    if (t < 0.62) {
      // два здания вдоль оси X или Z
      const along = r() < 0.5;
      const gap = 1.2;
      if (along) {
        const w = (half * 2 - gap) / 2;
        return [
          { x: -half + w / 2, z: 0, w, d: half * 2 * 0.9, tall: r() < 0.5 },
          { x: half - w / 2, z: 0, w, d: half * 2 * 0.9, tall: r() < 0.5 },
        ];
      }
      const d = (half * 2 - gap) / 2;
      return [
        { x: 0, z: -half + d / 2, w: half * 2 * 0.9, d, tall: r() < 0.5 },
        { x: 0, z: half - d / 2, w: half * 2 * 0.9, d, tall: r() < 0.5 },
      ];
    }
    if (t < 0.86) {
      // четыре здания
      const gap = 1.4;
      const w = (half * 2 - gap) / 2;
      const d = (half * 2 - gap) / 2;
      const out = [];
      for (const sx of [-1, 1])
        for (const sz of [-1, 1])
          out.push({
            x: sx * (half - w / 2),
            z: sz * (half - d / 2),
            w,
            d,
            tall: r() < 0.45,
          });
      return out;
    }
    // три здания: большое + два маленьких
    const w = half * 2 * 0.56;
    const w2 = half * 2 - w - 2.2;
    return [
      { x: -half + w / 2, z: 0, w: w - 1.0, d: half * 2 * 0.94, tall: true },
      { x: half - w2 / 2, z: -half + half * 0.48, w: w2 - 0.8, d: half * 0.9, tall: false },
      { x: half - w2 / 2, z: half - half * 0.48, w: w2 - 0.8, d: half * 0.9, tall: false },
    ];
  }
}
