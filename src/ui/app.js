import { BIOMES, BIOME_BY_ID } from '../core/legend.js';
import { SAMPLE_DEFS, LAYOUT_PRESETS, createProjectRecord } from '../core/presets.js';
import { icon } from '../core/icons.js';
import { LayoutPainter } from '../paint/painter.js';
import { TerrainViewer } from '../viewer/scene.js';
import {
  generatePresetLayoutAsync,
  runTerrainPipeline,
  runReErode,
  upscaleHeightAsync,
} from '../pipeline/client.js';
import { generateWithNanoBanana3 } from '../fal/client.js';
import {
  listSavedProjects,
  saveProjectRecord,
  loadProjectLayout,
  deleteProjectRecord,
  getFalKey,
  getEngineMode,
  getFalResolution,
} from '../storage/db.js';
import { encodeGray16PNG, encodeRawR16 } from '../export/png.js';
import { exportTerrainGLB } from '../export/glb.js';
import { buildExportBundleZip } from '../export/bundle.js';
import {
  downloadBlob,
  downloadDataURL,
  rgbaToCanvas,
  rgbaToPngBlob,
  safeFileSlug,
} from '../export/helpers.js';
import { createSidebar } from './sidebar.js';
import { createInspector } from './inspector.js';
import { openEngineDialog, openHelpDialog, openMapLightbox, showToast } from './dialogs.js';

const MAP_SIZE = 512;

export function mountStudio(root) {
  let activeProject = createProjectRecord({
    ...SAMPLE_DEFS[0],
    name: SAMPLE_DEFS[0].title,
    isSample: true,
    sampleId: SAMPLE_DEFS[0].id,
  });
  let savedProjects = [];
  let terrainData = null; // { width, height, fusedRaw, heightField, waterMask, wear, deposit, flow, ao, maps, metrics }
  let viewMode = '3d'; // 'paint' | '3d' | 'split' | 'maps'
  let busy = false;
  let dirtyLayout = false;
  let hasFalKey = Boolean(getFalKey());
  let engineMode = getEngineMode();
  let hideSidebar = false;
  let hideInspector = false;

  // Shell
  const shell = document.createElement('div');
  shell.className = 'studio-shell';

  // ---- SIDEBAR ----
  const sidebar = createSidebar({
    onOpenEngine: () =>
      openEngineDialog({
        onSave: (info) => {
          hasFalKey = info.hasKey;
          engineMode = info.mode;
          syncUI();
        },
      }),
    onOpenHelp: openHelpDialog,
    onSelectSample: (sample) => openSample(sample),
    onNewProject: () => createBlankProject(),
    onSelectProject: (id) => openSavedProject(id),
    onDeleteProject: (id) => removeSavedProject(id),
  });

  // ---- CENTER COLUMN ----
  const center = document.createElement('main');
  center.className = 'viewport-column';

  // Topbar
  const topbar = document.createElement('header');
  topbar.className = 'topbar';

  const topLeft = document.createElement('div');
  topLeft.className = 'topbar-left';
  const toggleLeftBtn = document.createElement('button');
  toggleLeftBtn.className = 'icon-btn';
  toggleLeftBtn.title = 'Показать / скрыть боковую панель';
  toggleLeftBtn.appendChild(icon('chevronLeft', 16));
  toggleLeftBtn.addEventListener('click', () => {
    hideSidebar = !hideSidebar;
    shell.classList.toggle('hide-sidebar', hideSidebar);
    toggleLeftBtn.innerHTML = '';
    toggleLeftBtn.appendChild(icon(hideSidebar ? 'chevronRight' : 'chevronLeft', 16));
    setTimeout(() => viewer?.resize(), 60);
  });

  const titleInput = document.createElement('input');
  titleInput.className = 'project-title-input';
  titleInput.value = activeProject.name;
  titleInput.title = 'Переименовать проект';
  titleInput.addEventListener('change', () => {
    activeProject = { ...activeProject, name: titleInput.value.trim() || 'Новый ландшафт' };
    titleInput.value = activeProject.name;
    if (!activeProject.isSample) persistProject();
  });
  topLeft.append(toggleLeftBtn, titleInput);

  // Mode Segmented Control
  const topCenter = document.createElement('div');
  topCenter.className = 'topbar-center';
  const modeSeg = document.createElement('div');
  modeSeg.className = 'segmented';
  const modeDefs = [
    { id: 'paint', label: 'Макет', icon: 'brush' },
    { id: '3d', label: '3D Сцена', icon: 'mountain' },
    { id: 'split', label: 'Сплит', icon: 'split' },
    { id: 'maps', label: 'Карты', icon: 'layers' },
  ];
  const modeBtns = {};
  for (const m of modeDefs) {
    const b = document.createElement('button');
    b.className = 'seg-btn';
    b.append(icon(m.icon, 14), document.createTextNode(m.label));
    b.addEventListener('click', () => setViewMode(m.id));
    modeBtns[m.id] = b;
    modeSeg.appendChild(b);
  }
  topCenter.appendChild(modeSeg);

  // Top Right CTA
  const topRight = document.createElement('div');
  topRight.className = 'topbar-right';
  const genBtn = document.createElement('button');
  genBtn.className = 'btn-primary';
  genBtn.append(icon('sparkles', 14), document.createTextNode('Сгенерировать'));
  genBtn.addEventListener('click', () => runGeneration());

  const shotBtn = document.createElement('button');
  shotBtn.className = 'icon-btn';
  shotBtn.title = 'Скриншот 3D-сцены';
  shotBtn.appendChild(icon('camera', 16));
  shotBtn.addEventListener('click', () => handleExport('screenshot', 2048));

  const toggleRightBtn = document.createElement('button');
  toggleRightBtn.className = 'icon-btn';
  toggleRightBtn.title = 'Показать / скрыть инспектор';
  toggleRightBtn.appendChild(icon('sliders', 16));
  toggleRightBtn.addEventListener('click', () => {
    hideInspector = !hideInspector;
    shell.classList.toggle('hide-inspector', hideInspector);
    toggleRightBtn.classList.toggle('active', !hideInspector);
    setTimeout(() => viewer?.resize(), 60);
  });
  toggleRightBtn.classList.add('active');

  topRight.append(genBtn, shotBtn, toggleRightBtn);
  topbar.append(topLeft, topCenter, topRight);

  // Stage container
  const stage = document.createElement('div');
  stage.className = 'stage';

  // ---- VIEW 1: PAINT ----
  const paintPane = document.createElement('section');
  paintPane.className = 'view-pane paint-pane';

  const toolsRow = document.createElement('div');
  toolsRow.className = 'paint-tools-row';

  const toolGroup = document.createElement('div');
  toolGroup.className = 'tool-group';
  const toolBtns = {};
  for (const t of [
    { id: 'brush', label: 'Кисть', icon: 'brush' },
    { id: 'bucket', label: 'Заливка', icon: 'bucket' },
    { id: 'pipette', label: 'Пипетка', icon: 'pipette' },
  ]) {
    const b = document.createElement('button');
    b.className = `tool-chip ${t.id === 'brush' ? 'active' : ''}`;
    b.append(icon(t.icon, 13), document.createTextNode(t.label));
    b.addEventListener('click', () => {
      painter.setTool(t.id);
      syncPaintTools();
    });
    toolBtns[t.id] = b;
    toolGroup.appendChild(b);
  }

  const brushCtrl = document.createElement('div');
  brushCtrl.className = 'brush-control';
  const brushLbl = document.createElement('span');
  brushLbl.textContent = 'Размер';
  const brushSlider = document.createElement('input');
  brushSlider.type = 'range';
  brushSlider.min = '6';
  brushSlider.max = '180';
  brushSlider.value = '54';
  const brushVal = document.createElement('span');
  brushVal.className = 'mono';
  brushVal.style.minWidth = '24px';
  brushVal.textContent = '54';
  brushSlider.addEventListener('input', () => {
    const v = Number(brushSlider.value);
    painter.setBrushSize(v);
    brushVal.textContent = String(v);
  });
  brushCtrl.append(brushLbl, brushSlider, brushVal);

  const histGroup = document.createElement('div');
  histGroup.className = 'tool-group';
  const undoBtn = document.createElement('button');
  undoBtn.className = 'tool-chip';
  undoBtn.title = 'Отменить (Ctrl+Z)';
  undoBtn.appendChild(icon('undo', 13));
  undoBtn.addEventListener('click', () => painter.undo());
  const redoBtn = document.createElement('button');
  redoBtn.className = 'tool-chip';
  redoBtn.title = 'Повторить (Ctrl+Shift+Z)';
  redoBtn.appendChild(icon('redo', 13));
  redoBtn.addEventListener('click', () => painter.redo());

  const mirrorXBtn = document.createElement('button');
  mirrorXBtn.className = 'tool-chip';
  mirrorXBtn.title = 'Зеркало X';
  mirrorXBtn.appendChild(icon('flipH', 13));
  mirrorXBtn.addEventListener('click', () => {
    painter.setMirror(!painter.mirrorX, painter.mirrorY);
    syncPaintTools();
  });

  const mirrorYBtn = document.createElement('button');
  mirrorYBtn.className = 'tool-chip';
  mirrorYBtn.title = 'Зеркало Y';
  mirrorYBtn.appendChild(icon('flipV', 13));
  mirrorYBtn.addEventListener('click', () => {
    painter.setMirror(painter.mirrorX, !painter.mirrorY);
    syncPaintTools();
  });

  const organicBtn = document.createElement('button');
  organicBtn.className = 'tool-chip active';
  organicBtn.title = 'Живой рваный край кисти';
  organicBtn.textContent = 'Орг. край';
  organicBtn.addEventListener('click', () => {
    painter.setOrganicEdge(!painter.organicEdge);
    syncPaintTools();
  });

  const clearBtn = document.createElement('button');
  clearBtn.className = 'tool-chip';
  clearBtn.title = 'Залить всё глубокой водой';
  clearBtn.appendChild(icon('trash', 13));
  clearBtn.addEventListener('click', () => painter.fillAll('deep_water', true));

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/png,image/jpeg,image/webp';
  fileInput.style.display = 'none';
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    await painter.importImageFile(file);
    fileInput.value = '';
    showToast('Макет импортирован. Нажмите «Сгенерировать».', 'ok');
  });

  const importBtn = document.createElement('button');
  importBtn.className = 'tool-chip';
  importBtn.title = 'Импортировать PNG-макет';
  importBtn.appendChild(icon('upload', 13));
  importBtn.addEventListener('click', () => fileInput.click());

  histGroup.append(undoBtn, redoBtn, mirrorXBtn, mirrorYBtn, organicBtn, importBtn, clearBtn, fileInput);
  toolsRow.append(toolGroup, brushCtrl, histGroup);

  // Canvas frame
  const canvasWrap = document.createElement('div');
  canvasWrap.className = 'canvas-frame-wrap';
  const canvasFrame = document.createElement('div');
  canvasFrame.className = 'canvas-frame';
  const paintCanvas = document.createElement('canvas');
  const mirrorGuideX = document.createElement('div');
  mirrorGuideX.className = 'mirror-guide x';
  const mirrorGuideY = document.createElement('div');
  mirrorGuideY.className = 'mirror-guide y';
  canvasFrame.append(paintCanvas, mirrorGuideX, mirrorGuideY);
  canvasWrap.appendChild(canvasFrame);

  // Brush ring cursor
  const brushCursor = document.createElement('div');
  brushCursor.className = 'brush-cursor';
  document.body.appendChild(brushCursor);

  // Palette + Preset Strip
  const paletteWrap = document.createElement('div');
  paletteWrap.className = 'palette-wrap';
  const paletteBar = document.createElement('div');
  paletteBar.className = 'palette-bar';
  const hintLine = document.createElement('div');
  hintLine.className = 'palette-hint';

  const swatchBtns = new Map();
  for (const b of BIOMES) {
    const sw = document.createElement('button');
    sw.className = 'biome-swatch';
    sw.title = `${b.fullName} (${b.hex})`;
    const dot = document.createElement('span');
    dot.className = 'swatch-dot';
    dot.style.background = b.hex;
    const lbl = document.createElement('span');
    lbl.textContent = b.name;
    sw.append(dot, lbl);
    sw.addEventListener('click', () => {
      painter.setBiome(b.id);
      painter.setTool('brush');
      hintLine.textContent = `${b.fullName} — ${b.hint}`;
      syncPaintTools();
    });
    sw.addEventListener('pointerenter', () => {
      hintLine.textContent = `${b.fullName} — ${b.hint}`;
    });
    swatchBtns.set(b.id, sw);
    paletteBar.appendChild(sw);
  }

  const presetStrip = document.createElement('div');
  presetStrip.className = 'preset-strip';
  const presetLbl = document.createElement('span');
  presetLbl.style.fontSize = '11px';
  presetLbl.style.color = 'var(--text-dim)';
  presetLbl.style.alignSelf = 'center';
  presetLbl.style.marginRight = '4px';
  presetLbl.textContent = 'Шаблоны:';
  presetStrip.appendChild(presetLbl);
  for (const p of LAYOUT_PRESETS) {
    const b = document.createElement('button');
    b.className = 'preset-chip';
    b.style.padding = '3px 9px';
    b.style.fontSize = '11px';
    b.textContent = p.label;
    b.addEventListener('click', async () => {
      const seed = Math.floor(Math.random() * 999999);
      const rgba = await generatePresetLayoutAsync(p.id, MAP_SIZE, seed);
      painter.setRGBA(rgba, true);
      activeProject = { ...activeProject, seed, isSample: false };
      dirtyLayout = true;
      syncUI();
      showToast(`Загружен шаблон «${p.label}». Нажмите «Сгенерировать».`);
    });
    presetStrip.appendChild(b);
  }

  const randBtn = document.createElement('button');
  randBtn.className = 'preset-chip';
  randBtn.style.padding = '3px 8px';
  randBtn.style.fontSize = '11px';
  randBtn.style.display = 'inline-flex';
  randBtn.style.alignItems = 'center';
  randBtn.style.gap = '4px';
  randBtn.append(icon('shuffle', 11), document.createTextNode('Случайный'));
  randBtn.addEventListener('click', async () => {
    const pick = LAYOUT_PRESETS[Math.floor(Math.random() * LAYOUT_PRESETS.length)];
    const seed = Math.floor(Math.random() * 999999);
    const rgba = await generatePresetLayoutAsync(pick.id, MAP_SIZE, seed);
    painter.setRGBA(rgba, true);
    activeProject = { ...activeProject, seed, isSample: false };
    dirtyLayout = true;
    syncUI();
  });
  presetStrip.appendChild(randBtn);

  paletteWrap.append(paletteBar, hintLine, presetStrip);
  paintPane.append(toolsRow, canvasWrap, paletteWrap);

  // ---- VIEW 2: 3D SCENE ----
  const threePane = document.createElement('section');
  threePane.className = 'view-pane three-pane';
  const threeMount = document.createElement('div');
  threeMount.className = 'three-mount';

  const emptyBadge = document.createElement('div');
  emptyBadge.className = 'viewer-empty-badge hidden';
  const eIcon = icon('mountain', 28);
  eIcon.style.color = 'var(--accent)';
  const eTitle = document.createElement('div');
  eTitle.style.fontWeight = '650';
  eTitle.textContent = 'Ландшафт ещё не создан';
  const eSub = document.createElement('div');
  eSub.style.fontSize = '12px';
  eSub.style.color = 'var(--text-muted)';
  eSub.textContent = 'Нарисуйте макет и нажмите «Сгенерировать» или выберите образец.';
  emptyBadge.append(eIcon, eTitle, eSub);

  const hudBottom = document.createElement('div');
  hudBottom.className = 'viewer-hud-bottom';

  const camPill = document.createElement('div');
  camPill.className = 'hud-pill';
  for (const [id, lbl] of [
    ['iso', 'Изометрия'],
    ['top', 'Сверху'],
    ['closeup', 'Крупно'],
    ['horizon', 'Горизонт'],
  ]) {
    const b = document.createElement('button');
    b.className = 'hud-btn';
    b.textContent = lbl;
    b.addEventListener('click', () => viewer?.setCameraPreset(id));
    camPill.appendChild(b);
  }
  const wireBtn = document.createElement('button');
  wireBtn.className = 'hud-btn';
  wireBtn.title = 'Сетка (Wireframe)';
  wireBtn.appendChild(icon('grid', 13));
  wireBtn.addEventListener('click', () => {
    if (!viewer) return;
    viewer.setWireframe(!viewer.wireframe);
    wireBtn.classList.toggle('active', viewer.wireframe);
  });

  const pauseBtn = document.createElement('button');
  pauseBtn.className = 'hud-btn';
  pauseBtn.title = 'Пауза / анимация воды';
  pauseBtn.appendChild(icon('pause', 13));
  pauseBtn.addEventListener('click', () => {
    if (!viewer) return;
    viewer.setPaused(!viewer.paused);
    pauseBtn.innerHTML = '';
    pauseBtn.appendChild(icon(viewer.paused ? 'play' : 'pause', 13));
  });
  camPill.append(wireBtn, pauseBtn);

  const telemetryPill = document.createElement('div');
  telemetryPill.className = 'telemetry-pill';
  telemetryPill.textContent = 'Готово';

  hudBottom.append(camPill, telemetryPill);
  threePane.append(threeMount, emptyBadge, hudBottom);

  // ---- VIEW 3: MAPS GALLERY ----
  const mapsPane = document.createElement('section');
  mapsPane.className = 'view-pane maps-pane';
  const mapsGrid = document.createElement('div');
  mapsGrid.className = 'maps-grid';
  mapsPane.appendChild(mapsGrid);

  // Progress Overlay
  const progressOverlay = document.createElement('div');
  progressOverlay.className = 'progress-overlay';
  const progressCard = document.createElement('div');
  progressCard.className = 'progress-card';
  const pHead = document.createElement('div');
  pHead.className = 'progress-head';
  const pSpin = icon('loader', 16, 'spin');
  pSpin.style.color = 'var(--accent)';
  const pTitle = document.createElement('span');
  pTitle.textContent = 'Построение 3D-ландшафта';
  pHead.append(pSpin, pTitle);
  const pTrack = document.createElement('div');
  pTrack.className = 'progress-track';
  const pFill = document.createElement('div');
  pFill.className = 'progress-fill';
  pTrack.appendChild(pFill);
  const pLabel = document.createElement('div');
  pLabel.className = 'progress-label';
  pLabel.textContent = 'Подготовка...';
  progressCard.append(pHead, pTrack, pLabel);
  progressOverlay.appendChild(progressCard);

  stage.append(paintPane, threePane, mapsPane, progressOverlay);
  center.append(topbar, stage);

  // ---- RIGHT INSPECTOR ----
  const inspector = createInspector({
    onTerrainChange: (patch) => {
      activeProject = {
        ...activeProject,
        terrain: { ...activeProject.terrain, ...patch },
      };
      viewer?.updateSettings(activeProject.terrain, activeProject.look);
      inspector.update(activeProject);
      if (!activeProject.isSample) persistProjectMetaDebounced();
    },
    onErosionChange: (patch) => {
      activeProject = {
        ...activeProject,
        erosion: { ...activeProject.erosion, ...patch },
      };
      inspector.update(activeProject);
    },
    onApplyErosion: () => reapplyErosion(),
    onRefuseFusionRebuild: () => runGeneration(),
    onLookChange: (patch) => {
      activeProject = {
        ...activeProject,
        look: { ...activeProject.look, ...patch },
      };
      viewer?.updateSettings(activeProject.terrain, activeProject.look);
      inspector.update(activeProject);
      if (!activeProject.isSample) persistProjectMetaDebounced();
    },
    onExport: (kind, res) => handleExport(kind, res),
  });

  shell.append(sidebar.el, center, inspector.el);
  root.appendChild(shell);

  // ---- Initialize Painter & 3D Viewer ----
  const painter = new LayoutPainter(paintCanvas, {
    size: MAP_SIZE,
    onChange: () => {
      dirtyLayout = true;
      syncUI();
      syncPaintTools();
    },
    onPickColor: (id) => {
      const b = BIOME_BY_ID[id];
      if (b) hintLine.textContent = `Выбран биом: ${b.fullName}`;
      syncPaintTools();
    },
  });

  painter.onCursorMove = (pos) => {
    if (!pos || painter.tool !== 'brush' || (viewMode !== 'paint' && viewMode !== 'split')) {
      brushCursor.style.display = 'none';
      return;
    }
    const pxDiameter = Math.max(6, painter.brushSize * pos.scale);
    brushCursor.style.display = 'block';
    brushCursor.style.width = `${pxDiameter}px`;
    brushCursor.style.height = `${pxDiameter}px`;
    brushCursor.style.left = `${pos.clientX}px`;
    brushCursor.style.top = `${pos.clientY}px`;
  };

  let probeText = '';
  let viewer = null;
  try {
    viewer = new TerrainViewer(threeMount, {
      onProbe: (p) => {
        if (!p) {
          probeText = '';
        } else {
          probeText = `${p.underwater ? 'глубина' : 'высота'} ${p.meters} м`;
        }
        syncTelemetry();
      },
    });
  } catch (err) {
    console.error('WebGL init failed:', err);
    const errBox = document.createElement('div');
    errBox.className = 'viewer-empty-badge';
    errBox.innerHTML = `<div style="font-weight:650">WebGL2 недоступен</div><div style="font-size:12px;color:var(--text-muted);max-width:280px">В этом браузере/окне не удалось создать WebGL2-контекст. Редактор макетов, вкладка «Карты» и экспорт продолжают работать.</div>`;
    threePane.appendChild(errBox);
  }

  // ---- Helper Functions ----
  let saveTimer = null;
  function persistProjectMetaDebounced() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => persistProject(false), 600);
  }

  async function persistProject(includeLayout = true) {
    const thumbUrl = painter.getThumbnailDataURL(96);
    activeProject = { ...activeProject, thumbUrl, updatedAt: Date.now() };
    await saveProjectRecord(activeProject, includeLayout ? painter.getRGBA() : null);
    savedProjects = await listSavedProjects();
    syncUI();
  }

  function setBusy(isBusy, progress = 0, label = '') {
    busy = isBusy;
    progressOverlay.classList.toggle('show', isBusy);
    pFill.style.width = `${Math.round(Math.max(0, Math.min(1, progress)) * 100)}%`;
    if (label) pLabel.textContent = label;
    genBtn.disabled = isBusy;
  }

  function syncTelemetry() {
    const m = terrainData?.metrics;
    const parts = [];
    if (m) {
      parts.push(`пик ${m.estimatedPeakMeters} м`);
      parts.push(`вода ${Math.round(m.waterCoverage * 100)}%`);
    }
    if (probeText) parts.push(probeText);
    else if (terrainData) parts.push(`${activeProject.terrain.meshRes || 256}² сетка`);
    telemetryPill.textContent = parts.join(' · ') || 'Ландшафт готов';
  }

  function syncPaintTools() {
    for (const [id, btn] of Object.entries(toolBtns)) {
      btn.classList.toggle('active', painter.tool === id);
    }
    for (const [id, btn] of swatchBtns) {
      btn.classList.toggle('active', painter.biomeId === id);
    }
    mirrorXBtn.classList.toggle('active', painter.mirrorX);
    mirrorYBtn.classList.toggle('active', painter.mirrorY);
    mirrorGuideX.classList.toggle('show', painter.mirrorX);
    mirrorGuideY.classList.toggle('show', painter.mirrorY);
    organicBtn.classList.toggle('active', painter.organicEdge);
    undoBtn.disabled = !painter.canUndo();
    redoBtn.disabled = !painter.canRedo();
  }

  function setViewMode(mode) {
    viewMode = mode;
    for (const [id, b] of Object.entries(modeBtns)) {
      b.classList.toggle('active', id === mode);
    }
    stage.classList.toggle('mode-split', mode === 'split');
    paintPane.classList.toggle('visible', mode === 'paint');
    threePane.classList.toggle('visible', mode === '3d');
    mapsPane.classList.toggle('visible', mode === 'maps');

    if (mode !== 'paint' && mode !== 'split') {
      brushCursor.style.display = 'none';
    }
    if (mode === '3d' || mode === 'split') {
      requestAnimationFrame(() => viewer?.resize());
    }
    if (mode === 'maps') {
      renderMapsGallery();
    }
  }

  function syncUI() {
    titleInput.value = activeProject.name;
    genBtn.classList.toggle('pulse', dirtyLayout && !busy);
    genBtn.innerHTML = '';
    genBtn.append(icon('sparkles', 14), document.createTextNode(dirtyLayout ? 'Обновить 3D' : 'Сгенерировать'));

    sidebar.update({
      activeProject,
      projects: savedProjects,
      hasFalKey,
      engineMode,
    });
    inspector.update(activeProject);
    emptyBadge.classList.toggle('hidden', Boolean(terrainData));
    syncTelemetry();
  }

  function renderMapsGallery() {
    mapsGrid.innerHTML = '';
    if (!terrainData) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.style.gridColumn = '1 / -1';
      hint.textContent = 'Сначала сгенерируйте ландшафт или откройте один из образцов.';
      mapsGrid.appendChild(hint);
      return;
    }

    const { width: w, height: h, maps } = terrainData;
    const layoutRGBA = painter.getRGBA();

    const defs = [
      { key: 'layout', title: 'Макет (Layout)', sub: 'Семантическая карта биомов', rgba: layoutRGBA },
      { key: 'satellite', title: 'Спутник (Satellite)', sub: 'Бестеневая текстура поверхности', rgba: maps.satelliteRGBA },
      { key: 'depth', title: 'Глубина (Depth)', sub: 'Макроформа ландшафта', rgba: maps.depthRGBA },
      { key: 'normal_input', title: 'Входные нормали', sub: 'Мелкий рельеф до FFT', rgba: maps.inputNormalRGBA },
      { key: 'water', title: 'Маска воды', sub: 'Океаны, озёра и реки', rgba: maps.waterMaskRGBA },
      { key: 'fused', title: 'Сплав высот FFT', sub: 'Frankot–Chellappa интеграция', rgba: maps.fusedHeightRGBA },
      { key: 'normal_final', title: 'Итоговые нормали', sub: 'После эрозии', rgba: maps.finalNormalRGBA },
      { key: 'wear', title: 'Износ (Wear)', sub: 'Размытые водой желоба', rgba: maps.wearRGBA },
      { key: 'deposit', title: 'Наносы (Deposit)', sub: 'Седимент в долинах', rgba: maps.depositRGBA },
      { key: 'flow', title: 'Поток (Flow)', sub: 'Дендритная сеть русел', rgba: maps.flowRGBA },
      { key: 'ao', title: 'Затенение (AO)', sub: 'Horizon ambient occlusion', rgba: maps.aoRGBA },
    ];

    for (const d of defs) {
      const card = document.createElement('div');
      card.className = 'map-card';

      const imgWrap = document.createElement('div');
      imgWrap.className = 'map-card-img-wrap';
      const cv = rgbaToCanvas(d.rgba, w, h);
      imgWrap.appendChild(cv);
      imgWrap.addEventListener('click', () =>
        openMapLightbox({
          title: d.title,
          subtitle: d.sub,
          rgba: d.rgba,
          w,
          h,
          slug: `${activeProject.name}_${d.key}`,
        })
      );

      const foot = document.createElement('div');
      foot.className = 'map-card-foot';
      const meta = document.createElement('div');
      meta.className = 'map-card-meta';
      const t = document.createElement('div');
      t.className = 'map-card-title';
      t.textContent = d.title;
      const s = document.createElement('div');
      s.className = 'map-card-sub';
      s.textContent = d.sub;
      meta.append(t, s);

      const dlBtn = document.createElement('button');
      dlBtn.className = 'icon-btn';
      dlBtn.title = 'Скачать PNG';
      dlBtn.appendChild(icon('download', 14));
      dlBtn.addEventListener('click', async () => {
        const blob = await rgbaToPngBlob(d.rgba, w, h);
        downloadBlob(blob, `${safeFileSlug(activeProject.name)}_${d.key}.png`);
      });

      foot.append(meta, dlBtn);
      card.append(imgWrap, foot);
      mapsGrid.appendChild(card);
    }
  }

  async function runGeneration({ autoSave = true, switchTo3D = true } = {}) {
    if (busy) return;
    const layoutRGBA = painter.getRGBA();
    const useFal = engineMode === 'fal' && Boolean(getFalKey());

    try {
      let externalMaps = null;
      if (useFal) {
        setBusy(true, 0.04, 'Подключение к Nano Banana 3 (fal.ai)...');
        externalMaps = await generateWithNanoBanana3({
          apiKey: getFalKey(),
          layoutRGBA,
          size: MAP_SIZE,
          resolution: getFalResolution(),
          onProgress: (p) => setBusy(true, p.progress * 0.65, p.label),
        });
      } else {
        setBusy(true, 0.06, 'Запуск локального синтеза...');
      }

      const result = await runTerrainPipeline(
        {
          layoutRGBA,
          externalMaps,
          width: MAP_SIZE,
          height: MAP_SIZE,
          seed: activeProject.seed,
          terrain: activeProject.terrain,
          erosion: activeProject.erosion,
        },
        (p) => {
          const base = useFal ? 0.65 : 0.05;
          const span = useFal ? 0.35 : 0.95;
          setBusy(true, base + p.progress * span, p.label);
        }
      );

      terrainData = result;
      activeProject = {
        ...activeProject,
        source: useFal ? 'fal' : 'local',
        metrics: result.metrics,
      };
      dirtyLayout = false;

      viewer?.setTerrainData(terrainData, activeProject.terrain, activeProject.look);
      if (autoSave && !activeProject.isSample) {
        await persistProject(true);
      }

      if (viewMode === 'maps') renderMapsGallery();
      else if (switchTo3D && viewMode === 'paint') setViewMode('3d');

      syncUI();
      setBusy(false);
    } catch (err) {
      setBusy(false);
      console.error(err);
      showToast(err?.message || 'Ошибка генерации террейна.', 'error', 5000);
    }
  }

  async function reapplyErosion() {
    if (!terrainData || busy) return;
    try {
      setBusy(true, 0.2, 'Пересчёт эрозии...');
      const res = await runReErode(
        {
          width: terrainData.width,
          height: terrainData.height,
          seed: activeProject.seed,
          fusedRaw: terrainData.fusedRaw,
          waterMask: terrainData.waterMask,
          terrain: activeProject.terrain,
          erosion: activeProject.erosion,
        },
        (p) => setBusy(true, p.progress, p.label)
      );
      terrainData = {
        ...terrainData,
        heightField: res.heightField,
        wear: res.wear,
        deposit: res.deposit,
        flow: res.flow,
        ao: res.ao,
        maps: {
          ...terrainData.maps,
          ...res.maps,
        },
        metrics: res.metrics,
      };
      activeProject = { ...activeProject, metrics: res.metrics };
      viewer?.updateErosionMaps(res, activeProject.terrain, activeProject.look);
      if (viewMode === 'maps') renderMapsGallery();
      syncUI();
      setBusy(false);
      showToast(`Эрозия применена (${res.metrics.elapsedMs} мс).`, 'ok');
    } catch (err) {
      setBusy(false);
      showToast(err?.message || 'Не удалось применить эрозию.', 'error');
    }
  }

  async function openSample(sample) {
    if (busy) return;
    activeProject = createProjectRecord({
      ...sample,
      name: sample.title,
      isSample: true,
      sampleId: sample.id,
    });
    const layout = await generatePresetLayoutAsync(sample.id, MAP_SIZE, sample.seed);
    painter.setRGBA(layout, false);
    dirtyLayout = false;
    syncPaintTools();
    syncUI();
    await runGeneration({ autoSave: false, switchTo3D: true });
    viewer?.setCameraPreset('iso');
  }

  async function createBlankProject() {
    if (busy) return;
    const count = savedProjects.length + 1;
    activeProject = createProjectRecord({
      name: `Ландшафт ${count}`,
      isSample: false,
    });
    const layout = await generatePresetLayoutAsync('archipelago', MAP_SIZE, activeProject.seed);
    painter.setRGBA(layout, false);
    terrainData = null;
    dirtyLayout = true;
    setViewMode('paint');
    syncPaintTools();
    syncUI();
    showToast('Новый проект создан. Отредактируйте макет и нажмите «Сгенерировать».');
  }

  async function openSavedProject(projectId) {
    if (busy) return;
    const found = savedProjects.find((p) => p.id === projectId);
    if (!found) return;
    const layout = await loadProjectLayout(projectId);
    activeProject = { ...found };
    if (layout) {
      painter.setRGBA(layout, false);
    }
    dirtyLayout = false;
    syncPaintTools();
    syncUI();
    await runGeneration({ autoSave: false, switchTo3D: true });
  }

  async function removeSavedProject(projectId) {
    await deleteProjectRecord(projectId);
    savedProjects = await listSavedProjects();
    if (activeProject.id === projectId) {
      await openSample(SAMPLE_DEFS[0]);
    } else {
      syncUI();
    }
    showToast('Проект удалён.');
  }

  async function handleExport(kind, heightRes = 2048) {
    if (kind === 'screenshot') {
      if (!terrainData || !viewer) {
        showToast(!viewer ? 'WebGL2 недоступен для скриншота.' : 'Сначала откройте образец или сгенерируйте террейн.', 'error');
        return;
      }
      const url = viewer.captureScreenshotDataURL();
      downloadDataURL(url, `${safeFileSlug(activeProject.name)}_3d.png`);
      showToast('Скриншот сохранён.', 'ok');
      return;
    }

    if (!terrainData) {
      showToast('Нет данных для экспорта — сначала сгенерируйте ландшафт.', 'error');
      return;
    }

    const slug = safeFileSlug(activeProject.name);
    const { width: w, height: h, heightField, maps } = terrainData;

    try {
      if (kind === 'height_png16' || kind === 'height_r16') {
        setBusy(true, 0.35, `Генерация карты высот ${heightRes}×${heightRes}...`);
        const u16 = await upscaleHeightAsync({
          height: heightField,
          normalRGBA: maps.finalNormalRGBA,
          srcW: w,
          srcH: h,
          dstSize: heightRes,
          detailStrength: 0.015,
          seed: activeProject.seed,
        });
        setBusy(true, 0.8, 'Кодирование файла...');
        if (kind === 'height_png16') {
          const bytes = encodeGray16PNG(u16, heightRes, heightRes);
          downloadBlob(new Blob([bytes], { type: 'image/png' }), `${slug}_height_${heightRes}_16bit.png`);
        } else {
          const bytes = encodeRawR16(u16);
          downloadBlob(new Blob([bytes], { type: 'application/octet-stream' }), `${slug}_height_${heightRes}.r16`);
        }
        setBusy(false);
        showToast(`Экспортировано: ${heightRes}×${heightRes}.`, 'ok');
        return;
      }

      if (kind === 'glb') {
        setBusy(true, 0.4, 'Экспорт 3D-меша GLB...');
        const blob = await exportTerrainGLB({
          heightField,
          maps,
          width: w,
          height: h,
          heightScale: activeProject.terrain.heightScale,
          exportRes: Math.min(256, activeProject.terrain.meshRes || 256),
        });
        downloadBlob(blob, `${slug}.glb`);
        setBusy(false);
        showToast('GLB-модель экспортирована.', 'ok');
        return;
      }

      if (kind === 'zip') {
        setBusy(true, 0.35, 'Упаковка всех карт в ZIP...');
        const blob = await buildExportBundleZip({
          project: activeProject,
          layoutRGBA: painter.getRGBA(),
          terrainData,
          heightRes,
        });
        downloadBlob(blob, `${slug}_bundle.zip`);
        setBusy(false);
        showToast('ZIP-архив готов.', 'ok');
        return;
      }

      if (kind.startsWith('map_')) {
        const key = kind.slice(4);
        const mapLookup = {
          satellite: maps.satelliteRGBA,
          normal: maps.finalNormalRGBA,
          water: maps.waterMaskRGBA,
          wear: maps.wearRGBA,
          deposit: maps.depositRGBA,
          flow: maps.flowRGBA,
          ao: maps.aoRGBA,
          layout: painter.getRGBA(),
        };
        const rgba = mapLookup[key];
        if (!rgba) return;
        const blob = await rgbaToPngBlob(rgba, w, h);
        downloadBlob(blob, `${slug}_${key}.png`);
        showToast(`Карта ${key} сохранена.`, 'ok');
      }
    } catch (err) {
      setBusy(false);
      console.error(err);
      showToast(`Ошибка экспорта: ${err?.message || err}`, 'error', 4500);
    }
  }

  // ---- Keyboard shortcuts ----
  const onKeyDown = (e) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) painter.redo();
      else painter.undo();
      return;
    }
    if (e.key === '[') {
      const next = Math.max(6, painter.brushSize - 8);
      painter.setBrushSize(next);
      brushSlider.value = String(next);
      brushVal.textContent = String(next);
    } else if (e.key === ']') {
      const next = Math.min(180, painter.brushSize + 8);
      painter.setBrushSize(next);
      brushSlider.value = String(next);
      brushVal.textContent = String(next);
    } else if (e.key.toLowerCase() === 'g') {
      runGeneration();
    } else if (e.key.toLowerCase() === 'r') {
      viewer?.setCameraPreset('iso');
    } else if (e.key === ' ') {
      if (viewMode === '3d' || viewMode === 'split') {
        e.preventDefault();
        if (!viewer) return;
        viewer.setPaused(!viewer.paused);
        pauseBtn.innerHTML = '';
        pauseBtn.appendChild(icon(viewer.paused ? 'play' : 'pause', 13));
      }
    } else {
      const matched = BIOMES.find((b) => b.key === e.key);
      if (matched) {
        painter.setBiome(matched.id);
        painter.setTool('brush');
        hintLine.textContent = `${matched.fullName} — ${matched.hint}`;
        syncPaintTools();
      }
    }
  };
  window.addEventListener('keydown', onKeyDown);

  // ---- Boot (never block 3D sample load on IndexedDB in restricted iframes) ----
  setViewMode('3d');
  syncPaintTools();
  (async () => {
    await openSample(SAMPLE_DEFS[0]);
    try {
      const list = await Promise.race([
        listSavedProjects(),
        new Promise((resolve) => setTimeout(() => resolve([]), 1200)),
      ]);
      savedProjects = list;
      syncUI();
    } catch {
      savedProjects = [];
    }
  })();

  // Clean unmount hook if needed
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    brushCursor.remove();
    painter.dispose();
    viewer?.dispose();
  };
}
