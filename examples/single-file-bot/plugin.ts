import { defineCommand } from 'zhin.js';

// 单文件和目录约定是同一种写法：每个能力都是一个 defineCommand(...)。
// 这里用导出名当命令名（export const hello → /hello）；
// 拆到 commands/hello/index.ts 时把 `export const hello =` 换成 `export default` 即可。

export const hello = defineCommand(
  () => 'Hello from single-file-bot! 👋 (试试发送 /status 查看运行状态)',
  { description: '打招呼' },
);

export const status = defineCommand(
  () => {
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const uptimeSec = Math.round(process.uptime());
    return `single-file-bot 运行中 | RSS ${rssMb}MB | Uptime ${uptimeSec}s`;
  },
  { description: '查看运行状态' },
);

export const 问候 = defineCommand(
  async ({ prompt }) => {
    const name = await prompt('怎么称呼你？');
    return name ? `你好，${name}！很高兴认识你（交互输入示例）` : '已取消输入';
  },
  { description: '交互式输入示例' },
);
