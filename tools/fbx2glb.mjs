#!/usr/bin/env node
/**
 * Конвертер FBX → GLB для игры «Собака кусает за жопы».
 *
 * Распакуйте архив с собакой (например Gray_Wolf_..._textures.zip) в папку assets/raw/
 * (внутри должны лежать .fbx и текстуры .png/.jpg) и запустите:
 *
 *   node tools/fbx2glb.mjs [assets/raw] [public/models/dog.glb]
 *
 * Скрипт сам найдёт .fbx, подключит текстуры-соседи (diffuse/albedo/basecolor/color →
 * baseColor, normal → normalMap, rough/gloss/specular/ao/height → нужные слоты),
 * сожмёт текстуры до 1024 px и запишет компактный GLB (Draco не используется).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const rawDir = path.resolve(process.argv[2] || path.join(ROOT, 'assets/raw'));
const outFile = path.resolve(process.argv[3] || path.join(ROOT, 'public/models/dog.glb'));
const workDir = path.join(ROOT, '.converter-work');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

if (!fs.existsSync(rawDir)) {
  console.error(`Нет папки ${rawDir}. Распакуйте туда архив с моделью.`);
  process.exit(1);
}

const files = walk(rawDir);
const fbxFiles = files.filter((f) => /\.fbx$/i.test(f));
const glbFiles = files.filter((f) => /\.glb$/i.test(f));
const gltfFiles = files.filter((f) => /\.gltf$/i.test(f) && !/\.bin$/i.test(f));
const imageFiles = files.filter((f) => /\.(png|jpe?g|webp|tga|bmp)$/i.test(f));

console.log('Найдено:', { fbx: fbxFiles.length, glb: glbFiles.length, gltf: gltfFiles.length, images: imageFiles.length });

fs.rmSync(workDir, { recursive: true, force: true });
fs.mkdirSync(workDir, { recursive: true });
fs.mkdirSync(path.dirname(outFile), { recursive: true });

let sourceModel = null;
let sourceType = null;

if (fbxFiles.length) {
  // выбираем самый большой FBX (обычно это скелетная модель)
  fbxFiles.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
  sourceModel = fbxFiles[0];
  sourceType = 'fbx';
  console.log('Использую FBX:', path.relative(rawDir, sourceModel));
} else if (glbFiles.length) {
  sourceModel = glbFiles[0];
  sourceType = 'glb';
  console.log('Уже есть GLB, просто копирую:', path.relative(rawDir, sourceModel));
  fs.copyFileSync(sourceModel, outFile);
  console.log('Готово →', path.relative(ROOT, outFile));
  process.exit(0);
} else if (gltfFiles.length) {
  sourceModel = gltfFiles[0];
  sourceType = 'gltf';
  console.log('Использую glTF:', path.relative(rawDir, sourceModel));
} else {
  console.error('В папке нет .fbx / .glb / .gltf — нечего конвертировать.');
  process.exit(1);
}

// ---- классификация текстур по имени файла ----
const imgs = imageFiles.map((f) => {
  const base = path.basename(f).toLowerCase();
  return { file: f, base };
});
const pick = (re, exclude = null) =>
  imgs.find((i) => re.test(i.base) && (!exclude || !exclude.test(i.base)));

const roles = {
  baseColor: pick(/(basecolor|base_color|diffuse|albedo|color|colour|_d\b|_diff|col\b)/, /(normal|nrm|bump|rough|metal|spec|gloss|ao|ambient|height|disp|opacity|alpha)/),
  normal: pick(/(normal|_nrm\b|_n\b|normals?)/),
  roughness: pick(/(rough|gloss)/),
  metallic: pick(/(metal)/),
  ao: pick(/(ambient|_ao\b|occlusion)/),
  emissive: pick(/(emissive|emission|glow)/),
  alpha: pick(/(opacity|alpha|mask)/),
  height: pick(/(height|disp|bump)/),
};
// если baseColor не найден — берём первую картинку без спец-роли
if (!roles.baseColor) {
  const used = new Set(Object.values(roles).filter(Boolean).map((r) => r.file));
  roles.baseColor = imgs.find((i) => !used.has(i.file)) || null;
}
for (const [k, v] of Object.entries(roles)) {
  if (v) console.log(`  ${k.padEnd(10)} ← ${v.base}`);
}

// ---- готовим текстуры (сжатие до 1024) ----
const texDir = path.join(workDir, 'tex');
fs.mkdirSync(texDir, { recursive: true });

function convertWithPillow(src, dst, maxSize = 1024) {
  const py = `
import sys
from PIL import Image
im = Image.open(sys.argv[1])
if im.mode in ('P','LA','RGBA','PA'):
    im = im.convert('RGBA')
else:
    im = im.convert('RGB')
w,h = im.size
m = max(w,h)
if m > ${maxSize}:
    s = ${maxSize}/m
    im = im.resize((max(1,int(w*s)), max(1,int(h*s))), Image.LANCZOS)
im.save(sys.argv[2], 'PNG', optimize=True)
print(im.size)
`;
  execFileSync('python3', ['-c', py, src, dst], { stdio: ['ignore', 'pipe', 'pipe'] });
}

function hasPillow() {
  try {
    execFileSync('python3', ['-c', 'import PIL'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const pillowOk = hasPillow();
console.log('Pillow доступен:', pillowOk);

const textures = {};
for (const [k, v] of Object.entries(roles)) {
  if (!v) continue;
  const dst = path.join(texDir, `${k}.png`);
  if (pillowOk) {
    try {
      convertWithPillow(v.file, dst, 1024);
      textures[k] = dst;
      continue;
    } catch (e) {
      console.warn('Pillow не смог обработать', v.base, String(e).slice(0, 200));
    }
  }
  // запасной путь: без сжатия
  const ext = path.extname(v.file);
  const rawDst = path.join(texDir, `${k}${ext}`);
  fs.copyFileSync(v.file, rawDst);
  textures[k] = rawDst;
}

// ---- запускаем three.js в node: FBXLoader → GLTFExporter ----
const runner = path.join(workDir, 'runner.mjs');
fs.writeFileSync(
  runner,
  `import fs from 'node:fs';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

const cfg = JSON.parse(fs.readFileSync(${JSON.stringify(path.join(workDir, 'cfg.json'))}, 'utf8'));
const buf = fs.readFileSync(cfg.sourceModel).buffer;
const loader = new FBXLoader();
const obj = loader.parse(buf, '');
obj.updateMatrixWorld(true);

const texLoader = new THREE.TextureLoader();
function loadTex(p, color) {
  if (!p) return null;
  const t = texLoader.load(p);
  t.flipY = true;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
const maps = {};
for (const [k, p] of Object.entries(cfg.textures)) maps[k] = loadTex(p, k === 'baseColor' || k === 'emissive');

const info = [];
let animCount = 0;
obj.traverse((o) => {
  if (o.isMesh || o.isSkinnedMesh) {
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) {
      if (!m) continue;
      m.side = THREE.FrontSide;
      m.metalness = 0;
      if ('roughness' in m) m.roughness = 0.85;
      if (maps.baseColor) { m.map = maps.baseColor; m.color.set(0xffffff); }
      if (maps.normal) { m.normalMap = maps.normal; m.normalScale = new THREE.Vector2(1, 1); }
      else if (m.bumpMap) { m.bumpMap = null; }
      if (maps.roughness) { m.roughnessMap = maps.roughness; m.roughness = 1; }
      if (maps.metallic) { m.metalnessMap = maps.metallic; m.metalness = 1; }
      if (maps.ao) m.aoMap = maps.ao;
      if (maps.emissive) { m.emissiveMap = maps.emissive; m.emissive = new THREE.Color(0xffffff); }
      if (maps.alpha || /alpha/i.test(m.name || '')) { m.alphaTest = 0.5; m.transparent = false; }
      m.needsUpdate = true;
    }
    info.push({ name: o.name, type: o.type, mat: (Array.isArray(o.material)?o.material[0]:o.material)?.name });
  }
});
const box = new THREE.Box3().setFromObject(obj);
const size = box.getSize(new THREE.Vector3());
const center = box.getCenter(new THREE.Vector3());
const clips = (obj.animations || []).map((c) => {
  animCount++;
  let maxDisp = 0;
  for (const t of c.tracks) {
    if (t.name.endsWith('.position')) {
      const v = t.values; let minX=1e9,maxX=-1e9,minZ=1e9,maxZ=-1e9;
      for (let i=0;i<v.length;i+=3){ minX=Math.min(minX,v[i]); maxX=Math.max(maxX,v[i]); minZ=Math.min(minZ,v[i+2]); maxZ=Math.max(maxZ,v[i+2]); }
      maxDisp = Math.max(maxDisp, Math.hypot(maxX-minX, maxZ-minZ));
    }
  }
  return { name: c.name, duration: +c.duration.toFixed(2), tracks: c.tracks.length, maxDisp: +maxDisp.toFixed(2) };
});

// нормализуем: рост ~1.2 м в холке примерно, ставим на землю y=0, в центр
const targetLen = 2.2; // длина модели в метрах
const maxDim = Math.max(size.x, size.y, size.z) || 1;
const s = targetLen / maxDim;
obj.scale.multiplyScalar(s);
obj.position.sub(center.multiplyScalar(s));
obj.position.y += (size.y * s) / 2;
obj.updateMatrixWorld(true);

const exporter = new GLTFExporter();
const glb = await new Promise((resolve, reject) => {
  exporter.parse(obj, (res) => resolve(res), (err) => reject(err), { binary: true, animations: obj.animations || [], onlyVisible: false, maxTextureSize: 1024 });
});
fs.writeFileSync(cfg.outFile, Buffer.from(glb));
fs.writeFileSync(cfg.reportFile, JSON.stringify({ info, size: size.toArray().map(n=>+n.toFixed(2)), scale: +s.toFixed(4), clips, outBytes: glb.byteLength }, null, 2));
console.log('OK', glb.byteLength, 'bytes,', clips.length, 'animations');
`,
);

fs.writeFileSync(
  path.join(workDir, 'cfg.json'),
  JSON.stringify({ sourceModel, sourceType, textures, outFile, reportFile: path.join(workDir, 'report.json') }, null, 2),
);

let runnerDir = workDir;
try {
  // node должен уметь резолвить 'three' — подключаем через NODE_PATH на node_modules проекта
  execFileSync(process.execPath, [runner], {
    stdio: 'inherit',
    cwd: ROOT,
    env: { ...process.env, NODE_PATH: path.join(ROOT, 'node_modules') },
  });
} catch (e) {
  console.error('Ошибка конвертации:', e.message);
  process.exit(1);
}

const report = JSON.parse(fs.readFileSync(path.join(workDir, 'report.json'), 'utf8'));
console.log('Модель:', report.info);
console.log('Размер исходника:', report.size, 'масштаб:', report.scale);
console.log('Анимации (' + report.clips.length + '):');
for (const c of report.clips) console.log('  ', c.name.padEnd(24), c.duration + 's', 'disp=' + c.maxDisp, 'tracks=' + c.tracks);
console.log('Готово →', path.relative(ROOT, outFile), (fs.statSync(outFile).size / 1048576).toFixed(1) + ' МБ');
