// community.js - editable community tension dataset, submission gate, and outlier flags.
// Plain data in, plain data out. The static site never uploads audio.
import * as core from './physics_core.js';

export const SCHEMA = 'film-tension-community/1';
export const YIELD_MPA = 12;
export const OUTLIER_MIN_N = 5;
export const OUTLIER_Z = 4;
export const FACTORY_MIN_CONFIDENCE = 0.5;
export const SUBMISSION_MIN_CONFIDENCE = 0.6;
export const SUBMISSION_MIN_SNR_DB = 18;
export const SUBMISSION_MIN_REPEATABILITY = 0.25;
export const MAX_MODAL_RESIDUAL = 0.02;

export const PRINTER_COLORS = ['#5d6d7e', '#7d6a58', '#5f7566', '#6e6278', '#8a7360', '#4e6c74', '#7a6849', '#65607a'];

export const DIRECT_SUBMIT_URL = '';
export function getSubmitEndpoint() { return (typeof window !== 'undefined' && window.FTT_SUBMIT_URL) || DIRECT_SUBMIT_URL; }

const REQUIRED = ['id', 'printer_id', 'printer_name', 'vat_type', 'source_type', 'film_cycles', 'film_material', 'film_thickness_mm', 'L_long_mm', 'L_short_mm', 'wall_mm', 'T0_N_per_mm', 'T_long_N_per_mm', 'T_short_N_per_mm', 'alpha', 'modes_hz', 'data_fit_quality', 'submitted_at', 'status'];

/** Stable color for a printer. Pass the ids being shown so those printers get different colors. */
export function printerColor(id, ids) {
  const list = [...new Set((ids && ids.length ? ids : [id]).filter(Boolean))].sort();
  const i = Math.max(0, list.indexOf(id));
  return PRINTER_COLORS[i % PRINTER_COLORS.length];
}

export function slug(name) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s.slice(0, 60);
}

function isId(v) { return typeof v === 'string' && /^[a-z0-9][a-z0-9-]{1,80}$/.test(v); }
function num(v) { return typeof v === 'number' && Number.isFinite(v); }

export function filmStressMPa(tensionNPerMm, thicknessMm) {
  if (!(tensionNPerMm > 0) || !(thicknessMm > 0)) return NaN;
  return tensionNPerMm / thicknessMm;
}

export function robustLocation(values) {
  const xs = (values || []).filter((v) => num(v)).slice().sort((a, b) => a - b);
  if (!xs.length) return { n: 0, median: null, mad: null };
  const mid = (a) => a.length % 2 ? a[a.length >> 1] : 0.5 * (a[(a.length >> 1) - 1] + a[a.length >> 1]);
  const median = mid(xs);
  const mad = mid(xs.map((v) => Math.abs(v - median)).sort((a, b) => a - b));
  return { n: xs.length, median, mad };
}

/** Modified z-score against an established sample. Outliers need n >= 5 and z > 4, or a wide gap when MAD is 0. */
export function robustZ(value, sample, { rel = 0.25, abs = 0.02 } = {}) {
  const loc = robustLocation(sample);
  if (loc.n < OUTLIER_MIN_N || !num(value)) return { established: false, outlier: false, n: loc.n, median: loc.median, mad: loc.mad, z: null };
  const scale = 1.4826 * loc.mad;
  if (!(scale > 1e-9)) {
    const gap = Math.abs(value - loc.median);
    const limit = Math.max(Math.abs(loc.median) * rel, abs);
    const outlier = gap > limit;
    return { established: true, outlier, n: loc.n, median: loc.median, mad: loc.mad, z: outlier ? Infinity : 0, scale: 0 };
  }
  const z = Math.abs(value - loc.median) / scale;
  return { established: true, outlier: z > OUTLIER_Z, n: loc.n, median: loc.median, mad: loc.mad, z, scale };
}

export function approvedCohort(entries, printerId, exceptId) {
  return (entries || []).filter((e) => e && e.printer_id === printerId && e.status === 'approved' && e.id !== exceptId);
}

export function outlierReport(entry, entries) {
  const sample = approvedCohort(entries, entry && entry.printer_id, entry && entry.id);
  const t0 = robustZ(entry && entry.T0_N_per_mm, sample.map((e) => e.T0_N_per_mm), { rel: 0.25, abs: 0.02 });
  const alpha = robustZ(entry && entry.alpha, sample.map((e) => e.alpha), { rel: 0.25, abs: 0.08 });
  const established = t0.established || alpha.established;
  const outlier = !!(t0.outlier || alpha.outlier);
  const bits = [];
  if (t0.outlier) bits.push('T0 is far from the median ' + t0.median.toFixed(3) + ' N/mm for this printer');
  if (alpha.outlier) bits.push('alpha is far from the median ' + alpha.median.toFixed(2) + ' for this printer');
  const reason = outlier
    ? 'This measurement is a statistical outlier. ' + bits.join('. ') + '. It is flagged so it does not shift the distribution.'
    : '';
  return { established, outlier, n: sample.length, t0, alpha, reason };
}

function relClose(got, exp, absTol, relTol) {
  if (!num(got) || !num(exp)) return false;
  return Math.abs(got - exp) <= Math.max(absTol, Math.abs(exp) * relTol);
}

export function schemaErrors(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return ['The submission is not a JSON object.'];
  if (entry.schema && entry.schema !== SCHEMA) errors.push('Schema must be ' + SCHEMA + '.');
  for (const key of REQUIRED) if (entry[key] === undefined || entry[key] === null || entry[key] === '') errors.push('Missing ' + key + '.');
  if (entry.id !== undefined && !isId(entry.id)) errors.push('id must be lowercase letters, numbers, and hyphens.');
  if (entry.printer_id !== undefined && !isId(entry.printer_id)) errors.push('printer_id must be lowercase letters, numbers, and hyphens.');
  if (entry.printer_name !== undefined && (typeof entry.printer_name !== 'string' || !entry.printer_name.trim() || entry.printer_name.length > 80)) errors.push('printer_name must be a short name.');
  if (entry.vat_type !== undefined && entry.vat_type !== 'tilting' && entry.vat_type !== 'nontilting') errors.push('vat_type must be tilting or nontilting.');
  if (entry.source_type !== undefined && entry.source_type !== 'factory' && entry.source_type !== 'user-adjusted') errors.push('source_type must be factory or user-adjusted.');
  if (entry.status !== undefined && entry.status !== 'approved' && entry.status !== 'outlier' && entry.status !== 'excluded') errors.push('status must be approved, outlier, or excluded.');
  if (entry.submitted_at !== undefined && (typeof entry.submitted_at !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(entry.submitted_at))) errors.push('submitted_at must be YYYY-MM-DD.');
  if (entry.film_material !== undefined && (typeof entry.film_material !== 'string' || !entry.film_material.trim() || entry.film_material.length > 40)) errors.push('film_material must be a short name.');
  if (entry.film_cycles !== undefined && (!num(entry.film_cycles) || entry.film_cycles < 0 || entry.film_cycles > 10000000 || !Number.isInteger(entry.film_cycles))) errors.push('film_cycles must be a whole number (0 for a new film, or estimated peel/layer count).');
  if (entry.notes !== undefined && entry.notes !== null && (typeof entry.notes !== 'string' || entry.notes.length > 600)) errors.push('notes must be a short string.');
  const fit = entry.data_fit_quality;
  if (fit !== undefined && (typeof fit !== 'object' || fit === null || Array.isArray(fit))) errors.push('data_fit_quality must be an object.');
  else if (fit && typeof fit === 'object') {
    for (const key of ['label', 'modal_residual', 'snr_db', 'tap_repeatability', 'mode_confidence', 'n_taps']) {
      if (!Object.prototype.hasOwnProperty.call(fit, key)) errors.push('data_fit_quality is missing ' + key + '.');
    }
  }
  if (entry.modes_hz !== undefined && (typeof entry.modes_hz !== 'object' || entry.modes_hz === null || Array.isArray(entry.modes_hz))) errors.push('modes_hz must be an object of mode frequencies.');
  return errors;
}

export function sanityErrors(entry) {
  const errors = [];
  if (!entry || typeof entry !== 'object') return ['The measurement is missing.'];
  const tl = entry.T_long_N_per_mm, ts = entry.T_short_N_per_mm, t0 = entry.T0_N_per_mm, a = entry.alpha;
  if (!num(tl) || !(tl > 0) || !num(ts) || !(ts > 0) || !num(t0) || !(t0 > 0)) errors.push('T0, T_long, and T_short must be positive.');
  if (num(tl) && num(ts) && num(t0) && tl > 0 && ts > 0) {
    const mean = Math.sqrt(tl * ts);
    if (!relClose(t0, mean, 0.005, 0.02)) errors.push('T0 does not match the geometric mean of T_long and T_short.');
    const ratio = tl / ts;
    if (!num(a) || !(a > 0) || !relClose(a, ratio, 0.02, 0.03)) errors.push('alpha does not match T_long / T_short.');
  }
  if (num(a) && (a < 0.08 || a > 6)) errors.push('alpha is outside a physically plausible range.');
  const thick = entry.film_thickness_mm;
  if (!num(thick) || thick < 0.02 || thick > 1) errors.push('Film thickness must be between 0.02 mm and 1 mm.');
  if (num(tl) && num(ts) && num(thick) && thick > 0) {
    const stress = Math.max(tl, ts) / thick;
    if (stress >= YIELD_MPA) errors.push('Film stress is ' + stress.toFixed(1) + ' MPa. PFA and FEP yield near 12 MPa, so this tension is not physically plausible.');
  }
  const L = entry.L_long_mm, S = entry.L_short_mm;
  if (!num(L) || L < 40 || L > 500 || !num(S) || S < 20 || S > 500) errors.push('L_long and L_short must be a real free-window size.');
  else if (S > L + 0.5) errors.push('L_long must be the longer free-window side.');
  if (!num(entry.wall_mm) || entry.wall_mm < 0 || entry.wall_mm > 120) errors.push('Wall height must be between 0 mm and 120 mm.');
  if (entry.rho_kg_m3 !== undefined && entry.rho_kg_m3 !== null && (!num(entry.rho_kg_m3) || entry.rho_kg_m3 < 500 || entry.rho_kg_m3 > 4000)) errors.push('Film density is not plausible.');
  if (entry.setup !== undefined && entry.setup !== 'vat_air' && entry.setup !== 'screen' && entry.setup !== 'baffled') errors.push('setup must be vat_air, screen, or baffled.');
  const modes = entry.modes_hz || {};
  const f11 = modes['1,1'];
  if (!num(f11) || f11 < 25 || f11 > 2000) errors.push('The (1,1) frequency is missing or not plausible.');
  const f31 = modes['3,1'], f51 = modes['5,1'];
  if (num(f11) && num(f31) && (f31 / f11 < 1.15 || f31 / f11 > 4)) errors.push('The (3,1) frequency is not a plausible ratio above the (1,1) mode.');
  if (num(f11) && num(f51) && (f51 / f11 < 1.4 || f51 / f11 > 7)) errors.push('The (5,1) frequency is not a plausible ratio above the (1,1) mode.');
  if (num(f31) && num(f51) && !(f51 > f31)) errors.push('The (5,1) frequency must sit above the (3,1) frequency.');
  return errors;
}

export function fitErrors(entry, { strict = false } = {}) {
  const errors = [];
  const fit = entry && entry.data_fit_quality;
  if (!fit || typeof fit !== 'object') return ['Data fit quality is missing.'];
  const label = fit.label;
  if (label !== 'Good' && label !== 'Excellent') errors.push('Data fit quality is ' + (label || 'missing') + '. A Poor fit cannot be submitted.');
  if (!num(fit.modal_residual) || fit.modal_residual < 0 || fit.modal_residual > MAX_MODAL_RESIDUAL) errors.push('Modal residual must be a number within 2%.');
  if (!num(fit.mode_confidence) || fit.mode_confidence < FACTORY_MIN_CONFIDENCE) errors.push('Mode identification confidence is too low.');
  if (label === 'Excellent') {
    if (!(fit.n_taps >= 3)) errors.push('Excellent data fit quality needs at least 3 taps.');
    if (!(num(fit.snr_db) && fit.snr_db >= SUBMISSION_MIN_SNR_DB)) errors.push('Excellent data fit quality needs a signal-to-noise ratio of at least 18 dB.');
    if (!(num(fit.tap_repeatability) && fit.tap_repeatability >= SUBMISSION_MIN_REPEATABILITY)) errors.push('Excellent data fit quality needs taps that agree closely.');
    if (!(fit.mode_confidence >= SUBMISSION_MIN_CONFIDENCE)) errors.push('Excellent data fit quality needs higher mode identification confidence.');
  }
  if (strict) {
    if (label !== 'Excellent') errors.push('Data fit quality must be Excellent to submit. Good is not enough.');
    if (!(fit.n_taps >= 3)) errors.push('At least 3 clear taps are required.');
    if (!(num(fit.snr_db) && fit.snr_db >= SUBMISSION_MIN_SNR_DB)) errors.push('Signal-to-noise ratio must be at least 18 dB.');
    if (!(num(fit.tap_repeatability) && fit.tap_repeatability >= SUBMISSION_MIN_REPEATABILITY)) errors.push('Tap repeatability is too low. The taps do not agree closely enough.');
    if (!(num(fit.mode_confidence) && fit.mode_confidence >= SUBMISSION_MIN_CONFIDENCE)) errors.push('Mode identification confidence is below the submission minimum.');
    const modes = entry.modes_hz || {};
    const keys = Object.keys(modes).filter((k) => num(modes[k]));
    if (!num(modes['1,1']) || keys.length < 2) errors.push('A second mode frequency is required so the fit can be checked.');
  }
  return errors;
}

export function modalErrors(entry) {
  if (!core.hasAirTable() || !entry) return [];
  try {
    const modes = core.predictModes({
      Lx_mm: entry.L_long_mm, Ly_mm: entry.L_short_mm, wall_mm: entry.wall_mm,
      thickness_mm: entry.film_thickness_mm, rho_film: entry.rho_kg_m3 || 2150,
      setup: entry.setup || 'vat_air', T0_N_per_mm: entry.T0_N_per_mm, aniso: entry.alpha, nout: 16,
    });
    const by = {};
    for (const m of modes) by[m.label.join(',')] = m.f;
    const errors = [];
    const stated = entry.modes_hz || {};
    const limits = { '1,1': 0.03, '3,1': 0.04, '5,1': 0.04 };
    for (const key of Object.keys(limits)) {
      if (!num(stated[key]) || !num(by[key])) continue;
      const err = Math.abs(stated[key] / by[key] - 1);
      if (err > limits[key]) errors.push('Stated (' + key + ') at ' + stated[key] + ' Hz does not agree with the tension and the window size (model ' + by[key].toFixed(1) + ' Hz).');
    }
    return errors;
  } catch (e) {
    return ['The membrane model could not check these dimensions.'];
  }
}

export function entryErrors(entry, entries, { strict = false, statusCheck = true } = {}) {
  const errors = [...schemaErrors(entry)];
  if (entry && entry.status === 'excluded') return errors;
  errors.push(...sanityErrors(entry), ...fitErrors(entry, { strict }), ...modalErrors(entry));
  if (statusCheck && entry && entry.status === 'approved') {
    const out = outlierReport(entry, entries || []);
    if (out.outlier) errors.push(out.reason + ' Set status to outlier, not approved.');
  }
  return [...new Set(errors)];
}

export function validateDataset(doc) {
  const problems = [];
  if (!doc || doc.schema !== SCHEMA) problems.push({ id: '(file)', errors: ['Top-level schema must be ' + SCHEMA + '.'] });
  if (!doc || !Array.isArray(doc.entries)) {
    problems.push({ id: '(file)', errors: ['entries must be an array.'] });
    return { ok: false, problems };
  }
  const seen = new Set();
  doc.entries.forEach((entry, i) => {
    const id = entry && entry.id || ('#' + (i + 1));
    if (entry && entry.id && seen.has(entry.id)) problems.push({ id, errors: ['Duplicate id ' + entry.id + '.'] });
    if (entry && entry.id) seen.add(entry.id);
    const strict = !!(entry && entry.status !== 'excluded' && entry.source_type !== 'factory');
    const errors = entryErrors(entry, doc.entries, { strict, statusCheck: true });
    if (errors.length) problems.push({ id, errors });
  });
  return { ok: problems.length === 0, problems };
}

/** One physics curve per printer. Alpha is the median of that printer's approved rows, so outliers do not move it. */
export function datasetGroups(entries) {
  const by = new Map();
  for (const e of entries || []) {
    if (!e || e.status === 'excluded' || !e.printer_id) continue;
    if (!by.has(e.printer_id)) by.set(e.printer_id, []);
    by.get(e.printer_id).push(e);
  }
  const out = [];
  for (const [printerId, rows] of by) {
    const approved = rows.filter((e) => e.status === 'approved');
    const pool = approved.length ? approved : rows;
    const loc = robustLocation(pool.map((e) => e.alpha));
    let rep = pool[0];
    if (loc.median != null) {
      for (const e of pool) {
        const da = Math.abs((e.alpha ?? Infinity) - loc.median);
        const db = Math.abs((rep.alpha ?? Infinity) - loc.median);
        if (da < db) rep = e;
      }
    }
    const nominal = rep && rep.vat_type === 'nontilting' ? core.TARGET_ALPHA.nontilting : core.TARGET_ALPHA.tilting;
    out.push({
      printerId,
      printerName: rep.printer_name || printerId,
      alpha: loc.median != null ? loc.median : nominal,
      L_long_mm: rep.L_long_mm,
      L_short_mm: rep.L_short_mm,
      wall_mm: rep.wall_mm,
      film_thickness_mm: rep.film_thickness_mm,
      rho_kg_m3: rep.rho_kg_m3,
      setup: rep.setup || 'vat_air',
      vat_type: rep.vat_type,
    });
  }
  return out;
}

/** Entries drawn on the plots. Excluded rows are omitted. Outliers stay, tagged, unless includeOutliers is false. */
export function selectEntries(entries, { printer = 'all', source = 'all', currentPrinterId = '', includeOutliers = true } = {}) {
  return (entries || []).filter((e) => {
    if (!e || e.status === 'excluded') return false;
    if (e.status !== 'approved' && e.status !== 'outlier') return false;
    if (e.status === 'outlier' && !includeOutliers) return false;
    if (source !== 'all' && e.source_type !== source) return false;
    if (printer === 'current' && e.printer_id !== currentPrinterId) return false;
    if (printer !== 'all' && printer !== 'current' && e.printer_id !== printer) return false;
    return true;
  });
}

export function approvedForPrinter(entries, printerId) {
  return (entries || []).filter((e) => e && e.status === 'approved' && e.printer_id === printerId);
}

export function looksLikeSubmission(text) {
  return typeof text === 'string' && text.includes(SCHEMA);
}

export function extractSubmission(text) {
  const src = String(text || '');
  const fenced = src.match(/```json\s*([\s\S]*?)```/i) || src.match(/```\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : src;
  try {
    const entry = JSON.parse(raw);
    return { entry };
  } catch (e) {
    return { error: 'The JSON block could not be parsed.' };
  }
}

export function validateSubmission(entry, entries) {
  const blockers = entryErrors(entry, entries, { strict: true, statusCheck: false });
  const out = entry && typeof entry === 'object' ? outlierReport(entry, entries || []) : { established: false, outlier: false, n: 0, reason: '' };
  const status = out.outlier ? 'outlier' : 'approved';
  const next = entry && typeof entry === 'object' ? { ...entry, status } : entry;
  if (out.outlier && entry && entry.status === 'approved') blockers.push(out.reason + ' Submit it with status outlier, not approved.');
  return { ok: blockers.length === 0, blockers: [...new Set(blockers)], outlier: out, entry: next };
}

export function validateSubmissionText(text, entries) {
  if (!looksLikeSubmission(text)) return { ok: true, skipped: true, blockers: [], outlier: null, entry: null };
  const extracted = extractSubmission(text);
  if (extracted.error) return { ok: false, skipped: false, blockers: [extracted.error], outlier: null, entry: null };
  const result = validateSubmission(extracted.entry, entries);
  return { ...result, skipped: false };
}

function round(n, d) {
  if (!num(n)) return null;
  const p = 10 ** d;
  return Math.round(n * p) / p;
}

export function buildEntry({ result, fit, assessment, printerId, printerName, sourceType, filmCycles = 0, filmMaterial, thicknessMm, wallMm, rho, setup, Lx, Ly }) {
  const Llong = Math.max(Lx, Ly), Lshort = Math.min(Lx, Ly);
  const modes = {};
  if (result && num(result.f11_hz)) modes['1,1'] = round(result.f11_hz, 2);
  for (const m of (result && result.residuals) || []) {
    if (!m || !m.mode || !num(m.peak)) continue;
    modes[m.mode.join(',')] = round(m.peak, 2);
  }
  const day = new Date().toISOString().slice(0, 10);
  const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '');
  const id = slug(printerId + '-' + (sourceType === 'factory' ? 'factory' : 'user') + '-' + day.replace(/-/g, '') + '-' + stamp);
  return {
    schema: SCHEMA,
    id,
    printer_id: printerId,
    printer_name: printerName,
    vat_type: assessment && assessment.kind === 'nontilting' ? 'nontilting' : 'tilting',
    source_type: sourceType === 'factory' ? 'factory' : 'user-adjusted',
    film_cycles: Number.isInteger(filmCycles) && filmCycles >= 0 ? filmCycles : Math.max(0, Math.round(Number(filmCycles) || 0)),
    film_material: filmMaterial,
    film_thickness_mm: thicknessMm,
    L_long_mm: round(Llong, 2),
    L_short_mm: round(Lshort, 2),
    wall_mm: wallMm,
    setup: setup || 'vat_air',
    rho_kg_m3: rho,
    T0_N_per_mm: round(result && result.T0_N_per_mm, 4),
    T_long_N_per_mm: round(assessment && assessment.T_long, 4),
    T_short_N_per_mm: round(assessment && assessment.T_short, 4),
    alpha: round(assessment && assessment.alpha, 4),
    modes_hz: modes,
    data_fit_quality: {
      label: fit ? fit.label : 'Poor',
      modal_residual: fit && num(fit.residual) ? round(fit.residual, 4) : (fit && fit.residual === 0 ? 0 : null),
      snr_db: fit && num(fit.snrDb) ? round(fit.snrDb, 1) : null,
      tap_repeatability: fit && num(fit.tapRepeatability) ? round(fit.tapRepeatability, 3) : null,
      mode_confidence: fit && num(fit.modeConfidence) ? round(fit.modeConfidence, 3) : 0,
      n_taps: fit ? fit.nTaps : 0,
    },
    submitted_at: day,
    status: 'approved',
  };
}

export function submissionBody(entry) {
  const src = entry.source_type === 'factory' ? 'Factory-installed' : 'User-adjusted';
  const vat = entry.vat_type === 'nontilting' ? 'Non-tilting' : 'Tilting';
  return [
    'Community tension submission',
    '',
    'Audio is never uploaded or saved. Only the extracted numeric tension and modal data are included.',
    '',
    'Printer: ' + entry.printer_name,
    'Vat: ' + vat,
    'Film installation: ' + src,
    'Film peel/layer cycles: ' + (entry.film_cycles ?? 0),
    'Data fit quality: ' + (entry.data_fit_quality && entry.data_fit_quality.label),
    'Status: ' + entry.status,
    '',
    '```json',
    JSON.stringify(entry, null, 2),
    '```',
    '',
  ].join('\n');
}

export function formatProblemList(problems) {
  if (!problems.length) return 'No problems found.';
  return problems.map((p) => 'Entry ' + p.id + ':\n' + p.errors.map((e) => '- ' + e).join('\n')).join('\n\n');
}

export function formatDatasetReport(result) {
  const head = result.ok ? 'Result: the community dataset passes the checks.' : 'Result: the community dataset has problems.';
  return [
    'Community data check',
    '',
    head,
    '',
    result.ok ? 'Schema, data fit quality, physical limits, and the outlier rule were checked. Nothing is merged automatically.' : formatProblemList(result.problems),
    '',
    'Audio is not part of this file. Only extracted numbers are stored.',
    '',
  ].join('\n');
}

export function formatSubmissionReport(result) {
  if (result.skipped) return '';
  const lines = ['Community data check', ''];
  if (!result.ok) {
    lines.push('Result: this submission is not eligible.', '');
    for (const b of result.blockers) lines.push('- ' + b);
  } else if (result.outlier && result.outlier.outlier) {
    lines.push('Result: this submission passes the physical and fit checks, and it is flagged as an outlier.', '');
    lines.push(result.outlier.reason);
    lines.push('Status on the entry should stay outlier so it does not move the distribution.');
  } else {
    lines.push('Result: this submission passes the checks.', '');
    if (result.outlier && result.outlier.established) lines.push('It sits inside the established distribution for this printer (' + result.outlier.n + ' approved entries).');
    else lines.push('This printer does not have an established dataset yet (' + ((result.outlier && result.outlier.n) || 0) + ' approved). Outlier screening starts at 5 approved entries.');
  }
  lines.push('', 'Audio was not reviewed. Only the extracted numbers were checked. Nothing is merged automatically.', '');
  return lines.join('\n');
}
