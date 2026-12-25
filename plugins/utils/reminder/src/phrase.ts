import type { Locale } from 'zhin.js/i18n';

/*
 * A sentence either means exactly one time and one text, or it is left alone (the AI or a person reads
 * it): a reminder at a wrong time is worse than none. So the words right after a time must not change it
 * (`九点前`, `9:30 左右`, `九点到十点`), and the text must not start with another time (`两天后九点开会`).
 */
const NUMBER = '[0-9零〇一二两三四五六七八九十百千万]+';
const DAY_PART = '凌晨|早上|上午|中午|下午|傍晚|晚上';
const RELATIVE = `(?:半个?小时|${NUMBER}\\s?(?:秒钟?|分钟?|个?小时|天))\\s?(?:之后|以后|后)(?!\\s?(?:的|左右|到))`;
// `九点三十开会` and `九点钟开会` are outside the time grammar: no match, rather than a wrong time.
const LOCAL = `(?:今天|明天|后天)\\s?(?:凌晨|上午|中午|下午|晚上)?\\s?(?:\\d{1,2}:\\d{2}|${NUMBER}\\s?点(?:\\s?半|\\s?${NUMBER}\\s?分)?)(?!\\s?(?:[0-9零〇一二两三四五六七八九十半钟整多分刻左前后之以的到至或:：、~～—–-]))`;
const WHEN = `${RELATIVE}|${LOCAL}`;
// `明天九点提醒我一下`, `十分钟后提醒我行吗`: a request with nothing to remind of.
// Each word reads one way only (`好吗` is `好` + `吗`), or a long run of them would stall the match.
const FILLER = '(?:一下|一声|吧|呗|哦|噢|啊|呀|嘛|吗|么|呢|哈|啦|了|谢谢|行[吗么]|行不行|可以[吗么]|好不好|好)+[^\\p{L}\\p{N}]*$';
const TEXT = `(?!${FILLER})(?![\\s，,：:]|今天|明天|后天|${DAY_PART}|${NUMBER}\\s?点|\\d{1,2}[:：]\\d|[?？])(?=[^\\p{L}\\p{N}]{0,8}[\\p{L}\\p{N}])\\S.*`;
const GAP = '[\\s，,：:]{0,4}';
// `一下` is always part of the request, so what follows it is held to the rules for a text.
const ZH = `(?:请|麻烦)?提醒我\\s?(?<after>${WHEN})${GAP}(?<afterText>${TEXT})|(?<before>${WHEN})\\s?[，,]?\\s?(?:请|麻烦)?提醒我(?![们的])(?:一下(?!子)|(?!一下(?!子)))${GAP}(?<beforeText>${TEXT})`;
// Two-digit hours only: `at 5:00` may well mean the afternoon.
const EN = '[Rr]emind me (?<en>in \\d{1,9} (?:seconds?|minutes?|hours?|days?)|(?:today|tomorrow) at \\d{2}:\\d{2})(?: to |, )(?<enText>\\p{L}.*)';

/** `明天3点` is probably the afternoon; `明天03:00` and `明天九点` say what they mean. */
const UNCLEAR_HOUR = /^(?:今天|明天|后天)\s*(?:[1-7一二两三四五六七]\s?点|[1-7]:)/u;

/** One whole sentence, e.g. `提醒我十分钟后喝水`, `明天九点提醒我开会`, `remind me in 10 minutes to stretch`. */
export const REMINDER_PHRASE = new RegExp(`^(?:${ZH}|${EN})$`, 'u');

export interface ReminderPhrase {
  readonly when: string;
  readonly text: string;
  /** The grammar `when` is written in, whatever the sender's language is. */
  readonly locale: Locale;
  /** The hour may mean the morning or the afternoon: ask before saving. */
  readonly unclearHour: boolean;
}

export function readReminderPhrase(match: Readonly<RegExpExecArray> | undefined): ReminderPhrase | undefined {
  const groups = match?.groups;
  if (!groups) return undefined;
  const when = groups.after ?? groups.before ?? groups.en;
  const text = (groups.afterText ?? groups.beforeText ?? groups.enText)?.trim();
  if (!when || !text) return undefined;
  return { when, text, locale: groups.en ? 'en' : 'zh-CN', unclearHour: UNCLEAR_HOUR.test(when) };
}
