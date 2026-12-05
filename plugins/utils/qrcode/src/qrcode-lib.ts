import { generateQrCode } from 'zhin.js/qrcode';
import { QR_DEFAULT_SIZE, QR_MAX_SIZE, QR_MIN_SIZE } from './constants.js';

/**
 * Render `text` as a PNG data URL in this process. The content never leaves the host:
 * chat command, Agent tool and Console action all use this same local generator.
 */
export async function buildQrDataUrl(text: string, size = QR_DEFAULT_SIZE): Promise<string> {
  if (!Number.isInteger(size) || size < QR_MIN_SIZE || size > QR_MAX_SIZE) throw new TypeError(`QR size must be an integer between ${QR_MIN_SIZE} and ${QR_MAX_SIZE}`);
  return (await generateQrCode(text, { width: size })).toDataUrl();
}

export async function qrImageSegment(text: string, size = QR_DEFAULT_SIZE) {
  return [{ type: 'image' as const, data: { url: await buildQrDataUrl(text, size) } }];
}

/** `scan` hands the image URL to the decoding service: only plain http(s) URLs are forwarded. */
export function isScannableImageUrl(input: string): boolean {
  if (input.length > 2048) return false;
  try {
    const url = new URL(input);
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password && url.hostname.includes('.');
  } catch {
    return false;
  }
}
