const DB_NAME = 'terrabanana_studio_v1';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_BLOBS = 'layout_blobs';

const KEY_FAL = 'terrabanana_fal_key';
const KEY_ENGINE = 'terrabanana_engine_mode';
const KEY_FAL_RES = 'terrabanana_fal_res';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function listSavedProjects() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const req = tx.objectStore(STORE_PROJECTS).getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveProjectRecord(project, layoutRGBA = null) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_PROJECTS).put({ ...project, updatedAt: Date.now() });
      if (layoutRGBA) {
        tx.objectStore(STORE_BLOBS).put(layoutRGBA.buffer.slice(0), project.id);
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB save failed:', err);
  }
}

export async function loadProjectLayout(projectId) {
  try {
    const db = await openDB();
    const buf = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(projectId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    return buf ? new Uint8ClampedArray(buf) : null;
  } catch {
    return null;
  }
}

export async function deleteProjectRecord(projectId) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_PROJECTS, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(projectId);
      tx.objectStore(STORE_BLOBS).delete(projectId);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export function getFalKey() {
  try {
    return localStorage.getItem(KEY_FAL) || '';
  } catch {
    return '';
  }
}

export function setFalKey(key) {
  try {
    if (key && key.trim()) localStorage.setItem(KEY_FAL, key.trim());
    else localStorage.removeItem(KEY_FAL);
  } catch {
    // ignore
  }
}

export function getEngineMode() {
  try {
    return localStorage.getItem(KEY_ENGINE) || 'local';
  } catch {
    return 'local';
  }
}

export function setEngineMode(mode) {
  try {
    localStorage.setItem(KEY_ENGINE, mode === 'fal' ? 'fal' : 'local');
  } catch {
    // ignore
  }
}

export function getFalResolution() {
  try {
    return localStorage.getItem(KEY_FAL_RES) || '1K';
  } catch {
    return '1K';
  }
}

export function setFalResolution(res) {
  try {
    localStorage.setItem(KEY_FAL_RES, res === '2K' ? '2K' : '1K');
  } catch {
    // ignore
  }
}
