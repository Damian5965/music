export function createRng(seed = 1) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t) {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

const GRAD_X = new Float32Array(16);
const GRAD_Y = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  const ang = (i / 16) * Math.PI * 2;
  GRAD_X[i] = Math.cos(ang);
  GRAD_Y[i] = Math.sin(ang);
}

function gradDot(ix, iy, dx, dy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 2147483647);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  const g = (h ^ (h >>> 16)) & 15;
  return GRAD_X[g] * dx + GRAD_Y[g] * dy;
}

export function perlin2D(x, y, seed = 42) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);

  const n00 = gradDot(ix, iy, fx, fy, seed);
  const n10 = gradDot(ix + 1, iy, fx - 1, fy, seed);
  const n01 = gradDot(ix, iy + 1, fx, fy - 1, seed);
  const n11 = gradDot(ix + 1, iy + 1, fx - 1, fy - 1, seed);

  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 0.7071 + 0.5;
}

export function valueNoise2D(x, y, seed = 42) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);

  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

export function periodicNoise2D(x, y, periodX, periodY, seed = 42) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fade(fx);
  const v = fade(fy);

  const px = ((ix % periodX) + periodX) % periodX;
  const py = ((iy % periodY) + periodY) % periodY;
  const px1 = (px + 1) % periodX;
  const py1 = (py + 1) % periodY;

  const n00 = gradDot(px, py, fx, fy, seed);
  const n10 = gradDot(px1, py, fx - 1, fy, seed);
  const n01 = gradDot(px, py1, fx, fy - 1, seed);
  const n11 = gradDot(px1, py1, fx - 1, fy - 1, seed);
  return lerp(lerp(n00, n10, u), lerp(n01, n11, u), v) * 0.7071 + 0.5;
}

export function periodicFbm2D(x, y, basePeriod, octaves = 5, seed = 42, gain = 0.5, lacunarity = 2) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    const p = Math.max(2, Math.round(basePeriod * freq));
    sum += amp * periodicNoise2D(x * p, y * p, p, p, seed + o * 97);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return sum / norm;
}

export function fbm2D(x, y, octaves = 5, seed = 42, lacunarity = 2.03, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * perlin2D(x * freq, y * freq, seed + i * 131);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

export function ridgedFbm2D(x, y, octaves = 6, seed = 42, lacunarity = 2.08, gain = 0.52) {
  let sum = 0;
  let amp = 0.55;
  let weight = 1;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    const n = perlin2D(x * freq, y * freq, seed + i * 193) * 2 - 1;
    let signal = 1 - Math.abs(n);
    signal = signal * signal * weight;
    weight = Math.min(1, Math.max(0.18, signal * 1.9));
    sum += signal * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return Math.min(1, Math.max(0, sum / norm));
}

export function billowFbm2D(x, y, octaves = 4, seed = 42, lacunarity = 2.02, gain = 0.5) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    const n = perlin2D(x * freq, y * freq, seed + i * 71) * 2 - 1;
    sum += amp * Math.abs(n);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }
  return sum / norm;
}

export function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
