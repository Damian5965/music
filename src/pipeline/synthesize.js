import { BIOMES, nearestBiomeIndex } from '../core/legend.js';
import { fbm2D, ridgedFbm2D, billowFbm2D, smoothstep, clamp01, clamp } from './noise.js';

/**
 * Separable fast Gaussian box-blur approximation on a Float32Array (3 passes).
 */
export function blurField(src, w, h, radius = 8) {
  const N = w * h;
  let a = new Float32Array(src);
  let b = new Float32Array(N);
  const r = Math.max(1, Math.round(radius));

  for (let pass = 0; pass < 2; pass++) {
    // Horizontal
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = a[row] * (r + 1);
      for (let x = 1; x <= r; x++) sum += a[row + Math.min(w - 1, x)];
      const inv = 1 / (2 * r + 1);
      for (let x = 0; x < w; x++) {
        b[row + x] = sum * inv;
        const removeIdx = Math.max(0, x - r);
        const addIdx = Math.min(w - 1, x + r + 1);
        sum += a[row + addIdx] - a[row + removeIdx];
      }
    }
    // Vertical
    for (let x = 0; x < w; x++) {
      let sum = b[x] * (r + 1);
      for (let y = 1; y <= r; y++) sum += b[Math.min(h - 1, y) * w + x];
      const inv = 1 / (2 * r + 1);
      for (let y = 0; y < h; y++) {
        a[y * w + x] = sum * inv;
        const removeY = Math.max(0, y - r);
        const addY = Math.min(h - 1, y + r + 1);
        sum += b[addY * w + x] - b[removeY * w + x];
      }
    }
  }
  return a;
}

/**
 * Fast 2-pass Chamfer Euclidean Distance Transform (pixels to nearest true cell in mask).
 */
function chamferDistance(mask, w, h, targetValue = 1) {
  const N = w * h;
  const dist = new Float32Array(N);
  const INF = 1e6;
  for (let i = 0; i < N; i++) {
    dist[i] = mask[i] === targetValue ? 0 : INF;
  }
  // Forward pass
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, dist[idx - 1] + 1);
      if (y > 0) {
        d = Math.min(d, dist[idx - w] + 1);
        if (x > 0) d = Math.min(d, dist[idx - w - 1] + 1.4142);
        if (x < w - 1) d = Math.min(d, dist[idx - w + 1] + 1.4142);
      }
      dist[idx] = d;
    }
  }
  // Backward pass
  for (let y = h - 1; y >= 0; y--) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x--) {
      const idx = row + x;
      let d = dist[idx];
      if (d === 0) continue;
      if (x < w - 1) d = Math.min(d, dist[idx + 1] + 1);
      if (y < h - 1) {
        d = Math.min(d, dist[idx + w] + 1);
        if (x < w - 1) d = Math.min(d, dist[idx + w + 1] + 1.4142);
        if (x > 0) d = Math.min(d, dist[idx + w - 1] + 1.4142);
      }
      dist[idx] = d;
    }
  }
  return dist;
}

/**
 * Local Procedural Synthesis Engine:
 * Converts a painted semantic biome layout RGBA buffer into:
 *  - satelliteRGBA (shadow-free top-down satellite texture)
 *  - depth (Float32Array macro landform, ~0..1)
 *  - depthRGBA (grayscale preview)
 *  - normalRGBA (tangent-space fine geological + canopy normal map)
 *  - waterMask (Float32Array 0..1)
 *  - waterMaskRGBA (grayscale preview)
 */
export function synthesizeFromLayout(layoutRGBA, w, h, seed = 104729, onProgress = null) {
  const N = w * h;
  const biomeIndices = new Uint8Array(N);
  const rawWater = new Uint8Array(N);
  const rawHighland = new Uint8Array(N);
  const rawMountain = new Uint8Array(N);
  const rawSnow = new Uint8Array(N);
  const rawCanyon = new Uint8Array(N);
  const rawLava = new Uint8Array(N);

  const rawElev = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const bIdx = nearestBiomeIndex(layoutRGBA[o], layoutRGBA[o + 1], layoutRGBA[o + 2]);
    biomeIndices[i] = bIdx;
    const b = BIOMES[bIdx];
    rawElev[i] = b.elevation;
    if (b.isWater) rawWater[i] = 1;
    if (b.id === 'plateau' || b.id === 'cliff' || b.id === 'canyon') rawHighland[i] = 1;
    if (b.id === 'mountain' || b.id === 'snow' || b.id === 'cliff') rawMountain[i] = 1;
    if (b.id === 'snow') rawSnow[i] = 1;
    if (b.id === 'canyon') rawCanyon[i] = 1;
    if (b.id === 'lava') rawLava[i] = 1;
  }

  if (onProgress) onProgress(0.2);

  // Smooth distance-to-water (land SDF > 0) and distance-to-land (ocean SDF > 0)
  const distToWater = chamferDistance(rawWater, w, h, 1);
  const distToLand = chamferDistance(rawWater, w, h, 0);
  const distToMtnEdge = chamferDistance(rawMountain, w, h, 0);
  const distToLavaEdge = chamferDistance(rawLava, w, h, 0);

  // Smooth biome elevation priors across borders for natural organic slopes
  const smoothElev = blurField(rawElev, w, h, Math.max(4, Math.round(w * 0.022)));
  const fineElev = blurField(rawElev, w, h, Math.max(2, Math.round(w * 0.008)));
  const smoothWater = blurField(Float32Array.from(rawWater), w, h, Math.max(2, Math.round(w * 0.006)));

  // Soft biome weight fields for seamless material & satellite color blending
  const weightIds = ['deep_water', 'shallow_water', 'sand', 'meadow', 'forest', 'desert', 'canyon', 'plateau', 'cliff', 'mountain', 'snow', 'lava'];
  const biomeWeights = new Map();
  for (const id of weightIds) {
    const arr = new Float32Array(N);
    let any = false;
    for (let i = 0; i < N; i++) {
      if (BIOMES[biomeIndices[i]].id === id) {
        arr[i] = 1;
        any = true;
      }
    }
    if (any) {
      biomeWeights.set(id, blurField(arr, w, h, Math.max(3, Math.round(w * 0.015))));
    } else {
      biomeWeights.set(id, null);
    }
  }

  if (onProgress) onProgress(0.45);

  const getW = (id, idx) => {
    const arr = biomeWeights.get(id);
    return arr ? arr[idx] : 0;
  };

  // Precompute macro depth + full detail heightfield
  const macroHeight = new Float32Array(N);
  const detailHeight = new Float32Array(N);
  const waterMask = new Float32Array(N);
  const satelliteRGBA = new Uint8ClampedArray(N * 4);

  const invW = 1 / w;
  const invH = 1 / h;

  for (let y = 0; y < h; y++) {
    const v = y * invH;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const u = x * invW;
      const idx = row + x;

      // Domain-warped coordinates for organic geological structure
      const warpX = fbm2D(u * 4.2, v * 4.2, 3, seed + 17) - 0.5;
      const warpY = fbm2D(u * 4.2 + 5.3, v * 4.2 + 1.9, 3, seed + 53) - 0.5;
      const wu = u + warpX * 0.085;
      const wv = v + warpY * 0.085;

      // Multi-scale noise primitives
      const nMacro = fbm2D(wu * 3.8, wv * 3.8, 4, seed + 101);
      const nRidged = ridgedFbm2D(wu * 5.2, wv * 5.2, 6, seed + 211);
      const nRidgedFine = ridgedFbm2D(u * 14.0 + warpX * 0.4, v * 14.0 + warpY * 0.4, 4, seed + 307);
      const nBillow = billowFbm2D(wu * 6.5, wv * 6.5, 4, seed + 409);
      const nMid = fbm2D(u * 11.5 + warpX * 0.3, v * 11.5 + warpY * 0.3, 4, seed + 503);
      const nMicro = fbm2D(u * 28.0, v * 28.0, 3, seed + 607);
      const nStrata = Math.sin((u * 3 + v * 2) * 14 + nMacro * 6.0) * 0.5 + 0.5;
      const nDunes = Math.pow(Math.abs(Math.sin((u * 18 + v * 11 + nMacro * 2.8) * Math.PI)), 0.72);

      // Biome weights
      const wDeep = getW('deep_water', idx);
      const wShallow = getW('shallow_water', idx);
      const wSand = getW('sand', idx);
      const wMeadow = getW('meadow', idx);
      const wForest = getW('forest', idx);
      const wDesert = getW('desert', idx);
      const wCanyon = getW('canyon', idx);
      const wPlateau = getW('plateau', idx);
      const wCliff = getW('cliff', idx);
      const wMtn = getW('mountain', idx);
      const wSnow = getW('snow', idx);
      const wLava = getW('lava', idx);

      // Signed distance from shoreline (normalized)
      const landDist = Math.min(1, distToWater[idx] / (w * 0.16));
      const seaDist = Math.min(1, distToLand[idx] / (w * 0.18));
      const mtnInterior = Math.min(1, distToMtnEdge[idx] / (w * 0.1));
      const lavaInterior = Math.min(1, distToLavaEdge[idx] / (w * 0.055));

      // Base landform macro elevation (target: shoreline ~0.0, peaks ~0.9..1.0, ocean ~-0.38..0.0)
      let base = smoothElev[idx] * 0.58 + fineElev[idx] * 0.24;

      // Carve organic underwater bathymetry
      if (rawWater[idx] === 1) {
        base -= 0.04 + seaDist * 0.26 * (0.65 + nMacro * 0.55);
      } else {
        base += Math.pow(landDist, 0.75) * 0.085;
      }

      // Add biome-specific large landforms
      const alpineBoost = (wMtn + wSnow * 1.15 + wCliff * 0.75) * (0.14 + mtnInterior * 0.26);
      base += alpineBoost * (0.48 + nRidged * 0.72);

      // Canyon terraced mesas
      let canyonDetail = 0;
      if (wCanyon > 0.02) {
        const rawC = clamp01(0.32 + nMacro * 0.52 + nBillow * 0.22);
        const steps = 6;
        const terraced = (Math.floor(rawC * steps) + smoothstep(0.18, 0.78, (rawC * steps) % 1)) / steps;
        canyonDetail = (terraced - 0.35) * 0.36 * wCanyon;
        base += canyonDetail * 0.72;
      }

      // Volcanic caldera depression when lava is surrounded by cliffs/mountains
      if (wLava > 0.02) {
        // Crater rim pushes up around lava edge, basin dips at lava center
        const rim = smoothstep(0.0, 0.4, wLava) * (1 - smoothstep(0.45, 0.95, wLava));
        base += rim * 0.22 - lavaInterior * 0.16 * wLava;
      }

      // Lowland hills / plateau rolling variation
      base += (wMeadow * 0.045 + wForest * 0.068 + wPlateau * 0.11) * (nMacro - 0.35);
      base += wSand * 0.015 * (nBillow - 0.4);
      base += wDesert * 0.042 * (nMacro - 0.3);

      // Keep macro smooth for depth map
      macroHeight[idx] = base;

      // Fine high-frequency relief injected into normal map & fused height
      let fine = 0;
      fine += (wMtn + wSnow * 0.85 + wCliff * 1.15) * (nRidgedFine - 0.35) * 0.115;
      fine += wCanyon * ((nStrata - 0.5) * 0.042 + (nRidgedFine - 0.45) * 0.062);
      fine += wDesert * (nDunes - 0.5) * 0.042;
      fine += wForest * (nMid - 0.5) * 0.036 + wForest * (nMicro - 0.5) * 0.022;
      fine += wMeadow * (nMid - 0.5) * 0.018;
      fine += wPlateau * (nRidgedFine - 0.45) * 0.045;
      fine += wLava * (nRidgedFine - 0.4) * 0.06;
      fine += wSand * (nMicro - 0.5) * 0.008;
      fine += (wDeep + wShallow) * (nMid - 0.5) * 0.014;

      detailHeight[idx] = base + fine;

      // Smooth water mask with organic coastline jitter (only near real painted coastlines)
      const coastNoise = (nMid - 0.5) * 0.16;
      waterMask[idx] = clamp01(smoothstep(0.32, 0.72, smoothWater[idx] + coastNoise * (smoothWater[idx] > 0.08 && smoothWater[idx] < 0.92 ? 1 : 0)));

      // Rich top-down shadow-free Satellite Albedo synthesis
      let r = 0;
      let g = 0;
      let b = 0;
      let wTot = 0;

      const addCol = (wt, cr, cg, cb) => {
        if (wt <= 0.0005) return;
        r += wt * cr;
        g += wt * cg;
        b += wt * cb;
        wTot += wt;
      };

      // Deep ocean bathymetry (rich dark indigo-teal)
      if (wDeep > 0) {
        const bath = clamp01(1 - seaDist * 0.65);
        addCol(wDeep, 14 + bath * 14 + nMid * 10, 46 + bath * 36 + nMid * 14, 78 + bath * 46 + nMid * 18);
      }
      // Shallow lagoon / river turquoise
      if (wShallow > 0) {
        const sh = clamp01(1 - seaDist * 1.4);
        addCol(wShallow, 32 + sh * 42 + nMid * 16, 118 + sh * 46 + nMid * 18, 148 + sh * 28 + nMid * 16);
      }
      // Sandy beach / shoreline
      if (wSand > 0) {
        const sp = nMicro * 24 - 10;
        addCol(wSand, 212 + sp, 190 + sp * 0.9, 136 + sp * 0.8);
      }
      // Alpine meadow / lush grass
      if (wMeadow > 0) {
        const lush = nMid * 0.6 + nMicro * 0.4;
        addCol(wMeadow, 88 + lush * 48, 128 + lush * 44, 62 + lush * 24);
      }
      // Dense pine forest / taiga canopy
      if (wForest > 0) {
        const canopy = smoothstep(0.2, 0.85, nMicro * 0.7 + nMid * 0.3);
        addCol(wForest, 32 + canopy * 26, 68 + canopy * 34, 38 + canopy * 20);
      }
      // Desert golden dunes
      if (wDesert > 0) {
        const dn = nDunes * 0.6 + nMid * 0.4;
        addCol(wDesert, 194 + dn * 36, 142 + dn * 30, 86 + dn * 22);
      }
      // Red stratified canyon sandstone
      if (wCanyon > 0) {
        const band = Math.sin((detailHeight[idx] * 28 + nMacro * 3) * Math.PI) * 0.5 + 0.5;
        addCol(wCanyon, 132 + band * 68, 68 + band * 44, 48 + band * 26);
      }
      // Rocky plateau / tundra
      if (wPlateau > 0) {
        const pl = nMid * 0.5 + nBillow * 0.5;
        addCol(wPlateau, 108 + pl * 36, 106 + pl * 32, 86 + pl * 26);
      }
      // Steep granite / basalt cliff
      if (wCliff > 0) {
        const st = nRidgedFine * 0.55 + nStrata * 0.45;
        addCol(wCliff, 68 + st * 44, 72 + st * 44, 78 + st * 46);
      }
      // High mountains / scree & granite ridges
      if (wMtn > 0) {
        const sc = nRidgedFine * 0.6 + nMicro * 0.4;
        addCol(wMtn, 104 + sc * 58, 108 + sc * 56, 114 + sc * 54);
      }
      // Snow / glaciers with faint cool blue crevasses
      if (wSnow > 0) {
        const gl = smoothstep(0.25, 0.85, nRidgedFine * 0.5 + nMid * 0.5);
        addCol(wSnow, 212 + gl * 36, 224 + gl * 26, 236 + gl * 18);
      }
      // Volcanic basalt crust + glowing molten magma veins inside crater
      if (wLava > 0) {
        const vein = smoothstep(0.64, 0.88, nRidgedFine * 0.65 + lavaInterior * 0.55);
        addCol(wLava, 48 + vein * 204, 34 + vein * 76, 30 + vein * 8);
      }

      if (wTot > 0) {
        r /= wTot;
        g /= wTot;
        b /= wTot;
      }

      const o = idx * 4;
      satelliteRGBA[o] = Math.round(clamp(r, 0, 255));
      satelliteRGBA[o + 1] = Math.round(clamp(g, 0, 255));
      satelliteRGBA[o + 2] = Math.round(clamp(b, 0, 255));
      satelliteRGBA[o + 3] = 255;
    }
  }

  if (onProgress) onProgress(0.8);

  // Normalize macro depth cleanly to [0..1] for depth preview & fusion input
  let minD = Infinity;
  let maxD = -Infinity;
  for (let i = 0; i < N; i++) {
    if (macroHeight[i] < minD) minD = macroHeight[i];
    if (macroHeight[i] > maxD) maxD = macroHeight[i];
  }
  const spanD = Math.max(1e-4, maxD - minD);
  const depth = new Float32Array(N);
  const depthRGBA = new Uint8ClampedArray(N * 4);
  const waterMaskRGBA = new Uint8ClampedArray(N * 4);

  for (let i = 0; i < N; i++) {
    const dv = clamp01((macroHeight[i] - minD) / spanD);
    depth[i] = dv;
    const g8 = Math.round(dv * 255);
    const w8 = Math.round(waterMask[i] * 255);
    const o = i * 4;
    depthRGBA[o] = g8;
    depthRGBA[o + 1] = g8;
    depthRGBA[o + 2] = g8;
    depthRGBA[o + 3] = 255;
    waterMaskRGBA[o] = w8;
    waterMaskRGBA[o + 1] = w8;
    waterMaskRGBA[o + 2] = w8;
    waterMaskRGBA[o + 3] = 255;
  }

  // Derive crisp tangent-space normal map from detailHeight (so fusion pulls real fine relief!)
  const normalRGBA = new Uint8ClampedArray(N * 4);
  const zScale = 3.8 * (w / 256);
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const dx = (detailHeight[y * w + xp] - detailHeight[y * w + xm]) * 0.5 * zScale;
      const dy = (detailHeight[yp * w + x] - detailHeight[ym * w + x]) * 0.5 * zScale;
      let nx = -dx;
      let ny = dy; // OpenGL +Y up
      let nz = 1;
      const invLen = 1 / (Math.hypot(nx, ny, nz) || 1);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      const o = (y * w + x) * 4;
      normalRGBA[o] = Math.round(clamp01(nx * 0.5 + 0.5) * 255);
      normalRGBA[o + 1] = Math.round(clamp01(ny * 0.5 + 0.5) * 255);
      normalRGBA[o + 2] = Math.round(clamp01(nz * 0.5 + 0.5) * 255);
      normalRGBA[o + 3] = 255;
    }
  }

  if (onProgress) onProgress(1.0);

  return {
    satelliteRGBA,
    depth,
    depthRGBA,
    normalRGBA,
    waterMask,
    waterMaskRGBA,
  };
}
