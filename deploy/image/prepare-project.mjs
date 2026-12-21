// Turns the create-zhin-app project into the image's template (build time only):
// - drops `.env`: it holds the scaffold's random HTTP_TOKEN, which every container of the image
//   would share; the token comes from the container environment instead;
// - listens on every interface inside the container (`http.host: 0.0.0.0`): the gateway refuses
//   that without a bootstrap token or an owner, which the entrypoint makes sure of;
// - moves `typescript` to `dependencies`: the instance compiles Console pages and layouts with it,
//   and the container runs with NODE_ENV=production, where pnpm (Console plugin installs included)
//   drops devDependencies;
// - keeps the pnpm store (/app/.pnpm-store, used by Console plugin installs) out of git.
import { readFileSync, rmSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
if (!root) throw new Error('usage: node prepare-project.mjs <project-root>');

rmSync(join(root, '.env'), { force: true });

const configPath = join(root, 'zhin.config.yml');
const config = readFileSync(configPath, 'utf8');
// Lines of the top-level `http:` block (indented lines up to the next top-level key).
const httpBlock = /^http:[^\n]*\n((?:[ \t]+[^\n]*\n|\s*\n)*)/mu.exec(config.endsWith('\n') ? config : `${config}\n`)?.[1] ?? '';
if (/^[ \t]+host:/mu.test(httpBlock)) throw new Error('zhin.config.yml already sets http.host; update prepare-project.mjs');
const withHost = /^http:\r?\n/mu.test(config)
  ? config.replace(/^http:\r?\n/mu, 'http:\n  host: 0.0.0.0\n')
  : `${config.replace(/\n?$/u, '\n')}http:\n  host: 0.0.0.0\n  token: \${HTTP_TOKEN}\n`;
writeFileSync(configPath, withHost);

const manifestPath = join(root, 'package.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const typescript = manifest.devDependencies?.typescript;
if (typescript) {
  manifest.dependencies = { ...manifest.dependencies, typescript };
  delete manifest.devDependencies.typescript;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

const gitignore = join(root, '.gitignore');
if (!existsSync(gitignore) || !readFileSync(gitignore, 'utf8').split(/\r?\n/u).includes('.pnpm-store/')) {
  appendFileSync(gitignore, '.pnpm-store/\n');
}
