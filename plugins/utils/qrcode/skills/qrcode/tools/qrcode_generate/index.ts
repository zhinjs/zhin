import { defineAgentTool } from '@zhin.js/tool';
import { z } from 'zod';
import { QR_DEFAULT_SIZE } from '../../../../src/constants.js';
import { beginQrGeneration } from '../../../../src/history.js';
import { buildQrDataUrl } from '../../../../src/qrcode-lib.js';

export default defineAgentTool<{ text: string }>({
  description: '根据文本或 URL 生成二维码图片',
  inputSchema: z.object({ text: z.string().min(1) }),
  keywords: ['二维码', 'QR', 'qrcode'],
  tags: ['qrcode', 'image'],
  async execute({ text }, context) {
    const pending = beginQrGeneration(context, 'agent');
    const url = await buildQrDataUrl(text, QR_DEFAULT_SIZE);
    pending.record(QR_DEFAULT_SIZE);
    return JSON.stringify([{ type: 'image', data: { url } }]);
  },
});
