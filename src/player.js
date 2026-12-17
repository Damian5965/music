// Игрок-собака: физика движения, роутинг ВСЕХ анимаций модели, укусы, прыжки, сон, плавание.
import * as THREE from 'three';
import { CONFIG } from './config.js';
import { clamp, damp, dampAngle, angleDelta, rand, choice, TAU } from './utils.js';

const DEFAULT_ATTACKS = ['attack1', 'attack2', 'attack3'];

let G_TURN_YAW = 0;

export class Player {
  constructor(dogModel, city, sfx, fx) {
    this.dog = dogModel;
    this.city = city;
    this.sfx = sfx;
    this.fx = fx;

    // позиция (центр тела)
    this.x = 0;
    this.z = 0;
    this.y = 0;
    this.velY = 0;
    this.yaw = 0; // куда смотрит нос: forward = (sin yaw, cos yaw)
    this.facingVelYaw = 0; // направление движения
    this.vx = 0;
    this.vz = 0;
    this.grounded = true;
    this.inWater = false;
    this.waterDepth = 0;
    this.yawRate = 0;

    this.hp = CONFIG.PLAYER.hp;
    this.maxHp = CONFIG.PLAYER.hp;
    this.alive = true;
    this.deadT = 0;
    this.invuln = 0;

    // режимы/таймеры
    this.busy = 0; // блокировка одно-шотов (сек)
    this.busyKind = null;
    this.attackIdx = 0;
    this.attackComboT = 0;
    this.pendingBite = null; // { t, hit:Set, isLast }
    this.lunge = 0; // кратковременный рывок при укусе
    this.growlT = 0;
    this.growlHold = 0;
    this.howling = false;
    this.sleepState = null; // null | 'lay' | 'sleep' | 'wake'
    this.sleepT = 0;
    this.scratchT = 0;
    this.eatT = 0;
    this.hurtT = 0;
    this.jumpT = 0;
    this.stuckT = 0;
    this.stepPhase = 0;

    // текущая анимация/режим для HUD
    this.mode = 'idle';
    this.animLabel = '—';
    this.speed = 0;
    this.lastGroundedY = 0;
  }

  reset(x = 0, z = 0, yaw = 0) {
    this.x = x;
    this.z = z;
    this.y = this.city.groundY(x, z);
    this.yaw = yaw;
    this.yawRate = 0;
    this.vx = 0;
    this.vz = 0;
    this.velY = 0;
    this.grounded = true;
    this.inWater = false;
    this.waterDepth = 0;
    this.attackIdx = 0;
    this.attackComboT = 0;
    this.attackCooldown = 0;
    this.lunge = 0;
    this.jumpAction = null;
    this.wakeStage = 0;
    this.hp = this.maxHp;
    this.alive = true;
    this.deadT = 0;
    this.invuln = 1.2;
    this.busy = 0;
    this.busyKind = null;
    this.pendingBite = null;
    this.growlT = 0;
    this.growlHold = 0;
    this.howling = false;
    this.sleepState = null;
    this.scratchT = 0;
    this.eatT = 0;
    this.hurtT = 0;
    this.jumpT = 0;
    this.dog.setFacing(this.yaw);
    this.dog.root.position.set(this.x, this.y, this.z);
    this.playIdle();
  }

  get pos() {
    return { x: this.x, z: this.z };
  }

  get isThreat() {
    // собака «страшная» для горожан, когда бежит/кусает/рычит/воет
    return (
      this.speed > 3.2 ||
      this.busyKind === 'attack' ||
      this.busyKind === 'hurt' ||
      this.growlT > 0 ||
      this.howling ||
      (this.busyKind === 'jump' && Math.abs(this.velY) > 0.1)
    );
  }

  get growling() {
    return this.growlT > 0;
  }

  // ---------- анимационные хелперы ----------
  _play(name, opts) {
    if (!name) return false;
    const a = this.dog.play(name, opts);
    if (a) {
      this.animLabel = name;
      return true;
    }
    return false;
  }

  /** Проигрывает первую доступную роль из списка; возвращает имя или null. */
  _playRole(roles, opts) {
    const name = this.dog.playFirstRole(roles, opts);
    if (name) this.animLabel = name;
    return name;
  }

  playIdle() {
    this.mode = 'idle';
    if (this.dog.isProcedural) return;
    this._playRole(['idle', 'walk', 'other'], { loop: true, restart: false, fade: 0.25 });
  }

  // ---------- ввод/сенсоры ----------
  /** Относительное направление: 0..1 где 0 — впереди, PI — сзади. */
  _relAngle(tx, tz) {
    return angleDelta(this.yaw, Math.atan2(tx - this.x, tz - this.z));
  }

  // ---------- главный апдейт ----------
  update(dt, input, camYaw, ctx) {
    this.invuln = Math.max(0, this.invuln - dt);
    this.attackComboT = Math.max(0, this.attackComboT - dt);
    this.attackCooldown = Math.max(0, (this.attackCooldown || 0) - dt);
    this.growlT = Math.max(0, this.growlT - dt);

    // ---- вода ----
    const wd = this.city.waterDepth(this.x, this.z);
    this.waterDepth = wd;
    const wasInWater = this.inWater;
    this.inWater = wd > 0.5;
    if (this.inWater && !wasInWater) {
      this.sfx.splash();
      for (let k = 0; k < 10; k++) this.fx.splash(this.x + rand(-0.5, 0.5), 0.8, this.z + rand(-0.5, 0.5), 1.3);
    }

    if (!this.alive) {
      this._updateDead(dt);
      return;
    }

    // ---- сон / лёжка ----
    if (this.sleepState) {
      this._updateSleep(dt, input);
      this._applyTransform(dt);
      // микшер анимаций должен продолжать тикать, иначе клипы «замирают»
      this.dog.update(dt, {
        speed: 0,
        mode: this.mode,
        moving: false,
        strafing: false,
        backward: false,
        inWater: this.inWater,
        yawRate: 0,
        vy: 0,
        t: performance.now() * 0.001,
      });
      return;
    }

    // ---- вход ----
    const k = input.keys;
    const forwardIn = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    const strafeIn = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    const shift = k.has('ShiftLeft') || k.has('ShiftRight');
    const ctrl = k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyX');
    const alt = k.has('AltLeft') || k.has('AltRight') || k.has('KeyQ');
    const hasMove = forwardIn !== 0 || strafeIn !== 0;

    // ---- разовые действия ----
    // Прыжок
    if (input.pressed('Space') && this.grounded && this.busy <= 0 && !this.inWater) {
      this._startJump(hasMove);
    }
    // Укус
    if ((input.mousePressed(0) || input.pressed('KeyJ')) && this.busyKind !== 'attack' && this.attackCooldown <= 0) {
      this._startAttack(ctx);
    }
    // Сон (лечь/встать)
    if (input.pressed('KeyC')) {
      this._startLay();
      return;
    }
    // Выть
    if (input.pressed('KeyH') && this.busy <= 0) {
      this._startHowl(ctx);
    }
    // Чесаться / есть
    if (input.pressed('KeyV') && this.busy <= 0) {
      this._startScratch();
    }
    if (input.pressed('KeyE') && this.busy <= 0) {
      this._startEat(ctx);
    }
    // Рычание/угроза (удержание)
    if (k.has('KeyG') && this.busy <= 0) {
      this.growlHold += dt;
      if (this.mode !== 'growl' && this.mode !== 'threat') {
        this.growlHold = 0;
        this.mode = 'growl';
        this.sfx.growl(0.45);
      } else if (this.mode === 'growl' && this.growlHold > 0.5) {
        // держим G дольше — переходим к «угрозе»
        this.mode = 'threat';
      }
      if (!this.dog.isProcedural) {
        if (this.mode === 'growl') {
          if (!this._route('growl', null, 1) && !this._route('attack', null, 1)) this._route('idle', null, 1);
        } else {
          if (!this._route('threat', null, 1) && !this._route('growl', null, 1)) this._route('idle', null, 1);
        }
      }
      this.growlT = Math.max(this.growlT, 0.4);
    } else if (this.mode === 'growl' || this.mode === 'threat') {
      this.mode = 'idle';
      this.growlT = 0;
    }
    // Застрял? — на дорогу
    if (input.pressed('KeyR')) {
      const nr = this.city.nearestRingPoint(this.x, this.z);
      const p = this.city.ringPoint(nr.i, nr.j, nr.t);
      this.x = p.x;
      this.z = p.z;
      this.vx = 0;
      this.vz = 0;
      this.y = this.city.groundY(this.x, this.z);
    }

    // если идёт одно-шот действие — обновляем и ограничиваем движение
    this.busy = Math.max(0, this.busy - dt);
    if (this.pendingBite) this._updatePendingBite(dt, ctx);
    if (this.busy <= 0 && this.busyKind) {
      const done = this.busyKind;
      this.busyKind = null;
      if (done === 'jump' && !this.grounded) this.busyKind = 'jump_air';
      if (done === 'attack' || done === 'howl' || done === 'scratch' || done === 'eat' || done === 'hurt') {
        // возвращаемся к локомоции
        this.mode = 'idle';
      }
      if (done === 'jump') {
        this.mode = 'idle';
      }
    }
    const locked = this.busyKind === 'attack' || this.busyKind === 'howl' || this.busyKind === 'scratch' || this.busyKind === 'eat';
    if (this.busyKind === 'jump_air' && this.grounded) this.busyKind = null;
    const hurtLock = this.busyKind === 'hurt';
    this.lunge = Math.max(0, this.lunge - dt * 4.5);

    // ---- скорости ----
    const S = CONFIG.SPEED;
    let targetSpeed = 0;
    let wishX = 0;
    let wishZ = 0;
    const faceYaw = this.yaw;

    // Alt + A/D без W/S — разворот на месте (клипы turnleft/turnright)
    const turnInPlace = alt && !this.inWater && forwardIn === 0 && strafeIn !== 0;
    if (!locked && !hurtLock && !turnInPlace) {
      if (alt && hasMove && !this.inWater) {
        // режим «боком/назад»: движение относительно носа
        const fx = Math.sin(this.yaw);
        const fz = Math.cos(this.yaw);
        const rx = -Math.cos(this.yaw);
        const rz = Math.sin(this.yaw);
        wishX = fx * forwardIn + rx * strafeIn;
        wishZ = fz * forwardIn + rz * strafeIn;
        const len = Math.hypot(wishX, wishZ) || 1;
        wishX /= len;
        wishZ /= len;
        let base = forwardIn < 0 ? S.walk : S.trot;
        if (shift) base *= 1.35;
        if (ctrl) base = S.sneak;
        targetSpeed = base * (forwardIn < 0 ? 0.75 : 1);
        // при движении боком/назад корпус не разворачиваем
      } else if (hasMove) {
        // движение относительно камеры
        const fx = Math.sin(camYaw);
        const fz = Math.cos(camYaw);
        const rx = -Math.cos(camYaw);
        const rz = Math.sin(camYaw);
        wishX = fx * forwardIn + rx * strafeIn;
        wishZ = fz * forwardIn + rz * strafeIn;
        const len = Math.hypot(wishX, wishZ) || 1;
        wishX /= len;
        wishZ /= len;
        if (this.inWater) targetSpeed = CONFIG.ANIM_SPEED.swim;
        else if (ctrl) targetSpeed = S.sneak;
        else if (shift) targetSpeed = S.run;
        else targetSpeed = S.trot;
      }
    }

    // плавание: нельзя бежать, скорость ограничена
    if (this.inWater) targetSpeed = Math.min(targetSpeed, CONFIG.ANIM_SPEED.swim);

    // укус: короткий рывок вперёд
    if (this.lunge > 0) {
      targetSpeed = Math.max(targetSpeed, 3.2);
      wishX = Math.sin(this.yaw);
      wishZ = Math.cos(this.yaw);
    }

    // ---- поворот ----
    let wantYaw = this.yaw;
    if (turnInPlace && !locked && !hurtLock) {
      // держим «желаемый» курс, чтобы damp ниже его не оттягивал назад
      G_TURN_YAW -= strafeIn * dt * 2.6;
      wantYaw = G_TURN_YAW;
    } else if (this.pendingBite || this.busyKind === 'howl' || this.busyKind === 'scratch' || this.busyKind === 'eat' || hurtLock) {
      wantYaw = this.yaw;
    } else if (alt && hasMove && !this.inWater) {
      // в режиме Alt направление носа задаём «как идём вперёд», либо A/D слегка подруливают
      wantYaw = this.yaw + strafeIn * dt * 0.0;
    } else if (hasMove) {
      wantYaw = Math.atan2(wishX, wishZ);
    }
    if (!turnInPlace) G_TURN_YAW = this.yaw;
    const prevYaw = this.yaw;
    let turnRate = 10;
    if (this.inWater) turnRate = 5;
    // на галопе — более плавные, «широкие» повороты (заодно включаются runleft/runright)
    if (!this.inWater && (shift || this.speed > 7.4)) turnRate = 5.2;
    // в прыжке меньше управляемости
    if (!this.grounded) turnRate = 3.5;
    if (this.pendingBite) turnRate = 1.5;
    if (turnInPlace) turnRate = 30;
    this.yaw = dampAngle(this.yaw, wantYaw, turnRate, dt);
    this.yawRate = damp(this.yawRate, angleDelta(prevYaw, this.yaw) / Math.max(dt, 1e-4), 12, dt);

    // ---- горизонтальная скорость ----
    const accel = this.pendingBite ? 30 : this.grounded ? (shift ? 8.5 : 10) : 2.2;
    const brake = 12;
    const tvx = wishX * targetSpeed;
    const tvz = wishZ * targetSpeed;
    if (targetSpeed > 0.01) {
      this.vx = damp(this.vx, tvx, accel, dt);
      this.vz = damp(this.vz, tvz, accel, dt);
    } else {
      this.vx = damp(this.vx, 0, brake, dt);
      this.vz = damp(this.vz, 0, brake, dt);
    }

    // ---- гравитация / вертикаль ----
    if (this.busyKind === 'jump' && this.grounded) {
      // ещё не оторвались — ждём
    }
    if (!this.grounded) {
      this.velY -= 19 * dt;
      this.y += this.velY * dt;
    }
    // поверхность
    let groundY = this.city.groundY(this.x, this.z);
    if (this.inWater) groundY = 0.58; // плаваем на поверхности пруда
    if (this.y <= groundY + 0.001 && this.velY <= 0) {
      if (!this.grounded && !this.inWater) {
        // приземление
        this.fx.dust(this.x, groundY + 0.05, this.z, 1.3);
        this.fx.dust(this.x + 0.3, groundY + 0.05, this.z, 1.1);
        this.sfx.step(true);
      }
      this.y = groundY;
      this.velY = 0;
      this.grounded = true;
    } else if (this.y > groundY + 0.001) {
      this.grounded = false;
    } else {
      this.y = damp(this.y, groundY, 16, dt);
    }
    if (this.inWater) {
      this.y = 0.58 + Math.sin(performance.now() * 0.003) * 0.03;
      this.grounded = true;
      this.velY = 0;
    }

    // ---- перемещение с коллизиями ----
    const r = CONFIG.PLAYER.radius;
    let nx = this.x + this.vx * dt;
    let nz = this.z + this.vz * dt;
    // в воде стены/деревья всё ещё мешают; бортик пруда — проходим (чаша не коллайдер)
    const res = this.city.resolve(nx, nz, r, { ignore: this.inWater ? WATER_IGNORE : undefined });
    if (res.hit && res.hitKind !== 'building' && res.hitKind !== 'fountain') {
      // мягко скользим вдоль мелких препятствий
    }
    this.x = res.x;
    this.z = res.z;

    // столкновение с людьми (не проходим сквозь)
    if (ctx && ctx.humans) {
      for (const h of ctx.humans) {
        if (!h.active) continue;
        const ox = this.x - h.x;
        const oz = this.z - h.z;
        const rr = r + h.radius;
        const d2 = ox * ox + oz * oz;
        if (d2 < rr * rr && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          this.x += (ox / d) * (rr - d) * 0.6;
          this.z += (oz / d) * (rr - d) * 0.6;
        }
      }
    }

    this.speed = Math.hypot(this.vx, this.vz);

    // ---- пыль/брызги из-под лап ----
    if (this.inWater) {
      if (this.speed > 0.8 && Math.random() < dt * 14) {
        this.fx.splash(this.x - Math.sin(this.yaw) * 0.5 + rand(-0.3, 0.3), 0.72, this.z - Math.cos(this.yaw) * 0.5 + rand(-0.3, 0.3), 0.6);
      }
    } else if (this.grounded && this.speed > 2.2) {
      this.stepPhase += dt * this.speed;
      if (this.stepPhase > 2.6) {
        this.stepPhase = 0;
        this.fx.dust(this.x - Math.sin(this.yaw) * 0.45, this.y + 0.04, this.z - Math.cos(this.yaw) * 0.45, 0.8 + this.speed * 0.05);
        if (this.speed > 6) this.sfx.step(this.speed > 8.5);
      }
    }

    // ---- выбор анимации ----
    this._routeAnimation(dt, { forwardIn, strafeIn, shift, ctrl, alt, hasMove });

    this._applyTransform(dt);

    // передаём состояние в модель для процедурных добавок
    const st = {
      speed: this.speed,
      mode: this.mode,
      moving: this.speed > 0.3,
      strafing: alt && strafeIn !== 0,
      backward: alt && forwardIn < 0,
      inWater: this.inWater,
      yawRate: this.yawRate,
      vy: this.velY,
      t: performance.now() * 0.001,
    };
    this.dog.update(dt, st);
    if (this.dog.isProcedural && this.pendingBite) {
      const p = this.pendingBite;
      this.dog.setProcAttack(1 - clamp(p.t / p.total, 0, 1));
    }
  }

  _applyTransform() {
    this.dog.setFacing(this.yaw);
    let y = this.y;
    if (this.inWater) y = 0.58 - 0.28; // тело чуть утоплено
    this.dog.root.position.set(this.x, y, this.z);
  }

  // ---------- маршрутизация анимаций ----------
  _routeAnimation(dt, inp) {
    if (this.busyKind === 'attack' || this.busyKind === 'howl' || this.busyKind === 'scratch' || this.busyKind === 'eat' || this.busyKind === 'hurt') {
      return; // одно-шоты уже проигрываются
    }
    if (this.dog.isProcedural) {
      // процедурному режиму достаточно mode
      if (this.growlT > 0) return;
      if (!this.grounded) {
        this.mode = 'jump';
        return;
      }
      if (this.inWater) {
        this.mode = 'swim';
        return;
      }
      if (this.speed < 0.25) this.mode = 'idle';
      else if (inp.ctrl && !inp.shift) this.mode = 'sneak';
      else if (inp.alt && inp.forwardIn < 0) this.mode = 'backward';
      else if (this.speed < 2.3) this.mode = 'walk';
      else if (this.speed < 7.6) this.mode = 'trot';
      else this.mode = 'run';
      return;
    }
    if (this.growlT > 0 && (this.mode === 'growl' || this.mode === 'threat')) return;

    const speed = this.speed;
    const useStrafing = inp.alt && inp.hasMove && !this.inWater;
    const moving = speed > 0.3;

    if (!this.grounded && this.busyKind === 'jump') {
      // в воздухе держим прыжковый клип (или jmpinplace, если прыгали с места)
      if (this.jumpAction === 'jmpinplace') {
        const nm = this.dog.findClip('jmpinplace') || this.dog.findClip('jumpinplace');
        if (nm && this.dog.currentName !== nm) this._play(nm, { loop: false, clampEnd: true, fade: 0.08 });
      }
      this.mode = 'jump';
      return;
    }
    if (!this.grounded && this.jumpAction === 'jmpinplace') {
      this.mode = 'jump';
      return;
    }
    if (this.inWater) {
      const side = !moving ? null : Math.abs(this.yawRate) > 1.0 ? (this.yawRate > 0 ? 'left' : 'right') : null;
      if (!this._route('swim', side, 1) && !this._route('swim', null, 1)) this.playIdle();
      this.mode = 'swim';
      return;
    }

    if (!moving) {
      // на месте — повороты на месте (если есть в модели), иначе idle
      if (Math.abs(this.yawRate) > 1.4) {
        const side = this.yawRate > 0 ? 'left' : 'right';
        if (this._route('turn', side, 1)) {
          this.mode = 'turn';
          return;
        }
      }
      this.playIdle();
      return;
    }

    if (useStrafing) {
      const fwd = inp.forwardIn;
      const str = inp.strafeIn;
      let base;
      if (inp.ctrl) base = 'sneak';
      else if (inp.shift) base = 'run';
      else if (speed < 2.3 && fwd > 0) base = 'walk';
      else base = 'trot';
      let ok = false;
      if (fwd < 0 && str === 0) {
        ok = this._route('backward', null, 1);
      } else if (fwd < 0 && str > 0) {
        ok = this._route('backward', 'left', 1) || this._route('backward', null, 1);
      } else if (fwd < 0 && str < 0) {
        ok = this._route('backward', 'right', 1) || this._route('backward', null, 1);
      } else if (str > 0) {
        ok = this._route(base, 'left', 1) || this._route(base, null, 1);
      } else if (str < 0) {
        ok = this._route(base, 'right', 1) || this._route(base, null, 1);
      } else {
        ok = this._route(base, null, 1);
      }
      if (!ok) {
        this._route('walk', null, 1);
      }
      this.mode = 'strafe';
      return;
    }

    // обычный бег вперёд; при резком повороте — направленные варианты
    let entry;
    if (inp.ctrl && speed < CONFIG.SPEED.walk) entry = 'sneak';
    else if (speed < 2.3) entry = 'walk';
    else if (speed < 7.6) entry = 'trot';
    else entry = 'run';
    const side = Math.abs(this.yawRate) > 1.1 && speed > 3.0 ? (this.yawRate > 0 ? 'left' : 'right') : null;
    const chains = {
      sneak: ['sneak', 'walk', 'trot', 'idle'],
      walk: ['walk', 'trot', 'idle'],
      trot: ['trot', 'walk', 'run', 'idle'],
      run: ['run', 'trot', 'walk', 'idle'],
    };
    const chain = chains[entry] || [entry, 'idle'];
    let ok = false;
    if (side) ok = this._route(entry, side, 1);
    if (!ok) {
      for (const role of chain) {
        if (this._route(role, null, 1, entry === role)) {
          ok = true;
          break;
        }
      }
    }
    if (!ok) this.playIdle();
    this.mode = entry;
  }

  /**
   * Ищет имя клипа для роли (+ вариант 'left'/'right'/null) и запускает/поддерживает лууп.
   * Возвращает true, если анимация найдена.
   */
  _route(role, variant = null, timeScale = 1, applySpeedFit = true) {
    if (this.dog.isProcedural) return true;
    const name = this._findName(role, variant);
    if (!name) return false;
    let ts = timeScale;
    if (applySpeedFit) {
      const baseRole = role.replace(/(left|right)$/, '');
      const nominal = CONFIG.ANIM_SPEED[baseRole];
      if (nominal && baseRole !== 'idle' && baseRole !== 'turn') ts *= clamp(this.speed / nominal, 0.55, 1.8);
    }
    if (role === 'idle' || role === 'turn' || role === 'jmpinplace') ts = 1;
    if (role.startsWith('turn')) ts = 1;
    if (this.dog.currentName === name && this.dog.current) {
      this.dog.current.setEffectiveTimeScale(ts);
      this.animLabel = name;
      return true;
    }
    this._play(name, { loop: true, speed: ts, fade: 0.2, restart: false });
    return true;
  }

  _findName(role, variant = null) {
    // «похожие» роли: если у модели нет, например, deathleft, берём death / lay / sleep
    const FB = {
      deathleft: ['death', 'lay', 'sleep'],
      deathright: ['death', 'lay', 'sleep'],
      death: ['lay', 'sleep'],
      walkleft: ['walk'],
      walkright: ['walk'],
      trotleft: ['trot'],
      trotright: ['trot'],
      runleft: ['run', 'trot'],
      runright: ['run', 'trot'],
      sneakleft: ['sneak'],
      sneakright: ['sneak'],
      backwardleft: ['backward'],
      backwardright: ['backward'],
      swimleft: ['swim'],
      swimright: ['swim'],
      turnleft: ['turn'],
      turnright: ['turn'],
      hurtleft: ['damageleft', 'hurt', 'damage'],
      hurtright: ['damageright', 'hurt', 'damage'],
      jmpinplace: ['jump'],
    };
    // составные (deathleft/deathright/…) идут через resolveRole
    if (this.dog.resolveRole) {
      const hit = this.dog.resolveRole(role, variant, FB[role] || []);
      if (hit) return hit;
      if (variant) return null;
    }
    const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
    const baseRole = norm(role).replace(/(left|right)$/, '');
    const list = this.dog.namesByRole(role);
    // 1) направленный вариант (walkleft / sneaking_right / RunLeft…)
    if (variant) {
      const want = baseRole + variant;
      const hit = this.dog.findClip(want);
      if (hit && norm(hit).includes(variant) && norm(hit).includes(baseRole)) return hit;
      if (list && list.length) {
        const alt = list.find((n) => norm(n) === want) || list.find((n) => norm(n).includes(variant) && norm(n).includes(baseRole));
        if (alt) return alt;
      }
      return null;
    }
    // 2) базовая (без направления) версия
    if (list && list.length) {
      return (
        list.find((n) => norm(n) === norm(role)) ||
        list.find((n) => norm(n) === baseRole) ||
        list.find((n) => !/(left|right)/.test(norm(n)) && norm(n).includes(baseRole)) ||
        list.find((n) => !/(left|right)/.test(norm(n))) ||
        list[0]
      );
    }
    // 3) роли нет, но клип с таким именем может существовать (например, отдельный 'threat')
    const hit = this.dog.findClip(norm(role));
    return hit || null;
  }
}

const WATER_IGNORE = new Set(['tree', 'lamp', 'bench', 'cart', 'car']);

// добавляем методы действий отдельно, чтобы не раздувать update
Player.prototype._startJump = function (moving) {
  this.grounded = false;
  this.velY = 7.2;
  this.y += 0.02;
  this.busy = 0.28;
  this.busyKind = 'jump';
  this.jumpT = 0.28;
  this.sfx.jump();
  this.fx.dust(this.x, this.y + 0.05, this.z, 1.1);
  this.mode = 'jump';
  if (!this.dog.isProcedural) {
    // на ходу — обычный прыжок (с движением вперёд), с места — прыжок на месте (jmpinplace)
    const wantInPlace = !moving;
    let name = null;
    if (wantInPlace) name = this.dog.findClip('jmpinplace') || this.dog.findClip('jumpinplace') || this.dog.findClip('jump');
    else name = this.dog.findClip('jump') || this.dog.findClip('jumpup') || this.dog.findClip('jmpinplace') || this.dog.findClip('jumpinplace');
    if (!name) {
      const roles = wantInPlace ? ['jump', 'trot', 'idle'] : ['jump', 'trot', 'idle'];
      name = this.dog.playFirstRole(roles, { loop: false, clampEnd: true, fade: 0.08 });
    } else {
      this.dog.play(name, { loop: false, clampEnd: true, fade: 0.08 });
      this.animLabel = name;
    }
    // если это «на месте»-клип, держим его до приземления
    this.jumpAction = name && /inplace/i.test(name) ? 'jmpinplace' : 'jump';
  }
};

Player.prototype._startAttack = function (ctx) {
  // выбираем анимацию: все клипы роли attack (attack1/2/3, attack, bite…) по кругу;
  // недостающие (например, в модели их меньше, чем кликов) докручиваем из «соседней» роли
  let names = this.dog.isProcedural ? [] : this.dog.namesByRole('attack').slice();
  if (!this.dog.isProcedural) {
    // добавляем клипы, чьи имена начинаются с attack/attackN, даже если роль ушла в другую корзину
    for (const c of this.dog.clips) {
      if (/^attack/i.test(String(c.name).replace(/[^a-z0-9]/gi, '')) && !names.includes(c.name)) names.push(c.name);
    }
  }
  let name = null;
  if (names.length) {
    // предпочитаем attack1..3 в порядке, остальные — по кругу
    const ordered = [];
    for (const d of DEFAULT_ATTACKS) {
      const nm = names.find((n) => n.toLowerCase() === d || n.toLowerCase() === 'attack' + d.slice(-1));
      if (nm) ordered.push(nm);
    }
    for (const n of names) if (!ordered.includes(n)) ordered.push(n);
    name = ordered[this.attackIdx % ordered.length];
    this.attackIdx++;
  }
  let dur = 0.42;
  if (name) {
    const a = this.dog.play(name, { loop: false, clampEnd: true, fade: 0.08, speed: 1.25 });
    this.animLabel = name;
    dur = clamp((a ? a.getClip().duration : 0.5) / 1.25, 0.28, 0.85);
  } else if (!this.dog.isProcedural) {
    // нет клипов атаки — короткий импровизированный выпад
    this._playRole(['run', 'trot', 'walk', 'idle'], { loop: true, restart: false });
  }
  this.busy = dur;
  this.busyKind = 'attack';
  this.attackCooldown = dur + 0.02;
  this.mode = 'attack';
  this.lunge = 0.2;
  this.sfx.bite();
  // урон применяем в момент «смыкания челюстей»; запоминаем точку, куда был совершён выпад
  this.pendingBite = {
    t: dur * 0.42,
    total: dur,
    done: false,
    hit: new Set(),
    ctx,
    x: this.x,
    z: this.z,
    yaw: this.yaw,
    lungeX: Math.sin(this.yaw),
    lungeZ: Math.cos(this.yaw),
  };
};

Player.prototype._updatePendingBite = function (dt, ctx) {
  const p = this.pendingBite;
  p.t -= dt;
  if (p.t > 0) return;
  this.pendingBite = null;
  const range = CONFIG.BITE.range + (this.dog._dims ? this.dog._dims.L * 0.05 : 0);
  const cosArc = CONFIG.BITE.arcCos;
  // выпад делался из точки (p.x, p.z) в направлении p.yaw — целимся оттуда,
  // даже если собака уже немного проехала вперёд
  const fx = Math.sin(p.yaw);
  const fz = Math.cos(p.yaw);
  const mt = this.dog.isProcedural ? 0.3 : 0.45; // насколько вперёд смещена «пасть» от точки старта выпада
  const mx = p.x + fx * mt;
  const mz = p.z + fz * mt;
  // насколько далеко собака уже «провалилась» за цель по инерции — тоже учитываем
  const overreach = Math.max(0, (this.x - p.x) * fx + (this.z - p.z) * fz);
  const R = range + overreach;
  let best = null;
  let bestD = 1e9;
  for (const h of ctx.humans) {
    if (!h.alive) continue;
    const dx = h.x - mx;
    const dz = h.z - mz;
    const d = Math.hypot(dx, dz);
    if (d > R + h.radius) continue;
    // угол между носом и целью
    const dot = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
    if (dot < cosArc && d > 0.9) continue;
    // сзади кусать не даём (кроме очень близко)
    if (d < bestD) {
      bestD = d;
      best = h;
    }
  }
  if (best && best.biteable) {
    const res = ctx.onDogBite(best, this);
    // отдача
    this.vx *= 0.35;
    this.vz *= 0.35;
    if (res && res.killed) this.sfx.yelp(1.25);
  } else {
    // мимо — лёгкий щелчок
    if (Math.random() < 0.5) this.sfx.bark(1.15);
  }
};

Player.prototype._startHowl = function (ctx) {
  const name = this.dog.isProcedural ? null : this._playRole(['howl', 'growl', 'threat'], { loop: false, clampEnd: true, fade: 0.15 });
  const dur = name ? clamp(this.dog.actions.get(name).getClip().duration, 0.9, 3.2) : 1.6;
  this.busy = dur;
  this.busyKind = 'howl';
  this.howling = true;
  this.mode = 'howl';
  this.sfx.howl();
  ctx.onHowl?.(this, 15.5);
  setTimeout(() => {
    this.howling = false;
  }, dur * 900);
};

Player.prototype._startScratch = function () {
  const name = this.dog.isProcedural ? null : this._playRole(['scratch'], { loop: false, clampEnd: true, fade: 0.12 });
  const dur = name ? clamp(this.dog.actions.get(name).getClip().duration, 0.5, 2.2) : 1.2;
  this.busy = dur;
  this.busyKind = 'scratch';
  this.mode = 'scratch';
  this.sfx.step(false);
};

Player.prototype._startEat = function (ctx) {
  // если рядом приз-хотдог — съедаем, иначе просто жуём/чешемся
  const cart = ctx.findPrize?.(this.x, this.z, 3.6);
  let ate = false;
  if (cart) {
    cart.taken = true;
    ate = true;
    ctx.onEatPrize?.(cart, this);
  }
  const name = this.dog.isProcedural ? null : this._playRole(ate ? ['eat', 'scratch', 'idle'] : ['eat', 'scratch', 'growl', 'idle'], { loop: false, clampEnd: true, fade: 0.12 });
  const dur = name ? clamp(this.dog.actions.get(name).getClip().duration, 0.6, 2.6) : 1.1;
  this.busy = dur;
  this.busyKind = 'eat';
  this.mode = 'eat';
  this.eatT = dur;
  this.sfx.munch();
};

Player.prototype._startLay = function () {
  this.sleepState = 'lay';
  this.sleepT = 0;
  this.vx = 0;
  this.vz = 0;
  this.growlT = 0;
  this.mode = 'lay';
  if (!this.dog.isProcedural) {
    // в модели может быть несколько клипов «лечь» (lay / idlelay) — чередуем их
    const lays = this.dog.namesByRole('lay');
    let nm = null;
    if (lays.length > 1) {
      const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
      // обычно сначала «lay»/«lie» (лечь), потом «idlelay»/«sit» — чередуем по кругу;
      // «sit» считаем хуже «lie» для роли «лечь»
      const rank = (n) => (/sit/.test(norm(n)) ? 1 : 0) * 100 + norm(n).length;
      const ordered = lays.slice().sort((a, b) => rank(a) - rank(b));
      this.layIdx = ((this.layIdx || 0) + 1) % ordered.length;
      // первый раз берём «чистый» lay, если он есть
      nm = ordered[(this.layIdx - 1 + ordered.length) % ordered.length];
      if (this._play(nm, { loop: false, clampEnd: true, fade: 0.2 })) {
        /* ok */
      } else nm = null;
    }
    if (!nm) nm = this._playRole(['lay', 'sleep', 'idle'], { loop: false, clampEnd: true, fade: 0.2 });
    const d = nm ? this.dog.actions.get(nm).getClip().duration : 1;
    this.layDur = clamp(d, 0.5, 2.5);
  } else {
    this.layDur = 1;
  }
};

Player.prototype._updateSleep = function (dt, input) {
  this.sleepT += dt;
  const k = input.keys;
  const wantWake = k.has('KeyW') || k.has('KeyS') || k.has('KeyA') || k.has('KeyD') || k.has('Space') || input.pressed('KeyC') || input.mousePressed(0);
  this.vx = 0;
  this.vz = 0;
  this.speed = 0;

  if (this.sleepState === 'lay') {
    const cur = this.dog.current;
    const clipEnd = cur ? cur.time >= cur.getClip().duration - 0.02 : true;
    const layDone = !this.dog.isProcedural ? clipEnd : this.sleepT > this.layDur;
    if (layDone) {
      if (!this.dog.isProcedural && this.dog.can('laytosleep')) {
        this.sleepState = 'tosleep';
        this.sleepT = 0;
        const nm = this._playRole(['laytosleep'], { loop: false, clampEnd: true, fade: 0.15 });
        this.tosleepDur = nm ? clamp(this.dog.actions.get(nm).getClip().duration, 0.4, 2.2) : 0.5;
      } else {
        this._enterSleep();
      }
    }
    if (wantWake) this._startWake();
  } else if (this.sleepState === 'tosleep') {
    const done = !this.dog.isProcedural && this.dog.current ? this.dog.current.time >= this.dog.current.getClip().duration - 0.02 : this.sleepT > this.tosleepDur;
    if (done) this._enterSleep();
    if (wantWake) this._startWake();
  } else if (this.sleepState === 'sleep') {
    // лечимся во сне
    this.hp = Math.min(this.maxHp, this.hp + dt * 9);
    this._snoreT = (this._snoreT || 0) - dt;
    if (this._snoreT <= 0) {
      this._snoreT = 1.9;
      this.sfx.snore();
      this.fx.smoke(this.x - Math.sin(this.yaw) * 0.3, this.y + 0.2, this.z - Math.cos(this.yaw) * 0.3, 2, [0.85, 0.9, 1.0]);
      if (this._onSnore) this._onSnore();
    }
    if (wantWake) this._startWake();
  } else if (this.sleepState === 'wake') {
    const clipDone = this.dog.current ? this.dog.current.time >= this.dog.current.getClip().duration - 0.03 : true;
    const getupName = (this.dog.byRole.get('getup') || [])[0];
    if (
      this.wakeStage === 0 &&
      !this.dog.isProcedural &&
      getupName &&
      this.dog.currentName !== getupName &&
      (clipDone || this.sleepT > 0.9)
    ) {
      this.wakeStage = 1;
      this._playRole(['getup'], { loop: false, clampEnd: true, fade: 0.15 });
      this.wakeStageT = 0;
    } else {
      this.wakeStageT = (this.wakeStageT || 0) + dt;
      const stageDone = this.wakeStage === 1 ? (clipDone && this.wakeStageT > 0.2) || this.wakeStageT > 1.6 : clipDone && this.sleepT > 0.2 || this.sleepT > 1.2;
      if (stageDone && this.sleepT > 0.25) {
        this.sleepState = null;
        this.playIdle();
      }
    }
  }
  // для процедурной собаки проставляем прогресс вставания
  if (this.dog.isProcedural && this.sleepState === 'wake') {
    this.dog.setProcGetup(clamp(this.sleepT / this.wakeDur, 0, 1));
  }
};

Player.prototype._enterSleep = function () {
  this.sleepState = 'sleep';
  this.sleepT = 0;
  this.mode = 'sleep';
  if (!this.dog.isProcedural) {
    const nm = this._playRole(['sleep'], { loop: true, fade: 0.2 }) || this._playRole(['lay'], { loop: true, fade: 0.2 }) || this._playRole(['idle'], { loop: true, fade: 0.2 });
    this.animLabel = nm || this.animLabel;
  }
  this.sfx.snore();
  if (this._onSleep) this._onSleep();
};

Player.prototype._startWake = function () {
  if (this.sleepState === 'wake') return;
  this.sleepState = 'wake';
  this.sleepT = 0;
  this.mode = 'getup';
  this.wakeStage = 0;
  if (!this.dog.isProcedural) {
    // у настоящего волка нет отдельных клипов «проснуться»: тогда просто встаём в idle
    const hasWake = this.dog.can('sleeptoidle') || this.dog.can('getup');
    const nm = this._playRole(hasWake ? ['sleeptoidle', 'getup', 'idle'] : ['idle'], { loop: false, clampEnd: true, fade: 0.15 });
    const d1 = nm && hasWake ? clamp(this.dog.actions.get(nm).getClip().duration, 0.25, 2.0) : 0.25;
    this.wakeDur = d1 + 0.2;
    if (!hasWake) {
      // нечего доигрывать — просыпаемся почти сразу, следующий кадр вернёт локомоцию
      this.dog.current && (this.dog.current.time = Math.max(0, this.dog.current.getClip().duration - 0.05));
    }
  } else {
    this.wakeDur = 0.7;
  }
};

/** Удар от человека. dirAngle — откуда пришёл удар (мировое направление от собаки к нападающему). */
Player.prototype.takeHit = function (dmg, fromX, fromZ, ctx) {
  if (this.invuln > 0 || !this.alive) return;
  this.hp -= dmg;
  this.invuln = 1.35;
  this.sleepState = null;
  this.sfx.whine();
  this.fx.stars(this.x, this.y + 1.2, this.z, 5, 0.8);
  const rel = this._relAngle(fromX, fromZ); // 0 = спереди, +PI/2 = справа? (angleDelta: >0 — вправо)
  // отбрасываем
  const dx = this.x - fromX;
  const dz = this.z - fromZ;
  const d = Math.hypot(dx, dz) || 1;
  this.vx += (dx / d) * 6.5;
  this.vz += (dz / d) * 6.5;

  // выбираем анимацию урона по направлению
  let name = null;
  if (!this.dog.isProcedural) {
    const opts = { loop: false, clampEnd: true, fade: 0.06 };
    if (Math.abs(rel) >= Math.PI * 2 / 3) {
      // удар сзади — реагируем как на фронтальный
      name = this._playRole(['hurtfront', 'hurt'], opts);
    } else if (rel >= Math.PI / 3) {
      name = this._playRole(['hurtleft'], opts) || this._playRole(['hurtright'], opts) || this._playRole(['hurtfront', 'hurt'], opts);
    } else if (rel <= -Math.PI / 3) {
      name = this._playRole(['hurtright'], opts) || this._playRole(['hurtleft'], opts) || this._playRole(['hurtfront', 'hurt'], opts);
    } else {
      name = this._playRole(['hurtfront'], opts) || this._playRole(['hurt'], opts);
    }
    if (!name) name = this._playRole(['hurtfront', 'hurtleft', 'hurtright', 'hurt'], opts);
    // у моделей без клипов урона (например, у волка) реакция — рычание/укус, в крайнем случае бег
    if (!name) name = this._playRole(['growl', 'attack'], { loop: false, clampEnd: true, fade: 0.06 });
    if (!name) name = this._playRole(['run', 'trot', 'walk'], { loop: true, restart: false });
  }
  const dur = name ? clamp(this.dog.actions.get(name).getClip().duration * 0.85, 0.3, 0.75) : 0.4;
  this.busy = dur;
  this.busyKind = 'hurt';
  this.hurtT = dur;
  this.mode = 'hurt';
  this.growlT = 0;
  if (this.hp <= 0) {
    this.hp = 0;
    this._die(rel, ctx);
  }
};

Player.prototype._die = function (rel, ctx) {
  this.alive = false;
  this.deadT = 0;
  this.busy = 0;
  this.busyKind = null;
  this.pendingBite = null;
  this.mode = 'dead';
  if (!this.dog.isProcedural) {
    // deathleft / deathright — по направлению удара, иначе любая
    const opts = { loop: false, clampEnd: true, fade: 0.1 };
    let name = null;
    const dlist = this.dog.namesByRole('death');
    const hasDir = this.dog.can('deathleft') || this.dog.can('deathright');
    // у моделей с двумя смертями (deathleft/deathright) — выбираем по стороне удара;
    // у моделей с одной (death) — играем её, а «направленные» имена не выдумываем
    if (hasDir) {
      if (rel < -Math.PI / 3) name = this._playRole(['deathright'], opts) || this._playRole(['deathleft'], opts);
      else if (rel > Math.PI / 3) name = this._playRole(['deathleft'], opts) || this._playRole(['deathright'], opts);
      else name = this._playRole(['deathleft'], opts) || this._playRole(['deathright'], opts);
    }
    if (!name && dlist.length) {
      // берём «безымянную» смерть (death), если она есть, иначе первую
      const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
      const plain = dlist.find((n) => norm(n) === 'death') || dlist.find((n) => !/(left|right)/.test(norm(n))) || dlist[0];
      if (this._play(plain, { loop: false, clampEnd: true, fade: 0.1 })) name = plain;
    }
    if (!name) {
      // нет смерти — ложимся/засыпаем (у волка это Lie), но не «сидим»: для смерти Sit не подходит
      const layList = [...this.dog.namesByRole('lay'), ...this.dog.namesByRole('sleep')];
      const notSit = layList.find((n) => /lie|lay|sleep|down/i.test(n) && !/sit/i.test(n));
      if (notSit && this._play(notSit, { loop: false, clampEnd: true, fade: 0.12 })) name = notSit;
      else name = this._playRole(['sleep', 'lay', 'hurtfront', 'idle'], opts);
    }
  }
  this.sfx.whine();
  ctx?.onDogDown?.();
};

Player.prototype._updateDead = function (dt) {
  this.deadT += dt;
  this.vx = damp(this.vx, 0, 6, dt);
  this.vz = damp(this.vz, 0, 6, dt);
  this.x += this.vx * dt;
  this.z += this.vz * dt;
  this.speed = Math.hypot(this.vx, this.vz);
  this.dog.setFacing(this.yaw);
  this.dog.root.position.set(this.x, this.y, this.z);
  this.dog.update(dt, { speed: 0, mode: this.dog.isProcedural ? 'lay' : 'idle', moving: false, inWater: false, yawRate: 0, vy: 0, t: performance.now() * 0.001 });
  if (this.deadT > 2.4) {
    // поднимаемся
    this.alive = true;
    this.hp = this.maxHp;
    this.invuln = 2;
    this.deadT = 0;
    this.busy = 0.7;
    this.busyKind = 'hurt';
    if (!this.dog.isProcedural) {
      const nm = this._playRole(['getup'], { loop: false, clampEnd: true, fade: 0.15 });
      if (!nm) this.playIdle();
    } else {
      this.playIdle();
    }
    if (this._onRevive) this._onRevive();
  }
};
