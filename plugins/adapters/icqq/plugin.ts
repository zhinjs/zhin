import { definePlugin } from 'zhin.js';
import { createIcqqConsoleRpc } from './src/console.js';
import { registerIcqqExecRule } from './src/exec-rule-registration.js';

export default definePlugin({
  name: 'icqq',
  messageTemplates: false,
  configUpdate: { featurePaths: [['nickname'], ['profile'], ['endpoints']] },
  async setup(context) {
    const disposeExecRule = await registerIcqqExecRule();
    return {
      consoleRpc: createIcqqConsoleRpc(() => context.config.get()),
      dispose: disposeExecRule,
    };
  },
});
