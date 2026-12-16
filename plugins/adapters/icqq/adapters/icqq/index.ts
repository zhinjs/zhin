/**
 * Convention entry: discover `adapters/icqq/index.ts` → defineAdapter.
 */
import { defineAdapter, resolvePlatformRole } from 'zhin.js/adapter';
import { IcqqAdapter } from '../../src/adapter.js';
import type { IcqqEndpointConfig } from '../../src/protocol.js';

export { IcqqEndpoint } from '../../src/endpoint.js';
export type { IcqqEndpointOptions } from '../../src/endpoint.js';

/** Group reactions take QQ system face ids. Private chats have none. */
const ICQQ_REACTIONS = [
  { value: '76', label: '赞' }, { value: '66', label: '爱心' }, { value: '124', label: 'OK' },
  { value: '99', label: '鼓掌' }, { value: '144', label: '喝彩' }, { value: '320', label: '庆祝' },
  { value: '319', label: '比心' }, { value: '299', label: '牛啊' }, { value: '297', label: '拜谢' },
  { value: '182', label: '笑哭' }, { value: '179', label: 'doge' }, { value: '264', label: '捂脸' },
  { value: '271', label: '吃瓜' }, { value: '269', label: '暗中观察' }, { value: '268', label: '问号脸' },
  { value: '270', label: 'emm' }, { value: '106', label: '委屈' }, { value: '285', label: '摸鱼' },
  { value: '104', label: '哈欠' }, { value: '267', label: '头秃' }, { value: '326', label: '生气' },
];

/** QQ group mute: 1 minute to 30 days (0 lifts it, which is the `unmute` action). */
const ICQQ_MUTE_SECONDS = { min: 60, max: 2592000 } as const;

export default defineAdapter<IcqqEndpointConfig>({
  capabilities: ['inbound', 'outbound'],
  // ADR 0058: a person answers QR / slider / device-lock / SMS / identity challenges; the Endpoint
  // implements `login.relogin` and `login.refreshChallenge` (a new QR code in place).
  login: { mode: 'interactive', challenges: ['qrcode', 'slider', 'device', 'auth', 'sms'], relogin: true, refreshQr: true },
  profile: {
    default: {
      messaging: {
        segments: {
          // Canonical types formatOutboundBody encodes; markdown / keyboard degrade to text first.
          supported: ['text', 'mention', 'image', 'audio', 'video', 'file', 'reply', 'forward', 'face', 'dice', 'rps', 'share'],
          outboundMedia: ['base64', 'url', 'path'],
          interactive: 'text',
          reaction: { scopes: ['group'], values: ICQQ_REACTIONS },
          model: {
            share: {
              fields: ['description', 'image', 'audio', 'platform'],
              hint: 'renders as a QQ link card. For a song, set audio to the playable link, image to the cover, description to the artist and platform to its music service (qq, netease, kugou, kuwo or migu), copied from tool results; leave a field "" when you have no real value.',
            },
          },
        },
        mention: { user: true },
        quote: true,
        recall: { timeLimitSeconds: 120 },
        forward: {},
      },
      scene: { roles: { owner: 'owner', admin: 'admin', member: 'member' } },
      actions: {
        recall: { scopes: ['private', 'group'], params: { timeLimitSeconds: 120 } },
        quoteReply: { scopes: ['private', 'group'] },
        forward: { scopes: ['private', 'group'] },
        poke: { scopes: ['private', 'group'] },
      },
      delivery: { send: true, proactive: true, spool: false },
    },
    private: {
      // A private chat has no reactions, so feedback is a short status message.
      feedback: { mode: 'status-message', text: '⏳' },
      events: { emit: ['message.recalled', 'poke'] },
    },
    group: {
      messaging: { reaction: { emojis: ICQQ_REACTIONS.map((item) => item.value) } },
      scene: {
        groupInfo: true,
        memberProfile: true,
        // ADR 0056 §1：群消息 sender.role → sender.platform.standing；QQ 群无原生角色 / 权限位。
        platformStanding: { standing: true },
        // ADR 0056 §1：机器人自身在群内的地位（get_group_member_info self），供 bot:* permit。
        selfStanding: { standing: true },
        card: true,
        title: true,
        mute: { durationSeconds: ICQQ_MUTE_SECONDS, all: true },
      },
      actions: {
        // Own messages need no role; recalling others' needs an admin (narrowed in resolveCapabilities).
        recall: { scopes: ['private', 'group'], params: { timeLimitSeconds: 120, others: true } },
        reaction: { scopes: ['group'], params: { emojis: ICQQ_REACTIONS.map((item) => item.value), own: true, others: true, cancellable: true } },
        mute: { scopes: ['group'], requiresRole: 'admin', params: { durationSeconds: ICQQ_MUTE_SECONDS } },
        unmute: { scopes: ['group'], requiresRole: 'admin' },
        muteAll: { scopes: ['group'], requiresRole: 'admin' },
        kick: { scopes: ['group'], requiresRole: 'admin' },
        setCard: { scopes: ['group'], requiresRole: 'admin' },
        setTitle: { scopes: ['group'], requiresRole: 'owner' },
        setAdmin: { scopes: ['group'], requiresRole: 'owner' },
        essence: { scopes: ['group'], requiresRole: 'admin' },
        announce: { scopes: ['group'], requiresRole: 'admin' },
        invite: { scopes: ['group'] },
      },
      events: {
        emit: ['member.joined', 'member.left', 'member.role_changed', 'member.muted', 'message.recalled', 'poke'],
      },
      feedback: { mode: 'reaction', emoji: '⏳' },
      prompt: {
        text: '被禁言或不是管理员时不要尝试管理类操作；头衔和设/撤管理员只有群主能做；邀请只能邀请你的好友。',
      },
    },
    channel: {
      // Guild channels: text and media in and out; no recall, poke, forward, reaction or management actions.
      messaging: { recall: false },
      actions: {
        recall: false,
        poke: false,
        forward: false,
      },
      feedback: { mode: 'none' },
    },
  },
  resolveCapabilities({ capabilities, facts }) {
    if (!capabilities.actions?.recall) return undefined;
    const role = resolvePlatformRole(capabilities.scene, facts.bot?.platformRole);
    // Unknown role fails closed, like every other role-gated action.
    if (role === 'owner' || role === 'admin') return undefined;
    return { actions: { recall: { params: { others: false } } } };
  },
  createAdapter: context => new IcqqAdapter(context),
});
