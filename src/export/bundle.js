import { zipSync } from 'fflate';
import { encodeGray16PNG, encodeRawR16, encodeRGBA8PNG } from './png.js';
import { upscaleHeightAsync } from '../pipeline/client.js';

export async function buildExportBundleZip({ project, layoutRGBA, terrainData, heightRes = 1024 }) {
  const { width, height, heightField, maps, metrics } = terrainData;

  const u16 = await upscaleHeightAsync({
    height: heightField,
    normalRGBA: maps.finalNormalRGBA,
    srcW: width,
    srcH: height,
    dstSize: Math.min(4096, heightRes),
    detailStrength: 0.015,
    seed: project.seed,
  });
  const effectiveRes = Math.min(4096, heightRes);

  const files = {
    [`height_${effectiveRes}_16bit.png`]: encodeGray16PNG(u16, effectiveRes, effectiveRes),
    [`height_${effectiveRes}.r16`]: encodeRawR16(u16),
    'layout.png': encodeRGBA8PNG(layoutRGBA, width, height),
    'satellite.png': encodeRGBA8PNG(maps.satelliteRGBA, width, height),
    'depth.png': encodeRGBA8PNG(maps.depthRGBA, width, height),
    'normal_final.png': encodeRGBA8PNG(maps.finalNormalRGBA, width, height),
    'normal_input.png': encodeRGBA8PNG(maps.inputNormalRGBA, width, height),
    'water_mask.png': encodeRGBA8PNG(maps.waterMaskRGBA, width, height),
    'fused_height.png': encodeRGBA8PNG(maps.fusedHeightRGBA, width, height),
    'erosion_wear.png': encodeRGBA8PNG(maps.wearRGBA, width, height),
    'erosion_deposit.png': encodeRGBA8PNG(maps.depositRGBA, width, height),
    'flow.png': encodeRGBA8PNG(maps.flowRGBA, width, height),
    'ao.png': encodeRGBA8PNG(maps.aoRGBA, width, height),
    'metadata.json': new TextEncoder().encode(
      JSON.stringify(
        {
          name: project.name,
          generator: 'TerraBanana Studio',
          source: project.source,
          seed: project.seed,
          baseResolution: width,
          exportHeightResolution: effectiveRes,
          terrain: project.terrain,
          erosion: project.erosion,
          look: project.look,
          metrics,
          exportedAt: new Date().toISOString(),
        },
        null,
        2
      )
    ),
  };

  const zipped = zipSync(files, { level: 3 });
  return new Blob([zipped], { type: 'application/zip' });
}
