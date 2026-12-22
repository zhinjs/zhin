import { createTranslator, resolveLocale, type Locale } from 'zhin.js/i18n';
/**
 * GitHub App Bot workflow handlers (Installation Token identity).
 */
import type { Message } from 'zhin.js';
import { currentCommMessage } from '../../../../src/current-comm-message.js';
import {
  formatChannelContext,
  parseMessageChannel,
  resolveWorkspaceBranch,
} from '../../../../src/github-channel-context.js';
import type { GithubEndpoint } from '../../../../src/endpoint.js';
import localeZhCN from '../../../../src/locales/zh-CN.json' with { type: 'json' };
import localeEn from '../../../../src/locales/en.json' with { type: 'json' };

function requireBotGh(client: GithubEndpoint, locale?: Locale) {
  const gh = client;
  if (!gh?.isAppAuth) {
    throw new Error(t(locale)('appRequired'));
  }
  return gh;
}

async function resolveCommMessage(commMessage?: Message, locale?: Locale): Promise<Message> {
  const msg = commMessage ?? await currentCommMessage();
  if (!msg) throw new Error(t(locale)('contextRequired'));
  return msg;
}

function resolveChannel(msg: Message, repo?: string, locale?: Locale) {
  const ctx = parseMessageChannel(msg);
  if (ctx) return ctx;
  if (repo) {
    throw new Error(t(locale)('channelRequiredForRepo', { repo }));
  }
  throw new Error(t(locale)('channelRequired'));
}

export async function executeGithubPrepareWorkspace(
  args: { repo?: string },
  client: GithubEndpoint,
  commMessage?: Message,
  preference?: Locale,
) {
  const msg = await resolveCommMessage(commMessage, preference);
  const locale = resolveLocale(preference ?? msg.locale);
  const ctx = resolveChannel(msg, args.repo, locale);
  const gh = requireBotGh(client, locale);
  const wm = client.workspaceManager;
  const { branch, base } = await resolveWorkspaceBranch(gh, ctx, locale);
  const repoPath = await wm.checkoutBranch(ctx.repo, branch, base, locale);
  return [
    t(locale)('workspaceReady'),
    `📁 ${repoPath}`,
    t(locale)('branch', { branch, base }),
    `📍 ${formatChannelContext(ctx)}`,
  ].join('\n');
}

export async function executeGithubPatchFile(
  args: { repo?: string; path: string; content: string; message: string; branch?: string },
  client: GithubEndpoint,
  commMessage?: Message,
  preference?: Locale,
) {
  const msg = await resolveCommMessage(commMessage, preference);
  const locale = resolveLocale(preference ?? msg.locale);
  const ctx = resolveChannel(msg, args.repo, locale);
  const gh = requireBotGh(client, locale);
  const { branch } = args.branch
    ? { branch: args.branch }
    : await resolveWorkspaceBranch(gh, ctx, locale);

  const existing = await gh.getFileContent(ctx.repo, args.path, branch);
  const sha = existing.ok ? existing.data.sha : undefined;
  const r = await gh.createOrUpdateFile(
    ctx.repo,
    args.path,
    args.content,
    args.message,
    { branch, sha },
  );
  if (!r.ok) {
    return t(locale)('fileFailed', { error: JSON.stringify(r.data) });
  }
  const url = r.data.content?.html_url ?? r.data.commit?.html_url ?? '';
  return t(locale)('fileUpdated', { path: args.path, branch }) + (url ? `\n🔗 ${url}` : '');
}

export async function executeGithubPushBranch(
  args: { repo?: string; branch?: string; message: string },
  client: GithubEndpoint,
  commMessage?: Message,
  preference?: Locale,
) {
  const msg = await resolveCommMessage(commMessage, preference);
  const locale = resolveLocale(preference ?? msg.locale);
  const ctx = resolveChannel(msg, args.repo, locale);
  const gh = requireBotGh(client, locale);
  const wm = client.workspaceManager;
  const branch = args.branch ?? (await resolveWorkspaceBranch(gh, ctx, locale)).branch;
  const result = await wm.commitAndPush(ctx.repo, branch, args.message, locale);
  return `✅ ${result}\n📍 ${ctx.repo} @ \`${branch}\``;
}

export async function executeGithubCreatePr(
  args: { repo?: string; title: string; body?: string; head?: string; base?: string },
  client: GithubEndpoint,
  commMessage?: Message,
  preference?: Locale,
) {
  const msg = await resolveCommMessage(commMessage, preference);
  const locale = resolveLocale(preference ?? msg.locale);
  const ctx = resolveChannel(msg, args.repo, locale);
  const gh = requireBotGh(client, locale);
  const resolved = await resolveWorkspaceBranch(gh, ctx, locale);
  const head = args.head ?? resolved.branch;
  const base = args.base ?? resolved.base;
  const r = await gh.createPullRequest(ctx.repo, args.title, head, base, args.body);
  if (!r.ok) {
    return t(locale)('prFailed', { error: JSON.stringify(r.data) });
  }
  return t(locale)('prCreated', { number: r.data.number, url: r.data.html_url });
}

const t = createTranslator({ "zh-CN": localeZhCN.agents.github.skills["github-repository"].handlers, en: localeEn.agents.github.skills["github-repository"].handlers });
