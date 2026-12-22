/**
 * 通用网格按钮键盘构建器
 * 支持井字棋（3×3）、五子棋（15×15）、四子棋（7×6）等
 */
import { segment } from '@zhin.js/core';
import type { SendContent } from '@zhin.js/core/runtime';
import type { Locale } from '@zhin.js/kernel';
import { gameMessages } from './messages.js';
import type { ChoiceOption } from './choice-keyboard.js';
import { buildOrdinalFallbackMap } from './choice-label.js';

import { applyInteractionProfile } from './interaction-profiles.js';

export interface GridCell<T = unknown> {
  /** 单元格状态（游戏自定义，如 0=空, 1=X, 2=O） */
  state: T;
  /** 按钮显示文本 */
  label: string;
  /** 是否禁用（已落子或终局） */
  disabled: boolean;
  /** 高亮（胜利连线等） */
  highlight?: boolean;
}

export interface GridKeyboardOptions<T = unknown> {
  readonly locale?: Locale;
  /** 游戏前缀（如 'ttt', 'gomoku', 'c4'） */
  gamePrefix: string;
  /** 会话 ID */
  sessionId: string;
  /** 行数 */
  rows: number;
  /** 列数 */
  cols: number;
  /** 单元格数据，按行优先 [row * cols + col] */
  cells: GridCell<T>[];
  /** 状态行文本 */
  statusLine: string;
  /** 是否终局（全部按钮禁用） */
  terminal?: boolean;
  /** 完全不带文本棋盘。一般不需要设置：文本棋盘只在按钮降级为文本时出现。 */
  omitAsciiBoard?: boolean;
  /** 文本棋盘渲染器（可选）：结果放进 `fallback.text`，只在端点不渲染按钮、键盘降级为文本时显示。 */
  renderAscii?: (cells: GridCell<T>[], rows: number, cols: number, highlight?: number[]) => string;
  /** 高亮的单元格索引（胜利连线等） */
  highlight?: number[];
  /** fallback 提示文本 */
  fallbackHint?: string;
  /** 终局时在棋盘下方追加的选项（如「再来一局」，不受 terminal 禁用） */
  postChoices?: ChoiceOption[];
  /** postChoices 使用的 profile，默认 terminal */
  postChoicesProfile?: 'terminal';
  /** terminal 私聊 auto-enter */
  channelType?: string;
  /**
   * 数字回复的编号方式：`sequential`（默认，可落子格子依次 1..n）或 `position`
   * （按棋盘位置行优先 1..rows×cols，已占格子的号码不复用，例如井字棋 1–9）。
   */
  numbering?: 'sequential' | 'position';
  /** 正文末尾的统一回复提示「回复序号或按钮文字也可以」（默认有可点按钮时添加；`false` 不加）。 */
  replyHint?: 'ordinal-or-label' | false;
}

/**
 * 构建 fallback 数字映射（仅可落子的格子）
 */
export function buildGridFallbackMap(
  gamePrefix: string,
  sessionId: string,
  cells: GridCell[],
  numbering: 'sequential' | 'position' = 'sequential',
): Record<string, string> {
  const map: Record<string, string> = {};
  let n = 1;
  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i];
    if (cell && !cell.disabled) {
      map[String(numbering === 'position' ? i + 1 : n)] = `${gamePrefix}:${sessionId}:${i}`;
      n++;
    }
  }
  return map;
}

/**
 * 构建网格按钮键盘消息内容
 */
export function buildGridKeyboard<T>(options: GridKeyboardOptions<T>): SendContent {
  const {
    gamePrefix,
    sessionId,
    rows,
    cols,
    cells,
    statusLine,
    terminal,
    omitAsciiBoard,
    renderAscii,
    highlight,
    fallbackHint,
    postChoices,
    postChoicesProfile = 'terminal',
    channelType,
    numbering = 'sequential',
    replyHint = 'ordinal-or-label',
  } = options;

  const buttonRows: ReturnType<typeof segment.button>[][] = [];

  for (let r = 0; r < rows; r++) {
    const row: ReturnType<typeof segment.button>[] = [];
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c;
      const cell = cells[i];
      if (!cell) {
        throw new RangeError(`Missing grid cell at index ${i}`);
      }
      row.push(
        segment.button({
          id: `c${i}`,
          label: cell.label,
          payload: `${gamePrefix}:${sessionId}:${i}`,
          disabled: terminal || cell.disabled,
          style: cell.highlight ? 'primary' : 'secondary',
        }),
      );
    }
    buttonRows.push(row);
  }

  const fallback = buildGridFallbackMap(gamePrefix, sessionId, cells, numbering);

  const textLines = [statusLine];
  // 前导换行：部分适配器把相邻文本段直接拼接，棋盘首行不能接在状态行后面。
  const boardText = !omitAsciiBoard && renderAscii ? `\n${renderAscii(cells, rows, cols, highlight)}` : undefined;

  if (postChoices?.length) {
    buttonRows.push(
      postChoices.map((choice) => {
        const base = segment.button({
          id: choice.id,
          label: choice.label,
          payload: `${gamePrefix}:${sessionId}:${choice.id}`,
          disabled: choice.disabled ?? false,
          style: choice.style ?? 'primary',
        });
        return segment.button(
          applyInteractionProfile(base.data, {
            profile: postChoicesProfile,
            channelType,
          }),
        );
      }),
    );
    // postChoices 编号从可落子格子数（按位置编号时从格子总数）后续起，避免覆盖格子数字映射
    const after = numbering === 'position' ? cells.length + 1 : Object.keys(fallback).length + 1;
    Object.assign(fallback, buildOrdinalFallbackMap(gamePrefix, sessionId, postChoices, after));
  }

  const actionable = (!terminal && cells.some(cell => !cell.disabled))
    || (postChoices ?? []).some(choice => !choice.disabled);
  if (replyHint && actionable) textLines.push(gameMessages(options.locale)('replyOrdinalOrLabel'));

  const parts = [
    segment.text(textLines.join('\n')),
    segment.keyboard(buttonRows, {
      fallback: fallbackHint || boardText || Object.keys(fallback).length > 0
        ? {
            hint: fallbackHint ?? gameMessages(options.locale)('chooseNumber'),
            map: fallback,
            ...(boardText ? { text: boardText } : {}),
          }
        : undefined,
    }).toElement(),
  ];

  return parts;
}

/**
 * 解析网格 payload：`{prefix}:{sessionId}:{cellIndex}`
 */
export function parseGridPayload(
  payload: string,
  expectedPrefix?: string,
): { prefix: string; sessionId: string; cell: number } | null {
  const m = /^([a-z0-9_]+):([^:]+):(\d+)$/i.exec(payload);
  if (!m) return null;
  const [, prefix, sessionId, rawCell] = m;
  if (!prefix || !sessionId || rawCell === undefined) return null;
  if (expectedPrefix && prefix !== expectedPrefix) return null;
  const cell = Number(rawCell);
  if (!Number.isInteger(cell) || cell < 0) return null;
  return { prefix, sessionId, cell };
}

/**
 * 解析按钮 ID 格式：`c{cellIndex}`（QQ 等平台 action 可能只回传 button_id）
 */
export function parseCellButtonId(value: string): number | null {
  const m = /^c(\d+)$/.exec(value);
  if (!m) return null;
  const rawCell = m[1];
  if (rawCell === undefined) return null;
  const cell = Number(rawCell);
  if (!Number.isInteger(cell) || cell < 0) return null;
  return cell;
}
