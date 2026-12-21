// Check community_dataset.json, a community-tension GitHub issue, or a repository_dispatch submission.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as core from '../physics_core.js';
import * as community from '../community.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const table = JSON.parse(fs.readFileSync(path.join(root, 'air_table.json'), 'utf8'));
core.setAirTable(table);
const dataset = JSON.parse(fs.readFileSync(path.join(root, 'community_dataset.json'), 'utf8'));

const eventName = process.env.GITHUB_EVENT_NAME || '';
let event = null;
if (process.env.GITHUB_EVENT_PATH && fs.existsSync(process.env.GITHUB_EVENT_PATH)) {
  event = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
}

let report = '';
let failed = false;
let write = false;

if (eventName === 'issues') {
  const body = event && event.issue && event.issue.body || '';
  if (!community.looksLikeSubmission(body)) process.exit(0);
  const result = community.validateSubmissionText(body, dataset.entries || []);
  report = community.formatSubmissionReport(result);
  failed = !result.ok;
  write = true;
} else if (eventName === 'repository_dispatch') {
  const payload = (event && event.client_payload) || {};
  let entry = payload.entry;
  if (typeof entry === 'string') { try { entry = JSON.parse(entry); } catch { entry = null; } }
  let result;
  if (!entry && typeof payload.body === 'string') result = community.validateSubmissionText(payload.body, dataset.entries || []);
  else if (!entry || typeof entry !== 'object') result = { ok: false, skipped: false, blockers: ['The dispatch payload has no entry.'], outlier: null, entry: null };
  else result = community.validateSubmission(entry, dataset.entries || []);
  report = community.formatSubmissionReport(result);
  failed = !result.ok;
} else if (eventName === 'pull_request' || !eventName) {
  const result = community.validateDataset(dataset);
  report = community.formatDatasetReport(result);
  failed = !result.ok;
  write = !!eventName;
} else {
  process.exit(0);
}

process.stdout.write(report);
if (write && process.env.COMMUNITY_REPORT_PATH) fs.writeFileSync(process.env.COMMUNITY_REPORT_PATH, report);
process.exit(failed ? 1 : 0);
