import { icon } from '../core/icons.js';
import { SAMPLE_DEFS } from '../core/presets.js';
import { generatePresetLayout } from '../pipeline/layoutPresets.js';
import { rgbaToCanvas } from '../export/helpers.js';

function makeSampleThumbDataUrl(sampleId, seed) {
  const rgba = generatePresetLayout(sampleId, 64, seed);
  return rgbaToCanvas(rgba, 64, 64).toDataURL('image/png');
}

export function createSidebar({
  onOpenEngine,
  onOpenHelp,
  onSelectSample,
  onNewProject,
  onSelectProject,
  onDeleteProject,
}) {
  const el = document.createElement('aside');
  el.className = 'sidebar';

  // Header
  const header = document.createElement('div');
  header.className = 'sidebar-header';
  const mark = document.createElement('div');
  mark.className = 'brand-mark';
  mark.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 19l5.5-10 4 6 3.5-5L22 19z"/><path d="M6 19h12"/></svg>`;

  const text = document.createElement('div');
  text.className = 'brand-text';
  const title = document.createElement('div');
  title.className = 'brand-title';
  title.textContent = 'TerraBanana Studio';
  const sub = document.createElement('div');
  sub.className = 'brand-sub';
  sub.textContent = 'Макет → 3D-террейн';
  text.append(title, sub);
  header.append(mark, text);

  // Scroll body
  const scroll = document.createElement('div');
  scroll.className = 'sidebar-scroll';

  // Engine / fal key button
  const engineBtn = document.createElement('button');
  engineBtn.className = 'engine-btn';
  const dot = document.createElement('span');
  dot.className = 'engine-dot';
  const engineMeta = document.createElement('div');
  engineMeta.className = 'engine-meta';
  const engineTitle = document.createElement('div');
  engineTitle.className = 'engine-title';
  const engineSub = document.createElement('div');
  engineSub.className = 'engine-sub';
  engineMeta.append(engineTitle, engineSub);
  const keyIcon = icon('key', 14);
  keyIcon.style.color = 'var(--text-dim)';
  engineBtn.append(dot, engineMeta, keyIcon);
  engineBtn.addEventListener('click', onOpenEngine);

  // Samples section
  const samplesSec = document.createElement('div');
  const sLabel = document.createElement('div');
  sLabel.className = 'section-label';
  sLabel.textContent = 'Образцы';
  const sampleList = document.createElement('div');
  sampleList.className = 'sample-list';
  samplesSec.append(sLabel, sampleList);

  const sampleButtons = new Map();
  for (const s of SAMPLE_DEFS) {
    const btn = document.createElement('button');
    btn.className = 'sample-card';
    const img = document.createElement('img');
    img.className = 'sample-thumb';
    img.alt = s.title;
    img.src = makeSampleThumbDataUrl(s.id, s.seed);
    const info = document.createElement('div');
    info.className = 'sample-info';
    const name = document.createElement('div');
    name.className = 'sample-name';
    name.textContent = s.title;
    const desc = document.createElement('div');
    desc.className = 'sample-desc';
    desc.textContent = s.subtitle;
    info.append(name, desc);
    btn.append(img, info);
    btn.addEventListener('click', () => onSelectSample(s));
    sampleButtons.set(s.id, btn);
    sampleList.appendChild(btn);
  }

  // Projects section
  const projectsSec = document.createElement('div');
  const pLabel = document.createElement('div');
  pLabel.className = 'section-label';
  const pTitle = document.createElement('span');
  pTitle.textContent = 'Мои проекты';
  const newBtn = document.createElement('button');
  newBtn.className = 'mini-action-btn';
  newBtn.append(icon('plus', 12), document.createTextNode('Новый'));
  newBtn.addEventListener('click', onNewProject);
  pLabel.append(pTitle, newBtn);

  const projectList = document.createElement('div');
  projectList.className = 'project-list';
  projectsSec.append(pLabel, projectList);

  scroll.append(engineBtn, samplesSec, projectsSec);

  // Footer
  const footer = document.createElement('div');
  footer.className = 'sidebar-footer';
  const dlLink = document.createElement('a');
  dlLink.className = 'sidebar-footer-btn';
  dlLink.href = './terrabanana-studio.zip';
  dlLink.download = 'terrabanana-studio.zip';
  dlLink.title = 'Скачать ZIP-архив проекта';
  dlLink.style.textDecoration = 'none';
  dlLink.append(icon('archive', 13), document.createTextNode('Архив ZIP'));
  const helpBtn = document.createElement('button');
  helpBtn.className = 'sidebar-footer-btn';
  helpBtn.append(icon('help', 13), document.createTextNode('Справка'));
  helpBtn.addEventListener('click', onOpenHelp);
  footer.append(dlLink, helpBtn);

  el.append(header, scroll, footer);

  function update({ activeProject, projects, hasFalKey, engineMode }) {
    const usingFal = engineMode === 'fal' && hasFalKey;
    dot.classList.toggle('fal-on', usingFal);
    engineTitle.textContent = usingFal ? 'Nano Banana 3 (fal.ai)' : 'Локальный движок';
    engineSub.textContent = usingFal ? 'Ключ подключён · Настроить' : 'Без ключа · Добавить fal key';

    for (const [id, btn] of sampleButtons) {
      btn.classList.toggle('active', activeProject?.isSample && activeProject?.sampleId === id);
    }

    projectList.innerHTML = '';
    if (!projects.length) {
      const hint = document.createElement('div');
      hint.className = 'empty-hint';
      hint.textContent = 'Сохраняются автоматически после генерации';
      projectList.appendChild(hint);
    } else {
      for (const proj of projects) {
        const card = document.createElement('div');
        card.className = `sample-card ${activeProject?.id === proj.id ? 'active' : ''}`;
        card.style.cursor = 'pointer';

        const thumb = document.createElement('img');
        thumb.className = 'sample-thumb';
        thumb.alt = proj.name;
        if (proj.thumbUrl) {
          thumb.src = proj.thumbUrl;
        } else {
          thumb.style.background = '#20242c';
        }

        const info = document.createElement('div');
        info.className = 'sample-info';
        const nm = document.createElement('div');
        nm.className = 'sample-name';
        nm.textContent = proj.name;
        const dc = document.createElement('div');
        dc.className = 'sample-desc';
        dc.textContent = proj.source === 'fal' ? 'Nano Banana 3' : 'Локальный синтез';
        info.append(nm, dc);

        const del = document.createElement('button');
        del.className = 'project-delete';
        del.title = 'Удалить проект';
        del.appendChild(icon('trash', 13));
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          onDeleteProject(proj.id);
        });

        card.addEventListener('click', () => onSelectProject(proj.id));
        card.append(thumb, info, del);
        projectList.appendChild(card);
      }
    }
  }

  return { el, update };
}
