let workerInstance = null;
let jobSeq = 1;
const pending = new Map();

function ensureWorker() {
  if (!workerInstance) {
    workerInstance = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    workerInstance.onmessage = (event) => {
      const msg = event.data;
      const entry = pending.get(msg.jobId);
      if (!entry) return;
      if (msg.type === 'progress') {
        entry.onProgress?.(msg);
      } else if (msg.type === 'error') {
        pending.delete(msg.jobId);
        entry.reject(new Error(msg.error));
      } else {
        pending.delete(msg.jobId);
        entry.resolve(msg);
      }
    };
    workerInstance.onerror = (err) => {
      for (const [, entry] of pending) {
        entry.reject(new Error(err.message || 'Ошибка Web Worker'));
      }
      pending.clear();
    };
  }
  return workerInstance;
}

function callWorker(message, transfers = [], onProgress = null) {
  const worker = ensureWorker();
  const jobId = jobSeq++;
  return new Promise((resolve, reject) => {
    pending.set(jobId, { resolve, reject, onProgress });
    worker.postMessage({ ...message, jobId }, transfers);
  });
}

export async function generatePresetLayoutAsync(presetId, size = 512, seed = 42) {
  const res = await callWorker({ type: 'presetLayout', presetId, size, seed });
  return res.rgba;
}

export async function runTerrainPipeline({ layoutRGBA, externalMaps, width, height, seed, terrain, erosion }, onProgress) {
  const transfers = [];
  const msg = { type: 'runPipeline', width, height, seed, terrain, erosion };

  if (externalMaps) {
    const sat = new Uint8ClampedArray(externalMaps.satelliteRGBA);
    const dep = new Uint8ClampedArray(externalMaps.depthRGBA);
    const nor = new Uint8ClampedArray(externalMaps.normalRGBA);
    const wat = new Uint8ClampedArray(externalMaps.waterMaskRGBA);
    msg.externalMaps = {
      satelliteRGBA: sat,
      depthRGBA: dep,
      normalRGBA: nor,
      waterMaskRGBA: wat,
    };
    transfers.push(sat.buffer, dep.buffer, nor.buffer, wat.buffer);
  } else {
    const lay = new Uint8ClampedArray(layoutRGBA);
    msg.layoutRGBA = lay;
    transfers.push(lay.buffer);
  }

  return callWorker(msg, transfers, onProgress);
}

export async function runReErode({ width, height, seed, fusedRaw, waterMask, terrain, erosion }, onProgress) {
  const fusedCopy = new Float32Array(fusedRaw);
  const waterCopy = new Float32Array(waterMask);
  return callWorker(
    { type: 'reErode', width, height, seed, fusedRaw: fusedCopy, waterMask: waterCopy, terrain, erosion },
    [fusedCopy.buffer, waterCopy.buffer],
    onProgress
  );
}

export async function upscaleHeightAsync({ height, normalRGBA, srcW, srcH, dstSize, detailStrength = 0.015, seed = 42 }) {
  const hCopy = new Float32Array(height);
  const nCopy = new Uint8ClampedArray(normalRGBA);
  const res = await callWorker(
    { type: 'upscaleExport', height: hCopy, normalRGBA: nCopy, srcW, srcH, dstSize, detailStrength, seed },
    [hCopy.buffer, nCopy.buffer]
  );
  return res.u16;
}
