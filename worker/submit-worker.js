// worker/submit-worker.js - Zero-login community submission relay for Film Tension Tuner.
// Receives extracted numbers (never audio) from the static app and sends a repository_dispatch
// to dyad-keeb/film-tension-tuner. The Community data workflow validates the entry and, if it
// qualifies, adds it to community_dataset.json on main.

import * as core from '../physics_core.js';
import * as community from '../community.js';
import airTable from '../air_table.json' with { type: 'json' };

core.setAirTable(airTable);

const ALLOWED_ORIGINS = [
  'https://dyad-keeb.github.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
  'http://localhost:8765',
  'http://127.0.0.1:8765',
];

function corsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
  if (ALLOWED_ORIGINS.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(origin), 'Content-Type': 'application/json' } });
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    if (request.method === 'OPTIONS') {
      if (!ALLOWED_ORIGINS.includes(origin)) return new Response(null, { status: 403, headers: corsHeaders(origin) });
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405, origin);
    if (origin && !ALLOWED_ORIGINS.includes(origin)) return json({ ok: false, error: 'Origin not allowed' }, 403, origin);

    const text = await request.text();
    if (text.length > 8192) return json({ ok: false, error: 'Payload too large' }, 413, origin);

    let payload;
    try { payload = JSON.parse(text); } catch { return json({ ok: false, error: 'Invalid JSON' }, 400, origin); }

    const entry = payload && payload.entry;
    if (!entry || typeof entry !== 'object' || entry.schema !== community.SCHEMA) {
      return json({ ok: false, error: 'Missing required community schema fields' }, 400, origin);
    }

    let existing = [];
    try {
      const ds = await fetch('https://dyad-keeb.github.io/film-tension-tuner/community_dataset.json', { cf: { cacheTtl: 60 } });
      if (ds.ok) { const doc = await ds.json(); if (Array.isArray(doc.entries)) existing = doc.entries; }
    } catch { /* dataset unavailable: validate against an empty list */ }

    const check = community.validateSubmission(entry, existing);
    if (!check.ok) return json({ ok: false, error: 'Submission did not pass the checks', blockers: check.blockers }, 422, origin);

    const repo = env.GITHUB_REPO || 'dyad-keeb/film-tension-tuner';
    const ghRes = await fetch('https://api.github.com/repos/' + repo + '/dispatches', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'film-tension-tuner-worker/1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ event_type: 'community-submission', client_payload: { entry: check.entry } }),
    });

    if (!ghRes.ok) {
      return json({ ok: false, error: 'GitHub API error ' + ghRes.status }, 502, origin);
    }
    return json({ ok: true, entry: check.entry }, 202, origin);
  },
};
