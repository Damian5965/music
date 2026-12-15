export const BIOMES = [
  {
    id: 'deep_water',
    name: 'Глубина',
    fullName: 'Глубокая вода / Океан',
    hex: '#0f3b66',
    rgb: [15, 59, 102],
    elevation: -0.62,
    roughness: 0.9,
    isWater: true,
    hint: 'Глубокие океаны, проливы и дно фьордов',
    key: '1',
  },
  {
    id: 'shallow_water',
    name: 'Вода',
    fullName: 'Мелководье / Река / Озеро',
    hex: '#2f89b8',
    rgb: [47, 137, 184],
    elevation: -0.18,
    roughness: 0.35,
    isWater: true,
    hint: 'Прибрежные лагуны, реки, озёра и затоны',
    key: '2',
  },
  {
    id: 'sand',
    name: 'Песок',
    fullName: 'Песок / Берег / Пляж',
    hex: '#d9c382',
    rgb: [217, 195, 130],
    elevation: 0.04,
    roughness: 0.25,
    isWater: false,
    hint: 'Пологие пляжи, косы, отмели и береговые полосы',
    key: '3',
  },
  {
    id: 'meadow',
    name: 'Луг',
    fullName: 'Луг / Равнина',
    hex: '#6da34d',
    rgb: [109, 163, 77],
    elevation: 0.14,
    roughness: 0.42,
    isWater: false,
    hint: 'Открытые зелёные долины, террасы и поляны',
    key: '4',
  },
  {
    id: 'forest',
    name: 'Лес',
    fullName: 'Лес / Тайга',
    hex: '#2d5e35',
    rgb: [45, 94, 53],
    elevation: 0.22,
    roughness: 0.55,
    isWater: false,
    hint: 'Густые хвойные и лиственные массивы на предгорьях',
    key: '5',
  },
  {
    id: 'desert',
    name: 'Пустыня',
    fullName: 'Пустыня / Дюны',
    hex: '#c98f4d',
    rgb: [201, 143, 77],
    elevation: 0.18,
    roughness: 0.45,
    isWater: false,
    hint: 'Песчаные барханы, сухие плато и выветренные степи',
    key: '6',
  },
  {
    id: 'canyon',
    name: 'Каньон',
    fullName: 'Каньон / Красная скала',
    hex: '#9e5238',
    rgb: [158, 82, 56],
    elevation: 0.46,
    roughness: 0.72,
    isWater: false,
    hint: 'Слоистые терракотовые плато, обрывы и месы',
    key: '7',
  },
  {
    id: 'plateau',
    name: 'Плато',
    fullName: 'Плато / Холмы',
    hex: '#7a7866',
    rgb: [122, 120, 102],
    elevation: 0.36,
    roughness: 0.62,
    isWater: false,
    hint: 'Каменистые плоскогорья, осыпи и тундровые гряды',
    key: '8',
  },
  {
    id: 'cliff',
    name: 'Скалы',
    fullName: 'Скалы / Утёсы',
    hex: '#595e66',
    rgb: [89, 94, 102],
    elevation: 0.58,
    roughness: 0.85,
    isWater: false,
    hint: 'Крутые гранитные стены, базальт и отвесные обрывы',
    key: '9',
  },
  {
    id: 'mountain',
    name: 'Горы',
    fullName: 'Горы / Хребты',
    hex: '#8c929c',
    rgb: [140, 146, 156],
    elevation: 0.76,
    roughness: 0.95,
    isWater: false,
    hint: 'Высокие острые хребты, пики и горные перемычки',
    key: '0',
  },
  {
    id: 'snow',
    name: 'Снег',
    fullName: 'Снег / Ледник',
    hex: '#e8eef2',
    rgb: [232, 238, 242],
    elevation: 0.92,
    roughness: 0.82,
    isWater: false,
    hint: 'Заснеженные вершины, ледниковые купола и фирновые поля',
  },
  {
    id: 'lava',
    name: 'Лава',
    fullName: 'Кальдера / Лава',
    hex: '#d94f26',
    rgb: [217, 79, 38],
    elevation: 0.68,
    roughness: 0.65,
    isWater: false,
    hint: 'Вулканический кратер, раскалённые трещины и пепел',
  },
];

export const BIOME_BY_ID = Object.fromEntries(BIOMES.map((b) => [b.id, b]));

export const DEFAULT_BIOME_ID = 'mountain';

export function nearestBiomeIndex(r, g, b) {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < BIOMES.length; i++) {
    const [br, bg, bb] = BIOMES[i].rgb;
    const dr = r - br;
    const dg = g - bg;
    const db = b - bb;
    const d = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function legendPromptDescription() {
  return BIOMES.map((b) => `${b.hex} = ${b.id.replace('_', ' ')}`).join(', ');
}
