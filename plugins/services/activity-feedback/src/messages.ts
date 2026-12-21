import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    iteration: '处理中 [{iteration}/{maxIterations}]...',
    toolCall: '调用工具：{tool}…',
    toolDone: '工具 {tool} 已完成，继续处理…',
    toolIncomplete: '工具 {tool} 未完成，继续处理…',
    thinking: '思考中...',
  },
  en: {
    iteration: 'Working [{iteration}/{maxIterations}]...',
    toolCall: 'Calling tool: {tool}…',
    toolDone: 'Tool {tool} completed; continuing…',
    toolIncomplete: 'Tool {tool} did not complete; continuing…',
    thinking: 'Thinking...',
  },
});
