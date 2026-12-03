import { test } from 'node:test';
import assert from 'node:assert/strict';

import { MIN_OIDC_VERSION, oidcAudience, planPush } from './push-plan.mjs';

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
