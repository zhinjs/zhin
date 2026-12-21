import { command } from 'zhin.js/command';

export default command({
  description: 'Stable IM command smoke',
  execute: () => [
    'Hello from minimal-bot.',
    'Try /card to render the status component.',
    'Try /jsx or jsx? to preview JSX command and middleware replies.',
    'Type commands directly in this terminal.',
  ].join('\n'),
});
