import { definePlugin } from 'zhin.js';
import { createHtmlRenderer } from '@zhin.js/components/html';
import { linkPosterRendererStore } from './src/runtime.js';

export default definePlugin({
  name: 'link-poster',
  messageTemplates: false,
  setup(context) {
    linkPosterRendererStore.provide(context, createHtmlRenderer());
  },
});
