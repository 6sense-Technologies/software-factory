import { spawn } from 'node:child_process';
import type { ExecResult } from '@factory/core';

export interface CommandRunner {
  run(
    argv: readonly string[],
    opts: {
      timeoutMs: number;
      maxOutputBytes: number;
      env?: Record<string, string>;
      input?: Buffer;
    },
  ): Promise<ExecResult>;
}

export function maskSecrets(text: string, secrets: readonly string[]): string {
  let masked = text;
  for (const secret of secrets) {
    if (secret.length < 4) continue;
    masked = masked.split(secret).join('[REDACTED]');
  }
  return masked;
}

export const hostRunner: CommandRunner = {
  run(argv, opts) {
    return runProcess(argv, opts);
  },
};

export function runProcess(
  argv: readonly string[],
  opts: { timeoutMs: number; maxOutputBytes: number; env?: Record<string, string>; input?: Buffer },
): Promise<ExecResult> {
  const [program, ...args] = argv;
  if (!program) return Promise.reject(new Error('empty command'));
  return new Promise((resolve) => {
    const child = spawn(program, args, {
      detached: true,
      env: { ...process.env, ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    const append = (current: string, chunk: Buffer) => {
      if (current.length >= opts.maxOutputBytes) {
        truncated = true;
        return current;
      }
      const next = current + chunk.toString('utf8');
      if (next.length > opts.maxOutputBytes) {
        truncated = true;
        return next.slice(0, opts.maxOutputBytes);
      }
      return next;
    };
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });
    if (opts.input) child.stdin?.end(opts.input);
    else child.stdin?.end();
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          child.kill('SIGKILL');
        }
      }
    }, opts.timeoutMs);
    child.on('close', (code) => {
      clearTimeout(timer);
      if (truncated) {
        stdout += '\n...[truncated]...\n';
      }
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout,
        stderr,
        timedOut,
        truncated,
      });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ exitCode: 1, stdout, stderr: `${stderr}${error.message}`, timedOut, truncated });
    });
  });
}
