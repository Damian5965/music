// Процедурные текстуры для города (canvas 2d, без внешних ассетов).
import * as THREE from 'three';
import { makeRng, makeNoise2D, TAU } from './utils.js';

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function texFromCanvas(canvas, { repeat = true, srgb = true, aniso = 4 } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  }
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/** Асфальт: тёмно-серый с крапинками и трещинами. */
export function makeAsphaltTexture() {
  const size = 256;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(101);
  g.fillStyle = '#3a3a42';
  g.fillRect(0, 0, size, size);
  // крупные пятна
  for (let i = 0; i < 40; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 12 + rng() * 34;
    const grd = g.createRadialGradient(x, y, 0, x, y, r);
    const v = 52 + Math.floor(rng() * 18);
    grd.addColorStop(0, `rgba(${v},${v},${v + 6},0.35)`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  }
  // крапинки
  for (let i = 0; i < 5200; i++) {
    const v = 30 + Math.floor(rng() * 70);
    g.fillStyle = `rgba(${v},${v},${v + 4},${0.25 + rng() * 0.45})`;
    g.fillRect(rng() * size, rng() * size, 1 + rng() * 1.6, 1 + rng() * 1.6);
  }
  // пара трещин
  g.strokeStyle = 'rgba(18,18,22,0.55)';
  g.lineWidth = 1;
  for (let k = 0; k < 3; k++) {
    g.beginPath();
    let x = rng() * size;
    let y = rng() * size;
    g.moveTo(x, y);
    for (let s = 0; s < 7; s++) {
      x += (rng() - 0.5) * 26;
      y += 6 + rng() * 16;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return texFromCanvas(c);
}

/** Тротуар (плитка). */
export function makeSidewalkTexture() {
  const size = 256;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(202);
  g.fillStyle = '#b9b3ad';
  g.fillRect(0, 0, size, size);
  const n = 4;
  const s = size / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = 172 + Math.floor(rng() * 26) - 13;
      g.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
      g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
    }
  }
  g.strokeStyle = 'rgba(80,74,68,0.55)';
  g.lineWidth = 2;
  for (let i = 0; i <= n; i++) {
    g.beginPath();
    g.moveTo(i * s, 0);
    g.lineTo(i * s, size);
    g.stroke();
    g.beginPath();
    g.moveTo(0, i * s);
    g.lineTo(size, i * s);
    g.stroke();
  }
  for (let i = 0; i < 1400; i++) {
    g.fillStyle = `rgba(${60 + rng() * 60},${60 + rng() * 60},${60 + rng() * 60},${0.12 + rng() * 0.2})`;
    g.fillRect(rng() * size, rng() * size, 1.4, 1.4);
  }
  return texFromCanvas(c);
}

/** Газон (трава). */
export function makeGrassTexture() {
  const size = 256;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(303);
  g.fillStyle = '#3e7a35';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 9000; i++) {
    const green = rng();
    const r = 30 + green * 50;
    const gg = 95 + green * 80;
    const b = 28 + green * 35;
    g.fillStyle = `rgba(${r | 0},${gg | 0},${b | 0},${0.35 + rng() * 0.4})`;
    const x = rng() * size;
    const y = rng() * size;
    g.fillRect(x, y, 1.2, 2 + rng() * 3);
  }
  const grd = g.createRadialGradient(size / 2, size / 2, 20, size / 2, size / 2, size * 0.75);
  grd.addColorStop(0, 'rgba(120,190,90,0.14)');
  grd.addColorStop(1, 'rgba(10,40,10,0.22)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return texFromCanvas(c);
}

/** Фасад здания: сетка окон с тёплым светом, случайные шторы. */
export function makeFacadeTexture(seed = 1, baseHue = 210, lit = 0.35) {
  const size = 256;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(seed);
  // стена
  const base = new THREE.Color().setHSL(baseHue / 360, 0.16 + rng() * 0.12, 0.36 + rng() * 0.16);
  g.fillStyle = `#${base.getHexString()}`;
  g.fillRect(0, 0, size, size);
  // шум стены
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${rng() * 255},${rng() * 255},${rng() * 255},${0.03 + rng() * 0.05})`;
    g.fillRect(rng() * size, rng() * size, 2 + rng() * 4, 2 + rng() * 4);
  }
  // 4x4 окна
  const nx = 4;
  const ny = 4;
  const cw = size / nx;
  const ch = size / ny;
  for (let ix = 0; ix < nx; ix++) {
    for (let iy = 0; iy < ny; iy++) {
      const wx = ix * cw + cw * 0.2;
      const wy = iy * ch + ch * 0.18;
      const ww = cw * 0.6;
      const wh = ch * 0.62;
      // рама
      g.fillStyle = 'rgba(30,28,34,0.85)';
      g.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
      // стекло
      const isLit = rng() < lit;
      if (isLit) {
        const warm = rng();
        const col = warm > 0.4 ? `rgb(255,${205 + (rng() * 30) | 0},${120 + (rng() * 50) | 0})` : `rgb(190,225,255)`;
        g.fillStyle = col;
        g.fillRect(wx, wy, ww, wh);
        // блик
        const grd = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        grd.addColorStop(0, 'rgba(255,255,255,0.35)');
        grd.addColorStop(0.5, 'rgba(255,255,255,0)');
        grd.addColorStop(1, 'rgba(0,0,0,0.2)');
        g.fillStyle = grd;
        g.fillRect(wx, wy, ww, wh);
      } else {
        const grd = g.createLinearGradient(wx, wy, wx + ww, wy + wh);
        grd.addColorStop(0, 'rgb(60,82,120)');
        grd.addColorStop(0.55, 'rgb(34,48,74)');
        grd.addColorStop(1, 'rgb(22,30,48)');
        g.fillStyle = grd;
        g.fillRect(wx, wy, ww, wh);
      }
      // переплёт
      g.fillStyle = 'rgba(30,28,34,0.9)';
      g.fillRect(wx + ww / 2 - 1.5, wy, 3, wh);
      g.fillRect(wx, wy + wh / 2 - 1.5, ww, 3);
      // шторы иногда
      if (rng() < 0.4) {
        g.fillStyle = `rgba(${180 + rng() * 60},${150 + rng() * 60},${120 + rng() * 60},0.65)`;
        g.fillRect(wx, wy, ww * (0.18 + rng() * 0.16), wh);
        g.fillRect(wx + ww * 0.84, wy, ww * 0.16, wh);
      }
      // подоконник
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fillRect(wx - 4, wy + wh + 3, ww + 8, 3);
    }
  }
  return texFromCanvas(c);
}

/** Крыша: рубероид. */
export function makeRoofTexture() {
  const size = 128;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(404);
  g.fillStyle = '#4a4448';
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < 2400; i++) {
    const v = 50 + rng() * 45;
    g.fillStyle = `rgba(${v},${v - 4},${v - 6},0.5)`;
    g.fillRect(rng() * size, rng() * size, 2, 2);
  }
  return texFromCanvas(c);
}

/** Кирпич (для декора / бордюров). */
export function makeBrickTexture() {
  const size = 256;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(505);
  g.fillStyle = '#c9b8a6';
  g.fillRect(0, 0, size, size);
  const rows = 8;
  const cols = 4;
  const bh = size / rows;
  const bw = size / cols;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? bw / 2 : 0;
    for (let co = -1; co <= cols; co++) {
      const x = co * bw + off;
      const y = r * bh;
      const v = 120 + rng() * 40;
      g.fillStyle = `rgb(${v + 50 | 0},${v | 0},${v - 30 | 0})`;
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
    }
  }
  return texFromCanvas(c);
}

/** Мягкое радиальное пятно (для частиц пыли/дыма). */
export function makeSoftCircleTexture() {
  const size = 64;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return texFromCanvas(c, { repeat: false });
}

/** Прозрачный пузырь/звезда для эффектов. */
export function makeStarTexture() {
  const size = 64;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  g.translate(size / 2, size / 2);
  g.fillStyle = '#fff';
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 28 : 12;
    const a = (i / 10) * TAU - Math.PI / 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  return texFromCanvas(c, { repeat: false });
}

/** Дорожная разметка (полоса) — простая белая текстура с шумом. */
export function makeStripeTexture() {
  const c = makeCanvas(32);
  const g = c.getContext('2d');
  g.fillStyle = '#f2efe6';
  g.fillRect(0, 0, 32, 32);
  const rng = makeRng(606);
  for (let i = 0; i < 100; i++) {
    g.fillStyle = `rgba(60,60,70,${0.2 + rng() * 0.3})`;
    g.fillRect(rng() * 32, rng() * 32, 2, 2);
  }
  return texFromCanvas(c, { repeat: false });
}

/** Плитка бассейна. */
export function makePoolTexture() {
  const size = 128;
  const c = makeCanvas(size);
  const g = c.getContext('2d');
  const rng = makeRng(707);
  g.fillStyle = '#2aa8c9';
  g.fillRect(0, 0, size, size);
  const n = 4;
  const s = size / n;
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const v = rng();
      g.fillStyle = `rgb(${(40 + v * 40) | 0},${(160 + v * 50) | 0},${(200 + v * 40) | 0})`;
      g.fillRect(i * s + 1, j * s + 1, s - 2, s - 2);
    }
  return texFromCanvas(c);
}

/** Табличка-вывеска «ЖОПОКУС» / произвольный текст. */
export function makeLabelTexture(text, { bg = '#ff5d3b', fg = '#fff6e5', w = 512, h = 128, font = 800 } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 10;
  g.strokeRect(5, 5, w - 10, h - 10);
  g.fillStyle = fg;
  g.font = `${font} ${Math.floor(h * 0.58)}px 'Trebuchet MS', Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, w / 2, h / 2 + 4, w - 40);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
