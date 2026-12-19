// worker/submit-worker.js - Lightweight zero-login community submission relay for Film Tension Tuner.
// Receives validated JSON (never audio) from the static app and opens a GitHub Issue on dyad-keeb/film-tension-tuner.

const ALLOWED_ORIGINS = [
  'https://dyad-keeb.github.io',
  'http://localhost:8000',
  'http://127.0.0.1:8000',
];

function corsHeaders(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = corsHeaders(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), { status: 405, headers: { ...headers, 'Content-Type': 'application/json' } });

    const text = await request.text();
    if (text.length > 8192) {
      return new Response(JSON.stringify({ ok: false, error: 'Payload too large' }), { status: 413, headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      return new Response(JSON.stringify({ ok: false, error: 'Invalid JSON' }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    const entry = payload && payload.entry;
    if (!entry || entry.schema !== 'film-tension-community/1' || !entry.printer_name || !entry.id) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing required community schema fields' }), { status: 400, headers: { ...headers, 'Content-Type': 'application/json' } });
    }

    const repo = env.GITHUB_REPO || 'dyad-keeb/film-tension-tuner';
    const title = 'Community tension: ' + String(entry.printer_name).slice(0, 80);
    const body = typeof payload.body === 'string' && payload.body.includes('film-tension-community/1')
      ? payload.body.slice(0, 7500)
      : 'Community tension submission\n\nAudio is never uploaded or saved.\n\n```json\n' + JSON.stringify(entry, null, 2) + '\n```\n';

    const ghRes = await fetch('https://api.github.com/repos/' + repo + '/issues', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + env.GITHUB_TOKEN,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'film-tension-tuner-worker/1',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ title, body, labels: ['community-submission'] }),
    });

    if (!ghRes.ok) {
      const errText = await ghRes.text();
      return new Response(JSON.stringify({ ok: false, error: 'GitHub API error ' + ghRes.status, detail: errText.slice(0, 200) }), {
        status: 502, headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const issue = await ghRes.json();
    return new Response(JSON.stringify({ ok: true, issue_number: issue.number, issue_url: issue.html_url }), {
      status: 201, headers: { ...headers, 'Content-Type': 'application/json' },
    });
  },
};
