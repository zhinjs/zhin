import { definePluginStore } from 'zhin.js';
import type { HtmlRendererService } from '@zhin.js/components/html';

export const linkPosterRendererStore = definePluginStore<HtmlRendererService>(
  'zhin.link-poster.renderer',
  'Generation-owned Link Poster renderer',
);
export const linkPosterRendererToken = linkPosterRendererStore;
