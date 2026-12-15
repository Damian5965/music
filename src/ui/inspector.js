import { icon } from '../core/icons.js';
import { TERRAIN_SCALE_PRESETS, LIGHTING_PRESETS } from '../core/presets.js';

function makeSlider({ label, min, max, step, value, format, onInput }) {
  const row = document.createElement('div');
  row.className = 'slider-row';

  const head = document.createElement('div');
  head.className = 'slider-head';
  const lbl = document.createElement('span');
  lbl.className = 'slider-label';
  lbl.textContent = label;
  const val = document.createElement('span');
  val.className = 'slider-val';
  val.textContent = format(value);
  head.append(lbl, val);

  const input = document.createElement('input');
  input.type = 'range';
  input.min = min;
  input.max = max;
  input.step = step;
  input.value = value;
  input.addEventListener('input', () => {
    const num = Number(input.value);
    val.textContent = format(num);
    onInput(num);
  });

  row.append(head, input);

  return {
    el: row,
    setValue(v) {
      input.value = v;
      val.textContent = format(v);
    },
  };
}

function makeToggle({ label, checked, onChange }) {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'toggle-row';
  const span = document.createElement('span');
  span.textContent = label;
  const sw = document.createElement('span');
  sw.className = `switch ${checked ? 'on' : ''}`;
  row.append(span, sw);
  let state = checked;
  row.addEventListener('click', () => {
    state = !state;
    sw.classList.toggle('on', state);
    onChange(state);
  });
  return {
    el: row,
    setChecked(v) {
      state = Boolean(v);
      sw.classList.toggle('on', state);
    },
  };
}

export function createInspector({
  onTerrainChange,
  onErosionChange,
  onApplyErosion,
  onLookChange,
  onRefuseFusionRebuild,
  onExport,
}) {
  const el = document.createElement('aside');
  el.className = 'inspector';

  const tabs = document.createElement('div');
  tabs.className = 'inspector-tabs';
  const tabDefs = [
    { id: 'terrain', label: 'Рельеф', icon: 'mountain' },
    { id: 'erosion', label: 'Эрозия', icon: 'droplets' },
    { id: 'look', label: 'Свет', icon: 'sun' },
    { id: 'export', label: 'Экспорт', icon: 'download' },
  ];

  const scroll = document.createElement('div');
  scroll.className = 'inspector-scroll';

  const panes = {};
  const tabBtns = {};
  let activeTab = 'terrain';

  const setTab = (id) => {
    activeTab = id;
    for (const def of tabDefs) {
      tabBtns[def.id].classList.toggle('active', def.id === id);
      panes[def.id].style.display = def.id === id ? 'flex' : 'none';
    }
  };

  for (const def of tabDefs) {
    const btn = document.createElement('button');
    btn.className = 'insp-tab';
    btn.append(icon(def.icon, 15), document.createTextNode(def.label));
    btn.addEventListener('click', () => setTab(def.id));
    tabBtns[def.id] = btn;
    tabs.appendChild(btn);

    const pane = document.createElement('div');
    pane.style.display = 'none';
    pane.style.flexDirection = 'column';
    pane.style.gap = '15px';
    panes[def.id] = pane;
    scroll.appendChild(pane);
  }

  // ---- TAB 1: TERRAIN ----
  const tPresetsSec = document.createElement('div');
  tPresetsSec.className = 'insp-section';
  tPresetsSec.innerHTML = `<div class="insp-title">Масштаб ландшафта</div>`;
  const tPresetGrid = document.createElement('div');
  tPresetGrid.className = 'chip-grid cols-4';
  for (const p of TERRAIN_SCALE_PRESETS) {
    const b = document.createElement('button');
    b.className = 'preset-chip';
    b.textContent = p.label;
    b.addEventListener('click', () => {
      onTerrainChange({
        heightScale: p.heightScale,
        normalStrength: p.normalStrength,
        fusionWeight: p.fusionWeight,
      });
    });
    tPresetGrid.appendChild(b);
  }
  tPresetsSec.appendChild(tPresetGrid);

  const tSlidersSec = document.createElement('div');
  tSlidersSec.className = 'insp-section';
  tSlidersSec.innerHTML = `<div class="insp-title">Геометрия и сплав высот</div>`;

  const sHeight = makeSlider({
    label: 'Высота гор',
    min: 0.1,
    max: 0.85,
    step: 0.01,
    value: 0.42,
    format: (v) => `${Math.round(v * 6200)} м`,
    onInput: (v) => onTerrainChange({ heightScale: v }),
  });
  const sWater = makeSlider({
    label: 'Уровень воды',
    min: -0.25,
    max: 0.35,
    step: 0.005,
    value: 0.02,
    format: (v) => `${v >= 0 ? '+' : ''}${Math.round(v * 100)}%`,
    onInput: (v) => onTerrainChange({ waterLevel: v }),
  });
  const sNormal = makeSlider({
    label: 'Детализация нормалей',
    min: 0.2,
    max: 2.2,
    step: 0.05,
    value: 1.15,
    format: (v) => `${v.toFixed(2)}×`,
    onInput: (v) => onTerrainChange({ normalStrength: v }),
  });
  const sFusion = makeSlider({
    label: 'Баланс FFT (depth/normal)',
    min: 0.05,
    max: 0.8,
    step: 0.02,
    value: 0.34,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onTerrainChange({ fusionWeight: v }),
  });

  const rebuildFusionBtn = document.createElement('button');
  rebuildFusionBtn.className = 'btn-secondary full';
  rebuildFusionBtn.append(icon('refresh', 13), document.createTextNode('Пересобрать FFT-слияние'));
  rebuildFusionBtn.addEventListener('click', onRefuseFusionRebuild);

  tSlidersSec.append(sHeight.el, sWater.el, sNormal.el, sFusion.el, rebuildFusionBtn);

  const tMeshSec = document.createElement('div');
  tMeshSec.className = 'insp-section';
  tMeshSec.innerHTML = `<div class="insp-title">Сетка и подача</div>`;
  const meshGrid = document.createElement('div');
  meshGrid.className = 'chip-grid cols-4';
  const meshBtns = new Map();
  for (const r of [128, 256, 384, 512]) {
    const b = document.createElement('button');
    b.className = 'preset-chip mono';
    b.textContent = `${r}`;
    b.addEventListener('click', () => onTerrainChange({ meshRes: r }));
    meshBtns.set(r, b);
    meshGrid.appendChild(b);
  }
  const tgSkirt = makeToggle({
    label: 'Срез диорамы (бока)',
    checked: true,
    onChange: (v) => onTerrainChange({ skirtEnabled: v }),
  });
  const tgInfWater = makeToggle({
    label: 'Океан до горизонта',
    checked: false,
    onChange: (v) => onTerrainChange({ infiniteWater: v }),
  });
  tMeshSec.append(meshGrid, tgSkirt.el, tgInfWater.el);

  const tStatsSec = document.createElement('div');
  tStatsSec.className = 'insp-section';
  tStatsSec.innerHTML = `<div class="insp-title">Метрики рельефа</div>`;
  const statGrid = document.createElement('div');
  statGrid.className = 'stat-grid';
  const statPeak = makeStatBox('Макс. пик', '—');
  const statWater = makeStatBox('Вода', '—');
  const statTime = makeStatBox('Пайплайн', '—');
  const statPolys = makeStatBox('Треугольников', '—');
  statGrid.append(statPeak.el, statWater.el, statTime.el, statPolys.el);
  tStatsSec.appendChild(statGrid);

  panes.terrain.append(tPresetsSec, tSlidersSec, tMeshSec, tStatsSec);

  // ---- TAB 2: EROSION ----
  const eSec = document.createElement('div');
  eSec.className = 'insp-section';
  eSec.innerHTML = `<div class="insp-title">Гидравлическая эрозия</div>`;
  const sDrop = makeSlider({
    label: 'Количество капель',
    min: 0,
    max: 80000,
    step: 2000,
    value: 38000,
    format: (v) => `${Math.round(v / 1000)}k`,
    onInput: (v) => onErosionChange({ droplets: v }),
  });
  const sErode = makeSlider({
    label: 'Сила размытия',
    min: 0,
    max: 1,
    step: 0.02,
    value: 0.32,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onErosionChange({ erosionStrength: v }),
  });
  const sDep = makeSlider({
    label: 'Осаждение наносов',
    min: 0,
    max: 1,
    step: 0.02,
    value: 0.28,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onErosionChange({ depositStrength: v }),
  });
  eSec.append(sDrop.el, sErode.el, sDep.el);

  const eThermSec = document.createElement('div');
  eThermSec.className = 'insp-section';
  eThermSec.innerHTML = `<div class="insp-title">Термическая эрозия и AO</div>`;
  const sTherm = makeSlider({
    label: 'Циклы осыпания',
    min: 0,
    max: 32,
    step: 1,
    value: 12,
    format: (v) => `${v}`,
    onInput: (v) => onErosionChange({ thermalCycles: v }),
  });
  const sTalus = makeSlider({
    label: 'Угол осыпи',
    min: 0.004,
    max: 0.036,
    step: 0.001,
    value: 0.014,
    format: (v) => `${(v * 1000).toFixed(1)}`,
    onInput: (v) => onErosionChange({ talusAngle: v }),
  });
  const sAo = makeSlider({
    label: 'Сила затенения AO',
    min: 0.1,
    max: 1.4,
    step: 0.05,
    value: 0.78,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onErosionChange({ aoStrength: v }),
  });
  const applyErodeBtn = document.createElement('button');
  applyErodeBtn.className = 'btn-primary';
  applyErodeBtn.style.width = '100%';
  applyErodeBtn.style.justifyContent = 'center';
  applyErodeBtn.append(icon('droplets', 14), document.createTextNode('Применить эрозию заново'));
  applyErodeBtn.addEventListener('click', onApplyErosion);

  eThermSec.append(sTherm.el, sTalus.el, sAo.el, applyErodeBtn);

  const eNote = document.createElement('div');
  eNote.className = 'modal-note';
  eNote.textContent =
    'Параметры эрозии пересчитывают русла рек, карты износа (wear), наносов (deposit), потока (flow) и horizon AO без повторной генерации спутника.';
  panes.erosion.append(eSec, eThermSec, eNote);

  // ---- TAB 3: LOOK / LIGHTING ----
  const lPresetsSec = document.createElement('div');
  lPresetsSec.className = 'insp-section';
  lPresetsSec.innerHTML = `<div class="insp-title">Атмосфера и солнце</div>`;
  const lPresetGrid = document.createElement('div');
  lPresetGrid.className = 'chip-grid cols-3';
  const lPresetBtns = new Map();
  for (const p of LIGHTING_PRESETS) {
    const b = document.createElement('button');
    b.className = 'preset-chip';
    b.textContent = p.label;
    b.addEventListener('click', () => {
      onLookChange({
        skyPreset: p.id,
        sunAzimuth: p.sunAzimuth,
        sunElevation: p.sunElevation,
        exposure: p.exposure,
        haze: p.haze,
      });
    });
    lPresetBtns.set(p.id, b);
    lPresetGrid.appendChild(b);
  }
  const sAz = makeSlider({
    label: 'Азимут солнца',
    min: 0,
    max: 360,
    step: 1,
    value: 132,
    format: (v) => `${v}°`,
    onInput: (v) => onLookChange({ sunAzimuth: v }),
  });
  const sEl = makeSlider({
    label: 'Высота солнца',
    min: 6,
    max: 85,
    step: 1,
    value: 28,
    format: (v) => `${v}°`,
    onInput: (v) => onLookChange({ sunElevation: v }),
  });
  const sExp = makeSlider({
    label: 'Экспозиция',
    min: 0.65,
    max: 1.65,
    step: 0.02,
    value: 1.08,
    format: (v) => `${v.toFixed(2)}`,
    onInput: (v) => onLookChange({ exposure: v }),
  });
  const sHaze = makeSlider({
    label: 'Дымка горизонта',
    min: 0,
    max: 1,
    step: 0.02,
    value: 0.32,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ haze: v }),
  });
  lPresetsSec.append(lPresetGrid, sAz.el, sEl.el, sExp.el, sHaze.el);

  const lMatSec = document.createElement('div');
  lMatSec.className = 'insp-section';
  lMatSec.innerHTML = `<div class="insp-title">PBR-материалы</div>`;
  const sTint = makeSlider({
    label: 'Цвет спутника',
    min: 0,
    max: 1,
    step: 0.02,
    value: 0.74,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ satelliteTint: v }),
  });
  const sSlope = makeSlider({
    label: 'Скалы на склонах',
    min: 0.15,
    max: 0.95,
    step: 0.02,
    value: 0.56,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ rockSlope: v }),
  });
  const sSnow = makeSlider({
    label: 'Линия снега',
    min: 0.25,
    max: 1.05,
    step: 0.02,
    value: 0.72,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ snowLevel: v }),
  });
  lMatSec.append(sTint.el, sSlope.el, sSnow.el);

  const lWaterSec = document.createElement('div');
  lWaterSec.className = 'insp-section';
  lWaterSec.innerHTML = `<div class="insp-title">Вода</div>`;
  const sClarity = makeSlider({
    label: 'Прозрачность',
    min: 0.1,
    max: 1,
    step: 0.02,
    value: 0.68,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ waterClarity: v }),
  });
  const sWaves = makeSlider({
    label: 'Высота волн',
    min: 0,
    max: 1.2,
    step: 0.04,
    value: 0.45,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ waveHeight: v }),
  });
  const sFoam = makeSlider({
    label: 'Пена у берега',
    min: 0,
    max: 1.2,
    step: 0.04,
    value: 0.58,
    format: (v) => `${Math.round(v * 100)}%`,
    onInput: (v) => onLookChange({ foamAmount: v }),
  });
  lWaterSec.append(sClarity.el, sWaves.el, sFoam.el);

  panes.look.append(lPresetsSec, lMatSec, lWaterSec);

  // ---- TAB 4: EXPORT ----
  const exResSec = document.createElement('div');
  exResSec.className = 'insp-section';
  exResSec.innerHTML = `<div class="insp-title">Разрешение карты высот</div>`;
  const resSelect = document.createElement('select');
  resSelect.className = 'field-select mono';
  for (const r of [
    { val: 512, label: '512 × 512 px' },
    { val: 1024, label: '1024 × 1024 px (1K)' },
    { val: 2048, label: '2048 × 2048 px (2K)' },
    { val: 4096, label: '4096 × 4096 px (4K)' },
    { val: 8192, label: '8192 × 8192 px (8K + рельеф)' },
  ]) {
    const opt = document.createElement('option');
    opt.value = String(r.val);
    opt.textContent = r.label;
    if (r.val === 2048) opt.selected = true;
    resSelect.appendChild(opt);
  }
  exResSec.appendChild(resSelect);

  const exMainSec = document.createElement('div');
  exMainSec.className = 'insp-section';
  exMainSec.innerHTML = `<div class="insp-title">Основные форматы</div>`;

  const makeExCard = (title, sub, btnLabel, iconName, kind) => {
    const card = document.createElement('div');
    card.className = 'export-card';
    const info = document.createElement('div');
    info.className = 'export-card-info';
    const t = document.createElement('div');
    t.className = 'export-card-title';
    t.textContent = title;
    const s = document.createElement('div');
    s.className = 'export-card-sub';
    s.textContent = sub;
    info.append(t, s);
    const btn = document.createElement('button');
    btn.className = 'btn-secondary';
    btn.append(icon(iconName, 13), document.createTextNode(btnLabel));
    btn.addEventListener('click', () => onExport(kind, Number(resSelect.value)));
    card.append(info, btn);
    return card;
  };

  exMainSec.append(
    makeExCard('Heightmap 16-bit', 'PNG (до 8K, микрорельеф)', 'PNG', 'download', 'height_png16'),
    makeExCard('Heightmap RAW', '.r16 для Unreal / Unity', 'R16', 'download', 'height_r16'),
    makeExCard('3D-модель GLB', 'Меш + спутник + нормали', 'GLB', 'box', 'glb'),
    makeExCard('Полный архив ZIP', 'Все карты + metadata.json', 'ZIP', 'archive', 'zip'),
    makeExCard('Скриншот сцены', 'Текущий ракурс 3D-камеры', 'PNG', 'camera', 'screenshot')
  );

  const exMapsSec = document.createElement('div');
  exMapsSec.className = 'insp-section';
  exMapsSec.innerHTML = `<div class="insp-title">Отдельные карты</div>`;
  const mapBtnGrid = document.createElement('div');
  mapBtnGrid.className = 'chip-grid';
  for (const [kind, label] of [
    ['satellite', 'Спутник'],
    ['normal', 'Нормали'],
    ['water', 'Маска воды'],
    ['wear', 'Износ'],
    ['deposit', 'Наносы'],
    ['flow', 'Поток'],
    ['ao', 'AO'],
    ['layout', 'Макет'],
  ]) {
    const b = document.createElement('button');
    b.className = 'btn-secondary';
    b.style.justifyContent = 'center';
    b.textContent = label;
    b.addEventListener('click', () => onExport(`map_${kind}`, Number(resSelect.value)));
    mapBtnGrid.appendChild(b);
  }
  exMapsSec.appendChild(mapBtnGrid);

  panes.export.append(exResSec, exMainSec, exMapsSec);

  setTab('terrain');
  el.append(tabs, scroll);

  function update(project) {
    if (!project) return;
    const { terrain, erosion, look, metrics } = project;
    sHeight.setValue(terrain.heightScale);
    sWater.setValue(terrain.waterLevel);
    sNormal.setValue(terrain.normalStrength);
    sFusion.setValue(terrain.fusionWeight);
    tgSkirt.setChecked(terrain.skirtEnabled);
    tgInfWater.setChecked(terrain.infiniteWater);
    for (const [r, btn] of meshBtns) {
      btn.classList.toggle('active', r === (terrain.meshRes || 256));
    }

    sDrop.setValue(erosion.droplets);
    sErode.setValue(erosion.erosionStrength);
    sDep.setValue(erosion.depositStrength);
    sTherm.setValue(erosion.thermalCycles);
    sTalus.setValue(erosion.talusAngle);
    sAo.setValue(erosion.aoStrength);

    sAz.setValue(look.sunAzimuth);
    sEl.setValue(look.sunElevation);
    sExp.setValue(look.exposure);
    sHaze.setValue(look.haze);
    sTint.setValue(look.satelliteTint);
    sSlope.setValue(look.rockSlope);
    sSnow.setValue(look.snowLevel);
    sClarity.setValue(look.waterClarity);
    sWaves.setValue(look.waveHeight);
    sFoam.setValue(look.foamAmount);
    for (const [id, btn] of lPresetBtns) {
      btn.classList.toggle('active', id === look.skyPreset);
    }

    if (metrics) {
      statPeak.set(`${metrics.estimatedPeakMeters} м`);
      statWater.set(`${Math.round(metrics.waterCoverage * 100)}%`);
      statTime.set(`${metrics.elapsedMs} мс`);
    } else {
      statPeak.set('—');
      statWater.set('—');
      statTime.set('—');
    }
    const res = terrain.meshRes || 256;
    statPolys.set(`${Math.round((res * res * 2) / 1000)}k`);
  }

  return { el, update, setTab };
}

function makeStatBox(label, value) {
  const el = document.createElement('div');
  el.className = 'stat-box';
  const l = document.createElement('span');
  l.className = 'stat-label';
  l.textContent = label;
  const v = document.createElement('span');
  v.className = 'stat-value';
  v.textContent = value;
  el.append(l, v);
  return {
    el,
    set(txt) {
      v.textContent = txt;
    },
  };
}
