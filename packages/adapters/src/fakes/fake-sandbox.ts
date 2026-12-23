import type { ExecOptions, ExecResult, Sandbox, SandboxStart } from '@factory/core';

export class FakeSandbox implements Sandbox {
  readonly files = new Map<string, Buffer>();
  readonly execLog: string[][] = [];
  started = false;
  destroyed = false;
  startOpts: SandboxStart | undefined;
  private readonly root = '/workspace';

  constructor(private readonly results: ExecResult[] = []) {}

  async start(opts: SandboxStart): Promise<void> {
    this.started = true;
    this.startOpts = opts;
  }

  async exec(cmd: string[], _opts: ExecOptions): Promise<ExecResult> {
    this.execLog.push(cmd);
    return (
      this.results.shift() ?? {
        exitCode: 0,
        stdout: '',
        stderr: '',
        timedOut: false,
        truncated: false,
      }
    );
  }

  async readFile(path: string): Promise<Buffer> {
    const safe = this.normalize(path);
    const content = this.files.get(safe);
    if (!content) throw new Error(`file not found: ${safe}`);
    return Buffer.from(content);
  }

  async writeFile(path: string, content: Buffer): Promise<void> {
    this.files.set(this.normalize(path), Buffer.from(content));
  }

  async listFiles(glob: string): Promise<string[]> {
    const prefix = glob.replace(/\*.*$/, '');
    return [...this.files.keys()].filter((path) => path.startsWith(prefix));
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.files.clear();
  }

  private normalize(path: string): string {
    const absolute = path.startsWith('/') ? path : `${this.root}/${path}`;
    const parts: string[] = [];
    for (const part of absolute.split('/')) {
      if (part === '' || part === '.') continue;
      if (part === '..') {
        parts.pop();
        continue;
      }
      parts.push(part);
    }
    const resolved = `/${parts.join('/')}`;
    if (resolved !== this.root && !resolved.startsWith(`${this.root}/`)) {
      throw new Error(`path escapes workspace: ${path}`);
    }
    return resolved;
  }
}
