// Dataset, fit-quality, tension-quality, submission gate, and plot checks.
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import * as community from '../community.js';
import { TARGET_BANDS } from '../presets.js';
import { ANISO_WINDOWS, TARGET_ALPHA } from '../physics_core.js';

function roundTrip(core) {
  const modes = core.predictModes({ Lx_mm: 240, Ly_mm: 150, wall_mm: 35, thickness_mm: 0.127, rho_film: 2150, setup: 'vat_air', T0_N_per_mm: 0.52 * Math.sqrt(0.75), aniso: 0.75, nout: 12 });
  const pcm = core.synthTaps(modes, { sampleRate: 48000, tapTimes: [0.8, 2.0, 3.2, 4.4, 5.6, 6.8, 8.0, 9.2, 10.4], duration: 12, Q: 90, noise: 2e-5, seed: 3 });
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  const x = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) x[i] = pcm[i] * (0.4 / (peak || 1));
  return core.analyzeRecording(x, 48000, { Lx_mm: 240, Ly_mm: 150, wall_mm: 35, thickness_mm: 0.127, rho_film: 2150, setup: 'vat_air', anisoMode: 'fit' });
}

function baseEntry(over = {}) {
  return {
    schema: community.SCHEMA,
    id: 'sample-printer-user',
    printer_id: 's4u',
    printer_name: 'Elegoo Saturn 4 Ultra (12K / 16K)',
    vat_type: 'tilting',
    source_type: 'user-adjusted',
    film_material: 'PFA',
    film_thickness_mm: 0.127,
    L_long_mm: 240,
    L_short_mm: 150,
    wall_mm: 35,
    setup: 'vat_air',
    rho_kg_m3: 2150,
    T0_N_per_mm: 1,
    T_long_N_per_mm: 1,
    T_short_N_per_mm: 1,
    alpha: 1,
    modes_hz: { '1,1': 192.2, '3,1': 300 },
    data_fit_quality: { label: 'Excellent', modal_residual: 0.002, snr_db: 40, tap_repeatability: 0.99, mode_confidence: 0.8, n_taps: 9 },
    submitted_at: '2026-12-17',
    status: 'approved',
    ...over,
  };
}

export async function communityChecks({ fail, ok, root, core }) {
  const table = JSON.parse(fs.readFileSync(path.join(root, 'air_table.json'), 'utf8'));
  core.setAirTable(table);
  if (TARGET_BANDS.tilting.lo !== 0.40 || TARGET_BANDS.tilting.hi !== 0.65 || TARGET_BANDS.tilting.nominal !== 0.52) fail('tilting target band is not 0.40-0.65 N/mm, nominal 0.52');
  if (TARGET_BANDS.nontilting.lo !== 0.17 || TARGET_BANDS.nontilting.hi !== 0.27 || TARGET_BANDS.nontilting.nominal !== 0.22) fail('non-tilting target band changed');
  if (TARGET_BANDS.tilting.alphaNominal !== 0.75 || TARGET_BANDS.nontilting.alphaNominal !== 0.75) fail('nominal alpha is not the unified 0.75');
  if (TARGET_ALPHA.tilting !== 0.75 || TARGET_ALPHA.nontilting !== 0.75) fail('TARGET_ALPHA is not unified at 0.75');
  if (JSON.stringify(ANISO_WINDOWS.tilting.healthy) !== JSON.stringify([0.55, 1])) fail('tilting alpha window is not 0.55-1.00');
  if (ANISO_WINDOWS.tilting.flagLo !== 0.45 || ANISO_WINDOWS.tilting.flagHi !== 1.15) fail('tilting alpha flag limits changed');
  if (JSON.stringify(ANISO_WINDOWS.nontilting.healthy) !== JSON.stringify([0.55, 1])) fail('non-tilting alpha window is not 0.55-1.00');
  if (ANISO_WINDOWS.nontilting.flagLo !== 0.45 || ANISO_WINDOWS.nontilting.flagHi !== 1.15) fail('non-tilting alpha flag limits changed');
  else ok('target tension bands match tilting 0.40-0.65 and non-tilting 0.17-0.27');
  const startTs = TARGET_BANDS.tilting.nominal, startTl = startTs * TARGET_ALPHA.tilting;
  const endTs = Math.max(0, startTs - 0.11), endTl = Math.max(0, startTl - 0.04);
  const endAlpha = endTl / endTs;
  if (Math.abs(startTl - 0.390) > 1e-12 || Math.abs(endTl - 0.350) > 1e-12 || Math.abs(endTs - 0.410) > 1e-12) fail('idle relaxation endpoints are ' + JSON.stringify({ startTl, startTs, endTl, endTs }));
  else if (!(endTs > 0.40 && endTs < 0.65 && endAlpha > 0.55 && endAlpha < 1.00)) fail('100k-cycle relaxation from the nominal tilting install left the healthy bands: ' + JSON.stringify({ startTl, startTs, endTl, endTs, endAlpha }));
  else ok('nominal tilting install relaxes to a point still inside the T_short and alpha healthy bands');

  const doc = JSON.parse(fs.readFileSync(path.join(root, 'community_dataset.json'), 'utf8'));
  const fileCheck = community.validateDataset(doc);
  if (!fileCheck.ok) fail('seed dataset failed validation: ' + JSON.stringify(fileCheck.problems));
  else ok('seed dataset passes schema, fit, sanity, and outlier checks');
  if (!doc.entries || doc.entries.length !== 1) fail('dataset should contain only the factory anchor, found ' + (doc.entries && doc.entries.length));
  const seed = doc.entries[0];
  const expect = { printer_name: 'Formlabs Form Studio 1', vat_type: 'nontilting', source_type: 'factory', T0_N_per_mm: 0.189, T_long_N_per_mm: 0.117, T_short_N_per_mm: 0.306, alpha: 0.38, status: 'approved' };
  for (const [k, v] of Object.entries(expect)) if (!seed || seed[k] !== v) fail('seed ' + k + ' is ' + (seed && seed[k]));
  if (!seed || !seed.modes_hz || seed.modes_hz['1,1'] !== 115.4) fail('seed f11 is not 115.4 Hz');
  if (!seed || seed.T0_N_per_mm !== 0.189 || seed.alpha !== 0.38) fail('Form Studio 1 reference fit is not T0 0.189 and alpha 0.38');
  else if (seed.alpha >= ANISO_WINDOWS.nontilting.healthy[0]) fail('Form Studio 1 alpha was treated as inside the bolted-vat alpha band');
  else ok('Form Studio 1 stays a reference fit at T0 0.189 and alpha 0.38, outside the bolted-vat alpha band');
  if (seed && seed.data_fit_quality.label !== 'Good') fail('seed data fit quality is ' + (seed && seed.data_fit_quality.label));
  const blob = JSON.stringify(doc).toLowerCase();
  if (/olebrogger|bench_flat|synthetic|fabricat/.test(blob)) fail('dataset contains a non-factory or third-party bench entry');
  else ok('dataset is only the Form Studio 1 factory anchor');
  if (!/status excluded hides/.test(doc.editing || '') || !fs.readFileSync(path.join(root, 'README.md'), 'utf8').includes('status` to `excluded`')) fail('editing instructions are missing');
  else ok('editing instructions explain how to exclude an entry');

  const script = spawnSync(process.execPath, ['scripts/validate_community.mjs'], { cwd: root, encoding: 'utf8' });
  if (script.status !== 0) fail('validator script failed: ' + script.stdout + script.stderr);
  else if (!/passes the checks/.test(script.stdout)) fail('validator report: ' + script.stdout);
  else ok('validator script accepts the seed dataset');

  const fitOf = (r) => core.dataFitQuality(r);
  const live = roundTrip(core);
  const liveFit = fitOf(live);
  const liveAssess = core.vatAssessment({ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: live.T0_N_per_mm, Tx: live.Tx_N_per_mm, Ty: live.Ty_N_per_mm, band: [0.40, 0.65], band90: live.band90_N_per_mm });
  if (liveFit.label !== 'Excellent') fail('synthetic taps data fit quality is ' + liveFit.label + ' ' + JSON.stringify(liveFit));
  else ok('clean taps are Excellent data fit quality');
  if (core.tensionQuality(liveAssess).label !== 'On target') fail('in-band tilting tension is ' + core.tensionQuality(liveAssess).label);
  else ok('in-band tilting tension is On target while data fit stays Excellent');

  const slack = core.vatAssessment({ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.30, Tx: 0.30, Ty: 0.30, band: [0.40, 0.65] });
  if (core.tensionQuality(slack).label !== 'Too slack') fail('slack tension classified as ' + core.tensionQuality(slack).label);
  else if (fitOf(live).label !== 'Excellent') fail('tension class changed the data fit label');
  else ok('too-slack tension does not change data fit quality');

  const cases = [
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.38, Tx: 0.38, Ty: 0.38, band: [0.40, 0.65] }, 'A little slack'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.67, Tx: 0.67, Ty: 0.67, band: [0.40, 0.65] }, 'A little tight'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 1.4, Tx: 1.4, Ty: 1.4, band: [0.40, 0.65] }, 'Too tight'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.52, Tx: 0.260, Ty: 0.52, band: [0.40, 0.65] }, 'Nearly on target'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.52, Tx: 0.208, Ty: 0.52, band: [0.40, 0.65] }, 'Unbalanced'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.52, Tx: 0.390, Ty: 0.52, band: [0.40, 0.65] }, 'On target'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.52, Tx: 0.494, Ty: 0.52, band: [0.40, 0.65] }, 'On target'],
    [{ kind: 'nontilting', Lx_mm: 240, Ly_mm: 150, T0: 0.22, Tx: 0.191, Ty: 0.254, band: [0.17, 0.27] }, 'On target'],
    [{ kind: 'nontilting', Lx_mm: 240, Ly_mm: 150, T0: 0.1, Tx: 0.062, Ty: 0.162, band: [0.17, 0.27] }, 'Too slack'],
    [{ kind: 'tilting', Lx_mm: 240, Ly_mm: 150, T0: 0.52, Tx: 0.52, Ty: 0.52, band: [0.40, 0.65], band90: [0.38, 0.67] }, 'Nearly on target'],
  ];
  let classOk = true;
  for (const [input, label] of cases) {
    const got = core.tensionQuality(core.vatAssessment(input)).label;
    if (got !== label) { classOk = false; fail('tension quality for ' + JSON.stringify(input) + ' is ' + got + ', expected ' + label); }
  }
  if (classOk) ok('tension quality covers on target, close, slack, tight, and unbalanced');

  const poor = fitOf({ error: 'no taps', quality: 'BAD', audio: { ok: false, snrDb: 3, issues: [{ text: 'Recording is too quiet. Move the mic closer and tap a little firmer, then re-record.' }] }, codes: ['POOR_FIT'] });
  if (poor.label !== 'Poor' || !poor.reasons.length) fail('bad audio was not Poor: ' + JSON.stringify(poor));
  else ok('bad audio and a poor modal fit are Poor data fit quality');

  const few = { ...live, detection: { ...live.detection, nTaps: 2 } };
  if (fitOf(few).label === 'Excellent') fail('two taps were marked Excellent');
  else ok('fewer than 3 taps cannot be Excellent');

  const built = community.buildEntry({
    result: live, fit: liveFit, assessment: liveAssess, printerId: 's4u', printerName: 'Elegoo Saturn 4 Ultra (12K / 16K)', sourceType: 'user-adjusted',
    filmMaterial: 'PFA', thicknessMm: 0.127, wallMm: 35, rho: 2150, setup: 'vat_air', Lx: 240, Ly: 150,
  });
  const passed = community.validateSubmission(built, doc.entries);
  if (!passed.ok) fail('live submission blocked: ' + passed.blockers.join(' | '));
  else if (passed.entry.status !== 'approved') fail('in-family submission status is ' + passed.entry.status);
  else ok('a clean user-adjusted measurement is eligible and not an outlier');
  if (/audio|pcm|wav|base64/i.test(JSON.stringify(built))) fail('built entry includes audio-like fields');
  const body = community.submissionBody(passed.entry);
  if (!/Audio is never uploaded or saved/.test(body) || !body.includes(community.SCHEMA)) fail('issue body is missing the privacy line or schema');
  else ok('issue body states that audio is never uploaded');

  const quiet = community.validateSubmission(baseEntry({ data_fit_quality: { label: 'Poor', modal_residual: 0.2, snr_db: 4, tap_repeatability: 0.1, mode_confidence: 0.1, n_taps: 1 } }), []);
  if (quiet.ok || !quiet.blockers.some((b) => /Poor|2%|18 dB|3 clear taps|confidence|repeatability/i.test(b))) fail('poor fit was not explained: ' + quiet.blockers.join(' | '));
  else ok('poor fit is blocked with a plain reason');

  const yielded = community.validateSubmission(baseEntry({
    T0_N_per_mm: 1.524, T_long_N_per_mm: 1.524, T_short_N_per_mm: 1.524, alpha: 1,
    modes_hz: { '1,1': 800, '3,1': 1200 },
  }), []);
  if (yielded.ok || !yielded.blockers.some((b) => /12 MPa/.test(b))) fail('yield limit was not enforced: ' + yielded.blockers.join(' | '));
  else ok('tension at the 12 MPa yield limit is blocked');

  const negative = community.sanityErrors(baseEntry({ T0_N_per_mm: -1, T_long_N_per_mm: -1, T_short_N_per_mm: -1 }));
  if (!negative.some((b) => /positive/.test(b))) fail('negative tension was accepted');
  else ok('negative tension is rejected');
  const wildAlpha = community.sanityErrors(baseEntry({ alpha: 0.01, T_long_N_per_mm: 0.01, T_short_N_per_mm: 1, T0_N_per_mm: 0.1 }));
  if (!wildAlpha.some((b) => /alpha/.test(b))) fail('implausible alpha was accepted: ' + wildAlpha.join(' | '));
  else ok('implausible alpha is rejected');
  const ratio = community.sanityErrors(baseEntry({ modes_hz: { '1,1': 100, '3,1': 101 } }));
  if (!ratio.some((b) => /\(3,1\)/.test(b))) fail('bad frequency ratio was accepted');
  else ok('unrealistic mode frequency ratios are rejected');

  const cohort = [0.18, 0.19, 0.2, 0.21, 0.22].map((T0, i) => baseEntry({
    id: 's4u-ref-' + i, T0_N_per_mm: T0, T_long_N_per_mm: T0, T_short_N_per_mm: T0, alpha: 1,
    status: 'approved', source_type: 'factory',
    data_fit_quality: { label: 'Good', modal_residual: 0.01, snr_db: 30, tap_repeatability: 0.9, mode_confidence: 0.7, n_taps: 6 },
  }));
  const far = baseEntry({ id: 's4u-far', T0_N_per_mm: 0.9, T_long_N_per_mm: 0.9, T_short_N_per_mm: 0.9, alpha: 1 });
  const farReport = community.outlierReport(far, cohort);
  if (!farReport.established || !farReport.outlier) fail('established outlier was not flagged: ' + JSON.stringify(farReport));
  else ok('a far point is flagged once a printer has 5 approved entries');
  const near = community.outlierReport(baseEntry({ id: 's4u-near', T0_N_per_mm: 0.205, T_long_N_per_mm: 0.205, T_short_N_per_mm: 0.205 }), cohort);
  if (near.outlier) fail('a point inside the cluster was flagged');
  else ok('a point near the median is not an outlier');
  const early = community.outlierReport(far, cohort.slice(0, 4));
  if (early.established || early.outlier) fail('outlier rule ran before 5 approved entries');
  else ok('outlier screening waits until 5 approved entries');
  const manual = cohort.map((e, i) => i === 0 ? { ...e, status: 'outlier', T0_N_per_mm: 5, T_long_N_per_mm: 5, T_short_N_per_mm: 5 } : e);
  const ignored = community.outlierReport(baseEntry({ id: 's4u-ok', T0_N_per_mm: 0.2, T_long_N_per_mm: 0.2, T_short_N_per_mm: 0.2 }), manual);
  if (ignored.n !== 4) fail('manual outlier was included in the reference set: n=' + ignored.n);
  else ok('manual outlier status is left out of the reference distribution');

  const mixed = [
    seed,
    baseEntry({ id: 'keep', status: 'approved', source_type: 'factory' }),
    baseEntry({ id: 'user-1', source_type: 'user-adjusted', status: 'approved' }),
    baseEntry({ id: 'odd', status: 'outlier', source_type: 'user-adjusted' }),
    baseEntry({ id: 'drop', status: 'excluded', source_type: 'factory' }),
    baseEntry({ id: 'other', printer_id: 's4', printer_name: 'Elegoo Saturn 4', source_type: 'factory', status: 'approved' }),
  ];
  const shown = community.selectEntries(mixed, { printer: 'all', source: 'all' });
  if (shown.some((e) => e.id === 'drop')) fail('excluded entry is visible');
  if (!shown.some((e) => e.id === 'odd' && e.status === 'outlier')) fail('outlier entry was hidden');
  const factoryOnly = community.selectEntries(mixed, { printer: 'all', source: 'factory' });
  if (factoryOnly.some((e) => e.source_type !== 'factory') || factoryOnly.some((e) => e.status === 'excluded')) fail('factory filter kept user-adjusted or excluded rows');
  const current = community.selectEntries(mixed, { printer: 'current', currentPrinterId: 's4u', source: 'all' });
  if (current.some((e) => e.printer_id !== 's4u')) fail('this-printer filter leaked another printer');
  if (community.approvedForPrinter(mixed, 's4u').some((e) => e.status !== 'approved')) fail('approved count included a non-approved row');
  if (community.approvedForPrinter(doc.entries, 's4u').length !== 0) fail('Saturn 4 Ultra should have no approved community rows');
  else ok('filters separate approved, outlier, excluded, factory, and user-adjusted');

  const ids = ['s4u', 's4', 'm7', 'j2', 'form-studio-1'];
  const groups = community.datasetGroups([
    { printer_id: 's4u', printer_name: 'Saturn', status: 'approved', alpha: 0.9, vat_type: 'tilting', L_long_mm: 240, L_short_mm: 150 },
    { printer_id: 's4u', printer_name: 'Saturn', status: 'approved', alpha: 1.1, vat_type: 'tilting', L_long_mm: 240, L_short_mm: 150 },
    { printer_id: 's4u', printer_name: 'Saturn', status: 'outlier', alpha: 3, vat_type: 'tilting', L_long_mm: 240, L_short_mm: 150 },
    { printer_id: 's4u', printer_name: 'Saturn', status: 'excluded', alpha: 0.1, vat_type: 'tilting', L_long_mm: 100, L_short_mm: 50 },
    { printer_id: 'form-studio-1', printer_name: 'Formlabs Form Studio 1', status: 'approved', alpha: 0.38, vat_type: 'nontilting', L_long_mm: 202, L_short_mm: 130, wall_mm: 25, film_thickness_mm: 0.127 },
  ]);
  const saturn = groups.find((g) => g.printerId === 's4u');
  const studio = groups.find((g) => g.printerId === 'form-studio-1');
  if (!saturn || Math.abs(saturn.alpha - 1) > 1e-9 || saturn.L_long_mm !== 240) fail('dataset curve alpha is ' + JSON.stringify(saturn));
  else if (!studio || studio.alpha !== 0.38 || studio.L_long_mm !== 202 || studio.L_short_mm !== 130) fail('Form Studio curve group is ' + JSON.stringify(studio));
  else ok('each printer curve uses the median alpha of its approved rows');

  const colors = new Set(ids.map((id) => community.printerColor(id, ids)));
  if (colors.size !== ids.length) fail('printer colors are not distinct: ' + [...colors].join(','));
  else ok('printer colors are stable and distinct');
  if (community.printerColor('form-studio-1', ids) !== community.printerColor('form-studio-1', ids)) fail('printer color is not stable');

  const badIssue = community.validateSubmissionText('```json\n{"schema":"film-tension-community/1"}\n```', doc.entries);
  if (badIssue.ok || badIssue.skipped) fail('incomplete issue was accepted');
  else ok('an incomplete issue is rejected');
  const goodIssue = community.validateSubmissionText(body, doc.entries);
  if (!goodIssue.ok) fail('prefilled issue failed: ' + goodIssue.blockers.join(' | '));
  else ok('a prefilled issue passes the same gate as the app');
  const reportPath = path.join(root, 'community-report.md');
  const eventPath = path.join(root, '.community-event.json');
  fs.writeFileSync(eventPath, JSON.stringify({ issue: { body: '```json\n{"schema":"film-tension-community/1"}\n```' } }));
  const issueRun = spawnSync(process.execPath, ['scripts/validate_community.mjs'], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, GITHUB_EVENT_NAME: 'issues', GITHUB_EVENT_PATH: eventPath, COMMUNITY_REPORT_PATH: reportPath },
  });
  const report = fs.existsSync(reportPath) ? fs.readFileSync(reportPath, 'utf8') : '';
  fs.rmSync(eventPath, { force: true });
  fs.rmSync(reportPath, { force: true });
  if (issueRun.status === 0 || !/not eligible/.test(report)) fail('issue workflow did not fail a bad submission: ' + issueRun.stdout);
  else ok('issue validation writes a failing report and does not merge');

  const asciiFiles = ['community.js', 'community_dataset.json', 'scripts/validate_community.mjs', '.github/ISSUE_TEMPLATE/community-tension.md', '.github/workflows/community-data.yml'];
  let asciiOk = true;
  for (const fn of asciiFiles) {
    const text = fs.readFileSync(path.join(root, fn), 'utf8');
    const bad = text.match(/[^\n\r\t\x20-\x7E]/);
    if (bad) { asciiOk = false; fail(fn + ' has a non-keyboard character ' + JSON.stringify(bad[0])); }
  }
  if (asciiOk) ok('new community files use plain keyboard characters');
  const how = fs.readFileSync(path.join(root, 'how-it-works.html'), 'utf8');
  for (const bit of ['<h1>How it works</h1>', 'Back to tuner', 'Why film tension matters', 'Prusa SL1', 'does not publish', "I'm just a printing hobbyist", 'published screen size', 'v-t0', 'v-alpha', 'v-ll', 'katex.min.js', 'katex.min.css', '\\frac', '241.7', '0.189', '0.306', 'beta', 'form-studio-spectrogram.png', 'form-studio-spectrum.svg', 'form-studio-strength.svg', 'form-studio-balance.svg', 'Data fit quality', 'Tension quality', 'https://www.youtube.com/watch?v=Om5BiG1LgKI', '233 by 142 mm', '113,000', 'Community Data tab']) {
    if (!how.includes(bit)) fail('how-it-works.html is missing ' + bit);
  }
  if (/rings like a drum|The sheet itself is only|do not become tension|Extra mass in|Each tap shows up as a jump/.test(how)) fail('how-it-works.html still has the old phrasing');
  const balanceSvg = fs.readFileSync(path.join(root, 'how/form-studio-balance.svg'), 'utf8');
  for (const bit of ['(1,1)', '(3,1)', '(5,1)', '(1,2)']) {
    if (!balanceSvg.includes(bit)) fail('balance plot is missing mode line ' + bit);
  }
  if (!/straight line of tensions/.test(how)) fail('balance caption does not explain the mode lines');
  if (/varkey/.test(how) || /Audio never leaves/.test(how) || /\u2014|\u00b7/.test(how)) fail('how-it-works.html has a variable list, a footer note, or a non-keyboard mark');
  if (/Fresh vs\. aged film and Formlabs cartridges|\\muu|v-mu|\bmu\b/.test(how)) fail('how-it-works.html still has the Formlabs cartridges section or the mu variable');
  if (!/\\rho\\,t|\\rho \\, t/.test(how) && !/rho times t/.test(how)) fail('how-it-works.html does not expand areal mass as rho times t');
  if (!fs.existsSync(path.join(root, 'vendor/katex/katex.min.js')) || !fs.existsSync(path.join(root, 'vendor/katex/fonts/KaTeX_Main-Regular.woff2'))) fail('vendored KaTeX files are missing');
  if (/\b[xy]\b/.test(how.replace(/max-width|text-decoration|viewport/g, ''))) fail('how-it-works.html uses an x or y axis name');
  else ok('how it works page has the workflow and the color-coded formulas');
}

export async function communityPageChecks(page, { fail, ok }) {
  const read = () => page.evaluate(() => {
    const empty = document.getElementById('commEmpty');
    const points = window.__ftt.communityPoints || [];
    return {
      message: empty.textContent,
      hidden: empty.hidden,
      summary: document.getElementById('commSummary').textContent,
      legend: (document.querySelector('.comm-key') && document.querySelector('.comm-key').textContent) || '',
      chips: [...document.querySelectorAll('#commLegend input[type=checkbox]')].map((b) => ({ id: b.getAttribute('data-id'), on: b.checked ? 'true' : 'false', name: b.parentElement.textContent })),
      filmBoxes: ['commFactory', 'commUser'].map((id) => { const el = document.getElementById(id); return el && el.type === 'checkbox'; }),
      dropdowns: document.querySelectorAll('#paneCommunity select').length,
      curves: (window.__ftt.communityCurves || []).map((c) => ({ printerId: c.printerId, k: c.k, alpha: c.alpha, color: c.color, L_long_mm: c.L_long_mm, L_short_mm: c.L_short_mm })),
      zones: window.__ftt.compareZones || [],
      printerMenu: !!document.getElementById('commPrinter'),
      privacy: document.getElementById('sharePrivacy').textContent,
      fitName: document.querySelector('#results .ro-row:nth-child(5) .ro-name').textContent,
      tensionName: document.querySelector('#results .ro-row:nth-child(6) .ro-name').textContent,
      points: points.map((p) => ({ plot: p.plot, id: p.id, filled: p.filled, color: p.color, outlier: p.outlier, printerId: p.printerId, cycles: p.cycles, opacity: p.opacity })),
    };
  });
  let ui = await read();
  if (ui.fitName.trim() !== 'Data fit quality' || ui.tensionName.trim() !== 'Tension quality') fail('readout names are "' + ui.fitName + '" / "' + ui.tensionName + '"');
  else ok('readout shows Data fit quality and Tension quality');
  if (ui.message !== 'No data for this printer yet!' || ui.hidden) fail('empty community message is hidden or wrong: ' + JSON.stringify(ui));
  else ok('selected printer with no approved rows says "No data for this printer yet!"');
  if (!/Audio is never uploaded or saved/.test(ui.privacy) || !/extracted numeric tension and modal data/.test(ui.privacy)) fail('privacy notice: ' + ui.privacy);
  else ok('submission UI says audio is never uploaded or saved');
  const tune = await page.evaluate(() => ({
    mode: window.__ftt.plotMode,
    blue: window.__ftt.tuneBlue,
    points: (window.__ftt.communityPoints || []).length,
    curves: (window.__ftt.communityCurves || []).length,
    spec: getComputedStyle(document.getElementById('specFig')).display !== 'none',
    spectro: getComputedStyle(document.getElementById('spectroFig')).display !== 'none',
    communityPane: document.getElementById('paneCommunity').hidden,
    tabLabel: document.getElementById('tabCommunity').textContent,
    how: !!document.querySelector('a[href="how-it-works.html"]'),
  }));
  if (tune.mode !== 'tune' || !tune.blue || tune.points || tune.curves || !tune.spec || !tune.spectro || !tune.communityPane) fail('Measure tab is showing community comparison: ' + JSON.stringify(tune));
  else if (!tune.how) fail('How it works link is missing from the header');
  else if (tune.tabLabel !== 'Community Data') fail('community tab label is ' + tune.tabLabel);
  else ok('Measure keeps the tuning plots free of community comparison');
  fsMkdir();
  await page.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/measure_tuning_tab.png', fullPage: true });
  await page.click('#tabCommunity');
  const communityCharts = await page.evaluate(() => ({
    spectro: getComputedStyle(document.getElementById('spectroFig')).display,
    spec: getComputedStyle(document.getElementById('specFig')).display,
    balance: getComputedStyle(document.getElementById('crossFig')).display,
    strength: getComputedStyle(document.getElementById('calFig')).display,
    measureSpectro: null,
  }));
  if (communityCharts.spectro !== 'none' || communityCharts.spec !== 'none') fail('Community Data still shows unused audio charts: ' + JSON.stringify(communityCharts));
  else if (communityCharts.balance === 'none' || communityCharts.strength === 'none') fail('Community Data hid a tension chart: ' + JSON.stringify(communityCharts));
  else ok('Community Data shows Tension Balance and Tension Strength only');
  ui = await read();
  const balance = ui.points.filter((p) => p.plot === 'balance' && p.id === 'form-studio-1-factory');
  const strength = ui.points.filter((p) => p.plot === 'strength' && p.id === 'form-studio-1-factory');
  if (balance.length !== 1 || !balance[0].filled) fail('factory anchor is missing or not filled on Tension Balance: ' + JSON.stringify(ui.points));
  else ok('the factory anchor is a filled mark on Tension Balance');
  if (strength.length !== 1) fail('factory anchor is missing on Tension Strength');
  else ok('the factory anchor is also on Tension Strength');
  if (ui.printerMenu) fail('the single printer menu is still in the community card');
  const chip = ui.chips.find((c) => c.id === 'form-studio-1');
  if (ui.dropdowns) fail('the community tab still has a dropdown');
  if (!ui.filmBoxes.every(Boolean)) fail('film filters are not checkboxes');
  if (!chip || chip.on !== 'true' || !/Formlabs Form Studio 1/.test(chip.name)) fail('printer toggle is ' + JSON.stringify(ui.chips));
  else if (!/Filled marks are factory-installed/.test(ui.legend)) fail('legend key: ' + ui.legend);
  else if (!/New/.test(ui.legend) || !/50k/.test(ui.legend) || !/90k\+ cycles/.test(ui.legend)) fail('cycle fade cue is missing: ' + ui.legend);
  else ok('legend toggles each printer with its own color');
  if (balance[0] && (balance[0].cycles !== 0 || balance[0].opacity !== 1)) fail('new factory film opacity is ' + JSON.stringify(balance[0]));
  const curve = ui.curves.find((c) => c.printerId === 'form-studio-1');
  const onCurve = curve && Math.abs(curve.k * Math.sqrt(0.189) - 115.4) / 115.4;
  if (!curve || curve.L_long_mm !== 202 || curve.L_short_mm !== 130 || !(onCurve < 0.03)) fail('Form Studio strength curve is ' + JSON.stringify(curve));
  else if (balance[0].color !== curve.color) fail('curve color does not match the printer marks');
  else if (ui.curves.length !== 1) fail('community tab drew more than the toggled curve: ' + JSON.stringify(ui.curves));
  else if (!ui.zones.length || ui.zones[0].color !== curve.color || ui.zones[0].color === '#0071e3' || ui.zones[0].color === '#1d8a4e') fail('target zone is not in the dataset color: ' + JSON.stringify(ui.zones));
  else ok('only the toggled dataset is drawn, with its own curve and target color');
  await page.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/community_compare_formstudio.png', fullPage: true });
  await page.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/community_sparse_tilting.png', fullPage: true });

  await page.select('#printerSel', 's4');
  ui = await read();
  if (ui.hidden || ui.message !== 'No data for this printer yet!') fail('non-tilting printer hid the empty message');
  else if (!ui.points.some((p) => p.id === 'form-studio-1-factory' && p.plot === 'balance')) fail('factory anchor disappeared on a non-tilting printer');
  else ok('non-tilting view still shows the anchor and the empty-printer message');
  await page.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/community_sparse_nontilting.png', fullPage: true });

  await page.click('#commLegend input[data-id="form-studio-1"]');
  ui = await read();
  if (ui.points.length || ui.curves.length) fail('turning a printer off still drew it: ' + JSON.stringify(ui.points) + ' ' + JSON.stringify(ui.curves));
  else if (ui.chips.find((c) => c.id === 'form-studio-1').on !== 'false') fail('printer chip stayed on');
  else if (ui.message !== 'No data for this printer yet!') fail('turning a dataset off hid the empty-printer message');
  else ok('a printer toggle hides that dataset and keeps the empty message');
  await page.click('#commLegend input[data-id="form-studio-1"]');
  await page.select('#printerSel', 's4u');

  await page.setViewport({ width: 390, height: 844 });
  await page.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/community_mobile.png', fullPage: true });
  await page.setViewport({ width: 1280, height: 900 });

  await page.evaluate(() => {
    window.__ftt.previewCommunity([
      { id: 's4u-factory', printer_id: 's4u', printer_name: 'Elegoo Saturn 4 Ultra (12K / 16K)', vat_type: 'tilting', source_type: 'factory', status: 'approved', T0_N_per_mm: 1, T_long_N_per_mm: 1, T_short_N_per_mm: 1, alpha: 1.1, L_long_mm: 240, L_short_mm: 150, wall_mm: 35, film_thickness_mm: 0.127, modes_hz: { '1,1': 190 } },
      { id: 's4u-user', printer_id: 's4u', printer_name: 'Elegoo Saturn 4 Ultra (12K / 16K)', vat_type: 'tilting', source_type: 'user-adjusted', status: 'approved', T0_N_per_mm: 0.95, T_long_N_per_mm: 0.9, T_short_N_per_mm: 1, alpha: 0.9, L_long_mm: 240, L_short_mm: 150, wall_mm: 35, film_thickness_mm: 0.127, modes_hz: { '1,1': 185 } },
      { id: 'fs1-factory', printer_id: 'form-studio-1', printer_name: 'Formlabs Form Studio 1', vat_type: 'nontilting', source_type: 'factory', status: 'approved', T0_N_per_mm: 0.189, T_long_N_per_mm: 0.117, T_short_N_per_mm: 0.306, alpha: 0.38, L_long_mm: 202, L_short_mm: 130, wall_mm: 25, film_thickness_mm: 0.127, modes_hz: { '1,1': 115.4 } },
      { id: 'fs1-user', printer_id: 'form-studio-1', printer_name: 'Formlabs Form Studio 1', vat_type: 'nontilting', source_type: 'user-adjusted', status: 'approved', T0_N_per_mm: 0.21, T_long_N_per_mm: 0.13, T_short_N_per_mm: 0.34, alpha: 0.38, L_long_mm: 202, L_short_mm: 130, wall_mm: 25, film_thickness_mm: 0.127, modes_hz: { '1,1': 122 } },
      { id: 'm7-factory', printer_id: 'm7', printer_name: 'Anycubic Photon Mono M7 / M7 Pro', vat_type: 'nontilting', source_type: 'factory', status: 'approved', T0_N_per_mm: 0.2, T_long_N_per_mm: 0.13, T_short_N_per_mm: 0.31, alpha: 0.42, L_long_mm: 235, L_short_mm: 140, wall_mm: 30, film_thickness_mm: 0.127, modes_hz: { '1,1': 95 } },
      { id: 'm7-user', printer_id: 'm7', printer_name: 'Anycubic Photon Mono M7 / M7 Pro', vat_type: 'nontilting', source_type: 'user-adjusted', status: 'approved', T0_N_per_mm: 0.24, T_long_N_per_mm: 0.15, T_short_N_per_mm: 0.38, alpha: 0.4, L_long_mm: 235, L_short_mm: 140, wall_mm: 30, film_thickness_mm: 0.127, modes_hz: { '1,1': 105 } },
      { id: 's4u-odd', printer_id: 's4u', printer_name: 'Elegoo Saturn 4 Ultra (12K / 16K)', vat_type: 'tilting', source_type: 'user-adjusted', status: 'outlier', T0_N_per_mm: 1.3, T_long_N_per_mm: 1.3, T_short_N_per_mm: 1.3, alpha: 3, L_long_mm: 240, L_short_mm: 150, wall_mm: 35, film_thickness_mm: 0.127, modes_hz: { '1,1': 220 } },
      { id: 's4u-drop', printer_id: 's4u', printer_name: 'Elegoo Saturn 4 Ultra (12K / 16K)', vat_type: 'tilting', source_type: 'factory', status: 'excluded', T0_N_per_mm: 1.1, T_long_N_per_mm: 1.1, T_short_N_per_mm: 1.1, alpha: 1, L_long_mm: 100, L_short_mm: 50, wall_mm: 35, film_thickness_mm: 0.127, modes_hz: { '1,1': 200 } },
    ]);
  });
  ui = await read();
  if (!ui.hidden) fail('message still shows after approved rows exist for this printer');
  else ok('the empty message hides when this printer has approved rows');
  const ids = new Set(ui.points.map((p) => p.id));
  if (ids.has('s4u-drop')) fail('excluded preview point was drawn');
  const factory = ui.points.find((p) => p.id === 's4u-factory' && p.plot === 'balance');
  const user = ui.points.find((p) => p.id === 's4u-user' && p.plot === 'balance');
  const odd = ui.points.find((p) => p.id === 's4u-odd' && p.plot === 'balance');
  if (!factory || !factory.filled || !user || user.filled) fail('factory and user-adjusted marks are not distinct: ' + JSON.stringify(ui.points));
  else ok('factory marks are filled and user-adjusted marks are open');
  if (!odd || !odd.outlier) fail('outlier was not tagged on the plot');
  else ok('outliers stay on the plot and are tagged');
  if (factory && user && factory.color !== user.color) fail('same printer got two colors');
  const other = ui.points.find((p) => p.id === 'm7-user');
  if (factory && other && factory.color === other.color) fail('different printers share a color in this preview');
  else ok('different printers use different colors');
  const shown = ui.curves.map((c) => c.printerId).sort();
  if (JSON.stringify(shown) !== JSON.stringify(['form-studio-1', 'm7', 's4u'])) fail('expected three printer curves, got ' + JSON.stringify(ui.curves));
  else if (new Set(ui.curves.map((c) => c.k)).size < 3) fail('the three curves are not distinct: ' + JSON.stringify(ui.curves));
  else if (Math.abs(ui.curves.find((c) => c.printerId === 's4u').alpha - 1) > 1e-9) fail('outlier alpha moved the curve: ' + JSON.stringify(ui.curves));
  else if (ui.zones.length !== 3 || new Set(ui.zones.map((z) => z.color)).size < 3) fail('target zones are not one color per printer: ' + JSON.stringify(ui.zones));
  else ok('three checked datasets each get a curve and a target color');
  if (!ui.points.some((p) => p.filled) || !ui.points.some((p) => !p.filled)) fail('preview is missing a factory or user-adjusted mark');
  await page.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/community_multi_datasets.png', fullPage: true });
  await page.click('#commLegend input[data-id="m7"]');
  ui = await read();
  if (ui.curves.some((c) => c.printerId === 'm7') || ui.points.some((p) => p.printerId === 'm7')) fail('the M7 checkbox did not hide that dataset');
  else if (!ui.curves.some((c) => c.printerId === 's4u') || !ui.curves.some((c) => c.printerId === 'form-studio-1')) fail('turning off one printer removed the others');
  else ok('printer checkboxes compare any combination side by side');
  await page.click('#commLegend input[data-id="m7"]');
  await page.click('#commUser');
  ui = await read();
  if (ui.points.some((p) => p.source === 'user-adjusted' || p.id === 's4u-user' || p.id === 'm7-user' || p.id === 'fs1-user')) fail('user-adjusted checkbox still drew those points');
  else if (!ui.points.some((p) => p.id === 's4u-factory')) fail('factory points disappeared with the user-adjusted box');
  else ok('film checkboxes hide user-adjusted points');
  await page.click('#commUser');
  await page.evaluate(() => window.__ftt.clearCommunityPreview());
  ui = await read();
  if (ui.hidden || !ui.points.some((p) => p.id === 'form-studio-1-factory')) fail('clearing the preview did not restore the seed dataset');
  else ok('preview data is not kept after the check');

  const howPage = await page.browser().newPage();
  await howPage.setViewport({ width: 1280, height: 900 });
  const howUrl = new URL('how-it-works.html', page.url()).href;
  await howPage.goto(howUrl, { waitUntil: 'networkidle0', timeout: 30000 });
  const howText = await howPage.evaluate(() => ({
    h1: document.querySelector('h1') && document.querySelector('h1').textContent,
    header: !!document.querySelector('header'),
    back: !!document.querySelector('a[href="index.html"]'),
    colors: document.querySelectorAll('.v-t0, .v-alpha, .v-ll, .v-ls, .v-tl, .v-ts, .v-f, .v-air').length,
    katex: document.querySelectorAll('.katex').length,
    imgs: [...document.querySelectorAll('figure img')].map((img) => img.getAttribute('src')),
    mathml: document.querySelectorAll('.katex-mathml, math').length,
    radical: [...document.querySelectorAll('.sqrt')].map((el) => getComputedStyle(el, '::before').content),
    raw: document.body.innerText.includes('\\frac'),
    spec: document.querySelector('img[src="how/form-studio-spectrogram.png"]') && document.querySelector('img[src="how/form-studio-spectrogram.png"]').naturalWidth,
    overflow: [...document.querySelectorAll('.formula')].map((el) => el.querySelector('.katex-display').scrollWidth - el.clientWidth),
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.innerText,
  }));
  if (howText.h1 !== 'How it works' || howText.header || !howText.back) fail('how it works chrome: ' + JSON.stringify({ h1: howText.h1, header: howText.header, back: howText.back }));
  else if (howText.colors < 12 || howText.katex < 6 || howText.raw || howText.mathml) fail('KaTeX did not render: ' + JSON.stringify({ colors: howText.colors, katex: howText.katex, raw: howText.raw, mathml: howText.mathml }));
  else if (howText.radical.length < 2 || howText.radical.some((c) => c && c !== 'none' && c !== 'normal')) fail('square roots have an extra radical: ' + JSON.stringify(howText.radical));
  else if (howText.imgs.length !== 4) fail('expected four figures, got ' + JSON.stringify(howText.imgs));
  else if (!/Why film tension matters[\s\S]*Tapping on the film/.test(howText.body) || !/best way to do it/.test(howText.body) || !/I'm just a printing hobbyist/.test(howText.body) || !/115\.4/.test(howText.body) || !/0\.189/.test(howText.body) || !/0\.455/.test(howText.body) || !/Data fit quality just tells you/.test(howText.body) || !/Tension quality is separate/.test(howText.body)) fail('how it works page is missing the worked example');
  else if (!howText.spec || howText.overflow.some((n) => n > 1) || howText.pageOverflow > 1) fail('spectrogram or equation fit: ' + JSON.stringify({ spec: howText.spec, overflow: howText.overflow, pageOverflow: howText.pageOverflow }));
  else ok('how it works page renders the Form Studio 1 walkthrough');
  await howPage.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/how_it_works.png', fullPage: true });
  const balanceImg = await howPage.$('img[src="how/form-studio-balance.svg"]');
  if (!balanceImg) fail('balance plot image is missing');
  else await balanceImg.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/how_it_works_balance_plot.png' });
  await howPage.setViewport({ width: 390, height: 844 });
  const mobileFit = await howPage.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
    return {
    overflow: [...document.querySelectorAll('.formula')].map((el) => el.querySelector('.katex-display').scrollWidth - el.clientWidth),
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  if (mobileFit.overflow.some((n) => n > 1) || mobileFit.pageOverflow > 1) fail('equations overflow on a phone: ' + JSON.stringify(mobileFit));
  await howPage.screenshot({ path: (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/how_it_works_mobile.png', fullPage: true });
  await howPage.close();
}

function fsMkdir() {
  fs.mkdirSync(process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts', { recursive: true });
}
