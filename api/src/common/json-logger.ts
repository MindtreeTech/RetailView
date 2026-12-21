import { LoggerService } from '@nestjs/common';

type Level = 'debug' | 'info' | 'warn' | 'error';

/** Structured JSON logger: one line per entry, ready for Container Apps / Log Analytics. */
export class JsonLogger implements LoggerService {
  constructor(private readonly minLevel: Level = (process.env.LOG_LEVEL as Level) || 'info') {}

  private static readonly order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

  write(level: Level, message: unknown, context?: string, extra?: Record<string, unknown>): void {
    if (JsonLogger.order[level] < JsonLogger.order[this.minLevel]) return;
    const entry: Record<string, unknown> = {
      time: new Date().toISOString(),
      level,
      service: 'retailview-api',
      ...(context ? { context } : {}),
      ...(typeof message === 'object' && message !== null ? (message as object) : { msg: String(message) }),
      ...(extra ?? {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') process.stderr.write(line + '\n');
    else process.stdout.write(line + '\n');
  }

  log(message: unknown, context?: string): void {
    this.write('info', message, context);
  }
  error(message: unknown, trace?: string, context?: string): void {
    this.write('error', message, context, trace ? { trace } : undefined);
  }
  warn(message: unknown, context?: string): void {
    this.write('warn', message, context);
  }
  debug(message: unknown, context?: string): void {
    this.write('debug', message, context);
  }
  verbose(message: unknown, context?: string): void {
    this.write('debug', message, context);
  }
}

export const logger = new JsonLogger();
