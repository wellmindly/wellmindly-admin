# WellMindly Admin Console

Admin console for admin.wellmindly.com: student registry, counselor vetting, moderation, inboxes, feedback analytics and access control.
Vanilla JavaScript on Vite, with Chart.js. It talks to the `wellmindly-backend` API.

## Run locally

```bash
npm ci
cp .env.example .env   # optional
npm run dev            # http://localhost:5177
npm run build          # output in dist/
```

The backend runs on http://localhost:5000 by default; set `VITE_API_URL` to change it. Use test data only, never production credentials.

## Deploy

A push to `main` builds the app and publishes it to S3 and CloudFront through GitHub Actions. See `CLAUDE.md` for details.
