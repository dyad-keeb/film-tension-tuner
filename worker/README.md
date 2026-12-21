# Zero-login Community Submission Worker

This tiny Cloudflare Worker lets users submit validated numeric tension measurements from the static GitHub Pages app with a single click, without needing a GitHub account.

## 3-step setup
1. Create a fine-grained GitHub Personal Access Token scoped only to `dyad-keeb/film-tension-tuner` with **Issues: Read and write** permission.
2. Deploy the Worker with Wrangler (free tier handles 100k requests/day):
   ```bash
   cd worker
   npx wrangler secret put GITHUB_TOKEN
   npx wrangler deploy
   ```
3. Paste the deployed `https://film-tension-tuner-submit.<subdomain>.workers.dev` URL into `DIRECT_SUBMIT_URL` in `community.js`.

Once deployed:
- Users click **Submit measurement** once in the app (no GitHub login or popup).
- The Worker opens a `community-submission` issue, which is automatically validated by `.github/workflows/community-data.yml`.
- Adding the `approved` label to the issue automatically appends the entry to `community_dataset.json`, pushes to `main`, closes the issue, and redeploys GitHub Pages.
