import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/** Список файлов, которые пользователь положил в public/assets/raw (архив с собакой). */
function rawAssetsIndex() {
  const rawDir = path.resolve(process.cwd(), 'public/assets/raw');
  const walk = (dir, base = '') => {
    let out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) out = out.concat(walk(path.join(dir, e.name), rel));
      else if (!e.name.startsWith('.')) out.push(rel);
    }
    return out;
  };
  const list = () => {
    try {
      return walk(rawDir);
    } catch {
      return [];
    }
  };
  return {
    name: 'raw-assets-index',
    configureServer(server) {
      server.middlewares.use('/__raw_assets.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify({ files: list() }));
      });
    },
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'assets/raw-index.json',
        source: JSON.stringify({ files: list() }),
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [rawAssetsIndex()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true,
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
});
