# CLAUDE.md - WellMindly Admin Console

Super-admin command center for admin.wellmindly.com: student registry, counselor vetting and directory, master calendar,
TalkMindly moderation, partnership and contact inboxes, feedback analytics, access control (university domains / bypass emails), policy guide.
Cross-repo rules: `../wellmindly-workspace/CLAUDE.md` (branch + draft PR, never push to `main`, test DB and dummy keys only).
This console shows individual student records to admins. Treat every change with that in mind.

## Stack
Vite 8, vanilla JavaScript (ES modules, no framework, no TypeScript), Chart.js 4.6.1 (npm, all registerables bundled), boxicons 2.1.4 (npm, CSS font),
Google Fonts (Inter, Outfit) loaded from fonts.googleapis.com. No lint, no typecheck. Browser tests live in `e2e-ci/` (Playwright, API mocked, never touches a backend): `npm run build` then `npm run e2e:ci`.

## Commands
```bash
npm ci
cp .env.example .env        # optional
npm run dev                 # http://localhost:5177 (strictPort)
npm run build               # vite build -> dist/
npm run preview
```
`npm run deploy` / `predeploy` (gh-pages) are obsolete: production deploys through GitHub Actions to S3. Do not run them.

## Structure
- `index.html` (~2300 lines): the whole UI. Login screen, sidebar, 13 `#tab-*` panes (overview, students, quizzes, moderation, counselors, counselor-mgmt, master-calendar, dual-feedback, university, contacts, feedback, access-control, policies) and all static modals (`#modal-*`, `.modal-wrapper`). Handlers are inline `onclick="..."`, so a strict CSP is not possible until they are removed.
- `src/main.js` (~6300 lines): everything else. `state` object; `switchTab(name)` (also `window.switchTab`); `apiRequest / apiFetch / apiPost / apiAction` (bearer token, base `VITE_API_URL`); Chart.js charts (call `destroyAllCharts` before redraw); `downloadCSV` (neutralises leading `= + - @`); `showToast`, `showAppDialog`/`confirmDialog` (use these, never `alert`/`confirm`); `escapeHtml`.
- `src/analytics.js`: consent-gated GA only. Clarity is deliberately disabled here (student records). Event/param allow-lists are enforced.
- `src/style.css` holds all styles (linked from `index.html`). `src/counter.js` and `src/assets/*` are Vite-template leftovers (unused).
- The Policy Guide tab (`#tab-policies`) lists every policy and consent shown to users, with links to the live text. Each claim was checked against the code; when a policy, consent screen or rule changes in another repo, update its card and the "Checked against the apps" date.

## Rules for editing main.js
- Any server-supplied value that goes into an `innerHTML` template must go through `escapeHtml()`. For values passed as JS arguments inside `onclick="..."`, use `jsArg(v)` (`escapeHtml(JSON.stringify(v))`); never `'${escapeHtml(v)}'`, which the browser decodes back to a quote. Ids in API paths go through `encodeURIComponent`. Prefer `textContent` for modals and toasts.
- Public forms (`/contacts/university`, `/contacts/general`) accept raw HTML in name/message fields, so those fields are attacker-controlled when rendered here.
- Static modals in `index.html` (`.modal-wrapper`) get dialog role, focus in, Tab trap, Escape and focus return from `setupStaticModals()`; give a new one a `.btn-close-modal` or a `data-modal-cancel` button so Escape works.
- Destructive actions must call `confirmDialog` first (remove domain, delete room, delete session, suspend counselor are examples).

## Deploy
`.github/workflows/deploy.yml`: push to `main` (or manual dispatch) -> Node 20, `npm ci`, `npm run build` (`VITE_API_URL` from repo secrets), `aws s3 sync` to the `admin.wellmindly.com` bucket
(hashed `assets/` immutable for a year, HTML `no-cache`, `--delete` for the rest), then CloudFront invalidation `/*` on distribution `E1YFNU7AHBWIMY`.
It deploys via GitHub OIDC role `wellmindly-deploy-admin` (`arn:aws:iam::483591406664:role/wellmindly-deploy-admin`, region ap-south-1); the role trusts only this repo's `main` branch and can touch only that bucket and distribution, so the bucket and distribution id are hardcoded in the workflow. Infra lives in `wellmindly-infra` (`terraform/deploy_roles.tf`).
A merge to `main` is a production deploy; there is no PR check workflow, so run `npm run build` yourself.

## Env vars
`VITE_API_URL` (falls back to localhost:5000 in dev, `https://api.wellmindly.com/api` in a production build), `VITE_GA_MEASUREMENT_ID`. `VITE_CLARITY_PROJECT_ID` must stay empty here.

## Gotchas
- Auth: password login to `/auth/login` with role ADMIN; JWT (7 days) in `localStorage['admin_token']`; role checked client-side from the token payload (ADMIN, SUPER_ADMIN). Any 401 from `apiRequest` signs out and shows "Your session expired, please sign in again." on the login screen; a 403 stays an error toast.
- Shared admin state lives on the server (`/api/admin/shared`, backend PR #73): partnership stages and notes (`contact-status` / `contact-notes`, kind `university`), general-inquiry status (kind `general`) and the TalkMindly moderation log (`GET /moderation-log`, newest first, paged with `before`). Every admin sees the same data; notes show author and time. The log is written by the server when a post is resolved or escalated, is append-only (no clear button), and shows only `hasNote` ("Note recorded"), never note or post text. Status saves send `expectedUpdatedAt`; a `409 STALE_STATUS` means another admin changed it first: the console reloads, shows a toast and does not overwrite. Counselor stages are derived by the server (`GET /contacts/counselor`), not stored by the console.
- Old `localStorage` keys (`wellmindly_university_stages`, `wellmindly_university_notes`, `wellmindly_general_contact_status`, `wellmindly_counselor_stages`, `wellmindly_moderation_audit_log`) are uploaded once after sign-in to `POST /admin/shared/import` (without post excerpts or log notes); success sets `wellmindly_shared_imported_v1` and the keys are no longer read. They are kept, not deleted, as a rollback backup for one release; remove them in a later release. If any `/admin/shared` route answers 404 (older backend), the console falls back to those keys and shows "Saved only in this browser" on the University, Contacts and Moderation tabs. In e2e tests, mock every `/admin/shared` call a test triggers (including the overview's `contact-status`), or the unmocked 404 switches the page to that fallback.
- The "Counselor" and "Crisis" escalation buttons call `POST /admin/talk/:id/escalate`, which records the escalation on the server, adds a moderation log entry and emails `CONTACT_NOTIFY_TO` (post id only, no text or author).
- Master calendar falls back to a guessed Jitsi room when a session has no `meetingLink`; real links come from the backend.
- Seed/demo data (counselor bios) contains words that are banned in product copy (journey, wellness, mental health, resilience, transform, empower). Do not add more in UI strings. Do not claim FERPA or HIPAA compliance anywhere without owner confirmation.
- Port 5177 is fixed; the backend allows `https://*.wellmindly.com` and `http://localhost:<any>` origins only (use `localhost`, not `127.0.0.1`, or CORS fails).
