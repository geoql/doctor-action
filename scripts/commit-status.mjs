// @ts-check
//
// Post a GitHub commit status for the doctor run (the `commit-status` input).
// It gives pushes to the default branch, where no PR comment is posted, a
// pass/fail signal with the score. Pure helpers are unit-tested in
// commit-status.test.mjs; run() is called from actions/github-script.

import { normalizeWorkingDirectory } from './pr-review.mjs';
import { computeCounts } from './report-summary.mjs';

/** GitHub truncates longer status descriptions. */
const MAX_DESCRIPTION = 140;

/**
 * `doctor/<framework>`, plus `:<working-directory>` for a non-root project, so
 * several doctor jobs in one repo keep separate statuses.
 * @param {{ framework: string, workingDirectory?: string }} input
 */
export function statusContext({ framework, workingDirectory }) {
  const dir = normalizeWorkingDirectory(workingDirectory);
  return dir ? `doctor/${framework}:${dir}` : `doctor/${framework}`;
}

/**
 * Map the gate exit code and the report to a commit status.
 * - 0 → success
 * - no report, or exit 2 that is not the warning-exit-code → error
 * - any other non-zero exit → failure
 * @param {{ report: any, gateCode: string, warningExitCode?: string, framework: string, workingDirectory?: string }} input
 * @returns {{ state: 'success' | 'failure' | 'error', context: string, description: string }}
 */
export function buildCommitStatus({ report, gateCode, warningExitCode, framework, workingDirectory }) {
  const context = statusContext({ framework, workingDirectory });
  const code = String(gateCode ?? '').trim();
  const warningsOnly = code !== '' && code !== '0' && code === String(warningExitCode ?? '').trim();
  if (!report || code === '' || (code === '2' && !warningsOnly)) {
    return {
      state: 'error',
      context,
      description: `doctor did not finish (exit ${code || 'unknown'}).`,
    };
  }
  const c = computeCounts(report);
  const summary = `score ${c.score}/100 · ${c.errors} error, ${c.warnings} warn, ${c.infos} info`;
  let state = /** @type {'success' | 'failure'} */ ('success');
  let description = `Passed: ${summary}`;
  if (code !== '0') {
    state = 'failure';
    description = warningsOnly ? `Warnings: ${summary}` : `Gate failed: ${summary}`;
  }
  return { state, context, description: description.slice(0, MAX_DESCRIPTION) };
}

/**
 * The commit to attach the status to: the PR head (not the synthetic merge
 * commit) on pull_request events, else the workflow sha.
 * @param {any} context actions/github-script context
 */
export function statusSha(context) {
  return context.payload?.pull_request?.head?.sha ?? context.sha;
}

/**
 * @param {{ github: any, context: any, core: any, report: any, gateCode: string, warningExitCode?: string, framework: string, workingDirectory?: string }} input
 */
export async function run({ github, context, core, report, gateCode, warningExitCode, framework, workingDirectory }) {
  // The push got a queued check run with the same name back from
  // the-doctor.report (OIDC pushes only): a second status would duplicate it.
  // Not on a pull request: there the server still skips the queued check run
  // when the PR head has moved, so the status stays as the signal.
  const checkRunUrl = report?.push?.checkRunUrl;
  if (checkRunUrl && !context.payload?.pull_request) {
    core.info(`Skipping the commit status: the-doctor.report posted a check run (${checkRunUrl}).`);
    return;
  }
  const status = buildCommitStatus({ report, gateCode, warningExitCode, framework, workingDirectory });
  const { owner, repo } = context.repo;
  const targetUrl = `${context.serverUrl}/${owner}/${repo}/actions/runs/${context.runId}`;
  try {
    await github.rest.repos.createCommitStatus({
      owner,
      repo,
      sha: statusSha(context),
      state: status.state,
      context: status.context,
      description: status.description,
      target_url: targetUrl,
    });
    core.info(`Posted commit status ${status.context}: ${status.state} (${status.description})`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    core.warning(`Could not post the commit status (needs permissions: statuses: write): ${message}`);
  }
}
