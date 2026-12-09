# Launch runbook — HMF Attendance on HMF's own accounts

Step-by-step list for going live once HMF IT sends what was asked for on 30 Nov 2026. Each item
unlocks a stage below; work through the stages in order, ticking boxes as you go. The detailed
commands live in the existing guides, and this runbook links to them rather than repeating them:

- `deploy/README.md`: Cloudflare + Microsoft 365 setup, staging then production
- `docs/HOSTING-M365-DOMAIN-ASSESSMENT.md`: why it is set up this way, and the domain options
- `docs/BACKUPS.md`: backups, restore drill, recovery
- `docs/DEMO-SETUP.md`: the pitch demo (deleted after launch, never copied into production)

Nothing in this runbook has been run against HMF's real accounts yet. Times are estimates.

**Standing rules for every stage**
- Never deploy, migrate live data or change DNS without Ayaan's explicit go-ahead.
- Staging first, always. Production only after staging passes stage 3's test.
- No real staff data, secrets, `.dev.vars`, backups or `first-admin.sql` in git.
- Leave allowances, leave year, holidays and working hours are **HMF's** values. Do not guess them.

---

## 0. What unlocks what

| Item from HMF IT | Unlocks | Stage |
| --- | --- | --- |
| HMF Cloudflare account (2 admins, Ayaan as member, MFA on) | Staging database and Worker | 1 |
| Microsoft 365 "Sign in with Microsoft" approval (Entra admin consent, tenant or group) | Staff sign-in with their work account | 2 |
| Staff count | Choosing Cloudflare plans (see 1.1) | 1 |
| 3–5 testers | Staging trial with real HMF accounts | 3 |
| Staff list (name, work email, office, manager) | Filling the import file | 3, 5 |
| `attendance.hmfconsultants.co.uk` DNS | Production address | 4 |
| Privacy notice sign-off | Go-live (hard gate) | 5 |
| D-U-N-S, Apple Developer, Google Play Console, Apple Business Manager, Intune yes/no | Phone apps later; **not needed for go-live** | 7 |

Also still open on Ayaan's side (`docs/TODO.md`): fresh start vs migrating old data, leave policy
values, and where backups are stored. Stage 5 cannot finish without all three.

## Before anything arrives (can be done now)

- [ ] Merge the open PRs: Excel import template, and rate limiting + React security fix. Production
      must be built from a `main` that includes the security fix.
- [ ] `npm ci && npm run build && npm run test:unit` on a clean checkout of `main`; full `npm test`
      against a local dev server (see `TESTING.md`). Re-run `npm audit` and note the result.
- [ ] Decide: **fresh start** (load staff from the import file; recommended, and the plan in
      `docs/DECISIONS.md` for the demo) or **migrate** old hosted data (needs an authorised export and a
      checked import; a separate task, see `deploy/README.md` "Moving existing data").
- [ ] Get HMF's leave and working-time values: leave year start, allowances per office, carry-forward,
      public holidays per office (UK, PK), standard hours and breaks. See `REVIEW-IMPROVEMENTS.md`.
- [ ] Agree backup storage (e.g. a restricted SharePoint/OneDrive folder) and who runs backups.
- [ ] Draft the privacy notice for HMF to sign off (what is recorded, who sees it, how long it is kept).

## 1. Cloudflare account arrives → staging (about 1 hour)

1.1 **Account check**
- [ ] Ayaan can sign in to HMF's Cloudflare account with his own login and MFA. The account is owned by a
      company email, not a personal one, with at least two admins.
- [ ] Note the **Account ID** (account home, right-hand side).
- [ ] Compare the staff count with plan limits: Cloudflare Zero Trust's free plan covered up to 50
      users when the demo was set up, and D1/Workers free plans have daily limits. Check current
      pricing in the dashboard. Over 50 staff means HMF needs a paid Zero Trust plan **before** go-live;
      ask HMF IT to approve the cost.

1.2 **Build staging** by following `deploy/README.md` "Steps (staging)" 1 and 4–7:
- [ ] `npx wrangler login` (as yourself, inside HMF's account) and `npx wrangler d1 create hmf-attendance-staging`.
- [ ] Zero Trust: pick the team name (e.g. `hmf`).
- [ ] If the account already uses rate-limit namespace IDs 2101–2103 / 3101–3103, set
      `"rateLimitNamespaceBase"` in `deploy/staging.json` and `deploy/production.json` (see `deploy/README.md`).
- [ ] Fill `deploy/staging.json` (account ID, database ID, team domain; AUD tag comes in stage 2).
      These are identifiers, not secrets, and can be committed on a branch.

Stage 1 stops here if Microsoft approval has not arrived: the generator refuses to run without the
AUD tag, so the app cannot be deployed without its sign-in gate.

## 2. Microsoft 365 approval arrives → sign-in on staging (about 30–45 minutes)

Needs someone at HMF with Entra admin rights on a call or screen share for step 2.1.

- [ ] 2.1 Zero Trust → Settings → Authentication → add **Microsoft Entra ID**. Follow Cloudflare's
      on-screen steps with the HMF Entra admin (app registration, client ID, secret, tenant ID, admin
      consent). The secret stays in Cloudflare; never paste it into the repo or chat.
- [ ] 2.2 Access → Applications → Self-hosted, domain `hmf-attendance-staging.<subdomain>.workers.dev`,
      login method **Entra ID only**, policy Allow for emails ending `@hmfconsultants.co.uk` (or the
      Entra group HMF chose). Copy the **AUD tag** into `deploy/staging.json`.
- [ ] 2.3 Build, generate, create tables, deploy (`deploy/README.md` steps 5–7):
      ```bash
      npm ci && npm run build
      node scripts/make-deploy-config.mjs staging
      npx wrangler d1 migrations apply hmf-attendance-staging --remote --config dist/server/wrangler.staging.json
      npx wrangler deploy --config dist/server/wrangler.staging.json
      ```
- [ ] 2.4 First administrator (`deploy/README.md` step 8), using Ayaan's **HMF Microsoft 365 address**.
      Store the break-glass password in HMF's password manager; delete `first-admin.sql`.
- [ ] 2.5 Smoke test: sign in with Microsoft, check in/out, sign out. A non-HMF Microsoft account
      must be refused at the Cloudflare page.

## 3. Testers and staff list arrive → staging trial (3–5 working days)

- [ ] 3.1 In the app: People → **Import employees from Excel or CSV** → download the Excel template.
      Fill it from HMF's staff list. Work emails must match each person's Microsoft 365 address exactly.
      Keep the filled file in HMF's restricted storage, never in git or email attachments.
- [ ] 3.2 On **staging**, import only the 3–5 testers and their managers (preview, then confirm).
- [ ] 3.3 Set up staging with HMF's real values from "Before anything arrives": leave year and allowances,
      office calendars (Leave → Edit office calendar), schedule templates.
- [ ] 3.4 Testers use it for a few working days: check in/out, request leave, manager approves one,
      cancel one. Collect feedback; fix blockers on a branch, tests green, redeploy staging.
- [ ] 3.5 Backup drill on staging (`docs/BACKUPS.md`):
      `npm run db:backup -- staging --out "<HMF restricted folder>"` then
      `npm run db:restore-check -- <file>.sql` must print `PASS`.
- [ ] 3.6 Do a test import of the **full** staff list on staging to catch spelling/manager problems early,
      then fix the file. (Staging is not reset; leave those records there or deactivate them.)

## 4. DNS for attendance.hmfconsultants.co.uk arrives (about 30 minutes, plus DNS wait)

Read `deploy/README.md` "Company domain" and the assessment's Step C first.

- [ ] 4.1 Find out where the `hmfconsultants.co.uk` DNS zone is today.
- [ ] 4.2 **If it is already on HMF's Cloudflare account:** nothing to change by hand; the production
      deploy attaches the custom domain and its certificate.
- [ ] 4.3 **If it is elsewhere:** do **not** move nameservers without HMF IT's written agreement. Before
      any move, export and copy every existing record (MX, SPF, DKIM, DMARC, autodiscover, the website)
      or company email breaks. Alternatives: a partial (CNAME) setup on a plan that supports it, or a
      separate domain for the app.
- [ ] 4.4 Production cannot simply skip the domain: with `"customDomain": null` the generator gives it
      no route, and the `workers.dev` address is switched off for production, so it would be unreachable.
      Going live on a `workers.dev` address instead needs a small config change and Ayaan's agreement.
      Recommended: wait for DNS.

## 5. Launch day (production) — only after Ayaan's go-ahead

Go/no-go, all must be true:
- [ ] Privacy notice signed off by HMF, and ready to send to staff.
- [ ] Staging trial passed (stage 3) and the backup drill printed `PASS`.
- [ ] Fresh start vs migrate decided; leave and working-time values confirmed in writing by HMF.
- [ ] Backup storage agreed; staff count fits the Cloudflare plan.
- [ ] Ayaan has said "go" for this production deploy.

Steps (morning, before staff are told):
1. [ ] `npx wrangler d1 create hmf-attendance-production`; fill `deploy/production.json` (same account,
       team domain; **new** Access application for `attendance.hmfconsultants.co.uk` with its own AUD tag,
       Entra ID only, same email/group policy).
2. [ ] Build from current `main`, generate, migrate the new empty database, deploy:
       ```bash
       npm ci && npm run build
       node scripts/make-deploy-config.mjs production
       npx wrangler d1 migrations apply hmf-attendance-production --remote --config dist/server/wrangler.production.json
       npx wrangler deploy --config dist/server/wrangler.production.json
       ```
3. [ ] First administrator(s) with `scripts/first-admin-sql.mjs` (`--id HMF-ADMIN-2` for a second one).
       Break-glass passwords into HMF's password manager; delete the SQL files.
4. [ ] Sign in at `https://attendance.hmfconsultants.co.uk` with Microsoft. Confirm the certificate,
       that a personal Microsoft account is refused, and that no demo text appears.
5. [ ] Enter HMF's leave year, allowances, office calendars and schedule templates.
6. [ ] Import the full staff list (preview, check counts against the staff count, confirm).
       If migrating instead, follow the separate migration plan; do not improvise it on the day.
7. [ ] First production backup and restore drill; both files go to HMF's restricted storage. Record the
       date and `PASS`.
8. [ ] Two or three testers sign in on production and check in. Manager sees them under People.
9. [ ] Send staff the address, the privacy notice and how to sign in (Microsoft work account, then
       Today → Check in). Training videos: `docs/TRAINING-VIDEOS.md`.

**Rollback** (first days): production starts empty, so a failed launch costs nothing to undo. Tell staff
to keep using the old process, disable the Access application (blocks everyone) and fix forward on
staging. Once real records exist, use `docs/BACKUPS.md` "Recover" and agree the recovery with Ayaan.

## 6. First week after go-live

- [ ] People list: watch "Not signed in with Microsoft 365 yet" fall; chase stragglers.
- [ ] Check Cloudflare Worker logs daily for errors and refused sign-ins.
- [ ] Weekly backups start (plus before every deploy and bulk import); restore drill monthly.
- [ ] Delete the pitch demo (`docs/DEMO-SETUP.md` "After the pitch"): Worker, D1 database, Access
      application, and the `CLOUDFLARE_API_TOKEN` repository secret if nothing else uses it.
- [ ] Offboarding rule for HR: disable the person in Entra **and** deactivate them in the app (sessions
      last up to 8 hours).
- [ ] Cleanup from `docs/TODO.md`: remove `sites` mode and the Sites connector scaffolding, rename the package.

## 7. Phone apps: D-U-N-S, Apple, Google, Apple Business Manager, Intune

This repository is a web app; it has **no native iPhone or Android app** today. Staff use it in the
phone's browser and can add it to the home screen (app icons are already in place). So these items do
not block go-live. They were requested so a store app can be published later under HMF's name:

- **D-U-N-S number**: Apple and Google need it to open organisation developer accounts.
- **Apple Developer (organisation) and Google Play Console (organisation)**: publishing an app as HMF.
  Ayaan should be added as a member, not the owner.
- **Apple Business Manager**: distributing a private app to HMF devices without the public App Store.
- **Intune yes/no**: if HMF manages phones with Intune, the app (or a web shortcut to the production
  address) can be pushed to staff phones. If no, staff open the link themselves.

When these arrive, record the account owners in `docs/DECISIONS.md` and add a separate plan for the
app wrapper to `docs/TODO.md`. Do not start it before the web app is live.
