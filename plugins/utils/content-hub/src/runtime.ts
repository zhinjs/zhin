import { definePluginStore } from 'zhin.js';
import type { ContentHub } from './hub.js';
import type { PostDeckLink } from './link.js';

export interface ContentHubRuntime {
  readonly hub: ContentHub;
  readonly link: PostDeckLink;
  readonly config: { readonly postdeckPath: string; readonly eventsPath: string; readonly secured: boolean };
}

export const contentHubRuntimeToken = definePluginStore<ContentHubRuntime>('zhin.content-hub.runtime', 'PostDeck link and event hub of one content-hub instance');
