import { untrustedContent, type SendContent } from 'zhin.js';
import { ContentHubInputError, LEVEL_NAMES, describeHello, type ContentHub } from './hub.js';
import { PostDeckOfflineError, PostDeckTimeoutError, type PostDeckLink } from './link.js';

const REPLY_TRUST = Object.freeze({ source: 'content-hub:reply' });

/** Replies quote PostDeck / 自影 text (titles, reasons), so they are always sent literal. */
export async function hubReply(operation: () => Promise<string>): Promise<SendContent> {
  try {
    return untrustedContent(await operation(), REPLY_TRUST);
  } catch (error) {
    if (error instanceof ContentHubInputError || error instanceof PostDeckOfflineError || error instanceof PostDeckTimeoutError) {
      return untrustedContent(error instanceof PostDeckOfflineError ? 'PostDeck 离线：浏览器没开或扩展没连上 zhin' : error.message, REPLY_TRUST);
    }
    throw error;
  }
}

export async function statusText(hub: ContentHub, link: PostDeckLink, secured: boolean, now = Date.now()): Promise<string> {
  const lines: string[] = [];
  const last = link.lastHello;
  if (link.online && last) lines.push(`PostDeck 在线（${last.hello.version}）`);
  else if (last) lines.push(`PostDeck 离线，上次连接 ${ago(now - last.at)}`);
  else lines.push('PostDeck 还没连过来');
  if (last) lines.push(...describeHello(last.hello));
  if (!secured) lines.push('⚠ 没配置令牌，只接受本机连接');
  const subscriptions = await hub.subscriptions();
  lines.push(subscriptions.length
    ? `通知订阅：${subscriptions.length} 个会话`
    : '通知订阅：还没有，在要收通知的会话里发「内容 订阅」');
  const recent = await hub.recentEvents(1);
  if (recent[0]) lines.push(`最近事件：${ago(now - recent[0].receivedAt)}，${hub.describeEvent(recent[0]).split('\n')[0]}`);
  return lines.join('\n');
}

export function levelsText(levels: readonly (keyof typeof LEVEL_NAMES)[]): string {
  return levels.map(level => LEVEL_NAMES[level]).join('、');
}

function ago(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} 小时前` : `${Math.round(hours / 24)} 天前`;
}
