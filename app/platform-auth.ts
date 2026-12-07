import { env } from 'cloudflare:workers';
import { headers } from 'next/headers';
import {
  identityConfig,
  platformUser,
  accessSignOutPath,
  type IdentityConfig,
  type PlatformUser,
} from './lib/identity';
import { InputError } from './lib/core';
import {
  rateLimitMessage,
  requestAllowed,
  signInAllowed,
  signInLimitMessage,
  type RateLimitEnv,
} from './lib/rate-limit';

export type { PlatformUser } from './lib/identity';

// Sites-only sign-in routes (served by the Sites platform, or the loopback dev mock).
const SIGN_IN_PATH = '/signin-with-chatgpt';
const SIGN_OUT_PATH = '/signout-with-chatgpt';
const CALLBACK_PATH = '/callback';

export function authConfig(): IdentityConfig {
  return identityConfig(env as unknown as Record<string, string | undefined>, import.meta.env.DEV);
}

// With a request, the verified person's per-minute API limits are applied too (429 when over).
export async function getPlatformUser(req?: Request): Promise<PlatformUser | null> {
  const user = await verifiedPlatformUser();
  if (user && req && !(await requestAllowed(limiters(), limitKey(user), req.method)))
    throw new InputError(rateLimitMessage, 429);
  return user;
}

// Password or company sign-in attempt by this verified person (optionally for a target email).
export async function limitSignIn(user: PlatformUser, email: string | null = null) {
  if (!(await signInAllowed(limiters(), limitKey(user), email)))
    throw new InputError(signInLimitMessage, 429);
}

const limiters = () => env as unknown as RateLimitEnv;
const limitKey = (user: PlatformUser) => `${user.provider}:${user.userId}`;

async function verifiedPlatformUser(): Promise<PlatformUser | null> {
  const config = authConfig();
  if (config.mode === 'unconfigured') {
    console.error('HMF attendance sign-in is not configured:', config.problem);
    return null;
  }
  try {
    return await platformUser(await headers(), config);
  } catch (error) {
    console.error('HMF attendance could not verify platform identity', error);
    return null;
  }
}

// What the browser needs to know about sign-in for this deployment (no secrets).
export function clientAuth() {
  const config = authConfig();
  return {
    mode: config.mode,
    sso: config.mode === 'cloudflare-access',
    signOutUrl: config.mode === 'cloudflare-access' ? accessSignOutPath : null,
    // Demo hints (fictional accounts, "Private demo") only appear when demo seeding is on.
    demo: (env as unknown as { HMF_DEMO_MODE?: string }).HMF_DEMO_MODE === 'true',
    signInName: config.signInName,
  };
}

export function platformSignInPath(returnTo: string): string {
  return `${SIGN_IN_PATH}?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

export function platformSignOutPath(returnTo = '/'): string {
  return `${SIGN_OUT_PATH}?return_to=${encodeURIComponent(safeRelativeReturnPath(returnTo))}`;
}

function safeRelativeReturnPath(value: string): string {
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  let url: URL;
  try {
    url = new URL(value, 'https://app.local');
  } catch {
    return '/';
  }
  if (url.origin !== 'https://app.local') return '/';
  if ([SIGN_IN_PATH, SIGN_OUT_PATH, CALLBACK_PATH].includes(url.pathname)) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}
