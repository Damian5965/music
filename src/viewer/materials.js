import * as THREE from 'three';
import { periodicFbm2D, periodicNoise2D, clamp, clamp01, smoothstep } from '../pipeline/noise.js';

const TILE_ORDER = ['snow', 'cliff', 'rock', 'forest', 'grass', 'sand'];
// 3 columns x 2 rows atlas (each tile TILE_SIZE x TILE_SIZE, mathematically seamless via periodic torus noise)
export const ATLAS_COLS = 3;
export const ATLAS_ROWS = 2;

function buildSingleTile(kind, size) {
  const N = size * size;
  const albedo = new Uint8Array(N * 4);
  const height = new Float32Array(N);

  const seedBase =
    kind === 'snow' ? 101 : kind === 'cliff' ? 202 : kind === 'rock' ? 303 : kind === 'forest' ? 404 : kind === 'grass' ? 505 : 606;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;

      const f1 = periodicFbm2D(u, v, 4, 5, seedBase, 0.52, 2);
      const f2 = periodicFbm2D(u, v, 8, 4, seedBase + 37, 0.5, 2);
      const fine = periodicNoise2D(u * 32, v * 32, 32, 32, seedBase + 91);

      let r = 128;
      let g = 128;
      let b = 128;
      let h = f1;

      if (kind === 'snow') {
        const drift = Math.sin((u * 4 + f1 * 0.8) * Math.PI * 2) * 0.5 + 0.5;
        h = f1 * 0.55 + drift * 0.25 + fine * 0.2;
        const sparkle = smoothstep(0.76, 0.92, fine) * 18;
        r = 224 + h * 26 + sparkle;
        g = 232 + h * 20 + sparkle;
        b = 242 + h * 14 + sparkle;
      } else if (kind === 'cliff') {
        const strata = Math.sin((v * 10 + f1 * 1.15) * Math.PI * 2) * 0.5 + 0.5;
        const crack = Math.abs(periodicFbm2D(u, v, 6, 4, seedBase + 55) - 0.5) * 2;
        h = crack * 0.5 + strata * 0.3 + f2 * 0.2;
        const tone = 76 + h * 68;
        r = tone + (strata - 0.5) * 14;
        g = tone + 2 + (strata - 0.5) * 8;
        b = tone + 8;
      } else if (kind === 'rock') {
        const cobble = 1 - Math.abs(f2 * 2 - 1);
        h = f1 * 0.45 + cobble * 0.35 + fine * 0.2;
        const shade = 92 + h * 72;
        r = shade + (f1 - 0.5) * 18;
        g = shade + (f1 - 0.5) * 14;
        b = shade + (f1 - 0.5) * 8;
      } else if (kind === 'forest') {
        const clump = smoothstep(0.28, 0.76, f2 * 0.65 + fine * 0.35);
        h = clump * 0.58 + f1 * 0.28 + fine * 0.14;
        r = 34 + clump * 28 + f1 * 16;
        g = 58 + clump * 46 + f1 * 18;
        b = 30 + clump * 16 + f2 * 10;
      } else if (kind === 'grass') {
        h = f1 * 0.45 + f2 * 0.35 + fine * 0.2;
        r = 88 + f1 * 38 + fine * 14;
        g = 122 + f2 * 44 + fine * 16;
        b = 54 + f1 * 20;
      } else {
        const ripple = Math.sin((u * 12 + v * 3 + f1 * 0.65) * Math.PI * 2) * 0.5 + 0.5;
        h = ripple * 0.42 + f1 * 0.25 + fine * 0.33;
        r = 198 + h * 34;
        g = 178 + h * 30;
        b = 132 + h * 26;
      }

      height[idx] = h;
      albedo[o] = Math.round(clamp(r, 0, 255));
      albedo[o + 1] = Math.round(clamp(g, 0, 255));
      albedo[o + 2] = Math.round(clamp(b, 0, 255));
      albedo[o + 3] = 255;
    }
  }

  const strength = kind === 'cliff' ? 5.2 : kind === 'rock' ? 4.4 : kind === 'forest' ? 3.8 : kind === 'sand' ? 2.6 : 2.8;
  const normal = new Uint8Array(N * 4);
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * 0.5 * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * 0.5 * strength;
      let nx = -dx;
      let ny = dy;
      let nz = 1;
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
      const o = (y * size + x) * 4;
      normal[o] = Math.round(clamp01(nx * inv * 0.5 + 0.5) * 255);
      normal[o + 1] = Math.round(clamp01(ny * inv * 0.5 + 0.5) * 255);
      normal[o + 2] = Math.round(clamp01(nz * inv * 0.5 + 0.5) * 255);
      normal[o + 3] = 255;
    }
  }

  return { albedo, normal };
}

/**
 * Packs all 6 seamless tileable PBR materials (snow, cliff, rock, forest, grass, sand)
 * into ONLY 2 textures (3x2 albedo atlas + 3x2 normal atlas) so the terrain shader stays
 * well under WebGL's minimum MAX_TEXTURE_IMAGE_UNITS=16 limit on every GPU/browser.
 */
export function createTerrainMaterialLibrary(tileSize = 256) {
  const atlasW = tileSize * ATLAS_COLS;
  const atlasH = tileSize * ATLAS_ROWS;
  const albedoData = new Uint8Array(atlasW * atlasH * 4);
  const normalData = new Uint8Array(atlasW * atlasH * 4);

  TILE_ORDER.forEach((kind, slot) => {
    const col = slot % ATLAS_COLS;
    const row = Math.floor(slot / ATLAS_COLS);
    const tile = buildSingleTile(kind, tileSize);

    for (let y = 0; y < tileSize; y++) {
      const dstY = row * tileSize + y;
      const srcOff = y * tileSize * 4;
      const dstOff = (dstY * atlasW + col * tileSize) * 4;
      albedoData.set(tile.albedo.subarray(srcOff, srcOff + tileSize * 4), dstOff);
      normalData.set(tile.normal.subarray(srcOff, srcOff + tileSize * 4), dstOff);
    }
  });

  const albedoAtlas = new THREE.DataTexture(albedoData, atlasW, atlasH, THREE.RGBAFormat);
  albedoAtlas.wrapS = THREE.ClampToEdgeWrapping;
  albedoAtlas.wrapT = THREE.ClampToEdgeWrapping;
  albedoAtlas.magFilter = THREE.LinearFilter;
  albedoAtlas.minFilter = THREE.LinearFilter;
  albedoAtlas.generateMipmaps = false;
  albedoAtlas.colorSpace = THREE.SRGBColorSpace;
  albedoAtlas.needsUpdate = true;

  const normalAtlas = new THREE.DataTexture(normalData, atlasW, atlasH, THREE.RGBAFormat);
  normalAtlas.wrapS = THREE.ClampToEdgeWrapping;
  normalAtlas.wrapT = THREE.ClampToEdgeWrapping;
  normalAtlas.magFilter = THREE.LinearFilter;
  normalAtlas.minFilter = THREE.LinearFilter;
  normalAtlas.generateMipmaps = false;
  normalAtlas.colorSpace = THREE.NoColorSpace;
  normalAtlas.needsUpdate = true;

  return {
    albedoAtlas,
    normalAtlas,
    atlasW,
    atlasH,
    dispose() {
      albedoAtlas.dispose();
      normalAtlas.dispose();
    },
  };
}
