import type { Clock, LogFields, Logger, Metrics, RunJob, RunQueue } from '@factory/core';

export class FakeClock implements Clock {
  constructor(private current = new Date('2026-01-01T00:00:00.000Z')) {}

  now(): Date {
    return new Date(this.current);
  }

  advance(ms: number): void {
    this.current = new Date(this.current.getTime() + ms);
  }
}

export class MemoryLogger implements Logger {
  readonly lines: Array<{ level: string; fields: LogFields; msg: string }> = [];

  constructor(private readonly bindings: LogFields = {}) {}

  debug(fields: LogFields, msg: string): void {
    this.write('debug', fields, msg);
  }

  info(fields: LogFields, msg: string): void {
    this.write('info', fields, msg);
  }

  warn(fields: LogFields, msg: string): void {
    this.write('warn', fields, msg);
  }

  error(fields: LogFields, msg: string): void {
    this.write('error', fields, msg);
  }

  child(bindings: LogFields): Logger {
    return new MemoryLogger({ ...this.bindings, ...bindings });
  }

  private write(level: string, fields: LogFields, msg: string): void {
    this.lines.push({ level, fields: { ...this.bindings, ...fields }, msg });
  }
}

export class MemoryMetrics implements Metrics {
  readonly counters = new Map<string, number>();
  readonly observations: Array<{ name: string; labels: Record<string, string>; value: number }> =
    [];

  increment(name: string, labels: Record<string, string>, value = 1): void {
    const key = `${name}${JSON.stringify(labels)}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + value);
  }

  observe(name: string, labels: Record<string, string>, value: number): void {
    this.observations.push({ name, labels, value });
  }
}

export class MemoryQueue implements RunQueue {
  readonly jobs: RunJob[] = [];

  async enqueue(job: RunJob): Promise<void> {
    this.jobs.push(job);
  }
}
