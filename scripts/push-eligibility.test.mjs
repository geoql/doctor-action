import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ELIGIBILITY_PATH, eligibilityUrl, interpretEligibility, run } from './push-eligibility.mjs';

test('the preflight endpoint sits on the push-url origin', () => {
  assert.equal(ELIGIBILITY_PATH, '/api/v1/github/push-eligibility');
  assert.equal(
    eligibilityUrl('https://app.the-doctor.report/api/v1/findings'),
    'https://app.the-doctor.report/api/v1/github/push-eligibility',
  );
  assert.equal(eligibilityUrl('http://localhost:3000/x?y=1'), 'http://localhost:3000/api/v1/github/push-eligibility');
});

test('only 200 with eligible: true allows the push', () => {
  assert.deepEqual(interpretEligibility(200, { eligible: true, repository: 'o/r' }), { eligible: true });
  assert.deepEqual(interpretEligibility(200, { eligible: false, reason: 'github_app_not_installed' }), {
    eligible: false,
    reason: 'github_app_not_installed',
  });
  assert.deepEqual(interpretEligibility(200, { eligible: 'yes' }), { eligible: false, reason: 'HTTP 200' });
  assert.deepEqual(interpretEligibility(200, null), { eligible: false, reason: 'HTTP 200' });
  assert.deepEqual(interpretEligibility(401, { data: { code: 'oidc_token_invalid' } }), {
    eligible: false,
    reason: 'oidc_token_invalid',
  });
  assert.deepEqual(interpretEligibility(404, undefined), { eligible: false, reason: 'HTTP 404' });
  // A 2xx other than 200 is not the documented answer.
  assert.deepEqual(interpretEligibility(204, { eligible: true }), { eligible: false, reason: 'HTTP 204' });
});

function fakes({ token = 'jwt.token.sig', fetchImpl }) {
  const log = { notice: [], secret: [], output: {}, audience: [] };
  const core = {
    getIDToken: async (aud) => {
      log.audience.push(aud);
      if (token instanceof Error) throw token;
      return token;
    },
    setSecret: (s) => log.secret.push(s),
    setOutput: (k, v) => {
      log.output[k] = v;
    },
    notice: (m) => log.notice.push(m),
  };
  return { core, log, fetchImpl };
}

const PUSH_URL = 'https://app.the-doctor.report/api/v1/findings';
const AUDIENCE = 'https://app.the-doctor.report';

function jsonResponse(status, body) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}

test('an eligible repo sets push=true, sends the token as Bearer with no body, and prints nothing', async () => {
  const calls = [];
  const f = fakes({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, { eligible: true, repository: 'o/r' });
    },
  });
  await run({ core: f.core, fetchImpl: f.fetchImpl, pushUrl: PUSH_URL, audience: AUDIENCE });
  assert.deepEqual(f.log.output, { push: 'true' });
  assert.deepEqual(f.log.notice, []);
  assert.deepEqual(f.log.audience, [AUDIENCE]);
  assert.deepEqual(f.log.secret, ['jwt.token.sig']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://app.the-doctor.report/api/v1/github/push-eligibility');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.body, undefined);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer jwt.token.sig');
});

test('a repo that is not installed or not linked skips the push with one notice', async () => {
  for (const reason of ['github_app_not_installed', 'github_installation_not_linked']) {
    const f = fakes({ fetchImpl: async () => jsonResponse(200, { eligible: false, reason }) });
    await run({ core: f.core, fetchImpl: f.fetchImpl, pushUrl: PUSH_URL, audience: AUDIENCE });
    assert.deepEqual(f.log.output, { push: 'false' });
    assert.equal(f.log.notice.length, 1);
    assert.match(f.log.notice[0], new RegExp(reason));
    assert.match(f.log.notice[0], /no findings were sent/);
    assert.doesNotMatch(f.log.notice[0], /jwt\.token\.sig/);
  }
});

test('a server error, bad JSON, a network error or a token error skips the push without failing', async () => {
  const cases = [
    { fetchImpl: async () => jsonResponse(503, { data: { code: 'github_app_not_configured' } }), expect: /github_app_not_configured/ },
    { fetchImpl: async () => jsonResponse(200, 'not json'), expect: /HTTP 200/ },
    {
      fetchImpl: async () => {
        throw new Error('ECONNRESET');
      },
      expect: /ECONNRESET/,
    },
    {
      fetchImpl: async () => {
        throw 'plain';
      },
      expect: /plain/,
    },
    { token: new Error('Unable to get ACTIONS_ID_TOKEN_REQUEST_URL'), fetchImpl: async () => jsonResponse(200, {}), expect: /Unable to get/ },
  ];
  for (const c of cases) {
    const f = fakes(c);
    await run({ core: f.core, fetchImpl: f.fetchImpl, pushUrl: PUSH_URL, audience: AUDIENCE });
    assert.deepEqual(f.log.output, { push: 'false' });
    assert.equal(f.log.notice.length, 1);
    assert.match(f.log.notice[0], c.expect);
  }
});

test('a stalled server is aborted by the timeout', async () => {
  const f = fakes({
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  });
  await run({ core: f.core, fetchImpl: f.fetchImpl, pushUrl: PUSH_URL, audience: AUDIENCE, timeoutMs: 20 });
  assert.deepEqual(f.log.output, { push: 'false' });
  assert.match(f.log.notice[0], /aborted/);
});
