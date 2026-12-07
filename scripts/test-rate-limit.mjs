import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const source = readFileSync(new URL('../app/lib/rate-limit.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
const { requestAllowed, signInAllowed, rateLimits } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));

// Behaves like the Workers binding: refused calls are not counted.
function limiter(max) {
  const counts = new Map(), keys = [];
  return { keys, async limit({ key }) { keys.push(key); const n = counts.get(key) || 0; if (n >= max) return { success: false }; counts.set(key, n + 1); return { success: true }; } };
}
const quiet = () => {};

test('no bindings (local development) allows everything', async () => {
  for (let i = 0; i < 1000; i++) assert.equal(await requestAllowed({}, 'u', 'POST', quiet), true);
  assert.equal(await signInAllowed({}, 'u', 'a@b.c', quiet), true);
});

test('reads use the API limit only; writes also use the write limit', async () => {
  const env = { HMF_API_LIMIT: limiter(5), HMF_WRITE_LIMIT: limiter(2) };
  assert.equal(await requestAllowed(env, 'u', 'GET', quiet), true);
  assert.deepEqual(env.HMF_WRITE_LIMIT.keys, []);
  assert.equal(await requestAllowed(env, 'u', 'POST', quiet), true);
  assert.equal(await requestAllowed(env, 'u', 'POST', quiet), true);
  assert.equal(await requestAllowed(env, 'u', 'POST', quiet), false, 'third write refused');
  assert.equal(await requestAllowed(env, 'u', 'GET', quiet), true, 'reads still allowed');
  assert.equal(await requestAllowed(env, 'u', 'GET', quiet), false, 'API limit reached');
  assert.equal(await requestAllowed(env, 'other', 'POST', quiet), true, 'limits are per person');
});

test('sign-in is limited per identity and per target email, case-insensitively', async () => {
  const env = { HMF_SIGNIN_LIMIT: limiter(2) };
  assert.equal(await signInAllowed(env, 'attacker-1', 'Admin@HMF.example', quiet), true);
  assert.equal(await signInAllowed(env, 'attacker-2', 'admin@hmf.example ', quiet), true);
  assert.equal(await signInAllowed(env, 'attacker-3', 'ADMIN@hmf.example', quiet), false, 'email limit spans identities');
  assert.equal(await signInAllowed(env, 'attacker-3', 'someone@hmf.example', quiet), true);
  assert.equal(await signInAllowed(env, 'attacker-1', null, quiet), true);
  assert.equal(await signInAllowed(env, 'attacker-1', null, quiet), false, 'identity limit');
});

test('a failing limiter allows the request and logs it', async () => {
  const logged = [];
  const env = { HMF_API_LIMIT: { limit: async () => { throw new Error('down'); } } };
  assert.equal(await requestAllowed(env, 'u', 'GET', (m) => logged.push(m)), true);
  assert.equal(logged.length, 1);
});

test('limits leave room for normal use', () => {
  assert.ok(rateLimits.HMF_API_LIMIT >= 120 && rateLimits.HMF_WRITE_LIMIT >= 20 && rateLimits.HMF_SIGNIN_LIMIT >= 5);
});
