import { middleware } from 'zhin.js/middleware';
import type { Message } from 'zhin.js';

export default middleware<Message>({
  handle({ input }, next) {
    if (input.content === 'jsx?') return <text>JSX ready：来自入站中间件</text>;
    return next();
  },
});
