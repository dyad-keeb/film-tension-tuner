// app.js - thin UI shell. All physics lives in physics_core.js (plain data in, plain data out).
import * as core from './physics_core.js';
import * as community from './community.js';
import { PRINTERS, FILMS, TARGET_BANDS } from './presets.js';
import { MicRecorder, decodeAudio, primeDecodeContext, ToneSynth } from './audio_engine.js';

const $ = (id) => document.getElementById(id);
const C = { blue: '#0071e3', ink: '#1d1d1f', muted: '#6e6e73', faint: '#a1a1a6', grid: '#f0f0f2', axis: '#d2d2d7', green: '#1d8a4e', amber: '#b25000', red: '#c92a2a' };
const SANS = '-apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif';
const LINE_COLORS = ['#0071e3', '#1d1d1f', '#86868b', '#5e5ce6'];
const ZONES = ['Center', 'Near long edge', 'Near short edge'];
const DEFAULT_PRINTER_ID = { tilting: 's4u', nontilting: 's4' };
const st = { printer: PRINTERS[0], film: FILMS[0], p: {}, tab: 'measure', result: null, targetT0: 1.0,
  style: 'tap', modeOn: { '1,1': true, '3,1': true, '5,1': true }, predicted: [], cal: null, edited: false, recording: false, advice: null,
  communityEntries: [], communityPreview: null, shareTouched: false, communityOff: new Set(), communityCatalogKey: '', curveK: new Map(),
  communityHover: null };
const synth = new ToneSynth();
let rec = null, meterHist = [];
window.__ftt = { specLabels: [], alphaLabel: null, chartText: [], plots: {} };   // label boxes for automated visual checks

// ------------------------------------------------------------ setup
function fillSelect(sel, items) {
  const hasGroup = items.some((x) => x.group);
  if (!hasGroup) {
    sel.innerHTML = items.map((x) => '<option value="' + x.id + '">' + x.name + (x.status === 'approx' ? ' (approx.)' : '') + '</option>').join('');
    return;
  }
  const groups = new Map();
  for (const x of items) {
    const g = x.group || 'Other';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(x);
  }
  let html = '';
  for (const [g, list] of groups) {
    html += '<optgroup label="' + g + '">' + list.map((x) => '<option value="' + x.id + '">' + x.name + (x.status === 'approx' ? ' (approx.)' : '') + '</option>').join('') + '</optgroup>';
  }
  sel.innerHTML = html;
}
function readInputs() {
  const n = (id) => parseFloat($(id).value);
  st.p = { Lx_mm: n('inLx'), Ly_mm: n('inLy'), wall_mm: n('inWall'), thickness_mm: n('inT'), rho_film: n('inRho'),
    kind: $('inKind').value, lo: n('inLo'), hi: n('inHi'), setup: $('inSetup').value, anisoMode: $('inAniso').value === 'fit' ? 'fit' : 1 };
}
function nominalT0() { return st.p.kind === 'tilting' ? core.NOMINAL_TENSION.tilting : core.NOMINAL_TENSION.nontilting; }
function applyPreset() {
  const P = st.printer, F = st.film, band = TARGET_BANDS[P.kind];
  $('inLx').value = P.Lx_mm; $('inLy').value = P.Ly_mm; $('inWall').value = P.wall_mm; $('inKind').value = P.kind;
  $('inLo').value = band.lo; $('inHi').value = band.hi; $('inT').value = F.thickness_mm; $('inRho').value = F.rho;
  st.edited = false; readInputs();
  st.targetT0 = nominalT0();
  if (P.id === 'custom') { $('dims').hidden = false; $('dimsBtn').setAttribute('aria-expanded', 'true'); }
  refreshMeta(); recompute(); syncSharePrinter();
}
function selectPrinter(id) {
  const p = PRINTERS.find((x) => x.id === id);
  if (!p) return;
  st.printer = p;
  $('printerSel').value = p.id;
  if (p.film) {
    const fMatch = FILMS.find((x) => x.id === p.film);
    if (fMatch) { st.film = fMatch; $('filmSel').value = fMatch.id; }
  }
  st.result = null;
  clearReadout();
  $('details').hidden = true;
  $('audioIssue').hidden = true;
  applyPreset();
  protoReset();
}
function refreshMeta() {
  const kind = st.p.kind; const b = $('kindBadge');
  b.className = 'badge ' + kind; b.textContent = kind === 'nontilting' ? 'Non-tilting vat' : 'Tilting vat';
  const approx = st.printer.status === 'approx' || st.film.status === 'approx';
  $('approxPill').hidden = !approx;
  const approxBits = [];
  if (st.printer.status === 'approx') approxBits.push('Preset vat size is estimated from the published build volume');
  if (st.film.status === 'approx') approxBits.push('Film preset is approximate');
  $('approxPill').title = (approxBits.join('. ') || 'Approximate preset') + '. Measure and edit Dimension overrides';
  const tagP = st.printer.status === 'validated' ? '' : st.printer.status === 'approx' ? '<b>estimated from the published build volume, measure and edit</b>. ' : 'custom. ';
  const tagF = st.film.status === 'validated' ? '' : st.film.status === 'approx' ? '<b>approximate</b>. ' : 'custom. ';
  $('provenance').innerHTML = 'Printer: ' + tagP + st.printer.source + '<br>Film: ' + tagF + st.film.source + (st.edited ? '<br><b>Edited by you.</b>' : '') +
    '<br>Span = free film window, straight edge to straight edge (corner rounding changes T<sub>0</sub> by &lt;0.1%).';
}

// ------------------------------------------------------------ physics glue
function lsTensions(Tx, Ty) { const xLong = !(st.p.Ly_mm > st.p.Lx_mm); return xLong ? { Tl: Tx, Ts: Ty } : { Tl: Ty, Ts: Tx }; }
function assessment(r) {
  return core.vatAssessment({ kind: st.p.kind, Lx_mm: st.p.Lx_mm, Ly_mm: st.p.Ly_mm, T0: r.T0_N_per_mm, Tx: r.Tx_N_per_mm, Ty: r.Ty_N_per_mm, band: [st.p.lo, st.p.hi], band90: r.band90_N_per_mm });
}
function physParams(extra = {}) { const p = st.p; return { Lx_mm: p.Lx_mm, Ly_mm: p.Ly_mm, wall_mm: p.wall_mm, thickness_mm: p.thickness_mm, rho_film: p.rho_film, setup: p.setup, ...extra }; }
function valid() { const p = st.p; return [p.Lx_mm, p.Ly_mm, p.thickness_mm, p.rho_film].every((v) => isFinite(v) && v > 0) && isFinite(p.wall_mm); }
function measureIdle() { return st.tab === 'measure' && !st.result; }
function measured() { return st.result && !st.result.error ? st.result : null; }
function recompute() {
  if (!valid()) return;
  st.targetT0 = nominalT0();
  const m = st.tab === 'measure' ? measured() : null;
  const tgt = core.targetTensions(st.p.kind, 1, st.p.Lx_mm, st.p.Ly_mm);
  const aniso = m ? m.aniso : tgt.anisoXY;
  const T0 = m ? m.T0_N_per_mm : st.targetT0;
  try {
    st.predicted = m ? m.modes : core.predictModes(physParams({ T0_N_per_mm: T0, aniso }));
    st.cross = m ? core.modeIntersectionLines(m, physParams()) : core.modeIntersectionLines(null, physParams({ T0_N_per_mm: st.targetT0, aniso: tgt.anisoXY }));
    const mx = st.cross.maxAbsFreqResidual;
    $('crossFoot').textContent = measureIdle() ? '\u00a0' : 'Estimated fit error: ' + (100 * mx).toFixed(2) + '%';
    st.cal = core.calibrationCurve(physParams({ aniso, Tmax: Math.max(st.p.hi * 1.6, T0 * 1.25, 0.5), n: 120 }));
  } catch (e) { setStatus('Model error: ' + e.message, true); return; }
  updateMatchReadouts(); updateBanner(); drawAll();
}

// ------------------------------------------------------------ instruction banner
function setBanner(state, text) {
  const b = $('banner'); b.dataset.state = state;
  $('bannerText').textContent = text;
}
const IDLE_TEXT = '3x taps in center, 3x taps near long edge, 3x taps near short edge.';
function updateBanner() {
  if (st.tab === 'match') { setBanner('match', 'Play the target chime, tap your dry film, and compare by ear.'); return; }
  if (st.tab === 'community') { setBanner('idle', 'Each color is one printer. Turn datasets on or off to compare them.'); return; }
  if (st.recording) { setBanner('rec', $('guideStep').textContent + '. Wait at least 1s between taps.'); return; }
  const r = st.result;
  if (!r) { setBanner('idle', IDLE_TEXT); return; }
  const audio = r.audio;
  if (r.error || (audio && !audio.ok)) {
    const issue = audio && audio.issues.length ? audio.issues[0] : null;
    setBanner('audio', issue ? issue.text : 'No clear taps found. Hold the vat in the air, tap firmly, wait at least 1s between taps, and re-record.');
    return;
  }
  const { Tl, Ts } = lsTensions(r.Tx_N_per_mm, r.Ty_N_per_mm);
  const adv = core.screwAdvice({ kind: st.p.kind, T_long: Tl, T_short: Ts, band: [st.p.lo, st.p.hi] });
  st.advice = adv;
  setBanner(adv.inRange ? 'ok' : 'adjust', adv.text);
}

// ------------------------------------------------------------ canvases
function prep(cv) {
  if (!cv.dataset.h) cv.dataset.h = cv.getAttribute('height');
  const dpr = Math.min(window.devicePixelRatio || 1, 2), w = cv.clientWidth || 300, h = +cv.dataset.h;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = h + 'px'; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h };
}
function subLabel(g, text, x, y, align = 'center') {
  const font = g.font, size = parseFloat(font) || 10, rest = font.slice(font.indexOf('px') + 2);
  const parts = []; let last = 0; const re = /_(long|short|0)\b/g; let m;
  while ((m = re.exec(text))) { parts.push({ t: text.slice(last, m.index) }); parts.push({ t: m[1], sub: true }); last = m.index + m[0].length; }
  parts.push({ t: text.slice(last) });
  const ws = parts.map((p) => { g.font = (p.sub ? size * 0.75 : size) + 'px' + rest; return g.measureText(p.t).width; });
  const total = ws.reduce((a, c) => a + c, 0);
  let cx = align === 'center' ? x - total / 2 : align === 'right' ? x - total : x;
  const pa = g.textAlign; g.textAlign = 'left'; window.__ftt.chartText.push(text);
  parts.forEach((p, i) => { g.font = (p.sub ? size * 0.75 : size) + 'px' + rest; g.fillText(p.t, cx, y + (p.sub ? size * 0.3 : 0)); cx += ws[i]; });
  g.font = font; g.textAlign = pa;
}
function axes(g, x0, y0, x1, y1, xt, yt, fx, fy, xl, yl) {
  g.strokeStyle = C.grid; g.lineWidth = 1; g.fillStyle = C.muted; g.font = '10px ' + SANS;
  for (const v of xt) { const x = fx(v); g.beginPath(); g.moveTo(x, y0); g.lineTo(x, y1); g.stroke(); g.textAlign = 'center'; g.fillText(String(v), x, y1 + 13); window.__ftt.chartText.push(String(v)); }
  for (const v of yt) { const y = fy(v); g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke(); g.textAlign = 'right'; g.fillText(String(v), x0 - 4, y + 3); window.__ftt.chartText.push(String(v)); }
  g.fillStyle = C.muted; subLabel(g, xl, (x0 + x1) / 2, y1 + 26); g.save(); g.translate(10, (y0 + y1) / 2); g.rotate(-Math.PI / 2); subLabel(g, yl, 0, 0); g.restore();
}
function niceTicks(lo, hi, n) { const s = (hi - lo) / n, m = 10 ** Math.floor(Math.log10(s)), st_ = [1, 2, 5, 10].map((k) => k * m).find((k) => k >= s); const out = []; for (let v = Math.ceil(lo / st_) * st_; v <= hi + 1e-9; v += st_) out.push(+v.toFixed(6)); return out; }
const overlaps = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

// Spectrum: curve + mode lines, labels placed with strict collision avoidance
// Toned-down scientific color scale for the spectrogram (off-white -> slate blue -> amber -> coral)
function spectroRGB(t) {
  const v = Math.max(0, Math.min(1, t));
  const stops = [
    [0.00, [248, 249, 251]],
    [0.25, [202, 220, 236]],
    [0.52, [68, 114, 162]],
    [0.78, [214, 122, 42]],
    [1.00, [168, 42, 34]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [a, ca] = stops[i], [b, cb] = stops[i + 1];
    if (v <= b) {
      const u = (v - a) / (b - a);
      return [
        Math.round(ca[0] + (cb[0] - ca[0]) * u),
        Math.round(ca[1] + (cb[1] - ca[1]) * u),
        Math.round(ca[2] + (cb[2] - ca[2]) * u),
      ];
    }
  }
  return stops[stops.length - 1][1];
}

function drawSpectrogram() {
  const cv = $('spectroCv');
  if (!cv) return;
  const { g, w, h } = prep(cv);
  const x0 = 46, x1 = w - 14, y0 = 22, y1 = h - 32;
  const pw = Math.max(1, x1 - x0), ph = Math.max(1, y1 - y0);
  const hasReal = !!(st.result && st.result.spectrogram && st.result.spectrogram.nTimes);
  const subEl = $('spectroSub');
  if (hasReal) {
    const sg = st.result.spectrogram;
    const tMin = sg.times_ms[0], tMax = sg.times_ms[sg.nTimes - 1];
    const fMin = 0, fMax = sg.fMaxHz || 1000;
    if (subEl) subEl.textContent = 'Averaged across ' + sg.nTapsUsed + ' tap' + (sg.nTapsUsed === 1 ? '' : 's') + ' (skip first ' + sg.skipMs + ' ms)';
    // Render dbGrid to offscreen ImageData
    const off = document.createElement('canvas');
    off.width = sg.nTimes; off.height = sg.nFreqs;
    const og = off.getContext('2d');
    const img = og.createImageData(sg.nTimes, sg.nFreqs);
    const data = img.data;
    const dbSpan = Math.max(1, sg.maxDb - sg.minDb);
    for (let ti = 0; ti < sg.nTimes; ti++) {
      for (let fi = 0; fi < sg.nFreqs; fi++) {
        const db = sg.dbGrid[ti * sg.nFreqs + fi];
        const norm = (db - sg.minDb) / dbSpan;
        const [r, gr, b] = spectroRGB(norm);
        const py = sg.nFreqs - 1 - fi;
        const idx = (py * sg.nTimes + ti) * 4;
        data[idx] = r; data[idx + 1] = gr; data[idx + 2] = b; data[idx + 3] = 255;
      }
    }
    og.putImageData(img, 0, 0);
    g.save();
    g.imageSmoothingEnabled = true;
    g.drawImage(off, x0, y0, pw, ph);
    g.restore();

    const fx = (t) => x0 + pw * (t - tMin) / Math.max(1, tMax - tMin);
    const fy = (f) => y1 - ph * (f - fMin) / Math.max(1, fMax - fMin);
    // Subtle vertical marker where finger-impact skip ends
    if (sg.skipMs > tMin && sg.skipMs < tMax) {
      const sx = fx(sg.skipMs);
      g.save();
      g.fillStyle = 'rgba(29,29,31,.05)';
      g.fillRect(x0, y0, Math.max(0, sx - x0), ph);
      g.strokeStyle = 'rgba(29,29,31,.55)';
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(sx, y0); g.lineTo(sx, y1); g.stroke();
      g.setLineDash([]);
      g.font = '10px ' + SANS; g.fillStyle = C.ink; g.textAlign = 'left';
      haloText(g, sg.skipMs + ' ms ring-down', Math.min(sx + 5, x1 - 88), y0 + 13);
      g.restore();
    }
    // Subtle matched-mode frequency labels along right edge (skip overlapping labels, breathing modes first)
    if (st.result?.residuals?.length) {
      g.save(); g.font = '10px ' + SANS; g.textAlign = 'right';
      const usedYs = [];
      const sortedRes = [...st.result.residuals].sort((a, b) => (b.isBreathing - a.isBreathing) || (b.amp - a.amp));
      for (const m of sortedRes) {
        if (m.peak > fMax) continue;
        const my = fy(m.peak);
        if (usedYs.some((uy) => Math.abs(uy - my) < 13)) continue;
        usedYs.push(my);
        g.strokeStyle = 'rgba(29,29,31,.35)'; g.lineWidth = 1;
        g.beginPath(); g.moveTo(x1 - 5, my); g.lineTo(x1, my); g.stroke();
        g.fillStyle = m.isBreathing ? C.blue : C.ink;
        haloText(g, '(' + m.mode.join(',') + ')', x1 - 7, my + 3);
      }
      g.restore();
    }
    axes(g, x0, y0, x1, y1, niceTicks(Math.max(0, tMin), tMax, 5), niceTicks(0, fMax, 5), fx, fy, 'Time after strike (ms)', 'Frequency (Hz)');
    g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
    window.__ftt.plots.spectro = { x0, x1, y0, y1, w, h, tMin, tMax, fMin, fMax, spec: sg };
  } else {
    // Clean synthetic target ring-down preview when idle or on Match tab
    const tMin = 0, tMax = 480, fMin = 0, fMax = 800;
    const fx = (t) => x0 + pw * (t - tMin) / (tMax - tMin);
    const fy = (f) => y1 - ph * (f - fMin) / (fMax - fMin);
    if (subEl) subEl.textContent = 'Target ring-down preview (record or upload taps)';
    g.fillStyle = '#f8f9fb'; g.fillRect(x0, y0, pw, ph);
    const modes = (st.predicted || []).filter((m) => m.isBreathing && m.f <= fMax).slice(0, 4);
    for (const m of modes) {
      const y = fy(m.f);
      const tau = 260 / Math.max(0.7, m.f / (modes[0]?.f || 120));
      const grad = g.createLinearGradient(x0, y, x1, y);
      grad.addColorStop(0, 'rgba(68,114,162,' + (0.45 * Math.min(1, m.relLoudness + 0.25)).toFixed(2) + ')');
      grad.addColorStop(Math.min(0.95, tau / 480), 'rgba(68,114,162,0.14)');
      grad.addColorStop(1, 'rgba(68,114,162,0.02)');
      g.strokeStyle = grad; g.lineWidth = 5;
      g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
      g.font = '10px ' + SANS; g.fillStyle = C.muted; g.textAlign = 'right';
      g.fillText('(' + m.label.join(',') + ') ' + m.f.toFixed(0) + ' Hz', x1 - 6, y - 4);
    }
    const sx = fx(55);
    g.save(); g.strokeStyle = 'rgba(29,29,31,.35)'; g.setLineDash([4, 3]);
    g.beginPath(); g.moveTo(sx, y0); g.lineTo(sx, y1); g.stroke(); g.setLineDash([]);
    g.font = '10px ' + SANS; g.fillStyle = C.muted; g.textAlign = 'left';
    g.fillText('55 ms ring-down', sx + 5, y0 + 13);
    g.restore();
    axes(g, x0, y0, x1, y1, niceTicks(0, tMax, 5), niceTicks(0, fMax, 5), fx, fy, 'Time after strike (ms)', 'Frequency (Hz)');
    g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
    window.__ftt.plots.spectro = { x0, x1, y0, y1, w, h, tMin, tMax, fMin, fMax, spec: null, previewModes: modes };
  }
}

function spectrumDbAt(spec, f) {
  if (!spec?.db?.length || !(spec.df > 0) || !Number.isFinite(f)) return null;
  const n = spec.db.length;
  const x = (f - spec.f0) / spec.df - 0.5;
  if (x <= 0) return spec.db[0];
  if (x >= n - 1) return spec.db[n - 1];
  const i = Math.floor(x), t = x - i;
  return spec.db[i] * (1 - t) + spec.db[i + 1] * t;
}

function plottedPeakDb(spec, peakHz, fallbackDb) {
  const onCurve = spectrumDbAt(spec, peakHz);
  if (Number.isFinite(onCurve)) return onCurve;
  return fallbackDb;
}

function drawSpectrum() {
  const { g, w, h } = prep($('specCv'));
  const modes = st.predicted || []; const f11 = modes[0]?.f || 200;
  const fMax = Math.min(1200, Math.max(400, f11 * 5.2)), dbMin = -45;
  const x0 = 44, x1 = w - 14, y0 = 62, y1 = h - 32;
  const fx = (f) => x0 + (x1 - x0) * f / fMax, fy = (d) => y0 + (y1 - y0) * (Math.max(dbMin, Math.min(0, d)) / dbMin);
  axes(g, x0, y0, x1, y1, niceTicks(0, fMax, 6), [0, -10, -20, -30, -40], fx, fy, 'frequency (Hz)', 'dB');
  g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
  let spec = null;
  if (st.tab === 'measure' && st.result?.detection?.spectrum) spec = st.result.detection.spectrum;
  else if (st.tab === 'match') {
    const n = 600, db = []; for (let i = 0; i < n; i++) { const f = (i + 0.5) * fMax / n; let p = 1e-5; for (const m of modes) { if (m.isBreathing && !st.modeOn[m.label.join(',')] && ['1,1', '3,1', '5,1'].includes(m.label.join(','))) continue; const bw = m.f / 60; p += (m.relLoudness ** 2) / (1 + ((f - m.f) / (bw / 2)) ** 2); } db.push(10 * Math.log10(p)); }
    const top = Math.max(...db); spec = { f0: 0, df: fMax / n, db: db.map((v) => v - top) };
  }
  const curve = [];
  if (spec) {
    g.beginPath(); g.moveTo(fx(0), fy(dbMin));
    spec.db.forEach((d, i) => { const f = spec.f0 + (i + 0.5) * spec.df; if (f <= fMax) { g.lineTo(fx(f), fy(d)); curve.push([fx(f), fy(d)]); } });
    g.lineTo(fx(Math.min(fMax, spec.f0 + spec.db.length * spec.df)), fy(dbMin)); g.closePath();
    g.fillStyle = 'rgba(0,0,0,.035)'; g.fill(); g.strokeStyle = '#3a3a3c'; g.lineWidth = 1; g.stroke();
  }
  const vis = measureIdle() ? [] : modes.filter((m) => m.f <= fMax).map((m) => ({ m, x: fx(m.f), br: m.isBreathing, f11: m.label[0] === 1 && m.label[1] === 1 }));
  const matchedKeys = new Set(st.tab === 'measure' && st.result?.best ? st.result.best.matched.map((q) => q.mode.join(',')) : []);
  const lab = vis.filter((v) => v.br || matchedKeys.has(v.m.label.join(',')));
  for (const v of vis) {
    g.setLineDash(v.br ? [4, 3] : [1.5, 3]); g.strokeStyle = v.br ? C.blue : C.faint; g.lineWidth = v.f11 ? 2.6 : 1;
    g.globalAlpha = v.f11 ? 1 : v.br ? 0.8 : 0.7;
    g.beginPath(); g.moveTo(v.x, y1); g.lineTo(v.x, y0 + 2); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
  }
  const peakDots = [];
  if (st.tab === 'measure' && st.result?.best) for (const q of st.result.best.matched) {
    if (q.peak > fMax) continue;
    const d = plottedPeakDb(spec, q.peak, 20 * Math.log10(q.amp));
    const x = fx(q.peak), y = fy(d);
    peakDots.push({ x, y, f: q.peak, db: d, mode: '(' + q.mode.join(',') + ')', tau_ms: q.tau_ms });
    g.fillStyle = C.ink; g.beginPath(); g.arc(x, y, 2.8, 0, 7); g.fill();
  }
  window.__ftt.plots.spectrum = { x0, x1, y0, y1, w, h, xMin: 0, xMax: fMax, yMin: dbMin, yMax: 0, spec, points: peakDots };
  // labels: obstacles = curve samples, mode lines, measured dots, placed labels
  const obstacles = [];
  for (let i = 0; i < curve.length; i += 1) obstacles.push([curve[i][0] - 1.5, curve[i][1] - 3, curve[i][0] + 1.5, curve[i][1] + 2]);
  for (const v of vis) obstacles.push([v.x - (v.f11 ? 2.5 : 1.5), y0, v.x + (v.f11 ? 2.5 : 1.5), y1]);
  for (const pt of peakDots) obstacles.push([pt.x - 4, pt.y - 4, pt.x + 4, pt.y + 4]);
  const placed = [];
  window.__ftt.specLabels = [];
  const order = [...lab].sort((a, b) => (b.f11 - a.f11) || (b.br - a.br) || (a.x - b.x));
  for (const v of order) {
    const txt = '(' + v.m.label.join(',') + ')';
    g.font = (v.f11 ? '700 12px ' : v.br ? '500 10px ' : '400 10px ') + SANS;
    const tw = g.measureText(txt).width, th = v.f11 ? 13 : 11;
    let best = null;
    const dxs = [0, tw / 2 + 4, -(tw / 2 + 4), tw + 6, -(tw + 6)];
    const rows = Math.floor((y0 - 8) / (th + 2));
    outer: for (let row = 0; row < rows; row++) for (const dx of dxs) {
      const cx = v.x + dx, top = y0 - 4 - th - row * (th + 2);
      const bx = [cx - tw / 2 - 2, top, cx + tw / 2 + 2, top + th];
      if (bx[0] < 2 || bx[2] > w - 2 || top < 1 || bx[3] > y0 - 3) continue;
      if (placed.some((p) => overlaps(bx, p))) continue;
      if (obstacles.some((p) => overlaps(bx, p))) continue;
      best = { cx, bx, base: top + th - 2 }; break outer;
    }
    if (!best) continue;
    placed.push(best.bx);
    window.__ftt.specLabels.push({ txt, box: best.bx });
    g.fillStyle = v.f11 ? C.blue : v.br ? C.blue : C.muted; g.textAlign = 'center';
    g.save(); g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 3; g.strokeText(txt, best.cx, best.base); g.fillText(txt, best.cx, best.base); g.restore(); window.__ftt.chartText.push(txt);
  }
}

function drawCal() {
  if (st.tab === 'community') { drawCompareStrength(); return; }
  const { g, w, h } = prep($('calCv')); window.__ftt.calLabel = null; if (!st.cal) return;
  const pts = st.cal.points, fmaxv = pts[pts.length - 1].f_v2 * 1.07 * 1.05;
  const m = st.tab === 'measure' ? measured() : null;
  const measA = m ? assessment(m).alpha : core.targetAlpha(st.p.kind);
  const kT = st.p.kind === 'tilting' ? Math.sqrt(measA) : 1;
  const blo = st.p.lo * kT, bhi = st.p.hi * kT;
  let T = null, f = null; const k = st.cal.k_hz_at_1N_per_mm.v2;
  if (m) { T = m.T0_N_per_mm; f = m.f11_hz; } else { T = st.targetT0; f = k * Math.sqrt(T); }
  const Tmax = Math.max(pts[pts.length - 1].T0, bhi * 1.3, T * 1.6);
  const x0 = 44, x1 = w - 14, y0 = 62, y1 = h - 32, fx = (v) => x0 + (x1 - x0) * v / Tmax, fy = (v) => y1 - (y1 - y0) * v / fmaxv;
  window.__ftt.plots.strength = { x0, x1, y0, y1, w, h, xMin: 0, yMin: 0, xMax: Tmax, yMax: fmaxv };
  g.fillStyle = 'rgba(29,138,78,.08)'; g.fillRect(fx(blo), y0, fx(Math.min(bhi, Tmax)) - fx(blo), y1 - y0);
  axes(g, x0, y0, x1, y1, niceTicks(0, Tmax, 5), niceTicks(0, fmaxv, 5), fx, fy, 'T_0 (N/mm)', 'f(1,1) (Hz)');
  g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
  g.fillStyle = C.green; g.font = '10px ' + SANS; g.textAlign = 'center'; const tbx = (fx(blo) + fx(Math.min(bhi, Tmax))) / 2; subLabel(g, 'target', tbx, y1 - 6); window.__ftt.targetLabels.strength = { txt: 'target', x: tbx, y: y1 - 6, band: [fx(blo), fx(Math.min(bhi, Tmax))], color: C.green };

  g.beginPath(); pts.forEach((p, i) => { const x = fx(p.T0 * 1.07), y = fy(p.f_v2); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  for (let i = pts.length - 1; i >= 0; i--) g.lineTo(fx(pts[i].T0 * 0.93), fy(pts[i].f_v2)); g.closePath(); g.fillStyle = 'rgba(0,113,227,.08)'; g.fill();
  g.beginPath(); g.strokeStyle = C.blue; g.lineWidth = 1.8; pts.forEach((p, i) => { const x = fx(p.T0), y = fy(p.f_v2); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
  if (!measureIdle() && T !== null && T <= Tmax) {
    g.fillStyle = 'rgba(0,113,227,.18)'; g.beginPath(); g.arc(fx(T), fy(f), 9, 0, 7); g.fill();
    g.fillStyle = C.blue; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(fx(T), fy(f), 4.5, 0, 7); g.fill(); g.stroke();
    // point label: clamped inside the plot area, never over the y-axis labels or the curve / band edges
    const txt = f.toFixed(1) + ' Hz, ' + T.toFixed(3) + ' N/mm';
    g.font = '500 11px ' + SANS;
    const tw = g.measureText(txt).width, th = 13, px = fx(T), py = fy(f);
    const curvePts = []; pts.forEach((p) => { curvePts.push([fx(p.T0), fy(p.f_v2)]); curvePts.push([fx(p.T0 * 1.07), fy(p.f_v2)]); curvePts.push([fx(p.T0 * 0.93), fy(p.f_v2)]); });
    const curveHit = (b) => curvePts.some(([x, y]) => x >= b[0] - 2 && x <= b[2] + 2 && y >= b[1] - 2 && y <= b[3] + 2);
    const cands = [];
    for (const dy of [-14, 20, -28, 34, -42, 48]) for (const dx of [12, -12, 0, 26, -26]) cands.push([dx, dy]);
    let best = null;
    for (const [dx, dy] of cands) {
      let L = dx > 0 ? px + dx : dx < 0 ? px + dx - tw : px - tw / 2;
      L = Math.max(x0 + 6, Math.min(L, x1 - 6 - tw));
      const base = py + dy, b = [L - 3, base - th + 2, L + tw + 3, base + 4];
      if (b[1] < y0 + 1 || b[3] > y1 - 2) continue;
      if (px + 10 >= b[0] && px - 10 <= b[2] && py + 10 >= b[1] && py - 10 <= b[3]) continue;   // the point marker
      if (curveHit(b)) continue;
      best = { L, base, b }; break;
    }
    if (!best) { const L = Math.max(x0 + 6, Math.min(px - tw / 2, x1 - 6 - tw)), base = y0 + th + 2; best = { L, base, b: [L - 3, base - th + 2, L + tw + 3, base + 4] }; }
    g.save(); g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 3.5;
    g.fillStyle = C.ink; g.textAlign = 'left'; g.strokeText(txt, best.L, best.base); g.fillText(txt, best.L, best.base); window.__ftt.chartText.push(txt); g.restore();
    window.__ftt.calLabel = { txt, box: best.b, padL: x0, padR: w - x1, W: w };
  }
}

// Tension Ratio
function haloText(g, txt, x, y) { g.save(); g.lineJoin = 'round'; g.strokeStyle = 'rgba(255,255,255,.92)'; g.lineWidth = 3.5; g.strokeText(txt, x, y); g.fillText(txt, x, y); g.restore(); }
function drawHealthyZone(g, fx, fy, xmax, ymax) {
  const k = st.p.kind === 'nontilting' ? 'nontilting' : 'tilting', W = core.ANISO_WINDOWS[k];
  const [aLo, aHi] = W.healthy, lo = st.p.lo, hi = st.p.hi, pts = [];
  if (k === 'tilting') {
    pts.push([aLo * lo, lo], [aHi * lo, lo], [aHi * hi, hi], [aLo * hi, hi]);
  } else {
    const N = 24;
    for (let i = 0; i <= N; i++) { const a = aLo * (aHi / aLo) ** (i / N); pts.push([lo * Math.sqrt(a), lo / Math.sqrt(a)]); }
    for (let i = N; i >= 0; i--) { const a = aLo * (aHi / aLo) ** (i / N); pts.push([hi * Math.sqrt(a), hi / Math.sqrt(a)]); }
  }
  g.save(); g.beginPath(); g.rect(fx(0), fy(ymax), fx(xmax) - fx(0), fy(0) - fy(ymax)); g.clip();
  g.beginPath(); pts.forEach(([x, y], i) => { i ? g.lineTo(fx(x), fy(y)) : g.moveTo(fx(x), fy(y)); }); g.closePath();
  g.fillStyle = 'rgba(29,138,78,.08)'; g.fill();
  g.strokeStyle = 'rgba(29,138,78,.22)'; g.lineWidth = 1; g.stroke();
  g.restore();
}
function drawCross() {
  if (st.tab === 'community') { drawCompareBalance(); return; }
  const { g, w, h } = prep($('crossCv')); const X = st.cross; if (!X || !X.lines.length) return;
  const { Tl: Tx, Ts: Ty } = lsTensions(X.point.Tx, X.point.Ty);
  const x0 = 44, x1 = w - 14, y0 = 62, y1 = h - 32;
  // keep the healthy target zone in view even when the measured point is far from it
  const zk = st.p.kind === 'nontilting' ? 'nontilting' : 'tilting', zW = core.ANISO_WINDOWS[zk], [zaLo, zaHi] = zW.healthy;
  const zLong = zk === 'tilting' ? zaHi * st.p.hi : st.p.hi * Math.sqrt(zaHi), zShort = zk === 'tilting' ? st.p.hi : st.p.hi / Math.sqrt(zaLo);
  const relax = tiltingRelaxation();
  const needX = Math.max(Tx * 2.0, ...X.lines.filter((l) => l.Tx_int < Tx * 5).map((l) => l.Tx_int * 1.06), zLong * 1.15, relax ? relax.Tl * 1.15 : 0, 0.1);
  const needY = Math.max(Ty * 1.85, ...X.lines.filter((l) => l.Ty_int < Ty * 3.2).map((l) => l.Ty_int * 1.06), zShort * 1.15, relax ? relax.Ts * 1.15 : 0, 0.1);
  const pw = Math.max(1, x1 - x0), ph = Math.max(1, y1 - y0);
  // Strict 1:1 N/mm per pixel scale so alpha = 1 is a true 45-degree diagonal
  const pxPerN = Math.min(pw / needX, ph / needY);
  const xmax = pw / pxPerN, ymax = ph / pxPerN;
  const fx = (v) => x0 + v * pxPerN, fy = (v) => y1 - v * pxPerN;
  const balPts = [];
  if (!measureIdle()) {
    balPts.push({ label: 'Measured', Tl: Tx, Ts: Ty, alpha: Tx / Ty, T0: Math.sqrt(Tx * Ty), x: fx(Tx), y: fy(Ty) });
    if (st.tab === 'measure' && st.result?.competingHypotheses?.length) {
      for (const ch of st.result.competingHypotheses) {
        const cLS = lsTensions(ch.Tx_N_per_mm, ch.Ty_N_per_mm);
        balPts.push({ label: 'Competing (' + Math.round(ch.scoreRatio * 100) + '%)', Tl: cLS.Tl, Ts: cLS.Ts, alpha: cLS.Tl / cLS.Ts, T0: ch.T0_N_per_mm, x: fx(cLS.Tl), y: fy(cLS.Ts), competing: true });
      }
    }
  }
  window.__ftt.plots.balance = { x0, x1, y0, y1, w, h, xMin: 0, yMin: 0, xMax: xmax, yMax: ymax, pxPerN, points: balPts };
  const fmt = (v) => (xmax < 1.2 ? v.toFixed(2) : v.toFixed(1));
  drawHealthyZone(g, fx, fy, xmax, ymax);
  axes(g, x0, y0, x1, y1, niceTicks(0, xmax, 5).map(fmt).map(Number), niceTicks(0, ymax, 5).map(fmt).map(Number), fx, fy, 'T_long (N/mm)', 'T_short (N/mm)');
  g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
  const clipSeg = (ax, ay, bx, by) => {
    let t0 = 0, t1 = 1; const dx = bx - ax, dy = by - ay;
    const p = [-dx, dx, -dy, dy], q = [ax, xmax - ax, ay, ymax - ay];
    for (let i = 0; i < 4; i++) { if (p[i] === 0) { if (q[i] < 0) return null; } else { const r = q[i] / p[i]; if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; } } }
    return [[ax + t0 * dx, ay + t0 * dy], [ax + t1 * dx, ay + t1 * dy]];
  };
  const idle = measureIdle();
  // Faint 45-degree alpha = 1 reference diagonal
  const diagEnd = Math.min(xmax, ymax);
  g.save(); g.strokeStyle = 'rgba(110,110,115,.22)'; g.lineWidth = 1; g.setLineDash([2, 4]);
  g.beginPath(); g.moveTo(fx(0), fy(0)); g.lineTo(fx(diagEnd), fy(diagEnd)); g.stroke(); g.setLineDash([]);
  g.font = '10px ' + SANS; g.fillStyle = C.faint; g.textAlign = 'right';
  g.fillText('alpha = 1', fx(diagEnd) - 4, fy(diagEnd) + 12);
  g.restore();
  // Subtle hollow marker for competing low-mode hypothesis if present
  if (!idle && st.tab === 'measure' && st.result?.competingHypotheses?.length) {
    for (const ch of st.result.competingHypotheses) {
      const cLS = lsTensions(ch.Tx_N_per_mm, ch.Ty_N_per_mm);
      if (cLS.Tl <= xmax && cLS.Ts <= ymax) {
        g.save(); g.strokeStyle = C.amber; g.fillStyle = '#fff'; g.lineWidth = 1.6;
        g.beginPath(); g.arc(fx(cLS.Tl), fy(cLS.Ts), 4.2, 0, 7); g.fill(); g.stroke();
        g.restore();
      }
    }
  }
  const ray = idle ? null : clipSeg(0, 0, Tx * 100, Ty * 100);
  if (ray) { g.strokeStyle = 'rgba(0,113,227,.55)'; g.lineWidth = 1.2; g.beginPath(); g.moveTo(fx(0), fy(0)); g.lineTo(fx(ray[1][0]), fy(ray[1][1])); g.stroke(); }
  const xLong = !(st.p.Ly_mm > st.p.Lx_mm);
  const segs = idle ? [] : X.lines.map((l) => xLong ? clipSeg(l.Tx_int, 0, 0, l.Ty_int) : clipSeg(l.Ty_int, 0, 0, l.Tx_int));
  segs.forEach((seg, i) => { if (!seg) return; const col = LINE_COLORS[i % LINE_COLORS.length];
    g.strokeStyle = col; g.lineWidth = 1.3; g.beginPath(); g.moveTo(fx(seg[0][0]), fy(seg[0][1])); g.lineTo(fx(seg[1][0]), fy(seg[1][1])); g.stroke(); });
  const boxes = [];
  const hit = (bx) => boxes.some((q) => overlaps(bx, q));
  const P = [fx(Tx), fy(Ty)];
  if (!idle) boxes.push([P[0] - 12, P[1] - 12, P[0] + 12, P[1] + 12]);
  // alpha label: rotated to the ray's screen angle, centered on the ray
  window.__ftt.alphaLabel = null;
  if (ray) {
    const A = [fx(ray[0][0]), fy(ray[0][1])], B = [fx(ray[1][0]), fy(ray[1][1])];
    let ang = Math.atan2(B[1] - A[1], B[0] - A[0]); if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
    const txt = 'alpha = ' + (Tx / Ty).toFixed(2);
    g.font = '600 11px ' + SANS; const tw = g.measureText(txt).width, len = Math.hypot(B[0] - A[0], B[1] - A[1]);
    let chosen = null;
    for (const fr of [0.78, 0.86, 0.68, 0.58, 0.48, 0.38]) {
      const cx = A[0] + (B[0] - A[0]) * fr, cy = A[1] + (B[1] - A[1]) * fr;
      const hw = tw / 2 + 3, hh = 7, c = Math.abs(Math.cos(ang)), s = Math.abs(Math.sin(ang));
      const ex = hw * c + hh * s, ey = hw * s + hh * c;
      const bx = [cx - ex, cy - ey, cx + ex, cy + ey];
      if (bx[0] < x0 + 1 || bx[2] > x1 - 1 || bx[1] < y0 + 1 || bx[3] > y1 - 1) continue;
      if (hit(bx)) continue;
      chosen = { cx, cy, bx }; break;
    }
    if (!chosen) { const fr = 0.8; chosen = { cx: A[0] + (B[0] - A[0]) * fr, cy: A[1] + (B[1] - A[1]) * fr, bx: null }; }
    if (chosen.bx) boxes.push(chosen.bx);
    g.save(); g.translate(chosen.cx, chosen.cy); g.rotate(ang);
    g.fillStyle = 'rgba(255,255,255,.94)'; g.beginPath(); g.roundRect(-tw / 2 - 3, -8, tw + 6, 16, 4); g.fill();
    g.fillStyle = C.blue; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, 0, 0.5); g.restore(); g.textBaseline = 'alphabetic'; window.__ftt.chartText.push(txt);
    window.__ftt.alphaLabel = { txt, angle: ang, x: chosen.cx, y: chosen.cy };
  }
  g.font = '600 10.5px ' + SANS;
  segs.forEach((seg, i) => {
    if (!seg) return; const col = LINE_COLORS[i % LINE_COLORS.length], txt = '(' + X.lines[i].label.join(',') + ')', tw = g.measureText(txt).width;
    const A = [fx(seg[0][0]), fy(seg[0][1])], B = [fx(seg[1][0]), fy(seg[1][1])];
    let dx = B[0] - A[0], dy = B[1] - A[1]; const len = Math.hypot(dx, dy) || 1; dx /= len; dy /= len;
    let nx = -dy, ny = dx; if (ny > 0) { nx = -nx; ny = -ny; }
    let best = null;
    for (let s = 0.04; s <= 0.96; s += 0.03) for (const side of [1, -1]) for (const off of [9, 15, 22]) {
      const px = A[0] + (B[0] - A[0]) * s, py = A[1] + (B[1] - A[1]) * s;
      const cx0 = px + side * nx * off, cy0 = py + side * ny * off;
      const bx = [cx0 - tw / 2 - 2, cy0 - 7, cx0 + tw / 2 + 2, cy0 + 5];
      if (bx[0] < x0 + 2 || bx[2] > x1 - 2 || bx[1] < y0 + 1 || bx[3] > y1 - 2) continue;
      if (hit(bx)) continue;
      const score = Math.hypot(px - P[0], py - P[1]) + (side < 0 ? -6 : 0);
      if (!best || score > best.score) best = { score, cx0, cy0, bx };
    }
    if (!best) return;
    boxes.push(best.bx); g.fillStyle = col; g.textAlign = 'center'; haloText(g, txt, best.cx0, best.cy0 + 3); window.__ftt.chartText.push(txt);
  });
  if (!idle) {
  g.fillStyle = 'rgba(0,113,227,.16)'; g.beginPath(); g.arc(P[0], P[1], 11, 0, 7); g.fill();
  g.fillStyle = C.blue; g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.beginPath(); g.arc(P[0], P[1], 4.5, 0, 7); g.fill(); g.stroke();
  }
  drawRelaxationArrow(g, fx, fy, boxes, relax);
  drawBalanceTargetLabel(g, fx, fy, boxes, segs, ray, P);
}
function tiltingRelaxation() {
  if (st.p.kind !== 'tilting') return null;
  const m = measured();
  let Ts = TARGET_BANDS.tilting.nominal, Tl = Ts * core.TARGET_ALPHA.tilting;
  if (m) ({ Tl, Ts } = lsTensions(m.Tx_N_per_mm, m.Ty_N_per_mm));
  const endTl = Math.max(0, Tl - 0.04), endTs = Math.max(0, Ts - 0.11);
  if (!(Tl > 0) || !(Ts > 0) || (endTl === Tl && endTs === Ts)) return null;
  return { Tl, Ts, endTl, endTs };
}
function drawRelaxationArrow(g, fx, fy, boxes, relax) {
  const plot = window.__ftt.plots.balance;
  if (plot) plot.relax = null;
  if (!relax) return;
  const xA = fx(relax.Tl), yA = fy(relax.Ts), xB = fx(relax.endTl), yB = fy(relax.endTs);
  const dx = xB - xA, dy = yB - yA, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const startPad = Math.min(9, Math.max(0, len - 10));
  g.save();
  g.strokeStyle = 'rgba(110,110,115,.62)'; g.fillStyle = 'rgba(110,110,115,.62)';
  g.lineWidth = 1.25; g.setLineDash([3.5, 3.2]);
  g.beginPath(); g.moveTo(xA + ux * startPad, yA + uy * startPad); g.lineTo(xB - ux * 6, yB - uy * 6); g.stroke();
  g.setLineDash([]);
  g.beginPath();
  g.moveTo(xB, yB);
  g.lineTo(xB - ux * 7.5 - uy * 3.4, yB - uy * 7.5 + ux * 3.4);
  g.lineTo(xB - ux * 7.5 + uy * 3.4, yB - uy * 7.5 - ux * 3.4);
  g.closePath(); g.fill();
  const txt = '~100k cycles';
  g.font = '10px ' + SANS; g.fillStyle = 'rgba(110,110,115,.9)'; g.textAlign = 'right';
  const tw = g.measureText(txt).width;
  let lx = xB - 7, ly = yB + 13;
  const pad = 4;
  lx = Math.max(plot.x0 + tw + pad, Math.min(plot.x1 - pad, lx));
  ly = Math.max(plot.y0 + 10, Math.min(plot.y1 - 4, ly));
  haloText(g, txt, lx, ly);
  g.restore();
  window.__ftt.chartText.push(txt);
  boxes.push([lx - tw - 2, ly - 10, lx + 2, ly + 3]);
  if (plot) plot.relax = { x0: xA, y0: yA, x1: xB, y1: yB, labelX: lx, labelY: ly, labelW: tw, Tl: relax.Tl, Ts: relax.Ts, endTl: relax.endTl, endTs: relax.endTs };
}
// green "target" label inside the healthy zone on Tension Balance
function healthyPolys(fx, fy) {
  const k = st.p.kind === 'nontilting' ? 'nontilting' : 'tilting', W = core.ANISO_WINDOWS[k];
  const [aLo, aHi] = W.healthy, lo = st.p.lo, hi = st.p.hi;
  if (k === 'tilting') return [[[aLo * lo, lo], [aHi * lo, lo], [aHi * hi, hi], [aLo * hi, hi]].map(([x, y]) => [fx(x), fy(y)])];
  const pts = [], N = 24;
  for (let i = 0; i <= N; i++) { const a = aLo * (aHi / aLo) ** (i / N); pts.push([lo * Math.sqrt(a), lo / Math.sqrt(a)]); }
  for (let i = N; i >= 0; i--) { const a = aLo * (aHi / aLo) ** (i / N); pts.push([hi * Math.sqrt(a), hi / Math.sqrt(a)]); }
  return [pts.map(([x, y]) => [fx(x), fy(y)])];
}
function drawBalanceTargetLabel(g, fx, fy, boxes, segs, ray, P) {
  window.__ftt.targetLabels.balance = null;
  const cv = $('crossCv'), pl = window.__ftt.plots.balance; if (!pl) return;
  const poly = healthyPolys(fx, fy)[0]; if (!poly || poly.length < 3) return;
  const inside = (x, y) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const txt = 'target'; g.font = '10px ' + SANS; const tw = g.measureText(txt).width, th = 11;
  const segsPx = segs.filter(Boolean).map((sg) => [[fx(sg[0][0]), fy(sg[0][1])], [fx(sg[1][0]), fy(sg[1][1])]]);
  if (ray) segsPx.push([[fx(ray[0][0]), fy(ray[0][1])], [fx(ray[1][0]), fy(ray[1][1])]]);
  const dSeg = (px, py, A, B) => { const dx = B[0] - A[0], dy = B[1] - A[1], L2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((px - A[0]) * dx + (py - A[1]) * dy) / L2)); return Math.hypot(px - A[0] - t * dx, py - A[1] - t * dy); };
  const cx0 = poly.reduce((a, p) => a + p[0], 0) / poly.length, cy0 = poly.reduce((a, p) => a + p[1], 0) / poly.length;
  // long axis of the zone (PCA), used when the word only fits rotated
  let sxx = 0, syy = 0, sxy = 0; poly.forEach(([x, y]) => { sxx += (x - cx0) ** 2; syy += (y - cy0) ** 2; sxy += (x - cx0) * (y - cy0); });
  let ang = 0.5 * Math.atan2(2 * sxy, sxx - syy); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const search = (a, pad) => {
    const hw = tw / 2 + 2, hh = th / 2 + 1, c = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
    let best = null;
    for (let x = Math.min(...xs) - pad; x <= Math.max(...xs) + pad; x += 1.5) for (let y = Math.min(...ys) - pad; y <= Math.max(...ys) + pad; y += 1.5) {
      const ex = hw * c + hh * sn, ey = hw * sn + hh * c;
      const b = [x - ex, y - ey, x + ex, y + ey];
      if (b[0] < pl.x0 + 1 || b[2] > pl.x1 - 1 || b[1] < pl.y0 + 1 || b[3] > pl.y1 - 1) continue;
      const ux = [Math.cos(a), Math.sin(a)], uy = [-Math.sin(a), Math.cos(a)];
      const pts = [];
      for (const u of [-1, -0.5, 0, 0.5, 1]) for (const v of [-1, 0, 1]) pts.push([x + u * hw * ux[0] + v * hh * uy[0], y + u * hw * ux[1] + v * hh * uy[1]]);
      const inCount = pts.filter(([px, py]) => inside(px, py)).length;
      if (pad === 0 ? inCount < pts.length : inCount > 0) continue;   // inside: fully in zone; outside: fully out of zone
      if (pad > 0) {
        let edge = Infinity;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) for (const [px, py] of pts) edge = Math.min(edge, dSeg(px, py, poly[j], poly[i]));
        if (edge < 4) continue;
      }
      if (boxes.some((q) => q && b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1])) continue;
      let d = Infinity; for (const [A, B] of segsPx) for (const [px, py] of pts) d = Math.min(d, dSeg(px, py, A, B));
      if (d < 3.5) continue;
      const score = Math.min(d, 14) * 0.5 - Math.hypot(x - cx0, y - cy0) * 0.5;
      if (!best || score > best.score) best = { x, y, b, a, score };
    }
    return best;
  };
  let best = search(0, 0), where = 'inside';
  if (!best) { best = search(ang, 0); where = 'inside, rotated'; }
  if (!best) { best = search(0, 60); where = 'beside'; }
  if (!best) { best = { x: cx0, y: cy0, b: [cx0 - tw / 2, cy0 - th / 2, cx0 + tw / 2, cy0 + th / 2], a: 0 }; where = 'fallback'; }
  g.save(); g.translate(best.x, best.y); g.rotate(best.a);
  g.fillStyle = C.green; g.font = '10px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
  haloText(g, txt, 0, 0); g.restore(); g.textBaseline = 'alphabetic';
  window.__ftt.chartText.push(txt);
  window.__ftt.targetLabels.balance = { txt, box: best.b, poly, where, angle: best.a };
}

function drawAll() {
  updateReadoutTargets();
  window.__ftt.chartText = [];
  window.__ftt.plots = {};
  window.__ftt.targetLabels = {};
  drawSpectrogram();
  window.__ftt.communityPoints = [];
  window.__ftt.communityCurves = [];
  window.__ftt.drawn = { measureIdle: measureIdle() };
  window.__ftt.plotMode = st.tab === 'community' ? 'compare' : 'tune';
  window.__ftt.tuneBlue = st.tab !== 'community';
  document.body.dataset.tab = st.tab;
  syncPrinterToggles();
  drawSpectrum(); drawCross(); drawCal();
  renderCommunityChrome();
}

// ------------------------------------------------------------ guided tap diagram
let onsetCount = 0;
function drawVat(activeZone, recording) {
  const svg = $('vatSvg');
  const L = Math.max(st.p.Lx_mm || 200, st.p.Ly_mm || 120), S = Math.min(st.p.Lx_mm || 200, st.p.Ly_mm || 120);
  const maxW = 250, maxH = 150; let W = maxW, H = W * S / L; if (H > maxH) { H = maxH; W = H * L / S; }
  const ox = 34 + (maxW - W) / 2, oy = 14 + (maxH - H) / 2;
  const pts = [[ox + W / 2, oy + H / 2], [ox + W / 2, oy + H * 0.2], [ox + W * 0.14, oy + H / 2]];
  let s = '<rect x="' + ox + '" y="' + oy + '" width="' + W + '" height="' + H + '" rx="10" fill="#fafafa" stroke="#d2d2d7"/>';
  s += '<text x="' + (ox + W / 2) + '" y="' + (oy + H + 16) + '" text-anchor="middle" font-size="10" fill="#6e6e73">L_long = ' + L + ' mm</text>';
  s += '<text transform="translate(' + (ox - 10) + ' ' + (oy + H / 2) + ') rotate(-90)" text-anchor="middle" font-size="10" fill="#6e6e73">L_short = ' + S + ' mm</text>';
  pts.forEach((p, z) => {
    const done = onsetCount >= (z + 1) * 3, active = z === activeZone;
    s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="4" fill="' + (active ? '#0071e3' : done ? '#0071e3' : '#c7c7cc') + '" opacity="' + (active || done ? 1 : 0.8) + '"/>';
    if (active) s += '<circle class="ripple" cx="' + p[0] + '" cy="' + p[1] + '" r="8" fill="none" stroke="#0071e3" stroke-width="1.5"/>';
    s += '<text x="' + p[0] + '" y="' + (p[1] + (z === 1 ? -12 : 18)) + '" text-anchor="middle" font-size="9.5" fill="' + (active ? '#1d1d1f' : '#86868b') + '" font-weight="' + (active ? 600 : 400) + '">' + (z + 1) + '</text>';
  });
  svg.innerHTML = s.replace(/L_(long|short)/g, 'L<tspan baseline-shift="sub" font-size="7">$1</tspan>');
}
function guideUpdate(recording) {
  const zone = Math.min(2, Math.floor(onsetCount / 3)), doneAll = onsetCount >= 9;
  const lis = document.querySelectorAll('#guideSeq li');
  lis.forEach((li, z) => { li.classList.toggle('active', !doneAll && z === zone); li.classList.toggle('done', onsetCount >= (z + 1) * 3);
    li.querySelectorAll('i').forEach((d, k) => { d.className = onsetCount > z * 3 + k ? 'hit' : ''; }); });
  const step = doneAll ? 'All 9 taps captured, press stop' : 'Tap ' + ((onsetCount % 3) + 1) + ' of 3, ' + ZONES[zone];
  $('guideStep').textContent = recording || onsetCount ? step : 'Tap 1 of 3, Center';
  if (!recording && !onsetCount) $('guideStep').innerHTML = '<span class="nowrap">1. Center (3x)</span>, <span class="nowrap">2. Near long edge (3x)</span>, <span class="nowrap">3. Near short edge (3x)</span>';
  drawVat(doneAll ? -1 : zone, recording);
}
function protoReset() { onsetCount = 0; guideUpdate(false); $('protoHint').textContent = 'Press record, then follow the guide in order. Wait at least 1s between taps.'; }
function onOnset(t, dt) {
  if (onsetCount >= 9) return;
  if (dt !== null && dt < core.MIN_TAP_SPACING_S) { $('protoHint').textContent = 'A bit fast. Wait at least 1s between taps so each one rings out.'; return; }
  onsetCount++; guideUpdate(true);
  $('protoHint').textContent = onsetCount >= 9 ? 'All 9 taps captured, press stop.' : 'Good. Next: ' + ZONES[Math.min(2, Math.floor(onsetCount / 3))] + '.';
  updateBanner();
}

// ------------------------------------------------------------ measure flow
function setStatus(t, err) { const s = $('status'); s.textContent = t; s.className = 'status small ' + (err ? 'err' : 'muted'); }
function runAnalysis(pcm, sampleRate, label) {
  setStatus('Analyzing ' + label + '...');
  setTimeout(() => {
    const t = performance.now();
    try {
      const r = core.analyzeRecording(pcm, sampleRate, physParams({ anisoMode: st.p.anisoMode }));
      st.result = r; renderResults(r, label, performance.now() - t);
    } catch (e) { console.error(e); setStatus('Analysis failed: ' + e.message, true); }
    recompute();
  }, 30);
}
function toneColor(tone) { return tone === 'good' ? C.green : tone === 'bad' ? C.red : tone === 'warn' ? C.amber : C.ink; }
function targetF11Range() {
  const aniso = core.targetTensions(st.p.kind, 1, st.p.Lx_mm, st.p.Ly_mm).anisoXY;
  return [st.p.lo, st.p.hi].map((T) => core.predictModes(physParams({ T0_N_per_mm: T, aniso }))[0].f);
}
function updateReadoutTargets() {
  if (!(st.p.lo > 0 && st.p.hi > 0 && st.p.Lx_mm > 0 && st.p.Ly_mm > 0)) return;
  const W = core.ANISO_WINDOWS[st.p.kind === 'nontilting' ? 'nontilting' : 'tilting'];
  $('rT0T').textContent = '(' + st.p.lo.toFixed(2) + '-' + st.p.hi.toFixed(2) + ' N/mm)';
  $('rAnT').textContent = '(' + W.healthy[0].toFixed(2) + '-' + W.healthy[1].toFixed(2) + ')';
  const fr = targetF11Range();
  $('rF11T').textContent = '(' + fr[0].toFixed(1) + '-' + fr[1].toFixed(1) + ' Hz)';
}
function clearReadout() {
  ['rT0', 'rAn', 'rF11', 'rQ', 'rTQ'].forEach((id) => { $(id).textContent = '-'; });
  $('rQ').style.color = '';
  $('rTQ').style.color = '';
  updateReadoutTargets();
  refreshShare();
}
function renderResults(r, label, ms) {
  st.resultLabel = label; st.resultMs = ms;
  const audioBad = r.audio && !r.audio.ok;
  $('audioIssue').hidden = !audioBad;
  $('audioIssue').textContent = audioBad ? r.audio.issues.map((q) => q.text).join(' ') : '';
  
  if (r.error) {
    setStatus(label + ': ' + r.error + '. Tap firmly, at least 1s apart, with the mic close to the film.', true);
    clearReadout();
    $('details').hidden = false; $('rModes').innerHTML = ''; $('rFlags').innerHTML = (r.flags || []).map((f) => '<li>' + f + '</li>').join(''); return;
  }
  setStatus(label + ', ' + r.detection.nTaps + ' taps, ' + r.detection.peaks.length + ' consensus peaks, analyzed in ' + ms.toFixed(0) + ' ms');
  const A = assessment(r);
  const tilting = st.p.kind === 'tilting';
  updateReadoutTargets();
  $('rT0').textContent = A.value.toFixed(3) + ' N/mm';
  $('rAn').textContent = A.alpha.toFixed(2);
  $('rF11').textContent = r.f11_hz.toFixed(1) + ' Hz';
  const fit = core.dataFitQuality(r);
  $('rQ').textContent = fit.label;
  $('rQ').style.color = fit.label === 'Poor' ? C.red : fit.label === 'Excellent' ? C.green : C.ink;
  const tq = core.tensionQuality(A);
  $('rTQ').textContent = tq.label;
  $('rTQ').style.color = toneColor(tq.tone);
  $('rModes').innerHTML = r.residuals.map((m) => '<tr><td style="color:' + (m.isBreathing ? C.blue : C.muted) + '">(' + m.mode.join(',') + ')</td><td>' + m.peak.toFixed(1) + '</td><td>' + (m.predicted ? m.predicted.toFixed(1) : '-') + '</td><td>' + (m.predicted ? (100 * (m.peak / m.predicted - 1)).toFixed(2) + '%' : '-') + '</td><td>' + (20 * Math.log10(m.amp)).toFixed(0) + ' dB</td><td>' + (Number.isFinite(m.tau_ms) ? Math.round(m.tau_ms) + ' ms' + (m.fastDecay ? ' (fast)' : '') : '-') + '</td></tr>').join('');
  const fl = [...(r.quality === 'GOOD' ? ['<li class="ok">Mode lock good: ' + r.best.matched.length + ' peaks explained by one membrane.</li>'] : []),
    ...r.flags.map((f) => '<li class="' + (/POOR|NO PEAK|weak|bench/i.test(f) ? 'bad' : '') + '">' + f + '</li>')];
  if (A.alphaState === 'flag') fl.push('<li class="warn">alpha = ' + A.alpha.toFixed(2) + ': ' + A.alphaMsg + '.</li>');
  if (st.printer.status === 'approx' && !st.edited) fl.push('<li>Preset vat size is estimated from the published build volume. Measure the free film window for a trustworthy number.</li>');
  $('rFlags').innerHTML = fl.join('');
  $('details').hidden = false;
  refreshShare();
}
async function onFile(ev) {
  const input = ev.target;
  const f = input.files && input.files[0];
  input.value = '';
  if (!f) return;
  primeDecodeContext();
  const name = f.name || 'audio file';
  setTab('measure');
  setStatus('Decoding ' + name + '...');
  try {
    const { pcm, sampleRate } = await decodeAudio(await f.arrayBuffer(), name);
    runAnalysis(pcm, sampleRate, name);
  } catch (e) {
    setStatus(e && e.message ? e.message : ('Could not decode ' + name + '. The file could not be read.'), true);
  }
}
async function toggleRec() {
  const b = $('recBtn');
  if (!rec) {
    synth.stop(); syncPlay();
    rec = new MicRecorder({ onLevel: (pk, t) => { meterHist.push(pk); if (meterHist.length > 200) meterHist.shift(); $('recTime').textContent = t.toFixed(1) + ' s'; drawMeter(); }, onOnset });
    try { onsetCount = 0; protoReset(); meterHist = []; await rec.start(); st.recording = true; guideUpdate(true); b.classList.add('on'); $('recLabel').textContent = 'Stop & analyze'; setStatus('Recording. Follow the tap guide.'); updateBanner(); }
    catch (e) { rec = null; setStatus('Microphone unavailable: ' + e.message, true); }
  } else {
    const r = rec; rec = null; st.recording = false; b.classList.remove('on'); $('recLabel').textContent = 'Record taps';
    const { pcm, sampleRate } = await r.stop(); runAnalysis(pcm, sampleRate, 'Mic recording (' + (pcm.length / sampleRate).toFixed(1) + ' s)');
  }
}
function drawIdleMeter() { const { g, w, h } = prep($('meter')); g.strokeStyle = C.axis; g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); }
function drawMeter() {
  const { g, w, h } = prep($('meter')); const n = meterHist.length, bw = w / 200;
  meterHist.forEach((v, i) => { const db = 20 * Math.log10(v + 1e-6), a = Math.max(0, (db + 60) / 60), bh = a * (h - 6); g.fillStyle = db > -3 ? C.red : db > -20 ? C.blue : '#c7c7cc'; g.fillRect(w - (n - i) * bw, (h - bh) / 2, Math.max(1, bw - 0.5), bh); });
}

// ------------------------------------------------------------ match flow
function tonePartials() {
  return core.targetTone(physParams({ T0_N_per_mm: nominalT0(), aniso: core.targetTensions(st.p.kind, 1, st.p.Lx_mm, st.p.Ly_mm).anisoXY })).map((p) => ({ ...p, on: !!st.modeOn[p.label.join(',')] }));
}
function updateMatchReadouts() {
  $('matchFor').textContent = st.printer.name;
  const tp = tonePartials();
  const f = (m, n) => { const x = tp.find((q) => q.label[0] === m && q.label[1] === n); return x ? x.f.toFixed(1) + ' Hz' : '-'; };
  $('tf11').textContent = f(1, 1); $('tf31').textContent = f(3, 1); $('tf51').textContent = f(5, 1);
  if (synth.playing) synth.set({ partials: tonePartials() });
}
function syncPlay() { const b = $('playBtn'); b.classList.toggle('on', synth.playing); b.textContent = synth.playing ? 'Stop chime' : 'Play target chime'; }
function togglePlay() {
  if (synth.playing) synth.stop();
  else {
    synth.set({ partials: tonePartials(), style: st.style, volume: +$('vol').value });
    synth.play();
  }
  syncPlay();
}
function setTab(t) {
  st.tab = t;
  for (const [id, name] of [['tabMeasure', 'measure'], ['tabMatch', 'match'], ['tabCommunity', 'community']]) {
    $(id).classList.toggle('active', t === name);
    $(id).setAttribute('aria-selected', String(t === name));
  }
  $('paneMeasure').hidden = t !== 'measure';
  $('paneMatch').hidden = t !== 'match';
  $('paneCommunity').hidden = t !== 'community';
  if (t !== 'match') { synth.stop(); syncPlay(); }
  recompute();
}

function communitySourceEntries() { return st.communityPreview || st.communityEntries || []; }
function communityEscape(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function filmTypeOn(sourceType) {
  if (sourceType === 'factory') return $('commFactory') ? $('commFactory').checked : true;
  return $('commUser') ? $('commUser').checked : true;
}
function allDatasetRows() {
  return community.selectEntries(communitySourceEntries(), { printer: 'all', source: 'all', includeOutliers: true });
}
function visibleCommunityEntries() {
  return allDatasetRows().filter((e) => !st.communityOff.has(e.printer_id) && filmTypeOn(e.source_type));
}
function hexAlpha(hex, a) {
  const n = parseInt(String(hex || '#888888').slice(1), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
}
function compareSets() {
  const ids = [...new Set(allDatasetRows().map((e) => e.printer_id))].sort();
  return community.datasetGroups(visibleCommunityEntries()).map((g) => {
    const kind = g.vat_type === 'nontilting' ? 'nontilting' : 'tilting';
    const band = TARGET_BANDS[kind];
    const healthy = core.ANISO_WINDOWS[kind].healthy;
    const alpha = g.alpha > 0 ? g.alpha : band.alphaNominal;
    const kT = kind === 'tilting' ? Math.sqrt(alpha) : 1;
    return { ...g, kind, alpha, color: community.printerColor(g.printerId, ids), k: communityCurveK({ ...g, alpha }), tLo: band.lo * kT, tHi: band.hi * kT, bandLo: band.lo, bandHi: band.hi, aLo: healthy[0], aHi: healthy[1] };
  });
}
function zonePolygon(set) {
  const { kind, aLo, aHi, bandLo, bandHi } = set;
  if (kind === 'tilting') return [[aLo * bandLo, bandLo], [aHi * bandLo, bandLo], [aHi * bandHi, bandHi], [aLo * bandHi, bandHi]];
  const pts = [], N = 24;
  for (let i = 0; i <= N; i++) { const a = aLo * (aHi / aLo) ** (i / N); pts.push([bandLo * Math.sqrt(a), bandLo / Math.sqrt(a)]); }
  for (let i = N; i >= 0; i--) { const a = aLo * (aHi / aLo) ** (i / N); pts.push([bandHi * Math.sqrt(a), bandHi / Math.sqrt(a)]); }
  return pts;
}
function drawCompareBalance() {
  const { g, w, h } = prep($('crossCv'));
  const sets = compareSets();
  const entries = visibleCommunityEntries();
  let xmax = 0.35, ymax = 0.45;
  for (const set of sets) for (const [x, y] of zonePolygon(set)) { xmax = Math.max(xmax, x); ymax = Math.max(ymax, y); }
  for (const e of entries) { xmax = Math.max(xmax, e.T_long_N_per_mm || 0); ymax = Math.max(ymax, e.T_short_N_per_mm || 0); }
  const needX = xmax * 1.18, needY = ymax * 1.18;
  const x0 = 44, x1 = w - 14, y0 = 28, y1 = h - 32;
  const pw = Math.max(1, x1 - x0), ph = Math.max(1, y1 - y0);
  const pxPerN = Math.min(pw / needX, ph / needY);
  xmax = pw / pxPerN; ymax = ph / pxPerN;
  const fx = (v) => x0 + v * pxPerN, fy = (v) => y1 - v * pxPerN;
  const cmpPts = entries.map((e) => ({
    label: e.printer_name,
    Tl: e.T_long_N_per_mm, Ts: e.T_short_N_per_mm, alpha: e.alpha, T0: e.T0_N_per_mm,
    cycles: filmCycleCount(e),
    x: fx(e.T_long_N_per_mm), y: fy(e.T_short_N_per_mm), source: e.source_type
  }));
  window.__ftt.plots.balance = { x0, x1, y0, y1, w, h, xMin: 0, yMin: 0, xMax: xmax, yMax: ymax, pxPerN, points: cmpPts };
  axes(g, x0, y0, x1, y1, niceTicks(0, xmax, 5), niceTicks(0, ymax, 5), fx, fy, 'T_long (N/mm)', 'T_short (N/mm)');
  g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
  g.save(); g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
  for (const set of sets) {
    const poly = zonePolygon(set);
    g.beginPath(); poly.forEach(([x, y], i) => { i ? g.lineTo(fx(x), fy(y)) : g.moveTo(fx(x), fy(y)); }); g.closePath();
    g.fillStyle = hexAlpha(set.color, 0.16); g.fill();
    g.strokeStyle = hexAlpha(set.color, 0.55); g.lineWidth = 1.2; g.stroke();
  }
  g.restore();
  drawCommunityPlot(g, 'balance', fx, fy, xmax, ymax, null);
  if ($('crossFoot')) $('crossFoot').textContent = sets.length ? 'Each color is that printer\'s target zone.' : ' ';
}
function drawCompareStrength() {
  const { g, w, h } = prep($('calCv')); window.__ftt.calLabel = null;
  const sets = compareSets();
  const entries = visibleCommunityEntries();
  let Tmax = 0.35, fmax = 60;
  for (const set of sets) {
    Tmax = Math.max(Tmax, set.tHi * 1.55);
    if (set.k > 0) fmax = Math.max(fmax, set.k * Math.sqrt(set.tHi * 1.55) * 1.08);
  }
  for (const e of entries) {
    if (e.T0_N_per_mm > 0) Tmax = Math.max(Tmax, e.T0_N_per_mm * 1.25);
    const hz = e.modes_hz && e.modes_hz['1,1'];
    if (hz > 0) fmax = Math.max(fmax, hz * 1.18);
  }
  const x0 = 44, x1 = w - 14, y0 = 28, y1 = h - 32;
  const fx = (v) => x0 + (x1 - x0) * v / Tmax, fy = (v) => y1 - (y1 - y0) * v / fmax;
  window.__ftt.plots.strength = { x0, x1, y0, y1, w, h, xMin: 0, yMin: 0, xMax: Tmax, yMax: fmax };
  axes(g, x0, y0, x1, y1, niceTicks(0, Tmax, 5), niceTicks(0, fmax, 5), fx, fy, 'T_0 (N/mm)', 'f(1,1) (Hz)');
  g.strokeStyle = C.axis; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0, y1); g.lineTo(x1, y1); g.stroke();
  for (const set of sets) {
    const xA = fx(Math.max(0, Math.min(set.tLo, Tmax))), xB = fx(Math.max(0, Math.min(set.tHi, Tmax)));
    g.fillStyle = hexAlpha(set.color, 0.14); g.fillRect(Math.min(xA, xB), y0, Math.abs(xB - xA), y1 - y0);
  }
  drawCommunityCurves(g, fx, fy, Tmax, fmax, x0, y0, x1, y1);
  drawCommunityPlot(g, 'strength', fx, fy, Tmax, fmax, null);
  window.__ftt.tuneBlue = false;
  window.__ftt.compareZones = sets.map((s) => ({ printerId: s.printerId, color: s.color }));
}
function communityCurveK(group) {
  if (!(group.L_long_mm > 0 && group.L_short_mm > 0 && group.film_thickness_mm > 0 && group.alpha > 0)) return null;
  const key = [group.L_long_mm, group.L_short_mm, group.wall_mm, group.film_thickness_mm, group.rho_kg_m3 || 2150, group.setup || 'vat_air', group.alpha.toFixed(4)].join('|');
  if (st.curveK.has(key)) return st.curveK.get(key);
  let k = null;
  try {
    const cal = core.calibrationCurve({
      Lx_mm: group.L_long_mm, Ly_mm: group.L_short_mm, wall_mm: group.wall_mm, thickness_mm: group.film_thickness_mm,
      rho_film: group.rho_kg_m3 || 2150, setup: group.setup || 'vat_air', aniso: group.alpha, Tmax: 1, n: 2,
    });
    k = cal.k_hz_at_1N_per_mm.v2;
  } catch (e) { k = null; }
  st.curveK.set(key, k);
  return k;
}
function drawCommunityCurves(g, fx, fy, Tmax, fmaxv, x0, y0, x1, y1) {
  const samples = [];
  const visible = visibleCommunityEntries();
  const ids = [...new Set(allDatasetRows().map((e) => e.printer_id))].sort();
  window.__ftt.communityCurves = [];
  g.save();
  g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); g.clip();
  for (const group of community.datasetGroups(visible)) {
    const k = communityCurveK(group);
    if (!(k > 0)) continue;
    const color = community.printerColor(group.printerId, ids);
    g.beginPath(); g.strokeStyle = color; g.globalAlpha = 0.85; g.lineWidth = 1.5;
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const T = Tmax * i / n, hz = k * Math.sqrt(T);
      const x = fx(T), y = fy(hz);
      samples.push([x, y]);
      i ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
    window.__ftt.communityCurves.push({ printerId: group.printerId, printerName: group.printerName, color, k, alpha: group.alpha, L_long_mm: group.L_long_mm, L_short_mm: group.L_short_mm });
  }
  g.restore();
  return samples;
}
function filmCycleCount(entry) {
  const n = entry && (entry.film_cycles ?? entry.cycles);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}
function filmCycleOpacity(cycles) {
  return Math.max(0.10, Math.min(1.0, 1.0 - (filmCycleCount({ film_cycles: cycles }) / 100000)));
}
function communityPointAt(plot, cx, cy, maxDist = 16) {
  let best = null, bd = maxDist;
  for (const p of window.__ftt.communityPoints || []) {
    if (p.plot !== plot) continue;
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function drawCommunityPlot(g, plot, fx, fy, xmax, ymax, boxes) {
  const pts = [];
  if (st.tab !== 'community') return () => false;
  window.__ftt.communityPoints = window.__ftt.communityPoints || [];
  const selected = visibleCommunityEntries();
  const ids = [...new Set(allDatasetRows().map((e) => e.printer_id))].sort();
  for (const e of selected) {
    const x = plot === 'strength' ? e.T0_N_per_mm : e.T_long_N_per_mm;
    const y = plot === 'strength' ? e.modes_hz && e.modes_hz['1,1'] : e.T_short_N_per_mm;
    if (!(x >= 0 && y >= 0 && x <= xmax * 1.001 && y <= ymax * 1.001)) continue;
    const px = fx(x), py = fy(y), color = community.printerColor(e.printer_id, ids);
    const filled = e.source_type === 'factory', outlier = e.status === 'outlier';
    const cycles = filmCycleCount(e), opacity = filmCycleOpacity(cycles);
    const hovered = !!(st.communityHover && st.communityHover.plot === plot && st.communityHover.id === e.id);
    const rec = { plot, id: e.id, printerId: e.printer_id, printerName: e.printer_name, source: e.source_type, status: e.status, filled, outlier, color, cycles, opacity, x: px, y: py, T0: e.T0_N_per_mm, Tl: e.T_long_N_per_mm, Ts: e.T_short_N_per_mm, f11: e.modes_hz && e.modes_hz['1,1'] };
    pts.push(rec);
    window.__ftt.communityPoints.push(rec);
    const radius = outlier ? 3.2 : 5;
    g.save();
    g.globalAlpha = hovered ? 1 : Math.max(0.10, outlier ? opacity * 0.38 : opacity);
    g.lineWidth = hovered ? 2.1 : 1.6;
    if (hovered) {
      g.beginPath(); g.arc(px, py, radius + 3.4, 0, Math.PI * 2);
      g.strokeStyle = color; g.globalAlpha = 0.9; g.stroke();
      g.globalAlpha = 1;
    }
    g.beginPath();
    g.arc(px, py, radius, 0, Math.PI * 2);
    if (filled) { g.fillStyle = color; g.fill(); g.strokeStyle = '#fff'; g.stroke(); }
    else { g.fillStyle = '#fff'; g.fill(); g.strokeStyle = color; g.stroke(); }
    g.restore();
    if (boxes) boxes.push([px - radius - 3, py - radius - 3, px + radius + 3, py + radius + 3]);
  }
  return (b) => pts.some((p) => p.x >= b[0] - 3 && p.x <= b[2] + 3 && p.y >= b[1] - 3 && p.y <= b[3] + 3);
}
function syncPrinterToggles() {
  const host = $('commLegend'); if (!host) return;
  const listed = allDatasetRows();
  const ids = [...new Set(listed.map((e) => e.printer_id))].sort();
  const names = new Map(listed.map((e) => [e.printer_id, e.printer_name || e.printer_id]));
  const key = ids.join('|');
  if (key !== st.communityCatalogKey) {
    st.communityCatalogKey = key;
    host.innerHTML = ids.map((id) => {
      const on = !st.communityOff.has(id);
      const color = community.printerColor(id, ids);
      return '<label class="comm-check"><input type="checkbox" data-id="' + communityEscape(id) + '"' + (on ? ' checked' : '') + '><i style="background:' + color + '"></i><span>' + communityEscape(names.get(id)) + '</span></label>';
    }).join('');
    host.querySelectorAll('input[data-id]').forEach((box) => {
      box.onchange = () => {
        const id = box.getAttribute('data-id');
        if (box.checked) st.communityOff.delete(id); else st.communityOff.add(id);
        drawAll();
      };
    });
  }
  host.querySelectorAll('input[data-id]').forEach((box) => {
    box.checked = !st.communityOff.has(box.getAttribute('data-id'));
  });
}
function renderCommunityChrome() {
  const all = communitySourceEntries();
  const approvedHere = community.approvedForPrinter(all, st.printer.id);
  const empty = $('commEmpty');
  if (empty) {
    empty.hidden = approvedHere.length > 0;
    empty.textContent = 'No data for this printer yet!';
  }
  window.__ftt.communityMessage = empty && !empty.hidden ? empty.textContent : '';
  const drawn = [];
  for (const p of window.__ftt.communityPoints || []) if (!drawn.some((q) => q.id === p.id)) drawn.push(p);
  const summary = $('commSummary');
  if (!summary) return;
  if (st.tab !== 'community' || !drawn.length) { summary.textContent = ''; return; }
  const shownIds = [...new Set(drawn.map((p) => p.printerId))];
  let text = '';
  if (!approvedHere.length) text = drawn.length === 1 ? 'Showing 1 measurement from another printer.' : 'Showing ' + drawn.length + ' measurements from other printers.';
  else if (shownIds.length === 1) {
    const cohort = community.approvedCohort(all, shownIds[0]);
    if (cohort.length >= community.OUTLIER_MIN_N) {
      const loc = community.robustLocation(cohort.map((e) => e.T0_N_per_mm));
      text = 'Median T0 ' + loc.median.toFixed(3) + ' N/mm from ' + cohort.length + ' approved measurements.';
    } else text = drawn.filter((p) => p.status === 'approved').length === 1 ? '1 approved measurement on the plots.' : drawn.filter((p) => p.status === 'approved').length + ' approved measurements on the plots.';
  } else text = drawn.filter((p) => p.status === 'approved').length + ' approved measurements on the plots.';
  if (drawn.some((p) => p.outlier)) text += ' Faint marks are outliers and are not in the median.';
  summary.textContent = text;
}
function shareSelection() {
  const id = $('subPrinter').value;
  if (id === 'custom') {
    const printerName = $('subPrinterName').value.trim();
    const printerId = community.slug(printerName);
    return { printerId, printerName, custom: true };
  }
  const preset = PRINTERS.find((p) => p.id === id);
  return { printerId: id, printerName: preset ? preset.name : id, custom: false };
}
function currentShareDraft() {
  const r = measured();
  if (!r) return { ok: false, blockers: ['Measure a film before submitting.'], entry: null, outlier: null };
  const source = $('subSource').value;
  if (source !== 'factory' && source !== 'user-adjusted') return { ok: false, blockers: ['Choose factory-installed or user-adjusted.'], entry: null, outlier: null };
  const picked = shareSelection();
  if (!picked.printerId || !picked.printerName) return { ok: false, blockers: ['Enter the printer name.'], entry: null, outlier: null };
  const fit = core.dataFitQuality(r);
  const A = assessment(r);
  const rawCyc = $('subCycles') ? $('subCycles').value.trim() : '0';
  const filmCycles = rawCyc === '' ? NaN : Number(rawCyc);
  if (!Number.isInteger(filmCycles) || filmCycles < 0 || filmCycles > 10000000) {
    return { ok: false, blockers: ['Enter film peel/layer cycles (0 for a new film).'], entry: null, outlier: null };
  }
  const entry = community.buildEntry({
    result: r, fit, assessment: A, printerId: picked.printerId, printerName: picked.printerName, sourceType: source, filmCycles,
    filmMaterial: st.film.name, thicknessMm: st.p.thickness_mm, wallMm: st.p.wall_mm, rho: st.p.rho_film, setup: st.p.setup,
    Lx: st.p.Lx_mm, Ly: st.p.Ly_mm,
  });
  return community.validateSubmission(entry, communitySourceEntries());
}
function refreshShare() {
  const why = $('subWhy'), note = $('subNote'), gh = $('subGh'), copy = $('subCopy');
  if (!why || !gh || !copy) return;
  const draft = currentShareDraft();
  window.__ftt.submission = draft;
  const blocked = !draft.ok;
  const idle = !measured();
  why.hidden = !blocked || idle;
  why.textContent = blocked && !idle ? 'This measurement cannot be submitted. ' + draft.blockers.join(' ') : '';
  gh.disabled = blocked;
  copy.disabled = !draft.entry;
  if (!(note.dataset.lock === '1')) {
    note.textContent = draft.ok && draft.outlier && draft.outlier.outlier ? draft.outlier.reason + ' You can still submit it. It will be flagged as an outlier.' : '';
  }
}
function syncSharePrinter() {
  if (st.shareTouched || !$('subPrinter')) return;
  $('subPrinter').value = st.printer.id;
  $('subNameWrap').hidden = st.printer.id !== 'custom';
}
function githubIssueUrl(entry) {
  const params = new URLSearchParams({
    template: 'community-tension.md',
    title: 'Community tension: ' + entry.printer_name,
    body: community.submissionBody(entry),
  });
  return 'https://github.com/dyad-keeb/film-tension-tuner/issues/new?' + params.toString();
}
async function copyShare() {
  const draft = currentShareDraft();
  if (!draft.entry) return;
  const text = JSON.stringify(draft.entry, null, 2);
  let copied = false;
  try { await navigator.clipboard.writeText(text); copied = true; }
  catch (e) {
    const ta = document.createElement('textarea');
    ta.value = text; document.body.appendChild(ta); ta.select();
    try { copied = document.execCommand('copy'); } catch (err) { copied = false; }
    ta.remove();
  }
  const extra = draft.ok && draft.outlier && draft.outlier.outlier ? ' ' + draft.outlier.reason : '';
  $('subNote').dataset.lock = '1';
  $('subNote').textContent = (copied ? 'Copied the extracted numbers.' : 'Could not copy. Use Submit on GitHub, or select the numbers from the issue text.') + extra;
}
async function submitShare() {
  const draft = currentShareDraft();
  if (!draft.ok || !draft.entry) return;
  const endpoint = community.getSubmitEndpoint();
  const note = $('subNote'), btn = $('subGh');
  if (endpoint) {
    btn.disabled = true;
    note.dataset.lock = '1';
    note.textContent = 'Submitting measurement...';
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entry: draft.entry, body: community.submissionBody(draft.entry) }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok && data.ok) {
        note.textContent = 'Submitted! Measurement logged as issue #' + data.issue_number + ' for automated validation.';
        return;
      }
      note.textContent = 'Direct submit failed (' + (data.error || resp.status) + '). Opening prefilled GitHub issue instead.';
    } catch (e) {
      note.textContent = 'Direct submit unreachable. Opening prefilled GitHub issue instead.';
    } finally {
      btn.disabled = false;
    }
  }
  const opened = window.open(githubIssueUrl(draft.entry), '_blank', 'noopener');
  if (!opened) {
    note.dataset.lock = '1';
    note.textContent = 'The GitHub page did not open. Use Copy data and paste it into a new community tension issue.';
  }
}

async function init() {
  const table = await (await fetch('air_table.json')).json(); core.setAirTable(table);
  try {
    const doc = await (await fetch('community_dataset.json')).json();
    st.communityEntries = Array.isArray(doc.entries) ? doc.entries : [];
  } catch (e) { st.communityEntries = []; }
  fillSelect($('printerSel'), PRINTERS); fillSelect($('filmSel'), FILMS); fillSelect($('subPrinter'), PRINTERS);
  $('printerSel').onchange = () => selectPrinter($('printerSel').value);
  $('subPrinter').onchange = () => { st.shareTouched = true; $('subNameWrap').hidden = $('subPrinter').value !== 'custom'; refreshShare(); };
  $('subPrinterName').oninput = () => { st.shareTouched = true; refreshShare(); };
  $('subSource').onchange = () => { $('subNote').dataset.lock = ''; refreshShare(); };
  if ($('subCycles')) $('subCycles').oninput = () => { $('subNote').dataset.lock = ''; refreshShare(); };
  attachChartTooltips();
  $('subGh').onclick = submitShare;
  $('subCopy').onclick = copyShare;
  for (const id of ['commFactory', 'commUser']) $(id).onchange = () => drawAll();
  $('filmSel').onchange = () => { st.film = FILMS.find((p) => p.id === $('filmSel').value); applyPreset(); };
  $('dimsBtn').onclick = () => { const d = $('dims'); d.hidden = !d.hidden; $('dimsBtn').setAttribute('aria-expanded', String(!d.hidden)); };
  $('inKind').addEventListener('change', (ev) => {
    const kind = $('inKind').value === 'nontilting' ? 'nontilting' : 'tilting';
    if (st.printer.kind !== kind) {
      ev.stopImmediatePropagation();
      selectPrinter(DEFAULT_PRINTER_ID[kind]);
      return;
    }
    const bd = TARGET_BANDS[kind];
    $('inLo').value = bd.lo; $('inHi').value = bd.hi;
  });
  for (const id of ['inLx', 'inLy', 'inWall', 'inT', 'inRho', 'inKind', 'inLo', 'inHi', 'inSetup', 'inAniso']) $(id).addEventListener('change', () => { st.edited = true; readInputs(); refreshMeta(); if (st.result) renderResults(st.result, st.resultLabel, st.resultMs); recompute(); guideUpdate(st.recording); });
  $('tabMeasure').onclick = () => setTab('measure'); $('tabMatch').onclick = () => setTab('match'); $('tabCommunity').onclick = () => setTab('community');
  $('fileIn').onchange = onFile; $('recBtn').onclick = toggleRec;
  $('playBtn').onclick = togglePlay;
  $('styleTap').onclick = () => { st.style = 'tap'; $('styleTap').classList.add('active'); $('styleDrone').classList.remove('active'); synth.set({ style: 'tap' }); };
  $('styleDrone').onclick = () => { st.style = 'drone'; $('styleDrone').classList.add('active'); $('styleTap').classList.remove('active'); synth.set({ style: 'drone', partials: tonePartials() }); };
  for (const [id, k] of [['m11', '1,1'], ['m31', '3,1'], ['m51', '5,1']]) $(id).onchange = (e) => { st.modeOn[k] = e.target.checked; synth.set({ partials: tonePartials() }); drawSpectrum(); };
  $('vol').oninput = (e) => synth.set({ volume: +e.target.value });
  window.addEventListener('resize', () => drawAll());
  window.__ftt.previewCommunity = (entries) => { st.communityPreview = entries; st.communityCatalogKey = ''; drawAll(); };
  window.__ftt.clearCommunityPreview = () => { st.communityPreview = null; st.communityCatalogKey = ''; drawAll(); };
  applyPreset(); syncSharePrinter(); refreshShare(); protoReset();
  drawIdleMeter();
  const q = new URLSearchParams(location.search);
  if (q.get('tab') === 'match') setTab('match');
  document.body.dataset.ready = '1';
}
init().catch((e) => { console.error(e); setStatus('Startup failed: ' + e.message, true); });

// ------------------------------------------------------------ interactive hover / tap coordinate tooltips
function formatChartTooltip(canvasId, cx, cy) {
  const plots = window.__ftt.plots || {};
  if (canvasId === 'spectroCv') {
    const P = plots.spectro;
    if (!P || cx < P.x0 || cx > P.x1 || cy < P.y0 || cy > P.y1) return null;
    const t = P.tMin + (P.tMax - P.tMin) * (cx - P.x0) / Math.max(1, P.x1 - P.x0);
    const f = P.fMin + (P.fMax - P.fMin) * (P.y1 - cy) / Math.max(1, P.y1 - P.y0);
    if (P.spec) {
      const sg = P.spec;
      const ti = Math.max(0, Math.min(sg.nTimes - 1, Math.round((t - P.tMin) / Math.max(1, P.tMax - P.tMin) * (sg.nTimes - 1))));
      const fi = Math.max(0, Math.min(sg.nFreqs - 1, Math.round((f - P.fMin) / Math.max(1, P.fMax - P.fMin) * (sg.nFreqs - 1))));
      const db = sg.dbGrid[ti * sg.nFreqs + fi];
      const zone = t < sg.skipMs ? ' (impact skip)' : ' (ring-down)';
      return 'Time: ' + Math.round(t) + ' ms' + zone + '\nFreq: ' + f.toFixed(1) + ' Hz\nLevel: ' + db.toFixed(1) + ' dB';
    }
    return 'Time: ' + Math.round(t) + ' ms\nFreq: ' + f.toFixed(1) + ' Hz\nPreview';
  }
  if (canvasId === 'specCv') {
    const P = plots.spectrum;
    if (!P || cx < P.x0 || cx > P.x1 || cy < P.y0 || cy > P.y1) return null;
    if (P.points && P.points.length) {
      let best = null, bd = 16;
      for (const pt of P.points) { const d = Math.hypot(pt.x - cx, pt.y - cy); if (d < bd) { bd = d; best = pt; } }
      if (best) {
        const tau = Number.isFinite(best.tau_ms) ? ' | decay ' + Math.round(best.tau_ms) + ' ms' : '';
        const curveDb = spectrumDbAt(P.spec, best.f);
        const db = Number.isFinite(curveDb) ? curveDb : best.db;
        return 'Mode ' + best.mode + '\nFreq: ' + best.f.toFixed(1) + ' Hz\nLevel: ' + db.toFixed(1) + ' dB' + tau;
      }
    }
    const f = P.xMin + (P.xMax - P.xMin) * (cx - P.x0) / Math.max(1, P.x1 - P.x0);
    let db = P.yMax + (P.yMin - P.yMax) * (cy - P.y0) / Math.max(1, P.y1 - P.y0);
    const curveDb = spectrumDbAt(P.spec, f);
    if (Number.isFinite(curveDb)) db = curveDb;
    return 'Freq: ' + f.toFixed(1) + ' Hz\nLevel: ' + db.toFixed(1) + ' dB';
  }
  if (canvasId === 'crossCv') {
    const P = plots.balance;
    if (!P || cx < P.x0 || cx > P.x1 || cy < P.y0 || cy > P.y1) return null;
    const relaxTip = (R) => 'Early 1-vat relaxation estimate\n~100k cycles: T_long ' + R.Tl.toFixed(3) + ' to ' + R.endTl.toFixed(3) + ' N/mm\nT_short ' + R.Ts.toFixed(3) + ' to ' + R.endTs.toFixed(3) + ' N/mm';
    if (P.relax) {
      const R = P.relax;
      const onLabel = cx <= R.labelX + 4 && cx >= R.labelX - (R.labelW || 64) - 4 && Math.abs(cy - R.labelY) < 10;
      if (onLabel) return relaxTip(R);
    }
    if (P.points && P.points.length) {
      let best = null, bd = 16;
      for (const pt of P.points) { const d = Math.hypot(pt.x - cx, pt.y - cy); if (d < bd) { bd = d; best = pt; } }
      if (best) {
        const cycleLine = st.tab === 'community' ? '\nCycles: ' + filmCycleCount(best).toLocaleString() : '';
        return best.label + cycleLine + '\nT_long: ' + best.Tl.toFixed(3) + ' N/mm\nT_short: ' + best.Ts.toFixed(3) + ' N/mm\nalpha: ' + best.alpha.toFixed(2) + ' | T0: ' + best.T0.toFixed(3) + ' N/mm';
      }
    }
    if (P.relax) {
      const R = P.relax;
      const dx = R.x1 - R.x0, dy = R.y1 - R.y0, L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((cx - R.x0) * dx + (cy - R.y0) * dy) / L2));
      const dSeg = Math.hypot(cx - (R.x0 + t * dx), cy - (R.y0 + t * dy));
      if (dSeg < 10) return relaxTip(R);
    }
    const Tl = P.xMin + (P.xMax - P.xMin) * (cx - P.x0) / Math.max(1, P.x1 - P.x0);
    const Ts = P.yMin + (P.yMax - P.yMin) * (P.y1 - cy) / Math.max(1, P.y1 - P.y0);
    const a = Ts > 1e-4 ? Tl / Ts : 0;
    return 'T_long: ' + Tl.toFixed(3) + ' N/mm\nT_short: ' + Ts.toFixed(3) + ' N/mm\nalpha: ' + a.toFixed(2);
  }
  if (canvasId === 'calCv') {
    const P = plots.strength;
    if (!P || cx < P.x0 || cx > P.x1 || cy < P.y0 || cy > P.y1) return null;
    if (st.tab === 'community') {
      const hit = communityPointAt('strength', cx, cy);
      if (hit) {
        return hit.printerName + '\nCycles: ' + filmCycleCount(hit).toLocaleString() + '\nT0: ' + Number(hit.T0).toFixed(3) + ' N/mm\nf(1,1): ' + Number(hit.f11).toFixed(1) + ' Hz';
      }
    }
    const T = P.xMin + (P.xMax - P.xMin) * (cx - P.x0) / Math.max(1, P.x1 - P.x0);
    const f = P.yMin + (P.yMax - P.yMin) * (P.y1 - cy) / Math.max(1, P.y1 - P.y0);
    const axisName = st.p.kind === 'tilting' ? 'T_short' : 'T0';
    return axisName + ': ' + T.toFixed(3) + ' N/mm\nf(1,1): ' + f.toFixed(1) + ' Hz';
  }
  return null;
}

function attachChartTooltips() {
  const tip = $('chartTip');
  if (!tip) return;
  const showAt = (cv, clientX, clientY, cx, cy) => {
    const txt = formatChartTooltip(cv.id, cx, cy);
    if (!txt) { tip.hidden = true; return; }
    tip.textContent = txt;
    tip.hidden = false;
    const pad = 12, tw = tip.offsetWidth || 160, th = tip.offsetHeight || 56;
    let left = clientX + pad, top = clientY - th - pad;
    if (left + tw > window.innerWidth - 8) left = Math.max(8, clientX - tw - pad);
    if (top < 8) top = Math.min(window.innerHeight - th - 8, clientY + pad);
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  };
  for (const id of ['spectroCv', 'specCv', 'crossCv', 'calCv']) {
    const cv = $(id);
    if (!cv) continue;
    cv.addEventListener('pointermove', (ev) => {
      if (ev.pointerType === 'touch') return;
      const r = cv.getBoundingClientRect();
      const cx = ev.clientX - r.left, cy = ev.clientY - r.top;
      updateCommunityHover(cv.id, cx, cy);
      showAt(cv, ev.clientX, ev.clientY, cx, cy);
    });
    cv.addEventListener('pointerdown', (ev) => {
      const r = cv.getBoundingClientRect();
      const cx = ev.clientX - r.left, cy = ev.clientY - r.top;
      updateCommunityHover(cv.id, cx, cy);
      showAt(cv, ev.clientX, ev.clientY, cx, cy);
    });
    cv.addEventListener('pointerleave', () => { tip.hidden = true; updateCommunityHover(cv.id, -1, -1); });
  }
  document.addEventListener('pointerdown', (ev) => {
    if (!['spectroCv', 'specCv', 'crossCv', 'calCv'].includes(ev.target?.id)) tip.hidden = true;
  });
  window.__ftt.showTooltipAt = (canvasId, relX, relY) => {
    const cv = $(canvasId);
    if (!cv) return false;
    const r = cv.getBoundingClientRect();
    const cx = relX * r.width, cy = relY * r.height;
    showAt(cv, r.left + cx, r.top + cy, cx, cy);
    return !tip.hidden;
  };
  window.__ftt.hideTooltip = () => { tip.hidden = true; };
}
function updateCommunityHover(canvasId, cx, cy) {
  if (st.tab !== 'community' || (canvasId !== 'crossCv' && canvasId !== 'calCv')) {
    if (st.communityHover) { st.communityHover = null; drawAll(); }
    return;
  }
  const plot = canvasId === 'crossCv' ? 'balance' : 'strength';
  const hit = communityPointAt(plot, cx, cy);
  const next = hit ? { plot, id: hit.id } : null;
  const prev = st.communityHover;
  if ((prev && prev.id) === (next && next.id) && (prev && prev.plot) === (next && next.plot)) return;
  st.communityHover = next;
  drawAll();
}
