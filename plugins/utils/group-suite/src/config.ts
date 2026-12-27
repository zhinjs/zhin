import { definePluginStore, type DeliveryTarget } from 'zhin.js';
import type { CardSkinName } from '@zhin.js/components';
import { normalizeWelcomeConversations } from './welcome-scope.js';

export interface GroupSuiteConfig {
  keywordReply: boolean;
  /** Explicitly volatile keywords for demos without a persistent Database Host. */
  ephemeralKeywords: boolean;
  /** Empty disables group member welcomes. An outbound template: `${sender.name}` is the new member, `${bot.menu}` the account's menu entry. */
  welcomeMessage: string;
  /** Send a visual welcome card image + quick check-in button instead of plain text (off by default). */
  welcomeCard: boolean;
  /** Empty disables group member leave broadcasts. An outbound template: `${sender.name}` is the member who left. */
  leaveMessage: string;
  /** Minimum interval (ms) between member join/leave broadcasts per group & event kind (0 = no throttle). */
  memberNoticeCooldownMs: number;
  /** Omitted preserves all groups; [] disables member join/leave broadcasts. Each address matches exactly. */
  welcomeConversations?: readonly DeliveryTarget[];
  /** Forward incoming group join requests into the target group so group owners & admins can approve/reject them. */
  joinRequestApproval: boolean;
  /** Retention window (ms) for pending in-group join requests before automatic expiry. */
  joinRequestTtlMs: number;
  basePointsMin: number;
  basePointsMax: number;
  streakBonus: number;
  streakCap: number;
  rankSize: number;
  teachMaxPerGroup: number;
  teachCooldownMs: number;
  teachAllowRegex: boolean;
  teachPageSize: number;
  /** Visual card skin preset for check-in, stats, and analysis cards. */
  cardSkin: CardSkinName;
}

export const DEFAULT_GROUP_SUITE_CONFIG: GroupSuiteConfig = {
  keywordReply: false,
  ephemeralKeywords: false,
  welcomeMessage: '',
  welcomeCard: false,
  leaveMessage: '',
  memberNoticeCooldownMs: 0,
  joinRequestApproval: false,
  joinRequestTtlMs: 24 * 60 * 60 * 1000,
  basePointsMin: 10,
  basePointsMax: 30,
  streakBonus: 5,
  streakCap: 50,
  rankSize: 10,
  teachMaxPerGroup: 200,
  teachCooldownMs: 3000,
  teachAllowRegex: false,
  teachPageSize: 10,
  cardSkin: 'aurora',
};

export function resolveGroupSuiteConfig(
  raw: Partial<GroupSuiteConfig> | undefined,
): GroupSuiteConfig {
  return {
    ...DEFAULT_GROUP_SUITE_CONFIG,
    ...raw,
    ...(raw?.welcomeConversations === undefined ? {} : {
      welcomeConversations: normalizeWelcomeConversations(raw.welcomeConversations),
    }),
  };
}

/** Effective configuration per message / notice (ADR 0050 / 0055): global < adapter < endpoint < conversation. */
export interface GroupSuiteConfigResolver {
  configFor(target: unknown): Readonly<Partial<GroupSuiteConfig>>;
}
export const groupSuiteConfigStore = definePluginStore<GroupSuiteConfigResolver>(
  'zhin.group-suite.config', 'Layered group-suite configuration for one conversation');

/**
 * Settings for one capability call: the conversation's effective config when the resolver is
 * provided (Plugin setup), else the global view. `target` is the message or notice being handled.
 */
export function groupSuiteConfigFor(context: {
  readonly config?: Partial<GroupSuiteConfig>;
  readonly has?: (token: typeof groupSuiteConfigStore) => boolean;
  readonly use: (token: typeof groupSuiteConfigStore) => GroupSuiteConfigResolver;
}, target: unknown): GroupSuiteConfig {
  const resolver = target !== undefined && context.has?.(groupSuiteConfigStore) ? context.use(groupSuiteConfigStore) : undefined;
  return resolveGroupSuiteConfig({ ...(context.config ?? {}), ...(resolver?.configFor(target) ?? {}) });
}
