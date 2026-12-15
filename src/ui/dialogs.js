import { icon } from '../core/icons.js';
import { getFalKey, setFalKey, getEngineMode, setEngineMode, getFalResolution, setFalResolution } from '../storage/db.js';
import { rgbaToCanvas, rgbaToPngBlob, downloadBlob, safeFileSlug } from '../export/helpers.js';

let toastWrap = null;

export function showToast(message, kind = 'info', duration = 3200) {
  if (!toastWrap) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-container';
    document.body.appendChild(toastWrap);
  }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = message;
  toastWrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.2s';
    setTimeout(() => el.remove(), 220);
  }, duration);
}

function createModal({ title, bodyEl, footerButtons = [], boxClass = '' }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const box = document.createElement('div');
  box.className = `modal-box ${boxClass}`.trim();

  const head = document.createElement('div');
  head.className = 'modal-head';
  const hTitle = document.createElement('div');
  hTitle.className = 'modal-title';
  hTitle.textContent = title;
  const closeBtn = document.createElement('button');
  closeBtn.className = 'icon-btn';
  closeBtn.appendChild(icon('x', 16));
  head.append(hTitle, closeBtn);

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.appendChild(bodyEl);

  const close = () => {
    backdrop.remove();
    window.removeEventListener('keydown', onEsc);
  };
  const onEsc = (e) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onEsc);
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  box.append(head, body);

  if (footerButtons.length) {
    const foot = document.createElement('div');
    foot.className = 'modal-foot';
    for (const def of footerButtons) {
      const btn = document.createElement('button');
      btn.className = def.primary ? 'btn-primary' : 'btn-secondary';
      btn.textContent = def.label;
      btn.addEventListener('click', () => {
        const res = def.onClick?.();
        if (res !== false) close();
      });
      foot.appendChild(btn);
    }
    box.appendChild(foot);
  }

  backdrop.appendChild(box);
  document.body.appendChild(backdrop);
  return { close };
}

export function openEngineDialog({ onSave }) {
  const currentKey = getFalKey();
  let mode = getEngineMode();
  let res = getFalResolution();

  const body = document.createElement('div');
  body.style.display = 'flex';
  body.style.flexDirection = 'column';
  body.style.gap = '12px';

  const modeLabel = document.createElement('div');
  modeLabel.className = 'insp-title';
  modeLabel.textContent = 'Режим генерации карт';

  const modeGrid = document.createElement('div');
  modeGrid.className = 'chip-grid';

  const btnLocal = document.createElement('button');
  btnLocal.className = `preset-chip ${mode === 'local' ? 'active' : ''}`;
  btnLocal.textContent = 'Локальный движок';

  const btnFal = document.createElement('button');
  btnFal.className = `preset-chip ${mode === 'fal' ? 'active' : ''}`;
  btnFal.textContent = 'Nano Banana 3 (fal.ai)';

  const syncMode = () => {
    btnLocal.classList.toggle('active', mode === 'local');
    btnFal.classList.toggle('active', mode === 'fal');
    falWrap.style.opacity = mode === 'fal' ? '1' : '0.68';
  };
  btnLocal.addEventListener('click', () => {
    mode = 'local';
    syncMode();
  });
  btnFal.addEventListener('click', () => {
    mode = 'fal';
    syncMode();
  });
  modeGrid.append(btnLocal, btnFal);

  const note = document.createElement('div');
  note.className = 'modal-note';
  note.innerHTML =
    '<strong>Локальный движок</strong> работает мгновенно и бесплатно прямо в браузере без ключей. ' +
    'При выборе <strong>Nano Banana 3 (fal.ai)</strong> вызываются <code>google/nano-banana-3/edit</code> и ' +
    '<code>google/nano-banana-3/dense-perception</code> (глубина, нормали, маска воды). Ключ хранится только в <code>localStorage</code>.';

  const falWrap = document.createElement('div');
  falWrap.style.display = 'flex';
  falWrap.style.flexDirection = 'column';
  falWrap.style.gap = '8px';

  const keyLabel = document.createElement('label');
  keyLabel.className = 'insp-title';
  keyLabel.textContent = 'API-ключ fal.ai';

  const keyInput = document.createElement('input');
  keyInput.type = 'password';
  keyInput.className = 'field-input mono';
  keyInput.placeholder = 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx:xxxxxxxx';
  keyInput.value = currentKey;

  const resLabel = document.createElement('label');
  resLabel.className = 'insp-title';
  resLabel.textContent = 'Разрешение Nano Banana 3';

  const resGrid = document.createElement('div');
  resGrid.className = 'chip-grid';
  const r1 = document.createElement('button');
  r1.className = `preset-chip ${res === '1K' ? 'active' : ''}`;
  r1.textContent = '1K (быстро)';
  const r2 = document.createElement('button');
  r2.className = `preset-chip ${res === '2K' ? 'active' : ''}`;
  r2.textContent = '2K (детальнее)';
  r1.addEventListener('click', () => {
    res = '1K';
    r1.classList.add('active');
    r2.classList.remove('active');
  });
  r2.addEventListener('click', () => {
    res = '2K';
    r2.classList.add('active');
    r1.classList.remove('active');
  });
  resGrid.append(r1, r2);

  falWrap.append(keyLabel, keyInput, resLabel, resGrid);
  body.append(modeLabel, modeGrid, note, falWrap);
  syncMode();

  createModal({
    title: 'Движок генерации и ключ fal.ai',
    bodyEl: body,
    footerButtons: [
      {
        label: 'Очистить ключ',
        onClick: () => {
          keyInput.value = '';
          setFalKey('');
          setEngineMode('local');
          onSave?.({ hasKey: false, mode: 'local', res });
          showToast('Ключ fal.ai удалён. Активен локальный движок.');
        },
      },
      {
        label: 'Сохранить',
        primary: true,
        onClick: () => {
          const val = keyInput.value.trim();
          if (mode === 'fal' && !val) {
            showToast('Введите ключ fal.ai или переключитесь на локальный движок.', 'error');
            return false;
          }
          setFalKey(val);
          setEngineMode(mode);
          setFalResolution(res);
          onSave?.({ hasKey: Boolean(val), mode, res });
          showToast(mode === 'fal' ? 'Режим Nano Banana 3 (fal.ai) активирован.' : 'Локальный движок сохранён.', 'ok');
        },
      },
    ],
  });
}

export function openHelpDialog() {
  const body = document.createElement('div');
  body.style.display = 'flex';
  body.style.flexDirection = 'column';
  body.style.gap = '12px';

  const intro = document.createElement('div');
  intro.className = 'modal-note';
  intro.textContent =
    'Нарисуйте карту биомов плоскими цветами — каждый цвет задаёт тип рельефа (глубина, мелководье, пляж, лес, каньон, скалы, горы, снег, лава). Пайплайн строит спутниковую текстуру, карту глубины и нормалей, объединяет их через 2D FFT (Frankot–Chellappa), запускает гидравлическую и термическую эрозию и визуализирует результат с 6 процедурными PBR-материалами.';

  const kbd = document.createElement('div');
  kbd.className = 'kbd-grid';
  const rows = [
    ['1 – 0', 'Быстрый выбор биома (глубина…горы)'],
    ['[ / ]', 'Уменьшить / увеличить размер кисти'],
    ['Ctrl + Z', 'Отменить мазок'],
    ['Ctrl + Shift + Z', 'Повторить мазок'],
    ['G', 'Сгенерировать 3D-ландшафт'],
    ['R', 'Сбросить ракурс камеры в 3D'],
    ['Space', 'Пауза / запуск анимации воды'],
  ];
  for (const [k, desc] of rows) {
    const kEl = document.createElement('kbd');
    kEl.textContent = k;
    const dEl = document.createElement('span');
    dEl.style.color = 'var(--text-muted)';
    dEl.textContent = desc;
    kbd.append(kEl, dEl);
  }

  body.append(intro, kbd);

  createModal({
    title: 'Справка и горячие клавиши',
    bodyEl: body,
    footerButtons: [{ label: 'Понятно', primary: true }],
  });
}

export function openMapLightbox({ title, subtitle, rgba, w, h, slug }) {
  const wrap = document.createElement('div');
  wrap.style.display = 'flex';
  wrap.style.flexDirection = 'column';
  wrap.style.gap = '10px';

  const sub = document.createElement('div');
  sub.style.fontSize = '12px';
  sub.style.color = 'var(--text-muted)';
  sub.textContent = subtitle;

  const box = document.createElement('div');
  box.className = 'lightbox-canvas-wrap';
  const canvas = rgbaToCanvas(rgba, w, h);
  box.appendChild(canvas);

  const probe = document.createElement('div');
  probe.className = 'mono';
  probe.style.fontSize = '11px';
  probe.style.color = 'var(--text-dim)';
  probe.textContent = `Размер: ${w}×${h} px · Наведите курсор для просмотра значения`;

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = Math.min(w - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * w)));
    const y = Math.min(h - 1, Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * h)));
    const o = (y * w + x) * 4;
    probe.textContent = `XY: ${x}, ${y} · RGB(${rgba[o]}, ${rgba[o + 1]}, ${rgba[o + 2]}) · Значение: ${Math.round((rgba[o] / 255) * 100)}%`;
  });

  wrap.append(sub, box, probe);

  createModal({
    title,
    bodyEl: wrap,
    boxClass: 'lightbox-box',
    footerButtons: [
      {
        label: 'Скачать PNG',
        primary: true,
        onClick: async () => {
          const blob = await rgbaToPngBlob(rgba, w, h);
          downloadBlob(blob, `${safeFileSlug(slug)}.png`);
        },
      },
    ],
  });
}
