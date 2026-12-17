// Собака: загрузка модели (dog.glb, либо сырой FBX/GLB из assets/raw), нормализация,
// роутинг анимаций «используй все анимации» и процедурный фолбэк.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { ColladaLoader } from 'three/examples/jsm/loaders/ColladaLoader.js';
import { TGALoader } from 'three/examples/jsm/loaders/TGALoader.js';
import { MTLLoader } from 'three/examples/jsm/loaders/MTLLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CONFIG } from './config.js';
import { pickModels, classifyTextures, baseName, dirName } from './archive.js';
import { clamp, damp, angleDelta, TAU } from './utils.js';

// Определение роли анимации по имени клипа.
// Имена бывают вида: "run", "runleft", "Armature|Run_Left", "Wolf_Attack01", "walk_left_v2".
// Алгоритм: делим на токены → если в имени есть слово НАПРАВЛЕНИЯ (left/right/fwd/forward/bwd/back/backward),
// сначала определяем БАЗУ (run/walk/trot/sneak/swim/backward), затем добавляем суффикс 'left'/'right'.
// Роли: idle, walk, walkleft, walkright, trotleft..., runleft..., sneak, sneakleft..., backward, backwardleft/right,
//        swim, swimleft/right, turn, attack, growl, howl, eat, scratch, hurt, death, sleep, lay, laytosleep,
//        sleeptoidle, getup, jump, jmpinplace, other.

const BASE_WORDS = {
  attack: ['attack', 'attacks', 'bite', 'bites', 'biting', 'bust', 'chomp', 'snap', 'snapping', 'lunge', 'strike', 'barkbite', 'kill'],
  growl: ['growl', 'growling', 'threat', 'threaten', 'angry', 'anger', 'snarl', 'aggress', 'aggressive', 'menace', 'rage', 'defend', 'aggression'],
  howl: ['howl', 'howling', 'bark', 'barking', 'vocal', 'sing', 'singing', 'call', 'calling', 'cry', 'yelp', 'bawl'],
  eat: ['eat', 'eating', 'eats', 'feed', 'feeding', 'food', 'chew', 'chewing', 'drink', 'drinking', 'munch', 'sniff', 'sniffing'],
  scratch: ['scratch', 'scratching', 'itch', 'itching', 'flea', 'fleas', 'shake', 'shaking', 'rub', 'groom'],
  hurt: ['damage', 'damaged', 'hit', 'hits', 'hurt', 'pain', 'impact', 'ouch', 'stagger', 'stumble', 'knock', 'knocked'],
  hurtfront: ['damagefront', 'hitfront', 'hurtfront'],
  hurtleft: ['damageleft', 'hitleft', 'hurtleft'],
  hurtright: ['damageright', 'hitright', 'hurtright'],
  death: ['death', 'die', 'dying', 'dead', 'ko', 'knockout', 'faint', 'defeat', 'downed'],
  sleep: ['sleep', 'sleeping', 'sleeps', 'snore', 'snoring', 'napping', 'nap', 'asleep'],
  lay: ['lay', 'laying', 'laydown', 'idlelay', 'lie', 'lies', 'liedown', 'lying', 'rest', 'resting', 'sit', 'sitdown', 'sitting', 'down', 'downidle'],
  jump: ['jump', 'jumping', 'jmp', 'leap', 'leaping', 'hop', 'hopping', 'air', 'airborne'],
  sneak: ['sneak', 'sneaking', 'sneaks', 'crouch', 'crouching', 'stalk', 'stalking', 'prowl', 'creep', 'creeping', 'stealth'],
  backward: ['backward', 'backwards', 'reverse', 'reversing', 'retreat', 'backup', 'back'],
  swim: ['swim', 'swimming', 'swims', 'paddle', 'paddling', 'float', 'floating', 'inwater', 'pad'],
  turn: ['turn', 'turning', 'turns', 'rotate', 'spin'],
  run: ['run', 'running', 'runs', 'gallop', 'galloping', 'sprint', 'sprinting', 'canter', 'cantering', 'fast', 'dash'],
  trot: ['trot', 'trotting', 'trots', 'jog', 'jogging', 'stride'],
  walk: ['walk', 'walking', 'walks', 'step', 'stepping', 'stroll', 'strolling'],
  idle: ['idle', 'idling', 'idles', 'breath', 'breathe', 'breathing', 'look', 'lookaround', 'wait', 'waiting', 'loop', 'stand', 'standing', 'default'],
  laytosleep: ['laytosleep', 'tosleep', 'fallasleep', 'sleepstart'],
  sleeptoidle: ['sleeptoidle', 'waketoidle', 'wakeup', 'wakefromsleep', 'wake', 'sleepout'],
  getup: ['getup', 'gettingup', 'standup', 'rise', 'uprise'],
};

const DIR_L = ['left', 'lft'];
const DIR_R = ['right', 'rght'];

const COMPOSITE_NAMES = {
  laytosleep: ['laytosleep', 'tosleep', 'fallasleep', 'sleepstart', 'gotoSleep'.toLowerCase()],
  sleeptoidle: ['sleeptoidle', 'waketoidle', 'wakeup', 'wakefromsleep', 'sleepout'],
  getup: ['getup', 'gettingup', 'standup', 'uprise'],
};

const ROLE_ORDER = [
  'attack', 'growl', 'howl', 'eat', 'scratch', 'hurtfront', 'hurtleft', 'hurtright', 'hurt', 'death',
  'sleep', 'lay', 'laytosleep', 'sleeptoidle', 'getup', 'jump',
  'sneak', 'backward', 'swim', 'turn', 'run', 'trot', 'walk', 'idle',
];

const DIRECTIONAL = new Set(['walk', 'trot', 'run', 'sneak', 'swim', 'backward', 'hurt', 'turn']);
const DIRECTIONAL_DEATH = new Set(['death']);

/** Все известные базовые слова (для разбиения слитных имён вида "walkleft"). */
const ALL_BASE_WORDS = (() => {
  const out = [];
  for (const words of Object.values(BASE_WORDS)) for (const w of words) out.push(w);
  for (const words of Object.values(COMPOSITE_NAMES)) for (const w of words) out.push(w);
  return out.sort((a, b) => b.length - a.length);
})();

/** Разбивает имя клипа на токены: "Armature|RunLeft" → ['armature','run','left']; "walk_left_v2" → ['walk','left','v2'] */
export function tokenizeAnimName(name) {
  let n = String(name || '');
  const bar = n.lastIndexOf('|');
  if (bar >= 0) n = n.slice(bar + 1);
  n = n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  let tokens = n.split(/[^a-z0-9]+/).filter(Boolean);
  // убираем хвостовые цифры у токенов: "attack1" → "attack"
  tokens = tokens.map((t) => t.replace(/\d+$/, '') || t);
  // разбиваем слитные токены: "walkleft" → ["walk", "left"], "runfast" → ["run", "fast"]
  const out = [];
  for (const t of tokens) {
    if (ALL_BASE_WORDS.includes(t) || t === 'left' || t === 'right' || t === 'inplace') {
      out.push(t);
      continue;
    }
    let done = false;
    for (const w of ALL_BASE_WORDS) {
      if (t.startsWith(w) && t.length > w.length) {
        const rest = t.slice(w.length);
        if (rest === 'left' || rest === 'right' || rest === 'inplace' || rest === 'forward') {
          out.push(w, rest);
          done = true;
          break;
        }
      }
    }
    if (!done) out.push(t);
  }
  return out;
}

export function roleFor(name) {
  const tokens = tokenizeAnimName(name);
  if (!tokens.length) return 'other';
  const joined = tokens.join('');
  const set = new Set(tokens);

  // 1) прыжок на месте
  if (set.has('inplace') && (set.has('jump') || set.has('jmp') || set.has('hop') || set.has('leap'))) return 'jmpinplace';
  if (joined === 'jmpinplace' || joined === 'jumpinplace') return 'jmpinplace';

  // 2) составные имена
  for (const [role, words] of Object.entries(COMPOSITE_NAMES)) {
    if (words.includes(joined)) return role;
  }

  // 3) направление (последний токен left/right)
  let dir = null;
  const baseTokens = [...tokens];
  const last = baseTokens[baseTokens.length - 1];
  if (DIR_L.includes(last)) {
    dir = 'left';
    baseTokens.pop();
  } else if (DIR_R.includes(last)) {
    dir = 'right';
    baseTokens.pop();
  }
  if (!baseTokens.length) return 'other';
  const bJoined = baseTokens.join('');
  const bFirst = baseTokens[0];
  const bSet = new Set(baseTokens);

  // 4) база
  let base = null;
  for (const r of ROLE_ORDER) {
    const words = BASE_WORDS[r];
    if (!words) continue;
    if (words.includes(bJoined) || words.includes(bFirst) || baseTokens.some((t) => words.includes(t) && t.length > 2)) {
      base = r;
      break;
    }
  }
  if (!base) return 'other';

  // 5) направление — только для направляемых баз
  if (dir && (DIRECTIONAL.has(base) || DIRECTIONAL_DEATH.has(base))) return base + dir;
  return base;
}

/** Процедурная собака из примитивов — используется, если модель не загрузилась. */
function buildProceduralDog() {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const fur = new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.9 });
  const furDark = new THREE.MeshStandardMaterial({ color: 0x5b4330, roughness: 0.9 });
  const nose = new THREE.MeshStandardMaterial({ color: 0x1a1414, roughness: 0.4 });
  const eye = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 });
  const tongue = new THREE.MeshStandardMaterial({ color: 0xe0546b, roughness: 0.6 });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.95, 6, 12), fur);
  torso.rotation.x = Math.PI / 2;
  torso.position.set(0, 0.98, 0);
  torso.castShadow = true;
  body.add(torso);

  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.36, 14, 12), fur);
  chest.position.set(0, 0.92, 0.55);
  chest.scale.set(1, 1.05, 1.1);
  chest.castShadow = true;
  body.add(chest);

  const neck = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.35, 4, 10), fur);
  neck.position.set(0, 1.16, 0.78);
  neck.rotation.x = 0.7;
  body.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 1.38, 1.0);
  body.add(head);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.24, 14, 12), fur);
  skull.scale.set(1, 0.95, 1.05);
  skull.castShadow = true;
  head.add(skull);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.34), furDark);
  snout.position.set(0, -0.06, 0.3);
  head.add(snout);
  const noseBall = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8), nose);
  noseBall.position.set(0, -0.02, 0.48);
  head.add(noseBall);
  for (const sx of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.085, 0.22, 5), furDark);
    ear.position.set(sx * 0.15, 0.2, -0.02);
    ear.rotation.z = -sx * 0.25;
    head.add(ear);
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), eye);
    e.position.set(sx * 0.12, 0.05, 0.19);
    head.add(e);
  }
  const mouth = new THREE.Group();
  mouth.position.set(0, -0.12, 0.32);
  head.add(mouth);
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.05, 0.26), furDark);
  jaw.position.set(0, -0.05, 0.08);
  mouth.add(jaw);
  const tng = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, 0.12, 4, 8), tongue);
  tng.rotation.x = Math.PI / 2;
  tng.position.set(0, -0.05, 0.2);
  mouth.add(tng);

  const legs = [];
  const legGeo = new THREE.CapsuleGeometry(0.085, 0.52, 4, 8);
  const pawGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const legPos = [
    [-0.2, 0.62, 0.48, 1],
    [0.2, 0.62, 0.48, -1],
    [-0.2, 0.62, -0.5, 1],
    [0.2, 0.62, -0.5, -1],
  ];
  for (const [x, y, z, phase] of legPos) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, z);
    const leg = new THREE.Mesh(legGeo, fur);
    leg.position.y = -0.25;
    leg.castShadow = true;
    pivot.add(leg);
    const paw = new THREE.Mesh(pawGeo, furDark);
    paw.position.set(0, -0.52, 0.03);
    paw.scale.set(1, 0.7, 1.25);
    pivot.add(paw);
    body.add(pivot);
    legs.push({ pivot, phase });
  }

  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 1.05, -0.78);
  body.add(tailPivot);
  const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.42, 4, 8), fur);
  tail.rotation.x = -0.9;
  tail.position.set(0, 0.16, -0.18);
  tailPivot.add(tail);

  const bones = { body, head, mouth, tailPivot, legs, torso, neck };
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = true;
    }
  });
  return { root, bones, template: null };
}

/**
 * Плагин для GLTFLoader: Sketchfab-архивы часто экспортированы со старым расширением
 * KHR_materials_pbrSpecularGlossiness (diffuse/glossiness вместо baseColor/metalRoughness).
 * Трёхмерный GLTFLoader его не знает — конвертируем на лету: diffuse → map, glossiness → roughness.
 */
function specGlossPlugin(parser) {
  const NAME = 'KHR_materials_pbrSpecularGlossiness';
  return {
    name: NAME,
    getMaterialType(materialIndex) {
      const def = parser.json.materials?.[materialIndex];
      return def && def.extensions && def.extensions[NAME] ? THREE.MeshStandardMaterial : null;
    },
    extendMaterialParams(materialIndex, materialParams) {
      const def = parser.json.materials?.[materialIndex];
      const ext = def && def.extensions && def.extensions[NAME];
      if (!ext) return Promise.resolve();
      const pending = [];
      materialParams.metalness = 0;
      materialParams.roughness = 1 - (ext.glossinessFactor !== undefined ? ext.glossinessFactor : 0.2);
      if (ext.diffuseFactor) {
        const f = ext.diffuseFactor;
        materialParams.color = materialParams.color || new THREE.Color(1, 1, 1);
        materialParams.color.setRGB(f[0], f[1], f[2], THREE.SRGBColorSpace);
        materialParams.opacity = f[3];
      }
      if (ext.diffuseTexture !== undefined) {
        pending.push(parser.assignTexture(materialParams, 'map', ext.diffuseTexture, THREE.SRGBColorSpace));
      }
      // specularGlossinessTexture (RGB=specular, A=glossiness) не подходит как roughnessMap —
      // оставляем шероховатость по glossinessFactor, чтобы не получить «металлический» вид
      return Promise.all(pending);
    },
  };
}

export class DogModel {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'dogRoot';
    /** внутренняя группа, в которой модель нормализована: длина 1 по Z, лапы на y=0, центр в 0 */
    this.inner = new THREE.Group();
    this.root.add(this.inner);

    this.mixer = null;
    this.actions = new Map(); // name → AnimationAction
    this.clips = []; // {name, role, duration}
    this.byRole = new Map(); // role → [name…]
    this.current = null;
    this.currentName = '';
    this.used = new Set();
    this.countUsage = true;
    this.procedural = false;
    this.bones = null;
    this.info = { source: '—', animCount: 0, length: CONFIG.DOG_LENGTH, height: 1 };
    this._dims = { L: CONFIG.DOG_LENGTH, H: 1, frontZ: 1 };
    this._onUsed = null;

    // служебное состояние для процедурного режима и пружин
    this.proc = null;
    this.time = 0;
    this.speed = 0;
    this.state = { mode: 'idle', vx: 0, vy: 0, vyaw: 0, moving: false, strafing: false, backward: false, inWater: false, biteT: 0, sleepT: 0 };
    this._baseY = 0;
  }

  get isProcedural() {
    return this.procedural;
  }

  /** Загружает модель. onProgress(0..1, text). Бросает исключение, если нечего грузить. */
  async load(onProgress = () => {}) {
    onProgress(0.05, 'Ищу модель собаки…');
    const candidates = [];
    if (!CONFIG.FORCE_RAW) candidates.push({ type: 'glb', url: CONFIG.MODEL_URL });
    // сырые файлы из assets/raw
    const listed = await this._listRaw();
    for (const entry of listed) candidates.push(entry);
    if (!candidates.length) {
      throw new Error('Модель не найдена: положите dog.glb в public/assets/ или архив с моделью в public/assets/raw/');
    }

    let lastErr = null;
    for (let ci = 0; ci < candidates.length; ci++) {
      const cand = candidates[ci];
      try {
        onProgress(0.1 + 0.15 * ci, `Загружаю: ${shortName(cand.url)}`);
        this.textureStats = null;
        const data = await this._loadCandidate(cand, (p, txt) => onProgress(0.15 + p * 0.7, txt));
        this._install(data);
        onProgress(1, 'Готово');
        return;
      } catch (e) {
        console.warn('[dog] не удалось загрузить', cand.url, e);
        lastErr = e;
      }
    }
    throw lastErr || new Error('Не удалось загрузить модель');
  }

  async _listRaw() {
    const out = [];
    for (const idxUrl of CONFIG.RAW_INDEX_URLS) {
      try {
        const res = await fetch(idxUrl, { cache: 'no-store' });
        if (!res.ok) continue;
        const json = await res.json();
        const files = json.files || [];
        if (!Array.isArray(files) || !files.length) continue;
        const base = idxUrl.includes('__raw') ? '/assets/raw/' : './assets/raw/';
        // предпочитаем GLB, потом GLB-в-архиве, потом FBX
        const glbs = files.filter((f) => /\.glb$/i.test(f));
        const gltfs = files.filter((f) => /\.gltf$/i.test(f));
        const fbx = files.filter((f) => /\.fbx$/i.test(f)).sort((a, b) => 0);
        const obj = files.filter((f) => /\.obj$/i.test(f));
        for (const f of glbs) out.push({ type: 'glb', url: base + encodeURI(f) });
        for (const f of gltfs) out.push({ type: 'gltf', url: base + encodeURI(f) });
        for (const f of fbx) out.push({ type: 'fbx', url: base + encodeURI(f) });
        for (const f of obj) out.push({ type: 'obj', url: base + encodeURI(f) });
        if (out.length) break;
      } catch {
        /* пробуем следующий адрес */
      }
    }
    return out;
  }

  async _loadCandidate(cand, onProgress = () => {}) {
    const res = await fetch(cand.url);
    if (!res.ok) throw new Error(`HTTP ${res.status} для ${cand.url}`);
    const buf = await res.arrayBuffer();
    onProgress(0.3, `Загружено ${(buf.byteLength / 1048576).toFixed(1)} МБ, разбираю…`);

    if (cand.type === 'glb' || cand.type === 'gltf') {
      const loader = new GLTFLoader();
      const gltf = await new Promise((resolve, reject) => loader.parse(buf, dirOf(cand.url), resolve, reject));
      onProgress(0.9, 'Модель разобрана');
      return { root: gltf.scene, animations: gltf.animations || [], source: shortName(cand.url) };
    }
    if (cand.type === 'fbx') {
      // FBXLoader читает buffer как ArrayBuffer напрямую; на всякий случай — точная копия среза
      const ab = buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const loader = new FBXLoader();
      const obj = loader.parse(ab, dirOf(cand.url));
      onProgress(0.9, 'Модель разобрана');
      return { root: obj, animations: obj.animations || [], source: shortName(cand.url) };
    }
    if (cand.type === 'obj') {
      const loader = new OBJLoader();
      const text = new TextDecoder().decode(buf);
      const obj = loader.parse(text);
      return { root: obj, animations: [], source: shortName(cand.url) };
    }
    throw new Error('Неизвестный тип модели: ' + cand.type);
  }

  /**
   * Загружает модель из VFS (zip-архив или папка пользователя) — со ВСЕМИ текстурами.
   * Все ссылки на картинки/.bin внутри glTF/FBX/DAE/OBJ перенаправляются через
   * LoadingManager.setURLModifier на blob-URL файлов из архива.
   */
  async loadFromVfs(vfs, onProgress = () => {}) {
    const models = pickModels(vfs, CONFIG.FORCE_RAW);
    if (!models.length) throw new Error('В архиве не найден файл модели (.glb/.gltf/.fbx/.dae/.obj)');
    const prevVfs = this.vfs;

    const manager = new THREE.LoadingManager();
    // .tga (частый формат текстур у FBX/DAE) — через TGALoader
    manager.addHandler(/\.tga$/i, new TGALoader(manager));
    let mapped = 0;
    let misses = 0;
    manager.setURLModifier((url) => {
      if (!url) return url;
      if (/^(blob:|data:|https?:)/i.test(url)) return url;
      // ресурсы из архива: ищем и по «как есть», и без ./ (иногда glTF пишет ./textures/x.png)
      const clean = String(url).replace(/^\.\//, '');
      for (const cand of clean === url ? [url] : [url, clean]) {
        if (vfs.has(cand)) {
          const blobUrl = vfs.urlSync(cand);
          if (blobUrl) {
            mapped++;
            return blobUrl;
          }
        }
      }
      misses++;
      return url;
    });
    this.textureStats = { mapped: 0, misses: 0 };
    manager.onError = (u) => {
      if (!/^blob:/.test(String(u))) console.warn('[dog] не загрузился ресурс:', u);
    };

    const errs = [];
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      try {
        onProgress(0.05 + 0.25 * (i / models.length), `Разбираю ${baseName(m.name)}…`);
        const data = await this._parseFromVfs(vfs, m, manager, onProgress);
        this.textureStats = { mapped, misses };
        this._install(data);
        this.info.source = `${baseName(m.name)}${data.textureNote || ''}`;
        this.info.vfsTextures = this.textureStats;
        // старый архив освобождаем только после успешной установки новой модели
        this.vfs = vfs;
        if (prevVfs && prevVfs !== vfs) prevVfs.dispose?.();
        onProgress(1, 'Готово');
        return this.info;
      } catch (e) {
        console.warn('[dog] не удалось разобрать', m.name, e);
        errs.push(`${baseName(m.name)}: ${e && e.message ? e.message : e}`);
      }
    }
    throw new Error('Не удалось загрузить модель из архива: ' + errs.join('; '));
  }

  async _parseFromVfs(vfs, m, manager, onProgress = () => {}) {
    const bytes = vfs.readSync(m.name);
    if (!bytes) throw new Error(`файл ${m.name} не читается`);
    const mb = (bytes.byteLength / 1048576).toFixed(1);
    onProgress(0.35, `Прочитано ${mb} МБ, разбираю ${baseName(m.name)}…`);

    if (m.type === 'glb' || m.type === 'gltf') {
      const loader = new GLTFLoader(manager);
      loader.setMeshoptDecoder(MeshoptDecoder);
      loader.register(specGlossPlugin);
      // у .gltf картинки и .bin лежат рядом: path='' + URLModifier по имени файла из ресурса
      const draco = await this._draco();
      if (draco) loader.setDRACOLoader(draco);
      // .ktx2 (Basis) текстуры — если архив собран через KTX2/BasisU
      const useKtx2 = this._needsKtx2(m.type, bytes);
      if (useKtx2) {
        const ktx2 = await this._ktx2();
        if (ktx2) loader.setKTX2Loader(ktx2);
      }
      // буфер целиком (без лишней копии), если Uint8Array занимает его полностью
      const ab = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const gltf = await new Promise((resolve, reject) => loader.parse(ab, '', resolve, reject));
      return { root: gltf.scene, animations: gltf.animations || [], source: baseName(m.name), textureNote: '' };
    }

    if (m.type === 'fbx') {
      const ab = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
        ? bytes.buffer
        : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const loader = new FBXLoader(manager);
      const obj = loader.parse(ab, '');
      // FBXLoader кладёт текстуры как Phong: убираем лишний блеск, чтобы шерсть не «пластикала»
      const routes = classifyTextures(vfs);
      const fixTex = (name, srgb) => {
        const u = name ? vfs.urlSync(name) : null;
        if (!u) return null;
        const t = new THREE.TextureLoader(manager).load(u);
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      obj.traverse((o) => {
        if (o.isMesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const mat of mats) {
            if (!mat) continue;
            if (mat.isMeshPhongMaterial) {
              mat.shininess = Math.min(mat.shininess ?? 12, 16);
              if (mat.specular) mat.specular.multiplyScalar(0.3);
            }
            // если FBX не сослался на текстуру (или имя не совпало) — берём по классификации архива
            if (!mat.map && !mat.emissiveMap && routes.baseColor) {
              const base = fixTex(routes.baseColor, true);
              if (base) {
                mat.map = base;
                mat.color?.setHex?.(0xffffff);
                const nm = fixTex(routes.normal, false);
                if (nm) mat.normalMap = nm;
                mat.needsUpdate = true;
              }
            }
          }
        }
      });
      return { root: obj, animations: obj.animations || [], source: baseName(m.name), textureNote: '' };
    }

    if (m.type === 'dae') {
      const loader = new ColladaLoader(manager);
      const text = new TextDecoder().decode(bytes);
      const res = loader.parse(text, dirName(m.name));
      const root = res.scene;
      const anims = (root && root.animations && root.animations.length ? root.animations : res.animations) || [];
      return { root, animations: anims, source: baseName(m.name), textureNote: '' };
    }

    if (m.type === 'obj') {
      const dir = dirName(m.name);
      const loader = new OBJLoader(manager);
      const text = new TextDecoder().decode(bytes);
      // если рядом есть .mtl — используем его
      const mtlName = vfs.names.find((n) => dirName(n) === dir && /\.mtl$/i.test(n));
      if (mtlName) {
        try {
          const mtlLoader = new MTLLoader(manager);
          mtlLoader.setPath(dir);
          const mtlRes = mtlLoader.parse(new TextDecoder().decode(vfs.readSync(mtlName)), dir);
          mtlRes.preload();
          loader.setMaterials(mtlRes);
        } catch (e) {
          console.warn('[dog] MTLLoader:', e);
        }
      }
      const obj = loader.parse(text);
      // материалы без карт — из классифицированных текстур архива
      const routes = classifyTextures(vfs);
      const texCache = new Map();
      const getTex = (name, srgb) => {
        if (!name) return null;
        const k = name + (srgb ? 's' : 'l');
        if (texCache.has(k)) return texCache.get(k);
        const url = vfs.urlSync(name);
        if (!url) return null;
        const t = srgb ? new THREE.TextureLoader(manager).load(url) : new THREE.TextureLoader(manager).load(url);
        if (srgb) t.colorSpace = THREE.SRGBColorSpace;
        texCache.set(k, t);
        return t;
      };
      obj.traverse((o) => {
        if (o.isMesh) {
          const old = o.material;
          const hasMap = old && old.map;
          const mat = new THREE.MeshStandardMaterial({
            color: hasMap ? 0xffffff : old?.color?.clone?.() || 0xb9b1a8,
            map: hasMap || getTex(routes.baseColor, true),
            normalMap: getTex(routes.normal, false),
            roughnessMap: getTex(routes.roughness, false),
            metalnessMap: getTex(routes.metallic, false),
            aoMap: getTex(routes.ao, false),
            roughness: 0.85,
            metalness: 0.02,
            alphaTest: routes.alpha ? 0.35 : 0,
          });
          if (routes.alpha) mat.alphaMap = getTex(routes.alpha, false);
          o.material = mat;
        }
      });
      return { root: obj, animations: [], source: baseName(m.name), textureNote: '' };
    }
    throw new Error('Неизвестный тип модели: ' + m.type);
  }

  /** Есть ли в glTF/GLB ссылки на .ktx2 (Basis). */
  _needsKtx2(type, bytes) {
    try {
      let jsonText = '';
      if (type === 'gltf') {
        jsonText = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.byteLength, 200000)));
      } else {
        // GLB: заголовок 12 байт, затем чанк JSON
        if (bytes.byteLength > 20) {
          const dv = new DataView(bytes.buffer, bytes.byteOffset, 20);
          const jsonLen = dv.getUint32(12, true);
          jsonText = new TextDecoder().decode(bytes.subarray(20, 20 + Math.min(jsonLen, 200000)));
        }
      }
      return /KHR_texture_basisu|\.ktx2/i.test(jsonText);
    } catch {
      return false;
    }
  }

  /** KTX2Loader (Basis) с локальным транскодером (public/libs/basis) — нужен renderer. */
  async _ktx2() {
    if (this._ktx2Loader) return this._ktx2Loader;
    if (!this.renderer) return null;
    try {
      const { KTX2Loader } = await import('three/examples/jsm/loaders/KTX2Loader.js');
      const k = new KTX2Loader();
      k.setTranscoderPath('./libs/basis/');
      k.detectSupport(this.renderer);
      this._ktx2Loader = k;
      return k;
    } catch (e) {
      console.warn('[dog] KTX2Loader:', e);
      return null;
    }
  }

  /** DRACOLoader с локальным декодером (public/libs/draco) — для сжатых glTF. */
  async _draco() {
    if (this._dracoLoader) return this._dracoLoader;
    try {
      const { DRACOLoader } = await import('three/examples/jsm/loaders/DRACOLoader.js');
      const d = new DRACOLoader();
      d.setDecoderPath('./libs/draco/');
      this._dracoLoader = d;
      return d;
    } catch (e) {
      return null;
    }
  }

  _disposeInner() {
    while (this.inner.children.length) {
      const ch = this.inner.children.pop();
      ch.traverse?.((o) => {
        if (o.isMesh) {
          o.geometry?.dispose?.();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          for (const m of mats) {
            if (!m) continue;
            for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'bumpMap', 'specularMap', 'lightMap', 'displacementMap']) {
              m[key]?.dispose?.();
            }
            m.dispose?.();
          }
        }
      });
    }
  }

  /** Устанавливает загруженную модель: нормализует размеры, собирает анимации. */
  _install(data) {
    this._disposeInner();
    this.proc = null;
    const root = data.root;
    root.updateMatrixWorld(true);

    // --- материалы: чиним типичные проблемы FBX/GLB (шерсть-карточки, альфа, PBR) ---
    const matSeen = new Set();
    let matTotal = 0;
    let matTextured = 0;
    const texSeen = new Set();
    root.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) {
        o.castShadow = true;
        o.receiveShadow = false;
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          if (!matSeen.has(m)) {
            matSeen.add(m);
            matTotal++;
            const hasTex =
              m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.aoMap || m.emissiveMap || m.alphaMap || m.specularMap || m.bumpMap;
            if (hasTex) matTextured++;
            for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'specularMap', 'bumpMap']) {
              if (m[k]) texSeen.add(m[k]);
            }
          }
          const nm = String(m.name || '').toLowerCase();
          const isEye = /eye|cornea|glas/.test(nm);
          // шерсть сделана alpha-карточками: нужен alphaTest + DoubleSide, иначе «лысые» пятна/чёрные квадраты
          const isHair =
            !isEye &&
            (/fur|hair|wool|card|haircard|mane/.test(nm) ||
              (m.alphaTest || 0) > 0 ||
              !!m.alphaMap ||
              (m.transparent && !!m.map));
          const wasDouble = m.side === THREE.DoubleSide;
          if (m.map) {
            m.map.colorSpace = THREE.SRGBColorSpace;
            m.map.anisotropy = 8;
          }
          if (m.emissiveMap) m.emissiveMap.colorSpace = THREE.SRGBColorSpace;
          if (isHair) {
            m.side = THREE.DoubleSide;
            m.transparent = false;
            m.alphaTest = Math.max(m.alphaTest || 0, 0.35);
            m.depthWrite = true;
            m.shadowSide = THREE.DoubleSide;
          } else {
            m.side = wasDouble ? THREE.DoubleSide : THREE.FrontSide;
          }
          if ('metalness' in m) m.metalness = isEye ? 0.05 : Math.min(m.metalness ?? 0, 0.08);
          if ('roughness' in m) m.roughness = isEye ? 0.18 : Math.max(m.roughness ?? 1, 0.62);
          m.skinning = true;
          m.needsUpdate = true;
        }
      }
    });

    // --- нормализация размеров и ориентации ---
    // ВАЖНО: трансформации вешаем на обёртку (orient), а сам root не трогаем,
    // чтобы не конфликтовать с анимационными треками.
    root.rotation.set(0, 0, 0);
    root.scale.setScalar(1);
    root.position.set(0, 0, 0);
    root.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(root);
    const size0 = box.getSize(new THREE.Vector3());
    const L0 = Math.max(size0.x, size0.z) || 1;
    const H0 = size0.y || 1;
    let s = CONFIG.DOG_LENGTH / L0;
    // ограничение по высоте (на случай моделей с огромным хвостом/ушами)
    if (H0 * s > CONFIG.DOG_MAX_HEIGHT) s = CONFIG.DOG_MAX_HEIGHT / H0;
    root.scale.setScalar(s);
    root.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    // ставим лапы на y=0 и центр в 0 (в локальных координатах root)
    root.position.set(-center.x, -box.min.y, -center.z);

    const orient = new THREE.Group();
    orient.add(root);
    // длинную ось — вдоль Z; доворот задаётся ?yaw=
    const longIsX = size0.x > size0.z;
    orient.rotation.y = (longIsX ? Math.PI / 2 : 0) + THREE.MathUtils.degToRad(CONFIG.MODEL_YAW_DEG);

    this._dims = { L: L0 * s, H: H0 * s, frontZ: 1 };
    this.inner.add(orient);
    this.root.userData.modelYaw = orient.rotation.y;
    this._orient = orient;

    // --- анимации ---
    this.mixer = new THREE.AnimationMixer(root);
    this.actions.clear();
    this.clips = [];
    this.byRole = new Map();
    this.byNorm = new Map();
    const anims = data.animations || [];
    for (const clip of anims) {
      if (!clip || !clip.tracks || !clip.tracks.length) continue;
      const action = this.mixer.clipAction(clip);
      if (!this.actions.has(clip.name)) {
        this.actions.set(clip.name, action);
        const role = roleFor(clip.name);
        const entry = { name: clip.name, role, duration: clip.duration || 1 };
        this.clips.push(entry);
        if (!this.byRole.has(role)) this.byRole.set(role, []);
        this.byRole.get(role).push(clip.name);
        const toks = tokenizeAnimName(clip.name);
        for (const key of [clip.name.toLowerCase(), toks.join(''), toks[0] || '']) {
          if (key && !this.byNorm.has(key)) this.byNorm.set(key, clip.name);
        }
      }
    }
    // если в модели нет анимаций — включаем процедурную собаку (только когда есть что показать:
    // модель без мешей или сбой загрузки). Модель с мешами, но без клипов, показываем как есть.
    const hasMeshes = matTotal > 0;
    this.procedural = this.clips.length === 0 && !hasMeshes;
    this.info = {
      source: data.source,
      animCount: this.clips.length,
      length: this._dims.L,
      height: this._dims.H,
      materials: matTotal,
      textured: matTextured,
      textures: texSeen.size,
      vfsTextures: this.textureStats || null,
    };
    this.used.clear();
    this.current = null;
    this.currentName = '';
    if (this.procedural) {
      // процедурная собака вместо пустой модели
      this._disposeInner();
      const pd = buildProceduralDog();
      const holder = new THREE.Group();
      holder.add(pd.root);
      const Lp = 2.45;
      holder.scale.setScalar(Lp / 2.2);
      this.inner.add(holder);
      this.proc = { ...pd.bones, root: pd.root, template: pd.template, holder, phase: 0, blink: 0 };
      this.info = { source: 'процедурная собака (модель не загружена)', animCount: 0, length: 2.2, height: 1.5 };
    } else if (this.clips.length) {
      // стартуем idle
      this.playRole('idle') || this.play(this.clips[0].name);
    }
    this.mixer && (this.mixer.timeScale = 1);
  }

  /** Роли, доступные в модели. */
  roles() {
    return [...this.byRole.keys()];
  }

  namesByRole(role) {
    return this.byRole.get(role) || [];
  }

  /** Ищет клип по имени (нормализованному) среди ВСЕХ клипов модели. */
  findClip(normName) {
    if (!this.byNorm || !normName) return null;
    if (this.byNorm.has(normName)) return this.byNorm.get(normName);
    // частичное совпадение: ищем клип, чьё нормализованное имя содержит запрос
    for (const c of this.clips) {
      if (tokenizeAnimName(c.name).join('').includes(normName)) return c.name;
    }
    return null;
  }

  can(role) {
    if ((this.byRole.get(role) || []).length > 0) return true;
    if (role === 'threat') return !!this.findClip('threat');
    return false;
  }

  /**
   * Ищет клип для роли с учётом направленных вариантов: сначала точная роль (walkleft),
   * потом база (walk), потом «похожие» роли из fallback-списка.
   * fallback — массив ролей, которые пробуем, если основной нет.
   */
  resolveRole(role, variant = null, fallback = []) {
    const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
    const tryRole = (r, v) => {
      if (!r) return null;
      const base = norm(r).replace(/(left|right)$/, '');
      if (v) {
        const want = base + v;
        const hit = this.findClip(want);
        if (hit && norm(hit).includes(v) && norm(hit).includes(base)) return hit;
        const list = this.namesByRole(r);
        const alt = list.find((n) => norm(n) === want) || list.find((n) => norm(n).includes(v) && norm(n).includes(base));
        if (alt) return alt;
        return null;
      }
      const list = this.namesByRole(r);
      if (list.length) {
        return (
          list.find((n) => norm(n) === norm(r)) ||
          list.find((n) => norm(n) === base) ||
          list.find((n) => !/(left|right)/.test(norm(n)) && norm(n).includes(base)) ||
          list.find((n) => !/(left|right)/.test(norm(n))) ||
          list[0]
        );
      }
      if (r === 'threat') return this.findClip('threat');
      return null;
    };
    // 1) точная роль с направлением
    if (variant) {
      const hit = tryRole(role, variant);
      if (hit) return hit;
    }
    // 2) сама роль (с направлением, если оно есть в имени роли) или её база
    const hit = tryRole(role, null);
    if (hit) return hit;
    // 3) fallback-роли (в них тоже ищем направленный вариант, потом базу)
    for (const fb of fallback) {
      if (variant) {
        const h = tryRole(fb, variant);
        if (h) return h;
      }
      const h = tryRole(fb, null);
      if (h) return h;
    }
    return null;
  }

  /**
   * Проигрывает анимацию по имени.
   * opts: { loop=true, clamp=false, speed=1, fade=0.18, restart=true }
   */
  play(name, opts = {}) {
    const action = this.actions.get(name);
    if (!action) return null;
    const { loop = true, clampEnd = false, speed = 1, fade = 0.18, restart = true } = opts;
    if (this.current === action && !restart) {
      action.timeScale = speed;
      return action;
    }
    if (this.current && this.current !== action) {
      this.current.fadeOut(fade);
    }
    action.reset();
    action.enabled = true;
    action.setEffectiveTimeScale(speed);
    action.setEffectiveWeight(1);
    if (loop) {
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
    } else {
      action.setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      if (clampEnd) action.clampWhenFinished = true;
    }
    action.fadeIn(fade);
    action.play();
    this.current = action;
    this.currentName = name;
    if (this.countUsage !== false) {
      this.used.add(name);
      this._onUsed?.(name);
    }
    return action;
  }

  /** Проигрывает случайную анимацию с данной ролью. Возвращает имя или null. */
  playRole(role, opts = {}) {
    const list = this.byRole.get(role);
    if (!list || !list.length) return null;
    let name = list[0];
    if (list.length > 1) {
      // не повторяем ту же, если есть альтернатива
      const others = list.filter((n) => n !== this.currentName);
      const pool = opts.random === false ? list : others.length ? others : list;
      name = pool[Math.floor(Math.random() * pool.length)];
    }
    return this.play(name, opts) ? name : null;
  }

  /**

   * Проигрывает конкретную (первую подходящую) роль или фолбэк-цепочку. Возвращает имя или null.
   */
  playFirstRole(roles, opts = {}) {
    for (const r of roles) {
      const n = this.playRole(r, opts);
      if (n) return n;
    }
    return null;
  }

  onUsed(cb) {
    this._onUsed = cb;
  }

  /** Угол поворота вокруг Y, при котором нос смотрит в +Z, с учётом доворота. */
  get modelYawOffset() {
    return this._orient ? this._orient.rotation.y : 0;
  }

  setFacing(facingYaw) {
    let y = facingYaw;
    if (CONFIG.FACE_FLIP) y += Math.PI;
    this.root.rotation.y = y;
  }

  get facingYaw() {
    return this.root.rotation.y - (CONFIG.FACE_FLIP ? Math.PI : 0);
  }

  /** Позиция пасти в мировых координатах (для визуала). */
  mouthWorld(out = new THREE.Vector3()) {
    const L = this._dims.L;
    const H = this._dims.H;
    const fwd = new THREE.Vector3(Math.sin(this.facingYaw), 0, Math.cos(this.facingYaw));
    out.set(this.root.position.x + fwd.x * L * 0.42, this.root.position.y + H * 0.72, this.root.position.z + fwd.z * L * 0.42);
    return out;
  }

  /**
   * Вызывается каждый кадр: обновляет микшер, процедурную анимацию и мелкие поправки.
   * state: { speed, moving, strafing, backward, inWater, dt, ... }
   */
  update(dt, st) {
    this.time += dt;
    const prevSpeed = this.speed;
    this.speed = st.speed;
    if (this.mixer) {
      this.mixer.update(dt);
    }
    if (this.procedural) this._updateProcedural(dt, st, prevSpeed);
    else this._updateProceduralTweaks(dt, st);
  }

  /** Лёгкие процедурные добавки поверх любых клипов: наклон в повороте, качание в воде. */
  _updateProceduralTweaks(dt, st) {
    const inner = this._orient;
    if (!inner) return;
    // наклон корпуса в сторону поворота (roll)
    const targetRoll = clamp(-(st.yawRate || 0) * 0.12, -0.22, 0.22);
    inner.rotation.z = damp(inner.rotation.z, targetRoll, 8, dt);
    // покачивание в воде
    if (st.inWater) {
      inner.position.y = Math.sin(this.time * 2.6) * 0.03;
    } else {
      inner.position.y = damp(inner.position.y, 0, 10, dt);
    }
  }

  // ---------------- процедурная собака ----------------
  _updateProcedural(dt, st, prevSpeed) {
    if (!this.proc) return;
    const { body, head, mouth, tailPivot, legs, holder } = this.proc;
    const mode = st.mode || 'idle';
    const speed = st.speed || 0;
    const maxSpeed = CONFIG.SPEED.run;
    const moving = speed > 0.3;
    const amp = clamp(speed / maxSpeed, 0, 1);

    // фаза шага
    let cadence = 0;
    if (mode === 'run') cadence = 17;
    else if (mode === 'trot') cadence = 12;
    else if (mode === 'walk') cadence = 8;
    else if (mode === 'sneak') cadence = 5.5;
    else if (mode === 'backward') cadence = 7;
    else if (mode === 'swim') cadence = 11;
    if (moving || mode === 'swim') {
      this.proc.phase += dt * Math.max(cadence, 3 + amp * 8);
      if (mode === 'swim') this.proc.phase -= dt * 15;
    }

    const t = this.proc.phase;
    const bodyY = 1;
    let poseY = bodyY;
    let bodyPitch = 0;
    let headPitch = 0;
    let mouthOpen = 0.04;
    let bodyRoll = 0;

    if (mode === 'swim') {
      // гребём всеми лапами, тело горизонтально на поверхности
      poseY = bodyY + Math.sin(st.t * 2.4) * 0.03;
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i];
        l.pivot.rotation.x = Math.sin(t + i * Math.PI * 0.5) * 0.7;
      }
      bodyPitch = 0;
      headPitch = -0.35;
    } else {
      const swing = amp * (mode === 'sneak' ? 0.5 : mode === 'run' ? 1.05 : 0.75);
      const diary = [0, Math.PI, Math.PI, 0]; // диагональная пара
      for (let i = 0; i < legs.length; i++) {
        const l = legs[i];
        let target = moving ? Math.sin(t + diary[i]) * swing * (l.phase > 0 ? 1 : -1) : 0;
        if (mode === 'jump') target = 1.0 * (i < 2 ? 1 : -1);
        if (mode === 'attack') target = i === 0 ? 0.9 : 0;
        l.pivot.rotation.x = damp(l.pivot.rotation.x, target, 22, dt);
      }
      if (mode === 'sneak') poseY = bodyY - 0.18;
      if (mode === 'run') {
        poseY = bodyY + Math.abs(Math.sin(t)) * 0.07 * amp;
        bodyPitch = -0.1 * amp + Math.sin(t * 2) * 0.04 * amp;
        headPitch = -0.15 * amp;
      } else if (mode === 'trot' || mode === 'walk') {
        poseY = bodyY + Math.abs(Math.sin(t)) * 0.03 * amp;
        bodyPitch = Math.sin(t * 2) * 0.015 * amp;
      } else if (mode === 'backward') {
        bodyPitch = 0.06 * amp;
      }
    }

    // приседание на задние лапы в прыжке
    if (mode === 'jump') {
      bodyPitch = clamp(-st.vy * 0.04, -0.45, 0.35);
      poseY = bodyY;
    }

    if (mode === 'attack') {
      const bt = this.procAttackT; // 0..1 прогресс укуса
      const k = Math.sin(bt * Math.PI);
      mouthOpen = 0.05 + k * 0.85;
      headPitch = k * 0.5;
      bodyPitch = -k * 0.12;
      poseY = bodyY + k * 0.06;
    }
    if (mode === 'eat') {
      const k = Math.abs(Math.sin(st.t * 9));
      headPitch = 0.75 + k * 0.25;
      mouthOpen = 0.25 + k * 0.4;
      poseY = bodyY - 0.1;
    }
    if (mode === 'growl' || mode === 'threat') {
      const k = Math.abs(Math.sin(st.t * 22)) * 0.5 + 0.5;
      headPitch = 0.28 + k * 0.06;
      mouthOpen = 0.3 + k * 0.3;
      poseY = bodyY - 0.1;
      bodyPitch = 0.05;
    }
    if (mode === 'howl') {
      headPitch = -0.95;
      mouthOpen = 0.5 + Math.sin(st.t * 3) * 0.12;
      poseY = bodyY + 0.02;
    }
    if (mode === 'hurt') {
      bodyRoll = Math.sin(st.t * 30) * 0.12;
      headPitch = 0.3;
      mouthOpen = 0.4;
    }
    if (mode === 'scratch') {
      const k = Math.sin(st.t * 16);
      legs[0].pivot.rotation.x = -0.6 + k * 0.5;
      bodyRoll = 0.12;
      headPitch = 0.5;
    }
    if (mode === 'lay' || mode === 'sleep' || mode === 'getup') {
      const lay = mode === 'lay' ? 1 : mode === 'sleep' ? 1 : 1 - clamp(this.procGetupT || 0, 0, 1);
      poseY = bodyY - lay * 0.52;
      for (const l of legs) l.pivot.rotation.x = lay * (l.phase > 0 ? -1.25 : 1.25) * 0.9;
      headPitch = lay * 0.5;
      mouthOpen = mode === 'sleep' ? 0.02 : 0.04;
      if (mode === 'sleep') {
        bodyRoll = 0.12 * lay;
        poseY = bodyY - lay * 0.6;
      }
    }

    // голова: покачивание при беге
    let headYaw = 0;
    let headRoll = 0;
    if (moving && mode !== 'attack' && mode !== 'eat' && mode !== 'howl') {
      headYaw = Math.sin(t + 0.6) * 0.06 * amp;
      headPitch += Math.cos(t * 2) * 0.04 * amp;
    }
    // лёгкое моргание-качание головой в idle
    if (!moving && mode === 'idle') {
      headYaw = Math.sin(st.t * 0.9) * 0.18 + Math.sin(st.t * 0.37) * 0.1;
      headPitch += Math.sin(st.t * 1.3) * 0.04;
      tailPivot.rotation.y = Math.sin(st.t * 7) * 0.5;
    } else if (mode === 'sleep') {
      tailPivot.rotation.y = damp(tailPivot.rotation.y, 0.3, 4, dt);
    } else if (mode === 'attack' || mode === 'run') {
      tailPivot.rotation.y = Math.sin(t * (mode === 'run' ? 1 : 4)) * 0.25;
    } else {
      tailPivot.rotation.y = Math.sin(t * 6) * 0.4;
    }
    tailPivot.rotation.x = mode === 'howl' ? -0.4 : mode === 'attack' ? 0.35 : mode === 'lay' || mode === 'sleep' ? 0.5 : 0.12;

    if (mode === 'idle') {
      poseY = bodyY + Math.sin(st.t * 2.2) * 0.015;
    }
    // применяем
    body.position.y = damp(body.position.y, poseY, 14, dt);
    body.rotation.x = damp(body.rotation.x, bodyPitch, 10, dt);
    body.rotation.z = damp(body.rotation.z, bodyRoll, 10, dt);
    head.rotation.x = damp(head.rotation.x, headPitch, 14, dt);
    head.rotation.y = damp(head.rotation.y, headYaw, 10, dt);
    head.rotation.z = damp(head.rotation.z, headRoll, 10, dt);
    mouth.rotation.x = damp(mouth.rotation.x, mouthOpen, 26, dt);
    // в воду: скрываем ноги ниже поверхности
    holder.position.y = st.inWater ? -0.38 : 0;
  }

  /** Для процедурной собаки: прогресс укуса 0..1 (анимация «attack»). */
  setProcAttack(t01) {
    this.procAttackT = clamp(t01, 0, 1);
  }

  /** Для процедурной собаки: прогресс «вставания» 0..1. */
  setProcGetup(t01) {
    this.procGetupT = clamp(t01, 0, 1);
  }
}

function dirOf(url) {
  const i = url.lastIndexOf('/');
  return i >= 0 ? url.slice(0, i + 1) : '';
}

function shortName(url) {
  try {
    return decodeURI(url.split('/').pop().split('?')[0]);
  } catch {
    return url;
  }
}
