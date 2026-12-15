import { synthesizeFromLayout } from './synthesize.js';
import { decodeDepthRGBA, decodeNormalsRGBA, decodeWaterMaskRGBA } from './depth.js';
import { fuseDepthAndNormals } from './fusion.js';
import { runErosionPipeline } from './erosion.js';
import { upsampleHeightToUint16 } from './upscale.js';
import { generatePresetLayout } from './layoutPresets.js';
import { clamp01 } from './noise.js';

function scalarToGrayRGBA(field) {
  const N = field.length;
  const rgba = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const v = Math.round(clamp01(field[i]) * 255);
    const o = i * 4;
    rgba[o] = v;
    rgba[o + 1] = v;
    rgba[o + 2] = v;
    rgba[o + 3] = 255;
  }
  return rgba;
}

function scalarNormalizedToGrayRGBA(field) {
  const N = field.length;
  let minV = Infinity;
  let maxV = -Infinity;
  for (let i = 0; i < N; i++) {
    if (field[i] < minV) minV = field[i];
    if (field[i] > maxV) maxV = field[i];
  }
  const span = Math.max(1e-5, maxV - minV);
  const rgba = new Uint8ClampedArray(N * 4);
  for (let i = 0; i < N; i++) {
    const v = Math.round(clamp01((field[i] - minV) / span) * 255);
    const o = i * 4;
    rgba[o] = v;
    rgba[o + 1] = v;
    rgba[o + 2] = v;
    rgba[o + 3] = 255;
  }
  return rgba;
}

function alignHeightToShoreline(height, waterMask) {
  const N = height.length;
  const shore = [];
  let waterCount = 0;
  for (let i = 0; i < N; i++) {
    const wm = waterMask[i];
    if (wm > 0.5) waterCount++;
    if (wm > 0.18 && wm < 0.82) shore.push(height[i]);
  }

  let ref = 0;
  if (shore.length > 50) {
    shore.sort((a, b) => a - b);
    ref = shore[shore.length >> 1];
  } else if (waterCount > 20) {
    const wet = [];
    for (let i = 0; i < N; i += 2) {
      if (waterMask[i] > 0.5) wet.push(height[i]);
    }
    wet.sort((a, b) => a - b);
    ref = wet[Math.floor(wet.length * 0.92)] ?? 0;
  } else {
    // No water painted: ground minimum sits just above 0
    let minV = Infinity;
    for (let i = 0; i < N; i++) {
      if (height[i] < minV) minV = height[i];
    }
    ref = minV - 0.04;
  }

  let maxAbove = 0.01;
  for (let i = 0; i < N; i++) {
    const h = height[i] - ref;
    if (h > maxAbove) maxAbove = h;
  }

  const out = new Float32Array(N);
  const scale = 1 / Math.max(0.25, maxAbove);
  let minBelow = 0;
  let maxNorm = 0;

  for (let i = 0; i < N; i++) {
    let h = (height[i] - ref) * scale;
    const wm = waterMask[i];
    // Guarantee painted open water basins sit smoothly below shoreline while keeping natural seabed slope
    if (wm > 0.35) {
      const targetMax = -0.025 - (wm - 0.35) * 0.09;
      if (h > targetMax) {
        const blend = Math.min(1, (wm - 0.35) / 0.45);
        h = h * (1 - blend) + targetMax * blend;
      }
    }
    out[i] = h;
    if (h > maxNorm) maxNorm = h;
    if (h < minBelow) minBelow = h;
  }

  return {
    height: out,
    minHeight: minBelow,
    maxHeight: maxNorm,
    waterCoverage: waterCount / N,
  };
}

function postProgress(jobId, stage, progress, label) {
  self.postMessage({ type: 'progress', jobId, stage, progress, label });
}

self.onmessage = (event) => {
  const msg = event.data;
  const { jobId, type } = msg;

  try {
    if (type === 'presetLayout') {
      const { presetId, size, seed } = msg;
      const rgba = generatePresetLayout(presetId, size, seed);
      self.postMessage({ type: 'presetLayoutDone', jobId, rgba, size }, [rgba.buffer]);
      return;
    }

    if (type === 'upscaleExport') {
      const { height, normalRGBA, srcW, srcH, dstSize, detailStrength, seed } = msg;
      const u16 = upsampleHeightToUint16(height, normalRGBA, srcW, srcH, dstSize, detailStrength, seed);
      self.postMessage({ type: 'upscaleDone', jobId, u16, dstSize }, [u16.buffer]);
      return;
    }

    if (type === 'runPipeline') {
      const { width: w, height: h, seed, terrain, erosion, externalMaps, layoutRGBA } = msg;
      const t0 = performance.now();

      let satelliteRGBA;
      let depth;
      let depthRGBA;
      let inputNormalRGBA;
      let waterMask;
      let waterMaskRGBA;

      if (externalMaps) {
        postProgress(jobId, 'decode', 0.12, 'Декодирование карт Nano Banana 3...');
        satelliteRGBA = externalMaps.satelliteRGBA;
        depth = decodeDepthRGBA(externalMaps.depthRGBA, w, h, true);
        depthRGBA = scalarToGrayRGBA(depth);
        inputNormalRGBA = externalMaps.normalRGBA;
        waterMask = decodeWaterMaskRGBA(externalMaps.waterMaskRGBA, w, h);
        waterMaskRGBA = scalarToGrayRGBA(waterMask);
      } else {
        postProgress(jobId, 'synth', 0.12, 'Синтез спутника, глубины и нормалей...');
        const synth = synthesizeFromLayout(layoutRGBA, w, h, seed, (p) => {
          postProgress(jobId, 'synth', 0.1 + p * 0.28, 'Синтез спутника, глубины и нормалей...');
        });
        satelliteRGBA = synth.satelliteRGBA;
        depth = synth.depth;
        depthRGBA = synth.depthRGBA;
        inputNormalRGBA = synth.normalRGBA;
        waterMask = synth.waterMask;
        waterMaskRGBA = synth.waterMaskRGBA;
      }

      // FFT Frankot-Chellappa integration + frequency-domain fusion
      postProgress(jobId, 'fusion', 0.42, 'Калибровка уклонов и FFT-слияние высот...');
      const normalsDecoded = decodeNormalsRGBA(inputNormalRGBA, w, h);
      const fusedRaw = fuseDepthAndNormals(
        depth,
        normalsDecoded,
        waterMask,
        w,
        h,
        terrain.fusionWeight ?? 0.34,
        terrain.normalStrength ?? 1.15
      );
      const fusedHeightRGBA = scalarNormalizedToGrayRGBA(fusedRaw);

      // Hydraulic + thermal erosion + flow + horizon AO
      postProgress(jobId, 'erosion', 0.56, 'Гидравлическая и термическая эрозия...');
      const eroded = runErosionPipeline(
        fusedRaw,
        waterMask,
        w,
        h,
        erosion,
        seed,
        (p) => {
          postProgress(jobId, 'erosion', 0.56 + p * 0.32, 'Гидравлическая и термическая эрозия...');
        }
      );

      postProgress(jobId, 'metrics', 0.92, 'Расчёт карт износа, наносов, потока и AO...');
      const aligned = alignHeightToShoreline(eroded.height, waterMask);

      const wearRGBA = scalarToGrayRGBA(eroded.wear);
      const depositRGBA = scalarToGrayRGBA(eroded.deposit);
      const flowRGBA = scalarToGrayRGBA(eroded.flow);
      const aoRGBA = scalarToGrayRGBA(eroded.ao);

      const elapsedMs = Math.round(performance.now() - t0);

      const payload = {
        type: 'pipelineDone',
        jobId,
        width: w,
        height: h,
        fusedRaw,
        heightField: aligned.height,
        waterMask,
        wear: eroded.wear,
        deposit: eroded.deposit,
        flow: eroded.flow,
        ao: eroded.ao,
        maps: {
          satelliteRGBA,
          depthRGBA,
          inputNormalRGBA,
          waterMaskRGBA,
          fusedHeightRGBA,
          finalNormalRGBA: eroded.normals,
          wearRGBA,
          depositRGBA,
          flowRGBA,
          aoRGBA,
        },
        metrics: {
          minHeight: aligned.minHeight,
          maxHeight: aligned.maxHeight,
          waterCoverage: aligned.waterCoverage,
          estimatedPeakMeters: Math.round(Math.max(120, aligned.maxHeight * (terrain.heightScale ?? 0.42) * 6200)),
          elapsedMs,
        },
      };

      const transfers = [
        fusedRaw.buffer,
        aligned.height.buffer,
        waterMask.buffer,
        eroded.wear.buffer,
        eroded.deposit.buffer,
        eroded.flow.buffer,
        eroded.ao.buffer,
        satelliteRGBA.buffer,
        depthRGBA.buffer,
        inputNormalRGBA.buffer,
        waterMaskRGBA.buffer,
        fusedHeightRGBA.buffer,
        eroded.normals.buffer,
        wearRGBA.buffer,
        depositRGBA.buffer,
        flowRGBA.buffer,
        aoRGBA.buffer,
      ];

      self.postMessage(payload, transfers);
      return;
    }

    if (type === 'reErode') {
      const { width: w, height: h, seed, fusedRaw, waterMask, terrain, erosion } = msg;
      const t0 = performance.now();
      postProgress(jobId, 'erosion', 0.25, 'Повторная симуляция эрозии...');

      const eroded = runErosionPipeline(fusedRaw, waterMask, w, h, erosion, seed, (p) => {
        postProgress(jobId, 'erosion', 0.25 + p * 0.62, 'Повторная симуляция эрозии...');
      });

      const aligned = alignHeightToShoreline(eroded.height, waterMask);
      const wearRGBA = scalarToGrayRGBA(eroded.wear);
      const depositRGBA = scalarToGrayRGBA(eroded.deposit);
      const flowRGBA = scalarToGrayRGBA(eroded.flow);
      const aoRGBA = scalarToGrayRGBA(eroded.ao);
      const elapsedMs = Math.round(performance.now() - t0);

      const payload = {
        type: 'reErodeDone',
        jobId,
        width: w,
        height: h,
        heightField: aligned.height,
        wear: eroded.wear,
        deposit: eroded.deposit,
        flow: eroded.flow,
        ao: eroded.ao,
        maps: {
          finalNormalRGBA: eroded.normals,
          wearRGBA,
          depositRGBA,
          flowRGBA,
          aoRGBA,
        },
        metrics: {
          minHeight: aligned.minHeight,
          maxHeight: aligned.maxHeight,
          waterCoverage: aligned.waterCoverage,
          estimatedPeakMeters: Math.round(Math.max(120, aligned.maxHeight * (terrain.heightScale ?? 0.42) * 6200)),
          elapsedMs,
        },
      };

      self.postMessage(payload, [
        aligned.height.buffer,
        eroded.wear.buffer,
        eroded.deposit.buffer,
        eroded.flow.buffer,
        eroded.ao.buffer,
        eroded.normals.buffer,
        wearRGBA.buffer,
        depositRGBA.buffer,
        flowRGBA.buffer,
        aoRGBA.buffer,
      ]);
      return;
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      jobId,
      error: err?.message || String(err),
    });
  }
};
