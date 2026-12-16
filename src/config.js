// Настройки игры. Можно переопределять query-параметрами URL:
//   ?flip=1      — развернуть модель на 180° (если собака бежит задом наперёд)
//   ?raw=1       — игнорировать dog.glb и грузить исходный FBX из assets/raw
//   ?yaw=90      — довернуть модель (градусы, кратно 90)
//   ?autostart=1 — сразу начать игру (для отладки)
const q = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');

export const CONFIG = {
  DOG_LENGTH: 2.25, // длина собаки в метрах (модель нормализуется под это)
  DOG_MAX_HEIGHT: 1.9,
  GAME_TIME: 120, // длительность забега, сек
  MODEL_URL: './assets/dog.glb',
  RAW_INDEX_URLS: ['./assets/raw-index.json', '/__raw_assets.json', './__raw_assets.json'],
  FACE_FLIP: q.get('flip') === '1',
  MODEL_YAW_DEG: Number(q.get('yaw') || 0) || 0,
  FORCE_RAW: q.get('raw') === '1',
  AUTOSTART: q.get('autostart') === '1',
  LOWFX: q.get('lowfx') === '1',

  // скорость
  SPEED: {
    sneak: 1.7,
    walk: 3.4,
    trot: 6.4,
    run: 10.5,
    strafeFactor: 0.82,
    backFactor: 0.6,
  },
  // «номинальные» скорости анимаций (для подгонки timeScale)
  ANIM_SPEED: {
    sneak: 1.4,
    walk: 2.6,
    trot: 5.8,
    run: 10.5,
    backward: 1.6,
    swim: 2.4,
  },
  BITE: {
    range: 2.55,
    arcCos: 0.15, // ~81° полуугол
    cooldown: 0.28,
    stun: 0.26, // замедление после укуса во время анимации
  },
  COMBO_WINDOW: 5.5,
  PLAYER: { radius: 0.55, hp: 100 },
};
