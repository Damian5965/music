import { BIOMES, BIOME_BY_ID, DEFAULT_BIOME_ID, nearestBiomeIndex } from '../core/legend.js';
import { createRng } from '../pipeline/noise.js';

export class LayoutPainter {
  constructor(canvas, { size = 512, onChange, onPickColor } = {}) {
    this.canvas = canvas;
    this.size = size;
    this.canvas.width = size;
    this.canvas.height = size;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true });
    this.onChange = onChange;
    this.onPickColor = onPickColor;

    this.tool = 'brush'; // 'brush' | 'bucket' | 'pipette'
    this.biomeId = DEFAULT_BIOME_ID;
    this.brushSize = 54;
    this.organicEdge = true;
    this.mirrorX = false;
    this.mirrorY = false;

    this.undoStack = [];
    this.redoStack = [];
    this.maxHistory = 28;

    this.isDrawing = false;
    this.lastPos = null;
    this.hoverPos = null;
    this.dirty = false;
    this.rng = createRng(Date.now() & 0xffff);

    // Optional cursor overlay element managed externally or drawn via pointer callback
    this.onCursorMove = null;

    this._bindEvents();
    this.fillAll('deep_water', false);
  }

  _bindEvents() {
    this._onDown = (e) => this._handlePointerDown(e);
    this._onMove = (e) => this._handlePointerMove(e);
    this._onUp = () => this._handlePointerUp();
    this._onLeave = () => {
      this.hoverPos = null;
      this.onCursorMove?.(null);
      this._handlePointerUp();
    };

    this.canvas.addEventListener('pointerdown', this._onDown);
    window.addEventListener('pointermove', this._onMove);
    window.addEventListener('pointerup', this._onUp);
    this.canvas.addEventListener('pointerleave', this._onLeave);
  }

  _getPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * this.size;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * this.size;
    return {
      x: Math.max(0, Math.min(this.size - 1, x)),
      y: Math.max(0, Math.min(this.size - 1, y)),
      clientX: e.clientX,
      clientY: e.clientY,
      scale: rect.width / this.size,
    };
  }

  _pushHistory() {
    const snap = this.ctx.getImageData(0, 0, this.size, this.size);
    this.undoStack.push(snap);
    if (this.undoStack.length > this.maxHistory) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  undo() {
    if (this.undoStack.length === 0) return false;
    const current = this.ctx.getImageData(0, 0, this.size, this.size);
    this.redoStack.push(current);
    const prev = this.undoStack.pop();
    this.ctx.putImageData(prev, 0, 0);
    this._emitChange();
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    const current = this.ctx.getImageData(0, 0, this.size, this.size);
    this.undoStack.push(current);
    const next = this.redoStack.pop();
    this.ctx.putImageData(next, 0, 0);
    this._emitChange();
    return true;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  _emitChange() {
    this.dirty = true;
    this.onChange?.();
  }

  setBiome(id) {
    if (BIOME_BY_ID[id]) this.biomeId = id;
  }

  setTool(tool) {
    this.tool = tool;
  }

  setBrushSize(px) {
    this.brushSize = Math.max(4, Math.min(200, Math.round(px)));
  }

  setOrganicEdge(val) {
    this.organicEdge = Boolean(val);
  }

  setMirror(mx, my) {
    this.mirrorX = Boolean(mx);
    this.mirrorY = Boolean(my);
  }

  _handlePointerDown(e) {
    if (e.button !== 0) return;
    e.preventDefault();
    const pos = this._getPos(e);

    if (this.tool === 'pipette') {
      const px = this.ctx.getImageData(Math.floor(pos.x), Math.floor(pos.y), 1, 1).data;
      const b = BIOMES[nearestBiomeIndex(px[0], px[1], px[2])];
      this.biomeId = b.id;
      this.tool = 'brush';
      this.onPickColor?.(b.id);
      return;
    }

    this._pushHistory();

    if (this.tool === 'bucket') {
      this._floodFill(Math.floor(pos.x), Math.floor(pos.y), BIOME_BY_ID[this.biomeId].rgb);
      this._emitChange();
      return;
    }

    this.isDrawing = true;
    this.lastPos = pos;
    this._dabWithMirror(pos.x, pos.y);
    this._emitChange();
  }

  _handlePointerMove(e) {
    const rect = this.canvas.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;

    if (inside || this.isDrawing) {
      const pos = this._getPos(e);
      this.hoverPos = pos;
      this.onCursorMove?.(pos);

      if (this.isDrawing && this.tool === 'brush') {
        const dx = pos.x - this.lastPos.x;
        const dy = pos.y - this.lastPos.y;
        const dist = Math.hypot(dx, dy);
        const step = Math.max(2, this.brushSize * 0.14);
        const steps = Math.max(1, Math.ceil(dist / step));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          this._dabWithMirror(this.lastPos.x + dx * t, this.lastPos.y + dy * t);
        }
        this.lastPos = pos;
        this._emitChange();
      }
    } else {
      this.onCursorMove?.(null);
    }
  }

  _handlePointerUp() {
    if (this.isDrawing) {
      this.isDrawing = false;
      this.lastPos = null;
    }
  }

  _dabWithMirror(x, y) {
    this._dab(x, y);
    if (this.mirrorX) this._dab(this.size - 1 - x, y);
    if (this.mirrorY) this._dab(x, this.size - 1 - y);
    if (this.mirrorX && this.mirrorY) this._dab(this.size - 1 - x, this.size - 1 - y);
  }

  _dab(cx, cy) {
    const col = BIOME_BY_ID[this.biomeId].hex;
    const r = this.brushSize * 0.5;
    this.ctx.fillStyle = col;

    if (!this.organicEdge) {
      this.ctx.beginPath();
      this.ctx.arc(cx, cy, r, 0, Math.PI * 2);
      this.ctx.fill();
      return;
    }

    // Subtle organic coastline/ridge polygon edge instead of sterile perfect circles
    const verts = 14;
    this.ctx.beginPath();
    for (let i = 0; i < verts; i++) {
      const ang = (i / verts) * Math.PI * 2;
      const jitter = 0.86 + this.rng() * 0.24;
      const px = cx + Math.cos(ang) * r * jitter;
      const py = cy + Math.sin(ang) * r * jitter;
      if (i === 0) this.ctx.moveTo(px, py);
      else this.ctx.lineTo(px, py);
    }
    this.ctx.closePath();
    this.ctx.fill();
  }

  _floodFill(sx, sy, fillRgb) {
    const img = this.ctx.getImageData(0, 0, this.size, this.size);
    const data = img.data;
    const s = this.size;
    const startIdx = (sy * s + sx) * 4;
    const targetR = data[startIdx];
    const targetG = data[startIdx + 1];
    const targetB = data[startIdx + 2];

    if (
      Math.abs(targetR - fillRgb[0]) < 4 &&
      Math.abs(targetG - fillRgb[1]) < 4 &&
      Math.abs(targetB - fillRgb[2]) < 4
    ) {
      return;
    }

    const tol = 28;
    const visited = new Uint8Array(s * s);
    const stack = [sx, sy];
    visited[sy * s + sx] = 1;

    while (stack.length > 0) {
      const y = stack.pop();
      const x = stack.pop();
      const p = (y * s + x) * 4;
      data[p] = fillRgb[0];
      data[p + 1] = fillRgb[1];
      data[p + 2] = fillRgb[2];
      data[p + 3] = 255;

      const neighbors = [
        [x + 1, y],
        [x - 1, y],
        [x, y + 1],
        [x, y - 1],
      ];
      for (const [nx, ny] of neighbors) {
        if (nx < 0 || nx >= s || ny < 0 || ny >= s) continue;
        const ni = ny * s + nx;
        if (visited[ni]) continue;
        const np = ni * 4;
        if (
          Math.abs(data[np] - targetR) <= tol &&
          Math.abs(data[np + 1] - targetG) <= tol &&
          Math.abs(data[np + 2] - targetB) <= tol
        ) {
          visited[ni] = 1;
          stack.push(nx, ny);
        }
      }
    }

    this.ctx.putImageData(img, 0, 0);
  }

  fillAll(biomeId, pushHistory = true) {
    if (pushHistory) this._pushHistory();
    this.ctx.fillStyle = BIOME_BY_ID[biomeId]?.hex || BIOMES[0].hex;
    this.ctx.fillRect(0, 0, this.size, this.size);
    if (pushHistory) this._emitChange();
  }

  setRGBA(rgba, pushHistory = false) {
    if (pushHistory) this._pushHistory();
    const img = new ImageData(new Uint8ClampedArray(rgba), this.size, this.size);
    this.ctx.putImageData(img, 0, 0);
    this.dirty = false;
  }

  getRGBA() {
    return new Uint8ClampedArray(this.ctx.getImageData(0, 0, this.size, this.size).data);
  }

  async importImageFile(file) {
    const bitmap = await createImageBitmap(file);
    this._pushHistory();
    this.ctx.drawImage(bitmap, 0, 0, this.size, this.size);
    bitmap.close?.();
    // Snap imported image to nearest biome legend colors so pipeline stays exact
    const img = this.ctx.getImageData(0, 0, this.size, this.size);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const b = BIOMES[nearestBiomeIndex(d[i], d[i + 1], d[i + 2])];
      d[i] = b.rgb[0];
      d[i + 1] = b.rgb[1];
      d[i + 2] = b.rgb[2];
      d[i + 3] = 255;
    }
    this.ctx.putImageData(img, 0, 0);
    this._emitChange();
  }

  getThumbnailDataURL(size = 96) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    ctx.drawImage(this.canvas, 0, 0, size, size);
    return c.toDataURL('image/png');
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this._onDown);
    window.removeEventListener('pointermove', this._onMove);
    window.removeEventListener('pointerup', this._onUp);
    this.canvas.removeEventListener('pointerleave', this._onLeave);
  }
}
