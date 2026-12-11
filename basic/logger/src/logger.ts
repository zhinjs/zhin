import chalk from 'chalk'
import { performance } from 'node:perf_hooks'
import { format } from 'node:util'
import { WriteStream } from 'node:fs'
import {
  LogLevel,
  LOG_LEVEL_NAMES,
  parseLogLevel,
  isLogLevelEnabled,
  type LogLevel as LogLevelType,
  type LogLevelInput,
} from './log-level.js'
import { formatLogTable, type LogTableColumn, type FormatLogTableOptions } from './log-table.js'
import { formatLogPanel, type LogPanelLine } from './log-panel.js'
import { maskLogSecrets } from './log-masking.js'

export type { LogTableColumn, FormatLogTableOptions } from './log-table.js'
export type { LogPanelLine } from './log-panel.js'
export { formatLogTable, buildLogTableTotalsRow } from './log-table.js'
export { formatLogPanel, formatLogSection, formatChipList } from './log-panel.js'

export { LogLevel, LOG_LEVEL_NAMES } from './log-level.js'
export type { LogLevelInput } from './log-level.js'

/**
 * 日志级别颜色映射
 */
export const LOG_LEVEL_COLORS: Record<LogLevelType, (text: string) => string> = {
  debug: chalk.gray,
  info: chalk.blue,
  warn: chalk.yellow,
  error: chalk.red,
  silent: chalk.gray,
}

/**
 * Logger 名称颜色映射（循环使用）
 */
const NAME_COLORS = [
  chalk.cyan,
  chalk.magenta,
  chalk.green,
  chalk.yellow,
  chalk.blue,
  chalk.red
]

/**
 * 日志条目接口
 */
export interface LogEntry {
  level: LogLevelType
  name: string
  message: string
  timestamp: Date
  args: any[]
  error?: Error
}

/**
 * 日志格式化器接口
 */
export interface LogFormatter {
  format(entry: LogEntry): string
}

/**
 * 日志输出器接口
 */
export interface LogTransport {
  write(formatted: string): void
}

/**
 * Transport安全选项
 */
export interface TransportSecurityOptions {
  /** 是否移除ANSI转义序列 */
  removeAnsi?: boolean
  /** 是否脱敏敏感信息 */
  maskSensitive?: boolean
}

/**
 * 颜色函数类型
 */
export type ColorFunction = (text: string) => string

/**
 * Logger 颜色配置选项
 */
export interface LoggerColorOptions {
  /** 日志级别颜色映射（覆盖默认级别颜色） */
  levelColors?: Partial<Record<LogLevelType, ColorFunction>>
  /** Logger名称颜色（可以是单个颜色或颜色数组） */
  nameColor?: ColorFunction | ColorFunction[]
  /** 日期时间颜色 */
  dateColor?: ColorFunction
}

/**
 * Logger 配置选项
 */
export interface LoggerOptions {
  /** 日志级别 */
  level?: LogLevelInput
  /** 自定义格式化器 */
  formatter?: LogFormatter
  /** 输出器列表 */
  transports?: LogTransport[]
  /** 颜色配置 */
  colors?: LoggerColorOptions
  /** 性能选项 */
  performance?: {
    /** 最大子Logger数量（默认1000） */
    maxChildLoggers?: number
    /** 最大Timer数量（默认100） */
    maxTimers?: number
  }
}

/**
 * 安全工具类
 */
class LogSanitizer {
  private static readonly ANSI_REGEX = /\x1b\[[0-9;]*[mGKHF]/g
  /**
   * 移除ANSI转义序列
   */
  static removeAnsi(message: string): string {
    return message.replace(this.ANSI_REGEX, '')
  }

  /**
   * 脱敏敏感信息（规则见 {@link maskLogSecrets}）
   */
  static maskSensitive(message: string): string {
    // 与网关收集实例日志时的打码共用同一套规则（#1250）
    return maskLogSecrets(message)
  }
}

/**
 * {@link DefaultFormatter} 选项。
 */
export interface DefaultFormatterOptions {
  /**
   * 时间戳是否带日期（`[2026-11-15 16:22:15.448]`）。默认：stdout 不是终端时带日期（文件、管道、
   * 网关托管的实例日志），终端里保持 `[16:22:15.448]`（#1250）。
   */
  date?: boolean
}

/** 本地时间的 `YYYY-MM-DD`。 */
function formatLogDate(timestamp: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${timestamp.getFullYear()}-${pad(timestamp.getMonth() + 1)}-${pad(timestamp.getDate())}`
}

/** 本地时间的 `HH:mm:ss.SSS`。 */
function formatLogClock(timestamp: Date): string {
  const pad = (value: number, length = 2) => String(value).padStart(length, '0')
  return `${pad(timestamp.getHours())}:${pad(timestamp.getMinutes())}:${pad(timestamp.getSeconds())}.${pad(timestamp.getMilliseconds(), 3)}`
}

/**
 * 默认格式化器 - `[YYYY-MM-DD HH:mm:ss.SSS][LEVEL] [name] message`（终端里省略日期）。
 * 只负责格式化，不处理安全净化（由Transport处理）。解析见 {@link parseLogLine}。
 */
export class DefaultFormatter implements LogFormatter {
  private nameColorMap = new Map<string, ColorFunction>()
  private colorIndex = 0
  private readonly maxCacheSize = 1000
  
  // 可自定义的颜色配置
  private levelColors: Record<LogLevelType, ColorFunction>
  private nameColors: ColorFunction[]
  private dateColor: ColorFunction
  private readonly withDate: boolean

  constructor(colorOptions?: LoggerColorOptions, options: DefaultFormatterOptions = {}) {
    this.withDate = options.date ?? !(typeof process !== 'undefined' && process.stdout?.isTTY === true)
    // 初始化级别颜色（可覆盖默认值）
    this.levelColors = {
      ...LOG_LEVEL_COLORS,
      ...colorOptions?.levelColors
    }
    
    // 初始化名称颜色（可自定义）
    if (colorOptions?.nameColor) {
      this.nameColors = Array.isArray(colorOptions.nameColor) 
        ? colorOptions.nameColor 
        : [colorOptions.nameColor]
    } else {
      this.nameColors = NAME_COLORS
    }
    
    // 初始化日期颜色
    this.dateColor = colorOptions?.dateColor ?? chalk.gray
  }

  private getNameColor(name: string): ColorFunction {
    if (!this.nameColorMap.has(name)) {
      // 防止缓存无限增长
      if (this.nameColorMap.size >= this.maxCacheSize) {
        const entries = Array.from(this.nameColorMap.entries())
        this.nameColorMap.clear()
        // 保留最新的500个
        for (const [key, value] of entries.slice(-500)) {
          this.nameColorMap.set(key, value)
        }
      }

      this.nameColorMap.set(name, this.nameColors[this.colorIndex % this.nameColors.length])
      this.colorIndex++
    }
    return this.nameColorMap.get(name)!
  }

  format(entry: LogEntry): string {
    const { name, message, timestamp, error } = entry
    const level = parseLogLevel(entry.level)

    // [YYYY-MM-DD HH:mm:ss.SSS][LEVEL] [category] message（终端省略日期；category 空则省略该段）
    const time = formatLogClock(timestamp)
    const dateStr = this.dateColor(`[${this.withDate ? `${formatLogDate(timestamp)} ` : ''}${time}]`)

    const levelName = LOG_LEVEL_NAMES[level]
    const levelStr = this.levelColors[level](`[${levelName}]`)

    const category = displayLogCategory(name)
    const nameStr = category
      ? ` ${this.getNameColor(category)(`[${category}]`)}`
      : ''

    let result = `${dateStr}${levelStr}${nameStr} ${message}`

    // 如果是错误级别且有错误对象，添加堆栈信息
    if (level === LogLevel.ERROR && error && error.stack) {
      result += '\n' + this.levelColors[level](error.stack)
    }

    return result
  }
}

/** {@link parseLogLine} 的结果：一行 {@link DefaultFormatter} 输出的各段。 */
export interface ParsedLogLine {
  /** 本地日期 `YYYY-MM-DD`；终端格式（或升级前写入的行）没有日期。 */
  readonly date?: string
  /** 本地时间 `HH:mm:ss.SSS`。 */
  readonly time: string
  /** 带日期时的本地时刻；没有日期时为 undefined。 */
  readonly timestamp?: Date
  readonly level: LogLevelType
  /** `[name]` 段；名称为空的日志没有这一段。 */
  readonly category?: string
  readonly message: string
}

const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[mGKHF]`, 'g')
const LOG_LINE_PATTERN = /^\[(?:(\d{4})-(\d{2})-(\d{2}) )?((\d{2}):(\d{2}):(\d{2})\.(\d{3}))\]\[([A-Z]+)\](?: \[([^[\]]+)\])?(?: ([\s\S]*))?$/u
const LEVEL_BY_NAME: Readonly<Record<string, LogLevelType>> = Object.fromEntries(
  Object.entries(LOG_LEVEL_NAMES).map(([level, name]) => [name, level as LogLevelType]),
)

/**
 * 解析 {@link DefaultFormatter} 输出的一行（先去掉 ANSI 颜色）。日期段可有可无，因此终端格式、
 * 文件格式与升级前写入的行都能解析；不是这种格式的行（堆栈、第三方输出、表格续行）返回 undefined。
 * 消息本身以 `[x]` 开头且日志名为空时，`[x]` 会被当作 category，与格式本身的歧义一致。
 */
export function parseLogLine(line: string): ParsedLogLine | undefined {
  const match = LOG_LINE_PATTERN.exec(line.replace(ANSI_PATTERN, '').replace(/\r$/u, ''))
  if (!match) return undefined
  const level = LEVEL_BY_NAME[match[9]!]
  if (!level) return undefined
  const [year, month, day, time, hours, minutes, seconds, millis] = match.slice(1, 9)
  const timestamp = year
    ? new Date(Number(year), Number(month) - 1, Number(day), Number(hours), Number(minutes), Number(seconds), Number(millis))
    : undefined
  return {
    ...(year ? { date: `${year}-${month}-${day}` } : {}),
    time: time!,
    ...(timestamp && !Number.isNaN(timestamp.getTime()) ? { timestamp } : {}),
    level,
    ...(match[10] ? { category: match[10] } : {}),
    message: match[11] ?? '',
  }
}

/** 展示用 category；空名不输出 CATEGORY 段。兼容历史 `Zhin:` / 裸 `Zhin`。 */
export function displayLogCategory(name: string | undefined | null): string {
  if (!name || name === 'Zhin') return ''
  return name.replace(/^Zhin:/u, '')
}

/**
 * 控制台输出器 - 开发友好，默认保留颜色和完整信息
 */
export class ConsoleTransport implements LogTransport {
  constructor(private securityOptions?: TransportSecurityOptions) {}

  write(formatted: string): void {
    let output = formatted

    // 控制台输出的安全处理（默认不脱敏，便于开发调试）
    const removeAnsi = this.securityOptions?.removeAnsi ?? false
    const maskSensitive = this.securityOptions?.maskSensitive ?? false

    if (removeAnsi) {
      output = LogSanitizer.removeAnsi(output)
    }

    if (maskSensitive) {
      output = LogSanitizer.maskSensitive(output)
    }

    // 直接使用 console.log，保持与 console.info 一致的行为
    console.log(output)
  }
}

/**
 * 文件输出器 - 生产安全，默认去除颜色和脱敏
 */
export class FileTransport implements LogTransport {
  constructor(
    private stream: WriteStream, 
    private securityOptions?: TransportSecurityOptions
  ) {}

  write(formatted: string): void {
    let output = formatted

    // 文件输出的安全处理（默认脱敏，保护生产环境）
    const removeAnsi = this.securityOptions?.removeAnsi ?? true  // 文件默认去掉颜色
    const maskSensitive = this.securityOptions?.maskSensitive ?? true  // 文件默认脱敏

    if (removeAnsi) {
      output = LogSanitizer.removeAnsi(output)
    }

    if (maskSensitive) {
      output = LogSanitizer.maskSensitive(output)
    }

    this.stream.write(output + '\n')
  }
}

/**
 * 流输出器 - 可配置安全选项
 */
export class StreamTransport implements LogTransport {
  constructor(
    private stream: NodeJS.WritableStream,
    private securityOptions?: TransportSecurityOptions
  ) {}

  write(formatted: string): void {
    let output = formatted

    // 流输出的安全处理（可配置）
    const removeAnsi = this.securityOptions?.removeAnsi ?? false
    const maskSensitive = this.securityOptions?.maskSensitive ?? false

    if (removeAnsi) {
      output = LogSanitizer.removeAnsi(output)
    }

    if (maskSensitive) {
      output = LogSanitizer.maskSensitive(output)
    }

    this.stream.write(output + '\n')
  }
}

/**
 * 性能计时器
 */
export interface Timer {
  end(): void
}

/**
 * Logger 类 - 自管理子 Logger
 */
export class Logger {
  private level: LogLevelType = LogLevel.INFO
  private formatter: LogFormatter=new DefaultFormatter()
  private transports: LogTransport[]=[new ConsoleTransport()]
  private timers = new Map<string, number>()
  private childLoggers = new Map<string, Logger>()
  #parent: Logger | null
  #name: string
  
  // 🔧 性能配置
  private readonly maxChildLoggers: number
  private readonly maxTimers: number
  constructor(
    parent: Logger | null,
    name:string,
    options: LoggerOptions = {},
  ) {
    this.#name=name
    this.#parent = parent
    
    // 初始化性能配置
    this.maxChildLoggers = options.performance?.maxChildLoggers ?? 1000
    this.maxTimers = options.performance?.maxTimers ?? 100
    
    this.setOptions(options)
  }
  get name(){
    return this.#name
  }
  set name(name:string){
    this.#name=name
  }
  /**
   * 设置日志级别
   * @param level
   * @param recursive 是否同时设置所有子 Logger 的级别
   */
  setLevel(level: LogLevelInput, recursive: boolean = false): void {
    this.level = parseLogLevel(level)
    
    if (recursive) {
      // 🔧 防止递归过深
      const maxDepth = 50
      this.setLevelRecursive(this.level, 0, maxDepth)
    }
  }

  /**
   * 递归设置级别，带深度检查
   */
  private setLevelRecursive(level: LogLevelType, currentDepth: number, maxDepth: number): void {
    if (currentDepth >= maxDepth) {
      console.warn(`[Logger] 递归深度超过${maxDepth}，停止递归设置`)
      return
    }

    for (const childLogger of this.childLoggers.values()) {
      childLogger.level = level
      childLogger.setLevelRecursive(level, currentDepth + 1, maxDepth)
    }
  }

  /**
   * 获取当前日志级别
   */
  getLevel(): LogLevelType {
    return this.level
  }

  /**
   * 检查指定级别是否启用
   */
  isLevelEnabled(level: LogLevelInput): boolean {
    return isLogLevelEnabled(parseLogLevel(level), this.level)
  }

  /**
   * 添加输出器
   * @param transport
   * @param recursive 是否同时添加到所有子 Logger
   */
  addTransport(transport: LogTransport, recursive: boolean = false): void {
    this.transports.push(transport)
    
    if (recursive) {
      for (const childLogger of this.childLoggers.values()) {
        childLogger.addTransport(transport, recursive)
      }
    }
  }

  /**
   * 移除输出器
   * @param transport
   * @param recursive 是否同时从所有子 Logger 移除
   */
  removeTransport(transport: LogTransport, recursive: boolean = false): void {
    const index = this.transports.indexOf(transport)
    if (index > -1) {
      this.transports.splice(index, 1)
    }
    
    if (recursive) {
      for (const childLogger of this.childLoggers.values()) {
        childLogger.removeTransport(transport, recursive)
      }
    }
  }

  /**
   * 设置格式化器
   * @param formatter
   * @param recursive 是否同时设置所有子 Logger 的格式化器
   */
  setFormatter(formatter: LogFormatter, recursive: boolean = false): void {
    this.formatter = formatter
    
    if (recursive) {
      for (const childLogger of this.childLoggers.values()) {
        childLogger.setFormatter(formatter, recursive)
      }
    }
  }
  hasLogger(name: string): boolean {
    return this.childLoggers.has(name)
  }
  /**
   * 获取或创建子 Logger
   * @param namespace 子命名空间
   * @param options 可选配置，会覆盖从父级继承的配置
   */
  getLogger(namespace: string, options?: LoggerOptions): Logger {
    if (!this.childLoggers.has(namespace)) {
      // Evict only when a new child is about to be added: looking up an existing
      // child must never evict it (or its siblings) from a full parent.
      this.checkChildLoggerLimit()
      // 根 logger 的直接子级用裸 namespace，避免空根名拼出 `:icqq`
      const childName = this.#parent === null
        ? namespace
        : (this.name ? `${this.name}:${namespace}` : namespace)
      const childLogger = new Logger(this,childName, options ?? {})
      this.childLoggers.set(namespace, childLogger)
    }
    return this.childLoggers.get(namespace)!
  }

  /**
   * 检查并清理过多的子Logger
   */
  private checkChildLoggerLimit(): void {
    if (this.childLoggers.size >= this.maxChildLoggers) {
      const entries = Array.from(this.childLoggers.entries())
      const toRemove = Math.floor(this.maxChildLoggers * 0.1) // 移除10%
      
      for (let i = 0; i < toRemove; i++) {
        const [key] = entries[i]
        this.childLoggers.delete(key)
      }
      
      console.warn(`[Logger] 清理了${toRemove}个子Logger，当前数量: ${this.childLoggers.size}`)
    }
  }
  setLogger(name: string, options?: LoggerOptions): Logger {
    if (this.childLoggers.has(name)) {
      this.childLoggers.get(name)!.setOptions(options)
    } else {
      const childLogger = new Logger(this,name, options ?? {})
      this.childLoggers.set(name, childLogger)
    }
    return this.childLoggers.get(name)!
  }
  setOptions(options: LoggerOptions={}): void {
    // 如果有父 Logger，默认继承父级配置，然后应用自定义选项
    if (this.#parent) {
      this.level = parseLogLevel(options.level ?? this.#parent?.level ?? LogLevel.INFO)
      this.formatter = options.formatter ?? this.#parent?.formatter??new DefaultFormatter(options.colors) 
      this.transports = options.transports ?? [...this.#parent?.transports??[]]
    } else {
      this.level = parseLogLevel(options.level ?? LogLevel.INFO)
      this.formatter = options.formatter ?? new DefaultFormatter(options.colors)
      this.transports = options.transports ?? [new ConsoleTransport()]
    }
  }
  /**
   * 移除子 Logger
   */
  removeLogger(namespace: string): boolean {
    return this.childLoggers.delete(namespace)
  }

  /**
   * 获取所有子 Logger 名称
   */
  getLoggerNames(): string[] {
    return Array.from(this.childLoggers.keys())
  }

  
  get parent(): Logger | null {
    return this.#parent
  }

  /**
   * 检查是否为根 Logger
   */
  isRoot(): boolean {
    return !this.#parent
  }

  /**
   * 返回与当前 Logger 共享 category 名称、formatter 与实时 transports 的轻量视图，
   * 使用独立阈值 `level`。适用于按账号配置 `logLevel: 'debug' | 'trace'` 的 SDK 桥接，
   * 避免被全局默认 `info` 阈值二次吞掉，也不会在 `off`/`error` 时压制适配器自身日志。
   */
  withLevel(level: LogLevelInput): Pick<Logger, 'debug' | 'info' | 'warn' | 'error'> {
    const threshold = parseLogLevel(level)
    return {
      debug: (...args: any[]) => this.writeWithThreshold(threshold, LogLevel.DEBUG, ...args),
      info: (...args: any[]) => this.writeWithThreshold(threshold, LogLevel.INFO, ...args),
      warn: (...args: any[]) => this.writeWithThreshold(threshold, LogLevel.WARN, ...args),
      error: (...args: any[]) => this.writeWithThreshold(threshold, LogLevel.ERROR, ...args),
    }
  }

  /**
   * 记录日志的通用方法
   */
  private log(level: LogLevelType, ...args: any[]): void {
    this.writeWithThreshold(this.level, level, ...args)
  }

  private writeWithThreshold(threshold: LogLevelType, level: LogLevelType, ...args: any[]): void {
    if (!isLogLevelEnabled(level, threshold)) {
      return
    }

    // 检查是否有Error对象
    let error: Error | undefined
    if (level === LogLevel.ERROR) {
      // 在任意位置查找Error对象，并从args中剔除，
      // 避免util.format内联一次堆栈、Formatter再追加一次
      const errorIndex = args.findIndex(arg => arg instanceof Error)
      if (errorIndex !== -1) {
        error = args[errorIndex] as Error
        args = args.filter((_, index) => index !== errorIndex)
      }
    }

    // 处理参数格式化，与 console.info 行为一致
    const formattedMessage = format(...args)

    const entry: LogEntry = {
      level,
      name: this.name,
      message: formattedMessage,
      timestamp: new Date(),
      args,
      error
    }

    const formatted = this.formatter.format(entry)
    
    // 输出到所有 transport
    for (const transport of this.transports) {
      try {
        transport.write(formatted)
      } catch (err) {
        // 避免日志系统本身的错误导致应用崩溃
        console.error('Logger transport error:', err)
      }
    }
  }

  /**
   * DEBUG 级别日志
   */
  debug(...args: any[]): void {
    this.log(LogLevel.DEBUG, ...args)
  }

  /**
   * INFO 级别日志
   */
  info(...args: any[]): void {
    this.log(LogLevel.INFO, ...args)
  }

  /**
   * SUCCESS 日志（INFO 级别，带绿色 ✓ 标记）
   */
  success(...args: any[]): void {
    this.log(LogLevel.INFO, chalk.green('✓ '), ...args)
  }

  /**
   * 表格日志（对齐 console.table 的纯文本输出）
   */
  table(
    title: string,
    columns: LogTableColumn[],
    rows: Array<Record<string, string | number | undefined | null>>,
    level: 'info' | 'debug' = 'info',
    options?: FormatLogTableOptions,
  ): void {
    const tableTitle = options?.title ?? (title || undefined);
    const body = formatLogTable(columns, rows, { style: 'box', ...options, title: tableTitle });
    const message = tableTitle ? body : (title ? `${title}\n${body}` : body);
    if (level === 'debug') this.debug(message);
    else this.info(message);
  }

  /**
   * 分节面板（多行 key-value / 结构化摘要）
   */
  panel(
    title: string,
    lines: LogPanelLine[],
    level: 'info' | 'debug' = 'info',
  ): void {
    const message = formatLogPanel(title, lines);
    if (level === 'debug') this.debug(message);
    else this.info(message);
  }

  /**
   * WARN 级别日志
   */
  warn(...args: any[]): void {
    this.log(LogLevel.WARN, ...args)
  }

  /**
   * ERROR 级别日志
   * 支持传入Error对象，会自动打印错误堆栈信息
   * @param args 错误消息及附加参数；首项为 Error 时会保留其堆栈
   */
  error(...args: any[]): void {
    this.log(LogLevel.ERROR,...args)
  }

  /**
   * 开始性能计时
   */
  time(label: string): Timer {
    // 🔧 清理过期的timer
    this.cleanupTimers()
    
    const startTime = performance.now()
    this.timers.set(label, startTime)
    
    return {
      end: () => {
        const endTime = performance.now()
        const duration = endTime - startTime
        this.timers.delete(label)
        this.info(`${label} took ${duration.toFixed(2)}ms`)
      }
    }
  }

  /**
   * 清理过期的Timer
   */
  private cleanupTimers(): void {
    if (this.timers.size >= this.maxTimers) {
      const now = performance.now()
      const fiveMinutes = 5 * 60 * 1000 // 5分钟
      let cleaned = 0
      
      for (const [label, startTime] of this.timers.entries()) {
        if (now - startTime > fiveMinutes) {
          this.timers.delete(label)
          cleaned++
        }
      }
      
      // 如果还是太多，清理最老的一批
      if (this.timers.size >= this.maxTimers) {
        const entries = Array.from(this.timers.entries())
        const toRemove = Math.floor(this.maxTimers * 0.2) // 移除20%
        
        for (let i = 0; i < toRemove && i < entries.length; i++) {
          const [label] = entries[i]
          this.timers.delete(label)
          cleaned++
        }
      }
      
      if (cleaned > 0) {
        console.warn(`[Logger] 清理了${cleaned}个过期Timer，当前数量: ${this.timers.size}`)
      }
    }
  }

  /**
   * 结束性能计时
   */
  timeEnd(label: string): void {
    const startTime = this.timers.get(label)
    if (startTime) {
      const duration = performance.now() - startTime
      this.timers.delete(label)
      this.info(`${label} took ${duration.toFixed(2)}ms`)
    } else {
      this.warn(`Timer '${label}' does not exist`)
    }
  }

  /**
   * 条件日志
   */
  logIf(condition: boolean, level: LogLevelType, message: string, ...args: any[]): void {
    if (condition) {
      this.log(level, message, ...args)
    }
  }

  /**
   * 获取 logger 名称
   */
  getName(): string {
    return this.name
  }
}
const defaultLogger=new Logger(null,'');
export function getLogger(name: string, options: LoggerOptions = {}, parent=defaultLogger): Logger {
  return parent.getLogger(name, options)
}

/**
 * Adapter Endpoint 日志：category 统一为 `adapter:endpoint`（如 `icqq:210723495`）。
 * endpoint 为空时退化为仅 adapter 名。
 */
export function getAdapterLogger(adapter: string, endpoint: string, options: LoggerOptions = {}): Logger {
  const id = String(endpoint ?? '').trim()
  if (!id) return getLogger(adapter, options)
  return getLogger(`${adapter}:${id}`, options)
}
export function setLogger(name:string,options?:LoggerOptions,parent:Logger=defaultLogger): Logger {
  return parent.setLogger(name, options)
}
export function setOptions(options: LoggerOptions={},logger:Logger=defaultLogger) {
  return logger.setOptions(options)
}
export function addTransport(transport: LogTransport,logger:Logger=defaultLogger) {
  return logger.addTransport(transport,true)
}
export function removeTransport(transport: LogTransport,logger:Logger=defaultLogger) {
  return logger.removeTransport(transport,true)
}
export function setFormatter(formatter: LogFormatter,logger:Logger=defaultLogger) {
  return logger.setFormatter(formatter)
}
export function setLevel(level: LogLevelInput, logger: Logger = defaultLogger, recursive: boolean = false) {
  return logger.setLevel(level, recursive)
}
export function getLevel(logger: Logger = defaultLogger) {
  return logger.getLevel()
}
export function isLevelEnabled(level: LogLevelInput, logger: Logger = defaultLogger) {
  return logger.isLevelEnabled(level)
}
export function setName(name:string,logger:Logger=defaultLogger) {
  return logger.name=name
}
export function getName(logger:Logger=defaultLogger) {
  return logger.name
}
export function getLoggerNames(logger:Logger=defaultLogger) {
  return logger.getLoggerNames()
}
export default defaultLogger
