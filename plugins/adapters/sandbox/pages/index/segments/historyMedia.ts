/**
 * #1250 sandbox-history-image-as-raw: replayed history keeps a media segment whose bytes were never
 * stored (inline `data:` / base64 media, or a link the history route does not expose) without its
 * media. {@link markUnsavedHistoryMedia} flags such a segment so it reads as "not available in history", not as a
 * broken link or `[raw]`.
 */
export const SANDBOX_HISTORY_UNSAVED = 'sandboxHistoryUnsaved';

export type SandboxHistoryMediaKind = 'image' | 'video' | 'audio' | 'file';

/** Interface copy keys (`sandboxText`) per media kind. */
export const SANDBOX_UNSAVED_MEDIA_LABELS: Readonly<Record<SandboxHistoryMediaKind, string>> = {
  image: '[图片（历史中不可显示）]', video: '[视频（历史中不可显示）]', audio: '[音频（历史中不可显示）]', file: '[文件（历史中不可显示）]',
};

const nonEmpty = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

/** A replayed media segment without any media gets the unsaved flag; every other segment is unchanged. */
export function markUnsavedHistoryMedia<T extends { readonly type: string; readonly data: Readonly<Record<string, unknown>> }>(segment: T): T {
  const kind = segment.type === 'record' || segment.type === 'voice' ? 'audio' : segment.type;
  if (!Object.hasOwn(SANDBOX_UNSAVED_MEDIA_LABELS, kind)) return segment;
  const { data } = segment;
  const media = data.media && typeof data.media === 'object' ? data.media as { value?: unknown } : undefined;
  if (nonEmpty(media?.value) || ['url', 'file', 'src', 'href', 'base64'].some(key => nonEmpty(data[key]))) return segment;
  return { ...segment, data: { ...data, [SANDBOX_HISTORY_UNSAVED]: true } };
}
