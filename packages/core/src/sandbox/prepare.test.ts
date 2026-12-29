import { describe, expect, it } from 'vitest';
import type { ExecOptions, ExecResult, Sandbox, SandboxStart } from '../ports/sandbox.js';
import { prepareSandbox } from './prepare.js';

class ScriptedSandbox implements Sandbox {
  readonly calls: string[][] = [];
  constructor(private readonly respond: (argv: string[]) => Partial<ExecResult>) {}
  async start(_opts: SandboxStart): Promise<void> {}
  async exec(cmd: string[], _opts: ExecOptions): Promise<ExecResult> {
    this.calls.push(cmd);
    return {
      exitCode: 0,
      stdout: '',
      stderr: '',
      timedOut: false,
      truncated: false,
      ...this.respond(cmd),
    };
  }
  async readFile(): Promise<Buffer> {
    return Buffer.from('');
  }
  async writeFile(): Promise<void> {}
  async listFiles(): Promise<string[]> {
    return [];
  }
  async destroy(): Promise<void> {}
}

describe('prepareSandbox', () => {
  it('installs pnpm and npm dependencies when the image has no pnpm', async () => {
    let pnpmInstalled = false;
    const sandbox = new ScriptedSandbox((argv) => {
      const command = argv.join(' ');
      if (command === 'test -f /workspace/package.json') return { exitCode: 0 };
      if (command === 'test -f /workspace/pnpm-lock.yaml') return { exitCode: 1 };
      if (command === 'test -f /workspace/yarn.lock') return { exitCode: 1 };
      if (command === 'test -f /workspace/package-lock.json') return { exitCode: 0 };
      if (command === 'test -d /workspace/node_modules') return { exitCode: 1 };
      if (command === 'npm install --prefix /workspace/.factory-bin pnpm@latest') {
        pnpmInstalled = true;
        return { exitCode: 0 };
      }
      if (command === 'pnpm --version') {
        return pnpmInstalled ? { exitCode: 0 } : { exitCode: 1, stderr: 'not found' };
      }
      return { exitCode: 0 };
    });
    await prepareSandbox(sandbox, ['pnpm test']);
    expect(sandbox.calls.map((call) => call.join(' '))).toEqual(
      expect.arrayContaining([
        'npm install --prefix /workspace/.factory-bin pnpm@latest',
        'npm ci',
      ]),
    );
  });

  it('skips install when the repository has no package.json', async () => {
    const sandbox = new ScriptedSandbox((argv) => {
      if (argv.join(' ') === 'test -f /workspace/package.json') return { exitCode: 1 };
      return { exitCode: 0 };
    });
    await prepareSandbox(sandbox, ['pnpm test']);
    expect(sandbox.calls.map((call) => call.join(' '))).toEqual([
      'test -f /workspace/package.json',
    ]);
  });
});
