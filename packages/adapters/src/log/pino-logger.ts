import type { LogFields, Logger } from '@factory/core';
import pino from 'pino';

export class PinoLogger implements Logger {
  constructor(private readonly log: pino.Logger) {}

  static create(level = 'info'): PinoLogger {
    return new PinoLogger(pino({ level, base: undefined }));
  }

  debug(fields: LogFields, msg: string): void {
    this.log.debug(fields, msg);
  }

  info(fields: LogFields, msg: string): void {
    this.log.info(fields, msg);
  }

  warn(fields: LogFields, msg: string): void {
    this.log.warn(fields, msg);
  }

  error(fields: LogFields, msg: string): void {
    this.log.error(fields, msg);
  }

  child(bindings: LogFields): Logger {
    return new PinoLogger(this.log.child(bindings));
  }
}
