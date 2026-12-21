import { createTranslator } from '@zhin.js/kernel';

export const activityMessages = createTranslator({
  "zh-CN": {
    queued: '⏳',
    active: '正在处理中...',
    thinking: '思考中...',
    schedule_start: '⏰ 定时任务执行中...',
    schedule_finish: '✅ 定时任务完成',
    schedule_error: '❌ 定时任务失败',
  },
  en: {
    queued: '⏳',
    active: 'Working...',
    thinking: 'Thinking...',
    schedule_start: '⏰ Scheduled task running...',
    schedule_finish: '✅ Scheduled task completed',
    schedule_error: '❌ Scheduled task failed',
  },
});
