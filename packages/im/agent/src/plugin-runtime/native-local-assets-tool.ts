import { defineAgentTool, toolFeatureId } from '@zhin.js/tool';
import { LegacyLocalImageScopeError, type LocalImageAssetStore } from '../media/local-image-assets.js';

export function createNativeLocalAssetsToolFeature(store: LocalImageAssetStore) {
  return Object.freeze({
    feature: toolFeatureId,
    name: 'get_local_assets',
    definition: defineAgentTool<Record<string, unknown>, unknown>({
      description: 'Inspect a private tool image (from any tool result: MCP, plugin, seam or builtin) by its asset_id from this conversation. Loads the image for the next model request, without publishing it. Original expires after 7 days. Never pass a filesystem path or base64.',
      minimalDescription: 'Load a private conversation image by its asset_id for inspection.',
      inputSchema: {
        type: 'object',
        properties: {
          asset_id: { type: 'string', description: 'Conversation asset ID from a prior tool result; never pass a filesystem path or base64' },
        },
        required: ['asset_id'],
      },
      requiresApproval: 'never',
      async execute(input, context) {
        try { return await store.inspect(String(input.asset_id), context, context.signal); }
        catch (error) {
          context.signal.throwIfAborted();
          if (error instanceof LegacyLocalImageScopeError) throw error;
          throw new Error('Local image is unavailable, expired or outside this conversation', { cause: error });
        }
      },
    }),
  });
}
