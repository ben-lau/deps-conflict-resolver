import { AsyncLocalStorage } from 'node:async_hooks';
import { format } from 'node:util';

/**
 * 日志级别
 */
export enum LogLevel {
  SILENT = 0,
  DEBUG = 1 << 0, // 0001
  INFO = 1 << 1, // 0010
  WARN = 1 << 2, // 0100
  ERROR = 1 << 3, // 1000
  ALL = DEBUG | INFO | WARN | ERROR, // 1111
}

/**
 * 日志配置
 */
interface LoggerConfig {
  /**
   * 可选的实例级日志设置
   */
  level?: LogLevel;
  prefix: string;
}

const DEFAULT_LOG_LEVEL = LogLevel.INFO | LogLevel.WARN | LogLevel.ERROR;
type LogMethod = 'debug' | 'info' | 'warn' | 'error';
type LogWriter = (method: LogMethod, message: string) => void;
interface LogScope {
  level: LogLevel;
  write?: LogWriter;
  explicit?: true;
}
const logScope = new AsyncLocalStorage<LogScope | undefined>();

export function withLogLevel<T>(level: LogLevel, callback: () => T, write?: LogWriter): T {
  return logScope.run({ level, write, explicit: true }, callback);
}

/** Host and CLI logging policies take precedence over a resolver's debug setting. */
export function withResolverLogging<T>(debug: boolean | undefined, callback: () => T): T {
  if (logScope.getStore()?.explicit) return callback();
  return logScope.run({ level: debug ? LogLevel.ALL : DEFAULT_LOG_LEVEL }, callback);
}

export function bindLogScope<Args extends unknown[], T>(callback: (...args: Args) => T) {
  const scope = logScope.getStore();
  return (...args: Args): T => logScope.run(scope, callback, ...args);
}

/**
 * 日志工具类
 */
export class Logger {
  private readonly prefix: string;
  private readonly levelOverride?: LogLevel;

  constructor(config: Partial<LoggerConfig> = {}) {
    this.prefix = config.prefix ?? '[deps-conflict-resolver]';
    this.levelOverride = config.level;
  }

  /**
   * 调试日志
   */
  debug(...args: unknown[]): void {
    this.output(LogLevel.DEBUG, 'debug', args);
  }

  /**
   * 信息日志
   */
  info(...args: unknown[]): void {
    this.output(LogLevel.INFO, 'info', args);
  }

  /**
   * 警告日志
   */
  warn(...args: unknown[]): void {
    this.output(LogLevel.WARN, 'warn', args);
  }

  /** Keep a host's logging policy for warnings reported after preparation. */
  bindWarning(): (message: string) => void {
    return bindLogScope((message) => this.warn(message));
  }

  /**
   * 错误日志
   */
  error(...args: unknown[]): void {
    this.output(LogLevel.ERROR, 'error', args);
  }

  private output(level: LogLevel, method: LogMethod, args: unknown[]): void {
    const scope = logScope.getStore();
    if (!((this.levelOverride ?? scope?.level ?? DEFAULT_LOG_LEVEL) & level)) return;
    const prefix = `${this.prefix} [${method.toUpperCase()}]`;
    if (scope?.write) scope.write(method, format(prefix, ...args));
    else console[method](prefix, ...args);
  }
}

/**
 * 创建带有子前缀的日志实例
 */
export function createLogger(subPrefix: string, debug?: boolean): Logger {
  return new Logger({
    prefix: `[deps-conflict-resolver:${subPrefix}]`,
    level: debug === undefined ? undefined : debug ? LogLevel.ALL : DEFAULT_LOG_LEVEL,
  });
}
