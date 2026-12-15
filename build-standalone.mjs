import fs from 'node:fs';
import path from 'node:path';

const distAssets = path.join('dist', 'assets');
const assets = fs.readdirSync(distAssets);
const jsFile = assets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
const cssFile = assets.find((f) => f.startsWith('index-') && f.endsWith('.css'));
const workerFile = assets.find((f) => f.startsWith('worker-') && f.endsWith('.js'));

if (!jsFile || !cssFile || !workerFile) {
  throw new Error('Missing built assets in dist/assets. Run `npm run build` first.');
}

let js = fs.readFileSync(path.join(distAssets, jsFile), 'utf8');
const css = fs.readFileSync(path.join(distAssets, cssFile), 'utf8');
const worker = fs.readFileSync(path.join(distAssets, workerFile), 'utf8');

const exactTarget = `new Worker(new URL(new URL(\`${workerFile}\`,import.meta.url).href,\`\`+import.meta.url),{type:\`module\`})`;
if (!js.includes(exactTarget)) {
  // Fallback exact regex match
  const escaped = workerFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`new Worker\\(new URL\\(new URL\\([\\\`'"]${escaped}[\\\`'"],import\\.meta\\.url\\)\\.href,[\\\`'"]{2}\\+import\\.meta\\.url\\),\\{type:[\\\`'"]module[\\\`'"]\\}\\)`);
  if (!re.test(js)) {
    throw new Error(`Could not locate Worker construction for ${workerFile}`);
  }
  js = js.replace(re, 'window.__TB_CREATE_WORKER__()');
} else {
  js = js.replace(exactTarget, 'window.__TB_CREATE_WORKER__()');
}

const safeWorker = JSON.stringify(worker).replaceAll('</script', '<\\/script');
const safeJs = js.replaceAll('</script', '<\\/script');

const html = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>TerraBanana Studio — Генератор 3D-ландшафтов</title>
    <style>${css}</style>
  </head>
  <body>
    <div id="app"></div>
    <script>
      window.__TB_WORKER_CODE__ = ${safeWorker};
      window.__TB_CREATE_WORKER__ = function () {
        var blob = new Blob([window.__TB_WORKER_CODE__], { type: 'text/javascript' });
        return new Worker(URL.createObjectURL(blob));
      };
    </script>
    <script type="module">${safeJs}</script>
  </body>
</html>
`;

fs.writeFileSync('terrabanana-studio.html', html, 'utf8');
console.log('Built terrabanana-studio.html:', html.length, 'bytes');
console.log('Worker inlined:', js.includes('window.__TB_CREATE_WORKER__()'));
console.log('Leftover worker refs:', js.includes(workerFile));
