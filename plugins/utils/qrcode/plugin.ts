import {
  definePlugin,
  definePluginCapabilityGraph,
  definePluginConsoleRpc,
  PluginConsoleRpcError,
  pluginConsoleRpcToken,
  type PluginConsoleRpcInput,
} from 'zhin.js';
import { QR_DEFAULT_SIZE, QR_MAX_SIZE, QR_MIN_SIZE } from './src/constants.js';
import { QrCodeHistory, qrCodeHistoryStore, type QrCodeHistoryItem } from './src/history.js';
import { buildQrDataUrl } from './src/qrcode-lib.js';

export type { QrCodeHistoryItem } from './src/history.js';

export interface QrCodeConsoleStatus {
  readonly recentCount: number;
  readonly history: readonly QrCodeHistoryItem[];
}

export default definePlugin({
  name: 'qrcode',
  messageTemplates: false,
  capabilityGraph: definePluginCapabilityGraph({
    provides: [qrCodeHistoryStore, pluginConsoleRpcToken],
    features: {
      commands: ['gen', 'scan/[url]'],
      skills: ['qrcode'],
      tools: ['skill/qrcode/qrcode_generate'],
      pages: ['index'],
    },
  }),
  setup(context) {
    // One list for the chat command, the Agent tool and the Console action (#1250 qrcode-page-records).
    const history = qrCodeHistoryStore.provide(context, new QrCodeHistory());

    const rpc = definePluginConsoleRpc({
      // Day-to-day edits belong to operators; `:write` would otherwise infer `manage` (ADR 0049).
      permissions: [{ id: 'qrcode:write', level: 'operate', description: '生成二维码' }],
      status: {
        page: 'index',
        demo: true,
        requiredPermissions: ['qrcode:read'],
        handler() {
          return {
            recentCount: history.size,
            history: history.list(),
          };
        },
      },
      actions: {
        generate: {
          page: 'index',
          requiredPermissions: ['qrcode:write'],
          async handler(input: PluginConsoleRpcInput) {
            const rawText = typeof input.text === 'string' ? input.text.trim() : '';
            if (!rawText) {
              throw new PluginConsoleRpcError('invalid_input', '请输入要生成二维码的文本内容');
            }
            const rawWidth =
              input.width !== undefined && input.width !== null && input.width !== ''
                ? Number(input.width)
                : QR_DEFAULT_SIZE;
            const width =
              Number.isFinite(rawWidth) && rawWidth >= QR_MIN_SIZE && rawWidth <= QR_MAX_SIZE
                ? Math.round(rawWidth)
                : QR_DEFAULT_SIZE;
            // A clear while this generates wins: the finished generation is not recorded after it.
            const startedIn = history.generation;
            const dataUrl = await buildQrDataUrl(rawText, width);
            history.record('console', rawText, width, startedIn, { dataUrl });
            return {
              message: '二维码已生成',
              dataUrl,
              text: rawText,
            };
          },
        },
        'clear-history': {
          page: 'index',
          requiredPermissions: ['qrcode:write'],
          handler() {
            history.clear();
            return {
              message: '生成记录已清空',
            };
          },
        },
      },
    });

    return {
      consoleRpc: rpc,
    };
  },
});
