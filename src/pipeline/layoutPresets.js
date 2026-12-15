import { BIOME_BY_ID } from '../core/legend.js';
import { fbm2D, smoothstep, createRng } from './noise.js';

/**
 * Generates crisp flat-color semantic biome layout canvases (512x512)
 * for the 4 bundled sample terrains and quick layout generator buttons.
 */
export function generatePresetLayout(presetId, size = 512, seed = 104729) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const inv = 1 / size;

  const setPx = (idx, biomeId) => {
    const [r, g, b] = BIOME_BY_ID[biomeId].rgb;
    const o = idx * 4;
    rgba[o] = r;
    rgba[o + 1] = g;
    rgba[o + 2] = b;
    rgba[o + 3] = 255;
  };

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const ny = v * 2 - 1;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const nx = u * 2 - 1;
      const idx = row + x;

      const n1 = fbm2D(u * 3.1, v * 3.1, 4, seed + 11) - 0.5;
      const n2 = fbm2D(u * 6.5, v * 6.5, 3, seed + 47) - 0.5;
      const rEdge = Math.hypot(nx * 1.05, ny * 1.05);

      if (presetId === 'alpine_fjord') {
        // Dramatic curving glacial fjord cutting through snow-capped granite ridges
        const channelCenter = Math.sin(v * Math.PI * 1.35 + 0.4) * 0.19 + n1 * 0.22;
        const channelWidth = 0.115 + (1 - v) * 0.08 + n2 * 0.03;
        const dChan = Math.abs(nx - channelCenter) / channelWidth;
        const elev = Math.min(1.15, (dChan - 0.65) * 0.48 + n1 * 0.42 + n2 * 0.2 + (1 - Math.abs(ny) * 0.25) * 0.14);

        if (dChan < 0.68 && v < 0.94 + n1 * 0.1) setPx(idx, 'deep_water');
        else if (dChan < 1.02) setPx(idx, 'shallow_water');
        else if (dChan < 1.18 && elev < 0.25) setPx(idx, 'sand');
        else if (elev < 0.28) setPx(idx, 'meadow');
        else if (elev < 0.48) setPx(idx, 'forest');
        else if (elev < 0.62) setPx(idx, 'cliff');
        else if (elev < 0.78) setPx(idx, 'mountain');
        else setPx(idx, 'snow');
      } else if (presetId === 'volcanic_island') {
        // Caldera island with glowing lava crater, dense jungle slopes, beach ring & coral lagoon
        const dist = Math.hypot(nx + n1 * 0.18, ny + n2 * 0.16) + n1 * 0.12;
        const secondaryDist = Math.hypot(nx - 0.46 + n2 * 0.08, ny + 0.36 + n1 * 0.08);
        const eff = Math.min(dist, secondaryDist * 1.58);

        if (dist < 0.13 + n2 * 0.025) setPx(idx, 'lava');
        else if (dist < 0.27 + n2 * 0.04) setPx(idx, 'cliff');
        else if (dist < 0.39 + n1 * 0.06) setPx(idx, 'mountain');
        else if (eff < 0.57 + n1 * 0.08) setPx(idx, 'forest');
        else if (eff < 0.65 + n2 * 0.06) setPx(idx, 'meadow');
        else if (eff < 0.71 + n2 * 0.05) setPx(idx, 'sand');
        else if (eff < 0.87 + n1 * 0.08) setPx(idx, 'shallow_water');
        else setPx(idx, 'deep_water');
      } else if (presetId === 'red_canyon') {
        // Sweeping S-curved river carving deep terracotta sandstone mesas surrounded by desert dunes
        const riverX = Math.sin(v * Math.PI * 2.1 - 0.35) * 0.28 + n1 * 0.16;
        const dRiv = Math.abs(nx - riverX);
        const band = dRiv + n2 * 0.08;
        const mesa = fbm2D(u * 2.6 + 1.4, v * 2.6 + 2.1, 4, seed + 89);

        if (dRiv < 0.052) setPx(idx, 'shallow_water');
        else if (dRiv < 0.092) setPx(idx, 'sand');
        else if (dRiv < 0.135 && mesa < 0.55) setPx(idx, 'meadow');
        else if (band < 0.38 || (mesa > 0.44 && rEdge < 1.15)) {
          if (mesa > 0.63 && band > 0.22) setPx(idx, 'cliff');
          else if (band > 0.28 && mesa > 0.52) setPx(idx, 'plateau');
          else setPx(idx, 'canyon');
        } else {
          setPx(idx, 'desert');
        }
      } else if (presetId === 'emerald_highlands') {
        // Lush highland basin with braided river delta, rocky crags, pine forests & clear alpine lake
        const lakeD = Math.hypot((nx + 0.12) * 1.15, (ny - 0.16) * 0.85) + n1 * 0.14;
        const ridgeD = ny * -0.65 + Math.abs(nx) * 0.35 + n1 * 0.45 + n2 * 0.18;
        const riverX = -0.12 + Math.sin((v - 0.5) * 4.2) * 0.14 + n2 * 0.05;
        const inRiver = v > 0.5 && Math.abs(nx - riverX) < 0.055 + (v - 0.5) * 0.11;

        if (lakeD < 0.24 || inRiver) {
          setPx(idx, lakeD < 0.13 ? 'deep_water' : 'shallow_water');
        } else if (lakeD < 0.3) {
          setPx(idx, 'sand');
        } else if (ridgeD > 0.72) {
          setPx(idx, 'snow');
        } else if (ridgeD > 0.52) {
          setPx(idx, 'mountain');
        } else if (ridgeD > 0.38) {
          setPx(idx, 'cliff');
        } else if (ridgeD > 0.24 || n1 > 0.1) {
          setPx(idx, 'forest');
        } else if (ridgeD > 0.02) {
          setPx(idx, 'meadow');
        } else {
          setPx(idx, 'plateau');
        }
      } else if (presetId === 'archipelago') {
        const rng = createRng(seed);
        let h = -0.5;
        for (let i = 0; i < 6; i++) {
          const cx = (rng() - 0.5) * 1.15;
          const cy = (rng() - 0.5) * 1.15;
          const rad = 0.22 + rng() * 0.24;
          const d = Math.hypot(nx - cx, ny - cy);
          h = Math.max(h, smoothstep(rad, 0, d) * (0.75 + rng() * 0.45));
        }
        const e = h + n1 * 0.35 + n2 * 0.14;
        if (e < 0.08) setPx(idx, 'deep_water');
        else if (e < 0.24) setPx(idx, 'shallow_water');
        else if (e < 0.33) setPx(idx, 'sand');
        else if (e < 0.48) setPx(idx, 'meadow');
        else if (e < 0.68) setPx(idx, 'forest');
        else if (e < 0.85) setPx(idx, 'cliff');
        else setPx(idx, 'mountain');
      } else {
        // 'ridge' — dramatic twin alpine mountain ridge with sunlit valley pass
        const ridge = 1 - Math.abs(ny * 1.15 + Math.sin(u * Math.PI * 1.7) * 0.22 + n1 * 0.3);
        const e = ridge * 0.88 + n2 * 0.26 - (rEdge > 1.05 ? (rEdge - 1.05) * 0.8 : 0);
        if (e < 0.12) setPx(idx, 'shallow_water');
        else if (e < 0.22) setPx(idx, 'sand');
        else if (e < 0.34) setPx(idx, 'meadow');
        else if (e < 0.5) setPx(idx, 'forest');
        else if (e < 0.63) setPx(idx, 'cliff');
        else if (e < 0.78) setPx(idx, 'mountain');
        else setPx(idx, 'snow');
      }
    }
  }

  return rgba;
}
