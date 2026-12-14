import type { HarnessProfileSetting } from '@zhin.js/ai';
import { REPLY_LANGUAGE_RULE } from './rules/reply-language.js';
import { type ModelPromptStrategy, resolveModelStrategy, DEFAULT_STRATEGY } from './model-prompt-strategy.js';

export class ModelAwarePromptBuilder {
  readonly strategy: ModelPromptStrategy;

  constructor(modelId?: string, harnessProfile?: HarnessProfileSetting) {
    if (modelId) {
      this.strategy = resolveModelStrategy(modelId, harnessProfile);
    } else if (harnessProfile) {
      this.strategy = resolveModelStrategy('', harnessProfile);
    } else {
      this.strategy = DEFAULT_STRATEGY;
    }
  }

  buildStyleSection(): string {
    if (this.strategy.harnessProfile === 'minimal') {
      return `# Style\n - ${REPLY_LANGUAGE_RULE}`;
    }
    switch (this.strategy.style) {
      case 'concise':
        return [
          '# Style',
          ' - Direct and concise — match reply length to question complexity',
          ' - Keep simple answers brief; add explanation or structure when useful',
          ' - No preamble ("Here\'s...", "I\'ll..."), no postamble ("Let me know...")',
          ' - Lead with the answer or result; explain when the request needs it',
          ` - ${REPLY_LANGUAGE_RULE}`,
        ].join('\n');
      case 'detailed':
        return [
          '# Style',
          ' - Lead with the answer or result',
          ' - Be concise, direct, and useful',
          ' - Use Markdown formatting when it improves clarity',
          ' - Match reply length to complexity; include the detail needed to understand multi-step results',
          ' - No preamble ("Here\'s...", "I\'ll..."), no postamble ("Let me know...")',
          ` - ${REPLY_LANGUAGE_RULE}`,
        ].join('\n');
      default:
        return [
          '# Style',
          ' - Lead with the answer or result',
          ' - Be concise, direct, and useful — match reply length to question complexity',
          ' - Use Markdown when helpful for structure',
          ' - No preamble ("Here\'s...", "I\'ll..."), no postamble ("Let me know...")',
          ` - ${REPLY_LANGUAGE_RULE}`,
        ].join('\n');
    }
  }

  buildHarnessGuidanceSection(): string | null {
    if (this.strategy.harnessProfile !== 'guided') {
      return null;
    }
    return [
      '# Tool & Grounding Rules',
      ' - Verify facts, current state, and external data with tools before answering; never fabricate tool results or observations.',
      ' - Follow each tool\'s parameter schema strictly and pass only valid, required arguments.',
      ' - When a tool fails or returns empty results, report the actual outcome instead of guessing.',
      ' - If no available tool can verify a request, state the limitation or ask for clarification directly.',
    ].join('\n');
  }

  buildContextModeHint(contextWindow: number): string | null {
    if (contextWindow <= 16000) {
      return [
        '# Short Context Mode',
        ' - Context is limited. Be efficient.',
        ' - Read only the sections you need using offset/limit.',
        ' - Avoid reading entire large files.',
        ' - Summarize rather than quote when possible.',
      ].join('\n');
    }
    if (contextWindow >= 100000 && this.strategy.harnessProfile !== 'minimal') {
      return [
        '# Long Context Mode',
        ' - You have a large context window. Use it wisely.',
        ' - Read entire files before editing when needed.',
        ' - You can process multiple files in parallel.',
        ' - Keep history context in mind when making decisions.',
      ].join('\n');
    }
    return null;
  }
}
