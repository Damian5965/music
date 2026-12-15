export const SAMPLE_DEFS = [
  {
    id: 'alpine_fjord',
    title: 'Альпийский фьорд',
    subtitle: 'Ледники, гранитные пики, глубокий залив',
    tag: 'Альпы',
    seed: 104729,
    biomeStyle: 'alpine',
    terrain: {
      heightScale: 0.44,
      waterLevel: 0.02,
      fusionWeight: 0.34,
      normalStrength: 1.15,
      skirtEnabled: true,
    },
    erosion: {
      droplets: 38000,
      erosionStrength: 0.32,
      depositStrength: 0.28,
      thermalCycles: 12,
      talusAngle: 0.014,
      aoStrength: 0.78,
    },
    look: {
      satelliteTint: 0.72,
      rockSlope: 0.56,
      snowLevel: 0.68,
      snowSoftness: 0.14,
      sunAzimuth: 132,
      sunElevation: 28,
      exposure: 1.08,
      haze: 0.32,
      waterClarity: 0.66,
      waveHeight: 0.45,
      foamAmount: 0.62,
      skyPreset: 'morning',
    },
  },
  {
    id: 'volcanic_island',
    title: 'Вулканический остров',
    subtitle: 'Кальдера, лава, джунгли и бирюзовая лагуна',
    tag: 'Вулкан',
    seed: 33921,
    biomeStyle: 'volcanic',
    terrain: {
      heightScale: 0.42,
      waterLevel: 0.03,
      fusionWeight: 0.38,
      normalStrength: 1.25,
      skirtEnabled: true,
    },
    erosion: {
      droplets: 42000,
      erosionStrength: 0.36,
      depositStrength: 0.26,
      thermalCycles: 14,
      talusAngle: 0.016,
      aoStrength: 0.85,
    },
    look: {
      satelliteTint: 0.78,
      rockSlope: 0.52,
      snowLevel: 0.99,
      snowSoftness: 0.08,
      sunAzimuth: 228,
      sunElevation: 20,
      exposure: 1.12,
      haze: 0.36,
      waterClarity: 0.78,
      waveHeight: 0.58,
      foamAmount: 0.72,
      skyPreset: 'sunset',
    },
  },
  {
    id: 'red_canyon',
    title: 'Красный каньон',
    subtitle: 'Слоистые месы, дюны и извилистое русло',
    tag: 'Каньон',
    seed: 78113,
    biomeStyle: 'canyon',
    terrain: {
      heightScale: 0.36,
      waterLevel: -0.02,
      fusionWeight: 0.4,
      normalStrength: 1.35,
      skirtEnabled: true,
    },
    erosion: {
      droplets: 48000,
      erosionStrength: 0.4,
      depositStrength: 0.32,
      thermalCycles: 16,
      talusAngle: 0.018,
      aoStrength: 0.88,
    },
    look: {
      satelliteTint: 0.82,
      rockSlope: 0.48,
      snowLevel: 1.0,
      snowSoftness: 0.05,
      sunAzimuth: 245,
      sunElevation: 24,
      exposure: 1.06,
      haze: 0.42,
      waterClarity: 0.55,
      waveHeight: 0.28,
      foamAmount: 0.38,
      skyPreset: 'golden',
    },
  },
  {
    id: 'emerald_highlands',
    title: 'Изумрудное нагорье',
    subtitle: 'Речная дельта, тайга, мшистые плато и озёра',
    tag: 'Нагорье',
    seed: 55219,
    biomeStyle: 'highlands',
    terrain: {
      heightScale: 0.34,
      waterLevel: 0.01,
      fusionWeight: 0.3,
      normalStrength: 1.05,
      skirtEnabled: true,
    },
    erosion: {
      droplets: 36000,
      erosionStrength: 0.3,
      depositStrength: 0.34,
      thermalCycles: 10,
      talusAngle: 0.012,
      aoStrength: 0.74,
    },
    look: {
      satelliteTint: 0.7,
      rockSlope: 0.62,
      snowLevel: 0.84,
      snowSoftness: 0.16,
      sunAzimuth: 112,
      sunElevation: 38,
      exposure: 1.04,
      haze: 0.28,
      waterClarity: 0.7,
      waveHeight: 0.36,
      foamAmount: 0.48,
      skyPreset: 'noon',
    },
  },
];

export const TERRAIN_SCALE_PRESETS = [
  { id: 'plateau', label: 'Плато', heightScale: 0.22, normalStrength: 0.95, fusionWeight: 0.28 },
  { id: 'highland', label: 'Холмы', heightScale: 0.32, normalStrength: 1.1, fusionWeight: 0.32 },
  { id: 'alpine', label: 'Альпы', heightScale: 0.46, normalStrength: 1.25, fusionWeight: 0.36 },
  { id: 'extreme', label: 'Пики', heightScale: 0.62, normalStrength: 1.4, fusionWeight: 0.42 },
];

export const LIGHTING_PRESETS = [
  {
    id: 'morning',
    label: 'Утро',
    sunAzimuth: 128,
    sunElevation: 26,
    exposure: 1.08,
    haze: 0.32,
  },
  {
    id: 'noon',
    label: 'Полдень',
    sunAzimuth: 165,
    sunElevation: 56,
    exposure: 0.98,
    haze: 0.22,
  },
  {
    id: 'golden',
    label: 'Золотой час',
    sunAzimuth: 244,
    sunElevation: 20,
    exposure: 1.1,
    haze: 0.4,
  },
  {
    id: 'sunset',
    label: 'Закат',
    sunAzimuth: 262,
    sunElevation: 11,
    exposure: 1.18,
    haze: 0.48,
  },
  {
    id: 'overcast',
    label: 'Пасмурно',
    sunAzimuth: 145,
    sunElevation: 42,
    exposure: 1.16,
    haze: 0.56,
  },
];

export const LAYOUT_PRESETS = [
  { id: 'alpine_fjord', label: 'Фьорд' },
  { id: 'volcanic_island', label: 'Вулкан' },
  { id: 'red_canyon', label: 'Каньон' },
  { id: 'emerald_highlands', label: 'Нагорье' },
  { id: 'archipelago', label: 'Архипелаг' },
  { id: 'ridge', label: 'Хребет' },
];

export function defaultTerrainSettings() {
  return {
    heightScale: 0.42,
    waterLevel: 0.02,
    fusionWeight: 0.34,
    normalStrength: 1.15,
    meshRes: 256,
    skirtEnabled: true,
    infiniteWater: false,
  };
}

export function defaultErosionSettings() {
  return {
    droplets: 38000,
    erosionStrength: 0.32,
    depositStrength: 0.28,
    thermalCycles: 12,
    talusAngle: 0.014,
    aoStrength: 0.78,
  };
}

export function defaultLookSettings() {
  return {
    satelliteTint: 0.74,
    rockSlope: 0.56,
    snowLevel: 0.72,
    snowSoftness: 0.14,
    sunAzimuth: 132,
    sunElevation: 28,
    exposure: 1.08,
    haze: 0.32,
    waterClarity: 0.68,
    waveHeight: 0.45,
    foamAmount: 0.58,
    skyPreset: 'morning',
  };
}

export function createProjectRecord({ id, name, seed, terrain, erosion, look, source = 'local', isSample = false, sampleId = null }) {
  const now = Date.now();
  return {
    id: id || `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: name || 'Новый ландшафт',
    seed: seed ?? Math.floor(Math.random() * 999999),
    source, // 'local' | 'fal'
    isSample,
    sampleId,
    createdAt: now,
    updatedAt: now,
    terrain: { ...defaultTerrainSettings(), ...(terrain || {}) },
    erosion: { ...defaultErosionSettings(), ...(erosion || {}) },
    look: { ...defaultLookSettings(), ...(look || {}) },
    metrics: null,
  };
}
