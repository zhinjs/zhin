import { command } from 'zhin.js/command';

export default command({
  description: 'Record a reminder request',
  params: { text: { type: 'string' } },
  execute: ({ params }) => `已记录提醒：${String(params.text)}`,
});
