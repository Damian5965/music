import { createRng, clamp, clamp01 } from './noise.js';

/**
 * Computes hydraulic droplet erosion, thermal talus erosion,
 * dendritic flow accumulation, and 8-direction horizon ambient occlusion.
 */
export function runErosionPipeline(baseHeight, waterMask, w, h, options = {}, seed = 42, onProgress = null) {
  const N = w * h;
  const height = new Float32Array(baseHeight);
  const wear = new Float32Array(N);
  const deposit = new Float32Array(N);

  const droplets = Math.max(0, Math.round(options.droplets ?? 38000));
  const erosionStrength = clamp(options.erosionStrength ?? 0.32, 0, 1);
  const depositStrength = clamp(options.depositStrength ?? 0.28, 0, 1);
  const thermalCycles = Math.max(0, Math.round(options.thermalCycles ?? 12));
  const talusAngle = clamp(options.talusAngle ?? 0.014, 0.002, 0.06);
  const aoStrength = clamp(options.aoStrength ?? 0.78, 0, 1.5);

  const rng = createRng(seed ^ 0x9e3779b9);

  // Precompute small circular erosion brush (radius 2)
  const brushR = 2;
  const brushOffsets = [];
  const brushWeights = [];
  let wSum = 0;
  for (let dy = -brushR; dy <= brushR; dy++) {
    for (let dx = -brushR; dx <= brushR; dx++) {
      const dist = Math.hypot(dx, dy);
      if (dist <= brushR + 0.05) {
        const wt = Math.max(0, 1 - dist / (brushR + 0.25));
        brushOffsets.push([dx, dy]);
        brushWeights.push(wt);
        wSum += wt;
      }
    }
  }
  for (let i = 0; i < brushWeights.length; i++) brushWeights[i] /= wSum;

  // Hydraulic droplet erosion parameters
  const inertia = 0.08;
  const sedimentCapacityFactor = 4.2;
  const minSedimentCapacity = 0.0025;
  const evaporateSpeed = 0.025;
  const gravity = 4.0;
  const maxLifetime = 36;
  const erodeRate = erosionStrength * 0.28;
  const depositRate = depositStrength * 0.32;

  const progressStep = Math.max(1, Math.floor(droplets / 8));

  if (droplets > 0 && (erodeRate > 0.001 || depositRate > 0.001)) {
    for (let d = 0; d < droplets; d++) {
      if (onProgress && d % progressStep === 0) {
        onProgress(d / droplets);
      }

      let posX = 1 + rng() * (w - 3);
      let posY = 1 + rng() * (h - 3);
      let dirX = 0;
      let dirY = 0;
      let speed = 1;
      let water = 1;
      let sediment = 0;

      // Skip starting directly inside deep open water
      const startIdx = (posY | 0) * w + (posX | 0);
      if (waterMask && waterMask[startIdx] > 0.72) continue;

      for (let step = 0; step < maxLifetime; step++) {
        const nodeX = posX | 0;
        const nodeY = posY | 0;
        if (nodeX < 1 || nodeX >= w - 2 || nodeY < 1 || nodeY >= h - 2) break;

        const cellX = posX - nodeX;
        const cellY = posY - nodeY;
        const idx = nodeY * w + nodeX;

        const hNW = height[idx];
        const hNE = height[idx + 1];
        const hSW = height[idx + w];
        const hSE = height[idx + w + 1];

        const gradX = (hNE - hNW) * (1 - cellY) + (hSE - hSW) * cellY;
        const gradY = (hSW - hNW) * (1 - cellX) + (hSE - hNE) * cellX;
        const hOld = hNW * (1 - cellX) * (1 - cellY) + hNE * cellX * (1 - cellY) + hSW * (1 - cellX) * cellY + hSE * cellX * cellY;

        dirX = dirX * inertia - gradX * (1 - inertia);
        dirY = dirY * inertia - gradY * (1 - inertia);
        const len = Math.hypot(dirX, dirY);
        if (len > 1e-6) {
          dirX /= len;
          dirY /= len;
        } else {
          const ang = rng() * Math.PI * 2;
          dirX = Math.cos(ang);
          dirY = Math.sin(ang);
        }

        const newX = posX + dirX;
        const newY = posY + dirY;
        if (newX < 1 || newX >= w - 2 || newY < 1 || newY >= h - 2) break;

        const nX = newX | 0;
        const nY = newY | 0;
        const nfx = newX - nX;
        const nfy = newY - nY;
        const nIdx = nY * w + nX;
        const hNew =
          height[nIdx] * (1 - nfx) * (1 - nfy) +
          height[nIdx + 1] * nfx * (1 - nfy) +
          height[nIdx + w] * (1 - nfx) * nfy +
          height[nIdx + w + 1] * nfx * nfy;

        const deltaH = hNew - hOld;
        const capacity = Math.max(-deltaH * speed * water * sedimentCapacityFactor, minSedimentCapacity);

        if (sediment > capacity || deltaH > 0) {
          const amountToDeposit = deltaH > 0 ? Math.min(deltaH, sediment) : (sediment - capacity) * depositRate;
          sediment -= amountToDeposit;

          // Bilinear deposit
          const wNW = (1 - cellX) * (1 - cellY);
          const wNE = cellX * (1 - cellY);
          const wSW = (1 - cellX) * cellY;
          const wSE = cellX * cellY;

          height[idx] += amountToDeposit * wNW;
          height[idx + 1] += amountToDeposit * wNE;
          height[idx + w] += amountToDeposit * wSW;
          height[idx + w + 1] += amountToDeposit * wSE;

          deposit[idx] += amountToDeposit * wNW;
          deposit[idx + 1] += amountToDeposit * wNE;
          deposit[idx + w] += amountToDeposit * wSW;
          deposit[idx + w + 1] += amountToDeposit * wSE;
        } else {
          const waterProtect = waterMask ? 1 - waterMask[idx] * 0.78 : 1;
          const amountToErode = Math.min((capacity - sediment) * erodeRate * waterProtect, -deltaH * 0.92);
          if (amountToErode > 0) {
            for (let k = 0; k < brushOffsets.length; k++) {
              const bx = nodeX + brushOffsets[k][0];
              const by = nodeY + brushOffsets[k][1];
              if (bx < 1 || bx >= w - 1 || by < 1 || by >= h - 1) continue;
              const bIdx = by * w + bx;
              const delta = amountToErode * brushWeights[k];
              height[bIdx] -= delta;
              wear[bIdx] += delta;
            }
            sediment += amountToErode;
          }
        }

        speed = Math.sqrt(Math.max(0.02, speed * speed - deltaH * gravity));
        water *= 1 - evaporateSpeed;
        posX = newX;
        posY = newY;

        if (waterMask && waterMask[nIdx] > 0.85) {
          // Dump remaining sediment gently at river mouth / shoreline
          deposit[nIdx] += sediment * 0.5;
          break;
        }
      }
    }
  }

  // Thermal talus erosion (slumping steep unstable cliffs)
  if (thermalCycles > 0) {
    const tmp = new Float32Array(N);
    const nDirs = [
      [-1, 0, 1],
      [1, 0, 1],
      [0, -1, 1],
      [0, 1, 1],
      [-1, -1, 1.4142],
      [1, -1, 1.4142],
      [-1, 1, 1.4142],
      [1, 1, 1.4142],
    ];
    for (let c = 0; c < thermalCycles; c++) {
      tmp.set(height);
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          const h0 = tmp[idx];
          let maxDiff = 0;
          let sumExcess = 0;
          let bestNeighbor = -1;
          for (let k = 0; k < 8; k++) {
            const nx = x + nDirs[k][0];
            const ny = y + nDirs[k][1];
            const nIdx = ny * w + nx;
            const d = (h0 - tmp[nIdx]) / nDirs[k][2];
            const limit = talusAngle;
            if (d > limit) {
              sumExcess += d - limit;
              if (d > maxDiff) {
                maxDiff = d;
                bestNeighbor = nIdx;
              }
            }
          }
          if (maxDiff > talusAngle && bestNeighbor >= 0 && sumExcess > 0) {
            const move = Math.min(0.42 * (maxDiff - talusAngle), 0.015);
            height[idx] -= move;
            wear[idx] += move * 0.35;
            height[bestNeighbor] += move;
            deposit[bestNeighbor] += move * 0.45;
          }
        }
      }
    }
  }

  // Normalize wear & deposit logarithmically for crisp visual contrast
  const wearNorm = normalizeLogField(wear, 45);
  const depositNorm = normalizeLogField(deposit, 42);

  // D8 Multiple-Flow-Direction accumulation (sorted highest -> lowest)
  const flow = computeFlowAccumulation(height, waterMask, w, h);

  // 8-direction horizon-based Ambient Occlusion
  const ao = computeHorizonAO(height, w, h, aoStrength);

  // Smooth recomputed tangent-space normal map from final eroded height
  const normals = computeNormalsFromHeight(height, w, h, 3.6);

  return {
    height,
    wear: wearNorm,
    deposit: depositNorm,
    flow,
    ao,
    normals,
  };
}

function normalizeLogField(field, gain = 40) {
  const N = field.length;
  const out = new Float32Array(N);
  let maxVal = 0;
  for (let i = 0; i < N; i++) {
    if (field[i] > maxVal) maxVal = field[i];
  }
  if (maxVal < 1e-6) return out;
  const invLog = 1 / Math.log1p(maxVal * gain);
  for (let i = 0; i < N; i++) {
    out[i] = clamp01(Math.log1p(field[i] * gain) * invLog);
  }
  return out;
}

export function computeFlowAccumulation(height, waterMask, w, h) {
  const N = w * h;
  const order = new Int32Array(N);
  for (let i = 0; i < N; i++) order[i] = i;

  // Sort pixels from highest elevation to lowest
  order.sort((a, b) => height[b] - height[a]);

  const accum = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    accum[i] = waterMask && waterMask[i] > 0.6 ? 0.25 : 1.0;
  }

  const dirs = [
    [-1, 0, 1],
    [1, 0, 1],
    [0, -1, 1],
    [0, 1, 1],
    [-1, -1, 0.7071],
    [1, -1, 0.7071],
    [-1, 1, 0.7071],
    [1, 1, 0.7071],
  ];

  const weights = new Float32Array(8);

  for (let s = 0; s < N; s++) {
    const idx = order[s];
    const x = idx % w;
    const y = (idx / w) | 0;
    if (x === 0 || x === w - 1 || y === 0 || y === h - 1) continue;
    const h0 = height[idx];
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      const nIdx = (y + dirs[k][1]) * w + (x + dirs[k][0]);
      const drop = (h0 - height[nIdx]) * dirs[k][2];
      if (drop > 0) {
        // Power 1.8 sharpens dendritic channels slightly
        const wt = Math.pow(drop, 1.35);
        weights[k] = wt;
        sum += wt;
      } else {
        weights[k] = 0;
      }
    }
    if (sum > 1e-9) {
      const val = accum[idx] / sum;
      for (let k = 0; k < 8; k++) {
        if (weights[k] > 0) {
          accum[(y + dirs[k][1]) * w + (x + dirs[k][0])] += val * weights[k];
        }
      }
    }
  }

  // Log-scale flow so river networks pop beautifully without washing out flats
  const out = new Float32Array(N);
  let maxLog = 0;
  for (let i = 0; i < N; i++) {
    const v = Math.log1p(Math.max(0, accum[i] - 1));
    out[i] = v;
    if (v > maxLog) maxLog = v;
  }
  const inv = maxLog > 1e-5 ? 1 / maxLog : 0;
  for (let i = 0; i < N; i++) {
    out[i] = clamp01(Math.pow(out[i] * inv, 1.15));
  }
  return out;
}

export function computeHorizonAO(height, w, h, strength = 0.8) {
  const N = w * h;
  const ao = new Float32Array(N);
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [0.7071, 0.7071],
    [-0.7071, 0.7071],
    [0.7071, -0.7071],
    [-0.7071, -0.7071],
  ];
  const radii = [2, 5, 11, 22];
  const heightScale = w * 0.42; // consistent physical aspect ratio

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const idx = row + x;
      const h0 = height[idx] * heightScale;
      let occSum = 0;

      for (let d = 0; d < 8; d++) {
        const dx = dirs[d][0];
        const dy = dirs[d][1];
        let maxSin = 0;
        for (let r = 0; r < radii.length; r++) {
          const dist = radii[r];
          const sx = Math.min(w - 1, Math.max(0, Math.round(x + dx * dist)));
          const sy = Math.min(h - 1, Math.max(0, Math.round(y + dy * dist)));
          const dh = height[sy * w + sx] * heightScale - h0;
          if (dh > 0) {
            const sinA = dh / Math.hypot(dist, dh);
            if (sinA > maxSin) maxSin = sinA;
          }
        }
        occSum += maxSin;
      }

      const avgOcc = occSum / 8;
      ao[idx] = clamp01(1 - avgOcc * strength * 1.45);
    }
  }
  return ao;
}

export function computeNormalsFromHeight(height, w, h, zScale = 3.6) {
  const N = w * h;
  const rgba = new Uint8ClampedArray(N * 4);
  const scale = zScale * (w / 256);

  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;

      const hL = height[y * w + xm];
      const hR = height[y * w + xp];
      const hU = height[ym * w + x];
      const hD = height[yp * w + x];

      const dx = (hR - hL) * 0.5 * scale;
      const dy = (hD - hU) * 0.5 * scale;

      let nx = -dx;
      let ny = dy; // OpenGL +Y up
      let nz = 1.0;
      const invLen = 1 / (Math.hypot(nx, ny, nz) || 1);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const o = (y * w + x) * 4;
      rgba[o] = Math.round(clamp01(nx * 0.5 + 0.5) * 255);
      rgba[o + 1] = Math.round(clamp01(ny * 0.5 + 0.5) * 255);
      rgba[o + 2] = Math.round(clamp01(nz * 0.5 + 0.5) * 255);
      rgba[o + 3] = 255;
    }
  }
  return rgba;
}
