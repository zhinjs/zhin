import { definePlugin } from 'zhin.js';
import { createIpadWechatConsoleRpc } from './src/console.js';

/**
 * Adapter plugin entry. The adapter itself is discovered from adapters/ipad-wechat;
 * endpoint configuration comes from the bot config `ipad-wechat:` (see schema.json).
 * Display metadata lives in package.json#zhin.metadata only: the runtime refuses to load a
 * plugin that declares metadata.displayName in both the manifest and the code.
 */
export default definePlugin({
  name: 'ipad-wechat',
  messageTemplates: false,
  configUpdate: { featurePaths: [['nickname'], ['profile'], ['endpoints']] },
  setup(context) {
    return {
      consoleRpc: createIpadWechatConsoleRpc(context.resources, () => context.config.get()),
    };
  },
});
