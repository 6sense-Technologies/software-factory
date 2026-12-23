export interface SandboxStart {
  image: string;
  repoUrl: string;
  ref: string;
  syncDir?: string;
  token?: string;
  limits: { cpus: number; memoryMb: number; pids: number; diskMb: number };
  network: 'none' | 'allowlist';
  labels: Record<string, string>;
}

export interface ExecOptions {
  cwd?: string;
  timeoutMs: number;
  env?: Record<string, string>;
  maxOutputBytes: number;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
}

export interface Sandbox {
  start(opts: SandboxStart): Promise<void>;
  exec(cmd: string[], opts: ExecOptions): Promise<ExecResult>;
  readFile(path: string): Promise<Buffer>;
  writeFile(path: string, content: Buffer): Promise<void>;
  listFiles(glob: string): Promise<string[]>;
  destroy(): Promise<void>;
}
