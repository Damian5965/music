// ЖОПОКУС — точка входа: сцена, камера, игровой цикл, HUD, галерея анимаций.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { buildCity, blockCenter, HALF, N, BLOCK, CORE } from './city.js';
import { DogModel } from './dog.js';
import { Player } from './player.js';
import { HumanManager, ARCHETYPES } from './humans.js';
import { Effects } from './effects.js';
import { Sfx } from './audio.js';
import { Input } from './input.js';
import { vfsFromFiles, vfsFromRaw, idbLoadArchive, idbSaveArchive, idbHasArchive, idbClearArchive, baseName } from './archive.js';
import { clamp, damp, dampAngle, angleDelta, rand, choice, TAU, plural, esc } from './utils.js';

// ---------------------------------------------------------------- ошибки
const errors = [];
window.addEventListener('error', (e) => errors.push(String(e.error?.stack || e.message || e.error)));
window.addEventListener('unhandledrejection', (e) => errors.push(String(e.reason?.stack || e.reason)));
window.__errors = errors;

const $ = (id) => document.getElementById(id);
const els = {
  canvas: $('game'),
  hud: $('hud'),
  score: $('score'),
  combo: $('combo'),
  timer: $('timer'),
  timerFill: $('timer-fill'),
  hpFill: $('hp-fill'),
  animChip: $('anim-chip'),
  speedChip: $('speed-chip'),
  animsUsed: $('anims-used'),
  minimap: $('minimap'),
  crosshair: $('crosshair'),
  popups: $('popups'),
  toast: $('toast'),
  startScreen: $('start-screen'),
  loader: $('loader'),
  loaderFill: $('loader-fill'),
  loaderText: $('loader-text'),
  btnPlay: $('btn-play'),
  modelInfo: $('model-info'),
  bestLine: $('best-line'),
  pauseScreen: $('pause-screen'),
  pauseCard: document.querySelector('.pause-card'),
  animList: $('anim-list'),
  galleryCount: $('gallery-count'),
  btnResume: $('btn-resume'),
  btnRestart: $('btn-restart'),
  overScreen: $('over-screen'),
  overTitle: $('over-title'),
  overScore: $('over-score'),
  overBites: $('over-bites'),
  overCombo: $('over-combo'),
  overAnims: $('over-anims'),
  overBest: $('over-best'),
  btnAgain: $('btn-again'),
  fatal: $('fatal'),
  drop: $('model-drop'),
  dropText: $('drop-text'),
  dropStatus: $('drop-status'),
  btnPickZip: $('btn-pick-zip'),
  btnPickFiles: $('btn-pick-files'),
  btnPickDir: $('btn-pick-dir'),
  btnForget: $('btn-forget-raw'),
  fileZip: $('file-zip'),
  fileModel: $('file-model'),
  fileDir: $('file-dir'),
};

// ---------------------------------------------------------------- рендерер и сцена
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas: els.canvas, antialias: !CONFIG.LOWFX, powerPreference: 'high-performance' });
} catch (e) {
  els.fatal.textContent = 'WebGL недоступен в этом браузере :(\n' + e;
  els.fatal.classList.remove('hidden');
  throw e;
}
let pixelRatio = CONFIG.LOWFX ? 0.75 : Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = !CONFIG.LOWFX;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

/** Автопонижение качества: если fps стабильно низкий — выключаем тени и уменьшаем разрешение. */
const quality = { level: CONFIG.LOWFX ? 2 : 0, lowStreak: 0 };
function degradeQuality(avgFps) {
  if (CONFIG.LOWFX) return;
  if (avgFps < 26) quality.lowStreak++;
  else quality.lowStreak = 0;
  if (quality.lowStreak >= 3 && quality.level < 2) {
    quality.level++;
    quality.lowStreak = 0;
    if (quality.level === 1) {
      sun.castShadow = false;
      renderer.shadowMap.enabled = false;
      renderer.shadowMap.needsUpdate = true;
      pixelRatio = Math.min(pixelRatio, 1);
    } else if (quality.level === 2) {
      pixelRatio = 0.7;
      scene.fog.far = 140;
    }
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
  }
}

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xb8d4ee, 60, 210);

const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 700);
camera.position.set(0, 8, 16);

// ---- небо ----
{
  const skyGeo = new THREE.SphereGeometry(500, 24, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      top: { value: new THREE.Color(0x3f7fd6) },
      mid: { value: new THREE.Color(0x9cc7f2) },
      bot: { value: new THREE.Color(0xffe2c0) },
      sunDir: { value: new THREE.Vector3(0.45, 0.55, -0.7).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p;
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 top; uniform vec3 mid; uniform vec3 bot; uniform vec3 sunDir;
      void main() {
        float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
        vec3 col = mix(bot, mid, smoothstep(0.36, 0.52, h));
        col = mix(col, top, smoothstep(0.5, 0.95, h));
        float sun = pow(max(dot(normalize(vDir), sunDir), 0.0), 220.0);
        float glow = pow(max(dot(normalize(vDir), sunDir), 0.0), 8.0);
        col += vec3(1.0, 0.9, 0.7) * sun * 1.6 + vec3(1.0, 0.75, 0.5) * glow * 0.25;
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  sky.frustumCulled = false;
  scene.add(sky);
  scene.userData.sky = sky;
}

// ---- свет ----
const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x6e5a4a, 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 140;
sun.shadow.camera.left = -42;
sun.shadow.camera.right = 42;
sun.shadow.camera.top = 42;
sun.shadow.camera.bottom = -42;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.035;
scene.add(sun);
scene.add(sun.target);
const sunOffset = new THREE.Vector3(38, 62, -30);

// ---- город, эффекты, звук ----
const city = buildCity(scene);
const fx = new Effects(scene);
const sfx = new Sfx();
const input = new Input(els.canvas);
const humans = new HumanManager(scene, city, sfx);

// ---------------------------------------------------------------- состояние игры
const G = {
  state: 'loading', // loading | menu | playing | paused | over
  time: 0,
  timeLeft: CONFIG.GAME_TIME,
  score: 0,
  displayScore: 0,
  combo: 0,
  comboT: 0,
  maxCombo: 0,
  bites: 0,
  knocked: 0,
  prizes: 0,
  lives: 3,
  animsUsed: new Set(),
  animLog: [], // последние использованные
  pausedAt: 0,
  previewClip: null,
  shake: 0,
  flash: 0,
  camYaw: -Math.PI / 2 + Math.PI, // камера смотрит на собаку
  camPitch: 0.34,
  camDist: 7.4,
  camIdleT: 99,
  camTargetX: 0,
  camTargetY: 0,
  camTargetZ: 0,
  camPos: new THREE.Vector3(),
  camLook: new THREE.Vector3(),
  best: Number(localStorage.getItem('zhopokus_best') || 0),
  toastT: 0,
  spawnPoint: { x: 38, z: 0, yaw: -Math.PI / 2 },
  debug: false,
};

let dogModel = null;
let player = null;
let lastTime = performance.now();
let clockTime = 0;

// ---------------------------------------------------------------- загрузка модели
const dog = new DogModel();
dog.renderer = renderer; // нужен KTX2Loader (Basis) для .ktx2-текстур в архивах
const fp = { x: G.spawnPoint.x, z: G.spawnPoint.z };
scene.add(dog.root);
dog.root.position.set(fp.x, 0.05, fp.z);

function setLoader(p, text) {
  if (els.loaderFill) els.loaderFill.style.width = `${Math.round(clamp(p, 0, 1) * 100)}%`;
  if (text && els.loaderText) els.loaderText.textContent = text;
}

bindModelDropUI();

async function init() {
  setLoader(0.05, 'Загружаю собаку…');
  try {
    // 1) архив/папка, положенные в public/assets/raw/ (или собранные заранее)
    let vfs = null;
    let label = '';
    try {
      vfs = await vfsFromRaw(CONFIG.RAW_INDEX_URLS, (p, txt) => setLoader(0.05 + p * 0.3, txt));
      if (vfs) label = vfs.label || 'assets/raw';
    } catch (e) {
      console.warn('[raw]', e);
    }
    // 2) архив, сохранённый в браузере (пользователь уже перетаскивал zip)
    if (!vfs) {
      try {
        const saved = await idbLoadArchive();
        if (saved) {
          vfs = saved.vfs;
          label = saved.label;
          setLoader(0.35, `Найден сохранённый архив: ${label}`);
        }
      } catch (e) {
        console.warn('[idb]', e);
      }
    }
    if (vfs) {
      await applyVfs(vfs, label, (p, txt) => setLoader(0.35 + p * 0.55, txt));
    } else {
      await dog.load((p, txt) => setLoader(0.05 + p * 0.85, txt));
    }
  } catch (e) {
    // модель не загрузилась — включаем процедурную собаку, чтобы игра всё равно работала
    console.warn('Модель не загружена, использую процедурную собаку:', e);
    dog._install({ root: new THREE.Group(), animations: [], source: '—' });
    els.loader?.classList.add('error');
  }
  setLoader(1, dog.isProcedural ? 'Модель не найдена — играю с процедурной собакой' : 'Собака готова!');
  finishLoading();
}

// ---------------------------------------------------------------- своя модель (zip с волком)
/**
 * Применяет VFS (архив/папку) как модель собаки. Работает и до старта игры, и на лету:
 * пересобирает плеер, галерею и HUD, сохраняя позицию и состояние.
 */
async function applyVfs(vfs, label, onProgress = (p, txt) => setLoader(p, txt)) {
  await dog.loadFromVfs(vfs, onProgress);
  rebuildAfterModelChange();
  setDropStatus(`✅ Загружено: ${label} • анимаций: ${dog.clips.length} • текстур: ${dog.info.textures ?? 0} • материалов с текстурами: ${dog.info.textured ?? 0}/${dog.info.materials ?? 0}`, 'ok');
}

/** Пересобирает всё, что зависит от модели: плеер, галерею, HUD, инфо-строку. */
function rebuildAfterModelChange() {
  const info = dog.info;
  const parts = [`Модель: ${info.source}`, `анимаций: ${info.animCount}`];
  if (info.materials) parts.push(`текстур: ${info.textures ?? 0} (${info.textured ?? 0}/${info.materials} мат.)`);
  if (dog.isProcedural) parts.push('процедурная собака');
  els.modelInfo.textContent = parts.join(' • ');
  buildGallery();
  G.animsUsed.clear();
  if (!player) return; // ещё не было finishLoading — player создастся там
  // сохраняем состояние собаки
  const px = player.x, pz = player.z, py = player.y, pyaw = player.yaw;
  const hp = player.hp, alive = player.alive;
  const wasPlaying = G.state === 'playing';
  player = new Player(dog, city, sfx, fx);
  player.reset(px, pz, pyaw);
  player.y = py;
  player.hp = hp;
  player.alive = alive;
  player._onUsed = null;
  dog.root.position.set(px, py, pz);
  // подходящая поза: в игре — idle игрока (дальше маршрутизация сама подхватит), в меню/паузе — idle модели
  if (wasPlaying) {
    player.mode = 'idle';
    player.playIdle();
  } else if (dog.clips.length) {
    dog.playFirstRole(['idle', 'walk', 'other'], { loop: true, fade: 0.2 });
  }
  updateAnimUsageHud();
  refreshGalleryState();
}

function setDropStatus(text, cls = '') {
  if (!els.dropStatus) return;
  els.dropStatus.textContent = text;
  if (els.drop) {
    els.drop.classList.toggle('ok', cls === 'ok');
    els.drop.classList.toggle('err', cls === 'err');
    els.drop.classList.toggle('busy', cls === 'busy');
  }
}

let busyLoadingModel = false;
/** Обрабатывает выбранные/перетащенные файлы: делает VFS, применяет модель, сохраняет в браузере. */
async function handleModelFiles(fileList, { save = true, label = '' } = {}) {
  const files = [...(fileList || [])].filter(Boolean);
  if (!files.length || busyLoadingModel) return;
  if (G.state === 'loading') {
    setDropStatus('⏳ Подождите секунду — идёт первичная загрузка, потом бросьте файл ещё раз.');
    return;
  }
  busyLoadingModel = true;
  try {
    setDropStatus('⏳ Читаю файлы…', 'busy');
    els.loader?.classList.remove('error');
    const vfs = await vfsFromFiles(files, (p, txt) => setDropStatus(`⏳ ${txt}`, 'busy'));
    if (!vfs) {
      setDropStatus('❌ Не нашёл zip или файлы модели', 'err');
      return;
    }
    const lbl = label || vfs.label || (files.length === 1 ? files[0].name : `файлов: ${files.length}`);
    setDropStatus(`⏳ Распаковываю и подключаю текстуры (${vfs.names.length} файлов)…`, 'busy');
    await applyVfs(vfs, lbl, (p, txt) => {
      setDropStatus(`⏳ ${txt}`, 'busy');
      if (G.state === 'loading') setLoader(0.5 + p * 0.4, txt);
    });
    if (els.btnForget) els.btnForget.hidden = false;
    if (save) {
      try {
        await idbSaveArchive(files);
      } catch (e) {
        console.warn('[idb] не сохранилось (не страшно):', e);
      }
    }
  } catch (e) {
    console.error('[model]', e);
    setDropStatus(`❌ ${e && e.message ? e.message : e}`, 'err');
  } finally {
    busyLoadingModel = false;
    setLoader(1, 'Собака готова!');
  }
}

function bindModelDropUI() {
  const dz = els.drop;
  if (!dz) return;
  // кнопки-пикеры
  els.btnPickZip?.addEventListener('click', () => els.fileZip?.click());
  els.btnPickFiles?.addEventListener('click', () => els.fileModel?.click());
  els.btnPickDir?.addEventListener('click', () => els.fileDir?.click());
  els.fileZip?.addEventListener('change', (e) => {
    const fl = e.target.files;
    handleModelFiles(fl, { label: fl && fl[0] ? fl[0].name : '' });
    e.target.value = '';
  });
  els.fileModel?.addEventListener('change', (e) => {
    const fl = e.target.files;
    handleModelFiles(fl, { label: fl && fl.length === 1 ? fl[0].name : `файлов: ${fl ? fl.length : 0}` });
    e.target.value = '';
  });
  els.fileDir?.addEventListener('change', (e) => {
    const fl = e.target.files;
    const first = fl && fl[0] ? fl[0].webkitRelativePath || fl[0].name : '';
    handleModelFiles(fl, { label: first ? `папка ${first.split('/')[0]}` : '' });
    e.target.value = '';
  });
  els.btnForget?.addEventListener('click', async () => {
    await idbClearArchive();
    els.btnForget.hidden = true;
    setDropStatus('Архив забыт. Обновите страницу, чтобы вернуться к тестовой модели.');
  });

  // drag & drop на всю страницу
  let dragDepth = 0;
  const isFileDrag = (e) => {
    const dt = e.dataTransfer;
    if (!dt) return false;
    const types = dt.types ? [...dt.types] : [];
    return types.includes('Files');
  };
  window.addEventListener('dragenter', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth++;
    document.body.classList.add('file-drag');
  });
  window.addEventListener('dragover', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (e) => {
    if (!isFileDrag(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) document.body.classList.remove('file-drag');
  });
  window.addEventListener('drop', (e) => {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('file-drag');
    const items = e.dataTransfer.files ? [...e.dataTransfer.files] : [];
    if (items.length) {
      // если игра идёт — ставим на паузу, чтобы не получить по жопе во время загрузки
      if (G.state === 'playing') pauseGame();
      handleModelFiles(items, { label: items.length === 1 ? items[0].name : `файлов: ${items.length}` });
    }
  });
  // если в браузере уже сохранён архив — показываем кнопку «забыть»
  idbHasArchive().then((has) => {
    if (has && els.btnForget) {
      els.btnForget.hidden = false;
      if (els.dropStatus && !els.dropStatus.textContent) els.dropStatus.textContent = 'Архив сохранён в браузере — загрузится автоматически.';
    }
  });
}

function finishLoading() {
  // собираем игрока
  player = new Player(dog, city, sfx, fx);
  const sp = G.spawnPoint;
  player.reset(sp.x, sp.z, sp.yaw);
  G.camYaw = sp.yaw; // камера смотрит туда же, куда и собака (стоит позади)
  dog.root.position.set(sp.x, city.groundY(sp.x, sp.z), sp.z);
  humanMgrInit = true;

  // население
  humans.spawnInitial(30);

  // HUD-инфо
  const info = dog.info;
  {
    const parts = [`Модель: ${info.source}`, `анимаций: ${info.animCount}`];
    if (info.materials) parts.push(`текстур: ${info.textures ?? 0} (${info.textured ?? 0}/${info.materials} мат.)`);
    if (dog.isProcedural) parts.push('процедурная собака');
    els.modelInfo.textContent = parts.join(' • ');
  }
  els.btnPlay.disabled = false;
  buildGallery();
  updateBestLine();
  updateAnimUsageHud();
  // если модель взята из архива/папки — показываем это в блоке загрузки
  if (dog.vfs && !els.dropStatus?.textContent) {
    setDropStatus(`✅ Модель взята из архива: ${dog.info.source} • анимаций: ${dog.clips.length} • текстур: ${dog.info.textures ?? 0}`, 'ok');
    if (els.btnForget) els.btnForget.hidden = false;
  }

  G.state = 'menu';
  lastTime = performance.now();
  requestAnimationFrame(frame);

  if (CONFIG.AUTOSTART) startGame();
}

function updateBestLine() {
  if (G.best > 0) els.bestLine.textContent = `🏆 Лучший результат: ${G.best}`;
  else els.bestLine.textContent = '';
}

// ---------------------------------------------------------------- галерея анимаций
function buildGallery() {
  els.animList.innerHTML = '';
  if (!dog.clips.length) {
    els.animList.innerHTML = '<div style="grid-column:1/-1;opacity:.65;font-size:13px;font-weight:700">Модель без анимаций — используется процедурная анимация.</div>';
    els.galleryCount.textContent = '0/0';
    return;
  }
  // группируем по ролям в порядке списка
  const order = [...dog.clips].sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  for (const c of order) {
    const btn = document.createElement('button');
    btn.className = 'anim-btn';
    btn.dataset.name = c.name;
    btn.innerHTML = `<span class="nm">${esc(c.name)}</span><span class="du">${c.duration.toFixed(1)}с</span>`;
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      previewClip(c.name);
    });
    els.animList.appendChild(btn);
  }
  refreshGalleryState();
}

function refreshGalleryState() {
  if (!els.animList) return;
  for (const btn of els.animList.querySelectorAll('.anim-btn')) {
    const n = btn.dataset.name;
    btn.classList.toggle('used', G.animsUsed.has(n));
    btn.classList.toggle('playing', G.previewClip === n);
  }
}

function previewClip(name) {
  if (!dog.actions.has(name)) return;
  G.previewClip = name;
  // предпросмотр в галерее не засчитывается как «использовано в игре»
  dog.countUsage = false;
  dog.play(name, { loop: true, fade: 0.12, speed: 1, restart: true });
  dog.countUsage = true;
  refreshGalleryState();
}

function updateAnimUsageHud() {
  const total = dog.clips.length;
  const used = G.animsUsed.size;
  if (total > 0) {
    els.animsUsed.textContent = `Анимации: ${used} / ${total}`;
    els.galleryCount.textContent = `${used}/${total}`;
  } else if (dog.isProcedural) {
    els.animsUsed.textContent = 'Анимации: процедурные';
    els.galleryCount.textContent = '0/0';
  } else {
    els.animsUsed.textContent = 'Анимации: 0 (в модели нет клипов)';
    els.galleryCount.textContent = '0/0';
  }
}

dog.onUsed((name) => {
  if (!G.animsUsed.has(name)) {
    G.animsUsed.add(name);
    updateAnimUsageHud();
    refreshGalleryState();
  }
});

// ---------------------------------------------------------------- запуск/пауза/конец
function startGame() {
  sfx.ensure();
  G.state = 'playing';
  G.timeLeft = CONFIG.GAME_TIME;
  G.score = 0;
  G.displayScore = 0;
  G.combo = 0;
  G.comboT = 0;
  G.maxCombo = 0;
  G.bites = 0;
  G.knocked = 0;
  G.prizes = 0;
  G.lives = 3;
  G.animsUsed.clear();
  G.previewClip = null;
  G.shake = 0;
  G.flash = 0;

  // пересоздаём людей (свежие)
  humans.dispose();
  humans.spawnInitial(30);

  // призы-хотдоги возвращаем
  for (const c of city.carts) {
    c.taken = false;
    c.respawnAt = 0;
  }

  const sp = G.spawnPoint;
  player.reset(sp.x, sp.z, sp.yaw);
  G.camYaw = player.yaw;
  G.camPitch = 0.34;
  G.camDist = 7.4;
  G.camIdleT = 99;
  G.camPos.set(sp.x - Math.sin(G.camYaw) * 9, 4, sp.z - Math.cos(G.camYaw) * 9);

  els.startScreen.classList.add('hidden');
  els.overScreen.classList.add('hidden');
  els.pauseScreen.classList.add('hidden');
  els.hud.classList.remove('hidden');
  refreshGalleryState();
  updateAnimUsageHud();
  input.reset();
  if (!G.autostartNoLock) input.requestLock();
  toast('ЗАДАНИЕ: КУСАЙ ГОРОЖАН ЗА ЖОПЫ!', 2.6);
  sfx.cheer();
  lastTime = performance.now();
}

function pauseGame() {
  if (G.state !== 'playing') return;
  G.state = 'paused';
  input.exitLock();
  input.reset();
  els.pauseScreen.classList.remove('hidden');
  refreshGalleryState();
  // показать idle
  G.previewClip = null;
  if (!dog.isProcedural) dog.playFirstRole(['idle', 'walk', 'other'], { loop: true, fade: 0.2 });
  refreshGalleryState();
}

function resumeGame() {
  if (G.state !== 'paused') return;
  G.state = 'playing';
  G.previewClip = null;
  els.pauseScreen.classList.add('hidden');
  input.reset();
  input.requestLock();
  // вернуть локомоционную анимацию
  player.currentLinked = null;
  if (dog.current) dog.current.fadeOut(0.15);
  dog.current = null;
  dog.currentName = '';
  player._routeAnimation(0.016, { forwardIn: 0, strafeIn: 0, shift: false, ctrl: false, alt: false, hasMove: false });
  lastTime = performance.now();
}

function endGame(reason = 'time') {
  if (G.state !== 'playing') return;
  G.state = 'over';
  input.exitLock();
  input.reset();
  if (G.score > G.best) {
    G.best = Math.round(G.score);
    localStorage.setItem('zhopokus_best', String(G.best));
  }
  els.hud.classList.add('hidden');
  els.pauseScreen.classList.add('hidden');
  els.overScreen.classList.remove('hidden');
  els.overTitle.textContent = reason === 'lives' ? 'СОБАКА БЕЗ СИЛ!' : reason === 'all' ? 'ВСЕХ ПЕРЕКУСАЛИ!' : 'ВРЕМЯ ВЫШЛО!';
  els.overScore.textContent = Math.round(G.score);
  els.overBites.textContent = G.bites;
  els.overCombo.textContent = `x${G.maxCombo}`;
  els.overAnims.textContent = `${G.animsUsed.size}/${dog.clips.length || '—'}`;
  els.overBest.textContent = `🏆 Лучший результат: ${G.best}`;
  updateBestLine();
  sfx.end();
}

// ---------------------------------------------------------------- тосты, попапы
function toast(text, dur = 2) {
  els.toast.textContent = text;
  els.toast.classList.add('show');
  G.toastT = dur;
}

const _v = new THREE.Vector3();
function popup(text, cls, x, y, z) {
  _v.set(x, y, z).project(camera);
  if (_v.z > 1 || _v.z < -1) return;
  const sx = (_v.x * 0.5 + 0.5) * window.innerWidth;
  const sy = (-_v.y * 0.5 + 0.5) * window.innerHeight;
  const el = document.createElement('div');
  el.className = `popup ${cls}`;
  el.textContent = text;
  el.style.left = `${sx}px`;
  el.style.top = `${sy}px`;
  els.popups.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

function scorePopup(text, x, y, z) {
  popup(text, 'score', x, y, z);
}

// ---------------------------------------------------------------- события игры
const gameCtx = {
  city,
  get time() { return clockTime; },
  dog: null,
  humans: humans.list,
  sfx,
  onAttackPlayer: (h, dmg) => {
    if (!player || !player.alive || G.state !== 'playing') return;
    player.takeHit(dmg, h.x, h.z, gameCtx);
    G.combo = 0;
    G.shake = Math.max(G.shake, 0.5);
    G.flash = 1;
    popup(`-${dmg}`, 'hurt', player.x, player.y + 1.8, player.z);
    sfx.ouch();
    if (h.cop) toast('ПОЛИЦИЯ! БЕГИ, ПОКА НЕ ЗАДЕРЖАЛИ!', 1.4);
  },
  onPanic: () => {},
  frozen: false,
  onDogBite: (human, pl) => {
    return handleBite(human, pl);
  },
  onHowl: (pl, radius) => {
    handleHowl(radius);
  },
  findPrize: (x, z, r) => {
    let best = null;
    let bd = r;
    for (const c of city.carts) {
      if (c.taken) continue;
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  },
  onEatPrize: (cart, pl) => {
    cart.taken = true;
    cart.respawnAt = clockTime + 28;
    G.prizes++;
    addScore(150 * comboMult(), cart.x, 2.6, cart.z, 'ХОТ-ДОГ! +');
    player.hp = Math.min(player.maxHp, player.hp + 20);
    fx.hearts(cart.x, 2.2, cart.z, 5);
    fx.stars(cart.x, 2.3, cart.z, 8, 1.1);
    sfx.coin();
    sfx.munch();
    toast('СОСИСКА! +20 ЗДОРОВЬЯ', 1.2);
  },
  onDogDown: () => {
    G.lives -= 1;
    G.combo = 0;
    G.shake = 0.8;
    if (G.lives <= 0) {
      // дадим досмотреть падение и закончим
      setTimeout(() => {
        if (G.state === 'playing') endGame('lives');
      }, 1600);
      toast('СОБАКА ПОВЕРЖЕНА…', 2);
    } else {
      toast(`СОБАКА БЕЗ СОЗНАНИЯ… ОСТАЛОСЬ ЖИЗНЕЙ: ${G.lives}`, 2);
    }
  },
};

function comboMult() {
  return clamp(1 + Math.floor(G.combo / 2), 1, 9);
}

function addScore(base, x, y, z, prefix = '+') {
  const pts = Math.round(base);
  G.score += pts;
  G.displayScore = G.score;
  G.scorePulse = true;
  scorePopup(`${prefix}${pts}`, x, y, z);
  return pts;
}

function handleBite(human, pl) {
  const res = human.onBitten(gameCtx);
  G.combo = Math.min(G.combo + 1, 30);
  G.comboT = CONFIG.COMBO_WINDOW;
  G.maxCombo = Math.max(G.maxCombo, comboMult());
  G.bites += 1;

  const mult = comboMult();
  const base = human.baseScore;
  const bum = human.getBumPos(new THREE.Vector3());
  let total = base * mult;
  let prefix = '+';
  if (res.killed) {
    total = Math.round(base * 2 * mult);
    prefix = 'НОКАУТ! +';
    human.say(choice(['ВСЁ, Я ЛЕЖУ…', 'СДАЮСЬ!', 'МОЯ ЖОПА ВСЁ…', 'БОЛЬШЕ НЕ МОГУ!']), 1.8);
    toast(`НОКАУТ: ${human.name.toUpperCase()}!`, 1.1);
  }
  addScore(total, bum.x, bum.y + 0.7, bum.z, prefix);
  if (mult > 1 && !res.killed) popup(`КОМБО x${mult}`, 'combo', bum.x, bum.y + 1.5, bum.z);

  // эффекты
  fx.stars(bum.x, bum.y, bum.z, res.killed ? 12 : 7, 1);
  fx.hearts(bum.x, bum.y + 0.2, bum.z, 2);
  fx.dust(bum.x, human.y + 0.15, bum.z, 1.2, [1, 0.85, 0.85]);
  sfx.yelp(res.killed ? 0.8 : 1.05 + Math.random() * 0.4);
  G.shake = Math.max(G.shake, res.killed ? 0.45 : 0.22);
  G.flash = 0;
  G.hitStop = 0.05;

  // если сагрили крепыша — предупредим
  if (!res.killed && human.tough && human.state === 'angry') {
    toast(human.cop ? 'ПОЛИЦЕЙСКИЙ РАЗОЗЛИЛСЯ!' : 'КАЧОК РАЗОЗЛИЛСЯ! БЕГИ!', 1.1);
  }
  return res;
}

function handleHowl(radius) {
  let cnt = 0;
  const cx = player.x;
  const cz = player.z;
  for (const h of humans.list) {
    if (!h.alive) continue;
    const d = Math.hypot(h.x - cx, h.z - cz);
    if (d > radius) continue;
    if (h.cop) {
      h.anger = Math.min(1, h.anger + 0.6);
      continue;
    }
    if (h.tough && h.anger > 0.3) continue;
    if (h.knockDown(gameCtx)) {
      cnt++;
      fx.smoke(h.x, h.y + 0.3, h.z, 4, [1, 0.95, 0.8]);
      addScore(30 * comboMult(), h.x, h.y + 1.9, h.z, 'ИСПУГ +');
    }
  }
  if (cnt > 0) {
    G.knocked += cnt;
    G.combo = Math.min(G.combo + Math.min(cnt, 5), 30);
    G.comboT = CONFIG.COMBO_WINDOW;
    G.maxCombo = Math.max(G.maxCombo, comboMult());
    toast(`ВОЙ! СБИТО С НОГ: ${cnt}`, 1.6);
  } else {
    toast('ВОЙ РАЗНОСИТСЯ НАД ГОРОДОМ…', 1.2);
  }
}

gameCtx.onSpawn = () => {};

// ---------------------------------------------------------------- камера
function snapCamera() {
  if (!player) return;
  G.camYaw = player.yaw;
  updateCamera(0);
}

function updateCamera(dt) {
  // управление камерой мышью (только при захвате или перетаскивании)
  const sens = 0.0032;
  if (input.mouseDX !== 0 || input.mouseDY !== 0) {
    G.camYaw -= input.mouseDX * sens;
    G.camPitch = clamp(G.camPitch + input.mouseDY * sens, 0.06, 1.15);
    G.camIdleT = 0;
  }
  if (input.wheel !== 0) {
    G.camDist = clamp(G.camDist + input.wheel * 1.0, 3.8, 18);
  }
  G.camIdleT += dt;

  // автодоворот камеры за собакой при движении (если мышь давно не трогали)
  if (player && G.state === 'playing' && player.speed > 1.2 && G.camIdleT > 0.55 && !(input.locked && input.mouseDX !== 0)) {
    G.camYaw = dampAngle(G.camYaw, player.yaw, 1.6, dt);
  }

  const tx = player ? player.x : 0;
  const ty = (player ? player.y : 0) + 1.55;
  const tz = player ? player.z : 0;
  G.camTargetX = damp(G.camTargetX, tx, 14, dt);
  G.camTargetY = damp(G.camTargetY, ty, 10, dt);
  G.camTargetZ = damp(G.camTargetZ, tz, 14, dt);

  let dist = G.camDist;
  // не проваливаемся в здания: бинарный поиск по LOS
  const cy = Math.cos(G.camPitch);
  const sy = Math.sin(G.camPitch);
  const fx = Math.sin(G.camYaw);
  const fz = Math.cos(G.camYaw);
  const ox = G.camTargetX;
  const oz = G.camTargetZ;
  const okAt = (d) => city.lineOfSight(ox, oz, ox - fx * d * cy, oz - fz * d * cy) || d < 2.2;
  if (!okAt(dist)) {
    let lo = 1.4;
    let hi = dist;
    for (let k = 0; k < 8; k++) {
      const mid = (lo + hi) / 2;
      if (okAt(mid)) lo = mid;
      else hi = mid;
    }
    dist = Math.max(1.6, lo - 0.3);
  }
  const cx = G.camTargetX - fx * dist * cy;
  const cz = G.camTargetZ - fz * dist * cy;
  let cyp = G.camTargetY + sy * dist;
  // не ниже земли
  cyp = Math.max(cyp, 0.6);

  G.camPos.x = damp(G.camPos.x, cx, 16, dt);
  G.camPos.y = damp(G.camPos.y, cyp, 16, dt);
  G.camPos.z = damp(G.camPos.z, cz, 16, dt);

  // тряска
  let shX = 0;
  let shY = 0;
  if (G.shake > 0.001) {
    const s = G.shake;
    shX = (Math.random() - 0.5) * s * 0.5;
    shY = (Math.random() - 0.5) * s * 0.5;
    G.shake = Math.max(0, G.shake - dt * 2.2);
  }
  camera.position.set(G.camPos.x + shX, G.camPos.y + shY, G.camPos.z);
  G.camLook.set(G.camTargetX, G.camTargetY + 0.35, G.camTargetZ);
  camera.lookAt(G.camLook);

  // солнце и тени следуют за игроком
  sun.position.set(tx + sunOffset.x, sunOffset.y, tz + sunOffset.z);
  sun.target.position.set(tx, 0, tz);
  scene.userData.sky.position.set(camera.position.x, 0, camera.position.z);
}

// ---------------------------------------------------------------- HUD
const mm = els.minimap ? els.minimap.getContext('2d') : null;
const MM_SIZE = 168;
let hudAcc = 0;

function drawMinimap() {
  if (!mm) return;
  const S = MM_SIZE;
  const scale = S / (HALF * 2 + 12);
  const toPx = (x, z) => [(x + HALF + 6) * scale, (z + HALF + 6) * scale];
  mm.clearRect(0, 0, S, S);
  // фон
  mm.fillStyle = '#272038';
  mm.fillRect(0, 0, S, S);
  // кварталы
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const c = blockCenter(i, j);
      const [px, py] = toPx(c.x - BLOCK / 2, c.z - BLOCK / 2);
      const w = BLOCK * scale;
      const isPark = i === 2 && j === 2;
      mm.fillStyle = isPark ? '#3c8c4a' : '#6b6478';
      mm.fillRect(px, py, w, w);
      if (isPark) {
        const [cx, cy] = toPx(c.x, c.z);
        mm.fillStyle = '#3fb6e8';
        mm.beginPath();
        mm.arc(cx, cy, 13 * scale, 0, TAU);
        mm.fill();
      }
    }
  }
  // хот-доги
  for (const c of city.carts) {
    if (c.taken) continue;
    const [px, py] = toPx(c.x, c.z);
    mm.fillStyle = '#ffd23f';
    mm.fillRect(px - 1.5, py - 1.5, 3, 3);
  }
  // люди
  for (const h of humans.list) {
    if (h.state === 'down' || h.state === 'lay') continue;
    const [px, py] = toPx(h.x, h.z);
    mm.fillStyle = h.cop ? '#4d8dff' : h.state === 'flee' ? '#ff6b6b' : h.state === 'chase' || h.state === 'angry' ? '#ff3b2e' : h.tough ? '#ffb347' : '#e8e2d6';
    mm.beginPath();
    mm.arc(px, py, h.tough ? 2.2 : 1.7, 0, TAU);
    mm.fill();
  }
  // собака
  if (player) {
    const [px, py] = toPx(player.x, player.z);
    mm.save();
    mm.translate(px, py);
    mm.rotate(-player.yaw + Math.PI); // на карте север = -y (вверх), yaw=0 смотрит вниз
    mm.fillStyle = '#ffd23f';
    mm.strokeStyle = '#17121f';
    mm.lineWidth = 1.5;
    mm.beginPath();
    mm.moveTo(0, -6);
    mm.lineTo(4.5, 5);
    mm.lineTo(0, 2.5);
    mm.lineTo(-4.5, 5);
    mm.closePath();
    mm.fill();
    mm.stroke();
    mm.restore();
  }
}

function updateHud(dt) {
  hudAcc += dt;
  // счёт
  const sc = Math.round(G.score);
  els.score.textContent = sc.toLocaleString('ru-RU');
  if (G.scorePulse) {
    G.scorePulse = false;
    els.score.classList.remove('bump');
    void els.score.offsetWidth;
    els.score.classList.add('bump');
  }
  // комбо
  const mult = comboMult();
  els.combo.textContent = `x${mult}`;
  els.combo.classList.toggle('on', mult > 1 && G.comboT > 0);

  // таймер
  const t = Math.max(0, G.timeLeft);
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  els.timer.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  els.timer.classList.toggle('low', t < 15);
  els.timerFill.style.width = `${(t / CONFIG.GAME_TIME) * 100}%`;

  // здоровье
  els.hpFill.style.width = `${clamp((player.hp / player.maxHp) * 100, 0, 100)}%`;
  els.animChip.textContent = player.animLabel || player.mode;
  els.speedChip.textContent = `${Math.round(player.speed * 3.6)} км/ч`;

  // крестик: подсветка если в зоне укуса есть цель
  let near = false;
  for (const h of humans.list) {
    if (!h.alive) continue;
    if (Math.hypot(h.x - player.x, h.z - player.z) < CONFIG.BITE.range + 0.4) {
      near = true;
      break;
    }
  }
  els.crosshair.classList.toggle('hot', near);

  // миникарта ~15 fps
  if (hudAcc > 0.066) {
    hudAcc = 0;
    drawMinimap();
  }
}

// ---------------------------------------------------------------- основной цикл
const perf = { acc: 0, frames: 0, worst: 0, slow: 0, fps: 0, worstMs: 0, slowFrames: 0 };
G.perf = perf;

function frame(now) {
  requestAnimationFrame(frame);
  const dtRaw = (now - lastTime) / 1000;
  // статистика производительности
  perf.acc += dtRaw;
  perf.frames++;
  if (dtRaw * 1000 > perf.worst) perf.worst = dtRaw * 1000;
  if (dtRaw > 0.0334) perf.slow++;
  if (perf.acc >= 1) {
    perf.fps = Math.round((perf.frames / perf.acc) * 10) / 10;
    perf.worstMs = Math.round(perf.worst);
    perf.slowFrames = perf.slow;
    perf.acc = 0;
    perf.frames = 0;
    perf.worst = 0;
    perf.slow = 0;
    if (G.state === 'playing' && perf.worstMs < 5000) degradeQuality(perf.fps);
  }
  lastTime = now;
  const dt = clamp(dtRaw, 0.0001, 0.05);
  clockTime += dt;

  // тост
  if (G.toastT > 0) {
    G.toastT -= dt;
    if (G.toastT <= 0) els.toast.classList.remove('show');
  }

  // мировой апдейт (город, эффекты) идёт всегда, чтобы меню тоже было живым
  city.update(dt, clockTime);
  fx.setViewport(renderer.domElement.height, camera.fov);

  const u0 = performance.now();
  if (G.state === 'playing') {
    updatePlaying(dt);
  } else if (G.state === 'paused' || G.state === 'menu' || G.state === 'over') {
    updateIdleScene(dt);
  }
  perf.updateMs = Math.round(performance.now() - u0);

  fx.update(dt);
  updateCamera(dt);
  const t0 = performance.now();
  renderer.render(scene, camera);
  perf.renderMs = Math.round(performance.now() - t0);
  perf.calls = renderer.info.render.calls;
  perf.tris = renderer.info.render.triangles;
  perf.geos = renderer.info.memory.geometries;
  perf.texs = renderer.info.memory.textures;
  input.endFrame();
}

function updatePlaying(dt) {
  // таймер
  G.timeLeft -= dt;
  if (G.timeLeft <= 0) {
    G.timeLeft = 0;
    endGame('time');
    return;
  }
  if (G.comboT > 0) {
    G.comboT -= dt;
    if (G.comboT <= 0) G.combo = 0;
  }

  // ввод паузы
  if (input.pressed('Escape') || input.pressed('KeyP')) {
    pauseGame();
    return;
  }

  // хит-стоп для сочности
  if (G.hitStop > 0) {
    G.hitStop -= dt;
    dt *= 0.25;
  }

  // смерть/респавн игрока
  gameCtx.frozen = false;
  gameCtx.dog = {
    x: player.x,
    z: player.z,
    get hurt() {
      return player.invuln > 0 || !player.alive || player.busyKind === 'hurt';
    },
    get isThreat() {
      return player.isThreat;
    },
    get growling() {
      return player.growling;
    },
    get alive() {
      return player.alive;
    },
  };
  gameCtx.humans = humans.list;

  player.update(dt, input, G.camYaw, gameCtx);
  // мягкая регенерация
  if (player.invuln <= 0 && player.alive && player.hp < player.maxHp) {
    player.hp = Math.min(player.maxHp, player.hp + dt * 1.6);
  }

  humans.update(dt, gameCtx);

  // призы-хотдоги восстанавливаются
  for (const c of city.carts) {
    if (c.taken && c.respawnAt && clockTime > c.respawnAt) {
      c.taken = false;
      c.respawnAt = 0;
      fx.stars(c.x, 2.2, c.z, 6, 0.8);
    }
  }

  // вспышка урона (красная виньетка через CSS-переменную не нужна — используем canvas overlay)
  updateHud(dt);
}

function updateIdleScene(dt) {
  if (dog.mixer) dog.mixer.update(dt);
  // в меню/паузе/конце собака стоит и иногда крутит головой
  if (player && G.state !== 'over') {
    dog.root.position.set(player.x, player.y, player.z);
    const st = { speed: 0, mode: G.state === 'paused' ? 'idle' : player.mode, moving: false, inWater: false, yawRate: 0, vy: 0, t: clockTime };
    if (dog.isProcedural) dog.update(dt, st);
  }
  // люди продолжают жить в меню и после конца игры; на паузе — замирают
  if (G.state !== 'paused') {
    gameCtx.frozen = false;
    gameCtx.dog = { x: player ? player.x : 0, z: player ? player.z : 0, isThreat: false, growling: false, alive: true, onAttackPlayer: null };
    gameCtx.humans = humans.list;
    if (humanMgrInit) humans.update(dt, gameCtx);
  }
}

let humanMgrInit = false;

// ---------------------------------------------------------------- ресайз
function onResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  fx.setViewport(renderer.domElement.height, camera.fov);
}
window.addEventListener('resize', onResize);

// ---------------------------------------------------------------- кнопки
els.btnPlay.addEventListener('click', () => {
  G.autostartNoLock = CONFIG.AUTOSTART;
  startGame();
});
els.btnResume.addEventListener('click', () => resumeGame());
els.btnRestart.addEventListener('click', () => {
  els.pauseScreen.classList.add('hidden');
  startGame();
});
els.btnAgain.addEventListener('click', () => startGame());
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' && G.state === 'playing') pauseGame();
  if (e.code === 'KeyP' && G.state === 'playing') pauseGame();
  if ((e.code === 'Escape' || e.code === 'KeyP') && G.state === 'paused') resumeGame();
  if (e.code === 'Enter' && G.state === 'over') startGame();
  if (e.code === 'Enter' && G.state === 'menu' && !els.btnPlay.disabled) startGame();
});
els.canvas.addEventListener('click', () => {
  if (G.state === 'playing' && !input.locked) input.requestLock();
});
document.addEventListener('pointerlockchange', () => {
  // потеряли захват во время игры (Esc) — пауза
  if (!document.pointerLockElement && G.state === 'playing' && !input._ignoreUnlock) {
    // не всегда нужно ставить паузу (например, после клика по кнопке), но по Esc — да
  }
});

// ---------------------------------------------------------------- отладочный API
window.__game = {
  get state() {
    return G.state;
  },
  get G() {
    return G;
  },
  get player() {
    return player;
  },
  get dog() {
    return dog;
  },
  get city() {
    return city;
  },
  get humans() {
    return humans;
  },
  get errors() {
    return errors;
  },
  start: () => startGame(),
  pause: () => pauseGame(),
  resume: () => resumeGame(),
  end: () => endGame('time'),
  preview: (name) => {
    buildGallery();
    if (!els.pauseScreen.classList.contains('hidden')) previewClip(name);
  },
  // принудительно выполнить действие
  act(kind) {
    if (!player) return;
    if (kind === 'howl') player._startHowl(gameCtx);
    if (kind === 'scratch') player._startScratch();
    if (kind === 'eat') player._startEat(gameCtx);
    if (kind === 'lay') player._startLay();
    if (kind === 'jump') player._startJump(true);
    if (kind === 'attack') player._startAttack(gameCtx);
  },
  teleport(x, z) {
    if (!player) return;
    player.x = x;
    player.z = z;
    player.y = city.groundY(x, z);
    player.vx = 0;
    player.vz = 0;
    player.inWater = city.inPond(x, z);
    // камера переезжает вместе с собакой
    if (typeof snapCamera === 'function') snapCamera();
  },
  // поставить горожанина перед собакой и укусить
  spawnVictim(archetypeId = null) {
    const a = archetypeId ? ARCHETYPES.find((x) => x.id === archetypeId) : ARCHETYPES[0];
    const h = humans.spawnOne(Math.random);
    if (!h) return null;
    return h;
  },
  forceBite() {
    const h = humans.list.find((x) => x.alive && Math.hypot(x.x - player.x, x.z - player.z) < 2.6);
    if (h) return handleBite(h, player);
    return null;
  },
  setKey(code, down) {
    if (down) input.keys.add(code);
    else input.keys.delete(code);
  },
  press(code) {
    input.justPressed.add(code);
  },
  mouse(dx, dy) {
    input.mouseDX += dx;
    input.mouseDY += dy;
  },
  // отладка/тесты: загрузить модель из массива File (как после drag&drop)
  async loadFiles(files, opts) {
    await handleModelFiles(files, opts || { save: false });
    return dog.info;
  },
  async loadVfs(vfs, label) {
    await applyVfs(vfs, label || vfs.label || 'vfs');
    return dog.info;
  },
  get vfs() {
    return dog.vfs;
  },
  get dropStatus() {
    return els.dropStatus ? els.dropStatus.textContent : '';
  },
};

// ---------------------------------------------------------------- старт
onResize();
init().catch((e) => {
  console.error(e);
  errors.push(String(e));
  els.fatal.textContent = 'Ошибка запуска: ' + (e && e.stack ? e.stack : e);
  els.fatal.classList.remove('hidden');
});
