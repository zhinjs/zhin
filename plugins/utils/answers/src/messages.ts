import { createTranslator } from 'zhin.js/i18n';

export const messages = createTranslator({
  "zh-CN": {
    conversation: '这个指令需要在真实会话里使用。',
    disabled: '当前未启用科目一小测（enableDrivingQuiz: false）。',
    fun: '😴 好无聊？请听题！',
    driving: '🚗 科目一小测，请听题！',
    answer: '直接回复 {letters} 作答，{seconds} 秒内有效。',
    correct: '✅ 答对了！',
    incorrect: '❌ 答错了，正确答案是 {answer}',
    drivingFooter: '\n（原创题面，依据公开法规整理，仅供娱乐参考，以现行规定为准）',
    bookTitle: '📖 答案之书',
    bookUsage: '用法：{command} <问题>\n例如：{command} 今天要不要出去走走',
    bookIntro: '心里默念问题后发送，书会翻开一页给你答案。',
    bookReply: '📖 你问：{question}\n✨ 答案之书：{answer}',
  },
  en: {
    conversation: 'Use this command in a chat conversation.',
    disabled: 'The driving theory quiz is disabled (enableDrivingQuiz: false).',
    fun: '😴 Time for a trivia question! (Chinese question bank)',
    driving: '🚗 Chinese driving theory quiz (Chinese question bank)',
    answer: 'Reply with {letters} within {seconds} seconds.',
    correct: '✅ Correct!',
    incorrect: '❌ Incorrect. The answer is {answer}',
    drivingFooter: '\n(Original questions based on public Chinese traffic regulations; for entertainment and reference. Current regulations take precedence.)',
    bookTitle: '📖 Book of Answers (Chinese answer collection)',
    bookUsage: 'Usage: {command} <question>\nExample: {command} Should I go for a walk today?',
    bookIntro: 'Think of your question and send it. The book will reveal an answer in Chinese.',
    bookReply: '📖 Your question: {question}\n✨ Book of Answers (Chinese): {answer}',
  },
});
