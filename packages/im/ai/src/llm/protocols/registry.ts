import type { SdkFamily } from '../../providers/sdk-family.js';
import { anthropicDriver } from './anthropic/index.js';
import { googleGeminiDriver } from './google-gemini/index.js';
import { openAiChatDriver } from './openai-chat/index.js';
import { openAiResponsesDriver } from './openai-responses/index.js';
import type { LlmProtocolDriver, NativeProtocol } from './types.js';

export interface ProtocolDriverRegistry {
  get(protocol: NativeProtocol): LlmProtocolDriver;
  register(driver: LlmProtocolDriver): () => void;
  list(): readonly LlmProtocolDriver[];
}

export function createProtocolDriverRegistry(
  initial: readonly LlmProtocolDriver[] = [
    openAiChatDriver,
    openAiResponsesDriver,
    anthropicDriver,
    googleGeminiDriver,
  ],
): ProtocolDriverRegistry {
  const drivers = new Map<NativeProtocol, LlmProtocolDriver>(
    initial.map((driver) => [driver.protocol, driver]),
  );

  return {
    get(protocol) {
      const driver = drivers.get(protocol);
      if (!driver) {
        throw new Error(`No LLM protocol driver registered for protocol: ${protocol}`);
      }
      return driver;
    },
    register(driver) {
      const previous = drivers.get(driver.protocol);
      drivers.set(driver.protocol, driver);
      return () => {
        if (previous) drivers.set(driver.protocol, previous);
        else drivers.delete(driver.protocol);
      };
    },
    list() {
      return [...drivers.values()];
    },
  };
}

const defaultProtocolRegistry = createProtocolDriverRegistry();

export function getProtocolDriver(protocol: NativeProtocol): LlmProtocolDriver {
  return defaultProtocolRegistry.get(protocol);
}

export function registerProtocolDriver(driver: LlmProtocolDriver): () => void {
  return defaultProtocolRegistry.register(driver);
}

export function listProtocolDrivers(): readonly LlmProtocolDriver[] {
  return defaultProtocolRegistry.list();
}

export function resolveNativeProtocol(family: SdkFamily, api?: string): NativeProtocol {
  if (family === 'anthropic' || family === 'minimax') return 'anthropic';
  if (family === 'google') return 'google';
  if (family === 'openai' && api === 'responses') return 'openai-responses';
  return 'openai-chat';
}
