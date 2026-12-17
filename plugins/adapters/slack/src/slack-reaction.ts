/**
 * Slack 回应名（`reactions.add` 的 name，不含冒号）与 Unicode 表情互转。
 *
 * Console 和工具传的多是 Unicode 表情（👍），Slack 只认名字（`thumbsup`）；收到的回应事件也只带名字。
 * 能对上的一律换成 Unicode，Console 里按表情显示，自己点的回应与平台回推的同一个回应也能合并。
 * 对不上的（工作区自定义表情等）保留名字。
 */
const SLACK_EMOJI: ReadonlyArray<readonly [emoji: string, name: string, ...aliases: string[]]> = [
  ['👍', 'thumbsup', '+1'], ['👎', 'thumbsdown', '-1'], ['❤️', 'heart'], ['😂', 'joy'], ['🎉', 'tada'],
  ['👀', 'eyes'], ['🙏', 'pray'], ['🔥', 'fire'], ['👏', 'clap'], ['😄', 'smile'], ['😆', 'laughing', 'satisfied'],
  ['😁', 'grin'], ['😅', 'sweat_smile'], ['🤣', 'rolling_on_the_floor_laughing'], ['😊', 'blush'],
  ['🙂', 'slightly_smiling_face'], ['😉', 'wink'], ['😍', 'heart_eyes'], ['🥰', 'smiling_face_with_3_hearts'],
  ['🤩', 'star-struck'], ['🥳', 'partying_face'], ['😎', 'sunglasses'], ['🙃', 'upside_down_face'],
  ['😐', 'neutral_face'], ['😕', 'confused'], ['😢', 'cry'], ['😭', 'sob'], ['😱', 'scream'], ['😡', 'rage'],
  ['🤔', 'thinking_face'], ['🙈', 'see_no_evil'], ['🤦', 'face_palm', 'facepalm'], ['🤷', 'shrug'],
  ['💀', 'skull'], ['👻', 'ghost'], ['💩', 'hankey', 'poop', 'shit'], ['✅', 'white_check_mark'],
  ['✔️', 'heavy_check_mark'], ['❌', 'x'], ['⚠️', 'warning'], ['❓', 'question'], ['❗', 'exclamation', 'heavy_exclamation_mark'],
  ['💡', 'bulb'], ['⏳', 'hourglass_flowing_sand'], ['⏰', 'alarm_clock'], ['👌', 'ok_hand'],
  ['🙌', 'raised_hands'], ['🚀', 'rocket'], ['💯', '100'], ['💪', 'muscle'], ['👋', 'wave'], ['🤝', 'handshake'],
  ['✌️', 'v'], ['🤞', 'crossed_fingers', 'hand_with_index_and_middle_fingers_crossed'], ['🫡', 'saluting_face'],
  ['⭐', 'star'], ['✨', 'sparkles'], ['⚡', 'zap'], ['💥', 'boom', 'collision'], ['💛', 'yellow_heart'],
  ['💚', 'green_heart'], ['💙', 'blue_heart'], ['💜', 'purple_heart'], ['💔', 'broken_heart'],
  ['🍻', 'beers'], ['☕', 'coffee'], ['🍕', 'pizza'], ['🍰', 'cake'], ['🎁', 'gift'], ['🏆', 'trophy'],
];

/** Lookup key for a Unicode emoji: without variation selectors (❤ and ❤️ are the same reaction). */
function emojiKey(emoji: string): string {
  return emoji.replace(/\uFE0F/gu, '');
}

const UNICODE_TO_SLACK = new Map<string, string>(SLACK_EMOJI.map(([emoji, name]) => [emojiKey(emoji), name]));
const SLACK_TO_UNICODE = new Map<string, string>(
  SLACK_EMOJI.flatMap(([emoji, ...names]) => names.map((name) => [name, emoji] as const)),
);

/** 将 activity-feedback / 工具 / Console 入参规范为 Slack reactions.add 的 name（不含冒号）。 */
export function normalizeSlackReactionName(emoji: string): string {
  const trimmed = emoji.trim();
  if (!trimmed) return 'hourglass_flowing_sand';
  const mapped = UNICODE_TO_SLACK.get(emojiKey(trimmed));
  if (mapped) return mapped;
  if (trimmed.startsWith(':') && trimmed.endsWith(':') && trimmed.length > 2) {
    return trimmed.slice(1, -1);
  }
  return stripColons(trimmed);
}

/** Drops leading and trailing `:` (a linear scan, not a backtracking regex). */
function stripColons(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === ':') start++;
  while (end > start && text[end - 1] === ':') end--;
  return text.slice(start, end);
}

/**
 * Slack 回应事件里的名字 → Console / 会话记录里的回应：已知的换成 Unicode 表情（肤色变体并入基础表情），
 * 其余保留名字。
 */
export function slackReactionToEmoji(name: string): string {
  const trimmed = stripColons(name.trim());
  const base = trimmed.split('::')[0] ?? trimmed;
  return SLACK_TO_UNICODE.get(base) ?? trimmed;
}
