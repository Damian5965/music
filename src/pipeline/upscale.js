import { ridgedFbm2D, fbm2D, clamp01 } from './noise.js';

/**
 * Sample Float32Array with bilinear interpolation in normalized [0..1] UV coords.
 */
function sampleBilinear(field, sw, sh, u, v) {
  const x = Math.max(0, Math.min(sw - 1.001, u * (sw - 1)));
  const y = Math.max(0, Math.min(sh - 1.001, v * (sh - 1)));
  const x0 = x | 0;
  const y0 = y | 0;
  const fx = x - x0;
  const fy = y - y0;
  const row0 = y0 * sw;
  const row1 = (y0 + 1) * sw;
  const a = field[row0 + x0];
  const b = field[row0 + x0 + 1];
  const c = field[row1 + x0];
  const d = field[row1 + x0 + 1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/**
 * Upsample heightfield to arbitrary target resolution (e.g. 512..8192)
 * while injecting fine relief derived from the normal map and micro-strata noise.
 * Returns a Uint16Array suitable for true 16-bit PNG or Unreal/Unity .r16 export.
 */
export function upsampleHeightToUint16(height, normalRGBA, srcW, srcH, dstSize, detailStrength = 0.015, seed = 42) {
  const out = new Uint16Array(dstSize * dstSize);
  let minH = Infinity;
  let maxH = -Infinity;
  for (let i = 0; i < height.length; i++) {
    if (height[i] < minH) minH = height[i];
    if (height[i] > maxH) maxH = height[i];
  }
  const span = Math.max(1e-5, maxH - minH);
  const addFine = dstSize > srcW && detailStrength > 0;
  const invDst = 1 / Math.max(1, dstSize - 1);

  for (let y = 0; y < dstSize; y++) {
    const v = y * invDst;
    const row = y * dstSize;
    const sy = Math.min(srcH - 1, Math.round(v * (srcH - 1)));
    for (let x = 0; x < dstSize; x++) {
      const u = x * invDst;
      let hVal = (sampleBilinear(height, srcW, srcH, u, v) - minH) / span;

      if (addFine) {
        // Estimate local slope energy from source normal map to boost rock detail only on steep areas
        const sx = Math.min(srcW - 1, Math.round(u * (srcW - 1)));
        const nIdx = (sy * srcW + sx) * 4;
        const nx = (normalRGBA[nIdx] / 255) * 2 - 1;
        const ny = (normalRGBA[nIdx + 1] / 255) * 2 - 1;
        const slopeEnergy = Math.min(1, Math.hypot(nx, ny) * 1.8);

        const micro = (ridgedFbm2D(u * 26, v * 26, 3, seed + 19) - 0.45) * 0.65 + (fbm2D(u * 62, v * 62, 2, seed + 71) - 0.5) * 0.35;
        hVal += micro * detailStrength * (0.18 + slopeEnergy * 0.82);
      }

      out[row + x] = Math.round(clamp01(hVal) * 65535);
    }
  }
  return out;
}
