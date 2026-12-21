import { createTranslator, type Locale } from 'zhin.js/i18n';
import type { SendContent } from '@zhin.js/core/runtime';
import {
  buildGridKeyboard,
  buildGridFallbackMap,
  parseGridPayload,
  parseCellButtonId as parseButtonId,
  channelKey,
  type GridCell,
} from '@zhin.js/game-kit';
import {
  asciiBoard,
  cellLabel,
  type Board,
  type Cell,
  EMPTY,
  X,
  O,
} from './engine.js';

/** 游戏前缀（用于 payload） */
export const TTT_PREFIX = 'ttt';

export { channelKey };

/** 将井字棋棋盘转为通用 GridCell 数组 */
function boardToCells(board: Board, highlight?: number[]): GridCell<Cell>[] {
  const highlightSet = new Set(highlight ?? []);
  return board.map((cell, i) => ({
    state: cell,
    label: cell === EMPTY ? '·' : cellLabel(cell),
    disabled: cell !== EMPTY,
    highlight: highlightSet.has(i),
  }));
}

/** 井字棋 ASCII 棋盘渲染器（适配 GridCell） */
function renderTttAscii(
  cells: GridCell<Cell>[],
  rows: number,
  cols: number,
  highlight?: number[],
): string {
  const board = cells.map((c) => c.state);
  return asciiBoard(board as Board, highlight);
}

export function buildBoardInteractive(options: {
  locale?: Locale;
  sessionId: string;
  board: Board;
  statusLine: string;
  turnMark: Cell;
  terminal?: boolean;
  omitAsciiBoard?: boolean;
  highlight?: number[];
  channelType?: string;
}): SendContent {
  const { sessionId, board, statusLine, terminal, omitAsciiBoard, highlight, channelType } = options;

  return buildGridKeyboard({
    locale: options.locale,
    gamePrefix: TTT_PREFIX,
    sessionId,
    rows: 3,
    cols: 3,
    cells: boardToCells(board, highlight),
    // 进行中：明说回复 1–9 按棋盘位置落子（#1250 game-button-label-text-not-accepted）。
    statusLine: terminal ? statusLine : `${statusLine}\n${messages(options.locale)('text1')}`,
    terminal,
    omitAsciiBoard,
    renderAscii: renderTttAscii,
    highlight,
    numbering: 'position',
    replyHint: terminal ? 'ordinal-or-label' : false,
    postChoices: terminal
      ? [{ id: 'restart', label: messages(options.locale)('text2'), style: 'primary' }]
      : undefined,
    channelType,
  });
}

export function buildFallbackMap(sessionId: string, board: Board): Record<string, string> {
  return buildGridFallbackMap(TTT_PREFIX, sessionId, boardToCells(board), 'position');
}

export function parseTttPayload(payload: string): { sessionId: string; cell: number } | null {
  const result = parseGridPayload(payload, TTT_PREFIX);
  if (!result) return null;
  if (result.cell > 8) return null;
  return { sessionId: result.sessionId, cell: result.cell };
}

/** QQ 等平台回调可能只带 button_id（如 c4），不含 ttt: 前缀 payload */
export function parseCellButtonId(value: string): number | null {
  const cell = parseButtonId(value);
  if (cell === null || cell > 8) return null;
  return cell;
}

export function markName(mark: Cell): string {
  return mark === X ? '✕' : '○';
}

const messages = createTranslator({
  "zh-CN": {
    text1: "回复 1–9 在对应位置落子（左上为 1，右下为 9）",
    text2: "🔄 再来一局",
  },
  en: {
    text1: "Reply 1–9 to place a piece (1 = top left, 9 = bottom right)",
    text2: "🔄 Play again",
  },
});
