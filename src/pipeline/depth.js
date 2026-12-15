// Decodes depth maps (grayscale OR turbo/rainbow metric depth from Nano Banana 3 dense-perception),
// tangent-space RGB normal maps, and water masks.

// Compact Turbo colormap lookup (256 entries) for matching dense-perception rainbow metric depth
function buildTurboLUT() {
  const lut = new Uint8Array(256 * 3);
  // Google Turbo polynomial approximation (Mikhailov 2019)
  const kRed = [0.13572138, 4.6153926, -42.66032258, 132.13108234, -152.94239396, 59.28637943];
  const kGreen = [0.09140261, 2.19418839, 4.84296658, -14.18503333, 4.27729857, 2.82956604];
  const kBlue = [0.1066733, 12.64194608, -60.58204836, 110.36276771, -89.90310912, 27.34824973];
  const evalPoly = (c, x) => {
    const x2 = x * x;
    const x3 = x2 * x;
    const x4 = x2 * x2;
    const x5 = x4 * x;
    return Math.max(0, Math.min(1, c[0] + c[1] * x + c[2] * x2 + c[3] * x3 + c[4] * x4 + c[5] * x5));
  };
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    lut[i * 3] = Math.round(evalPoly(kRed, t) * 255);
    lut[i * 3 + 1] = Math.round(evalPoly(kGreen, t) * 255);
    lut[i * 3 + 2] = Math.round(evalPoly(kBlue, t) * 255);
  }
  return lut;
}

const TURBO_LUT = buildTurboLUT();

export function isChromaticDepthImage(rgba) {
  let chromaSum = 0;
  const step = Math.max(4, Math.floor(rgba.length / 4 / 2000) * 4);
  let count = 0;
  for (let i = 0; i < rgba.length; i += step) {
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    chromaSum += max - min;
    count++;
  }
  return count > 0 && chromaSum / count > 22;
}

export function decodeDepthRGBA(rgba, w, h, invertMetric = true) {
  const N = w * h;
  const out = new Float32Array(N);
  const chromatic = isChromaticDepthImage(rgba);

  if (!chromatic) {
    for (let i = 0; i < N; i++) {
      const o = i * 4;
      const lum = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) / 255;
      out[i] = lum;
    }
  } else {
    for (let i = 0; i < N; i++) {
      const o = i * 4;
      const r = rgba[o];
      const g = rgba[o + 1];
      const b = rgba[o + 2];
      let best = 0;
      let bestDist = Infinity;
      for (let k = 0; k < 256; k += 2) {
        const dr = r - TURBO_LUT[k * 3];
        const dg = g - TURBO_LUT[k * 3 + 1];
        const db = b - TURBO_LUT[k * 3 + 2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = k;
        }
      }
      // Turbo metric depth: near (red/warm) vs far (blue/violet); flip so closer top-down peaks = high
      out[i] = invertMetric ? 1 - best / 255 : best / 255;
    }
  }

  // Normalize robustly using 1st..99th percentile
  const sample = [];
  const stride = Math.max(1, Math.floor(N / 8192));
  for (let i = 0; i < N; i += stride) sample.push(out[i]);
  sample.sort((a, b) => a - b);
  const lo = sample[Math.floor(sample.length * 0.01)] ?? 0;
  const hi = sample[Math.floor(sample.length * 0.99)] ?? 1;
  const span = Math.max(1e-4, hi - lo);
  for (let i = 0; i < N; i++) {
    out[i] = Math.max(0, Math.min(1, (out[i] - lo) / span));
  }
  return out;
}

export function decodeNormalsRGBA(rgba, w, h) {
  const N = w * h;
  const nx = new Float32Array(N);
  const ny = new Float32Array(N);
  const nz = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const o = i * 4;
    let x = (rgba[o] / 255) * 2 - 1;
    let y = (rgba[o + 1] / 255) * 2 - 1;
    let z = (rgba[o + 2] / 255) * 2 - 1;
    // Clamp nz positive for top-down heightfield stability
    if (z < 0.08) z = 0.08;
    const len = Math.hypot(x, y, z) || 1;
    nx[i] = x / len;
    ny[i] = y / len;
    nz[i] = z / len;
  }
  return { nx, ny, nz };
}

export function decodeWaterMaskRGBA(rgba, w, h) {
  const N = w * h;
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    const lum = (0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]) / 255;
    out[i] = lum > 0.5 ? Math.min(1, (lum - 0.5) * 2 + 0.5) : Math.max(0, lum * 2 - 0.5);
    out[i] = Math.max(0, Math.min(1, lum));
  }
  return out;
}
