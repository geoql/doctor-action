import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const actionYml = readFileSync(
  new URL('../action.yml', import.meta.url),
  'utf8',
);

function step(name) {
  const start = actionYml.indexOf(`- name: ${name}\n`);
  assert.notEqual(start, -1, `step "${name}" not found`);
  const next = actionYml.indexOf('\n    - name: ', start + 1);
  return actionYml.slice(start, next === -1 ? undefined : next);
}

test('Run doctor exports the api-key input as DOCTOR_API_KEY', () => {
  assert.match(
    step('Run doctor'),
    /^\s+DOCTOR_API_KEY: \$\{\{ inputs\.api-key \}\}$/m,
  );
});

test('Run doctor keeps passing --api-key for CLIs that predate DOCTOR_API_KEY', () => {
  assert.match(step('Run doctor'), /--api-key "\$INPUT_API_KEY"/);
});

test('commit-status input defaults to off', () => {
  assert.match(actionYml, /\n  commit-status:\n(?:    .*\n)*?    default: 'false'\n/);
});

test('Post commit status is opt-in, runs after a failing gate, and loads commit-status.mjs', () => {
  const s = step('Post commit status');
  assert.match(s, /if: \$\{\{ always\(\) && inputs\.commit-status == 'true' && steps\.doctor\.outcome != 'skipped' && inputs\.token != '' \}\}/);
  assert.match(s, /GATE_CODE: \$\{\{ steps\.doctor\.outputs\.gate-code \}\}/);
  assert.match(s, /scripts', 'commit-status\.mjs'/);
  assert.ok(
    actionYml.indexOf('- name: Post commit status') < actionYml.indexOf('- name: Enforce gate'),
    'the status must be posted before the gate fails the job',
  );
});

test('Run doctor exports the PR number as GITHUB_PR_NUMBER (the CLI push reads it)', () => {
  assert.match(
    step('Run doctor'),
    /^\s+GITHUB_PR_NUMBER: \$\{\{ github\.event\.pull_request\.number \}\}$/m,
  );
});
