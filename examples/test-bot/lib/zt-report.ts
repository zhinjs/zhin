import { segment } from "zhin.js";
import { buildZtReportHtml, ZT_REPORT_CANVAS, ZT_REPORT_WIDTH } from "./zt-report-card.js";
import type { ZtReportData } from "./zt-report-data.js";

export type { ZtReportData } from "./zt-report-data.js";
export {
  buildZtReportText,
  collectZtFallbackData,
  collectZtReportData,
} from "./zt-report-data.js";
export { buildZtReportHtml, ZT_REPORT_CANVAS, ZT_REPORT_WIDTH } from "./zt-report-card.js";
export type { ZtReportCardProps } from "./zt-report-card.js";

/** 系统状态卡片出站（html 段；装 @zhin.js/components 与 @pixel.js/shotium 自动出图，否则降级 text） */
export async function ztReportReply(
  data: ZtReportData,
  options?: { subtitle?: string }
) {
  return segment.html({
    html: await buildZtReportHtml(data, options),
    width: ZT_REPORT_WIDTH,
    backgroundColor: ZT_REPORT_CANVAS,
    fileName: "system-status.png",
  });
}
