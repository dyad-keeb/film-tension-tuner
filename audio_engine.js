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

/** Call from the file-input handler before any await, so Safari can resume a decode context inside the user gesture. */
let primedCtx = null;
export function primeDecodeContext() {
  const AC = audioContextCtor();
  if (!AC) return;
  if (!primedCtx || primedCtx.state === 'closed') primedCtx = new AC();
  try {
    const pending = primedCtx.resume();
    if (pending && typeof pending.catch === 'function') pending.catch(() => {});
  } catch (e) { /* resume is best-effort; decode still reports a clear failure */ }
}

function audioContextCtor() {
  if (typeof window === 'undefined') return null;
  return window.AudioContext || window.webkitAudioContext || null;
}

function asArrayBuffer(src) {
  if (!src) return new ArrayBuffer(0);
  if (src instanceof ArrayBuffer) return src.slice(0);
  if (ArrayBuffer.isView(src)) return src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
  return new ArrayBuffer(0);
}

function isRiffWav(buf) {
  if (!buf || buf.byteLength < 12) return false;
  const u = new Uint8Array(buf, 0, 12);
  return u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 &&
    u[8] === 0x57 && u[9] === 0x41 && u[10] === 0x56 && u[11] === 0x45;
}

/** Promise + Safari's legacy (buffer, onSuccess, onError) signature. Always fed a fresh copy. */
function decodeAudioDataAny(ctx, arrayBuffer) {
  const copy = arrayBuffer.slice(0);
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buf) => { if (!settled) { settled = true; resolve(buf); } };
    const bad = (err) => { if (!settled) { settled = true; reject(err instanceof Error ? err : new Error('decode failed')); } };
    let ret;
    try { ret = ctx.decodeAudioData(copy, ok, bad); }
    catch (err) { bad(err); return; }
    if (ret && typeof ret.then === 'function') ret.then(ok, bad);
  });
}

function downmixAudioBuffer(audioBuffer) {
  const n = audioBuffer.length | 0;
  const ch = audioBuffer.numberOfChannels | 0;
  const pcm = new Float32Array(n);
  if (n === 0 || ch < 1) return pcm;
  if (ch === 1) { pcm.set(audioBuffer.getChannelData(0)); return pcm; }
  const channels = new Array(ch);
  for (let c = 0; c < ch; c++) channels[c] = audioBuffer.getChannelData(c);
  const scale = 1 / ch;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) s += channels[c][i];
    pcm[i] = s * scale;
  }
  return pcm;
}

function fileLabel(name) { return name ? '"' + name + '"' : 'this file'; }

/**
 * Decode an upload. Valid RIFF/WAVE uses the exact parser (any sample rate); everything else,
 * and any WAV the parser rejects, goes through Web Audio. MIME type and extension are ignored.
 */
export async function decodeAudio(arrayBuffer, name = '') {
  const label = fileLabel(name);
  const bytes = asArrayBuffer(arrayBuffer);
  if (bytes.byteLength < 16) throw new Error('Could not decode ' + label + '. The file is empty or too small to be an audio recording.');
  let ctx = primedCtx && primedCtx.state !== 'closed' ? primedCtx : null;
  primedCtx = null;
  try {
    if (isRiffWav(bytes)) {
      try { return parseWav(bytes); }
      catch (e) { /* not a PCM WAV this parser understands; try the browser decoder */ }
    }
    const AC = audioContextCtor();
    if (!AC) throw new Error('Could not decode ' + label + '. This browser has no audio decoder.');
    if (!ctx) ctx = new AC();
    if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
      try {
        await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 400))]);
      } catch (e) { /* decodeAudioData reports the real failure */ }
    }
    const audioBuf = await decodeAudioDataAny(ctx, bytes);
    if (!audioBuf || !(audioBuf.length > 0) || !(audioBuf.numberOfChannels > 0) || !(audioBuf.sampleRate > 0)) {
      throw new Error('Could not decode ' + label + '. The file did not contain any audio samples.');
    }
    return { pcm: downmixAudioBuffer(audioBuf), sampleRate: audioBuf.sampleRate };
  } catch (e) {
    if (e && /Could not decode /.test(e.message || '')) throw e;
    throw new Error('Could not decode ' + label + '. This browser could not read that audio format. Try a WAV, M4A, MP3, AAC, FLAC, Ogg, or AIFF recording.');
  } finally {
    if (ctx && ctx.state !== 'closed') {
      try { await ctx.close(); } catch (e) { /* already closing */ }
    }
  }
}

/** Same partial scaling the oscillator chime used: struck level g, drone level 0.7g. */
function voicedPartials(partials) {
  const on = (partials || []).filter((p) => p && p.on && p.f > 0 && p.amp > 0 && isFinite(p.f));
  const sum = on.reduce((a, p) => a + p.amp, 0) || 1;
  return on.map((p) => ({
    f: p.f,
    g: 0.35 * p.amp / sum,
    tau: Math.max(0.12, Math.min(0.6, (p.tau_s > 0 ? p.tau_s : 0.2) * 2.2)),
  }));
}

function strikeGain(dt, g, tau) {
  if (!(dt >= 0) || dt >= 7 * tau) return 0;
  if (dt < 0.004) return g * (dt / 0.004);
  return g * Math.exp(-(dt - 0.004) / tau);
}

const TAP_INTERVAL = 1.1;
const CHIME_RATE = 44100;

/** One seamless 1.1 s loop of overlapping damped strikes, including the 6 ms tap transient. */
function renderTap(partials, sampleRate) {
  const parts = voicedPartials(partials);
  const n = Math.max(1, Math.round(TAP_INTERVAL * sampleRate));
  const pcm = new Float32Array(n);
  if (!parts.length) return pcm;
  const maxTau = parts.reduce((m, p) => Math.max(m, p.tau), 0);
  const nStrikes = Math.ceil((7 * maxTau) / TAP_INTERVAL) + 1;
  let rng = 1 >>> 0;
  const rnd = () => ((rng = (rng * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const noiseN = Math.max(1, Math.floor(sampleRate * 0.006));
  const noise = new Float32Array(noiseN);
  for (let i = 0; i < noiseN; i++) noise[i] = rnd() * (1 - i / noiseN) * 0.05;
  for (let s = 0; s < nStrikes; s++) {
    const t0 = -s * TAP_INTERVAL;
    for (const p of parts) {
      const i0 = Math.max(0, Math.ceil(t0 * sampleRate));
      const i1 = Math.min(n, Math.ceil((t0 + 7 * p.tau) * sampleRate));
      for (let i = i0; i < i1; i++) {
        const dt = i / sampleRate - t0;
        pcm[i] += strikeGain(dt, p.g, p.tau) * Math.sin(2 * Math.PI * p.f * dt);
      }
    }
    const base = Math.round(t0 * sampleRate);
    for (let k = 0; k < noiseN; k++) {
      const i = base + k;
      if (i >= 0 && i < n) pcm[i] += noise[k];
    }
  }
  return limitPeak(pcm);
}

/** Steady drone, loop length chosen so each partial is nearly an integer number of cycles. */
function renderDrone(partials, sampleRate) {
  const parts = voicedPartials(partials);
  const fadeN = Math.max(1, Math.round(0.02 * sampleRate));
  let n = Math.round(1.2 * sampleRate);
  if (parts.length) {
    const minN = Math.round(0.5 * sampleRate);
    const maxN = Math.round(2 * sampleRate);
    let best = n, bestErr = Infinity;
    for (let cand = minN; cand <= maxN; cand += 16) {
      let err = 0;
      for (const p of parts) { const frac = p.f * cand / sampleRate; const d = frac - Math.round(frac); err += d * d; }
      if (err < bestErr) { bestErr = err; best = cand; }
    }
    n = best;
  }
  const pcm = new Float32Array(n + fadeN);
  for (const p of parts) {
    const amp = p.g * 0.7, w = 2 * Math.PI * p.f / sampleRate;
    for (let i = 0; i < pcm.length; i++) pcm[i] += amp * Math.sin(w * i);
  }
  const loop = new Float32Array(n);
  loop.set(pcm.subarray(0, n));
  for (let i = 0; i < fadeN; i++) {
    const a = i / fadeN;
    loop[i] = pcm[i] * a + pcm[n + i] * (1 - a);
  }
  return limitPeak(loop);
}

function limitPeak(pcm) {
  let m = 0;
  for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > m) m = a; }
  if (m > 0.98) { const s = 0.98 / m; for (let i = 0; i < pcm.length; i++) pcm[i] *= s; }
  return pcm;
}

function encodeWav(pcm, sampleRate) {
  const n = pcm.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const write = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  write(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); write(8, 'WAVE');
  write(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  write(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const x = Math.max(-1, Math.min(1, pcm[i] || 0));
    v.setInt16(44 + i * 2, x < 0 ? Math.round(x * 0x8000) : Math.round(x * 0x7fff), true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Target chime through one HTML audio element. iOS Safari mutes Web Audio when the hardware
 * silent switch is on, and it drops the gesture if anything is awaited before playback starts.
 * The damped partials are rendered to a WAV blob and played with zero awaits before play().
 */
export class ToneSynth {
  constructor() {
    this.audio = null; this.url = null; this.playing = false; this.style = 'tap';
    this.volume = 0.5; this.partials = []; this._key = '';
  }
  _keyNow() {
    return this.style + '|' + (this.partials || []).map((p) => (p && p.on ? 1 : 0) + ':' + p.f + ':' + p.amp + ':' + p.tau_s).join(';');
  }
  _element() {
    if (this.audio) return this.audio;
    const a = document.createElement('audio');
    a.playsInline = true;
    a.setAttribute('playsinline', '');
    a.setAttribute('webkit-playsinline', '');
    a.preload = 'auto';
    a.setAttribute('aria-hidden', 'true');
    a.tabIndex = -1;
    a.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;opacity:0;pointer-events:none';
    document.body.appendChild(a);
    this.audio = a;
    return a;
  }
  _revoke(url) { if (url) URL.revokeObjectURL(url); }
  play() {
    const a = this._element();
    const pcm = this.style === 'drone' ? renderDrone(this.partials, CHIME_RATE) : renderTap(this.partials, CHIME_RATE);
    const next = URL.createObjectURL(encodeWav(pcm, CHIME_RATE));
    const prev = this.url;
    this.url = next;
    a.loop = true;
    a.volume = Math.max(0, Math.min(1, this.volume));
    a.src = next;
    this.playing = true;
    this._key = this._keyNow();
    try {
      const ret = a.play();
      if (ret && typeof ret.catch === 'function') ret.catch(() => {});
    } catch (e) { /* play() itself must not reject the click handler */ }
    this._revoke(prev);
  }
  stop() {
    this.playing = false;
    this._key = '';
    const a = this.audio;
    if (a) {
      a.pause();
      a.loop = false;
      try { a.currentTime = 0; } catch (e) { /* not seekable yet */ }
      a.removeAttribute('src');
      try { a.load(); } catch (e) { /* ignore */ }
    }
    const prev = this.url;
    this.url = null;
    this._revoke(prev);
  }
  set({ partials, style, volume } = {}) {
    if (volume !== undefined && isFinite(volume)) {
      this.volume = volume;
      if (this.audio) this.audio.volume = Math.max(0, Math.min(1, volume));
    }
    if (style) this.style = style;
    if (partials) this.partials = partials;
    if (!this.playing) return;
    const key = this._keyNow();
    if (key === this._key) return;
    this.play();
  }
}
