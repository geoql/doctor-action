import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildCommitStatus, run, statusContext, statusSha } from './commit-status.mjs';

const REPORT = {
  score: { value: 87 },
  diagnostics: [
    { file: 'a.vue', severity: 'error' },
    { file: 'a.vue', severity: 'warn' },
    { file: 'b.vue', severity: 'warn' },
    { file: 'c.vue', severity: 'info' },
  ],
};

test('statusContext names the framework and a non-root working directory', () => {
  assert.equal(statusContext({ framework: 'vue' }), 'doctor/vue');
  assert.equal(statusContext({ framework: 'vue', workingDirectory: '.' }), 'doctor/vue');
  assert.equal(statusContext({ framework: 'nuxt', workingDirectory: './apps/web/' }), 'doctor/nuxt:apps/web');
});

test('a passing gate is a success with the score and counts', () => {
  assert.deepEqual(buildCommitStatus({ report: REPORT, gateCode: '0', framework: 'vue' }), {
    state: 'success',
    context: 'doctor/vue',
    description: 'Passed: score 87/100 · 1 error, 2 warn, 1 info',
  });
});

test('a failing gate is a failure', () => {
  const status = buildCommitStatus({ report: REPORT, gateCode: '1', framework: 'nuxt', workingDirectory: 'web' });
  assert.equal(status.state, 'failure');
  assert.equal(status.context, 'doctor/nuxt:web');
  assert.equal(status.description, 'Gate failed: score 87/100 · 1 error, 2 warn, 1 info');
});

test('the warning-exit-code is a failure labelled as warnings, even when it is 2', () => {
  for (const code of ['2', '7']) {
    const status = buildCommitStatus({ report: REPORT, gateCode: code, warningExitCode: code, framework: 'vue' });
    assert.equal(status.state, 'failure');
    assert.match(status.description, /^Warnings: score 87\/100/);
  }
});

test('a crash, a missing report or a missing exit code is an error', () => {
  assert.deepEqual(buildCommitStatus({ report: REPORT, gateCode: '2', framework: 'vue' }), {
    state: 'error',
    context: 'doctor/vue',
    description: 'doctor did not finish (exit 2).',
  });
  assert.equal(buildCommitStatus({ report: null, gateCode: '1', framework: 'vue' }).state, 'error');
  assert.equal(
    buildCommitStatus({ report: REPORT, gateCode: '', framework: 'vue' }).description,
    'doctor did not finish (exit unknown).',
  );
});

test('the description never exceeds 140 characters', () => {
  const status = buildCommitStatus({
    report: { score: { value: 1 }, diagnostics: Array.from({ length: 5 }, () => ({ severity: 'error' })) },
    gateCode: '1',
    framework: 'vue',
  });
  assert.ok(status.description.length <= 140);
});

test('statusSha uses the PR head, else the workflow sha', () => {
  assert.equal(statusSha({ sha: 'merge', payload: { pull_request: { head: { sha: 'head' } } } }), 'head');
  assert.equal(statusSha({ sha: 'push', payload: {} }), 'push');
});

function fakes(createCommitStatus) {
  const logs = { info: [], warning: [] };
  return {
    logs,
    github: { rest: { repos: { createCommitStatus } } },
    core: { info: (m) => logs.info.push(m), warning: (m) => logs.warning.push(m) },
    context: {
      repo: { owner: 'geoql', repo: 'app' },
      serverUrl: 'https://github.com',
      runId: 42,
      sha: 'abc',
      payload: {},
    },
  };
}

test('run posts the status with a link to the workflow run', async () => {
  const calls = [];
  const f = fakes(async (args) => {
    calls.push(args);
  });
  await run({ ...f, report: REPORT, gateCode: '0', framework: 'vue', workingDirectory: '.' });
  assert.deepEqual(calls, [
    {
      owner: 'geoql',
      repo: 'app',
      sha: 'abc',
      state: 'success',
      context: 'doctor/vue',
      description: 'Passed: score 87/100 · 1 error, 2 warn, 1 info',
      target_url: 'https://github.com/geoql/app/actions/runs/42',
    },
  ]);
  assert.equal(f.logs.info.length, 1);
});

test('run warns, without failing, when the token cannot post statuses', async () => {
  for (const thrown of [new Error('Resource not accessible by integration'), 'boom']) {
    const f = fakes(async () => {
      throw thrown;
    });
    await run({ ...f, report: REPORT, gateCode: '1', framework: 'vue' });
    assert.match(f.logs.warning[0], /statuses: write/);
  }
});

test('run skips the status when the-doctor.report posted a check run for this push', async () => {
  const calls = [];
  const f = fakes(async (args) => {
    calls.push(args);
  });
  const report = { ...REPORT, push: { checkRunUrl: 'https://github.com/geoql/app/runs/9' } };
  await run({ ...f, report, gateCode: '0', framework: 'vue' });
  assert.deepEqual(calls, []);
  assert.equal(f.logs.info.length, 1);
  assert.match(f.logs.info[0], /https:\/\/github\.com\/geoql\/app\/runs\/9/);
});

test('run still posts the status on a pull request: a queued check run can be skipped when the PR head moves', async () => {
  const calls = [];
  const f = fakes(async (args) => {
    calls.push(args);
  });
  f.context.payload = { pull_request: { head: { sha: 'head1' } } };
  const report = { ...REPORT, push: { checkRunUrl: 'https://github.com/geoql/app/commit/head1/checks' } };
  await run({ ...f, report, gateCode: '0', framework: 'vue' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sha, 'head1');
  assert.equal(calls[0].state, 'success');
});
