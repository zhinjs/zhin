import { command } from 'zhin.js/command';

export default command({
  description: 'Plugin Runtime smoke — reply pong',
  execute: () => 'pong',
});
