import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  Logger,
  LogLevel,
  debug,
  info,
  success,
  warn,
  error,
  time,
  timeEnd,
  getLogger,
  setLogger,
  setLevel,
  getLevel,
  isLevelEnabled,
  setName,
  getName
} from '../src/index'

describe('Logger', () => {
  describe('Logger instance', () => {
    it('should create logger with default options', () => {
      const logger = new Logger()
      expect(logger).toBeInstanceOf(Logger)
    })

    it('should create logger with custom name', () => {
      const logger = new Logger({ name: 'test-logger' })
      expect(logger).toBeInstanceOf(Logger)
    })

    it('should create logger with custom level', () => {
      const logger = new Logger({ level: LogLevel.WARN })
      expect(logger).toBeInstanceOf(Logger)
    })
  })

  describe('Logging methods', () => {
    let logger: Logger

    beforeEach(() => {
      logger = new Logger({ name: 'test' })
    })

    it('should have debug method', () => {
      expect(typeof logger.debug).toBe('function')
      expect(() => logger.debug('debug message')).not.toThrow()
    })

    it('should have info method', () => {
      expect(typeof logger.info).toBe('function')
      expect(() => logger.info('info message')).not.toThrow()
    })

    it('should have success method', () => {
      expect(typeof logger.success).toBe('function')
      expect(() => logger.success('success message')).not.toThrow()
    })

    it('should have warn method', () => {
      expect(typeof logger.warn).toBe('function')
      expect(() => logger.warn('warn message')).not.toThrow()
    })

    it('should have error method', () => {
      expect(typeof logger.error).toBe('function')
      expect(() => logger.error('error message')).not.toThrow()
    })

    it('should support message formatting with args', () => {
      expect(() => logger.info('message with %s', 'args')).not.toThrow()
    })
  })

  describe('Log level filtering', () => {
    it('should create logger with WARN level', () => {
      const logger = new Logger({ level: LogLevel.WARN })
      expect(() => {
        logger.debug('should not log')
        logger.info('should not log')
        logger.warn('should log')
      }).not.toThrow()
    })

    it('should create logger with DEBUG level', () => {
      const logger = new Logger({ level: LogLevel.DEBUG })
      expect(() => {
        logger.debug('debug')
        logger.info('info')
        logger.warn('warn')
      }).not.toThrow()
    })
  })

  describe('Timer functionality', () => {
    let logger: Logger

    beforeEach(() => {
      logger = new Logger()
    })

    it('should have time and timeEnd methods', () => {
      expect(typeof logger.time).toBe('function')
      expect(typeof logger.timeEnd).toBe('function')
    })

    it('should start and end timer without throwing', () => {
      expect(() => {
        logger.time('test-timer')
        logger.timeEnd('test-timer')
      }).not.toThrow()
    })

    it('should handle multiple timers', () => {
      expect(() => {
        logger.time('timer1')
        logger.time('timer2')
        logger.timeEnd('timer1')
        logger.timeEnd('timer2')
      }).not.toThrow()
    })
  })

  describe('Global logger functions', () => {
    it('should export global debug function', () => {
      expect(typeof debug).toBe('function')
      expect(() => debug('global debug')).not.toThrow()
    })

    it('should export global info function', () => {
      expect(typeof info).toBe('function')
      expect(() => info('global info')).not.toThrow()
    })

    it('should export global success function', () => {
      expect(typeof success).toBe('function')
      expect(() => success('global success')).not.toThrow()
    })

    it('should export global warn function', () => {
      expect(typeof warn).toBe('function')
      expect(() => warn('global warn')).not.toThrow()
    })

    it('should export global error function', () => {
      expect(typeof error).toBe('function')
      expect(() => error('global error')).not.toThrow()
    })

    it('should export global time functions', () => {
      expect(typeof time).toBe('function')
      expect(typeof timeEnd).toBe('function')
      expect(() => {
        time('global-timer')
        timeEnd('global-timer')
      }).not.toThrow()
    })
  })

  describe('Logger management', () => {
    it('should get and set logger', () => {
      const customLogger = new Logger({ name: 'custom' })
      setLogger(customLogger)
      const retrieved = getLogger()
      expect(retrieved).toBeInstanceOf(Logger)
    })

    it('should set and get log level', () => {
      setLevel(LogLevel.ERROR)
      const level = getLevel()
      expect(level).toBe(LogLevel.ERROR)
    })

    it('should check if level is enabled', () => {
      setLevel(LogLevel.WARN)
      expect(isLevelEnabled(LogLevel.DEBUG)).toBe(false)
      expect(isLevelEnabled(LogLevel.WARN)).toBe(true)
      expect(isLevelEnabled(LogLevel.ERROR)).toBe(true)
    })

    it('should set and get logger name', () => {
      setName('new-name')
      const name = getName()
      expect(name).toBe('new-name')
    })
  })
})

// ============================================================================
// LogSanitizer / DefaultFormatter 补全测试
// ============================================================================
describe('DefaultFormatter', () => {
  const plainColors = {
    dateColor: (text: string) => text,
    levelColors: {
      debug: (text: string) => text,
      info: (text: string) => text,
      warn: (text: string) => text,
      error: (text: string) => text,
      silent: (text: string) => text,
    },
    nameColor: (text: string) => text,
  }

  it('formats as [HH:mm:ss.SSS][LEVEL][category] message without Zhin prefix', async () => {
    const { DefaultFormatter, LogLevel } = await import('../src/logger.js')
    const formatter = new DefaultFormatter(plainColors, { date: false })

    const timestamp = new Date(2026, 7, 7, 12, 34, 56, 789)
    const result = formatter.format({
      level: LogLevel.INFO,
      name: 'Zhin:icqq',
      message: 'hello world',
      timestamp,
      args: [],
    })

    expect(result).toBe('[12:34:56.789][INFO] [icqq] hello world')
  })

  it('omits CATEGORY segment when logger name is empty', async () => {
    const { DefaultFormatter, LogLevel } = await import('../src/logger.js')
    const formatter = new DefaultFormatter(plainColors, { date: false })

    const result = formatter.format({
      level: LogLevel.WARN,
      name: '',
      message: 'root',
      timestamp: new Date(2026, 0, 1, 0, 0, 0, 1),
      args: [],
    })
    expect(result).toBe('[00:00:00.001][WARN] root')
  })

  it('omits CATEGORY for legacy bare Zhin root name', async () => {
    const { DefaultFormatter, LogLevel } = await import('../src/logger.js')
    const formatter = new DefaultFormatter(plainColors, { date: false })
    const result = formatter.format({
      level: LogLevel.INFO,
      name: 'Zhin',
      message: 'legacy',
      timestamp: new Date(2026, 0, 1, 1, 2, 3, 4),
      args: [],
    })
    expect(result).toBe('[01:02:03.004][INFO] legacy')
  })

  // #1250: file logs and piped output carry the date; a terminal keeps the short time.
  it('adds the local date when asked, and by default when stdout is not a terminal', async () => {
    const { DefaultFormatter, LogLevel } = await import('../src/logger.js')
    const entry = { level: LogLevel.WARN, name: 'agent', message: 'm', timestamp: new Date(2026, 10, 5, 9, 8, 7, 6), args: [] }
    expect(new DefaultFormatter(plainColors, { date: true }).format(entry)).toBe('[2026-11-05 09:08:07.006][WARN] [agent] m')
    const descriptor = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY')
    try {
      Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true })
      expect(new DefaultFormatter(plainColors).format(entry)).toBe('[09:08:07.006][WARN] [agent] m')
      Object.defineProperty(process.stdout, 'isTTY', { value: undefined, configurable: true })
      expect(new DefaultFormatter(plainColors).format(entry)).toBe('[2026-11-05 09:08:07.006][WARN] [agent] m')
    } finally {
      if (descriptor) Object.defineProperty(process.stdout, 'isTTY', descriptor)
      else delete (process.stdout as { isTTY?: boolean }).isTTY
    }
  })
})

describe('parseLogLine', () => {
  it('reads both timestamp forms, strips colours and round-trips the formatter', async () => {
    const { DefaultFormatter, LogLevel, parseLogLine } = await import('../src/logger.js')
    const timestamp = new Date(2026, 10, 15, 16, 22, 15, 448)
    const line = new DefaultFormatter(undefined, { date: true }).format({ level: LogLevel.ERROR, name: 'icqq:123', message: 'a | b: c', timestamp, args: [] })
    expect(parseLogLine(line)).toEqual({ date: '2026-11-15', time: '16:22:15.448', timestamp, level: 'error', category: 'icqq:123', message: 'a | b: c' })
    expect(parseLogLine('\u001b[90m[13:33:58.147]\u001b[39m\u001b[34m[INFO]\u001b[39m \u001b[36m[Speech]\u001b[39m ready')).toEqual({ time: '13:33:58.147', level: 'info', category: 'Speech', message: 'ready' })
    expect(parseLogLine('[00:00:00.001][WARN] root')).toEqual({ time: '00:00:00.001', level: 'warn', message: 'root' })
  })

  it('returns undefined for lines that are not log entries', async () => {
    const { parseLogLine } = await import('../src/logger.js')
    expect(parseLogLine('    at foo (bar.js:1:2)')).toBeUndefined()
    expect(parseLogLine('[2026-11-14T16:14:37.324] [INFO] [icqq] - x')).toBeUndefined()
    expect(parseLogLine('[12:00:00.000][LOUD] x')).toBeUndefined()
  })
})

describe('getLogger category naming', () => {
  it('root children use bare namespace without Zhin: prefix', async () => {
    const { getLogger } = await import('../src/logger.js')
    expect(getLogger('icqq').name).toBe('icqq')
    expect(getLogger('icqq').getLogger('ws').name).toBe('icqq:ws')
  })
})

describe('getAdapterLogger', () => {
  it('uses adapter:endpoint category', async () => {
    const { getAdapterLogger } = await import('../src/logger.js')
    expect(getAdapterLogger('icqq', '210723495').name).toBe('icqq:210723495')
  })

  it('falls back to adapter when endpoint empty', async () => {
    const { getAdapterLogger } = await import('../src/logger.js')
    expect(getAdapterLogger('icqq', '  ').name).toBe('icqq')
  })

  it('withLevel emits debug/trace logs at default info level without mutating the base adapter logger', async () => {
    const { addTransport, getAdapterLogger, getLevel, LogLevel, parseLogLine, removeTransport, setLevel } = await import('../src/logger.js')
    const previousLevel = getLevel()
    setLevel(LogLevel.INFO, undefined, true)
    const lines: string[] = []
    const transport = { write: (formatted: string) => { lines.push(formatted) } }
    addTransport(transport)
    try {
      const base = getAdapterLogger('lark', 'acc-with-level')
      expect(base.getLevel()).toBe(LogLevel.INFO)

      base.debug('base debug suppressed')
      expect(lines).toHaveLength(0)

      const debugView = base.withLevel('debug')
      const traceView = base.withLevel('trace')
      debugView.debug('sdk debug visible')
      traceView.debug('sdk trace visible')
      expect(base.getLevel()).toBe(LogLevel.INFO)

      const offView = base.withLevel('off')
      offView.error('sdk off suppressed')
      base.info('adapter info still visible')

      const parsed = lines.map(line => parseLogLine(line))
      expect(parsed).toEqual([
        expect.objectContaining({ level: 'debug', category: 'lark:acc-with-level', message: 'sdk debug visible' }),
        expect.objectContaining({ level: 'debug', category: 'lark:acc-with-level', message: 'sdk trace visible' }),
        expect.objectContaining({ level: 'info', category: 'lark:acc-with-level', message: 'adapter info still visible' }),
      ])
    } finally {
      removeTransport(transport)
      setLevel(previousLevel, undefined, true)
    }
  })
})

describe('Logger 安全特性', () => {
  it('Logger 实例应可设置日志级别', () => {
    const logger = new Logger(null, 'test-security')
    logger.setLevel(LogLevel.ERROR)
    expect(logger.getLevel()).toBe(LogLevel.ERROR)
  })

  it('Logger 实例应支持计时器', () => {
    const logger = new Logger(null, 'test-timer')
    // time 和 timeEnd 不应抛错
    expect(() => {
      const timer = logger.time('test')
      timer.end()
    }).not.toThrow()
  })
})

describe('Logger 错误堆栈', () => {
  const captureOutput = () => {
    const lines: string[] = []
    const transport = { write: (formatted: string) => lines.push(formatted) }
    return { lines, transport }
  }

  it('logger.error(err) 输出只含一段堆栈', () => {
    const { lines, transport } = captureOutput()
    const logger = new Logger(null, 'test-error-first', { transports: [transport] })
    const err = new Error('boom')
    err.stack = 'Error: boom\n    at fake (fake.js:1:1)'
    logger.error(err)
    expect(lines).toHaveLength(1)
    const occurrences = lines[0].split('Error: boom').length - 1
    expect(occurrences).toBe(1)
  })

  it("logger.error('x:', err) 输出只含一段堆栈", () => {
    const { lines, transport } = captureOutput()
    const logger = new Logger(null, 'test-error-second', { transports: [transport] })
    const err = new Error('boom')
    err.stack = 'Error: boom\n    at fake (fake.js:1:1)'
    logger.error('x:', err)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('x:')
    const occurrences = lines[0].split('Error: boom').length - 1
    expect(occurrences).toBe(1)
  })
})

describe('Logger 子 Logger 上限', () => {
  it('取已存在的子 Logger 不触发淘汰，新增时才淘汰最旧的', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const parent = new Logger(null, 'limit', { performance: { maxChildLoggers: 10 } })
    const children = Array.from({ length: 10 }, (_, index) => parent.getLogger(`child-${index}`))

    // The parent is full: lookups must return the same instances and evict nothing.
    for (let index = 0; index < 10; index += 1) {
      expect(parent.getLogger(`child-${index}`)).toBe(children[index])
    }
    expect(warn).not.toHaveBeenCalled()

    // A genuinely new child evicts the oldest 10%.
    parent.getLogger('child-new')
    expect(warn).toHaveBeenCalledTimes(1)
    expect(parent.hasLogger('child-0')).toBe(false)
    expect(parent.hasLogger('child-1')).toBe(true)
    expect(parent.hasLogger('child-new')).toBe(true)
    warn.mockRestore()
  })
})
