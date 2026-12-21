import { command } from 'zhin.js';

command(
  'hello',
  () => 'Hello from single-file-bot! 👋 (试试发送 /status 查看运行状态)',
  { description: '打招呼' },
);

command(
  'status',
  () => {
    const rssMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
    const uptimeSec = Math.round(process.uptime());
    return `single-file-bot 运行中 | RSS ${rssMb}MB | Uptime ${uptimeSec}s`;
  },
  { description: '查看运行状态' },
);

command(
  '问候',
  async ({ prompt }) => {
    const name = await prompt('怎么称呼你？');
    return name ? `你好，${name}！很高兴认识你（交互输入示例）` : '已取消输入';
  },
  { description: '交互式输入示例' },
);
