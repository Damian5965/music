// Загрузка модели «как есть» из архива/папки пользователя — прямо в браузере.
//
// Поддерживается:
//   • zip-архив (Gray_Wolf_..._textures.zip): читаем оглавление (central directory) и
//     распаковываем ТОЛЬКО нужные файлы — модель, .bin и текстуры, которые реально
//     использует FBX/glTF. Это позволяет грузить архивы в сотни мегабайт без зависаний;
//   • набор файлов (FBX/DAE/OBJ/GLB/glTF + текстуры), выбранный в проводнике или перетащенный на окно;
//   • файлы, заранее положенные в public/assets/raw/ (dev) или assets/raw/ (сборка).
//
// На выходе — VFS с единым интерфейсом (names, has, readSync, urlSync, findImage, pickModels).
import { inflateSync } from 'three/examples/jsm/libs/fflate.module.js';

const MODEL_RE = /\.(fbx|glb|gltf|dae|obj)$/i;
const IMG_RE = /\.(png|jpe?g|webp|tga|bmp|gif|tiff?)$/i;
const BIN_RE = /\.(bin|glbin|gltf-binary|glb)$/i;

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOC = 0x07064b50;
const SIG_CDFH = 0x02014b50;
const SIG_LFH = 0x04034b50;

export function baseName(path) {
  const s = String(path || '').replace(/\\/g, '/');
  return s.slice(s.lastIndexOf('/') + 1);
}

export function dirName(path) {
  const s = String(path || '').replace(/\\/g, '/');
  const i = s.lastIndexOf('/');
  return i < 0 ? '' : s.slice(0, i + 1);
}

export function mimeOf(name) {
  const e = String(name).toLowerCase().split('.').pop();
  if (e === 'png') return 'image/png';
  if (e === 'jpg' || e === 'jpeg') return 'image/jpeg';
  if (e === 'webp') return 'image/webp';
  if (e === 'gif') return 'image/gif';
  if (e === 'bmp') return 'image/bmp';
  if (e === 'tga') return 'image/x-tga';
  if (e === 'tif' || e === 'tiff') return 'image/tiff';
  if (e === 'json' || e === 'gltf') return 'model/gltf+json';
  if (e === 'bin') return 'application/octet-stream';
  return 'application/octet-stream';
}

function decodeName(bytes, utf8Flag) {
  const utf8 = new TextDecoder('utf-8');
  if (utf8Flag) return utf8.decode(bytes);
  try {
    return utf8.decode(bytes, { fatal: true });
  } catch {
    /* не UTF-8 — пробуем cp866 (русские имена в старых архивах) */
  }
  try {
    return new TextDecoder('ibm866').decode(bytes);
  } catch {
    return new TextDecoder('latin1').decode(bytes);
  }
}

/** Нормализует ссылку из модели (путь из FBX/glTF) в ключ поиска. */
function normRef(ref) {
  let s = String(ref || '').trim();
  const bar = s.lastIndexOf('|');
  if (bar >= 0) s = s.slice(bar + 1);
  s = s.replace(/\\/g, '/');
  const q = s.search(/[?#]/);
  if (q >= 0) s = s.slice(0, q);
  try {
    s = decodeURIComponent(s);
  } catch {
    /* оставляем как есть */
  }
  return s.toLowerCase();
}

/** Общая логика поиска файла в списке имён: точное имя → имя без пути → по основанию. */
function lookupIn(namesSet, names, ref) {
  const n = normRef(ref);
  if (!n) return null;
  if (namesSet.has(n)) return n;
  const base = baseName(n);
  if (namesSet.has(base)) return base;
  const stem = base.replace(/\.[a-z0-9]+$/, '').replace(/[_\-\s]+$/g, '');
  if (stem.length >= 3) {
    // файл с тем же основанием, но другим расширением (wolf_diff.tga → wolf_diff.png)
    for (const key of names) {
      if (baseName(key).replace(/\.[a-z0-9]+$/, '').replace(/[_\-\s]+$/g, '') === stem) return key;
    }
    for (const key of names) {
      const ks = baseName(key).replace(/\.[a-z0-9]+$/, '');
      if (ks.length >= 3 && (ks.includes(stem) || stem.includes(ks))) return key;
    }
  }
  return null;
}

/** VFS из zip-архива: ленивая распаковка через central directory. */
export class ZipVfs {
  /** @param {ArrayBuffer|Uint8Array} data */
  constructor(data) {
    this.bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    this.isZip = true;
    /** @type {Map<string, {name:string, method:number, compSize:number, uncompSize:number, offset:number, encrypted:boolean}>} */
    this.entries = new Map();
    /** @type {Map<string, Uint8Array>} */
    this.cache = new Map();
    /** @type {Map<string, string>} */
    this.urls = new Map();
    this._parse();
    this.names = [...this.entries.values()].map((e) => e.name);
    this._namesSet = new Set(this.entries.keys());
  }

  _u16(o) {
    return this.bytes[o] | (this.bytes[o + 1] << 8);
  }
  _u32(o) {
    const b = this.bytes;
    return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  }
  _u64(o) {
    return this._u32(o) + this._u32(o + 4) * 4294967296;
  }

  _parse() {
    const b = this.bytes;
    let eocd = -1;
    const minI = Math.max(0, b.length - 22 - 65535);
    for (let i = b.length - 22; i >= minI; i--) {
      if (this._u32(i) === SIG_EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('Это не zip-архив (не найдено оглавление)');
    let count = this._u16(eocd + 10);
    let cdSize = this._u32(eocd + 12);
    let cdOff = this._u32(eocd + 16);
    if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) {
      const loc = eocd - 20;
      if (loc >= 0 && this._u32(loc) === SIG_EOCD64_LOC) {
        const o64 = this._u64(loc + 8);
        if (this._u32(o64) === SIG_EOCD64) {
          count = this._u64(o64 + 32);
          cdSize = this._u64(o64 + 40);
          cdOff = this._u64(o64 + 48);
        }
      }
    }
    let p = cdOff;
    let parsed = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > b.length || this._u32(p) !== SIG_CDFH) break;
      const flags = this._u16(p + 8);
      const method = this._u16(p + 10);
      let compSize = this._u32(p + 20);
      let uncompSize = this._u32(p + 24);
      const nameLen = this._u16(p + 28);
      const extraLen = this._u16(p + 30);
      const commentLen = this._u16(p + 32);
      let offset = this._u32(p + 42);
      const name = decodeName(b.subarray(p + 46, p + 46 + nameLen), flags & 0x800);
      if (compSize === 0xffffffff || uncompSize === 0xffffffff || offset === 0xffffffff) {
        let e = p + 46 + nameLen;
        const ee = e + extraLen;
        while (e + 4 <= ee) {
          const id = this._u16(e);
          const sz = this._u16(e + 2);
          e += 4;
          if (id === 0x0001) {
            let q = e;
            if (uncompSize === 0xffffffff) {
              uncompSize = this._u64(q);
              q += 8;
            }
            if (compSize === 0xffffffff) {
              compSize = this._u64(q);
              q += 8;
            }
            if (offset === 0xffffffff) {
              offset = this._u64(q);
              q += 8;
            }
          }
          e += sz;
        }
      }
      p += 46 + nameLen + extraLen + commentLen;
      const norm = name.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!norm || norm.endsWith('/')) continue;
      if (norm.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(norm) || /(^|\/)Thumbs\.db$/i.test(norm)) continue;
      if (norm.includes('../')) continue;
      this.entries.set(norm.toLowerCase(), {
        name: norm,
        method,
        compSize,
        uncompSize,
        offset,
        encrypted: (flags & 1) !== 0,
      });
      parsed++;
    }
    if (!this.entries.size) throw new Error(`В архиве не найдено файлов (записей: ${parsed})`);
  }

  _lookup(ref) {
    return lookupIn(this._namesSet, this.names, ref);
  }

  has(ref) {
    return !!this._lookup(ref);
  }

  /** Возвращает Uint8Array файла (распаковывает по требованию). */
  readSync(ref) {
    const key = this._lookup(ref);
    if (!key) return null;
    if (this.cache.has(key)) return this.cache.get(key);
    const e = this.entries.get(key);
    if (e.encrypted) throw new Error(`Файл ${e.name} в архиве защищён паролем`);
    const b = this.bytes;
    if (this._u32(e.offset) !== SIG_LFH) throw new Error(`Повреждён архив (${e.name})`);
    const nameLen = this._u16(e.offset + 26);
    const extraLen = this._u16(e.offset + 28);
    const start = e.offset + 30 + nameLen + extraLen;
    const comp = b.subarray(start, start + e.compSize);
    let out;
    if (e.method === 0) out = comp;
    else if (e.method === 8) {
      try {
        out = inflateSync(comp, { out: new Uint8Array(e.uncompSize) });
      } catch (err) {
        // на всякий случай — без заранее выделенного буфера
        out = inflateSync(comp);
      }
    } else {
      throw new Error(`Сжатие zip-методом ${e.method} не поддерживается (${e.name})`);
    }
    this.cache.set(key, out);
    return out;
  }

  /** Blob-URL файла (для картинок и .bin). Создаётся один раз. */
  urlSync(ref) {
    const key = this._lookup(ref);
    if (!key) return null;
    if (this.urls.has(key)) return this.urls.get(key);
    const bytes = this.readSync(ref);
    const e = this.entries.get(key);
    const blob = new Blob([bytes], { type: mimeOf(e.name) });
    const url = URL.createObjectURL(blob);
    this.urls.set(key, url);
    // байты картинок больше не нужны в JS-куче — их держит Blob
    if (IMG_RE.test(key)) this.cache.delete(key);
    return url;
  }

  /** Освобождает blob-URL и распакованные байты. */
  dispose() {
    for (const u of this.urls.values()) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
    }
    this.urls.clear();
    this.cache.clear();
  }

  /** Ищет картинку по ссылке из модели. */
  findImage(ref) {
    const key = this._lookup(ref);
    if (!key || !IMG_RE.test(key)) return null;
    return this.entries.get(key).name;
  }
}

/** VFS из обычных файлов (папка с FBX и текстурами, выбранная в проводнике). */
export class DirVfs {
  /** @param {Map<string, Uint8Array>} files */
  constructor(files) {
    this.isZip = false;
    /** @type {Map<string, Uint8Array>} */
    this.files = new Map();
    for (const [name, bytes] of files) {
      const norm = String(name).replace(/\\/g, '/').replace(/^\/+/, '');
      if (!norm || norm.endsWith('/')) continue;
      if (norm.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(norm)) continue;
      this.files.set(norm.toLowerCase(), bytes);
    }
    this.names = [...this.files.keys()].map((k) => k);
    this._namesSet = new Set(this.files.keys());
    this._orig = new Map([...files].map(([k, v]) => [String(k).replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase(), String(k)]));
    this.urls = new Map();
  }

  _lookup(ref) {
    return lookupIn(this._namesSet, this.names, ref);
  }
  has(ref) {
    return !!this._lookup(ref);
  }
  readSync(ref) {
    const key = this._lookup(ref);
    if (!key) return null;
    if (this.files.has(key)) return this.files.get(key);
    const raw = this.files.get(key);
    return raw && raw.data ? raw.data : null;
  }
  urlSync(ref) {
    const key = this._lookup(ref);
    if (!key) return null;
    if (this.urls.has(key)) return this.urls.get(key);
    const bytes = this.readSync(ref);
    if (!bytes) return null;
    const blob = new Blob([bytes], { type: mimeOf(key) });
    const url = URL.createObjectURL(blob);
    this.urls.set(key, url);
    return url;
  }
  findImage(ref) {
    const key = this._lookup(ref);
    if (!key || !IMG_RE.test(key)) return null;
    return this._orig.get(key) || key;
  }
  dispose() {
    for (const u of this.urls.values()) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        /* ignore */
      }
    }
    this.urls.clear();
  }
}

/**
 * VFS из FileList (перетаскивание / выбор файлов).
 * zip-архивы читаются как ZipVfs (ленивая распаковка); остальные файлы — DirVfs.
 */
export async function vfsFromFiles(fileList, onProgress = () => {}) {
  const list = [...fileList];
  const zips = list.filter((f) => /\.zip$/i.test(f.name) || /zip/i.test(f.type || ''));
  if (zips.length) {
    // если архив один и это единственный значимый файл — берём его
    const z = zips[0];
    onProgress(0.05, `Читаю архив «${z.name}» (${(z.size / 1048576).toFixed(0)} МБ)…`);
    const buf = await z.arrayBuffer();
    onProgress(0.25, 'Разбираю оглавление архива…');
    const vfs = new ZipVfs(buf);
    onProgress(0.3, `В архиве файлов: ${vfs.names.length}`);
    return vfs;
  }
  // набор файлов/папка
  const files = new Map();
  let i = 0;
  for (const f of list) {
    if (f.size === 0) continue;
    const rel = (f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
    if (!rel) continue;
    onProgress(0.05 + 0.25 * (i / Math.max(1, list.length)), `Читаю ${baseName(rel)}…`);
    files.set(rel, new Uint8Array(await f.arrayBuffer()));
    i++;
  }
  return new DirVfs(files);
}

/**
 * Грузит файлы из public/assets/raw/ (если они там лежат) в VFS.
 * Если в папке есть zip — возвращает ZipVfs. Иначе — DirVfs из скачанных файлов.
 */
export async function vfsFromRaw(urls, onProgress = () => {}) {
  for (const idxUrl of urls) {
    let json = null;
    let base = '';
    try {
      const res = await fetch(idxUrl, { cache: 'no-store' });
      if (!res.ok) continue;
      json = await res.json();
      base = idxUrl.includes('__raw') ? '/assets/raw/' : './assets/raw/';
    } catch {
      continue;
    }
    const list = (json && json.files) || [];
    if (!list.length) continue;
    const zipName = list.find((f) => /\.zip$/i.test(f));
    if (zipName) {
      onProgress(0.05, `Скачиваю архив ${baseName(zipName)}…`);
      const r = await fetch(base + encodeURI(zipName));
      if (!r.ok) continue;
      onProgress(0.2, 'Разбираю архив…');
      return new ZipVfs(await r.arrayBuffer());
    }
    // без zip: качаем только модели и картинки (+ .bin к gltf)
    const wanted = list.filter((f) => MODEL_RE.test(f) || IMG_RE.test(f) || /\.bin$/i.test(f));
    if (!wanted.some((f) => MODEL_RE.test(f))) continue;
    const files = new Map();
    let i = 0;
    for (const rel of wanted) {
      onProgress(0.1 + 0.3 * (i / wanted.length), `Скачиваю ${baseName(rel)}…`);
      try {
        const r = await fetch(base + encodeURI(rel));
        if (!r.ok) continue;
        files.set(rel, new Uint8Array(await r.arrayBuffer()));
      } catch (e) {
        console.warn('[archive] не скачал', rel, e);
      }
      i++;
    }
    if (files.size) return new DirVfs(files);
  }
  return null;
}

/**
 * Кандидаты-модели из VFS в порядке предпочтения: gltf → glb → fbx → dae → obj.
 * Возвращает [{ type, name }], где name — путь файла в VFS (оригинальное имя).
 */
export function pickModels(vfs, preferFbx = false) {
  const all = vfs.names.filter((n) => MODEL_RE.test(n));
  const by = (re, type) =>
    all
      .filter((n) => re.test(n))
      .sort((a, b) => a.length - b.length || a.localeCompare(b))
      .map((name) => ({ type, name }));
  const gltf = by(/\.gltf$/i, 'gltf');
  const glb = by(/\.glb$/i, 'glb');
  const fbx = by(/\.fbx$/i, 'fbx');
  const dae = by(/\.dae$/i, 'dae');
  const obj = by(/\.obj$/i, 'obj');
  if (preferFbx) return [...fbx, ...gltf, ...glb, ...dae, ...obj];
  return [...gltf, ...glb, ...fbx, ...dae, ...obj];
}

/** Классификация текстур PBR по имени файла (нужна для OBJ и как запасной вариант для FBX). */
export function classifyTextures(vfs) {
  const imgs = vfs.names.filter((n) => IMG_RE.test(n)).map((n) => ({ n, base: baseName(n).toLowerCase() }));
  const pick = (re, ex = null) => imgs.find((i) => re.test(i.base) && (!ex || !ex.test(i.base)))?.n || null;
  const routes = {
    baseColor: pick(
      /(basecolor|base_color|diffuse|albedo|color|colour|_d\b|_diff|_bc\b|skin|body|fur|head|mouth|eye)/,
      /(normal|nrm|bump|rough|metal|spec|gloss|ao|ambient|height|disp|opacity|alpha|mask|emissive)/,
    ),
    normal: pick(/(normal|_nrm\b|_n\b|normals?)/),
    roughness: pick(/(rough|gloss)/),
    metallic: pick(/(metal)/),
    ao: pick(/(ambient|_ao\b|occlusion)/),
    emissive: pick(/(emissive|emission|glow)/),
    alpha: pick(/(opacity|alpha|mask)/),
  };
  if (!routes.baseColor) {
    const used = new Set(Object.values(routes).filter(Boolean));
    routes.baseColor = imgs.find((i) => !used.has(i.n))?.n || null;
  }
  return routes;
}

export { IMG_RE, MODEL_RE, BIN_RE };

// ------------------------------------------------------------------ сохранение архива в браузере (IndexedDB)
// Чтобы не перетаскивать 600-мегабайтный zip при каждом обновлении страницы,
// положим его в IndexedDB. Если браузер не даст (квота/приватный режим) — не страшно.
const IDB_NAME = 'zhopokus-assets';
const IDB_STORE = 'files';

function idbOpen() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB недоступен'));
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB не открылся'));
  });
}

/** Сохраняет выбранные пользователем файлы (zip или набор файлов) в IndexedDB. */
export async function idbSaveArchive(files) {
  const db = await idbOpen();
  const recs = [];
  for (const f of files) {
    let rel = f.webkitRelativePath || f.name || 'file';
    // если выбран один файл через webkitRelativePath — оставляем только имя
    const parts = rel.replace(/\\/g, '/').split('/');
    if (parts.length > 1 && !f.webkitRelativePath) rel = parts[parts.length - 1];
    recs.push({ path: rel, blob: f });
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(recs, 'model');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('не сохранилось'));
    tx.onabort = () => reject(tx.error || new Error('не сохранилось'));
  });
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* необязательно */
  }
  db.close();
}

/** Достаёт сохранённый архив. Возвращает { vfs, label } или null. */
export async function idbLoadArchive() {
  let db;
  try {
    db = await idbOpen();
  } catch {
    return null;
  }
  const recs = await new Promise((resolve) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const rq = tx.objectStore(IDB_STORE).get('model');
    rq.onsuccess = () => resolve(rq.result || null);
    rq.onerror = () => resolve(null);
  });
  db.close();
  if (!recs || !recs.length) return null;
  if (recs.length === 1 && /\.zip$/i.test(recs[0].path)) {
    const vfs = new ZipVfs(await recs[0].blob.arrayBuffer());
    vfs.label = baseName(recs[0].path);
    return { vfs, label: vfs.label };
  }
  const files = new Map();
  for (const r of recs) files.set(r.path, new Uint8Array(await r.blob.arrayBuffer()));
  const vfs = new DirVfs(files);
  vfs.label = `папка (${recs.length} файлов)`;
  return { vfs, label: vfs.label };
}

/** Есть ли сохранённый архив (без чтения самих файлов). */
export async function idbHasArchive() {
  try {
    const db = await idbOpen();
    const n = await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const rq = tx.objectStore(IDB_STORE).count('model');
      rq.onsuccess = () => resolve(rq.result || 0);
      rq.onerror = () => resolve(0);
    });
    db.close();
    return n > 0;
  } catch {
    return false;
  }
}

export async function idbClearArchive() {
  try {
    const db = await idbOpen();
    await new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete('model');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    db.close();
  } catch {
    /* ignore */
  }
}
