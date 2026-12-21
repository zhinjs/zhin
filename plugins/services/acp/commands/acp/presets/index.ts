import { defineCommand } from 'zhin.js/command';
import { probeAllPresets } from '../../../src/presets.js';
import { formatPresetsReport } from '../../../src/runtime.js';

export default defineCommand({
  description: '查看主流 IDE/CLI 编程协作者预设、本机 CLI 检测结果与安装引导',
  descriptionI18n: { en: 'List mainstream IDE/CLI ACP presets, local CLI status, and install guides' },
  permit: ['owner@global'],
  async execute() {
    const presets = await probeAllPresets();
    return formatPresetsReport(presets);
  },
});
