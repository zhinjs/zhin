import { defineCommand } from 'zhin.js/command';
import { raw } from '@zhin.js/core/runtime';
import { QR_DEFAULT_SIZE, QR_MAX_SIZE, QR_MIN_SIZE } from '../../src/constants.js';
import { beginQrGeneration } from '../../src/history.js';
import { buildQrDataUrl } from '../../src/qrcode-lib.js';

export default defineCommand({
  description: '根据文本或链接生成二维码图片', descriptionI18n: { en: "Generate a QR code image from text or a link" },
  alias: ['qrcode gen', '生成二维码'],
  preferredAliasI18n: { 'zh-CN': '生成二维码', en: 'qrcode gen' },
  params: { text: { type: 'text', min: 1, max: 2048, description: '二维码内容（可含空格）', descriptionI18n: { en: "QR code content (spaces allowed)" } } },
  options: { size: { type: 'integer', alias: 's', default: QR_DEFAULT_SIZE, min: QR_MIN_SIZE, max: QR_MAX_SIZE, description: '图片宽高（像素）', descriptionI18n: { en: "Image width and height in pixels" } } },
  execute: async ({ params, options, use }) => {
    // The Console page's recent count and table cover chat generations too (#1250 qrcode-page-records).
    const pending = beginQrGeneration({ use }, 'command');
    const url = await buildQrDataUrl(params.text, options.size);
    pending.record(options.size);
    return raw({ type: 'image', data: { url } });
  },
});
