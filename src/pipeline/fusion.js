import { integrateGradientsFC } from './fft.js';
import { blurField } from './synthesize.js';
import { clamp } from './noise.js';

/**
 * Calibrates depth scale against surface normals' gradients using slope energy ratio
 * on dry land pixels, then fuses low-frequency landform (depth) with high-frequency
 * relief (integrated surface normals). Uses border-clamped low-pass filtering so
 * opposite edges of non-periodic terrains never bleed into each other.
 */
export function fuseDepthAndNormals(depth, normals, waterMask, w, h, fusionWeight = 0.34, normalStrength = 1.15) {
  const N = w * h;
  const { nx, ny, nz } = normals;

  // Compute surface gradients p = dz/dx, q = dz/dy from tangent-space normals
  const gx = new Float32Array(N);
  const gy = new Float32Array(N);

  let gxMean = 0;
  let gyMean = 0;
  for (let i = 0; i < N; i++) {
    const invZ = 1 / Math.max(0.22, nz[i]);
    const wm = waterMask ? waterMask[i] : 0;
    const atten = (1 - wm * 0.85) * normalStrength;
    const px = clamp(-nx[i] * invZ, -2.5, 2.5) * atten;
    const qy = clamp(ny[i] * invZ, -2.5, 2.5) * atten;
    gx[i] = px;
    gy[i] = qy;
    gxMean += px;
    gyMean += qy;
  }
  gxMean /= N;
  gyMean /= N;
  for (let i = 0; i < N; i++) {
    gx[i] -= gxMean;
    gy[i] -= gyMean;
  }

  // Integrate gradients with Frankot-Chellappa FFT solver
  const normHeightRaw = integrateGradientsFC(gx, gy, w, h);

  // Calibrate vertical scale between depth and integrated normals on land pixels
  let dSum = 0;
  let nSum = 0;
  let count = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const idx = row + x;
      if (waterMask && waterMask[idx] > 0.35) continue;
      const ddx = (depth[idx + 1] - depth[idx - 1]) * 0.5;
      const ddy = (depth[idx + w] - depth[idx - w]) * 0.5;
      const dm = Math.hypot(ddx, ddy);
      const nm = Math.hypot(gx[idx], gy[idx]);
      if (dm > 0.0005 && nm > 0.002) {
        dSum += dm;
        nSum += nm;
        count++;
      }
    }
  }

  let nMean = 0;
  let dMean = 0;
  for (let i = 0; i < N; i++) {
    nMean += normHeightRaw[i];
    dMean += depth[i];
  }
  nMean /= N;
  dMean /= N;

  let nVar = 0;
  let dVar = 0;
  for (let i = 0; i < N; i++) {
    const nd = normHeightRaw[i] - nMean;
    const dd = depth[i] - dMean;
    nVar += nd * nd;
    dVar += dd * dd;
  }
  const nStd = Math.sqrt(nVar / N) || 1;
  const dStd = Math.sqrt(dVar / N) || 1;

  const slopeRatio = count > 200 ? clamp((nSum / Math.max(1e-5, dSum)) * 0.015, 0.5, 1.8) : 1;
  const normScale = (dStd / nStd) * clamp(slopeRatio, 0.65, 1.35);

  const normCalibrated = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    normCalibrated[i] = dMean + (normHeightRaw[i] - nMean) * normScale;
  }

  // Border-clamped separable low-pass filter keeps macro landform faithfully anchored
  // while pulling fine ridges, gullies, and cliff strata from the integrated normal map
  const lpRadius = Math.max(4, Math.round(w * (0.014 + (1 - clamp(fusionWeight, 0, 1)) * 0.022)));
  const depthLow = blurField(depth, w, h, lpRadius);
  const normLow = blurField(normCalibrated, w, h, lpRadius);

  const fused = new Float32Array(N);
  const hfGain = clamp(fusionWeight * 1.85, 0, 1.55);

  for (let i = 0; i < N; i++) {
    const normHigh = normCalibrated[i] - normLow[i];
    // Preserve exact macro depth basin/peak relationship without periodic wrap distortion
    const macroBase = depth[i] * 0.72 + depthLow[i] * 0.28;
    fused[i] = macroBase + normHigh * hfGain;
  }

  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < N; i++) {
    const v = fused[i];
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const span = Math.max(1e-4, maxV - minV);
  for (let i = 0; i < N; i++) {
    fused[i] = (fused[i] - minV) / span;
  }

  return fused;
}
