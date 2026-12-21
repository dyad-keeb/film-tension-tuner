// Append a validated community submission into community_dataset.json.
// Reads a GitHub issue body, or client_payload.entry from a repository_dispatch.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import * as core from '../physics_core.js';
import * as community from '../community.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const table = JSON.parse(fs.readFileSync(path.join(root, 'air_table.json'), 'utf8'));
core.setAirTable(table);
const dsPath = path.join(root, 'community_dataset.json');
const dataset = JSON.parse(fs.readFileSync(dsPath, 'utf8'));

const eventPath = process.env.GITHUB_EVENT_PATH;
if (!eventPath || !fs.existsSync(eventPath)) {
  console.error('Missing GITHUB_EVENT_PATH');
  process.exit(1);
}
const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
const eventName = process.env.GITHUB_EVENT_NAME || (event.client_payload ? 'repository_dispatch' : 'issues');
const out = (line) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, line + '\n'); };

let result;
if (eventName === 'repository_dispatch') {
  const payload = event.client_payload || {};
  let entry = payload.entry;
  if (typeof entry === 'string') { try { entry = JSON.parse(entry); } catch { entry = null; } }
  if (!entry && typeof payload.body === 'string') {
    result = community.validateSubmissionText(payload.body, dataset.entries || []);
  } else if (!entry || typeof entry !== 'object') {
    console.error('Dispatch payload has no entry.');
    process.exit(1);
  } else {
    result = community.validateSubmission(entry, dataset.entries || []);
  }
} else {
  const body = event?.issue?.body || '';
  if (!community.looksLikeSubmission(body)) {
    console.log('Issue does not look like a community submission; skipping.');
    out('community=false');
    process.exit(0);
  }
  result = community.validateSubmissionText(body, dataset.entries || []);
}
out('community=true');

if (!result.ok || !result.entry) {
  console.error('Submission failed validation:\n' + (result.blockers || []).join('\n'));
  process.exit(1);
}

const entry = result.entry;
if ((dataset.entries || []).some((e) => e && e.id === entry.id)) {
  console.log('Entry ' + entry.id + ' already exists in community_dataset.json; skipping.');
  process.exit(0);
}

dataset.entries.push(entry);
const fullCheck = community.validateDataset(dataset);
if (!fullCheck.ok) {
  console.error('Updated dataset failed validation:\n' + community.formatProblemList(fullCheck.problems));
  process.exit(1);
}

fs.writeFileSync(dsPath, JSON.stringify(dataset, null, 2) + '\n');
console.log('Appended ' + entry.id + ' (' + entry.printer_name + ', ' + entry.film_cycles + ' cycles) to community_dataset.json');
