import { join } from 'node:path';
import type { LoginAssist } from '@zhin.js/core';
import { Adapter, type EndpointCreationContext } from 'zhin.js/adapter';
import { WeixinIlinkEndpoint } from './endpoint.js';
import { resolveWeixinIlinkConfig, type WeixinIlinkEndpointConfig } from './protocol.js';
import type { WeixinIlinkClientEventMap } from './client.js';

export interface WeixinIlinkAdapterOptions {
  readonly loginAssist?: LoginAssist;
}

export class WeixinIlinkAdapter extends Adapter<WeixinIlinkEndpoint, WeixinIlinkEndpointConfig, WeixinIlinkClientEventMap> {
  readonly #loginAssist?: LoginAssist;

  constructor(options?: WeixinIlinkAdapterOptions) {
    super();
    this.#loginAssist = options?.loginAssist;
  }

  override get configurationIdentityFields(): readonly string[] { return ['id']; }
  override get configurationUpdateFields(): readonly string[] { return ['botToken', 'botAgent', 'baseUrl', 'cdnBaseUrl', 'longPollTimeoutMs', 'dataDir', 'logLevel']; }
  override get configurationIdentityProbeFields(): readonly string[] { return ['botToken', 'baseUrl', 'dataDir']; }
  protected override prepareConfiguration(input: WeixinIlinkEndpointConfig, identity: Readonly<{ instanceId: string }>): WeixinIlinkEndpointConfig {
    const config = resolveWeixinIlinkConfig(input);
    return { ...input, dataDir: join(config.dataDir, 'accounts', identity.instanceId) };
  }
  protected override validateConfiguration(config: WeixinIlinkEndpointConfig): void { resolveWeixinIlinkConfig(config); }
  protected createEndpoint(input: WeixinIlinkEndpointConfig, execution: EndpointCreationContext): WeixinIlinkEndpoint {
    const config = resolveWeixinIlinkConfig(input);
    return new WeixinIlinkEndpoint({
      id: execution.canonicalId,
      config,
      ...(this.#loginAssist ? { loginAssist: this.#loginAssist } : {}),
      endpointIdentity: {
        canonicalId: execution.canonicalId,
        instanceId: execution.instanceId,
        epoch: execution.epoch,
        incarnationId: execution.incarnationId,
      },
    });
  }
}

declare module '@zhin.js/feature-kit' {
  interface AdapterRegistry { readonly 'weixin-ilink': WeixinIlinkAdapter; }
}
