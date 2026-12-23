export interface LogFields {
  runId?: string;
  issueKey?: string;
  stage?: string;
  attempt?: number;
  err?: unknown;
  [key: string]: unknown;
}

export interface Logger {
  debug(fields: LogFields, msg: string): void;
  info(fields: LogFields, msg: string): void;
  warn(fields: LogFields, msg: string): void;
  error(fields: LogFields, msg: string): void;
  child(bindings: LogFields): Logger;
}
