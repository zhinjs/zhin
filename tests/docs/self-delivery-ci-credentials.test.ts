import { readFileSync } from 'node:fs';
import { parse } from 'yaml';

const read = (name: string) => {
  const source = readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8');
  return { source, config: parse(source) };
};

type Step = { name?: string; uses?: string; run?: string; if?: string; env?: Record<string, string>; with?: Record<string, unknown> };

/** CI jobs that receive the package credential (read-only; no actions: write / github.token). */
const CI_CREDENTIAL_PERMISSIONS = { contents: 'read', packages: 'read' };
/** Jobs that install through `prepare-workspace` instead of an inline install step. */
const PREPARED_JOBS = ['checks', 'l4-eval', 'package-verify', 'bun-smoke', 'docs'];
const PREPARE_WORKSPACE = './.github/actions/prepare-workspace';

/** The JSON literals of `matrix.include`: the release legs, then the nightly legs. */
function testMatrices(config: { jobs: { test: { strategy: { matrix: { include: string } } } } }) {
  return [...config.jobs.test.strategy.matrix.include.matchAll(/'(\[[^']*\])'/g)].map(match => match[1]!);
}

function expectNoCredentialOutside(steps: Step[], allowed: readonly Step[]) {
  for (const step of steps) {
    if (!allowed.includes(step)) expect(JSON.stringify(step.env ?? {})).not.toMatch(/github\.token|secrets\./);
    if (step.uses?.startsWith('actions/checkout@')) expect(step.with?.['persist-credentials']).toBe(false);
    expect(step.run ?? '').not.toMatch(/(?:echo|printf|Set-Content|Add-Content).*\.npmrc/);
  }
}

describe('untrusted candidate CI credential isolation', () => {
  it.each([['full-validation', 'test'], ['full-validation', 'platform-installed'], ['plugin-runtime-size', 'production-install']])('%s exposes the dedicated package secret only during script-free install', (file, jobName) => {
    const { config, source } = read(file);
    const job = config.jobs[jobName];
    expect(config.permissions).toEqual({ contents: 'read' });
    expect(job.permissions).toEqual(CI_CREDENTIAL_PERMISSIONS);
    expect(source).not.toMatch(/secrets\.(?!PERSONAL_TOKEN\b)|secrets\[['"]|CODECOV_TOKEN/);
    // ci: the inline installs of `test` and `platform-installed`, plus one `prepare-workspace` input per prepared job.
    expect(source.match(/secrets\.PERSONAL_TOKEN/g)).toHaveLength(file === 'full-validation' ? 2 + PREPARED_JOBS.length : 2);
    expect(config.env?.NPM_TOKEN ?? job.env?.NPM_TOKEN).toBe('');
    const install = job.steps.find((step: Step) => step.name === 'install dependencies');
    expect(install.run).toBe('pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile');
    expect(install.env).toEqual({ NPM_TOKEN: '${{ secrets.PERSONAL_TOKEN }}' });
    const installIndex = job.steps.indexOf(install);
    expect(job.steps[installIndex + 1].run).toBe('pnpm rebuild');
    expect(JSON.stringify(job.steps)).not.toMatch(/gh run cancel|github\.token/);
    expectNoCredentialOutside(job.steps, [install]);
  });

  it.each(PREPARED_JOBS)('ci %s receives the package secret only as the prepare-workspace input', (jobName) => {
    const { config } = read('full-validation');
    const job = config.jobs[jobName];
    expect(job.permissions).toEqual(CI_CREDENTIAL_PERMISSIONS);
    expect(job.env).toBeUndefined();
    const prepares = job.steps.filter((step: Step) => step.uses === PREPARE_WORKSPACE);
    expect(prepares).toHaveLength(1);
    expect(prepares[0].with).toEqual({ 'npm-token': '${{ secrets.PERSONAL_TOKEN }}' });
    expect(job.steps.filter((step: Step) => step !== prepares[0] && /secrets\./.test(JSON.stringify(step)))).toEqual([]);
    expect(JSON.stringify(job.steps)).not.toMatch(/gh run cancel|github\.token/);
    expectNoCredentialOutside(job.steps, []);
  });

  it('prepare-workspace hands the package secret only to the script-free install', () => {
    const source = readFileSync(new URL(`../../.github/actions/prepare-workspace/action.yml`, import.meta.url), 'utf8');
    const action = parse(source);
    expect(source).not.toMatch(/secrets\.|github\.token/);
    const steps: Step[] = action.runs.steps;
    const users = steps.filter(step => JSON.stringify(step).includes('inputs.npm-token'));
    expect(users).toHaveLength(1);
    const [install] = users;
    expect(install.run).toBe('pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile');
    expect(install.env).toEqual({ NPM_TOKEN: '${{ inputs.npm-token }}' });
    expect(steps[steps.indexOf(install) + 1]!.run).toBe('pnpm rebuild');
    for (const step of steps) {
      expect(step.run ?? '').not.toMatch(/(?:echo|printf|Set-Content|Add-Content).*\.npmrc/);
    }
  });

  it('preserves the protected matrix identities and isolated live-database gate', () => {
    const { config } = read('full-validation');
    expect(Object.keys(config.jobs)).toEqual(['platform-installed', 'database-live', 'gateway-e2e', 'test', 'coverage-merge', ...PREPARED_JOBS]);
    expect(config.jobs['platform-installed'].strategy.matrix.platform).toEqual(['onebot11', 'napcat', 'telegram', 'qq']);
    expect(config.jobs['platform-installed'].strategy['fail-fast']).toBe(true);
    expect(config.jobs['database-live'].permissions).toEqual({ contents: 'read' });
    expect(JSON.stringify(config.jobs['database-live'])).not.toMatch(/secrets\.|github\.token|gh run cancel/);
    // The slow gateway suite runs once, credential-free, outside the OS × Node matrix.
    expect(config.jobs['gateway-e2e'].permissions).toEqual({ contents: 'read' });
    expect(JSON.stringify(config.jobs['gateway-e2e'])).not.toMatch(/secrets\.|github\.token|gh run cancel|strategy/);
    expect(config.jobs['gateway-e2e'].steps.at(-1).run).toBe('pnpm test:e2e:gateway');
    expect(config.jobs['database-live'].services).toMatchObject({
      mysql: { image: 'mysql:8.4' },
      // The other supported MySQL servers share the job; their suites run after the main one.
      mysql80: { image: 'mysql:8.0', ports: ['3307:3306'] },
      mariadb11: { image: 'mariadb:11', ports: ['3308:3306'] },
      mariadb1011: { image: 'mariadb:10.11', ports: ['3309:3306'] },
      postgres: { image: 'postgres:17' },
      mongodb: { image: 'mongo:7' },
      redis: { image: 'redis:8' },
    });
    expect(config.jobs['coverage-merge'].permissions).toEqual({ contents: 'read' });
    expect(JSON.stringify(config.jobs['coverage-merge'])).not.toMatch(/secrets\.|github\.token|gh run cancel/);
    expect(config.jobs.test.name).toBeUndefined();
    const entries: Array<{ os: string; 'node-version': number; shard: number; 'total-shards': number }> = JSON.parse(testMatrices(config)[1]!);
    const osNodePairs = [...new Set(entries.map(entry => `test (${entry.os}, ${entry['node-version']})`))];
    expect(osNodePairs).toEqual([
      'test (ubuntu-latest, 24)', 'test (ubuntu-latest, 22)', 'test (ubuntu-latest, 26)',
      'test (windows-latest, 22)', 'test (windows-latest, 24)', 'test (windows-latest, 26)',
    ]);
    const node24 = entries.filter(entry => entry.os === 'ubuntu-latest' && entry['node-version'] === 24);
    expect(node24.map(entry => entry.shard)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(node24.every(entry => entry['total-shards'] === 6)).toBe(true);
    // A release batch runs exactly the Node 24 Linux legs, and coverage waits for all of them.
    expect(config.jobs.test.strategy.matrix.include).toMatch(/^\$\{\{ fromJSON\(inputs\.mode == 'release' &&/);
    expect(JSON.parse(testMatrices(config)[0]!)).toEqual(node24);
    expect(config.jobs['coverage-merge'].steps.some((step: Step) => step.run?.endsWith('--expected-shards 6'))).toBe(true);
    // A runtime that cannot install must not cancel the others (nightly runs lost every Linux result that way).
    expect(config.jobs.test.strategy['fail-fast']).toBe(false);
    expect(readFileSync(new URL('../../.npmrc', import.meta.url), 'utf8')).toContain('//npm.pkg.github.com/:_authToken=${NPM_TOKEN}');
  });
});
