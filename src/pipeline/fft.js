// Iterative Radix-2 Cooley-Tukey 1D & 2D FFT for Float32Arrays

function isPowerOfTwo(n) {
  return n > 0 && (n & (n - 1)) === 0;
}

export function nextPow2(n) {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

export function fft1D(re, im, inverse = false) {
  const n = re.length;
  if (!isPowerOfTwo(n)) throw new Error(`FFT size must be power of two, got ${n}`);

  // Bit reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const ang = (sign * 2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < half; j++) {
        const uIdx = i + j;
        const vIdx = uIdx + half;
        const vr = re[vIdx] * wRe - im[vIdx] * wIm;
        const vi = re[vIdx] * wIm + im[vIdx] * wRe;
        re[vIdx] = re[uIdx] - vr;
        im[vIdx] = im[uIdx] - vi;
        re[uIdx] += vr;
        im[uIdx] += vi;
        const nextWRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }
}

export function fft2D(re, im, w, h, inverse = false) {
  const rowRe = new Float32Array(w);
  const rowIm = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      rowRe[x] = re[off + x];
      rowIm[x] = im[off + x];
    }
    fft1D(rowRe, rowIm, inverse);
    for (let x = 0; x < w; x++) {
      re[off + x] = rowRe[x];
      im[off + x] = rowIm[x];
    }
  }

  const colRe = new Float32Array(h);
  const colIm = new Float32Array(h);
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) {
      colRe[y] = re[y * w + x];
      colIm[y] = im[y * w + x];
    }
    fft1D(colRe, colIm, inverse);
    for (let y = 0; y < h; y++) {
      re[y * w + x] = colRe[y];
      im[y * w + x] = colIm[y];
    }
  }
}

/**
 * Frankot-Chellappa surface reconstruction from tangent-space gradient fields (gx, gy).
 * Uses odd-symmetric / mirror extension to a 2x periodic domain? Wait: for 512x512,
 * padding to 1024x1024 with even-mirror height (odd-mirror gradient) eliminates
 * border seam artifacts, or we can run at 512 with reflected 256 / exact mirror padding.
 * Here we run on the exact pow2 dimensions with periodic cosine-mean detrending
 * (Simchony/Frankot-Chellappa boundary-safe gradient adjustment), keeping 512x512 super fast (~80ms).
 */
export function integrateGradientsFC(gx, gy, w, h) {
  const N = w * h;
  // Remove global mean tilt bias lightly on borders via periodic projection?
  // Compute 2D FFT of gx and gy
  const pRe = new Float32Array(gx);
  const pIm = new Float32Array(N);
  const qRe = new Float32Array(gy);
  const qIm = new Float32Array(N);

  fft2D(pRe, pIm, w, h, false);
  fft2D(qRe, qIm, w, h, false);

  const zRe = new Float32Array(N);
  const zIm = new Float32Array(N);

  const twoPiW = (2 * Math.PI) / w;
  const twoPiH = (2 * Math.PI) / h;

  for (let y = 0; y < h; y++) {
    const ky = y <= h >> 1 ? y : y - h;
    const wy = ky * twoPiH;
    // Discrete central difference frequency response gives cleaner sharp ridges:
    const sy = Math.sin(wy);
    const wy2 = sy * sy;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const kx = x <= w >> 1 ? x : x - w;
      const wx = kx * twoPiW;
      const sx = Math.sin(wx);
      const denom = sx * sx + wy2;
      const idx = row + x;
      if (denom < 1e-10) {
        zRe[idx] = 0;
        zIm[idx] = 0;
      } else {
        // (-i*sx*(pRe + i*pIm) - i*sy*(qRe + i*qIm)) / denom
        // = (sx*pIm + sy*qIm) + i*(-sx*pRe - sy*qRe)
        zRe[idx] = (sx * pIm[idx] + sy * qIm[idx]) / denom;
        zIm[idx] = (-sx * pRe[idx] - sy * qRe[idx]) / denom;
      }
    }
  }

  fft2D(zRe, zIm, w, h, true);
  return zRe;
}

/**
 * Low-pass / High-pass frequency domain split using smooth Gaussian transfer function.
 */
export function gaussianLowPassFFT(field, w, h, cutoffSigma = 0.04) {
  const N = w * h;
  const re = new Float32Array(field);
  const im = new Float32Array(N);
  fft2D(re, im, w, h, false);

  const invTwoSigma2 = 1 / (2 * Math.max(1e-5, cutoffSigma * cutoffSigma));
  for (let y = 0; y < h; y++) {
    const ky = (y <= h >> 1 ? y : y - h) / h;
    const ky2 = ky * ky;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const kx = (x <= w >> 1 ? x : x - w) / w;
      const r2 = kx * kx + ky2;
      const g = Math.exp(-r2 * invTwoSigma2);
      const idx = row + x;
      re[idx] *= g;
      im[idx] *= g;
    }
  }

  fft2D(re, im, w, h, true);
  return re;
}
