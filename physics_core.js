// physics_core.js - Support Studio · Film Tension Tuner
// Pure ES module: no DOM, no fetch, no globals. Same results in Node and browsers.
// Port of film_tap_T0_v2.py (CAD Monkey, Dec 16 2026) using the precomputed modal-air table (air_table.json).
// Units: SI internally (m, kg/m^2, N/m). Public API takes mm and N/mm.

export const RHO_AIR = 1.204;
export const GAMMA_P0 = 1.4 * 101325;
export const RHO_PFA = 2150.0;
export const VERSION = '0.1.0-local';

let TABLE = null;
/** Install the parsed air_table.json (call once). */
export function setAirTable(json) {
  if (!json || !json.rows || !json.labels) throw new Error('bad air table');
  const rows = [...json.rows].sort((a, b) => a.ar - b.ar);
  TABLE = { ...json, rows, nm: json.labels.length };
  _cache.clear();
  return { nModes: TABLE.nm, arMin: rows[0].ar, arMax: rows[rows.length - 1].ar };
}
export function hasAirTable() { return !!TABLE; }

// ------------------------------------------------------------ model (interpolated + scaled)
const _cache = new Map();
function lerpArr(a, b, w) { const o = new Float64Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] + (b[i] - a[i]) * w; return o; }

/** Film model for a window Lx x Ly (m). Internally oriented so the long side is X. */
export function filmModel(Lx, Ly) {
  if (!TABLE) throw new Error('air table not loaded: call setAirTable(json)');
  const key = Lx.toFixed(6) + 'x' + Ly.toFixed(6);
  if (_cache.has(key)) return _cache.get(key);
  const swapped = Ly > Lx;
  const L = swapped ? Ly : Lx, S = swapped ? Lx : Ly;
  let ar = S / L; const rows = TABLE.rows; const warn = [];
  if (ar < rows[0].ar - 1e-9) { warn.push('aspect ratio ' + ar.toFixed(3) + ' below table range; clamped to ' + rows[0].ar); ar = rows[0].ar; }
  let k = 0; while (k < rows.length - 2 && rows[k + 1].ar < ar) k++;
  const r0 = rows[k], r1 = rows[k + 1];
  const w = Math.min(1, Math.max(0, (ar - r0.ar) / (r1.ar - r0.ar)));
  const g = (f) => lerpArr(r0[f], r1[f], w);
  const nm = TABLE.nm, M = {};
  const kxx = g('kxx'), kyy = g('kyy'), V = g('V'), Dx = g('Dx'), Dy = g('Dy');
  const Ap = g('Ainv'), Bp = g('B');
  const Ainv = new Float64Array(nm * nm), B = new Float64Array(nm * nm);
  TABLE.pairs.forEach(([i, j], q) => { Ainv[i * nm + j] = Ainv[j * nm + i] = Ap[q] * L; B[i * nm + j] = B[j * nm + i] = Bp[q] * L; });
  for (let i = 0; i < nm; i++) { kxx[i] /= L * L; kyy[i] /= L * L; V[i] *= L; Dx[i] *= L * L; Dy[i] *= L * L; }
  // parity blocks (no air coupling across (m%2, n%2) classes)
  const blocks = {}; TABLE.labels.forEach(([m, n], i) => { const b = (m % 2) * 2 + (n % 2); (blocks[b] = blocks[b] || []).push(i); });
  Object.assign(M, { Lx: L, Ly: S, ar, swapped, area: L * S, nm, labels: TABLE.labels, kxx, kyy, V, Dx, Dy, Ainv, B,
    blocks: Object.values(blocks), warn });
  _cache.set(key, M);
  if (_cache.size > 64) _cache.delete(_cache.keys().next().value);
  return M;
}

/** Added-mass matrix G (kg/m^2, nm x nm flat) for a setup. */
export function addedMass(M, setup = 'vat_air', duct = 0.035, rho = RHO_AIR) {
  const nm = M.nm, G = new Float64Array(nm * nm);
  const VV = (i, j) => M.V[i] * M.V[j] / M.area;
  for (let i = 0; i < nm; i++) for (let j = 0; j < nm; j++) {
    let v = 0;
    switch (setup) {
      case 'vacuum': v = 0; break;
      case 'v1_uniform': v = i === j ? 2 * rho / Math.sqrt(M.kxx[i] + M.kyy[i]) : 0; break;
      case 'baffled': v = 2 * rho * M.B[i * nm + j]; break;
      case 'screen': v = rho * M.Ainv[i * nm + j]; break;
      case 'vat_air': v = rho * M.Ainv[i * nm + j] + rho * duct * VV(i, j); break;
      case 'bench': v = rho * M.B[i * nm + j] + rho * duct * VV(i, j); break;
      default: throw new Error('unknown setup ' + setup);
    }
    G[i * nm + j] = v;
  }
  return G;
}

// ------------------------------------------------------------ small dense linear algebra
function cholesky(A, n) { // A flat n*n SPD -> lower L
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i * n + j]; for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
    if (i === j) { if (s <= 0) throw new Error('mass matrix not positive definite'); L[i * n + i] = Math.sqrt(s); }
    else L[i * n + j] = s / L[j * n + j];
  }
  return L;
}
/** Cyclic Jacobi eigen-solver for a symmetric n*n flat matrix. Returns {w, Z} (Z columns = vectors). */
export function jacobiEig(Ain, n) {
  const A = Float64Array.from(Ain), Z = new Float64Array(n * n);
  for (let i = 0; i < n; i++) Z[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0, dia = 0;
    for (let p = 0; p < n; p++) { dia += A[p * n + p] ** 2; for (let q = p + 1; q < n; q++) off += A[p * n + q] ** 2; }
    if (off <= 1e-26 * dia) break;
    for (let p = 0; p < n - 1; p++) for (let q = p + 1; q < n; q++) {
      const apq = A[p * n + q]; if (Math.abs(apq) < 1e-300) continue;
      const th = (A[q * n + q] - A[p * n + p]) / (2 * apq);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) { const akp = A[k * n + p], akq = A[k * n + q]; A[k * n + p] = c * akp - s * akq; A[k * n + q] = s * akp + c * akq; }
      for (let k = 0; k < n; k++) { const apk = A[p * n + k], aqk = A[q * n + k]; A[p * n + k] = c * apk - s * aqk; A[q * n + k] = s * apk + c * aqk; }
      for (let k = 0; k < n; k++) { const zkp = Z[k * n + p], zkq = Z[k * n + q]; Z[k * n + p] = c * zkp - s * zkq; Z[k * n + q] = s * zkp + c * zkq; }
    }
  }
  const w = new Float64Array(n); for (let i = 0; i < n; i++) w[i] = A[i * n + i];
  return { w, Z };
}
/** Generalized symmetric eigenproblem K c = w2 M c (flat n*n). Returns [{w2, c}] ascending. */
export function generalizedEig(K, Mm, n) {
  const L = cholesky(Mm, n);
  // C = L^-1 K L^-T
  const X = new Float64Array(n * n); // X = L^-1 K
  for (let col = 0; col < n; col++) for (let i = 0; i < n; i++) {
    let s = K[i * n + col]; for (let k = 0; k < i; k++) s -= L[i * n + k] * X[k * n + col]; X[i * n + col] = s / L[i * n + i];
  }
  const C = new Float64Array(n * n); // C = X L^-T  -> solve C L^T = X row-wise
  for (let row = 0; row < n; row++) for (let j = 0; j < n; j++) {
    let s = X[row * n + j]; for (let k = 0; k < j; k++) s -= C[row * n + k] * L[j * n + k]; C[row * n + j] = s / L[j * n + j];
  }
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = 0.5 * (C[i * n + j] + C[j * n + i]); C[i * n + j] = C[j * n + i] = v; }
  const { w, Z } = jacobiEig(C, n);
  const out = [];
  for (let e = 0; e < n; e++) { // c = L^-T y
    const y = new Float64Array(n); for (let i = 0; i < n; i++) y[i] = Z[i * n + e];
    const c = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * c[k]; c[i] = s / L[i * n + i]; }
    out.push({ w2: w[e], c });
  }
  return out.sort((a, b) => a.w2 - b.w2);
}

/** Port of FilmModel.solve: mu kg/m^2, T mean tension sqrt(Tx*Ty) N/m, aniso = Tx/Ty (in caller's X/Y). */
export function solveModel(M, mu, { T = 1000, aniso = 1, setup = 'vat_air', duct = 0.035, gap = null, nout = 16 } = {}) {
  const an = M.swapped ? 1 / aniso : aniso;
  const ax = Math.sqrt(an), ay = 1 / ax, nm = M.nm;
  const G = addedMass(M, setup, duct);
  const res = [];
  for (const idx of M.blocks) {
    const n = idx.length, K = new Float64Array(n * n), Mm = new Float64Array(n * n);
    idx.forEach((gi, a) => {
      K[a * n + a] = T * (ax * M.kxx[gi] + ay * M.kyy[gi]);
      idx.forEach((gj, b) => {
        Mm[a * n + b] = (a === b ? mu : 0) + G[gi * nm + gj];
        if (gap) K[a * n + b] += GAMMA_P0 / gap * M.V[gi] * M.V[gj] / M.area;
      });
    });
    for (const { w2, c } of generalizedEig(K, Mm, n)) {
      let nrm = 0; for (const v of c) nrm += v * v; nrm = Math.sqrt(nrm);
      let j = 0, vol = 0, dx = 0, dy = 0;
      for (let a = 0; a < n; a++) {
        if (Math.abs(c[a]) > Math.abs(c[j])) j = a;
        const cn = c[a] / nrm; vol += cn * M.V[idx[a]]; dx += cn * M.Dx[idx[a]]; dy += cn * M.Dy[idx[a]];
      }
      let [m, nn] = M.labels[idx[j]];
      const ddx = M.swapped ? dy : dx, ddy = M.swapped ? dx : dy;
      if (M.swapped) [m, nn] = [nn, m];
      res.push({ f: Math.sqrt(Math.max(w2, 0)) / (2 * Math.PI), label: [m, nn], purity: (c[j] / nrm) ** 2,
        vol: Math.abs(vol) / Math.sqrt(M.area), dip: Math.hypot(ddx, ddy) / M.area });
    }
  }
  res.sort((a, b) => a.f - b.f);
  return res.slice(0, Math.min(nout, nm));
}

// ------------------------------------------------------------ public physics API
function geom(p) {
  const Lx = p.Lx_mm / 1000, Ly = p.Ly_mm / 1000;
  const mu = (p.rho_film ?? RHO_PFA) * (p.thickness_mm ?? 0.127) / 1000;
  const duct = (p.wall_mm ?? 35) / 1000;
  return { Lx, Ly, mu, duct, M: filmModel(Lx, Ly), setup: p.setup || 'vat_air' };
}
export const BREATHING_VOL = 0.05;
/** Relative loudness heuristic: monopole radiation ~ net volume x frequency (fits FS1 (3,1)/(5,1) within ~2 dB). */
function loudness(modes) {
  const m0 = modes[0];
  return modes.map((m) => {
    const br = m.vol >= BREATHING_VOL;
    const rl = br ? (m.vol / m0.vol) * (m.f / m0.f) : 0.08 * (m.dip / (m0.vol || 1)) * (m.f / m0.f) ** 2 * 4;
    return { ...m, isBreathing: br, relLoudness: Math.min(1, Math.max(0.005, rl)) };
  });
}
/** Predicted modes for given vat/film/tension. T0 is the mean tension sqrt(Tx*Ty). */
export function predictModes(p) {
  const { mu, duct, M, setup } = geom(p);
  const modes = solveModel(M, mu, { T: (p.T0_N_per_mm ?? 1) * 1000, aniso: p.aniso ?? 1, setup, duct, nout: p.nout ?? 16 });
  return loudness(modes);
}
export function f11For(p) { return predictModes({ ...p, nout: 1 })[0].f; }

function TfromF11(M, f11, mu, aniso, setup, duct) {
  const s = solveModel(M, mu, { T: 1.0, aniso, setup, duct, nout: 1 })[0].f;
  return (f11 / s) ** 2;
}

/** Port of match_modes(): every hypothesis "peak j is mode k" fixes f11; amplitude-weighted score. */
export function matchModes(peaks, modes, tol = 0.02, humBelow = 70.0) {
  const P = peaks.filter((p) => p.f > humBelow);
  if (!P.length) return [];
  const pf = P.map((p) => p.f); let pw = P.map((p) => 10 ** (p.db / 20)); const mx = Math.max(...pw); pw = pw.map((v) => v / mx);
  const mf = modes.map((m) => m.f), r = mf.map((v) => v / mf[0]);
  const order = pw.map((v, i) => i).sort((a, b) => pw[b] - pw[a]);
  const strong = order.slice(0, 4), hyps = [];
  for (const j of strong) for (let k = 0; k < Math.min(8, mf.length); k++) {
    const f11 = pf[j] / r[k], pred = r.map((v) => f11 * v);
    let score = 0; const matched = [], used = new Set();
    for (const q of order) {
      if (pf[q] > pred[pred.length - 1] * 1.02) continue;
      let kk = 0, best = Infinity;
      for (let i = 0; i < pred.length; i++) { const e = Math.abs(pf[q] / pred[i] - 1); if (e < best) { best = e; kk = i; } }
      if (best < tol && !used.has(kk)) {
        used.add(kk);
        const plaus = (pw[q] > 0.2 && modes[kk].vol < 0.05) ? 0.5 : 1.0;
        score += plaus * pw[q] * (1 - 0.5 * best / tol);
        matched.push({ peak: pf[q], mode: [...modes[kk].label], err: best, amp: pw[q], k: kk });
      } else score -= pw[q] * (pf[q] < 0.97 * f11 ? 1.5 : 1.0);
    }
    if (!used.has(0)) score -= 1.0;
    hyps.push({ f11, score, anchor: [pf[j], [...modes[k].label]], matched });
  }
  hyps.sort((a, b) => b.score - a.score);
  const distinct = [];
  for (const h of hyps) if (distinct.every((d) => Math.abs(h.f11 / d.f11 - 1) > 0.03)) distinct.push(h);
  return distinct.slice(0, 4);
}

export function anisoGrid(n = 41, lo = 0.3, hi = 3.3) {
  return Array.from({ length: n }, (_, i) => Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * i / (n - 1)));
}

/** Two-step inversion (port of analyze() after peak extraction).
 *  peaks: [{f, db, sd?, n?}] (db relative to loudest). anisoMode: 'fit' or a number (Tx/Ty). */
export function solveFromPeaks(p) {
  const { Lx, Ly, mu, duct, M, setup } = geom(p);
  const peaks = p.peaks || [], flags = [], codes = new Set();
  const nTaps = p.nTaps ?? null;
  if (nTaps !== null && nTaps < 3) { flags.push('fewer than 3 usable taps: tap-to-tap consistency not established'); codes.add('FEW_TAPS'); }
  let aniso = p.anisoMode === undefined || p.anisoMode === 'fit' || p.anisoMode === 0 ? null : +p.anisoMode;
  let modes, hyps, anisoFitted = false, scan = [];
  if (aniso === null) {
    let best = null;
    for (const an of anisoGrid()) {
      const md = solveModel(M, mu, { aniso: an, setup, duct });
      const hy = matchModes(peaks, md);
      if (hy.length) {
        const tight = hy[0].matched.reduce((s, m) => s + m.amp * (1 - m.err / 0.02), 0);
        scan.push({ aniso: an, tight, score: hy[0].score });
        if (!best || tight > best[0]) best = [tight, an, md, hy];
      }
    }
    if (!best) return { error: 'no match', flags, codes: ['NO_MATCH'], peaks };
    [, aniso, modes, hyps] = best; anisoFitted = true;
    flags.push('T_long/T_short fitted = ' + aniso.toFixed(2) + ' (from mode ratios; needs >=3 matched modes to be meaningful)');
  } else { modes = solveModel(M, mu, { aniso, setup, duct }); hyps = matchModes(peaks, modes); }
  if (!hyps.length) return { error: 'no peaks above hum band', flags, codes: ['NO_MATCH'], peaks };
  const best = hyps[0];
  if (hyps.length > 1 && hyps[1].score > 0.8 * best.score) { flags.push('AMBIGUOUS: runner-up f11 ' + hyps[1].f11.toFixed(1) + ' Hz scores ' + Math.round(100 * hyps[1].score / Math.max(best.score, 1e-9)) + '% of best'); codes.add('AMBIGUOUS'); }
  if (best.score < 1.0) { flags.push('POOR FIT (score ' + best.score.toFixed(2) + ' < 1.0): the membrane model does not explain the spectrum; check dims or re-record'); codes.add('POOR_FIT'); }
  const m11 = best.matched.find((m) => m.mode[0] === 1 && m.mode[1] === 1);
  if (!m11) { flags.push('NO PEAK AT f11: the (1,1) breathing mode is not observed; T0 is not trustworthy (vat flat on a bench/screen?)'); codes.add('NO_F11'); codes.add('BENCH_SUSPECTED'); }
  else if (m11.amp < 0.3) { flags.push('(1,1) peak is weak (' + (20 * Math.log10(m11.amp)).toFixed(0) + ' dB): typical of a vat lying flat on a bench or screen'); codes.add('BENCH_SUSPECTED'); }
  if (best.matched.filter((m) => m.amp > 0.2).length < 2) { flags.push('fewer than 2 strong peaks matched: f11 not confirmed by a ratio'); codes.add('WEAK_CONFIRM'); }
  const f11 = best.f11;
  const T = {}; for (const s of ['screen', 'vat_air', 'baffled', 'bench']) T[s] = TfromF11(M, f11, mu, aniso, s, duct);
  const baseT = T[setup] ?? TfromF11(M, f11, mu, aniso, setup, duct);
  const p11 = peaks.filter((q) => Math.abs(q.f / f11 - 1) < 0.02);
  const f_sd = (p11.length && p11[0].sd !== undefined ? p11[0].sd : 0.5) / f11;
  const nm = M.nm, G = addedMass(M, setup, duct);
  const beta11 = G[0] / mu;
  const g = 1 / Lx ** 2 + 1 / Ly ** 2, dsd = (p.dim_sd_mm ?? 1.0) / 1000;
  const s_dim = Math.sqrt([Lx, Ly].reduce((s, L) => s + (2 * dsd / L ** 3 / g) ** 2, 0));
  const s_t = (p.t_sd_rel ?? 0.04) / (1 + beta11), s_f = 2 * f_sd, s_setup = 0.5 * Math.abs(T.vat_air - T.screen) / baseT;
  const s_tot = Math.sqrt(s_dim ** 2 + s_t ** 2 + s_f ** 2 + s_setup ** 2);
  const T0 = baseT / 1000;
  const Ty = T0 / Math.sqrt(aniso), Tx = T0 * Math.sqrt(aniso);
  const quality = codes.has('POOR_FIT') || codes.has('NO_F11') || codes.has('BENCH_SUSPECTED') ? 'BAD' : (codes.has('AMBIGUOUS') || codes.has('WEAK_CONFIRM') || codes.has('FEW_TAPS') ? 'CHECK' : 'GOOD');
  if (quality === 'GOOD') codes.add('GOOD');
  const residuals = best.matched.map((m) => {
    const mo = modes[m.k];
    return { ...m, predicted: mo ? f11 * mo.f / modes[0].f : null, isBreathing: mo ? mo.vol >= BREATHING_VOL : null };
  });
  return {
    f11_hz: f11, T0_N_per_mm: T0, Tx_N_per_mm: Tx, Ty_N_per_mm: Ty, aniso, anisoFitted,
    band90_N_per_mm: [T0 * (1 - 1.645 * s_tot), T0 * (1 + 1.645 * s_tot)], uncertainty_rel: { dims: s_dim, thickness: s_t, f11_scatter: s_f, setup: s_setup, total_1sigma: s_tot, beta11 },
    T0_by_setup_N_per_mm: Object.fromEntries(Object.entries(T).map(([k, v]) => [k, v / 1000])),
    best, alternatives: hyps.slice(1), residuals, modes: loudness(modes.map((m) => ({ ...m, f: f11 * m.f / modes[0].f }))),
    quality, codes: [...codes], flags, anisoScan: scan, model: { Lx_mm: p.Lx_mm, Ly_mm: p.Ly_mm, wall_mm: duct * 1000, mu, setup, warn: M.warn },
  };
}

/** Verdict of a tension against a target band [lo, hi] N/mm. */
export function verdict(T0, band90, target) {
  const [lo, hi] = target;
  let v = T0 < lo ? 'TOO_SLACK' : T0 > hi ? 'TOO_TIGHT' : 'PASS';
  const borderline = band90 && v === 'PASS' && (band90[0] < lo || band90[1] > hi);
  return { verdict: v, borderline: !!borderline };
}

/** Vat-type tension + anisotropy assessment. alpha = T_long / T_short.
 *  Lx is the long side in every preset; if the user swaps them, long/short follow the longer side.
 *  kind 'tilting': primary band is on T_short; 'nontilting': primary band is on mean T0.
 *  band: [lo, hi] N/mm (defaults 0.7-1.3 tilting, 0.15-0.35 non-tilting). band90: 90% band of T0 (optional). */
/** Target alpha = T_long/T_short used for Match tone and pre-measurement previews. */
export const TARGET_ALPHA = { tilting: 1.0, nontilting: 0.38 };
/** Nominal target tension per vat kind: T_short for tilting, mean T0 for non-tilting. */
export const NOMINAL_TENSION = { tilting: 1.00, nontilting: 0.22 };
export function targetAlpha(kind) { return kind === 'nontilting' ? TARGET_ALPHA.nontilting : TARGET_ALPHA.tilting; }
/** Target tensions for a vat kind at mean T0: { alpha, T_long, T_short, Tx, Ty } (Tx along Lx). */
export function targetTensions(kind, T0, Lx_mm, Ly_mm) {
  const alpha = targetAlpha(kind), T_long = T0 * Math.sqrt(alpha), T_short = T0 / Math.sqrt(alpha);
  const xLong = !(Ly_mm > Lx_mm);
  return { alpha, T_long, T_short, Tx: xLong ? T_long : T_short, Ty: xLong ? T_short : T_long, anisoXY: xLong ? alpha : 1 / alpha };
}

export const ANISO_WINDOWS = {
  tilting: { healthy: [0.85, 1.05], flagLo: 0.75, flagHi: 1.15,
    lowMsg: 'long axis too slack - crease risk on off-center loads', highMsg: 'short peel axis looser than long axis' },
  nontilting: { healthy: [0.25, 0.55], flagLo: 0.25, flagHi: 0.70,
    lowMsg: 'long axis too slack - sag/wrinkle risk', highMsg: 'long axis as tight as or tighter than short axis - loses progressive peel benefit' },
};
export function vatAssessment({ kind = 'tilting', Lx_mm, Ly_mm, T0, Tx, Ty, band, band90 = null }) {
  const k = kind === 'nontilting' ? 'nontilting' : 'tilting';
  const xLong = !(Ly_mm > Lx_mm);
  const T_long = xLong ? Tx : Ty, T_short = xLong ? Ty : Tx;
  const alpha = T_long / T_short;
  const W = ANISO_WINDOWS[k];
  const [lo, hi] = band ?? (k === 'tilting' ? [0.85, 1.15] : [0.17, 0.27]);
  const primary = k === 'tilting' ? 'T_short' : 'T0';
  const value = k === 'tilting' ? T_short : T0;
  const rel = band90 && T0 > 0 ? [band90[0] / T0, band90[1] / T0] : null;
  const v = verdict(value, rel ? [value * rel[0], value * rel[1]] : null, [lo, hi]);
  const E = 1e-9;   // boundaries are inclusive despite float round-off
  const alphaState = alpha < W.flagLo - E || alpha > W.flagHi + E ? 'flag' : alpha >= W.healthy[0] - E && alpha <= W.healthy[1] + E ? 'healthy' : 'watch';
  const alphaMsg = alpha < W.flagLo ? W.lowMsg : alpha > W.flagHi ? W.highMsg : '';
  return { kind: k, T_long, T_short, alpha, primary, value, band: [lo, hi], verdict: v.verdict, borderline: v.borderline,
    alphaState, alphaMsg, healthy: W.healthy, flagLo: W.flagLo, flagHi: W.flagHi,
    label: (k === 'tilting' ? 'Tilting vat, T_short ' : 'Non-tilting vat, T0 ') + lo + '-' + hi + ' N/mm' };
}

/** How confidently the measurement was understood. Labels: Excellent, Good, Poor.
 *  Metrics: modal residual (max fractional mode error), SNR, tap repeatability (1 is perfect agreement), mode confidence. */
export function dataFitQuality(r) {
  if (!r) return { label: 'Poor', residual: null, snrDb: null, tapRepeatability: null, modeConfidence: 0, nTaps: 0, reasons: ['No measurement yet.'] };
  const matched = r.best?.matched || [];
  const residual = matched.length ? Math.max(...matched.map((m) => Math.abs(m.err ?? 0))) : null;
  const snrDb = r.audio && Number.isFinite(r.audio.snrDb) ? r.audio.snrDb : null;
  const nTaps = r.detection?.nTaps ?? r.nTaps ?? 0;
  const peaks = r.detection?.peaks || [];
  let cv = null;
  if (Number.isFinite(r.f11_hz) && r.f11_hz > 0 && peaks.length) {
    const p = peaks.find((q) => Math.abs(q.f / r.f11_hz - 1) < 0.03);
    if (p && Number.isFinite(p.sd)) cv = p.sd / r.f11_hz;
  }
  const tapRepeatability = cv === null ? null : Math.max(0, Math.min(1, 1 - cv / 0.02));
  const has11 = matched.some((m) => m.mode && m.mode[0] === 1 && m.mode[1] === 1);
  const nStrong = matched.filter((m) => m.amp > 0.2).length;
  const codes = new Set(r.codes || []);
  let modeConfidence = 0;
  if (has11) modeConfidence += 0.35;
  if (matched.length >= 2) modeConfidence += 0.2;
  if (matched.length >= 3) modeConfidence += 0.15;
  if (nStrong >= 2) modeConfidence += 0.1;
  if (r.quality === 'GOOD') modeConfidence += 0.15;
  if (tapRepeatability !== null && tapRepeatability >= 0.5) modeConfidence += 0.1;
  if (codes.has('AMBIGUOUS')) modeConfidence -= 0.25;
  if (codes.has('WEAK_CONFIRM')) modeConfidence -= 0.15;
  if (codes.has('FEW_TAPS')) modeConfidence -= 0.15;
  if (codes.has('BENCH_SUSPECTED') || codes.has('NO_F11') || codes.has('POOR_FIT')) modeConfidence = Math.min(modeConfidence, 0.2);
  modeConfidence = Math.max(0, Math.min(1, modeConfidence));
  const reasons = [];
  if (r.error) reasons.push('No clear taps were found.');
  const audioBad = !!(r.audio && r.audio.ok === false);
  if (audioBad) for (const issue of r.audio.issues || []) if (issue && issue.text) reasons.push(issue.text);
  if (r.quality === 'BAD' || codes.has('POOR_FIT') || codes.has('NO_F11') || codes.has('BENCH_SUSPECTED')) reasons.push('The modal fit does not confidently explain the taps.');
  if (residual === null && !r.error) reasons.push('No modes were matched.');
  else if (residual !== null && residual > 0.02) reasons.push('Mode frequencies disagree with the membrane model by more than 2%.');
  if (!r.error && modeConfidence < 0.25) reasons.push('Mode identification confidence is too low.');
  const poor = !!(r.error || audioBad || r.quality === 'BAD' || residual === null || residual > 0.02 || modeConfidence < 0.25);
  let label = 'Poor';
  if (!poor && nTaps >= 3 && residual <= 0.02 && modeConfidence >= 0.6 && snrDb !== null && snrDb >= 18 && tapRepeatability !== null && tapRepeatability >= 0.25) label = 'Excellent';
  else if (!poor && residual <= 0.02) label = 'Good';
  if (label === 'Poor' && !reasons.length) reasons.push('Data fit quality is Poor.');
  return { label, residual, snrDb, tapRepeatability, modeConfidence, nTaps, reasons };
}

/** How on-target the measured tension is for the selected printer band. Does not change the bands.
 *  Labels: On target, Nearly on target, A little slack, A little tight, Too slack, Too tight, Unbalanced. */
export function tensionQuality(a) {
  if (!a || !Number.isFinite(a.value) || !Number.isFinite(a.alpha) || !a.band) return { label: 'Unknown', tone: 'muted' };
  const [lo, hi] = a.band;
  const v = a.value;
  const span = hi - lo;
  const mid = 0.5 * (lo + hi);
  const near = Math.max(0.15 * span, 0.04 * Math.abs(mid));
  let magnitude = 'in';
  if (v < lo - near) magnitude = 'slack-far';
  else if (v < lo) magnitude = 'slack-near';
  else if (v > hi + near) magnitude = 'tight-far';
  else if (v > hi) magnitude = 'tight-near';
  let label = 'On target';
  let tone = 'good';
  if (magnitude === 'slack-far') { label = 'Too slack'; tone = 'bad'; }
  else if (magnitude === 'tight-far') { label = 'Too tight'; tone = 'bad'; }
  else if (magnitude === 'slack-near') { label = 'A little slack'; tone = 'warn'; }
  else if (magnitude === 'tight-near') { label = 'A little tight'; tone = 'warn'; }
  else if (a.alphaState === 'flag') { label = 'Unbalanced'; tone = 'warn'; }
  else if (a.alphaState === 'watch' || a.borderline) { label = 'Nearly on target'; tone = 'warn'; }
  return { label, tone, magnitude };
}

/** f11 -> T0 calibration curve: f11 = k * sqrt(T0) for each model; returns per-model k and points. */
export function calibrationCurve(p) {
  const { mu, duct, M } = geom(p); const aniso = p.aniso ?? 1;
  const unit = (setup) => solveModel(M, mu, { T: 1000, aniso, setup, duct, nout: 1 })[0].f; // f11 at 1 N/mm
  const k = { v2: unit(p.setup || 'vat_air'), v1: unit('v1_uniform'), vacuum: unit('vacuum') };
  const Tmax = p.Tmax ?? 2.0, n = p.n ?? 81, pts = [];
  for (let i = 0; i < n; i++) { const T0 = Tmax * (i + 1) / n; const s = Math.sqrt(T0); pts.push({ T0, f_v2: k.v2 * s, f_v1: k.v1 * s, f_vacuum: k.vacuum * s }); }
  return { k_hz_at_1N_per_mm: k, formula: 'T0 [N/mm] = (f11 / ' + k.v2.toFixed(1) + ' Hz)^2', points: pts,
    T0_from_f11: (f) => (f / k.v2) ** 2, f11_from_T0: (T) => k.v2 * Math.sqrt(T) };
}

/** Target tone partials for ear matching: breathing modes (1,1),(3,1),(5,1) by default. */
export function targetTone(p) {
  const modes = predictModes({ ...p, nout: 16 });
  const want = p.labels || [[1, 1], [3, 1], [5, 1]];
  return want.map(([m, n]) => {
    const mo = modes.find((q) => q.label[0] === m && q.label[1] === n);
    if (!mo) return null;
    const Q = p.Q ?? 60;
    return { label: [m, n], f: mo.f, amp: mo.relLoudness, tau_s: Q / (Math.PI * mo.f), isBreathing: mo.isBreathing };
  }).filter(Boolean);
}

// ------------------------------------------------------------ audio: WAV parse, FFT, taps, peaks
/** Parse a PCM WAV (8/16/24/32-bit int or 32-bit float) ArrayBuffer -> {pcm: Float32Array mono, sampleRate}. */
export function parseWav(buf) {
  const dv = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a RIFF/WAVE file');
  let o = 12, fmt = null, data = null;
  while (o + 8 <= dv.byteLength) {
    const id = tag(o), sz = dv.getUint32(o + 4, true);
    if (id === 'fmt ') fmt = { format: dv.getUint16(o + 8, true), ch: dv.getUint16(o + 10, true), sr: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
    if (id === 'data') data = { off: o + 8, len: Math.min(sz, dv.byteLength - o - 8) };
    o += 8 + sz + (sz & 1);
  }
  if (!fmt || !data) throw new Error('WAV missing fmt or data chunk');
  let { format, ch, sr, bits } = fmt; const bps = bits / 8, nfr = Math.floor(data.len / (bps * ch));
  if (format === 0xfffe) { let p = 12; while (p + 8 <= dv.byteLength && tag(p) !== 'fmt ') p += 8 + dv.getUint32(p + 4, true); format = dv.getUint16(p + 8 + 24, true); }
  const out = new Float32Array(nfr);
  for (let i = 0; i < nfr; i++) {
    let s = 0;
    for (let c = 0; c < ch; c++) {
      const q = data.off + (i * ch + c) * bps; let v;
      if (format === 3 && bits === 32) v = dv.getFloat32(q, true);
      else if (bits === 16) v = dv.getInt16(q, true) / 32768;
      else if (bits === 24) { let x = dv.getUint8(q) | (dv.getUint8(q + 1) << 8) | (dv.getUint8(q + 2) << 16); if (x & 0x800000) x -= 0x1000000; v = x / 8388608; }
      else if (bits === 32) v = dv.getInt32(q, true) / 2147483648;
      else if (bits === 8) v = (dv.getUint8(q) - 128) / 128;
      else throw new Error('unsupported WAV bit depth ' + bits);
      s += v;
    }
    out[i] = s / ch;
  }
  return { pcm: out, sampleRate: sr };
}

const _tw = new Map();
/** In-place radix-2 complex FFT (re, im Float64Array, length power of 2). */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  let tw = _tw.get(n);
  if (!tw) { tw = { c: new Float64Array(n / 2), s: new Float64Array(n / 2) }; for (let i = 0; i < n / 2; i++) { tw.c[i] = Math.cos(2 * Math.PI * i / n); tw.s[i] = -Math.sin(2 * Math.PI * i / n); } _tw.set(n, tw); }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = n / len;
    for (let i = 0; i < n; i += len) for (let j = 0, t = 0; j < half; j++, t += step) {
      const a = i + j, b = a + half, wr = tw.c[t], wi = tw.s[t];
      const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
/** |rfft(x, n)| magnitude for real x zero-padded to n (power of 2), using the half-size complex trick. */
export function rfftMag(x, n) {
  const h = n / 2, re = new Float64Array(h), im = new Float64Array(h);
  for (let i = 0; i < h; i++) { const a = 2 * i, b = a + 1; re[i] = a < x.length ? x[a] : 0; im[i] = b < x.length ? x[b] : 0; }
  fft(re, im);
  const mag = new Float64Array(h + 1);
  for (let k = 0; k <= h; k++) {
    const k1 = k % h, k2 = (h - k) % h;
    const er = 0.5 * (re[k1] + re[k2]), ei = 0.5 * (im[k1] - im[k2]);
    const or_ = 0.5 * (im[k1] + im[k2]), oi = -0.5 * (re[k1] - re[k2]);
    const ang = -2 * Math.PI * k / n, c = Math.cos(ang), s = Math.sin(ang);
    const xr = er + (or_ * c - oi * s), xi = ei + (or_ * s + oi * c);
    mag[k] = Math.hypot(xr, xi);
  }
  return mag;
}

function median(a) { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : 0.5 * (s[m - 1] + s[m]); }

/** Port of detect_taps(): energy-envelope onsets (5 ms hops, +18 dB over the trailing median). */
export function detectTaps(x, sr, minGap = 0.25, riseDb = 18.0) {
  const hop = Math.floor(0.005 * sr), n = Math.floor(x.length / hop), L = new Float64Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let k = i * hop; k < (i + 1) * hop; k++) s += x[k] * x[k]; L[i] = 20 * Math.log10(Math.sqrt(s / hop + 1e-14)); }
  const taps = [];
  for (let i = 20; i < n; i++) {
    const base = median(L.subarray(Math.max(0, i - 20), i - 2));
    if (L[i] - base > riseDb && L[i] >= L[i - 1] && (!taps.length || (i * hop / sr) - taps[taps.length - 1] > minGap)) taps.push(i * hop / sr);
  }
  return { taps, envelopeDb: L, hopS: hop / sr };
}

/** scipy.signal.find_peaks(x, prominence=p, distance=d) port (plateau midpoints, distance then prominence). */
export function findPeaks(x, prominence, distance) {
  const n = x.length; let pk = [];
  let i = 1; const imax = n - 1;
  while (i < imax) {
    if (x[i - 1] < x[i]) {
      let ia = i + 1; while (ia < imax && x[ia] === x[i]) ia++;
      if (x[ia] < x[i]) { pk.push((i + ia - 1) >> 1); i = ia; }
    }
    i++;
  }
  if (distance > 1 && pk.length) {
    const keep = new Uint8Array(pk.length).fill(1);
    const order = pk.map((_, k) => k).sort((a, b) => x[pk[a]] - x[pk[b]] || a - b);
    for (let oi = order.length - 1; oi >= 0; oi--) {
      const j = order[oi]; if (!keep[j]) continue;
      let k = j - 1; while (k >= 0 && pk[j] - pk[k] < distance) { keep[k] = 0; k--; }
      k = j + 1; while (k < pk.length && pk[k] - pk[j] < distance) { keep[k] = 0; k++; }
    }
    pk = pk.filter((_, k) => keep[k]);
  }
  return pk.filter((p) => {
    let lmin = x[p], j = p; while (j >= 0 && x[j] <= x[p]) { if (x[j] < lmin) lmin = x[j]; j--; }
    let rmin = x[p]; j = p; while (j < n && x[j] <= x[p]) { if (x[j] < rmin) rmin = x[j]; j++; }
    return x[p] - Math.max(lmin, rmin) >= prominence;
  });
}

export const NFFT = 1 << 19;
/** Port of tap_spectrum(): Hann window, 2^19 zero-padded FFT, prominent peaks (parabolic), dB rel. loudest. */
export function tapSpectrum(x, sr, t0, t1, fmin = 40, fmax = 1500, keepDb = false) {
  const a = Math.floor(t0 * sr), b = Math.floor(t1 * sr), len = b - a, s = new Float64Array(len);
  for (let i = 0; i < len; i++) s[i] = x[a + i] * (len > 1 ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (len - 1)) : 1);
  const mag = rfftMag(s, NFFT), df = sr / NFFT, db = new Float64Array(mag.length);
  for (let k = 0; k < mag.length; k++) db[k] = 20 * Math.log10(mag[k] + 1e-12);
  const pk = findPeaks(db, 6, Math.floor(6 / df));
  const out = [];
  for (const p of pk) {
    const f = p * df; if (!(f > fmin && f < fmax)) continue;
    const y0 = db[p - 1], y1 = db[p], y2 = db[p + 1], d = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2);
    out.push([f + d * df, y1]);
  }
  const top = out.length ? Math.max(...out.map((q) => q[1])) : 0;
  return { peaks: out.map(([f, v]) => [f, v - top]), db: keepDb ? db : null, df, top };
}
/** Port of consensus_peaks(): peaks seen in >= half of the taps, averaged. */
export function consensusPeaks(spectra, tolHz = 2.0, floorDb = -30.0) {
  const allp = spectra.flat().filter((p) => p[1] > floorDb).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const groups = [];
  for (const [f, v] of allp) { const g = groups[groups.length - 1]; if (g && f - g[g.length - 1][0] < tolHz) g.push([f, v]); else groups.push([[f, v]]); }
  const need = Math.max(spectra.length >= 2 ? 2 : 1, Math.ceil(spectra.length / 2));
  return groups.filter((g) => g.length >= need).map((g) => {
    const fs = g.map((q) => q[0]), m = fs.reduce((s, v) => s + v, 0) / fs.length;
    return { f: m, sd: Math.sqrt(fs.reduce((s, v) => s + (v - m) ** 2, 0) / fs.length), db: g.reduce((s, q) => s + q[1], 0) / g.length, n: g.length };
  });
}

/** Tap segmentation + per-tap spectra + consensus peaks + an averaged display spectrum (0..plotMax Hz). */
export function detectTapsAndSpectrum(pcm, sampleRate, opts = {}) {
  const sr = sampleRate, x = pcm, flags = [];
  const { taps, envelopeDb, hopS } = detectTaps(x, sr);
  const plotMax = opts.plotMaxHz ?? 1200, plotBins = opts.plotBins ?? 600;
  if (!taps.length) return { taps: [], spectra: [], peaks: [], flags: ['no taps detected'], nTaps: 0, envelopeDb, hopS, duration_s: x.length / sr };
  const spectra = [], used = [], avg = new Float64Array(plotBins); let nAvg = 0;
  taps.forEach((t0, i) => {
    const t1 = Math.min(t0 + 0.6, i + 1 < taps.length ? taps[i + 1] - 0.01 : x.length / sr);
    if (t1 - t0 < 0.15) { flags.push('tap at ' + t0.toFixed(2) + ' s too short a ring-down (<150 ms), skipped'); return; }
    const sp = tapSpectrum(x, sr, t0 + 0.008, t1, 40, 1500, true);
    spectra.push(sp.peaks); used.push(t0);
    for (let b = 0; b < plotBins; b++) { // max-hold within each display bin, rel. tap max
      const k0 = Math.floor(b * plotMax / plotBins / sp.df), k1 = Math.floor((b + 1) * plotMax / plotBins / sp.df);
      let m = -1e9; for (let k = k0; k <= k1; k++) if (sp.db[k] > m) m = sp.db[k];
      avg[b] += m - sp.top;
    }
    nAvg++;
  });
  if (spectra.length < 3) flags.push('fewer than 3 usable taps: tap-to-tap consistency not established');
  const peaks = consensusPeaks(spectra);
  const spectrum = nAvg ? { f0: 0, df: plotMax / plotBins, db: Array.from(avg, (v) => v / nAvg) } : null;
  const f11sd = peaks.length ? Math.max(...peaks.map((p) => p.sd)) : null;
  return { taps, usedTaps: used, nTaps: spectra.length, spectra, peaks, spectrum, flags, envelopeDb, hopS, duration_s: x.length / sr, maxPeakSd_hz: f11sd };
}

/** Full pipeline: PCM -> taps/peaks -> T0. */
export function analyzeRecording(pcm, sampleRate, params) {
  const det = detectTapsAndSpectrum(pcm, sampleRate, params);
  const audio = audioQuality(pcm, sampleRate, det);
  const aflags = audio.issues.map((q) => q.text);
  if (!det.nTaps) return { error: 'no taps detected', detection: det, flags: [...det.flags, ...aflags], codes: ['NO_TAPS', ...audio.codes], audio };
  const sol = solveFromPeaks({ ...params, peaks: det.peaks, nTaps: det.nTaps });
  return { ...sol, detection: det, audio, flags: [...det.flags.filter((f) => !f.startsWith('fewer than 3')), ...(sol.flags || []), ...aflags] };
}


// ------------------------------------------------------------ screw-adjustment guidance (deterministic)
/** Target region in (T_long, T_short):
 *  tilting:     lo <= T_short <= hi and alphaLo <= T_long/T_short <= alphaHi
 *  non-tilting: lo <= T0 = sqrt(T_long*T_short) <= hi and alphaLo <= T_long/T_short <= alphaHi */
export function targetRegion({ kind = 'tilting', band = null, alphaWindow = null } = {}) {
  const k = kind === 'nontilting' ? 'nontilting' : 'tilting';
  return { kind: k, band: band ?? (k === 'tilting' ? [0.85, 1.15] : [0.17, 0.27]), alpha: alphaWindow ?? ANISO_WINDOWS[k].healthy };
}
function inRegion(R, Tl, Ts) {
  const E = 1e-9, a = Tl / Ts;
  if (a < R.alpha[0] - E || a > R.alpha[1] + E) return false;
  if (R.kind === 'tilting') return Ts >= R.band[0] - E && Ts <= R.band[1] + E;
  const T0 = Math.sqrt(Tl * Ts); return T0 >= R.band[0] - E && T0 <= R.band[1] + E;
}
/** Closest point (Euclidean, N/mm) of the target region to (Tl, Ts), by dense deterministic sampling. */
export function nearestTargetPoint(R, Tl, TsMeas) {
  let best = null; const NS = 240, NA = 240;
  const [a0, a1] = R.alpha;
  for (let j = 0; j <= NA; j++) {
    const a = a0 * (a1 / a0) ** (j / NA);
    const sLo = R.kind === 'tilting' ? R.band[0] : R.band[0] / Math.sqrt(a);
    const sHi = R.kind === 'tilting' ? R.band[1] : R.band[1] / Math.sqrt(a);
    for (let i = 0; i <= NS; i++) {
      const Ts = sLo + (sHi - sLo) * i / NS, L = a * Ts;
      const d = (L - Tl) ** 2 + (Ts - TsMeas) ** 2;
      if (!best || d < best.d) best = { d, Tl: L, Ts };
    }
  }
  return { T_long: best.Tl, T_short: best.Ts, dist: Math.sqrt(best.d) };
}
/** Plain screw guidance from measured (T_long, T_short) vs the active target region.
 *  Returns { inRange, text, long, short, target } where +1 = tighten, -1 = loosen, 0 = leave. */
export function screwAdvice({ kind = 'tilting', T_long, T_short, band = null, alphaWindow = null }) {
  const R = targetRegion({ kind, band, alphaWindow });
  if (inRegion(R, T_long, T_short)) return { inRange: true, text: 'Film tension is within target range.', long: 0, short: 0, target: null, region: R };
  const P = nearestTargetPoint(R, T_long, T_short);
  const dir = (target, meas) => { const rel = target / meas - 1; return Math.abs(rel) < 0.02 ? 0 : rel > 0 ? 1 : -1; };
  let dl = dir(P.T_long, T_long), ds = dir(P.T_short, T_short);
  if (dl === 0 && ds === 0) {
    if (Math.abs(P.T_long / T_long - 1) >= Math.abs(P.T_short / T_short - 1)) dl = P.T_long > T_long ? 1 : -1; else ds = P.T_short > T_short ? 1 : -1;
  }
  const verb = (d) => (d > 0 ? 'Tighten' : 'Loosen');
  let text;
  if (dl !== 0 && ds !== 0 && dl === ds) text = verb(dl) + ' all screws equally slightly.';
  else if (dl !== 0 && ds !== 0) text = verb(ds) + ' short-side screws and ' + verb(dl).toLowerCase() + ' long-side screws slightly.';
  else if (ds !== 0) text = verb(ds) + ' short-side screws slightly.';
  else text = verb(dl) + ' long-side screws slightly.';
  return { inRange: false, text, long: dl, short: ds, target: { T_long: P.T_long, T_short: P.T_short }, region: R };
}

// ------------------------------------------------------------ audio quality gating
export const MIN_TAP_SPACING_S = 1.0;
/** Audio quality metrics + flags. codes: TOO_QUIET, TOO_NOISY, CLIPPED, UNCLEAR. Clean recordings return ok: true. */
export function audioQuality(pcm, sampleRate, det = null) {
  const x = pcm, sr = sampleRate, n = x.length;
  let peak = 0, clip = 0;
  for (let i = 0; i < n; i++) { const v = Math.abs(x[i]); if (v > peak) peak = v; if (v >= 0.985) clip++; }
  const d = det && det.envelopeDb ? det : detectTapsAndSpectrum(x, sr);
  const L = d.envelopeDb || [], hopS = d.hopS || 0.005;
  const floor = L.length ? median(Array.from(L)) : -120;
  const taps = d.taps || [];
  const tapPeaks = [], decays = [];
  for (const t of taps) {
    const i0 = Math.floor(t / hopS); let pk = -200;
    for (let i = i0; i < Math.min(L.length, i0 + 12); i++) pk = Math.max(pk, L[i]);
    tapPeaks.push(pk);
    const j = i0 + Math.round(0.08 / hopS);   // 80 ms: a ringing tap still sounds, a damped thud is gone
    if (j < L.length) { let m = -200; for (let q = j; q < Math.min(L.length, j + 6); q++) m = Math.max(m, L[q]); decays.push(pk - m); }
  }
  const tapPeakDb = tapPeaks.length ? median(tapPeaks) : 20 * Math.log10(peak + 1e-12);
  const snrDb = tapPeakDb - floor;
  const decayDb = decays.length ? median(decays) : null;
  const issues = [];
  if (peak < 0.01 || tapPeakDb < -46) issues.push({ code: 'TOO_QUIET', text: 'Recording is too quiet. Move the mic closer and tap a little firmer, then re-record.' });
  const sortedL = Array.from(L).sort((x, y) => x - y);
  const p10 = sortedL.length ? sortedL[Math.floor(0.1 * (sortedL.length - 1))] : -120;
  const crestDb = (sortedL.length ? sortedL[sortedL.length - 1] : -120) - p10;   // tap prominence over the quiet background
  if ((taps.length && snrDb < 14) || (peak >= 0.01 && crestDb < 20)) issues.push({ code: 'TOO_NOISY', text: 'Too much background noise. Record in a quiet room and re-record.' });
  if (clip > 0) issues.push({ code: 'CLIPPED', text: 'Audio is clipping. Move the mic farther away or tap more lightly, then re-record.' });
  else if (taps.length && decayDb !== null && decayDb > 40) issues.push({ code: 'UNCLEAR', text: 'Taps are not ringing clearly. Hold the vat in the air, tap lightly, wait at least 1s between taps, and re-record.' });
  return { ok: issues.length === 0, issues, codes: issues.map((q) => q.code), crestDb, peak, clipSamples: clip, noiseFloorDb: floor, tapPeakDb, snrDb, decayDb, nTaps: taps.length };
}

/** Synthesize a tap recording (sum of decaying modes) - for demos and tests. */
export function synthTaps(modes, { sampleRate = 48000, tapTimes = [0.5, 1.4, 2.3], duration = 3.2, Q = 60, noise = 1e-4, seed = 1 } = {}) {
  const x = new Float32Array(Math.round(duration * sampleRate)); let r = seed >>> 0;
  const rnd = () => ((r = (r * 1664525 + 1013904223) >>> 0) / 4294967296) - 0.5;
  for (const t0 of tapTimes) for (const m of modes) {
    const a = m.amp ?? m.relLoudness ?? 1, tau = Q / (Math.PI * m.f), i0 = Math.round(t0 * sampleRate);
    for (let i = i0; i < x.length; i++) { const t = (i - i0) / sampleRate; if (t > 8 * tau) break; x[i] += 0.3 * a * Math.exp(-t / tau) * Math.sin(2 * Math.PI * m.f * t); }
  }
  for (let i = 0; i < x.length; i++) x[i] += noise * rnd();
  return x;
}

// ------------------------------------------------------------ (Tx, Ty) straight-line intersection
/** Effective added-air factor beta_mn of the v2 coupled model, defined so that the straight line
 *  Tx (m/Lx)^2 + Ty (n/Ly)^2 = 4 mu (1 + beta_mn) f_mn^2  passes exactly through the model solution at (Tx*, Ty*).
 *  Returns Map "m,n" -> { beta, fModel, isBreathing }. */
export function modalBeta(p, Tx, Ty) {
  const { Lx, Ly, mu, duct, M, setup } = geom(p);
  const T0 = Math.sqrt(Tx * Ty), aniso = Tx / Ty;            // N/mm == 1000 N/m, ratio unchanged
  const modes = solveModel(M, mu, { T: T0 * 1000, aniso, setup, duct, nout: M.nm });
  const out = new Map();
  for (const m of modes) {
    const k = m.label.join(','); if (out.has(k)) continue;
    const [i, j] = m.label;
    const stiff = Tx * 1000 * (i / Lx) ** 2 + Ty * 1000 * (j / Ly) ** 2;   // N/m * 1/m^2
    out.set(k, { beta: stiff / (4 * mu * m.f * m.f) - 1, fModel: m.f, isBreathing: m.vol >= BREATHING_VOL });
  }
  return { map: out, mu, Lx_m: Lx, Ly_m: Ly };
}

/** Straight lines in the (Tx, Ty) plane, one per mode. solveResult: output of solveFromPeaks (measured), or
 *  null/{error} -> target/model lines at p.T0_N_per_mm and p.aniso (isotropic target by default).
 *  Returns { lines: [{label, f, fModel, beta, onePlusBeta, a, b, rhs, Tx_int, Ty_int, freqResidual}], point, alpha, mu, source }. */
export function modeIntersectionLines(solveResult, p) {
  const measured = solveResult && !solveResult.error && solveResult.best;
  let Tx, Ty, picks, source;
  if (measured) {
    Tx = solveResult.Tx_N_per_mm; Ty = solveResult.Ty_N_per_mm; source = 'measured';
    const seen = new Set();
    picks = solveResult.residuals.filter((r) => { const k = r.mode.join(','); if (seen.has(k)) return false; seen.add(k); return true; })
      .map((r) => ({ label: r.mode, f: r.peak }));
  } else {
    const T0 = p.T0_N_per_mm ?? 1, an = p.aniso ?? 1;
    Tx = T0 * Math.sqrt(an); Ty = T0 / Math.sqrt(an); source = 'target';
    picks = [[1, 1], [3, 1], [1, 2], [5, 1]].map((label) => ({ label, f: null }));
  }
  const { map, mu, Lx_m, Ly_m } = modalBeta(p, Tx, Ty);
  const prio = ['1,1', '3,1', '2,1', '1,2', '5,1'];
  const rank = (l) => { const i = prio.indexOf(l.label.join(',')); return i < 0 ? 10 + l.label[0] + l.label[1] : i; };
  const lines = picks.filter((q) => map.has(q.label.join(','))).sort((x, y) => rank(x) - rank(y)).slice(0, 4).map((q) => {
    const [m, n] = q.label, mb = map.get(q.label.join(','));
    const f = q.f ?? mb.fModel;
    const a = (m / Lx_m) ** 2 * 1000, bb = (n / Ly_m) ** 2 * 1000;          // per N/mm
    const rhs = 4 * mu * (1 + mb.beta) * f * f;
    const lhs = a * Tx + bb * Ty;
    return { label: [m, n], f, fModel: mb.fModel, beta: mb.beta, onePlusBeta: 1 + mb.beta, isBreathing: mb.isBreathing,
      a, b: bb, rhs, Tx_int: rhs / a, Ty_int: rhs / bb, freqResidual: Math.sqrt(lhs / rhs) - 1,
      distRel: Math.abs(lhs - rhs) / Math.hypot(a, bb) / Math.hypot(Tx, Ty) };
  });
  const b11 = map.get('1,1');
  return { lines, point: { Tx, Ty }, alpha: Tx / Ty, mu, beta11: b11 ? b11.beta : null, f11Model: b11 ? b11.fModel : null, source,
    maxAbsFreqResidual: lines.length ? Math.max(...lines.map((l) => Math.abs(l.freqResidual))) : null };
}
