// Процедурный звук на WebAudio (никаких файлов): лай, визг, вой, скулёж, чмок, свисток, шаги.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.last = new Map();
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      this.ctx = new AC();
    } catch {
      return false;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    // мягкий лимитер
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    return true;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  _ok(key, minGap = 0.03) {
    if (this.muted) return false;
    if (!this.ensure()) return false;
    const now = this.ctx.currentTime;
    if (key) {
      const t = this.last.get(key) || -1;
      if (now - t < minGap) return false;
      this.last.set(key, now);
    }
    return true;
  }

  _osc(type, f0, f1, dur, gain = 0.3, delay = 0, curve = 'exp') {
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (curve === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    else o.frequency.linearRampToValueAtTime(Math.max(20, f1), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + Math.min(0.02, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
    return { o, g, t0 };
  }

  _noise(dur, gain = 0.2, freq = 1200, q = 0.8, delay = 0, type = 'bandpass') {
    const c = this.ctx;
    const t0 = c.currentTime + delay;
    const len = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, len, c.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = c.createBufferSource();
    src.buffer = buf;
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  /** Укус: «хвать!» + звонкий чмок. */
  bite() {
    if (!this._ok('bite', 0.1)) return;
    this._noise(0.07, 0.5, 900, 1.2);
    this._osc('square', 640, 180, 0.09, 0.16);
    this._osc('sawtooth', 900, 260, 0.07, 0.1, 0.02);
    this._noise(0.05, 0.3, 2600, 2, 0.05);
  }

  /** Лай: «гав!» */
  bark(pitch = 1) {
    if (!this._ok('bark', 0.12)) return;
    const p = pitch * (0.9 + Math.random() * 0.2);
    this._osc('sawtooth', 420 * p, 150 * p, 0.11, 0.3);
    this._osc('square', 640 * p, 230 * p, 0.1, 0.18, 0.005);
    this._noise(0.06, 0.3, 1100 * p, 1.4, 0, 'lowpass');
  }

  /** Визг укушенного! «А-а-а!» */
  yelp(pitch = 1) {
    if (!this._ok('yelp', 0.08)) return;
    const p = pitch * (0.85 + Math.random() * 0.35);
    this._osc('sawtooth', 740 * p, 1250 * p, 0.14, 0.22, 0, 'lin');
    this._osc('sawtooth', 1250 * p, 560 * p, 0.34, 0.2, 0.13);
    this._osc('triangle', 1500 * p, 900 * p, 0.22, 0.12, 0.16);
  }

  ouch() {
    if (!this._ok('ouch', 0.08)) return;
    const p = 0.85 + Math.random() * 0.4;
    this._osc('sawtooth', 360 * p, 540 * p, 0.1, 0.2, 0, 'lin');
    this._osc('sawtooth', 540 * p, 280 * p, 0.2, 0.16, 0.09);
  }

  /** Рычание/угроза. */
  growl(dur = 0.5) {
    if (!this._ok('growl', 0.2)) return;
    this._osc('sawtooth', 88, 70, dur, 0.32, 0, 'lin');
    this._osc('square', 120, 98, dur * 0.9, 0.12, 0, 'lin');
    this._noise(dur * 0.9, 0.16, 220, 0.6, 0, 'lowpass');
  }

  /** Вой. */
  howl() {
    if (!this._ok('howl', 0.6)) return;
    this._osc('sine', 280, 520, 0.5, 0.3, 0, 'lin');
    this._osc('sine', 520, 470, 0.9, 0.26, 0.45, 'lin');
    this._osc('triangle', 560, 380, 0.7, 0.12, 0.9, 'lin');
  }

  /** Скулёж, когда ударили. */
  whine() {
    if (!this._ok('whine', 0.25)) return;
    this._osc('triangle', 900, 1250, 0.18, 0.18, 0, 'lin');
    this._osc('triangle', 1250, 700, 0.32, 0.16, 0.17);
  }

  /** Свисток. */
  whistle() {
    if (!this._ok('whistle', 0.5)) return;
    this._osc('sine', 1900, 2300, 0.16, 0.16);
    this._osc('sine', 2300, 1850, 0.3, 0.16, 0.16);
  }

  /** Хруст/чавк — съели сосиску. */
  munch() {
    if (!this._ok('munch', 0.2)) return;
    this._noise(0.08, 0.32, 500, 1, 0);
    this._noise(0.07, 0.26, 420, 1, 0.1);
    this._osc('sine', 240, 120, 0.1, 0.14, 0.02);
  }

  coin() {
    if (!this._ok('coin', 0.1)) return;
    this._osc('sine', 880, 880, 0.07, 0.2);
    this._osc('sine', 1320, 1320, 0.12, 0.2, 0.07);
  }

  jump() {
    if (!this._ok('jump', 0.15)) return;
    this._osc('sine', 320, 680, 0.16, 0.16, 0, 'lin');
  }

  splash() {
    if (!this._ok('splash', 0.25)) return;
    this._noise(0.3, 0.3, 900, 0.7, 0, 'lowpass');
    this._noise(0.18, 0.2, 2400, 1, 0.04);
  }

  step(heavy = false) {
    if (!this._ok('step', 0.1)) return;
    this._noise(0.035, heavy ? 0.16 : 0.08, heavy ? 260 : 420, 1, 0, 'lowpass');
  }

  snore() {
    if (!this._ok('snore', 1.0)) return;
    this._osc('sawtooth', 70, 95, 0.9, 0.14, 0, 'lin');
    this._osc('sawtooth', 95, 62, 0.7, 0.12, 0.95, 'lin');
  }

  /** Полицейская сирена (2 коротких тона). */
  siren() {
    if (!this._ok('siren', 1.0)) return;
    for (let i = 0; i < 2; i++) {
      this._osc('square', 660, 660, 0.22, 0.1, i * 0.5);
      this._osc('square', 880, 880, 0.22, 0.1, i * 0.5 + 0.25);
    }
  }

  cheer() {
    if (!this._ok('cheer', 0.5)) return;
    this._osc('triangle', 440, 660, 0.12, 0.16);
    this._osc('triangle', 660, 880, 0.2, 0.16, 0.12);
  }

  end() {
    if (!this._ok('end', 1)) return;
    this._osc('square', 392, 392, 0.18, 0.14);
    this._osc('square', 523, 523, 0.18, 0.14, 0.18);
    this._osc('square', 659, 659, 0.18, 0.14, 0.36);
    this._osc('square', 784, 784, 0.4, 0.16, 0.54);
  }
}
