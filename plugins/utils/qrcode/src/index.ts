export { buildQrDataUrl, isScannableImageUrl, qrImageSegment } from './qrcode-lib.js';
export { QR_DEFAULT_SIZE, QR_HISTORY_LIMIT, QR_MAX_SIZE, QR_MIN_SIZE } from './constants.js';
export { QrCodeHistory, qrCodeHistoryStore, recordQrGeneration, type QrCodeHistoryItem, type QrCodeSource } from './history.js';
