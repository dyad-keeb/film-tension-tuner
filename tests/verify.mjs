// Spelling, decode, upload, and chime checks for the film tension tuner.
// Usage: NODE_PATH=/tmp/ppt/node_modules node tests/verify.mjs
import { createRequire } from 'module';
import { spawnSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import * as core from '../physics_core.js';
import { decodeAudio } from '../audio_engine.js';
import { PRINTERS, TARGET_BANDS } from '../presets.js';
import { ANISO_WINDOWS, TARGET_ALPHA } from '../physics_core.js';
import { communityChecks, communityPageChecks } from './community_checks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join('/tmp', 'ftt-'));
const failures = [];
function fail(msg) { failures.push(msg); console.error('FAIL:', msg); }
function ok(msg) { console.log('OK:', msg); }

const BRITISH = `analyse analysed analysing analyser
centre centred centring centres
colour colours coloured colouring
behaviour behaviours behavioural
normalise normalised normalising normalisation
optimise optimised optimising optimisation
visualise visualised visualising visualisation
organise organised organising organisation
recognise recognised recognising
specialise specialised specialising
summarise summarised summarising
utilise utilised utilising utilisation
customise customised customising
minimise minimised minimising
maximise maximised maximising
licence licenced licencing
defence offence pretence
favour favourite favourable favoured
honour honoured honourable
labour labouring neighbour neighbourhood
vapour flavour humour rumour odour savour glamour
catalogue dialogue analogue monologue
grey artefact artefacts programme programmes
metre metres litre litres
cancelled cancelling modelling modelled
labelled labelling travelled travelling traveller
focussed focussing judgement acknowledgement
whilst amongst towards aluminium manoeuvre
jewellery mould moulding sceptical ageing
practise practised practising cheque tyre kerb plough
draught storey aeroplane enquire enquiry maths
initialise initialised initialising finalise serialise
localise localisation characterise realise realised realising
calibre fibre`.split(/\s+/);
const british = new Set(BRITISH);
const scanFiles = ['index.html', 'app.js', 'audio_engine.js', 'physics_core.js', 'presets.js', 'styles.css', 'README.md', 'community.js', 'community_dataset.json', 'how-it-works.html', 'scripts/validate_community.mjs', '.github/ISSUE_TEMPLATE/community-tension.md', '.github/workflows/community-data.yml'];

function spellcheck() {
  const word = /[A-Za-z']+/g;
  let n = 0;
  for (const fn of scanFiles) {
    const text = fs.readFileSync(path.join(root, fn), 'utf8');
    text.split(/\n/).forEach((line, i) => {
      for (const m of line.matchAll(word)) {
        const w = m[0].toLowerCase();
        if (british.has(w)) { n++; fail(`${fn}:${i + 1} British spelling "${m[0]}"`); }
      }
    });
  }
  if (n === 0) ok('no British spellings in app files or README (LICENSE left untouched)');
  const diff = spawnSync('git', ['diff', '--name-only', 'HEAD', '--', 'LICENSE'], { cwd: root, encoding: 'utf8' });
  if (diff.status !== 0 || diff.stdout.trim()) fail('LICENSE was edited: ' + diff.stdout.trim());
  else ok('LICENSE is unchanged');
}

function presetChecks() {
  if (PRINTERS.length < 40) fail('expected >= 40 expanded presets, got ' + PRINTERS.length);
  const s4u = PRINTERS.find((p) => p.id === 's4u');
  if (!s4u || s4u.Lx_mm !== 233 || s4u.Ly_mm !== 142 || s4u.wall_mm !== 45 || s4u.status !== 'validated') {
    fail('s4u measured preset mismatch: ' + JSON.stringify(s4u));
  }
  const s4u16k = PRINTERS.find((p) => p.id === 's4u16k');
  if (!s4u16k || s4u16k.Lx_mm !== 227 || s4u16k.Ly_mm !== 138 || s4u16k.status !== 'approx') {
    fail('s4u16k separate preset mismatch: ' + JSON.stringify(s4u16k));
  }
  const fs1Ref = PRINTERS.find((p) => p.id === 'form-studio-1');
  if (!fs1Ref || fs1Ref.status !== 'reference') fail('Form Studio 1 must be separated as status reference');
  const approxPrinters = PRINTERS.filter((p) => p.status === 'approx');
  if (approxPrinters.length < 38) fail('expected >= 38 approx consumer presets, got ' + approxPrinters.length);
  if (failures.length === 0) ok('expanded printer presets verified (' + PRINTERS.length + ' total; s4u measured 233x142x45; s4u16k separate; Formlabs reference-only)');

  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  if (!indexHtml.includes('Form Studio 1')) fail('Why these targets? no longer cites the Form Studio 1 reference');
  else ok('Form Studio 1 reference remains in Why these targets?');

  const appJs = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  if (!/DEFAULT_PRINTER_ID\s*=\s*\{\s*tilting:\s*'s4u',\s*nontilting:\s*'s4'\s*\}/.test(appJs)) fail('kind switch defaults changed');
  else ok('kind switch defaults are s4u and s4');
  if (TARGET_ALPHA.tilting !== 0.65 || TARGET_ALPHA.nontilting !== 0.65) fail('TARGET_ALPHA is not unified at 0.65');
  if (TARGET_BANDS.tilting.alphaNominal !== 0.65 || TARGET_BANDS.nontilting.alphaNominal !== 0.65) fail('preset nominal alpha is not 0.65');
  if (JSON.stringify(ANISO_WINDOWS.tilting.healthy) !== JSON.stringify([0.35, 0.95]) || JSON.stringify(ANISO_WINDOWS.nontilting.healthy) !== JSON.stringify([0.35, 0.95])) fail('healthy alpha windows are not unified at 0.35-0.95');
  if (ANISO_WINDOWS.tilting.flagLo !== 0.3 || ANISO_WINDOWS.tilting.flagHi !== 1.1 || ANISO_WINDOWS.nontilting.flagLo !== 0.3 || ANISO_WINDOWS.nontilting.flagHi !== 1.1) fail('alpha flag limits are not unified at 0.30-1.10');
  else ok('alpha targets are unified at nominal 0.65 with healthy window 0.35-0.95');
}

function staticSource() {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const want = 'accept="audio/*,.m4a,.mp4,.aac,.mp3,.wav,.ogg,.oga,.flac,.webm,.aif,.aiff,.caf"';
  if (!html.includes(want)) fail('file input accept attribute is not the cross-browser list');
  else ok('file input accept lists m4a and the broader audio types');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const toggle = app.slice(app.indexOf('function togglePlay'), app.indexOf('function setTab'));
  if (/\bawait\b/.test(toggle)) fail('togglePlay awaits before playback');
  else ok('togglePlay has no await');
  if (!app.includes('primeDecodeContext();')) fail('file handler does not prime the decode context');
  const primeAt = app.indexOf('primeDecodeContext();');
  const readAt = app.indexOf('f.arrayBuffer()', primeAt);
  if (!(primeAt > 0 && readAt > primeAt)) fail('decode context is not primed before reading the file');
  else ok('decode context is primed synchronously before any file await');
  const engine = fs.readFileSync(path.join(root, 'audio_engine.js'), 'utf8');
  const play = engine.slice(engine.indexOf('play() {'), engine.indexOf('stop() {'));
  if (/\bawait\b/.test(play)) fail('ToneSynth.play awaits');
  else ok('ToneSynth.play has no await before audio.play()');
  if (!engine.includes('arrayBuffer.slice(0)')) fail('decodeAudioData is not given a cloned ArrayBuffer');
  else ok('decodeAudioData receives arrayBuffer.slice(0)');
  if (!engine.includes('webkitAudioContext')) fail('webkitAudioContext is not supported');
  else ok('AudioContext and webkitAudioContext are both accepted');
  if (!engine.includes('decodeAudioData(copy, ok, bad)')) fail('legacy decodeAudioData callback signature is missing');
  else ok('decodeAudioData uses the promise API and the legacy callback signature');
  if (fs.readFileSync(path.join(root, 'LICENSE'), 'utf8').includes('analysed')) {
    // PolyForm text is kept verbatim even if it had British spelling. It does not.
  }
}

function writeWav(file, pcm, sampleRate, channels = 1) {
  const frames = pcm.length;
  const block = channels * 2;
  const dataSize = frames * block;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataSize, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * block, 28);
  buf.writeUInt16LE(block, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataSize, 40);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    const x = Math.max(-1, Math.min(1, pcm[i]));
    const s = x < 0 ? Math.round(x * 0x8000) : Math.round(x * 0x7fff);
    for (let c = 0; c < channels; c++) { buf.writeInt16LE(s, o); o += 2; }
  }
  fs.writeFileSync(file, buf);
}

function normalize(pcm, peak = 0.4) {
  let m = 0;
  for (let i = 0; i < pcm.length; i++) m = Math.max(m, Math.abs(pcm[i]));
  const s = peak / (m || 1);
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = pcm[i] * s;
  return out;
}

const PARAMS = { Lx_mm: 233, Ly_mm: 142, wall_mm: 45, thickness_mm: 0.127, rho_film: 2150, setup: 'vat_air', T0_N_per_mm: 0.52 * Math.sqrt(0.65), aniso: 0.65 };
const ANALYZE = { Lx_mm: 233, Ly_mm: 142, wall_mm: 45, thickness_mm: 0.127, rho_film: 2150, setup: 'vat_air', anisoMode: 'fit' };

function assertTension(label, r) {
  const t0 = r.T0_N_per_mm;
  const nTaps = r.detection && r.detection.nTaps;
  if (r.error) { fail(label + ' analysis error: ' + r.error); return; }
  if (!(t0 > 0.35 && t0 < 0.50)) fail(label + ' T0 ' + t0 + ' is not a valid mean tension near the 0.52 N/mm short-side nominal');
  else ok(label + ' T0 ' + t0.toFixed(3) + ' N/mm, f11 ' + (r.f11_hz || 0).toFixed(1) + ' Hz, ' + nTaps + ' taps, audio ' + (r.audio && r.audio.ok ? 'clean' : 'flagged'));
  if (!(nTaps >= 3)) fail(label + ' detected ' + nTaps + ' taps');
  if (!(r.f11_hz > 125 && r.f11_hz < 155)) fail(label + ' f11 ' + r.f11_hz);
}

async function nodeDecodeChecks(fixtures) {
  const table = JSON.parse(fs.readFileSync(path.join(root, 'air_table.json'), 'utf8'));
  core.setAirTable(table);
  for (const fx of fixtures.filter((f) => f.kind === 'wav')) {
    const raw = fs.readFileSync(fx.file);
    const copy = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    const decoded = await decodeAudio(copy, fx.name);
    if (decoded.sampleRate !== fx.sampleRate) fail(fx.name + ' decoded at ' + decoded.sampleRate + ' Hz, expected ' + fx.sampleRate);
    else ok(fx.name + ' (' + fx.mime + ') decoded by the WAV parser at ' + decoded.sampleRate + ' Hz, ' + decoded.pcm.length + ' samples');
    if (fx.channels === 2) {
      let d = 0;
      const n = Math.min(decoded.pcm.length, fx.pcm.length);
      for (let i = 0; i < n; i++) d = Math.max(d, Math.abs(decoded.pcm[i] - fx.pcm[i]));
      if (d > 2 / 32768) fail('stereo downmix diverges from mono by ' + d);
      else ok('stereo WAV downmix matches the mono recording');
    }
    assertTension(fx.name, core.analyzeRecording(decoded.pcm, decoded.sampleRate, ANALYZE));
  }
  const named = fs.readFileSync(fixtures.find((f) => f.sampleRate === 48000 && f.channels === 1 && f.kind === 'wav').file);
  const asM4aName = await decodeAudio(named.buffer.slice(named.byteOffset, named.byteOffset + named.byteLength), 'Voice Memo.m4a');
  if (asM4aName.sampleRate !== 48000) fail('a WAV renamed to .m4a was rejected or resampled');
  else ok('extension is ignored: a RIFF/WAV named .m4a still uses the WAV parser');

  let emptyMsg = '';
  try { await decodeAudio(new ArrayBuffer(0), 'empty.m4a'); }
  catch (e) { emptyMsg = e.message; }
  if (!/Could not decode "empty.m4a"/.test(emptyMsg) || !/empty or too small/i.test(emptyMsg)) fail('empty file message: ' + emptyMsg);
  else ok('empty file: ' + emptyMsg);

  const junk = new Uint8Array(32);
  junk.set([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70], 0);
  let junkMsg = '';
  try { await decodeAudio(junk.buffer, 'note.wav'); }
  catch (e) { junkMsg = e.message; }
  if (!/Could not decode "note.wav"/.test(junkMsg)) fail('unsupported file message: ' + junkMsg);
  else if (/mime|extension|rejected/i.test(junkMsg)) fail('unsupported file was rejected by type: ' + junkMsg);
  else ok('non-audio named .wav: ' + junkMsg);
}

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg failed: ' + (r.stderr || r.stdout));
}

function makeFixtures() {
  const table = JSON.parse(fs.readFileSync(path.join(root, 'air_table.json'), 'utf8'));
  core.setAirTable(table);
  const modes = core.predictModes(PARAMS);
  const fixtures = [];
  for (const sr of [24000, 44100, 48000]) {
    const pcm = normalize(core.synthTaps(modes, {
      sampleRate: sr, tapTimes: [0.8, 2.0, 3.2, 4.4, 5.6, 6.8, 8.0, 9.2, 10.4], duration: 12, Q: 90, noise: 2e-5, seed: 3,
    }));
    const wav = path.join(tmp, 'taps-' + sr + '.wav');
    writeWav(wav, pcm, sr, 1);
    fixtures.push({ kind: 'wav', file: wav, name: 'taps-' + sr + '.wav', sampleRate: sr, channels: 1, pcm, mime: '' });
    const m4a = path.join(tmp, 'memo-' + sr + '.m4a');
    ffmpeg(['-i', wav, '-c:a', 'aac', '-b:a', '192k', '-ar', String(sr), '-ac', '1', '-movflags', '+faststart', m4a]);
    const probe = spawnSync('ffprobe', ['-hide_banner', '-show_streams', '-of', 'json', m4a], { encoding: 'utf8' });
    const stream = JSON.parse(probe.stdout).streams[0];
    if (stream.codec_name !== 'aac') fail(m4a + ' codec is ' + stream.codec_name);
    fixtures.push({ kind: 'm4a', file: m4a, name: 'Voice Memo ' + (sr / 1000) + 'kHz.m4a', sampleRate: sr, channels: 1, mime: '', codec: stream.codec_name, rate: +stream.sample_rate });
    ok('fixture ' + sr + ' Hz mono WAV and AAC/M4A (' + stream.codec_name + ' ' + stream.sample_rate + ' Hz)');
  }
  const mono = fixtures.find((f) => f.kind === 'wav' && f.sampleRate === 48000);
  const stereo = path.join(tmp, 'taps-48000-stereo.wav');
  writeWav(stereo, mono.pcm, 48000, 2);
  fixtures.push({ kind: 'wav', file: stereo, name: 'taps-stereo.wav', sampleRate: 48000, channels: 2, pcm: mono.pcm, mime: 'audio/wav' });
  const stereoM4a = path.join(tmp, 'memo-stereo.m4a');
  ffmpeg(['-i', stereo, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', stereoM4a]);
  fixtures.push({ kind: 'm4a', file: stereoM4a, name: 'Voice Memo stereo.m4a', sampleRate: 48000, channels: 2, mime: 'video/mp4' });
  ok('fixture stereo WAV and stereo AAC/M4A (video/mp4 type)');
  return fixtures;
}

function serve() {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.svg': 'image/svg+xml', '.png': 'image/png' };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const url = decodeURIComponent(req.url.split('?')[0]);
      const rel = url === '/' ? 'index.html' : url.replace(/^\/+/, '');
      const file = path.join(root, rel);
      if (!file.startsWith(root)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('missing'); return; }
        res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function track(page, bucket) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') bucket.console.push(msg.text());
  });
  page.on('pageerror', (err) => bucket.page.push(String(err && err.stack || err)));
  return page.evaluateOnNewDocument(() => {
    window.__rejects = [];
    window.addEventListener('unhandledrejection', (e) => {
      const reason = e.reason;
      window.__rejects.push(reason && (reason.stack || reason.message) || String(reason));
    });
  });
}

async function upload(page, fx) {
  const b64 = fs.readFileSync(fx.file).toString('base64');
  await page.evaluate((payload, name, type) => {
    const bin = atob(payload);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const file = new File([arr], name, { type });
    const input = document.getElementById('fileIn');
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, b64, fx.name, fx.mime);
}

async function waitAnalysis(page) {
  await page.waitForFunction(() => {
    const status = document.getElementById('status');
    const text = status.textContent || '';
    if (status.className.includes('err')) return text;
    const t = document.getElementById('rT0').textContent || '';
    return /\d/.test(t) && /analyzed in/.test(text) ? text : false;
  }, { timeout: 30000 });
  return page.evaluate(() => ({
    t0: document.getElementById('rT0').textContent,
    f11: document.getElementById('rF11').textContent,
    alpha: document.getElementById('rAn').textContent,
    quality: document.getElementById('rQ').textContent,
    status: document.getElementById('status').textContent,
    err: document.getElementById('status').className.includes('err'),
    issue: document.getElementById('audioIssue').hidden ? '' : document.getElementById('audioIssue').textContent,
  }));
}

function assertReadout(label, info) {
  if (info.err) { fail(label + ' status error: ' + info.status); return; }
  const t0 = parseFloat(info.t0);
  const f11 = parseFloat(info.f11);
  if (!/N\/mm/.test(info.t0) || !(t0 > 0.40 && t0 < 0.70)) fail(label + ' readout "' + info.t0 + '" is not a valid tension');
  else ok(label + ' readout ' + info.t0 + ', f11 ' + info.f11 + ', alpha ' + info.alpha + ', ' + info.quality);
  if (!(f11 > 125 && f11 < 155)) fail(label + ' f11 readout ' + info.f11);
  const taps = +(info.status.match(/(\d+) taps/) || [])[1];
  if (!(taps >= 3)) fail(label + ' status did not report enough taps: ' + info.status);
  if (/analysed|analysing|analyse/i.test(info.status)) fail(label + ' status still uses British spelling: ' + info.status);
  if (info.issue) fail(label + ' audio issue: ' + info.issue);
}

async function browserChecks(fixtures) {
  const require = createRequire('/tmp/ppt/package.json');
  const puppeteer = require('puppeteer-core');
  const srv = await serve();
  const port = srv.address().port;
  const url = 'http://127.0.0.1:' + port + '/';
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const page = await browser.newPage();
    const bucket = { console: [], page: [] };
    await track(page, bucket);
    await page.setViewport({ width: 1280, height: 900 });
    await page.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
    await page.waitForSelector('body[data-ready="1"]');
    const accept = await page.$eval('#fileIn', (el) => el.getAttribute('accept'));
    if (accept !== 'audio/*,.m4a,.mp4,.aac,.mp3,.wav,.ogg,.oga,.flac,.webm,.aif,.aiff,.caf') fail('DOM accept is ' + accept);
    else ok('DOM accept attribute matches');

    const presetUi = await page.evaluate(() => {
      const sel = document.getElementById('printerSel');
      const kind = document.getElementById('inKind');
      const read = () => ({
        printer: sel.value,
        name: sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : '',
        kind: kind.value,
        badge: document.getElementById('kindBadge').textContent,
        lx: document.getElementById('inLx').value,
        ly: document.getElementById('inLy').value,
        wall: document.getElementById('inWall').value,
        lo: document.getElementById('inLo').value,
        hi: document.getElementById('inHi').value,
        provenance: document.getElementById('provenance').textContent,
      });
      const initial = read();
      const ids = [...sel.options].map((o) => o.value);
      kind.value = 'nontilting';
      kind.dispatchEvent(new Event('change', { bubbles: true }));
      const nontilt = read();
      kind.value = 'tilting';
      kind.dispatchEvent(new Event('change', { bubbles: true }));
      const tilt = read();
      sel.value = 'm7';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      const m7 = read();
      sel.value = 's4u';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return { initial, ids, nontilt, tilt, m7, back: read() };
    });
    if (presetUi.initial.printer !== 's4u' || presetUi.initial.lx !== '233' || presetUi.initial.ly !== '142' || presetUi.initial.wall !== '45') fail('default printer is ' + JSON.stringify(presetUi.initial));
    else ok('page opens on Saturn 4 Ultra 12K (s4u), 233 x 142 mm, 45 mm walls');
    if (presetUi.ids.length < 40 || !presetUi.ids.includes('s4u') || !presetUi.ids.includes('s4u16k') || !presetUi.ids.includes('form-studio-1') || !presetUi.ids.includes('custom')) fail('printer menu ids: ' + presetUi.ids.join(','));
    else ok('printer menu lists ' + presetUi.ids.length + ' expanded presets including s4u16k, Formlabs reference, and custom');
    if (presetUi.nontilt.printer !== 's4' || presetUi.nontilt.kind !== 'nontilting' || presetUi.nontilt.badge !== 'Non-tilting vat' || presetUi.nontilt.lx !== '234' || presetUi.nontilt.lo !== '0.17') fail('non-tilting switch: ' + JSON.stringify(presetUi.nontilt));
    else ok('switching to a non-tilting vat selects Saturn 4 (s4), 234 x 143 mm');
    if (/Edited by you/.test(presetUi.nontilt.provenance)) fail('kind switch marked the new preset as edited');
    if (presetUi.tilt.printer !== 's4u' || presetUi.tilt.kind !== 'tilting' || presetUi.tilt.badge !== 'Tilting vat' || presetUi.tilt.lo !== '0.4' || presetUi.tilt.hi !== '0.65') fail('tilting switch: ' + JSON.stringify(presetUi.tilt));
    else ok('switching back to a tilting vat selects Saturn 4 Ultra 12K (s4u)');
    if (presetUi.m7.printer !== 'm7' || presetUi.m7.kind !== 'nontilting' || presetUi.m7.lx !== '238' || presetUi.m7.ly !== '146' || presetUi.m7.wall !== '45') fail('m7 preset: ' + JSON.stringify(presetUi.m7));
    else ok('Anycubic M7 / M7 Pro selects 238 x 146 mm, 45 mm walls, non-tilting');
    if (presetUi.back.printer !== 's4u') fail('could not return to s4u before analysis');

    await communityPageChecks(page, { fail, ok, root });

    const junk = path.join(tmp, 'note.m4a');
    fs.writeFileSync(junk, 'this is not audio');
    const before = bucket.console.length + bucket.page.length;
    await upload(page, { file: junk, name: 'note.m4a', mime: '' });
    await page.waitForFunction(() => document.getElementById('status').className.includes('err'), { timeout: 10000 });
    const bad = await page.evaluate(() => ({
      status: document.getElementById('status').textContent,
      t0: document.getElementById('rT0').textContent,
      rejects: window.__rejects.slice(),
    }));
    if (!/Could not decode "note\.m4a"/.test(bad.status)) fail('bad m4a status: ' + bad.status);
    else ok('unsupported m4a with an empty MIME type: ' + bad.status);
    if (bad.t0 !== '-') fail('failed decode changed the tension readout to ' + bad.t0);
    if (bad.rejects.length) fail('unsupported file caused unhandled rejections: ' + bad.rejects.join(' | '));
    const leaked = bucket.console.slice(before).concat(bucket.page.slice(before));
    if (leaked.length) ok('browser logged during the expected decode failure (not an app throw): ' + leaked.join(' | '));

    const shots = [];
    for (const fx of fixtures) {
      const mark = bucket.console.length + bucket.page.length;
      await upload(page, fx);
      const info = await waitAnalysis(page);
      assertReadout(fx.kind + ' ' + fx.name + ' type=' + JSON.stringify(fx.mime), info);
      const fresh = bucket.console.slice(mark).concat(bucket.page.slice(mark));
      const rejects = await page.evaluate(() => window.__rejects.slice());
      if (fresh.length) fail(fx.name + ' console errors: ' + fresh.join(' | '));
      if (rejects.length) fail(fx.name + ' unhandled rejections: ' + rejects.join(' | '));
      if (fx.kind === 'wav' && fx.sampleRate === 48000 && fx.channels === 1) {
        const shot = (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/wav_upload_tension_readout.png';
        await page.screenshot({ path: shot, fullPage: true });
        shots.push(shot);
        const qualities = await page.evaluate(() => ({
          fit: document.getElementById('rQ').textContent,
          tension: document.getElementById('rTQ').textContent,
        }));
        if (qualities.fit !== 'Excellent') fail('clean recording data fit quality is ' + qualities.fit + ', expected Excellent');
        else ok('clean recording data fit quality is Excellent');
        if (qualities.tension !== 'On target') fail('clean recording tension quality is ' + qualities.tension + ', expected On target');
        else ok('clean recording tension quality is On target');
        await page.select('#subSource', 'user-adjusted');
        const gate = await page.evaluate(() => window.__ftt.submission);
        if (!gate || !gate.ok) fail('clean recording was not eligible to submit: ' + JSON.stringify(gate && gate.blockers));
        else ok('clean recording passes the submission gate');
        if (gate && gate.entry && /audio|wav|pcm/i.test(JSON.stringify(gate.entry))) fail('submission payload looks like it includes audio');
        else ok('submission payload is numeric tension data');
      }
      if (fx.kind === 'm4a' && fx.sampleRate === 48000 && fx.channels === 1) {
        const shot = (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/m4a_upload_tension_readout.png';
        await page.screenshot({ path: shot });
        shots.push(shot);
      }
    }

    const chime = await browser.newPage();
    const chimeErr = { console: [], page: [] };
    await track(chime, chimeErr);
    await chime.setViewport({ width: 1280, height: 900 });
    await chime.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
    await chime.waitForSelector('body[data-ready="1"]');
    await chime.click('#tabMatch');
    await chime.waitForSelector('#playBtn', { visible: true });
    await chime.evaluate(() => {
      window.__created = 0; window.__revoked = 0; window.__plays = []; window.__clickDepth = 0;
      const create = URL.createObjectURL, revoke = URL.revokeObjectURL;
      URL.createObjectURL = function (b) { window.__created++; return create.call(URL, b); };
      URL.revokeObjectURL = function (u) { window.__revoked++; return revoke.call(URL, u); };
      const play = HTMLAudioElement.prototype.play;
      HTMLAudioElement.prototype.play = function () {
        window.__plays.push(window.__clickDepth > 0);
        return play.apply(this, arguments);
      };
      for (const id of ['playBtn', 'styleDrone', 'styleTap']) {
        const el = document.getElementById(id);
        const fn = el.onclick;
        el.onclick = function (ev) {
          window.__clickDepth++;
          try { return fn.call(this, ev); }
          finally { window.__clickDepth--; }
        };
      }
    });
    await chime.click('#playBtn');
    const started = await chime.evaluate(() => ({
      plays: window.__plays.slice(),
      text: document.getElementById('playBtn').textContent,
      audios: document.querySelectorAll('audio').length,
      src: (document.querySelector('audio') || {}).src || '',
      loop: document.querySelector('audio') ? document.querySelector('audio').loop : false,
      created: window.__created,
      revoked: window.__revoked,
    }));
    if (!(started.plays.length === 1 && started.plays[0] === true)) fail('play() was not called synchronously inside the click: ' + JSON.stringify(started.plays));
    else ok('Play target chime called audio.play() synchronously inside the click');
    if (started.text !== 'Stop chime') fail('button text is "' + started.text + '"');
    if (started.audios !== 1) fail('expected one audio element, found ' + started.audios);
    if (!String(started.src).startsWith('blob:')) fail('chime src is not a blob URL: ' + started.src);
    if (!started.loop) fail('chime is not looping');
    await chime.waitForFunction(() => {
      const a = document.querySelector('audio');
      return a && !a.paused && a.currentTime > 0.05 && a.readyState >= 2;
    }, { timeout: 5000 });
    const tone = await chime.evaluate(async () => {
      const a = document.querySelector('audio');
      const buf = await (await fetch(a.src)).arrayBuffer();
      const dv = new DataView(buf);
      const tag = (o) => String.fromCharCode(dv.getUint8(o), dv.getUint8(o + 1), dv.getUint8(o + 2), dv.getUint8(o + 3));
      const sr = dv.getUint32(24, true);
      const n = dv.getUint32(40, true) / 2;
      const pcm = new Float32Array(n);
      for (let i = 0; i < n; i++) pcm[i] = dv.getInt16(44 + i * 2, true) / 32768;
      let e = 0;
      for (let i = 0; i < n; i++) e += pcm[i] * pcm[i];
      const f11 = parseFloat(document.getElementById('tf11').textContent);
      const goertz = (freq) => {
        const k = Math.round(freq * n / sr);
        const w = 2 * Math.PI * k / n;
        const coeff = 2 * Math.cos(w);
        let s1 = 0, s2 = 0;
        for (let i = 0; i < n; i++) { const s0 = pcm[i] + coeff * s1 - s2; s2 = s1; s1 = s0; }
        return s1 * s1 + s2 * s2 - coeff * s1 * s2;
      };
      return { tag: tag(0) + tag(8), sr, dur: n / sr, rms: Math.sqrt(e / n), f11, at: goertz(f11), far: goertz(60), paused: a.paused, time: a.currentTime };
    });
    if (tone.tag !== 'RIFFWAVE') fail('chime blob is not a WAV: ' + tone.tag);
    if (Math.abs(tone.dur - 1.1) > 0.02) fail('tap chime duration ' + tone.dur + ' s is not the 1.1 s strike loop');
    if (!(tone.rms > 0.02)) fail('chime PCM is silent, rms ' + tone.rms);
    if (!(tone.at > tone.far * 5)) fail('chime energy at ' + tone.f11 + ' Hz is not above the background (' + tone.at + ' vs ' + tone.far + ')');
    else ok('tap chime is a ' + tone.dur.toFixed(3) + ' s WAV loop, rms ' + tone.rms.toFixed(3) + ', strong at ' + tone.f11 + ' Hz, currentTime ' + tone.time.toFixed(3));
    const shot = (process.env.ARTIFACTS_DIR || '/tmp/ftt-artifacts') + '/match_tab_chime_playing.png';
    await chime.screenshot({ path: shot });

    await chime.click('#styleDrone');
    const drone = await chime.evaluate(() => ({
      plays: window.__plays.slice(),
      text: document.getElementById('playBtn').textContent,
      audios: document.querySelectorAll('audio').length,
    }));
    if (drone.plays.length !== 2 || drone.plays[1] !== true) fail('drone restyle did not call play() inside the click: ' + JSON.stringify(drone.plays));
    else ok('switching to the continuous drone replayed synchronously on the same audio element');
    if (drone.audios !== 1) fail('drone created an extra audio element');
    await chime.waitForFunction(() => {
      const a = document.querySelector('audio');
      return a && !a.paused && a.readyState >= 2 && Math.abs(a.duration - 1.1) > 0.05;
    }, { timeout: 5000 });

    await chime.click('#playBtn');
    const stopped = await chime.evaluate(() => {
      const a = document.querySelector('audio');
      return {
        text: document.getElementById('playBtn').textContent,
        paused: !a || a.paused,
        created: window.__created,
        revoked: window.__revoked,
        rejects: window.__rejects.slice(),
      };
    });
    if (stopped.text !== 'Play target chime') fail('stop left the button as "' + stopped.text + '"');
    if (!stopped.paused) fail('audio element kept playing after stop');
    if (stopped.created !== stopped.revoked) fail('blob URL leak: created ' + stopped.created + ', revoked ' + stopped.revoked);
    else ok('stop paused playback and revoked every blob URL (' + stopped.revoked + ')');
    if (stopped.rejects.length) fail('chime unhandled rejections: ' + stopped.rejects.join(' | '));
    if (chimeErr.console.length || chimeErr.page.length) fail('chime console errors: ' + chimeErr.console.concat(chimeErr.page).join(' | '));
    else ok('chime playback produced zero console errors and zero unhandled rejections');

    await chime.click('#playBtn');
    const replay = await chime.evaluate(() => ({ during: window.__plays[window.__plays.length - 1], n: window.__plays.length, audios: document.querySelectorAll('audio').length }));
    if (!replay.during || replay.n !== 3) fail('instant replay did not call play() synchronously: ' + JSON.stringify(replay));
    else ok('instant replay calls play() synchronously and reuses the one audio element');
    await chime.click('#playBtn');
    const end = await chime.evaluate(() => ({ created: window.__created, revoked: window.__revoked, audios: document.querySelectorAll('audio').length }));
    if (end.created !== end.revoked || end.audios !== 1) fail('after replay/stop: ' + JSON.stringify(end));
    else ok('replay and stop still balance blob URLs on a single audio element');
  } finally {
    await browser.close();
    await new Promise((resolve) => srv.close(resolve));
  }
}

spellcheck();
presetChecks();
staticSource();
await communityChecks({ fail, ok, root, core });
const fixtures = makeFixtures();
await nodeDecodeChecks(fixtures);
await browserChecks(fixtures);
console.log(failures.length ? '\n' + failures.length + ' failure(s)' : '\nAll checks passed');
if (failures.length) process.exit(1);
