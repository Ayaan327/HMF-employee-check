# Security review — 2026-11-25

Scope: the deployed demo (Cloudflare Worker + D1 + Access one-time PIN) and the app code.
Automated coverage: `scripts/test-security.mjs` (integration), `scripts/test-identity.mjs` (unit),
plus the existing portal / roles / hours / leave suites.

## How someone could try to get in, and what stops them

| Attempt | Result |
| --- | --- |
| Guess the 6-digit email code | Handled by Cloudflare Access: codes are single-use and short-lived, and attempts are limited by Cloudflare. The app never sees or checks codes. |
| Use an email that is not on the list | Access only admits emails in the policy. Even if admitted, the app refuses anyone whose verified email does not match an active employee record. |
| Send fake identity headers from the browser | Ignored. In `cloudflare-access` mode only a cryptographically verified Access token (signature, audience, issuer, expiry) counts. Tested. |
| Reach the Worker another way (other hostname, preview URL) | No valid Access token → every page and API request is refused. Preview URLs are now switched off in the deploy config as well. |
| Steal or copy someone's session cookie | Cookies are HttpOnly, SameSite=Strict, Secure, hashed in the database, expire after 8 hours and are tied to the Access identity that created them, so a copied cookie does not work for anyone else. Tested. |
| Password guessing | Demo staff have no password at all. Password sign-in is limited to system admins (`HMF_PASSWORD_LOGIN=system-admins`), the admin also has none, and attempts are rate-limited. |
| Make a signed-in user act from another website (CSRF) | POSTs require the app's own Origin and JSON; cookies are SameSite=Strict. Tested. |
| Load the app inside another site to trick clicks (clickjacking) | **Fixed today:** `X-Frame-Options: DENY` and CSP `frame-ancestors 'none'` on every response. |
| Read or change other people's records | Server-side role and scope checks on every route (employee: self; manager: direct reports; HR: own office; admin: all). Tested. |
| Inject SQL or scripts | All database queries use bound parameters; React escapes output; no raw HTML; CSV exports neutralise spreadsheet formulas. |
| Oversized or malformed requests | Size limits (4–20 KB) and JSON validation; rejected with 413/400. Tested. |

## Fixed today
- Security headers on all responses: anti-framing, `nosniff`, `Referrer-Policy`, `Permissions-Policy`,
  `Cross-Origin-Opener-Policy`, and HSTS over HTTPS (`worker/index.ts`).
- Cloudflare preview URLs disabled for deployments (`scripts/make-deploy-config.mjs`).
- Leave on days with recorded working time is refused when requested, and approvers get a clear
  explanation instead of a generic conflict error (`app/api/leave/route.ts`).
- App icons added (browser tab and phone home screen; previously 404s in the logs).

## Dependencies (`npm audit`)
Re-checked 2026-12-07 and upgraded: React 19.3.1 / react-server-dom-webpack 19.3.1 (critical React
Server Components advisory, this one does reach the Worker), vinext 1.4.8, Next.js 16.5.1, Vite 8.4.1,
@cloudflare/vite-plugin 1.72.1, Wrangler 4.171.1, zod 4 (not imported by the app) and `npm audit fix`
for transitive build tools. All tests pass on the new versions.
2026-12-09: the last 8 moderate advisories (both outside the deployed app) cleared with npm `overrides`
in `package.json`: `fflate` 0.7.5 (patched release, under vinext's unused `@vercel/og`) and esbuild
0.25.12 for `@esbuild-kit/core-utils` (drizzle-kit's loader; same esbuild drizzle-kit already uses
itself). `drizzle-kit generate` still runs. `npm audit`: 0 vulnerabilities. Drop the overrides once
upstream packages ship the fixed versions.

## Known limits (acceptable for the demo, revisit for production)
- Per-person rate limits (Workers rate limiting bindings, `app/lib/rate-limit.ts`): 240 API
  requests, 30 writes and 10 sign-in attempts per minute per verified identity, plus 10 sign-in
  attempts per minute per target email. Counted per Cloudflare location and approximately; the D1
  password limit (20 per 15 minutes) stays as the strict one. A signed-in person can still write up to
  ~43,000 times a day, so the free D1 allowance is protected against scripts only on a paid plan or
  with lower limits. Optional: a Cloudflare WAF rate limiting rule on HMF's domain as an outer layer.
- Cloudflare Access sign-in logs are not readable with the current API token (needs an extra
  read permission); app-side sign-ins are recorded in `access_events`.
- The GitHub repository should be private: it holds no secrets, but deployment identifiers
  (account ID, Access audience tag) are visible while it is public.
