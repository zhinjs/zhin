/**
 * Prompt module — system prompt builders, assembly, workspace templates.
 */

export {
  resolveWorkspacePrompt,
} from './workspace-prompt.js';
export type { WorkspacePromptRole } from './workspace-prompt.js';

export {
  FIXED_DISCIPLINE_RULES,
  buildUserMessageWithHistory,
  describePromptSectionsForDebug,
  buildRichSystemPrompt,
  buildLiteSystemPrompt,
  createDefaultPromptAssemblyRegistry,
  createBuiltinPromptSegments,
  createPromptSegmentRegistry,
  buildRichSystemPromptParts,
  enforcePromptBudget,
} from './system-prompt.js';
export type { RichSystemPromptContext, PromptSectionDebugInfo } from './system-prompt.js';
export {
  PromptAssemblyRegistry,
} from './prompt-assembly-registry.js';
export type {
  PromptAssemblyEntry,
  PromptAssemblySection,
  PromptSectionRegistry,
} from './prompt-assembly-registry.js';
export { promptAssemblyToken, promptSegmentToken } from './tokens.js';
export type { PromptSegmentSource } from './tokens.js';
export * from './segments/index.js';
export type { PromptAssemblyToken, PromptAssemblyResource } from './tokens.js';
export type { AgentPromptProfile } from './turn-prompt-profile.js';

export {
  defineAgentPromptSection,
  isPromptSectionIndex,
  PromptSectionIndex,
  promptSectionFeatureId,
} from '../feature/prompt-section/index.js';
export type {
  AgentPromptSectionDefinition,
  AgentPromptSectionInput,
  PromptProfile,
  PromptSectionDescriptor,
  PromptSectionLayer,
  PromptSectionRetention,
} from '../feature/prompt-section/index.js';

export {
  buildDisciplinedPrompt,
  describeAgentPathPromptSections,
  buildAgentPathSystemPrompt,
  buildChatPathSystemPrompt,
  buildAgentPathSystemPromptParts,
  buildChatPathSystemPromptParts,
  joinSystemPrompt,
  type SystemPromptSplit,
  buildMultimodalVisionSystemPrompt,
} from './assembly.js';

export * from './prompt-builder.js';
