import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MIN_ENV_KEY_VERSION, MIN_OIDC_VERSION, oidcAudience, planPush } from './push-plan.mjs';

const base = {
  push: 'auto',
  pushMode: 'full',
  hasApiKey: false,
  oidcAvailable: false,
  framework: 'vue',
  version: '1.12.0',
};

test('the OIDC floor is the first CLI release with keyless push', () => {
  assert.deepEqual(MIN_OIDC_VERSION, { vue: '1.12.0', nuxt: '1.13.0' });
});

test('auto with an api-key pushes with the key, even when id-token is available', () => {
  const plan = planPush({ ...base, hasApiKey: true, oidcAvailable: true });
  assert.equal(plan.push, true);
  assert.equal(plan.auth, 'api-key');
  assert.deepEqual(plan.errors, []);
});

test('auto without a key and with id-token lets a new CLI fetch the OIDC token itself', () => {
  for (const [framework, version] of [
    ['vue', '1.12.0'],
    ['vue', '2.0.0'],
    ['nuxt', '1.13.0'],
  ]) {
    const plan = planPush({ ...base, oidcAvailable: true, framework, version });
    assert.equal(plan.push, true);
    assert.equal(plan.auth, 'oidc');
    assert.deepEqual(plan.notices, []);
  }
});

test('auto without a key and with id-token feeds the token to an older CLI through the api-key path', () => {
  const plan = planPush({ ...base, oidcAvailable: true, framework: 'nuxt', version: '1.12.1' });
  assert.equal(plan.push, true);
  assert.equal(plan.auth, 'oidc-legacy');
  assert.equal(plan.notices.length, 1);
  assert.match(plan.notices[0], /@geoql\/nuxt-doctor 1\.13\.0/);
});

test('an unreadable CLI version takes the api-key path, which every CLI supports', () => {
  const plan = planPush({ ...base, oidcAvailable: true, version: 'workspace:*' });
  assert.equal(plan.auth, 'oidc-legacy');
});

test('auto without a key and without id-token does not push and stays quiet', () => {
  const plan = planPush(base);
  assert.equal(plan.push, false);
  assert.equal(plan.auth, 'none');
  assert.deepEqual([...plan.errors, ...plan.warnings, ...plan.notices], []);
});

test('push: true without a key and without id-token still runs --push and names the permission', () => {
  const plan = planPush({ ...base, push: 'true' });
  assert.equal(plan.push, true);
  assert.equal(plan.auth, 'none');
  assert.equal(plan.warnings.length, 1);
  assert.match(plan.warnings[0], /permissions:\s+id-token: write/);
  assert.match(plan.warnings[0], /api-key/);
});

test('push: false never pushes', () => {
  const plan = planPush({ ...base, push: 'false', hasApiKey: true, oidcAvailable: true });
  assert.equal(plan.push, false);
  assert.equal(plan.auth, 'none');
});

test('push-mode score leaves the push to the legacy curl step (api-key only)', () => {
  const plan = planPush({ ...base, pushMode: 'score', hasApiKey: true, oidcAvailable: true });
  assert.equal(plan.push, false);
});

test('the push input is trimmed and case-insensitive; an unknown value is an error', () => {
  assert.equal(planPush({ ...base, push: ' TRUE ', hasApiKey: true }).push, true);
  assert.equal(planPush({ ...base, push: '', hasApiKey: true }).push, true);
  const bad = planPush({ ...base, push: 'yes' });
  assert.equal(bad.push, false);
  assert.equal(bad.errors.length, 1);
  assert.match(bad.errors[0], /auto, true, false/);
});

test('the OIDC audience is the origin of push-url', () => {
  assert.equal(oidcAudience('https://app.the-doctor.report/api/v1/findings'), 'https://app.the-doctor.report');
  assert.equal(oidcAudience('http://localhost:3000/api/v1/findings?x=1'), 'http://localhost:3000');
  assert.equal(oidcAudience('not a url'), 'https://app.the-doctor.report');
});

test('the env-key floor is the first CLI release that reads DOCTOR_API_KEY', () => {
  assert.deepEqual(MIN_ENV_KEY_VERSION, { vue: '1.10.0', nuxt: '1.11.0' });
});

test('R2-L10: a CLI that reads DOCTOR_API_KEY gets the key through env only, never argv', () => {
  for (const [framework, version] of [
    ['vue', '1.10.0'],
    ['vue', '1.12.0'],
    ['nuxt', '1.11.0'],
  ]) {
    const plan = planPush({ ...base, hasApiKey: true, framework, version });
    assert.equal(plan.auth, 'api-key');
    assert.equal(plan.keyArgv, false);
  }
});

test('R2-L10: only a CLI older than DOCTOR_API_KEY support, or an unreadable version, gets argv', () => {
  assert.equal(planPush({ ...base, hasApiKey: true, version: '1.9.4' }).keyArgv, true);
  assert.equal(planPush({ ...base, hasApiKey: true, version: 'workspace:*' }).keyArgv, true);
  assert.equal(planPush({ ...base, oidcAvailable: true, framework: 'nuxt', version: '1.10.2' }).keyArgv, true);
});

test('R2-L10: an older-but-env-capable CLI gets the OIDC token through DOCTOR_API_KEY only', () => {
  const plan = planPush({ ...base, oidcAvailable: true, framework: 'vue', version: '1.11.1' });
  assert.equal(plan.auth, 'oidc-legacy');
  assert.equal(plan.keyArgv, false);
});

test('R2-L10: a keyless-capable CLI fetches its own token, so nothing goes on argv', () => {
  const plan = planPush({ ...base, oidcAvailable: true });
  assert.equal(plan.auth, 'oidc');
  assert.equal(plan.keyArgv, false);
});

test('R2-L9: push: auto with OIDC needs the eligibility preflight; push: true and api-key pushes do not', () => {
  assert.equal(planPush({ ...base, oidcAvailable: true }).preflight, true);
  assert.equal(planPush({ ...base, oidcAvailable: true, version: '1.11.0' }).preflight, true);
  assert.equal(planPush({ ...base, push: 'true', oidcAvailable: true }).preflight, false);
  assert.equal(planPush({ ...base, hasApiKey: true, oidcAvailable: true }).preflight, false);
  assert.equal(planPush(base).preflight, false);
});
