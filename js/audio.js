// All sound is synthesized with the Web Audio API. No audio files.
const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];

export class Sound {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem("tidestep.muted") === "1";
    this.stepCount = 0;
  }

  start() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(ctx.destination);

    // soft reverb from a generated impulse
    this.reverb = ctx.createConvolver();
    const len = ctx.sampleRate * 2.2;
    const imp = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = imp.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    this.reverb.buffer = imp;
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.28;
    this.reverb.connect(this.wet).connect(this.master);

    // ocean: brown noise through a lowpass, slowly swelling
    const nlen = ctx.sampleRate * 4;
    const nbuf = ctx.createBuffer(1, nlen, ctx.sampleRate);
    const nd = nbuf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < nlen; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      nd[i] = last * 3.2;
    }
    const src = ctx.createBufferSource();
    src.buffer = nbuf;
    src.loop = true;
    this.oceanFilter = ctx.createBiquadFilter();
    this.oceanFilter.type = "lowpass";
    this.oceanFilter.frequency.value = 420;
    this.oceanGain = ctx.createGain();
    this.oceanGain.gain.value = 0.22;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.1;
    lfo.connect(lfoGain).connect(this.oceanGain.gain);
    src.connect(this.oceanFilter).connect(this.oceanGain).connect(this.master);
    src.start();
    lfo.start();

    // slow ambient pad, two detuned voices
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.0;
    this.padGain.connect(this.master);
    this.padGain.connect(this.reverb);
    this.padOsc = [];
    for (const f of [110, 164.81, 220.5]) {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = f;
      o.connect(this.padGain);
      o.start();
      this.padOsc.push(o);
    }
    this.padGain.gain.linearRampToValueAtTime(0.035, ctx.currentTime + 4);
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem("tidestep.muted", m ? "1" : "0");
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.05);
  }

  _ok() {
    return this.ctx && !this.muted;
  }

  _tone(freq, { type = "triangle", dur = 0.35, vol = 0.18, attack = 0.005, when = 0, wet = true, glideTo = null } = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    if (wet) g.connect(this.reverb);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  _noise({ dur = 0.4, vol = 0.25, freq = 900, q = 0.8, type = "bandpass", when = 0, sweepTo = null } = {}) {
    const ctx = this.ctx;
    const t0 = ctx.currentTime + when;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t0);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t0 + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    g.connect(this.reverb);
    src.start(t0);
  }

  tide(level) {
    if (!this.ctx) return;
    this.oceanFilter.frequency.setTargetAtTime(320 + level * 170, this.ctx.currentTime, 0.4);
  }

  step(level) {
    if (!this._ok()) return;
    const n = PENTA[(this.stepCount++ % 4) + level * 2] ?? 0;
    this._tone(392 * Math.pow(2, n / 12), { vol: 0.12, dur: 0.4 });
    this._noise({ dur: 0.06, vol: 0.05, freq: 2400, q: 1.2, wet: false });
  }

  wait(level) {
    if (!this._ok()) return;
    this._tone(196 * Math.pow(2, (level * 2) / 12), { type: "sine", vol: 0.1, dur: 0.6 });
    this._noise({ dur: 0.7, vol: 0.06, freq: 500, sweepTo: 1200, q: 0.6 });
  }

  push() {
    if (!this._ok()) return;
    this._tone(110, { type: "sine", vol: 0.22, dur: 0.18, glideTo: 70, wet: false });
    this._noise({ dur: 0.12, vol: 0.12, freq: 600, q: 1 });
  }

  sink() {
    if (!this._ok()) return;
    this._noise({ dur: 0.5, vol: 0.32, freq: 1400, sweepTo: 300, q: 0.7, when: 0.12 });
    for (let k = 0; k < 4; k++) this._tone(500 + k * 140, { type: "sine", vol: 0.05, dur: 0.09, when: 0.25 + k * 0.07, glideTo: 900 + k * 160 });
  }

  erode() {
    if (!this._ok()) return;
    this._noise({ dur: 0.5, vol: 0.12, freq: 3000, sweepTo: 800, q: 0.5, when: 0.1 });
  }

  bump() {
    if (!this._ok()) return;
    this._tone(140, { type: "square", vol: 0.05, dur: 0.08, wet: false });
  }

  drown() {
    if (!this._ok()) return;
    this._noise({ dur: 0.8, vol: 0.3, freq: 900, sweepTo: 200, q: 0.6, when: 0.2 });
    [392, 330, 262, 196].forEach((f, k) => this._tone(f, { vol: 0.09, dur: 0.5, when: 0.25 + k * 0.14 }));
  }

  win() {
    if (!this._ok()) return;
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, k) => this._tone(f, { vol: 0.11, dur: 1.2, when: k * 0.09 }));
    this._tone(1567.98, { type: "sine", vol: 0.06, dur: 2.2, when: 0.5 });
  }

  click() {
    if (!this._ok()) return;
    this._tone(880, { type: "sine", vol: 0.05, dur: 0.08, wet: false });
  }
}
