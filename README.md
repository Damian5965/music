# ЖОПОКУС 🐶

3D-игра в браузере: очень плохая собака (серый волк) бегает по процедурному городу и кусает горожан за жопы.
За 2 минуты нужно накусать как можно больше очков и использовать **все анимации модели**.

Технологии: Three.js 0.170 + Vite 6, обычные ES-модули, без внешних CDN (всё работает офлайн).

## Запуск

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # dist/
npm run preview    # раздача dist/ на 0.0.0.0
npm run assets:check   # что лежит в public/assets и какие роли анимаций видит игра
```

Параметры URL: `?autostart=1` — старт без клика, `?lowfx=1` — без теней/сглаживания (слабое железо),
`?raw=1` — игнорировать `dog.glb` и грузить только из `public/assets/raw/`, `?flip=1`, `?yaw=N` — доворот модели.

## Управление

| Клавиша | Действие |
| --- | --- |
| `WASD` | бег (относительно камеры) |
| `Shift` | галоп |
| `Ctrl` | крадучись |
| `Alt` (держать) | боком / назад; `Alt + A/D` на месте — крутиться на месте |
| `Space` | прыжок (на ходу — `jump`, с места — `jmpinplace`) |
| `ЛКМ / J` | кусь (серия `attack1 → attack2 → attack3`) |
| `G` | рычать; держать дольше — угроза (`growl → threat`) |
| `H` | выть (пугает всех вокруг) |
| `E` | есть сосиску (если рядом тележка), иначе жевать |
| `C` | лечь спать (`lay/idlelay → laytosleep → sleep`) / встать (`sleeptoidle → getup`) |
| `V` | чесаться |
| `R` | вернуться на дорогу, если застрял |
| `P / Esc` | пауза + галерея всех анимаций модели (клик — предпросмотр) |

## Модель

По умолчанию игра грузит `public/assets/dog.glb` — это **тестовый синтетический волк**
(13 костей, 42 клипа с именами из набора Gray Wolf: `idle, walk, walkleft/right, trot, run, runleft/right,
sneak, swim, backward, turnleft/right, jump, jmpinplace, attack1-3, growl, threat, howl, eat, scratch,
lay, idlelay, laytosleep, sleep, sleeptoidle, getup, damagefront/left/right, deathleft/right`).
Он нужен, чтобы вся игровая логика и все 42 анимации работали прямо в репозитории.
Пересоздать: `node tools/make-test-dog.mjs`.

### Как подставить настоящую модель Gray Wolf

1. Скачайте архив `Gray_Wolf_Northwestern_Wolf_Rigged_Animated-…-textures.zip` со Sketchfab/Google Drive
   и распакуйте его в `public/assets/raw/` (там должны оказаться `.fbx` и текстуры `.png/.jpg`).
2. (Необязательно) Соберите компактный GLB с текстурами до 1024 px:
   `node tools/fbx2glb.mjs public/assets/raw public/assets/dog.glb`
   После этого удалите `public/assets/dog.glb`-тестовую собаку и переименуйте результат — либо просто
   положите готовый `dog.glb` в `public/assets/dog.glb`.
3. Либо просто положите `.glb`/`.fbx` прямо в `public/assets/raw/` — игра сама найдёт сырой файл
   (список файлов отдаёт dev-плагин `/__raw_assets.json`, а в сборке — `assets/raw-index.json`).

Роли анимаций определяются по именам клипов (см. `src/dog.js`, `roleFor` / `tokenizeAnimName`): поддерживаются
имена вида `run`, `RunLeft`, `Armature|wolf_attack_02`, `walk_left`, `DeathRight`, `LayToSleep` и т. п.
Если какой-то роли у модели нет, игра берёт ближайшую по смыслу (см. таблицу `FB` в `src/player.js`),
а если модели нет вообще — включается процедурная собака из примитивов.

## Что внутри

- `src/main.js` — состояние игры, камера, HUD, галерея анимаций, `window.__game` для отладки;
- `src/player.js` — управление собакой, маршрутизация всех анимаций по ролям, укус/выпад, сон, урон/смерть;
- `src/dog.js` — загрузка GLB/FBX/glTF/OBJ, нормализация размеров, определение ролей клипов, процедурный фолбэк;
- `src/city.js` — процедурный город 5×5 (дома, парк с прудом-фонтаном, деревья, фонари, лавочки, машины,
  тележки с хот-догами), статическая геометрия слита по материалам;
- `src/humans.js` — 12 архетипов горожан (в т.ч. крепкие и полиция), слияние мешей, состояния
  walk/flee/cower/angry/chase/down;
- `src/effects.js`, `src/audio.js`, `src/textures.js`, `src/input.js`, `src/config.js`, `src/utils.js`.

## Отладка

В консоли браузера доступен `window.__game`: `.state`, `.G`, `.player`, `.dog`, `.city`, `.humans`,
`.act('attack'|'howl'|'scratch'|'eat'|'lay'|'jump')`, `.teleport(x,z)`, `.setKey(code, down)`, `.press(code)`.
