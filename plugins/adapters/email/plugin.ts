import { definePlugin } from 'zhin.js';
import { createEmailConsoleRpc } from './src/console.js';

export default definePlugin({
  name: 'email',
  messageTemplates: false,
  configUpdate: { featurePaths: [['nickname'], ['profile'], ['endpoints']] },
  setup(context) {
    return {
      consoleRpc: createEmailConsoleRpc(context.resources, () => context.config.get()),
    };
  },
});
