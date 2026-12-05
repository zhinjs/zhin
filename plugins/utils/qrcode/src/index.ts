export { buildQrDataUrl, isScannableImageUrl, qrImageSegment } from './qrcode-lib.js';
export { QR_DEFAULT_SIZE, QR_HISTORY_LIMIT, QR_MAX_SIZE, QR_MIN_SIZE } from './constants.js';
export { QrCodeHistory, qrCodeHistoryStore, beginQrGeneration, type PendingQrGeneration, type QrCodeHistoryItem, type QrCodeSource } from './history.js';
