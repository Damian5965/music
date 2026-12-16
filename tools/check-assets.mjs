#!/usr/bin/env node
/**
 * Проверка ассетов: что лежит в public/assets и какие анимации видит игра.
 *   npm run assets:check
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { roleFor, tokenizeAnimName } from '../src/dog.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assetsDir = path.join(ROOT, 'public/assets');
const rawDir = path.join(assetsDir, 'raw');
const glbPath = path.join(assetsDir, 'dog.glb');

function readGlbJson(file) {
  const buf = fs.readFileSync(file);
  const magic = buf.toString('ascii', 0, 4);
  if (magic !== 'glTF') throw new Error(`${file}: это не GLB (magic=${JSON.stringify(magic)})`);
  const jsonLen = buf.readUInt32LE(12);
  const jsonType = buf.toString('ascii', 16, 20);
  if (jsonType !== 'JSON') throw new Error(`${file}: первый чанк не JSON`);
  return JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
}

const problems = [];
console.log('Папка ассетов:', path.relative(ROOT, assetsDir));
if (fs.existsSync(rawDir)) {
  const raw = fs.readdirSync(rawDir);
  console.log(`  public/assets/raw: ${raw.length ? raw.join(', ') : 'пусто'}`);
} else {
  console.log('  public/assets/raw: нет (это нормально, если используется dog.glb)');
}
console.log(`  public/assets/dog.glb: ${fs.existsSync(glbPath) ? (fs.statSync(glbPath).size / 1024).toFixed(0) + ' КБ' : 'НЕТ'}`);

const files = [];
if (fs.existsSync(glbPath)) files.push(glbPath);
if (fs.existsSync(rawDir)) {
  for (const f of fs.readdirSync(rawDir)) if (/\.glb$/i.test(f)) files.push(path.join(rawDir, f));
}

for (const file of files) {
  try {
    const json = readGlbJson(file);
    const anims = (json.animations || []).map((a) => a.name || '(без имени)');
    console.log(`\n${path.relative(ROOT, file)}: анимаций ${anims.length}, мешей ${(json.meshes || []).length}, скинов ${(json.skins || []).length}`);
    const byRole = new Map();
    for (const a of anims) {
      const r = roleFor(a);
      if (!byRole.has(r)) byRole.set(r, []);
      byRole.get(r).push(a);
    }
    for (const [r, list] of [...byRole.entries()].sort()) console.log(`  ${r.padEnd(12)} ${list.join(', ')}`);
    const need = ['idle', 'walk', 'trot', 'run', 'attack', 'growl', 'howl', 'eat', 'scratch', 'hurt', 'death', 'sleep', 'lay', 'getup', 'jump', 'sneak', 'backward', 'swim', 'turn'];
    const miss = need.filter((r) => !byRole.has(r));
    if (miss.length) console.log('  (нет ролей — будут заменены ближайшими/процедурными):', miss.join(', '));
    if (!anims.length) problems.push(`${path.relative(ROOT, file)}: нет ни одной анимации`);
  } catch (e) {
    problems.push(`${path.relative(ROOT, file)}: ${e.message}`);
  }
}
if (!files.length) problems.push('Не найден ни public/assets/dog.glb, ни GLB в public/assets/raw — игра запустится с процедурной собакой.');

if (problems.length) {
  console.log('\nПроблемы:');
  for (const p of problems) console.log('  - ' + p);
  if (!files.length) process.exitCode = 0;
} else {
  console.log('\nВсё в порядке.');
}
