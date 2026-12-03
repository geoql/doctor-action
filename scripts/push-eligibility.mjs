// @ts-check
//
// Push-eligibility preflight for `push: auto` with a GitHub OIDC token
// (security review R2-L9). A job can have id-token: write for another reason
// (cloud deploys); auto must not send findings unless the repository is in a
// linked the-doctor.report GitHub App installation. This asks the server first,
// with a fresh token and no body, and sets the `push` output to true or false.
// Pure helpers are unit-tested in push-eligibility.test.mjs; run() is called
// from actions/github-script.

export const ELIGIBILITY_PATH = '/api/v1/github/push-eligibility';

const TIMEOUT_MS = 5000;

/** @param {string} pushUrl */
export function eligibilityUrl(pushUrl) {
  return new URL(ELIGIBILITY_PATH, new URL(pushUrl).origin).href;
}

/** @param {unknown} v @returns {v is Record<string, any>} */
function isRecord(v) {
  return typeof v === 'object' && v !== null;
}

/**
 * Only `200 { eligible: true }` allows the push.
 * @param {number} status
 * @param {unknown} body parsed JSON, or undefined
 * @returns {{ eligible: boolean, reason?: string }}
 */
export function interpretEligibility(status, body) {
  if (status === 200 && isRecord(body) && body.eligible === true) return { eligible: true };
  const reason =
    (isRecord(body) && typeof body.reason === 'string' && body.reason) ||
    (isRecord(body) && isRecord(body.data) && typeof body.data.code === 'string' && body.data.code) ||
    `HTTP ${status}`;
  return { eligible: false, reason };
}

/** @param {string} text */
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * @param {{ core: any, fetchImpl?: typeof fetch, pushUrl: string, audience: string, timeoutMs?: number }} input
 */
export async function run({ core, fetchImpl = fetch, pushUrl, audience, timeoutMs = TIMEOUT_MS }) {
  /** @param {string} reason */
  const skip = (reason) => {
    core.setOutput('push', 'false');
    core.notice(
      `Skipping the the-doctor.report push (push: auto): this repository is not eligible for keyless push (${reason}); no findings were sent. Install and connect the GitHub App, or set push: 'true' or an api-key.`,
    );
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const token = await core.getIDToken(audience);
    core.setSecret(token);
    const res = await fetchImpl(eligibilityUrl(pushUrl), {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    const verdict = interpretEligibility(res.status, parseJson(await res.text()));
    if (verdict.eligible) core.setOutput('push', 'true');
    else skip(String(verdict.reason));
  } catch (err) {
    skip(err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
  }
}
