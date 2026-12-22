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
    `curl -H @notes ${URL_}`, `curl -b notes ${URL_}`, `curl -w @notes ${URL_}`, `curl --url-query a@notes ${URL_}`,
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
    `curl -fsS example.com:8080/x ${URL_}`, `curl ${URL_}/{a,b}`,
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
    'cat /etc/pass*', 'tr a b < ".e"nv',
  ])('still asks before %s', async (command) => {
    expect(await decide(command)).toMatchObject({ status: 'approval_required', policy: 'bash-sensitive-read' });
  });

  it.each([
    'cat /proc/self/environ', 'cat /pro?/1/environ', 'cat /proc/$PPID/environ', 'cd /proc/self && cat environ',
    'jq -n env', "jq -n '$ENV'", "jq --arg a b -n 'env.PATH'", "awk 'BEGIN{for (k in ENVIRON) print k}'",
  ])('refuses the environment dump %s', (command) => {
    expect(checkBashCommandSafety(command).safe).toBe(false);
  });

  it.each([
    'cat src/*.ts', 'wc -l *.json', 'cat .github/workflows/*.yml', 'head -20 .eslintrc*',
    "find . -name '*.ts'", 'cat docs/environ.md', 'jq . env.json', "jq '{env: .a}' package.json",
    "jq -r '.scripts[\"env\"]' package.json", "jq --arg env x '.a == $env' package.json",
  ])('does not add a confirmation to %s', async (command) => {
    expect((await decide(command)).status).toBe('allowed');
  });

  it('lists an ordinary operand once and as written', () => {
    expect(extractBashReadPaths('cat src/a.ts "b c" src/*.ts')).toEqual(['src/a.ts', '"b', 'b', 'c"', 'c', 'src/*.ts']);
  });
});
