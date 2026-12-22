import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const shaPattern = /^[a-f0-9]{40}$/;
export function comparison(eventName, event, sha) {
  if (eventName === 'pull_request') return { base: event.pull_request?.base?.sha, head: sha };
  if (eventName === 'merge_group') return { base: event.merge_group?.base_sha, head: sha };
  if (eventName === 'push') return { base: event.before, head: sha };
  return {};
}

export function versionCandidate(changes) {
  // A real generated version tree always bumps package metadata. Pure leftover
  // changeset deletions (e.g. privatePackages.version:false entries bump never
  // consumes) must not look like a version PR — otherwise merge_group demands a
  // full release batch on main and deadlocks publish.
  return changes.length > 0
    && changes.some(({ status, path }) => status === 'D' && /^\.changeset\/(?!README\.md$)[^/]+\.md$/.test(path))
    && changes.some(({ status, path }) => ['M', 'A'].includes(status) && /^(?:.+\/)?(?:package\.json|CHANGELOG\.md)$/.test(path))
    && changes.every(({ status, path }) =>
      status === 'D' && /^\.changeset\/(?!README\.md$)[^/]+\.md$/.test(path)
      || ['M', 'A'].includes(status) && /^(?:.+\/)?(?:package\.json|CHANGELOG\.md)$/.test(path)
      || status === 'M' && path === 'pnpm-lock.yaml');
}

export async function successfulRun({ repository, workflow, sha, token, currentRun, events = ['push', 'merge_group'], fetcher = fetch }) {
  if (!shaPattern.test(sha ?? '') || !token) return undefined;
  const url = new URL(`https://api.github.com/repos/${repository}/actions/workflows/${encodeURIComponent(workflow)}/runs`);
  // Do not pass `status=success` in the query string: GitHub Actions can omit
  // a completed successful `workflow_dispatch` run from the `status=success`
  // index when an earlier run on the same SHA was cancelled. Filter locally.
  url.search = new URLSearchParams({ head_sha: sha, per_page: '100' }).toString();
  const response = await fetcher(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Workflow evidence request failed (${response.status})`);
  const data = await response.json();
  // PR workflow head_sha identifies the PR head, while checkout tests its merge ref.
  // Only push/merge_group runs prove the exact SHA requested here. Never reuse a
  // merely queued, failed, cancelled, other-repository or same-title run.
  return data.workflow_runs?.find(run => run.head_sha === sha
    && run.repository?.full_name === repository && String(run.id) !== String(currentRun)
    && events.includes(run.event)
    && run.status === 'completed' && run.conclusion === 'success');
}

/** `checks` uploads an artifact with this name after a pull request run validated the tree in full. */
export const treeEvidenceName = tree => `ci-validated-tree-${tree}`;
/** Some contracts read npm and release tags, so an old result does not speak for today. */
const TREE_EVIDENCE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * A pull request run validates the merge of its head into main. When main has not moved since,
 * the merge queue asks for the same tree again; find the run that already passed on it.
 */
export async function successfulTreeRun({ repository, tree, token, now = Date.now(), fetcher = fetch }) {
  if (!shaPattern.test(tree ?? '') || !token) return undefined;
  const read = async path => {
    const response = await fetcher(new URL(`https://api.github.com/repos/${repository}/actions/${path}`), {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Tree evidence request failed (${response.status})`);
    return response.json();
  };
  const name = treeEvidenceName(tree);
  const { artifacts = [] } = await read(`artifacts?${new URLSearchParams({ name, per_page: '10' })}`);
  for (const artifact of artifacts) {
    const source = artifact.workflow_run;
    const age = now - Date.parse(artifact.created_at);
    // Runs of a fork execute the fork's workflow file: never accept their evidence.
    if (artifact.name !== name || artifact.expired || !(age >= 0 && age < TREE_EVIDENCE_MAX_AGE_MS)
      || !source?.id || source.repository_id !== source.head_repository_id) continue;
    const run = await read(`runs/${source.id}`);
    if (run.repository?.full_name === repository && run.head_repository?.full_name === repository
      // Re-running failed jobs uploads a new artifact beside results of the first attempt.
      && now - Date.parse(run.created_at) < TREE_EVIDENCE_MAX_AGE_MS
      && run.path === '.github/workflows/ci.yml' && run.event === 'pull_request'
      && run.status === 'completed' && run.conclusion === 'success') return run;
  }
  return undefined;
}

export async function planValidation({ eventName, event, sha, repository, workflow, token, currentRun, git, findRun = successfulRun, findTreeRun = successfulTreeRun }) {
  const full = reason => ({ mode: 'full', reason });
  try {
    if (eventName === 'push' && event.ref === 'refs/heads/main') {
      const existing = await findRun({ repository, workflow, sha, token, currentRun });
      if (existing) return { mode: 'reuse', reason: `Exact commit already passed ${workflow}: run ${existing.id}` };
    }
    const { base, head } = comparison(eventName, event, sha);
    if (!shaPattern.test(base ?? '') || !shaPattern.test(head ?? '') || /^0+$/.test(base)) return full('No comparable candidate');
    const changes = git('diff', '--no-renames', '--name-status', '-z', base, head).split('\0');
    const files = [];
    for (let index = 0; index + 1 < changes.length; index += 2) files.push({ status: changes[index], path: changes[index + 1] });
    if (!versionCandidate(files)) {
      if (eventName === 'merge_group' && workflow === 'ci.yml') {
        const run = await findTreeRun({ repository, tree: git('rev-parse', `${head}^{tree}`).trim(), token });
        if (run) return { mode: 'reuse', reason: `Identical tree already passed pull request validation: run ${run.id}` };
      }
      return full('Source or non-generated content requires complete validation');
    }
    // Pure generated metadata is useful only when its source baseline already passed.
    const baseline = await findRun({ repository, workflow, sha: base, token, currentRun });
    if (!baseline) return full('Version baseline has no successful validation evidence');
    return { mode: 'version', base, head, reason: `Verify generated version tree against validated baseline ${base}` };
  } catch (error) {
    return full(`Cannot prove reuse; run complete validation (${error.message})`);
  }
}

/** Locate a generated-only release delta; refuse retries after any source drift. */
export function versionSource(git, head) {
  const tree = git('rev-parse', `${head}^{tree}`).trim();
  for (const commit of git('rev-list', '--first-parent', '-n', '50', head).trim().split('\n')) {
    if (git('rev-parse', `${commit}^{tree}`).trim() !== tree) break;
    const parents = git('rev-list', '--parents', '-n', '1', commit).trim().split(' ');
    if (parents.length < 2) break;
    const base = parents[1];
    const fields = git('diff', '--no-renames', '--name-status', '-z', base, head).split('\0');
    const changes = [];
    for (let index = 0; index + 1 < fields.length; index += 2) changes.push({ status: fields[index], path: fields[index + 1] });
    if (versionCandidate(changes)) return base;
  }
  throw new Error('No unchanged generated release tree; start a new validated release batch');
}

export async function requireReleaseBatch({ result, eventName, event, repository, token, currentRun, findRun = successfulRun }) {
  const versionPR = eventName === 'pull_request' && event.pull_request?.head?.ref === 'changeset-release/main';
  const versionQueue = eventName === 'merge_group' && result.mode === 'version';
  if (!versionPR && !versionQueue) return;
  if (result.mode !== 'version') throw new Error('Version PR is not reproducible against current main; rerun the explicit release batch');
  const receipt = await findRun({ repository, workflow: 'publish.yml', sha: result.base, token, currentRun, events: ['workflow_dispatch'] });
  if (!receipt) throw new Error('No successful full release batch for current main; run Build and Publish manually before merging versions');
}

export function writeOutputs(values, output = process.env.GITHUB_OUTPUT) {
  if (output) for (const [key, value] of Object.entries(values)) appendFileSync(output, `${key}=${String(value).replaceAll(/[\r\n]/g, ' ')}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const env = process.env;
  const publication = env.RELEASE_PROOF === 'true';
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const event = publication ? { merge_group: { base_sha: versionSource(git, env.GITHUB_SHA) } }
    : JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const result = await planValidation({
    eventName: publication ? 'merge_group' : env.GITHUB_EVENT_NAME, event,
    sha: env.GITHUB_SHA, repository: env.GITHUB_REPOSITORY, workflow: env.VALIDATION_WORKFLOW,
    token: env.GH_TOKEN, currentRun: env.GITHUB_RUN_ID,
    git,
    findRun: options => successfulRun({ ...options, ...(publication ? { events: ['workflow_dispatch'] } : {}) }),
  });
  if (!publication && env.VALIDATION_WORKFLOW === 'ci.yml') await requireReleaseBatch({ result, eventName: env.GITHUB_EVENT_NAME, event, repository: env.GITHUB_REPOSITORY, token: env.GH_TOKEN, currentRun: env.GITHUB_RUN_ID });
  writeOutputs(result);
  console.log(result.reason);
}
