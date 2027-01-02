import { spawn, type ChildProcess } from 'node:child_process';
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
  copyDirectory(
    sourceDir: string,
    container: string,
    destPath: string,
    opts: {
      timeoutMs: number;
      maxOutputBytes: number;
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
  copyDirectory(sourceDir, container, destPath, opts) {
    return copyDirectoryToContainer(sourceDir, container, destPath, opts);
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
      killGroup(child);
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

export function copyDirectoryToContainer(
  sourceDir: string,
  container: string,
  destPath: string,
  opts: { timeoutMs: number; maxOutputBytes: number },
): Promise<ExecResult> {
  return new Promise((resolve) => {
    const pack = spawn('tar', ['-C', sourceDir, '-cf', '-', '.'], {
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const extract = spawn(
      'docker',
      [
        'exec',
        '-i',
        '--user',
        '0',
        container,
        'tar',
        '--no-same-owner',
        '-C',
        destPath,
        '-xf',
        '-',
      ],
      {
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let stdout = '';
    let stderr = '';
    let truncated = false;
    let timedOut = false;
    let packCode: number | null = null;
    let extractCode: number | null = null;
    let settled = false;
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
    const finish = () => {
      if (settled || packCode === null || extractCode === null) return;
      settled = true;
      clearTimeout(timer);
      if (truncated) stdout += '\n...[truncated]...\n';
      const exitCode = timedOut ? 124 : packCode !== 0 ? packCode : extractCode;
      resolve({ exitCode, stdout, stderr, timedOut, truncated });
    };
    pack.stdout?.pipe(extract.stdin!);
    pack.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });
    extract.stdout?.on('data', (chunk: Buffer) => {
      stdout = append(stdout, chunk);
    });
    extract.stderr?.on('data', (chunk: Buffer) => {
      stderr = append(stderr, chunk);
    });
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(pack);
      killGroup(extract);
    }, opts.timeoutMs);
    pack.on('close', (code) => {
      packCode = code ?? 1;
      finish();
    });
    extract.on('close', (code) => {
      extractCode = code ?? 1;
      finish();
    });
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killGroup(pack);
      killGroup(extract);
      resolve({
        exitCode: 1,
        stdout,
        stderr: `${stderr}${error.message}`,
        timedOut,
        truncated,
      });
    };
    pack.on('error', fail);
    extract.on('error', fail);
  });
}

function killGroup(child: ChildProcess): void {
  if (!child.pid) return;
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    child.kill('SIGKILL');
  }
}
