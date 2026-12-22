import { describe, expect, it } from 'vitest';
import { checkBashCommandSafety, extractBashReadPaths } from '../../src/security/file-policy.js';
import { validateNetworkCommandUrl } from '../../src/security/network-policy.js';
import { runTurnToolPolicies } from '../../src/security/policy-facade.js';
import type { TurnContext } from '../../src/turn/turn-context.js';

const URL_ = 'https://example.com';

function decide(command: string) {
  const turn = {
    identity: { turnId: 't1', sessionKey: 's1', operationId: 'op1', agentId: 'a1' },
    origin: { kind: 'im', platform: 'qq' },
    principal: { subjectId: 'user-1', roles: ['owner'] },
    policy: {
      shell: { preset: 'network' },
      network: { enabled: true },
      filesystem: { access: 'read-write', workspaceRoot: process.cwd(), workingDirectory: process.cwd() },
    },
    signal: new AbortController().signal,
    ports: {},
  } as unknown as TurnContext;
  return runTurnToolPolicies({ turn, tool: { name: 'bash', description: 'bash', execute: async () => '' }, input: { command } });
}

describe('network commands whose target the URL check cannot see', () => {
  it.each([
    `curl -K cfg ${URL_}`, `curl -sSLK cfg ${URL_}`, `curl --config=cfg ${URL_}`, `curl --conf cfg ${URL_}`,
    `curl --unix-socket /run/x.sock ${URL_}`, `curl --resolve example.com:443:127.0.0.1 ${URL_}`,
    `curl --connect-to ::127.0.0.1:80 ${URL_}`, `curl --variable x@notes ${URL_}`, `curl -n ${URL_}`,
    `curl -H @notes ${URL_}`, `curl --data-b @notes ${URL_}`, `curl --js @notes ${URL_}`, `curl --netrc-file notes ${URL_}`, `wget -L -i notes ${URL_}`, `wget --cookie -i notes ${URL_}`, `curl --upload notes ${URL_}`, `wget --post-fi=notes ${URL_}`,
    `curl -x socks5://0x7f000001:1080 ${URL_}`, `curl -w @notes ${URL_}`, `curl --url-query a@notes ${URL_}`,
    `curl -x 127.0.0.1:8080 ${URL_}`, `curl --url 127.0.0.1 ${URL_}`,
    `curl file:///srv/notes ${URL_}`, `curl file:/srv/notes ${URL_}`, `curl gopher://example.com ${URL_}`,
    'curl http://{127.0.0.1,example.com}/', 'curl http://127.0.0.[1-9]/', 'curl http://$H/', `curl $U ${URL_}`,
    `CURL_HOME=. curl ${URL_}`,
    `wget -i list ${URL_}`, `wget -e robots=off ${URL_}`, `wget --use-askpass=x ${URL_}`,
    `dig -f notes ${URL_}`,
  ])('refuses %s', async (command) => {
    expect(validateNetworkCommandUrl(command).safe).toBe(false);
    expect((await decide(command)).status).toBe('denied');
  });

  it.each([
    `curl -sSL -H 'Accept: application/json' '${URL_}/api?x=1'`,
    `curl -b a=b -c jar -o out.html ${URL_}/[1-3].html`,
    `curl -X POST -d '{"a":1}' -H "Content-Type: application/json" ${URL_}`,
    `curl -w '%{http_code}' -s --connect-timeout 5 --max-time 10 --compressed --retry 2 ${URL_}`,
    `curl -fsS example.com:8080/x ${URL_}`, `curl ${URL_}/{a,b}`, `LC_ALL=C curl ${URL_}`, `curl -s --url ${URL_}/a@b`,
    `curl --data '{"email":"a@b.c"}' ${URL_}`,
    `curl -d '{"process": [${Array(9).fill('{"id":1,"v":"x"}').join(',')}]}' ${URL_}`,
    `curl -c jar -b jar ${URL_}`, `curl -d '-n' ${URL_}`, `curl --proxy-user 'u:p{x}' ${URL_}`,
    `wget --post-data '{"a":1}' ${URL_}`, `wget --accept '*.{jpg,png}' -r ${URL_}`,
    `wget -qO- ${URL_}`, `wget -nv --no-check-certificate -O a.html ${URL_}`, `timeout 5 curl ${URL_}`,
  ])('keeps %s working without a confirmation', async (command) => {
    expect(validateNetworkCommandUrl(command)).toEqual({ safe: true });
    expect((await decide(command)).status).toBe('allowed');
  });

  it('accepts a public IPv6 literal', () => {
    expect(validateNetworkCommandUrl("curl -g 'https://[2606:4700::1111]:8443/'")).toEqual({ safe: true });
  });
});

describe('sensitive reads spelled with shell syntax', () => {
  it.each([
    'cat ".e""nv"', 'cat .e\\nv', 'cat .e?v', 'cat .en[v]', 'cat .env*', 'cat {.env,x}', 'cat ~/.s?h/config',
    'cat /etc/pass*', 'cat //etc/shad*', 'grep --file=.e?v x', 'grep --regex=. .e?v', 'grep -A 2 -rn x .e?v', 'cat ../../../etc/shad*', 'cat /et?/pass*', 'tr a b < ".e"nv',
  ])('still asks before %s', async (command) => {
    expect(await decide(command)).toMatchObject({ status: 'approval_required', policy: 'bash-sensitive-read' });
  });

  it.each([
    'cat /proc/self/environ', 'cat /pro?/1/environ', 'cat /proc/$PPID/environ', 'cd /proc/self && cat environ',
    'jq -n env', "jq -n '$ENV'", "jq --arg a b -n 'env.PATH'", 'cd /proc/1; cat envi*', 'cat //proc/1/envir?n', `jq -rn '"\\(env.HOME)"'`, 'jq --library-path . -n env', 'jq -n --arg f -f env', "jq -n $'1 # c\\n| env'",
    `true ${'{a,b}'.repeat(12)}; cat /proc/1/environ`, "awk 'BEGIN{for (k in ENVIRON) print k}'",
  ])('refuses the environment dump %s', (command) => {
    expect(checkBashCommandSafety(command).safe).toBe(false);
  });

  it.each([
    'cat src/*.ts', 'wc -l *.json', 'cat .github/workflows/*.yml', 'head -20 .eslintrc*',
    "find . -name '*.ts'", 'cat docs/environ.md', 'wc -l ../*/*', 'grep -rn foo ../*/*', "jq -r --arg n v '.a[] | .key' f.json",
    "jq --arg n v '. | .env' f.json", 'rg -t ts "obj .key" src', `grep -rn --include '*.ts' "a .env" src`, 'grep -e "obj .key" src', 'grep -rn "source .env" scripts', "grep -rn 'load .env' src", 'cat /proc/net/*', 'cat /proc/sys/vm/*',
    "jq '{name, env, image}' a.json", "jq '.a[] | {name, env}' a.json", 'jq . env.json', 'ag --ignore lib "load .env" src', "jq '{env: .a}' package.json",
    "jq -r '.scripts[\"env\"]' package.json", "jq --arg env x '.a == $env' package.json",
  ])('does not add a confirmation to %s', async (command) => {
    expect((await decide(command)).status).toBe('allowed');
  });

  it('stays fast on words with a huge number of readings and asks before running them', async () => {
    for (const word of [`${'{a,b}'.repeat(12)}${'/.e*'.repeat(5)}`, '.e*/'.repeat(2500), `${'{'.repeat(20000)}${'}'.repeat(20000)}`,
      `${'{a,b}'.repeat(12)}${'{x}'.repeat(1666)}`, `/proc/${'*'.repeat(20000)}/x/e*q${'{a,b}'.repeat(5)}`, `/proc/${'*'.repeat(40000)}/x/e*q`,
      `${'x*/'.repeat(13000)}q${'{a,b}'.repeat(8)}`, `cred${'*'.repeat(40000)}q${'{a,b}'.repeat(8)}`,
      Array.from({ length: 4 }, () => `cred${'*'.repeat(10000)}q${'{a,b}'.repeat(8)}`).join(' ')]) {
      const started = performance.now();
      checkBashCommandSafety(`cat ${word}`);
      extractBashReadPaths(`cat ${word}`);
      expect(performance.now() - started).toBeLessThan(500);
    }
    expect(await decide(`cat ${'{a,b}'.repeat(12)}`)).not.toMatchObject({ status: 'allowed' });
  });
});
