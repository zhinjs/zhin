import { readFileSync } from 'node:fs';
import {
  databaseHostToken,
  definePlugin,
  definePluginCapabilityGraph,
  logger,
  outboundHostToken,
  untrustedContent,
} from 'zhin.js';
import { httpHostToken } from '@zhin.js/host-http';
import { resolveContentHubConfig, type ContentHubConfig } from './src/config.js';
import { ContentHub } from './src/hub.js';
import { PostDeckLink } from './src/link.js';
import { contentHubRuntimeToken } from './src/runtime.js';
import { mountContentHub } from './src/transport.js';

const PLUGIN_VERSION = readPluginVersion();
const DROPPED_KEY = 'content-hub/postdeck-dropped';
const EVENT_TEXT_TRUST = Object.freeze({ source: 'content-hub:event' });

export default definePlugin<ContentHubConfig>({
  name: 'content-hub',
  requires: [databaseHostToken, outboundHostToken, httpHostToken],
  capabilityGraph: definePluginCapabilityGraph({
    provides: [contentHubRuntimeToken],
    injects: [databaseHostToken, outboundHostToken, httpHostToken],
    features: {
      commands: ['hub/events', 'hub/refresh', 'hub/status', 'hub/subscribe/[[levels]]', 'hub/unsubscribe'],
    },
  }),
  setup(context) {
    const config = resolveContentHubConfig(context.config.get());
    const warn = (message: string) => logger.warn(message);
    if (!config.postdeckToken) warn('内容中枢没有配置 postdeckToken：只接受本机回环连接');
    if (config.sharedToken) warn('内容中枢的事件 Webhook 沿用了 PostDeck 令牌；建议给自影单独配 eventsToken');
    const outbound = context.resources.use(outboundHostToken);
    if (!outbound.sendTarget) throw new Error('内容中枢需要支持精确 DeliveryTarget 的 Outbound Host');
    const sendTarget = outbound.sendTarget.bind(outbound);
    const state = context.resources.use(databaseHostToken).state;
    const hub = new ContentHub({
      state,
      // Event text comes from PostDeck / 自影 pages and titles: send it literal, never as a template.
      send: (target, text) => sendTarget(target, untrustedContent(text, EVENT_TEXT_TRUST)),
      isEnabledFor: target => context.isEnabledFor({ conversation: target }),
      warn,
      // `link` is created below; this only runs once events arrive.
      platformName: id => link.lastHello?.hello.platforms.find(p => p.id === id)?.name,
    });
    const link: PostDeckLink = new PostDeckLink({
      serverVersion: PLUGIN_VERSION,
      onHello: async hello => {
        logger.info(`PostDeck ${hello.version} 已连接，${hello.platforms.length} 个平台`);
        // `dropped` is PostDeck's running count: only tell about newly lost events, once.
        let lost = 0;
        await state.update<number>(DROPPED_KEY, previous => {
          const seen = previous ?? 0;
          // A smaller count means PostDeck was reinstalled or cleared: start over from the new value.
          lost = hello.droppedEvents > seen ? hello.droppedEvents - seen : 0;
          return hello.droppedEvents;
        });
        if (lost > 0) await hub.notice('normal', `⚠ PostDeck 离线期间有 ${lost} 条事件没存下，去 PostDeck 的发布记录里看看`);
      },
      onEvent: async event => { await hub.receive(event); },
      onDisconnect: () => logger.info('PostDeck 已断开'),
      warn,
    });
    const heartbeat = setInterval(() => link.tick(), 10_000);
    heartbeat.unref?.();
    const release = mountContentHub(context.resources.use(httpHostToken), config, link, hub, warn);
    contentHubRuntimeToken.provide(context, {
      hub, link,
      config: { postdeckPath: config.postdeckPath, eventsPath: config.eventsPath, secured: config.postdeckToken !== undefined },
    });
    return () => {
      clearInterval(heartbeat);
      link.stop();
      release();
    };
  },
});

function readPluginVersion(): string {
  try {
    const manifest = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: unknown };
    return typeof manifest.version === 'string' ? manifest.version : 'unknown';
  } catch {
    return 'unknown';
  }
}
