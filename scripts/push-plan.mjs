// @ts-check
//
// Decide whether and how the CLI pushes to the-doctor.report (the `push`
// input). Pure planning lives in planPush() (unit-tested in
// push-plan.test.mjs); main() reads the step env, prints workflow commands,
// and writes `push`, `auth` and `audience` to $GITHUB_OUTPUT.
//
// auth:
// - api-key      the api-key input (always wins)
// - oidc         a CLI with keyless push fetches the GitHub OIDC token itself
// - oidc-legacy  an older CLI: the action fetches the token and passes it on
//                the api-key path (the server accepts a JWT in x-api-key)
// - none         no credential; with push: true the CLI explains what is missing

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { meetsMinimumVersion } from './doctor-args.mjs';

export const PUSH_VALUES = ['auto', 'true', 'false'];

/** First CLI release that fetches a GitHub OIDC token for --push itself. */
export const MIN_OIDC_VERSION = { vue: '1.12.0', nuxt: '1.13.0' };

/** First CLI release that reads the API key from DOCTOR_API_KEY (no argv needed). */
export const MIN_ENV_KEY_VERSION = { vue: '1.10.0', nuxt: '1.11.0' };

const DEFAULT_AUDIENCE = 'https://app.the-doctor.report';

/** @param {string} pushUrl */
export function oidcAudience(pushUrl) {
  try {
    return new URL(pushUrl).origin;
  } catch {
    return DEFAULT_AUDIENCE;
  }
}

/**
 * @param {{
 *   push?: string, pushMode?: string, hasApiKey: boolean, oidcAvailable: boolean,
 *   framework?: string, version?: string,
 * }} input
 * @returns {{
 *   push: boolean, auth: 'api-key' | 'oidc' | 'oidc-legacy' | 'none',
 *   keyArgv: boolean, preflight: boolean,
 *   errors: string[], warnings: string[], notices: string[],
 * }}
 *
 * keyArgv: also pass the credential as --api-key. Only for CLIs that predate
 * DOCTOR_API_KEY (or an unreadable version); argv is visible in `ps`.
 * preflight: push: auto with OIDC must first ask the server whether the repo
 * is installed and linked, so no findings leave a job that only has
 * id-token: write for another reason.
 */
export function planPush(input) {
  /** @type {string[]} */ const errors = [];
  /** @type {string[]} */ const warnings = [];
  /** @type {string[]} */ const notices = [];
  const value = String(input.push ?? '').trim().toLowerCase() || 'auto';
  const framework = String(input.framework ?? '');
  const version = String(input.version ?? '');
  const keyArgv = meetsMinimumVersion(framework, version, MIN_ENV_KEY_VERSION) !== true;
  const none = {
    push: false,
    auth: /** @type {const} */ ('none'),
    keyArgv: false,
    preflight: false,
    errors,
    warnings,
    notices,
  };

  if (!PUSH_VALUES.includes(value)) {
    errors.push(`Invalid push '${value}'. Expected one of: ${PUSH_VALUES.join(', ')}.`);
    return none;
  }
  // push-mode: score keeps the legacy curl step, which needs the api-key.
  if (value === 'false' || input.pushMode !== 'full') return none;

  if (input.hasApiKey) return { ...none, push: true, auth: 'api-key', keyArgv };

  if (input.oidcAvailable) {
    const preflight = value === 'auto';
    const supported = meetsMinimumVersion(framework, version, MIN_OIDC_VERSION);
    if (supported === true) return { ...none, push: true, auth: 'oidc', preflight };
    const pkg = `@geoql/${framework}-doctor`;
    const floor = MIN_OIDC_VERSION[/** @type {'vue'|'nuxt'} */ (framework)];
    notices.push(
      `Keyless push: ${pkg} '${input.version ?? ''}' predates ${pkg} ${floor}, so the action passes the GitHub OIDC token as the API key. Upgrade to ${pkg} ${floor} or later for check runs on pull requests.`,
    );
    return { ...none, push: true, auth: 'oidc-legacy', keyArgv, preflight };
  }

  if (value === 'true') {
    warnings.push(
      'push: true, but there is no api-key and no GitHub OIDC token. Add `permissions: id-token: write` to the job (keyless push through the the-doctor.report GitHub App) or set the api-key input.',
    );
    return { ...none, push: true };
  }
  return none;
}

function main() {
  const env = process.env;
  const plan = planPush({
    push: env.INPUT_PUSH,
    pushMode: env.INPUT_PUSH_MODE,
    hasApiKey: Boolean(env.INPUT_API_KEY),
    oidcAvailable: Boolean(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN),
    framework: env.INPUT_FRAMEWORK,
    version: env.RESOLVED_VERSION,
  });
  for (const n of plan.notices) console.log(`::notice::${n}`);
  for (const w of plan.warnings) console.log(`::warning::${w}`);
  for (const e of plan.errors) console.log(`::error::${e}`);
  if (plan.errors.length > 0) process.exit(2);
  const out = [
    `push=${plan.push}`,
    `auth=${plan.auth}`,
    `key-argv=${plan.keyArgv}`,
    `preflight=${plan.preflight}`,
    `audience=${oidcAudience(String(env.INPUT_PUSH_URL ?? ''))}`,
  ];
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${out.join('\n')}\n`);
  else console.log(out.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
