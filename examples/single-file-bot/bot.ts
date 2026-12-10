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
  '改昵称',
  async ({ prompt }) => {
    const nickname = await prompt('你想改成什么昵称？');
    return nickname ? `已把昵称设为「${nickname}」` : '已取消改昵称';
  },
  { description: '交互式修改昵称' },
);
