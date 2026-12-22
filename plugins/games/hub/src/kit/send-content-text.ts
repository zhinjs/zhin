/**
 * Extract plain text from SendContent for text-only game paths: buttons are skipped, a keyboard
 * contributes only its text fallback (`fallback.text`, e.g. the board).
 */

export function plainTextFromSendContent(content: unknown): string {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(plainTextFromSendContent)
      .filter((s) => s.length > 0)
      .join('\n');
  }
  if (typeof content === 'object' && content !== null && 'type' in content) {
    const seg = content as { type: unknown; data?: { text?: unknown; label?: unknown; fallback?: { text?: unknown } } };
    if (seg.type === 'text') return String(seg.data?.text ?? '');
    if (seg.type === 'keyboard') return typeof seg.data?.fallback?.text === 'string' ? seg.data.fallback.text : '';
    // buttons / other segments omitted in text-only mode
    return '';
  }
  return '';
}
