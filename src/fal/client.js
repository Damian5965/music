import { fal } from '@fal-ai/client';
import { buildSatellitePrompt, DEPTH_PROMPT, NORMALS_PROMPT, WATER_PROMPT } from './prompts.js';

async function fetchImageAsRGBA(url, targetSize = 512) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не удалось загрузить карту (${res.status})`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, targetSize, targetSize);
  bitmap.close?.();
  return ctx.getImageData(0, 0, targetSize, targetSize).data;
}

function rgbaToBlob(rgba, size) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), size, size), 0, 0);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

export async function generateWithNanoBanana3({ apiKey, layoutRGBA, size = 512, resolution = '1K', onProgress }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Укажите ключ fal.ai API в настройках.');
  }

  fal.config({ credentials: apiKey.trim() });

  onProgress?.({ stage: 'fal_upload', progress: 0.05, label: 'Загрузка макета в fal.ai...' });
  const layoutBlob = await rgbaToBlob(layoutRGBA, size);
  const layoutUrl = await fal.storage.upload(layoutBlob);

  // 1) Layout -> Shadow-free top-down satellite image
  onProgress?.({ stage: 'fal_sat', progress: 0.14, label: 'Nano Banana 3 Edit → спутниковая карта...' });
  const satRes = await fal.subscribe('google/nano-banana-3/edit', {
    input: {
      prompt: buildSatellitePrompt(),
      image_urls: [layoutUrl],
      resolution,
      output_format: 'png',
      aspect_ratio: '1:1',
    },
  });

  const satUrl = satRes?.data?.images?.[0]?.url;
  if (!satUrl) {
    throw new Error('Nano Banana 3 не вернул спутниковое изображение.');
  }

  // 2) Parallel dense-perception calls: depth, surface normals, water mask
  onProgress?.({ stage: 'fal_maps', progress: 0.42, label: 'Dense Perception → глубина, нормали, вода...' });

  const [depthRes, normalRes, waterRes] = await Promise.all([
    fal.subscribe('google/nano-banana-3/dense-perception', {
      input: {
        image_url: satUrl,
        task: 'metric_depth',
        prompt: DEPTH_PROMPT,
        resolution,
      },
    }),
    fal.subscribe('google/nano-banana-3/dense-perception', {
      input: {
        image_url: satUrl,
        task: 'surface_normals',
        prompt: NORMALS_PROMPT,
        resolution,
      },
    }),
    fal.subscribe('google/nano-banana-3/dense-perception', {
      input: {
        image_url: satUrl,
        task: 'instance_segmentation',
        target: 'water, ocean, sea, lake, river, lagoon',
        prompt: WATER_PROMPT,
        resolution,
      },
    }),
  ]);

  const depthUrl = depthRes?.data?.image?.url || depthRes?.data?.images?.[0]?.url;
  const normalUrl = normalRes?.data?.image?.url || normalRes?.data?.images?.[0]?.url;
  const waterUrl = waterRes?.data?.image?.url || waterRes?.data?.images?.[0]?.url;

  if (!depthUrl || !normalUrl || !waterUrl) {
    throw new Error('Не все карты dense-perception получены от fal.ai.');
  }

  onProgress?.({ stage: 'fal_download', progress: 0.72, label: 'Загрузка полученных PNG-карт...' });
  const [satelliteRGBA, depthRGBA, normalRGBA, waterMaskRGBA] = await Promise.all([
    fetchImageAsRGBA(satUrl, size),
    fetchImageAsRGBA(depthUrl, size),
    fetchImageAsRGBA(normalUrl, size),
    fetchImageAsRGBA(waterUrl, size),
  ]);

  return { satelliteRGBA, depthRGBA, normalRGBA, waterMaskRGBA };
}
