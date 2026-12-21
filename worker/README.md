# Zero-login Community Submission Worker

This small Cloudflare Worker lets visitors submit extracted tension numbers from the static GitHub Pages app with one click, without a GitHub account. Audio is never sent.

## Setup
1. Create a fine-grained GitHub personal access token scoped only to `dyad-keeb/film-tension-tuner` with **Contents: Read and write**. That permission is what lets the token create a repository dispatch.
2. Deploy the Worker with Wrangler (the free tier handles 100k requests/day):
   ```bash
   cd worker
   npx wrangler secret put GITHUB_TOKEN
   npx wrangler deploy
   ```
3. Paste the deployed `https://film-tension-tuner-submit.<subdomain>.workers.dev` URL into `DIRECT_SUBMIT_URL` in `community.js`.

Once deployed:
- **Submit measurement** sends the extracted numbers to the Worker. No other page opens.
- The Worker checks the entry, then sends a `community-submission` repository dispatch.
- `.github/workflows/community-data.yml` checks it again. If it qualifies, the entry is added to `community_dataset.json` on `main` with no manual label, and GitHub Pages redeploys.
- The app shows the new point on Community Data right away, before Pages rebuilds.

Until the Worker URL is set, **Submit measurement** falls back to opening a prefilled GitHub issue. A qualifying issue is also added automatically when it is opened.
