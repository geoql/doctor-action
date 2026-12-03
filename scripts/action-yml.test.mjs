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

test('R2-L10: Run doctor passes --api-key only when the plan says the CLI predates DOCTOR_API_KEY', () => {
  const s = step('Run doctor');
  assert.match(s, /KEY_ARGV: \$\{\{ steps\.push-plan\.outputs\.key-argv \}\}/);
  assert.match(s, /api-key\) if \[ "\$KEY_ARGV" = "true" \]; then push_args\+=\(--api-key "\$INPUT_API_KEY"\); fi ;;/);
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

test('push input defaults to auto', () => {
  assert.match(actionYml, /\n  push:\n(?:    .*\n)*?    default: 'auto'\n/);
});

test('Plan push reads the OIDC request env and the resolved CLI version', () => {
  const s = step('Plan push');
  assert.match(s, /id: push-plan/);
  assert.match(s, /scripts\/push-plan\.mjs/);
  assert.match(s, /INPUT_PUSH: \$\{\{ inputs\.push \}\}/);
  assert.match(s, /RESOLVED_VERSION: \$\{\{ steps\.resolve\.outputs\.resolved \}\}/);
});

test('the older-CLI OIDC token is requested right before Run doctor and only for that path', () => {
  const s = step('Request OIDC token for an older CLI');
  assert.match(s, /if: steps\.push-plan\.outputs\.auth == 'oidc-legacy' && steps\.eligibility\.outputs\.push != 'false'/);
  assert.match(s, /core\.getIDToken\(process\.env\.AUDIENCE\)/);
  assert.match(s, /core\.setSecret\(token\)/);
  const order = ['- name: Plan push', '- name: Request OIDC token for an older CLI', '- name: Run doctor'].map((n) =>
    actionYml.indexOf(n),
  );
  assert.ok(order[0] < order[1] && order[1] < order[2]);
});

test('Run doctor pushes on the push plan, not on the api-key alone', () => {
  const s = step('Run doctor');
  assert.ok(
    s.includes(
      "PUSH: ${{ steps.push-plan.outputs.preflight == 'true' && (steps.eligibility.outputs.push == 'true' && 'true' || 'false') || steps.push-plan.outputs.push }}",
    ),
    'PUSH must fail closed when the preflight ran',
  );
  assert.match(s, /PUSH_AUTH: \$\{\{ steps\.push-plan\.outputs\.auth \}\}/);
  assert.match(s, /OIDC_TOKEN: \$\{\{ steps\.oidc-legacy\.outputs\.token \}\}/);
  assert.match(s, /if \[ "\$PUSH" = "true" \]; then/);
  assert.match(
    s,
    /oidc-legacy\)\n\s+export DOCTOR_API_KEY="\$OIDC_TOKEN"\n\s+if \[ "\$KEY_ARGV" = "true" \]; then push_args\+=\(--api-key "\$OIDC_TOKEN"\); fi\n\s+;;/,
  );
  assert.doesNotMatch(s, /\[ -n "\$INPUT_API_KEY" \]/);
});

test('R2-L9: push: auto with OIDC runs the eligibility preflight before the token and the audit', () => {
  const s = step('Check push eligibility');
  assert.match(s, /id: eligibility/);
  assert.match(s, /if: steps\.push-plan\.outputs\.preflight == 'true'/);
  assert.match(s, /scripts', 'push-eligibility\.mjs'/);
  assert.match(s, /AUDIENCE: \$\{\{ steps\.push-plan\.outputs\.audience \}\}/);
  assert.match(s, /PUSH_URL: \$\{\{ inputs\.push-url \}\}/);
  const order = ['- name: Plan push', '- name: Check push eligibility', '- name: Request OIDC token for an older CLI', '- name: Run doctor'].map(
    (n) => actionYml.indexOf(n),
  );
  assert.ok(order.every((v, i) => v !== -1 && (i === 0 || order[i - 1] < v)));
});

test('R2-L10: the legacy score push keeps the api-key off the curl argv', () => {
  const s = step('Push score to the-doctor.report');
  assert.doesNotMatch(s, /-H "x-api-key: \$INPUT_API_KEY"/);
  assert.match(s, /-H @"\$header_file"/);
});
