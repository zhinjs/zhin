import { definePlugin, pluginConsoleRpcToken } from 'zhin.js';
import { createDouyinLiveConsoleRpc } from './src/console.js';

/**
 * Plugin Runtime:
 * - Adapter: `adapters/douyin-live` 连抖音直播弹幕 WebSocket（非官方协议，Experimental），声明 `liveDanmaku`。
 * - 出站默认 `sendMode: off`（只听不说）；`direct` 尚无稳定可测的发送接口，返回 `not_implemented`。
 * - Page: `pages/index` → 「抖音直播弹幕」：直播间监听状态、签名配置与 endpoint 增删。
 */
export default definePlugin({
  name: 'douyin-live',
  messageTemplates: false,
  configUpdate: { featurePaths: [['nickname'], ['profile'], ['endpoints']] },
  setup(context) {
    context.resources.provide(
      pluginConsoleRpcToken,
      createDouyinLiveConsoleRpc(context.resources, () => context.config.get()),
    );
  },
});
