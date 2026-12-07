// Per-person request limits, enforced with Cloudflare Workers rate limiting bindings.
//
// The aim is to stop one signed-in account (or a script using its session) from flooding the
// app: hammering sign-in, or burning through the D1 daily write allowance. Limits are counted
// per verified platform identity, never per IP, because a whole office can share one address.
//
// Bindings (configured by scripts/make-deploy-config.mjs, 60-second windows):
//   HMF_API_LIMIT     every API request (reads and writes)
//   HMF_WRITE_LIMIT   POST requests (anything that can write to D1)
//   HMF_SIGNIN_LIMIT  password and company sign-in, per identity and per target email
//
// Cloudflare counts per location and approximately, which is fine for abuse protection. The
// existing D1 counter on password sign-in (20 attempts per 15 minutes) remains the strict limit.
// When a binding is missing (local development, tests) that limit is skipped. If the binding
// itself fails, the request is allowed: a limiter outage must not lock staff out of clocking in.

export type Limiter = { limit(options: { key: string }): Promise<{ success: boolean }> };

export type RateLimitEnv = {
  HMF_API_LIMIT?: Limiter;
  HMF_WRITE_LIMIT?: Limiter;
  HMF_SIGNIN_LIMIT?: Limiter;
};

// Limits per 60 seconds per person. Kept here so deploy config and docs share one source.
export const rateLimits = {
  HMF_API_LIMIT: 240,
  HMF_WRITE_LIMIT: 30,
  HMF_SIGNIN_LIMIT: 10,
} as const;

export const rateLimitMessage = 'Too many requests. Wait a minute and try again.';
export const signInLimitMessage = 'Too many sign-in attempts. Wait a minute and try again.';

type Check = { limiter?: Limiter; key: string };

async function allowed(checks: Check[], log: (message: string, error: unknown) => void) {
  for (const { limiter, key } of checks) {
    if (!limiter) continue;
    try {
      // A refused call is not counted, so checking in order and stopping early is safe.
      if (!(await limiter.limit({ key })).success) return false;
    } catch (error) {
      log('HMF attendance rate limiter unavailable; allowing request', error);
    }
  }
  return true;
}

// Every API request: the overall limit, plus the write limit for anything but GET/HEAD.
export function requestAllowed(
  env: RateLimitEnv,
  identity: string,
  method: string,
  log: (message: string, error: unknown) => void = console.error,
) {
  const checks: Check[] = [{ limiter: env.HMF_API_LIMIT, key: `api:${identity}` }];
  if (method !== 'GET' && method !== 'HEAD')
    checks.push({ limiter: env.HMF_WRITE_LIMIT, key: `write:${identity}` });
  return allowed(checks, log);
}

// Sign-in attempts: per identity, and per target email so one account cannot be guessed at
// from many identities. Emails are normalised so case changes do not get fresh allowances.
export function signInAllowed(
  env: RateLimitEnv,
  identity: string,
  email: string | null,
  log: (message: string, error: unknown) => void = console.error,
) {
  const checks: Check[] = [{ limiter: env.HMF_SIGNIN_LIMIT, key: `signin:id:${identity}` }];
  if (email)
    checks.push({
      limiter: env.HMF_SIGNIN_LIMIT,
      key: `signin:email:${email.trim().toLowerCase()}`,
    });
  return allowed(checks, log);
}
