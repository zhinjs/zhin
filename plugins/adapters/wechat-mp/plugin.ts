import { definePlugin } from 'zhin.js';
import { createWechatMpConsoleRpc } from './src/console.js';

export default definePlugin({
  name: 'wechat-mp',
  messageTemplates: false,
  configUpdate: { featurePaths: [['nickname'], ['profile'], ['endpoints']] },
  setup(context) {
    // 运行中 endpoint 注册表（wechat-mp endpoint list 的"运行中"数据源）
    return {
      consoleRpc: createWechatMpConsoleRpc(context.resources, () => context.config.get()),
    };
  },
});
