// audio_engine.js — thin browser audio layer: mic capture, file decode, target-tone synth. No physics here.
import { parseWav } from './physics_core.js';

/** Microphone recorder with raw (unprocessed) capture, live level and live tap-onset callbacks. */
export class MicRecorder {
  constructor({ onLevel = () => {}, onOnset = () => {} } = {}) { this.onLevel = onLevel; this.onOnset = onOnset; this.chunks = []; }
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot access the microphone (needs https or localhost).');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    this.ctx = new (window.AudioContext || window.webkitAudioContext)();
    await this.ctx.resume();
    this.sampleRate = this.ctx.sampleRate;
    const src = this.ctx.createMediaStreamSource(this.stream);
    const node = this.ctx.createScriptProcessor(2048, 1, 1);
    const hop = Math.floor(0.005 * this.sampleRate); let acc = 0, accN = 0; const hist = []; let lastOnset = -1, t = 0;
    node.onaudioprocess = (e) => {
      const x = e.inputBuffer.getChannelData(0); this.chunks.push(new Float32Array(x));
      let peak = 0;
      for (let i = 0; i < x.length; i++) {
        const v = x[i]; acc += v * v; accN++; if (Math.abs(v) > peak) peak = Math.abs(v);
        if (accN === hop) {
          const L = 20 * Math.log10(Math.sqrt(acc / hop + 1e-14)); acc = 0; accN = 0; t += hop / this.sampleRate;
          if (hist.length >= 20) {
            const base = [...hist.slice(-20, -2)].sort((a, b) => a - b)[9];
            if (L - base > 18 && L >= hist[hist.length - 1] && (lastOnset < 0 || t - lastOnset > 1.0)) { this.onOnset(t, lastOnset < 0 ? null : t - lastOnset); lastOnset = t; }
          }
          hist.push(L); if (hist.length > 40) hist.shift();
        }
      }
      this.onLevel(peak, t);
    };
    src.connect(node); node.connect(this.ctx.destination);
    this.node = node; this.src = src;
  }
  async stop() {
    try { this.src?.disconnect(); this.node?.disconnect(); } catch (e) { /* ignore */ }
    this.stream?.getTracks().forEach((tr) => tr.stop());
    const n = this.chunks.reduce((s, c) => s + c.length, 0), pcm = new Float32Array(n); let o = 0;
    for (const c of this.chunks) { pcm.set(c, o); o += c.length; }
    this.chunks = []; await this.ctx?.close();
    return { pcm, sampleRate: this.sampleRate };
  }
}

/** Decode an uploaded/fetched file: WAV parsed exactly (native rate); others via decodeAudioData. */
export async function decodeAudio(arrayBuffer, name = '') {
  const isWav = /\.wav$/i.test(name) || new TextDecoder().decode(new Uint8Array(arrayBuffer.slice(0, 4))) === 'RIFF';
  if (isWav) { try { return parseWav(arrayBuffer); } catch (e) { /* fall through to browser decoder */ } }
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  try {
    const ab = await ctx.decodeAudioData(arrayBuffer.slice(0));
    const pcm = new Float32Array(ab.length);
    for (let c = 0; c < ab.numberOfChannels; c++) { const d = ab.getChannelData(c); for (let i = 0; i < d.length; i++) pcm[i] += d[i] / ab.numberOfChannels; }
    return { pcm, sampleRate: ab.sampleRate };
  } finally { ctx.close(); }
}

/** Multi-mode target tone: struck (repeating tap) or continuous drone. partials: [{f, amp, tau_s, on}]. */
export class ToneSynth {
  constructor() { this.ctx = null; this.playing = false; this.style = 'tap'; this.volume = 0.5; this.partials = []; this.timer = null; this.drone = []; }
  _ensure() {
    if (!this.ctx) { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); this.master = this.ctx.createGain(); this.master.connect(this.ctx.destination); }
    this.master.gain.value = this.volume; return this.ctx;
  }
  _norm() { const on = this.partials.filter((p) => p.on); const s = on.reduce((a, p) => a + p.amp, 0) || 1; return on.map((p) => ({ ...p, g: 0.35 * p.amp / s })); }
  _strike() {
    const ctx = this.ctx, t = ctx.currentTime + 0.03;
    for (const p of this._norm()) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = p.f;
      const tau = Math.max(0.12, Math.min(0.6, p.tau_s * 2.2)); // slightly longer than the dry film so the ear can lock on
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(p.g, t + 0.004); g.gain.setTargetAtTime(0, t + 0.004, tau);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + 7 * tau);
    }
    const n = Math.floor(ctx.sampleRate * 0.006), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) * 0.05;
    const s = ctx.createBufferSource(); s.buffer = b; s.connect(this.master); s.start(t);
  }
  _startDrone() {
    this._stopDrone(); const ctx = this.ctx;
    this.drone = this._norm().map((p) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = p.f; g.gain.value = 0; g.gain.setTargetAtTime(p.g * 0.7, ctx.currentTime, 0.05); o.connect(g); g.connect(this.master); o.start(); return { o, g, label: p.label }; });
  }
  _stopDrone() { for (const d of this.drone) { try { d.g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03); d.o.stop(this.ctx.currentTime + 0.2); } catch (e) { /* ignore */ } } this.drone = []; }
  async play() {
    const ctx = this._ensure(); await ctx.resume(); this.playing = true; this._apply();
  }
  _apply() {
    clearInterval(this.timer); this.timer = null; this._stopDrone();
    if (!this.playing) return;
    if (this.style === 'tap') { this._strike(); this.timer = setInterval(() => this._strike(), 1100); } else this._startDrone();
  }
  stop() { this.playing = false; this._apply(); }
  set({ partials, style, volume } = {}) {
    const restyle = style && style !== this.style;
    if (style) this.style = style;
    if (volume !== undefined) { this.volume = volume; if (this.master) this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.02); }
    if (partials) {
      const sameSet = this.style === 'drone' && this.drone.length === partials.filter((p) => p.on).length;
      this.partials = partials;
      if (this.playing && this.style === 'drone' && sameSet && !restyle) {
        const np = this._norm(); this.drone.forEach((d, i) => { d.o.frequency.setTargetAtTime(np[i].f, this.ctx.currentTime, 0.03); d.g.gain.setTargetAtTime(np[i].g * 0.7, this.ctx.currentTime, 0.03); });
        return;
      }
      if (this.playing && this.style === 'drone') { this._apply(); return; }
    }
    if (restyle && this.playing) this._apply();
  }
}
