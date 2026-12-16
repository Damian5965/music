// Горожане: прогуливаются по кольцам тротуаров, пугаются, визжат, убегают, злятся.
// Модель — процедурная (из примитивов), анимация — процедурная скелетная (группы-суставы).
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, damp, dampAngle, rand, choice, TAU } from './utils.js';
import { HALF as CITY_HALF, BOUND as CITY_BOUND } from './city.js';

const SHIRTS = [0xe4572e, 0x29335c, 0xf3a712, 0x3a7ca5, 0xa23b80, 0x2f9c95, 0x7f5539, 0xd94b4b, 0x6c5ce7, 0x1f8a4c, 0xf47a9c, 0x4a4e69];
const PANTS = [0x2b2d42, 0x3d405b, 0x5c4d42, 0x30343f, 0x4a4f63, 0x6b4f3a];
const SKINS = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xd9a066];
const HAIRS = [0x1b1b1b, 0x3b2314, 0x6a4e2e, 0xb08968, 0xd9c2a3, 0x707070, 0x8a2f2f];

export const ARCHETYPES = [
  { id: 'grandma', name: 'Бабушка', scale: 0.92, speed: 1.15, hp: 1, score: 100, weight: 22, hair: 0xd9d9d9, extra: 'bun', phrases: ['ВНУЧЕК, ХЛЕБА КУПИЛА', 'ОХ, СПИНА…', 'В МОЁ ВРЕМЯ ТАК НЕ ХОДИЛИ'] },
  { id: 'office', name: 'Офисный работник', scale: 1.0, speed: 1.4, hp: 1, score: 100, weight: 20, phrases: ['ОПЯТЬ ПОНЕДЕЛЬНИК', 'ГДЕ МОЙ КОФЕ?', 'ДЕДЛАЙН ГОРИТ'] },
  { id: 'student', name: 'Студент', scale: 0.98, speed: 1.5, hp: 1, score: 100, weight: 16, extra: 'cap', phrases: ['ГДЕ ПАРА?', 'СДАМ ХВОСТЫ ПОТОМ', 'ТРИ КОФЕ НЕ СПАТЬ'] },
  { id: 'tourist', name: 'Турист', scale: 1.02, speed: 1.35, hp: 1, score: 120, weight: 14, extra: 'camera', phrases: ['ОЧЕНЬ КРАСИВЫЙ ГОРОД', 'ГДЕ КРЕМЛЬ?', 'СФОТКАЙ МЕНЯ!'] },
  { id: 'hipster', name: 'Хипстер', scale: 1.0, speed: 1.4, hp: 1, score: 110, weight: 12, phrases: ['ЭТО НЕ КРАФТОВОЕ', 'Я ЗНАЛ ЕГО ДО ХАЙПА', 'СЛЫШАЛ ЭТОТ РЭП?'] },
  { id: 'runner', name: 'Бегун', scale: 1.02, speed: 2.5, hp: 1, score: 160, weight: 9, reactive: true, phrases: ['КИЛОМЕТР ПОЗАДИ', 'ДЫШИ НОСОМ', 'ЕЩЁ КРУЖОК!'] },
  { id: 'bodybuilder', name: 'Качок', scale: 1.24, speed: 1.25, hp: 2, score: 250, weight: 6, tough: true, muscle: true, phrases: ['БАНКИ КАЧАЮ', 'БЕЛОК ЕСТЬ?', 'Я В ЗАЛЕ 3 ЧАСА'] },
  { id: 'cop', name: 'Полицейский', scale: 1.08, speed: 1.35, hp: 2, score: 200, weight: 7, cop: true, tough: true, extra: 'cap', phrases: ['ПОРЯДОК БУДЕТ', 'ПРОХОДИТЕ ГРАЖДАНЕ', 'ШТРАФ ЗА ПАРКОВКУ'] },
  { id: 'clown', name: 'Клоун', scale: 1.02, speed: 1.5, hp: 1, score: 200, weight: 4, extra: 'afro', phrases: ['ХА-ХА-ХА!', 'ВЕСЁЛЫЙ ДЕНЬ!', 'ШАРИК НУЖЕН?'] },
];

let NEXT_ID = 1;

function pickArchetype(rng) {
  const total = ARCHETYPES.reduce((s, a) => s + a.weight, 0);
  let r = rng() * total;
  for (const a of ARCHETYPES) {
    r -= a.weight;
    if (r <= 0) return a;
  }
  return ARCHETYPES[0];
}

const _v = new THREE.Vector3();

export class Human {
  constructor(scene, pos, opts = {}) {
    this.id = NEXT_ID++;
    this.scene = scene;
    this.rng = opts.rng || Math.random;
    this.arch = opts.archetype || pickArchetype(this.rng);
    this.name = this.arch.name;
    this.tough = !!this.arch.tough;
    this.cop = !!this.arch.cop;
    this.maxHp = opts.hp ?? this.arch.hp;
    this.hp = this.maxHp;
    this.baseScore = this.arch.score;
    this.speedWalk = this.arch.speed;
    this.radius = 0.4 * this.arch.scale;
    this.height = 1.8 * this.arch.scale;

    this.x = pos.x;
    this.z = pos.z;
    this.y = 0;
    this.yaw = pos.yaw ?? 0;
    this.vx = 0;
    this.vz = 0;
    this.velY = 0;

    this.state = 'walk'; // walk | flee | cower | angry | chase | down | lay | sleep
    this.stateTime = 0;
    this.stateDur = 0;
    this.stun = 0;
    this.fear = 0;
    this.anger = 0;
    this.attackCd = 0;
    this.walkPhase = this.rng() * TAU;
    this.panicPhase = 0;
    this.talkCd = rand(2, 9);
    this.bubbleText = '';
    this.bubbleT = 0;
    this.hitFlash = 0;

    // маршрут по кольцу тротуара
    this.ringBlock = opts.ringBlock ?? 0;
    this.ringT = opts.ringT ?? 0;
    this.ringDir = opts.ringDir ?? 1;
    this.ringSpeed = 0.55 + this.rng() * 0.45;

    this._build();
    this._applyPose(0.016, 0);
  }

  // ---------- модель (в локальных единицах, рост ~1.8; масштаб — на группе) ----------
  _build() {
    const a = this.arch;
    const g = new THREE.Group();
    this.group = g;
    g.scale.setScalar(a.scale);
    this.scene.add(g);

    const M = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...extra });
    this.mats = {
      shirt: M(choice(SHIRTS)),
      pants: M(choice(PANTS), { roughness: 0.92 }),
      skin: M(choice(SKINS), { roughness: 0.75 }),
      hair: M(a.hair ?? choice(HAIRS), { roughness: 0.92 }),
      shoe: M(choice([0x1b1b1b, 0x3b2f2f, 0xe8e8e8, 0x7a2e2e])),
      eye: M(0x151515, { roughness: 0.25 }),
      mouth: M(0xc0392b, { roughness: 0.6 }),
      dark: M(0x22252b, { roughness: 0.65 }),
      gold: M(0xffd23f, { roughness: 0.35, metalness: 0.55 }),
    };
    if (a.id === 'cop') {
      this.mats.shirt.color.set(0x2a3f6e);
      this.mats.pants.color.set(0x1d2a48);
      this.mats.hair.color.set(0x2b2118);
    }
    if (a.id === 'clown') {
      this.mats.shirt.color.set(0xffdd00);
      this.mats.pants.color.set(0xe4002b);
      this.mats.hair.color.set(0xd62828);
    }

    // ---- торс ----
    const torso = new THREE.Group();
    torso.position.y = 0.94;
    g.add(torso);
    this.torso = torso;

    const tW = a.muscle ? 0.62 : 0.44;
    const tD = a.muscle ? 0.36 : 0.26;
    {
      const cg = new THREE.BoxGeometry(tW, 0.56, tD);
      cg.translate(0, 0.26, 0);
      const s1 = new THREE.SphereGeometry(tW * 0.26, 9, 7);
      s1.translate(-tW * 0.4, 0.5, 0);
      const s2 = new THREE.SphereGeometry(tW * 0.26, 9, 7);
      s2.translate(tW * 0.4, 0.5, 0);
      const chest = new THREE.Mesh(BufferGeometryUtils.mergeGeometries([cg, s1, s2]), this.mats.shirt);
      chest.castShadow = true;
      torso.add(chest);
    }
    // попа :) — два полушария сзади
    const butt = new THREE.Group();
    butt.position.set(0, 0.0, -tD * 0.5 - 0.03);
    torso.add(butt);
    this.butt = butt;
    {
      const r = a.muscle ? 0.145 : 0.125;
      const c1 = new THREE.SphereGeometry(r, 9, 7);
      c1.translate(-0.1, 0, 0);
      const c2 = new THREE.SphereGeometry(r, 9, 7);
      c2.translate(0.1, 0, 0);
      const cheeks = new THREE.Mesh(BufferGeometryUtils.mergeGeometries([c1, c2]), this.mats.pants);
      cheeks.scale.set(1, 0.95, 0.85);
      cheeks.castShadow = true;
      butt.add(cheeks);
    }

    // ---- статичные мелочи торса: пузо, пуговицы, сумка, рация, камера — в один меш ----
    const extras = [];
    const addExtra = (g, mat) => {
      extras.push([g, mat]);
    };
    // пузо
    if (a.id !== 'runner' && a.id !== 'bodybuilder') {
      const bg = new THREE.SphereGeometry(a.id === 'clown' ? 0.2 : 0.165, 10, 8);
      bg.scale(1.05, 0.85, 0.9);
      bg.translate(0, 0.1, tD * 0.36);
      addExtra(bg, this.mats.shirt);
    }
    if (a.id === 'clown') {
      for (const by of [0.32, 0.22, 0.12]) {
        const bg = new THREE.SphereGeometry(0.03, 6, 6);
        bg.translate(0, by, tD * 0.52);
        addExtra(bg, this.mats.dark);
      }
    }
    if (a.extra === 'camera') {
      const cg = new THREE.BoxGeometry(0.16, 0.1, 0.09);
      cg.translate(0, 0.1, 0.19);
      addExtra(cg, this.mats.dark);
      const sg = new THREE.BoxGeometry(0.02, 0.4, 0.02);
      sg.rotateZ(0.35);
      sg.translate(0.1, 0.35, 0.16);
      addExtra(sg, this.mats.dark);
    }
    if (a.cop) {
      const rg = new THREE.BoxGeometry(0.06, 0.14, 0.05);
      rg.translate(tW / 2 + 0.02, 0.42, 0.06);
      addExtra(rg, this.mats.dark);
      // мигалка на плече
      const lg = new THREE.BoxGeometry(0.07, 0.04, 0.04);
      lg.translate(-tW / 2 - 0.02, 0.5, 0);
      addExtra(lg, this.mats.gold);
    }
    if (a.id === 'office' || a.id === 'hipster' || a.id === 'student' || a.id === 'tourist') {
      // рюкзак за спиной (над попой)
      const rk = new THREE.BoxGeometry(0.34, 0.42, 0.16);
      rk.translate(0, 0.3, -tD * 0.5 - 0.1);
      addExtra(rk, a.id === 'hipster' ? this.mats.dark : this.mats.pants);
    }
    if (a.id === 'grandma') {
      // платок на плечах
      const sh = new THREE.CylinderGeometry(0.16, 0.3, 0.18, 8);
      sh.translate(0, 0.5, 0);
      addExtra(sh, this.mats.shirt);
    }
    if (extras.length) {
      const merged = BufferGeometryUtils.mergeGeometries(extras.map(([g]) => g), true);
      if (merged) {
        const mats = [];
        for (const [, mat] of extras) {
          // mergeGeometries с useGroups=true создаёт группы по порядку входных геометрий
          mats.push(mat);
        }
        const mm = new THREE.Mesh(merged, mats);
        mm.castShadow = true;
        torso.add(mm);
      }
    }

    // ---- голова ----
    const head = new THREE.Group();
    head.position.y = 0.52 + 0.24;
    torso.add(head);
    this.head = head;
    {
      const sk = new THREE.SphereGeometry(0.2, 12, 10);
      sk.scale(0.94, 1.04, 0.98);
      const earL = new THREE.SphereGeometry(0.045, 7, 5);
      earL.scale(0.5, 1, 0.8);
      earL.translate(-0.19, 0, 0);
      const earR = new THREE.SphereGeometry(0.045, 7, 5);
      earR.scale(0.5, 1, 0.8);
      earR.translate(0.19, 0, 0);
      const noseG = new THREE.SphereGeometry(0.035, 7, 5);
      noseG.translate(0, -0.01, 0.2);
      const skull = new THREE.Mesh(BufferGeometryUtils.mergeGeometries([sk, earL, earR, noseG]), this.mats.skin);
      skull.castShadow = true;
      head.add(skull);
    }
    // глаза
    const eyeMat = this.mats.eye;
    this.eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), eyeMat);
    this.eyeL.position.set(-0.072, 0.045, 0.168);
    head.add(this.eyeL);
    this.eyeR = this.eyeL.clone();
    this.eyeR.position.x = 0.072;
    head.add(this.eyeR);
    // брови
    this.browL = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.02, 0.02), this.mats.hair);
    this.browL.position.set(-0.072, 0.1, 0.175);
    head.add(this.browL);
    this.browR = this.browL.clone();
    this.browR.position.x = 0.072;
    head.add(this.browR);
    // рот (эллипсоид, меняет масштаб на визг/злость)
    this.mouth = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), this.mats.mouth);
    this.mouth.position.set(0, -0.08, 0.165);
    this.mouth.scale.set(1, 0.4, 0.6);
    head.add(this.mouth);

    // волосы / уборы
    {
      const parts = [];
      const mats = [];
      const cap = (r, theta) => {
        const h = new THREE.SphereGeometry(r, 12, 8, 0, TAU, 0, Math.PI * theta);
        h.translate(0, 0.012, -0.012);
        return h;
      };
      if (a.extra === 'afro') {
        const g1 = new THREE.SphereGeometry(0.27, 11, 9);
        g1.translate(0, 0.09, -0.03);
        parts.push(g1);
        mats.push(this.mats.hair);
      } else if (a.extra === 'bun' || a.id === 'grandma') {
        parts.push(cap(0.207, 0.6));
        mats.push(this.mats.hair);
        const bun = new THREE.SphereGeometry(0.09, 8, 7);
        bun.translate(0, 0.19, -0.13);
        parts.push(bun);
        mats.push(this.mats.hair);
      } else {
        parts.push(cap(0.208, 0.54));
        mats.push(this.mats.hair);
      }
      if (a.extra === 'cap' || a.cop) {
        const capMat = a.cop ? this.mats.dark : this.mats.shirt;
        const crown = new THREE.CylinderGeometry(0.205, 0.215, 0.12, 12);
        crown.translate(0, 0.2, -0.01);
        parts.push(crown);
        mats.push(capMat);
        const visor = new THREE.BoxGeometry(0.24, 0.025, 0.17);
        visor.rotateX(0.16);
        visor.translate(0, 0.15, 0.17);
        parts.push(visor);
        mats.push(capMat);
        if (a.cop) {
          const badge = new THREE.BoxGeometry(0.07, 0.07, 0.02);
          badge.translate(0, 0.2, 0.2);
          parts.push(badge);
          mats.push(this.mats.gold);
        }
      }
      const merged = BufferGeometryUtils.mergeGeometries(parts, true);
      const hm = new THREE.Mesh(merged, mats);
      hm.castShadow = true;
      head.add(hm);
    }

    // ---- руки (одна группа-«сустав» на руку: плечо + предплечье + кисть одним мешем) ----
    this.arms = [];
    for (const side of [-1, 1]) {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * (tW / 2 + 0.05), 0.48, 0);
      torso.add(shoulder);
      const rUp = a.muscle ? 0.085 : 0.06;
      const upG = new THREE.CapsuleGeometry(rUp, 0.22, 3, 7);
      upG.translate(0, -0.17, 0);
      const foG = new THREE.CapsuleGeometry(rUp * 0.85, 0.22, 3, 7);
      foG.translate(0, -0.42, 0.02);
      const haG = new THREE.SphereGeometry(0.065, 7, 6);
      haG.translate(0, -0.58, 0.03);
      const merged = BufferGeometryUtils.mergeGeometries([upG, foG, haG], true);
      const armMesh = new THREE.Mesh(merged, [this.mats.shirt, this.mats.skin, this.mats.skin]);
      armMesh.castShadow = true;
      shoulder.add(armMesh);
      this.arms.push({ shoulder, side });
    }

    // ---- ноги (бедро + голень + ботинок одним мешем на группу «бедро») ----
    this.legs = [];
    for (const side of [-1, 1]) {
      const hip = new THREE.Group();
      hip.position.set(side * 0.115, 0.92, 0);
      g.add(hip);
      const thG = new THREE.CapsuleGeometry(0.08, 0.3, 3, 7);
      thG.translate(0, -0.22, 0);
      const shG = new THREE.CapsuleGeometry(0.066, 0.28, 3, 7);
      shG.translate(0, -0.63, 0);
      const soG = new THREE.BoxGeometry(0.14, 0.09, 0.28);
      soG.translate(0, -0.885, 0.05);
      const merged = BufferGeometryUtils.mergeGeometries([thG, shG, soG], true);
      const legMesh = new THREE.Mesh(merged, [this.mats.pants, this.mats.pants, this.mats.shoe]);
      legMesh.castShadow = true;
      hip.add(legMesh);
      this.legs.push({ hip, side });
    }

    // пузырь с репликой (создаётся лениво)
    this.bubble = null;

    // подсветка при укусе
    this._flashables = [];
    g.traverse((o) => {
      if (o.isMesh && o.material && 'emissive' in o.material) this._flashables.push(o.material);
    });
  }

  _makeBubble(text) {
    if (!this.bubble) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 132;
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
      const sprite = new THREE.Sprite(mat);
      sprite.scale.set(1.75, 0.9, 1);
      sprite.position.set(0, 2.45, 0);
      sprite.renderOrder = 20;
      this.group.add(sprite);
      this.bubble = { sprite, canvas, tex, ctx: canvas.getContext('2d') };
    }
    const { ctx, canvas, tex } = this.bubble;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const x = 10,
      y = 8,
      w = 236,
      h = 90,
      r = 26;
    ctx.fillStyle = 'rgba(255,255,255,0.96)';
    ctx.strokeStyle = '#17121f';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.lineTo(158, y + h);
    ctx.lineTo(140, y + h + 26);
    ctx.lineTo(122, y + h);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#17121f';
    const fs = text.length > 12 ? 26 : text.length > 8 ? 32 : 40;
    ctx.font = `900 ${fs}px 'Trebuchet MS', Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + 2, w - 26);
    tex.needsUpdate = true;
    this.bubble.sprite.visible = true;
  }

  say(text, dur = 1.5) {
    this._makeBubble(text);
    this.bubbleText = text;
    this.bubbleT = dur;
  }

  // ---------- состояние ----------
  get alive() {
    return this.state !== 'down' && this.state !== 'lay';
  }

  get active() {
    return this.state !== 'down' && this.state !== 'lay';
  }

  get biteable() {
    return this.state !== 'down' && this.state !== 'lay' && this.stun <= 0.05;
  }

  setState(st, dur = 0) {
    if (this.state === st && this.stateDur === dur) return;
    this.state = st;
    this.stateTime = 0;
    this.stateDur = dur;
    if (st === 'flee') {
      this.panicPhase = 0;
      this.fear = 4.5;
    }
  }

  /**
   * ctx: { city, dog, humans, sfx, onAttackPlayer, onPanic, frozen }
   */
  update(dt, ctx) {
    const { city, dog } = ctx;
    this.stateTime += dt;
    this.stun = Math.max(0, this.stun - dt);
    this.attackCd = Math.max(0, this.attackCd - dt);
    this.punchT = Math.max(0, (this.punchT || 0) - dt);
    this.fear = Math.max(0, this.fear - dt);
    if (this.hitFlash > 0) this.hitFlash = Math.max(0, this.hitFlash - dt * 3);
    if (this.bubbleT > 0) {
      this.bubbleT -= dt;
      if (this.bubbleT <= 0 && this.bubble) this.bubble.sprite.visible = false;
    }
    this.anger = Math.max(0, this.anger - dt * 0.07);
    if (this.anger > 0.99 && this.state === 'walk' && this.tough) this.setState('angry');

    const dxDog = dog.x - this.x;
    const dzDog = dog.z - this.z;
    const distDog = Math.hypot(dxDog, dzDog) || 0.001;

    // ---- переходы состояний ----
    if (this.state === 'walk') {
      this.talkCd -= dt;
      if (!ctx.frozen && this.stun <= 0) {
        if (dog.growling && distDog < 5.5) {
          // на рык реагируют все: обычные пугаются (через isThreat), крепкие злятся
          if (this.tough) this.anger = Math.min(1, this.anger + dt * 0.6);
          else this.fear = Math.max(this.fear, 3);
        }
        const scareR = this.tough ? 7.5 : this.arch.reactive ? 15 : 12.5;
        if (dog.isThreat && distDog < scareR) {
          if (this.tough && this.anger > 0.22) {
            this.setState('angry');
            this.say(choice(this.cop ? ['НАРУШНИК!', 'СТОЯТЬ!', 'ФАС!'] : ['ЭЙ, ПЁС!', 'Я ТЕБЕ ДАМ!', 'ИДИ СЮДА!']), 1.5);
          } else {
            this.setState('flee');
            this.say(choice(['А-А-А!', 'СОБАКА!', 'МАМА!', 'ПОМОГИТЕ!', 'УБЕРИТЕ ПСА!', 'ОЙ-ОЙ-ОЙ!', 'ЧУЖАЯ СОБАКА!']), 1.6);
            ctx.sfx?.yelp?.(1.15);
            ctx.onPanic?.(this);
          }
        }
      }
    } else if (this.state === 'flee') {
      this.fear = Math.max(this.fear, 1.2);
      if (distDog > 16 && this.fear <= 0.01) {
        this.setState('walk');
        this.anger = 0;
      } else if (this.tough && this.anger > 0.75 && distDog < 12) {
        this.setState('angry');
      }
    } else if (this.state === 'cower') {
      if (this.stateTime > this.stateDur) this.setState('flee');
    } else if (this.state === 'angry') {
      this.anger = Math.min(1, this.anger + dt * 0.14);
      if (distDog > 17 && this.anger < 0.5) {
        this.setState('walk');
      } else if (this.anger >= 1 || (this.tough && this.anger > 0.55 && distDog < 13)) {
        this.setState('chase');
        this.say(this.cop ? 'ЗАДЕРЖАНИЕ!' : 'НУ ВСЁ, ПЁС!', 1.4);
        ctx.sfx?.growl?.(0.35);
      }
    } else if (this.state === 'chase') {
      if (distDog > 21 && this.stateTime > 2.5) {
        this.setState('walk');
        this.anger = 0.2;
      } else if (distDog < 1.8 && this.attackCd <= 0 && dog.alive && !ctx.frozen) {
        // дерёмся только если собака ещё не «отлетела» от предыдущего удара
        if (!ctx.dog.hurt) {
          this.attackCd = 1.4;
          this.punchT = 0.45;
          ctx.onAttackPlayer?.(this, this.cop ? 16 : 12);
        }
      }
    }

    // ---- желаемая скорость ----
    let desiredVx = 0;
    let desiredVz = 0;
    let faceYaw = this.yaw;

    if (this.state === 'walk') {
      if (!ctx.frozen) this.ringT += this.ringSpeed * this.ringDir * dt * this.speedWalk * 1.25;
      const i = ((this.ringBlock % 5) + 5) % 5;
      const j = Math.floor(this.ringBlock / 5) % 5;
      const p = city.ringPoint(i, j, this.ringT);
      const tx = p.x - this.x;
      const tz = p.z - this.z;
      const d = Math.hypot(tx, tz);
      if (d > 0.05) {
        const sp = Math.min(this.speedWalk * 1.25, d * 3);
        desiredVx = (tx / d) * sp;
        desiredVz = (tz / d) * sp;
        faceYaw = Math.atan2(tx, tz);
      }
      // случайные реплики
      if (this.talkCd <= 0 && this.bubbleT <= 0) {
        this.talkCd = rand(8, 24);
        if (this.rng() < 0.4) this.say(choice(this.arch.phrases || ['ПРИВЕТ!', 'ЧУДНЫЙ ДЕНЬ']), 1.6);
      }
    } else if (this.state === 'flee') {
      const sp = Math.max(this.speedWalk * 2.1, 3.3) * (this.arch.reactive ? 1.35 : 1);
      const dir = this._avoidWalls(dxDog / distDog, dzDog / distDog, city, 7.5);
      desiredVx = dir.x * sp;
      desiredVz = dir.z * sp;
      faceYaw = Math.atan2(dir.x, dir.z);
    } else if (this.state === 'cower') {
      faceYaw = Math.atan2(dxDog, dzDog);
    } else if (this.state === 'angry') {
      faceYaw = Math.atan2(dxDog, dzDog);
    } else if (this.state === 'chase') {
      const sp = 3.9 + (this.cop ? 0.9 : 0) + (this.arch.id === 'bodybuilder' ? 0.3 : 0);
      const dir = this._avoidWalls(dxDog / distDog, dzDog / distDog, city, 5.5);
      desiredVx = dir.x * sp;
      desiredVz = dir.z * sp;
      faceYaw = Math.atan2(dir.x, dir.z);
    }

    if (this.stun > 0 || this.state === 'down' || this.state === 'lay') {
      desiredVx = 0;
      desiredVz = 0;
    }

    // ---- интеграция ----
    const accel = this.state === 'flee' || this.state === 'chase' ? 14 : this.state === 'down' ? 5 : 9;
    this.vx = damp(this.vx, desiredVx, accel, dt);
    this.vz = damp(this.vz, desiredVz, accel, dt);

    if (this.state === 'down') {
      this.velY -= 16 * dt;
      this.y += this.velY * dt;
      const gy = city.groundY(this.x, this.z);
      if (this.y <= gy) {
        this.y = gy;
        this.velY = 0;
      }
    } else {
      this.y = damp(this.y, city.groundY(this.x, this.z), 14, dt);
    }

    let nx = this.x + this.vx * dt;
    let nz = this.z + this.vz * dt;
    if (this.state !== 'down' && this.state !== 'lay') {
      const res = city.resolve(nx, nz, this.radius);
      if (res.hit) {
        // скользим по стенам
        const rx = city.resolve(nx, this.z, this.radius);
        const rz = city.resolve(this.x, nz, this.radius);
        if (!rx.hit) {
          nx = rx.x;
          nz = this.z;
        } else if (!rz.hit) {
          nx = this.x;
          nz = rz.z;
        } else {
          nx = res.x;
          nz = res.z;
        }
      }
    } else {
      const res = city.resolve(nx, nz, this.radius);
      nx = res.x;
      nz = res.z;
    }
    this.x = nx;
    this.z = nz;

    // расталкивание людей
    if (ctx.humans) {
      for (const other of ctx.humans) {
        if (other === this || !other.active) continue;
        const ox = this.x - other.x;
        const oz = this.z - other.z;
        const rr = this.radius + other.radius + 0.12;
        const d2 = ox * ox + oz * oz;
        if (d2 < rr * rr && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (rr - d) * 0.5;
          this.x += (ox / d) * push;
          this.z += (oz / d) * push;
        }
      }
    }

    // ---- поворот ----
    const turnRate = this.state === 'flee' || this.state === 'chase' ? 12 : 7;
    this.yaw = dampAngle(this.yaw, faceYaw, turnRate, dt);

    const realSpeed = Math.hypot(this.vx, this.vz);
    if (realSpeed > 0.2) {
      this.walkPhase += dt * (this.state === 'flee' || this.state === 'chase' ? 13 : 6.5) * (0.55 + realSpeed * 0.16);
    }
    this.panicPhase += dt * (this.state === 'flee' ? 26 : this.state === 'cower' ? 34 : 0);

    this._applyPose(dt, realSpeed);
    this._applyFlash();
  }

  _avoidWalls(fx, fz, city, look = 6.5) {
    const angles = [0, 0.4, -0.4, 0.85, -0.85, 1.3, -1.3, 1.8, -1.8, 2.4, -2.4, 3.14];
    let best = { x: fx, z: fz, score: -1e9 };
    const loS = typeof city.lineOfSight === 'function';
    for (const a of angles) {
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const vx = fx * ca - fz * sa;
      const vz = fx * sa + fz * ca;
      const px = this.x + vx * 2.2;
      const pz = this.z + vz * 2.2;
      const r = city.resolve(px, pz, this.radius);
      // если путь загораживает здание — штраф
      let blocked = r.hit || r.hitKind === 'building';
      if (!blocked && loS) {
        blocked = !city.lineOfSight(this.x, this.z, this.x + vx * look, this.z + vz * look);
      }
      const fx2 = this.x + vx * look;
      const fz2 = this.z + vz * look;
      const edgePenalty = Math.abs(fx2) > 150 || Math.abs(fz2) > 150 ? 2.5 : 0;
      const centerPenalty = Math.hypot(fx2, fz2) / 600;
      const score = (blocked ? -6 : 0) + Math.cos(a) * 1.3 - centerPenalty - edgePenalty;
      if (score > best.score) best = { x: vx, z: vz, score };
    }
    const len = Math.hypot(best.x, best.z) || 1;
    return { x: best.x / len, z: best.z / len };
  }

  // ---------- позы и процедурная анимация ----------
  _applyPose(dt, realSpeed = 0) {
    const st = this.state;
    const t = this.stateTime;
    const phase = this.walkPhase;
    const speedFactor = clamp(realSpeed / 3, 0, 1.3);

    let bob = 0;
    let lean = 0;
    let drop = 0; // локальное смещение вниз (в локальных единицах, умножится на scale)
    let headPitch = 0;
    let headYaw = 0;
    let headRoll = 0;
    let mouthOpen = 0.25;
    let browAng = 0.05; // >0 — домиком (испуг), <0 — сердито
    let eyeScale = 1;
    let armFlail = 0;
    let armUp = 0;
    let tremble = 0;

    const body = {
      torsoX: 0,
      torsoZ: 0,
      hipRx: 0,
      kneeRx: 0.12,
      armRx: 0,
      armRz: 0,
      elbowRx: 0.25,
      legAlt: 1,
    };

    if (st === 'walk') {
      const sw = Math.sin(phase) * 0.55 * clamp(speedFactor, 0.35, 1);
      body.hipRx = -sw;
      body.kneeRx = 0.12 + Math.max(0, Math.sin(phase + 0.8)) * 0.5 * clamp(speedFactor, 0.25, 1);
      body.armRx = -Math.sin(phase + Math.PI) * 0.45 * clamp(speedFactor, 0.35, 1);
      body.elbowRx = 0.25 + Math.max(0, Math.sin(phase + Math.PI)) * 0.25 * speedFactor;
      bob = Math.abs(Math.sin(phase)) * 0.035;
      lean = 0.04;
      mouthOpen = 0.22;
      headYaw = Math.sin(phase * 0.5) * 0.1;
    } else if (st === 'flee') {
      body.hipRx = -Math.sin(phase) * 1.0;
      body.kneeRx = 0.25 + Math.max(0, Math.sin(phase + 0.75)) * 0.95;
      body.armRx = -Math.sin(phase + Math.PI) * 0.9;
      body.elbowRx = 1.25;
      bob = Math.abs(Math.sin(phase)) * 0.07;
      lean = 0.2;
      armUp = 0.5;
      armFlail = 1;
      mouthOpen = 1;
      headPitch = -0.22;
      tremble = 0.25;
      browAng = 0.5;
      eyeScale = 1.4;
    } else if (st === 'cower') {
      drop = 0.34;
      body.hipRx = -1.3;
      body.kneeRx = 2.0;
      lean = 0.28;
      armUp = 0.85;
      armFlail = 0.4;
      mouthOpen = 1;
      tremble = 1;
      headYaw = Math.sin(this.panicPhase) * 0.18;
      browAng = 0.6;
      eyeScale = 1.5;
    } else if (st === 'angry') {
      body.hipRx = -Math.sin(t * 13) * 0.12;
      body.kneeRx = 0.4;
      body.armRx = -0.5;
      body.armRz = 0.22;
      body.elbowRx = 1.35;
      lean = 0.12;
      mouthOpen = 0.9;
      tremble = 0.4;
      browAng = -0.55;
      eyeScale = 1.15;
      bob = Math.abs(Math.sin(t * 13)) * 0.02;
    } else if (st === 'chase') {
      const punch = this.punchT > 0 ? Math.sin(clamp(this.punchT / 0.45, 0, 1) * Math.PI) : 0;
      body.hipRx = -Math.sin(phase) * 0.95 * (1 - punch);
      body.kneeRx = 0.25 + Math.max(0, Math.sin(phase + 0.75)) * 0.85 * (1 - punch);
      body.armRx = punch > 0.01 ? -1.9 * punch - 0.3 * (1 - punch) : -0.55 - Math.sin(phase + Math.PI) * 0.35;
      body.armRz = punch > 0.01 ? 0.05 : 0.2;
      body.elbowRx = 1.4;
      bob = Math.abs(Math.sin(phase)) * 0.06 * (1 - punch);
      lean = 0.2 + punch * 0.3;
      mouthOpen = 0.85;
      browAng = -0.5;
      eyeScale = 1.15;
    } else if (st === 'down') {
      const k = clamp(t * 5, 0, 1);
      drop = 0.62 * k;
      body.torsoX = -Math.PI / 2 + 0.55 * k;
      body.hipRx = -1.15 * k;
      body.kneeRx = 0.75 * k;
      body.armRx = -0.25;
      body.armRz = 0.5 + 0.4 * k;
      body.elbowRx = 0.5;
      mouthOpen = 0.5;
      headPitch = 0.3 * k;
      browAng = 0.35;
      eyeScale = 1.2;
    } else if (st === 'lay' || st === 'sleep') {
      drop = 0.72;
      body.torsoX = -Math.PI / 2 + 0.04;
      body.hipRx = -Math.PI / 2 + 0.05;
      body.kneeRx = 0.12;
      body.armRx = 0;
      body.armRz = 0.55;
      body.elbowRx = 0.15;
      mouthOpen = st === 'sleep' ? 0.1 : 0.25;
      headPitch = 0.12;
      browAng = 0.1;
    }

    // ---- применяем ----
    const g = this.group;
    g.position.set(this.x + (tremble ? Math.sin(t * 46) * 0.012 * tremble : 0), this.y - drop + bob, this.z + (tremble ? Math.cos(t * 39) * 0.01 * tremble : 0));
    g.rotation.y = this.yaw;

    const tr = this.torso;
    tr.position.y = 0.94;
    tr.rotation.x = body.torsoX + lean + (tremble && st === 'cower' ? Math.sin(t * 40) * 0.015 * tremble : 0);
    tr.rotation.z = st === 'walk' ? Math.sin(phase) * 0.03 : st === 'flee' ? Math.sin(phase * 0.5) * 0.06 : 0;

    this.head.rotation.x = headPitch;
    this.head.rotation.y = headYaw;
    this.head.rotation.z = headRoll;

    // рот
    this.mouth.scale.set(1, 0.35 + mouthOpen * 0.85, 0.55 + mouthOpen * 0.45);
    // брови
    this.browL.rotation.z = -browAng;
    this.browR.rotation.z = browAng;
    // глаза
    this.eyeL.scale.setScalar(eyeScale);
    this.eyeR.scale.setScalar(eyeScale);

    // руки
    for (let i = 0; i < this.arms.length; i++) {
      const a = this.arms[i];
      const sgn = a.side;
      let rx = body.armRx * sgn;
      let rz = 0;
      if (armUp > 0 && st !== 'down' && st !== 'lay' && st !== 'sleep') {
        rz = -sgn * armUp * 2.45;
        rx = -0.35 - (armFlail ? Math.sin(this.panicPhase + (i ? Math.PI : 0)) * 0.45 * armFlail : 0.2);
      }
      if (body.armRz) rz += sgn * body.armRz;
      if (st === 'angry') {
        rx = -1.0 + Math.sin(t * 9 + i * 2) * 0.2;
        rz = sgn * 0.25;
      }
      if (st === 'down' || st === 'lay' || st === 'sleep') rz = sgn * body.armRz;
      a.shoulder.rotation.x = rx;
      a.shoulder.rotation.z = rz;
    }

    // ноги
    for (let i = 0; i < this.legs.length; i++) {
      const l = this.legs[i];
      const sgn = l.side;
      let hipRx = body.hipRx * sgn;
      let kneeRx = body.kneeRx;
      if (st === 'flee' || st === 'chase') {
        const ph = phase + (sgn > 0 ? 0 : Math.PI);
        hipRx = -Math.sin(ph) * (st === 'chase' ? 0.95 : 1.0);
        kneeRx = 0.2 + Math.max(0, Math.sin(ph + 0.8)) * (st === 'chase' ? 0.85 : 0.95);
      } else if (st === 'walk') {
        const ph = phase + (sgn > 0 ? 0 : Math.PI);
        hipRx = -Math.sin(ph) * 0.55 * clamp(speedFactor, 0.35, 1);
        kneeRx = 0.1 + Math.max(0, Math.sin(ph + 0.8)) * 0.55 * clamp(speedFactor, 0.25, 1);
      }
      l.hip.rotation.x = hipRx;
      // «колено»: сгибаем всю ногу вперёд-назад через небольшой доворот и подъём
      l.hip.position.y = 0.92 + Math.max(0, kneeRx - 0.2) * 0.06;
      l.hip.rotation.z = sgn * kneeRx * 0.12;
    }
  }

  _applyFlash() {
    const f = this.hitFlash;
    if (f <= 0 && !this._flashOn) return;
    this._flashOn = f > 0;
    for (const m of this._flashables) {
      m.emissive.setRGB(f * 0.7, f * 0.08, f * 0.08);
    }
  }

  /** Укус. Возвращает { killed }. */
  onBitten(ctx) {
    this.hp -= 1;
    this.hitFlash = 1;
    const killed = this.hp <= 0;
    this.stun = 0.32;
    this.anger = Math.min(1, this.anger + (this.tough ? 0.55 : 0.35));
    this.fear = 6;
    this.say(
      choice(
        this.cop
          ? ['АЙ! ПРЕСТУПНИК!', 'РУКИ ЗА СПИНУ!', 'ТЫ ЧТО, ПЁС?!']
          : this.tough
            ? ['ТЫ ЧЕГО, ПЁС?!', 'Я ТЕБЯ СЕЙЧАС!', 'ЭТО ЧТО БЫЛО?!']
            : ['А-А-А! МОЯ ЖОПА!', 'АЙ-АЙ-АЙ!', 'ОЙ!', 'ЗА ЧТО?!', 'МОЯ ЖОПА!!', 'БОЛЬНО ЖЕ!', 'МЕНЯ УКУСИЛИ!'],
      ),
      1.5,
    );
    // отскок вперёд от удара
    const dx = this.x - ctx.dog.x;
    const dz = this.z - ctx.dog.z;
    const d = Math.hypot(dx, dz) || 1;
    this.vx += (dx / d) * 2.5;
    this.vz += (dz / d) * 2.5;
    if (killed) {
      this.setState('down');
      this.velY = 2.4;
      this.stun = 99;
    } else {
      this.anger = Math.min(1, this.anger + 0.35);
      this.setState(this.tough && this.anger > 0.55 ? 'angry' : 'flee');
    }
    return { killed };
  }

  /** Сбить с ног испугом (вой/рык). */
  knockDown(ctx) {
    if (this.state === 'down' || this.state === 'lay') return false;
    this.stun = 1.2;
    this.anger = 0;
    this.fear = 0;
    this.say(choice(['АААА!', 'МАМОЧКА!', 'ПАДАЮ!', 'НЕ НАДО!']), 1.4);
    this.hp = Math.max(1, this.hp);
    this.setState('down');
    this.velY = 2.8;
    const dx = this.x - ctx.dog.x;
    const dz = this.z - ctx.dog.z;
    const d = Math.hypot(dx, dz) || 1;
    this.vx = (dx / d) * 5.5;
    this.vz = (dz / d) * 5.5;
    return true;
  }

  getBumPos(out = new THREE.Vector3()) {
    const s = this.arch.scale;
    const backX = -Math.sin(this.yaw) * 0.28 * s;
    const backZ = -Math.cos(this.yaw) * 0.28 * s;
    const y = this.y + (this.state === 'down' || this.state === 'lay' ? 0.35 : 1.0) * s;
    out.set(this.x + backX, y, this.z + backZ);
    return out;
  }

  dispose() {
    this.scene.remove(this.group);
    this.group.traverse((o) => {
      if (o.isMesh) o.geometry?.dispose?.();
      if (o.isSprite) {
        o.material?.map?.dispose?.();
        o.material?.dispose?.();
      }
    });
    for (const m of Object.values(this.mats || {})) m.dispose?.();
  }
}

// ---------- менеджер горожан ----------
export class HumanManager {
  constructor(scene, city, sfx) {
    this.scene = scene;
    this.city = city;
    this.sfx = sfx;
    this.list = [];
    this.maxCount = 36;
    this.rng = Math.random;
  }

  spawnInitial(count = 30) {
    for (let k = 0; k < count; k++) this.spawnOne(this.rng);
  }

  pickArchetypeForSpawn() {
    for (let tries = 0; tries < 8; tries++) {
      const arch = pickArchetype(this.rng);
      if (arch.cop && this.list.filter((h) => h.cop).length >= 5) continue;
      if (arch.tough && this.list.filter((h) => h.tough).length >= 9) continue;
      return arch;
    }
    return ARCHETYPES[0];
  }

  spawnOne(rng = Math.random, nearX = null, nearZ = null) {
    if (this.list.length >= this.maxCount) return null;
    const city = this.city;
    const half = city.halfSize || CITY_HALF || 190;
    const bound = city.bound || CITY_BOUND || half - 2.5;
    let bx;
    let bz;
    for (let tries = 0; tries < 14; tries++) {
      if (nearX != null && tries < 8) {
        const a = rng() * TAU;
        const d = 18 + rng() * 18;
        bx = nearX + Math.cos(a) * d;
        bz = nearZ + Math.sin(a) * d;
      } else {
        bx = (rng() * 2 - 1) * (half * 0.9);
        bz = (rng() * 2 - 1) * (half * 0.9);
      }
      if (Math.abs(bx) < bound - 4 && Math.abs(bz) < bound - 4) break;
    }
    const b = city.blockIndexAt(bx, bz);
    const nr = city.nearestRingPoint(bx, bz);
    const p = city.ringPoint(nr.i, nr.j, nr.t);
    const arch = this.pickArchetypeForSpawn();
    const dir = rng() < 0.5 ? 1 : -1;
    const h = new Human(
      this.scene,
      { x: p.x, z: p.z, yaw: Math.atan2(p.tx * dir, p.tz * dir) },
      { rng, archetype: arch, ringBlock: nr.j * 5 + nr.i, ringT: nr.t, ringDir: dir },
    );
    this.list.push(h);
    return h;
  }

  /** Убирает «мёртвых» (лежачих) и поддерживает население. */
  update(dt, ctx) {
    // подчищаем давно лежащих, чтобы не копились
    for (let i = this.list.length - 1; i >= 0; i--) {
      const h = this.list[i];
      if (h.state === 'down' && h.stateTime > 14) {
        h.dispose();
        this.list.splice(i, 1);
      }
    }
    const wanted = Math.min(this.maxCount, 30);
    if (this.list.length < wanted) {
      this.spawnOne(Math.random, ctx.dog.x, ctx.dog.z);
    }
    const fullCtx = { ...ctx, humans: this.list };
    for (const h of this.list) h.update(dt, fullCtx);
  }

  dispose() {
    for (const h of this.list) h.dispose();
    this.list = [];
  }
}
