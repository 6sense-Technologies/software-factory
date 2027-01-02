import {
  globMatch,
  resolveSafePath,
  type ExecOptions,
  type ExecResult,
  type Sandbox,
  type SandboxStart,
} from '@factory/core';
import { randomUUID } from 'node:crypto';
import { hostRunner, maskSecrets, type CommandRunner } from './command.js';

export class DockerSandbox implements Sandbox {
  private name = '';
  private token = '';
  private started = false;

  constructor(private readonly runner: CommandRunner = hostRunner) {}

  async start(opts: SandboxStart): Promise<void> {
    this.token = opts.token ?? '';
    this.name = `factory-${opts.labels.runId ?? randomUUID()}-${opts.labels.stage ?? 'stage'}`
      .replace(/[^a-zA-Z0-9_.-]/g, '')
      .slice(0, 60);
    const network = opts.network === 'none' ? 'none' : 'factory-allow';
    if (network === 'factory-allow') {
      const existing = await this.runner.run(['docker', 'network', 'inspect', 'factory-allow'], {
        timeoutMs: 10_000,
        maxOutputBytes: 2_000,
      });
      if (existing.exitCode !== 0) {
        const created = await this.runner.run(['docker', 'network', 'create', 'factory-allow'], {
          timeoutMs: 20_000,
          maxOutputBytes: 4_000,
        });
        if (created.exitCode !== 0) {
          throw new Error(`sandbox network failed: ${maskSecrets(created.stderr, [this.token])}`);
        }
      }
    }
    const argv = [
      'docker',
      'run',
      '-d',
      '--name',
      this.name,
      '--label',
      `runId=${opts.labels.runId ?? ''}`,
      '--label',
      `stage=${opts.labels.stage ?? ''}`,
      '--label',
      `createdAt=${opts.labels.createdAt ?? new Date().toISOString()}`,
      '--cap-drop=ALL',
      '--security-opt',
      'no-new-privileges',
      '--read-only',
      '--tmpfs',
      '/tmp:rw,noexec,nosuid,size=64m',
      '--tmpfs',
      `/workspace:rw,exec,size=${opts.limits.diskMb}m`,
      '--pids-limit',
      String(opts.limits.pids),
      '--memory',
      `${opts.limits.memoryMb}m`,
      '--cpus',
      String(opts.limits.cpus),
      '--user',
      '1000:1000',
      '--network',
      network,
      '--workdir',
      '/workspace',
      opts.image,
      'sleep',
      'infinity',
    ];
    const started = await this.runner.run(argv, { timeoutMs: 60_000, maxOutputBytes: 20_000 });
    if (started.exitCode !== 0) {
      throw new Error(`sandbox start failed: ${maskSecrets(started.stderr, [this.token])}`);
    }
    try {
      if (opts.syncDir) {
        // docker cp refuses every write into a --read-only container, even when
        // /workspace is a writable tmpfs. Stream a tar through docker exec instead.
        // Extract as root with --no-same-owner: --cap-drop=ALL cannot restore host
        // ownership, and GNU tar otherwise exits after chmod/utime failures.
        const copied = await this.runner.copyDirectory(opts.syncDir, this.name, '/workspace', {
          timeoutMs: 120_000,
          maxOutputBytes: 20_000,
        });
        if (copied.exitCode !== 0) {
          throw new Error(`sandbox sync failed: ${maskSecrets(copied.stderr, [this.token])}`);
        }
        // chown is also blocked by --cap-drop=ALL. Make the extracted tree usable
        // by uid 1000, then restore the sticky writable workspace directory.
        const readable = await this.runner.run(
          ['docker', 'exec', '--user', '0', this.name, 'chmod', '-R', 'a+rwX', '/workspace'],
          { timeoutMs: 60_000, maxOutputBytes: 20_000 },
        );
        if (readable.exitCode !== 0) {
          throw new Error(
            `sandbox workspace is not writable: ${maskSecrets(readable.stderr, [this.token])}`,
          );
        }
        const writable = await this.runner.run(
          ['docker', 'exec', '--user', '0', this.name, 'chmod', '1777', '/workspace'],
          { timeoutMs: 10_000, maxOutputBytes: 20_000 },
        );
        if (writable.exitCode !== 0) {
          throw new Error(
            `sandbox workspace is not writable: ${maskSecrets(writable.stderr, [this.token])}`,
          );
        }
      }
      this.started = true;
    } catch (error) {
      await this.destroy();
      throw error;
    }
  }

  async exec(cmd: string[], opts: ExecOptions): Promise<ExecResult> {
    this.assertStarted();
    const env = {
      PATH: '/workspace/node_modules/.bin:/workspace/.factory-bin/bin:/workspace/.factory-bin/node_modules/.bin:/usr/local/bin:/usr/bin:/bin',
      HOME: '/workspace/.factory-bin/home',
      npm_config_cache: '/workspace/.factory-bin/npm-cache',
      ...(opts.env ?? {}),
    };
    const envArgs = Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]);
    const result = await this.runner.run(
      ['docker', 'exec', ...envArgs, '-w', opts.cwd ?? '/workspace', this.name, ...cmd],
      {
        timeoutMs: opts.timeoutMs,
        maxOutputBytes: opts.maxOutputBytes,
      },
    );
    return {
      ...result,
      stdout: maskSecrets(result.stdout, [this.token]),
      stderr: maskSecrets(result.stderr, [this.token]),
    };
  }

  async readFile(filePath: string): Promise<Buffer> {
    const safe = this.safe(filePath);
    const result = await this.exec(['cat', '--', safe], {
      timeoutMs: 10_000,
      maxOutputBytes: 2_000_000,
    });
    if (result.exitCode !== 0) throw new Error(`read failed: ${result.stderr}`);
    return Buffer.from(result.stdout);
  }

  async writeFile(filePath: string, content: Buffer): Promise<void> {
    const safe = this.safe(filePath);
    const dir = safe.slice(0, safe.lastIndexOf('/')) || '/workspace';
    const made = await this.runner.run(['docker', 'exec', this.name, 'mkdir', '-p', dir], {
      timeoutMs: 10_000,
      maxOutputBytes: 20_000,
    });
    if (made.exitCode !== 0) throw new Error(maskSecrets(made.stderr, [this.token]));
    const result = await this.runner.run(
      ['docker', 'exec', '-i', this.name, 'sh', '-c', 'cat > "$1"', 'sh', safe],
      {
        timeoutMs: 10_000,
        maxOutputBytes: 20_000,
        input: content,
      },
    );
    if (result.exitCode !== 0) throw new Error(maskSecrets(result.stderr, [this.token]));
  }

  async listFiles(glob: string): Promise<string[]> {
    const result = await this.exec(
      [
        'find',
        '/workspace',
        '(',
        '-name',
        'node_modules',
        '-o',
        '-name',
        '.git',
        '-o',
        '-name',
        'dist',
        '-o',
        '-name',
        'coverage',
        '-o',
        '-name',
        '.factory-bin',
        ')',
        '-prune',
        '-o',
        '-type',
        'f',
        '-print',
      ],
      { timeoutMs: 10_000, maxOutputBytes: 1_000_000 },
    );
    const pattern = glob.replace(/^\/workspace\//, '').replace(/^\.\//, '');
    return result.stdout
      .split('\n')
      .map((line) => line.trim().replace(/^\/workspace\//, ''))
      .filter((line) => line.length > 0 && (pattern.length === 0 || globMatch(pattern, line)))
      .slice(0, pattern.length === 0 ? undefined : 200);
  }

  async destroy(): Promise<void> {
    if (!this.name) return;
    await this.runner.run(['docker', 'rm', '-f', this.name], {
      timeoutMs: 20_000,
      maxOutputBytes: 20_000,
    });
    this.started = false;
  }

  private safe(filePath: string): string {
    return resolveSafePath({
      root: '/workspace',
      requested: filePath,
      allow: [],
      deny: [],
      realpath: (candidate) => candidate,
    });
  }

  private assertStarted(): void {
    if (!this.started) throw new Error('sandbox is not started');
  }
}

export async function removeOrphanSandboxes(
  runner: CommandRunner,
  olderThanMs: number,
  now: number,
): Promise<string[]> {
  const listed = await runner.run(
    ['docker', 'ps', '-a', '--filter', 'label=runId', '--format', '{{.Names}} {{.Labels}}'],
    { timeoutMs: 20_000, maxOutputBytes: 1_000_000 },
  );
  const removed: string[] = [];
  for (const line of listed.stdout.split('\n')) {
    const created = /createdAt=([^, ]+)/.exec(line)?.[1];
    const name = line.split(' ')[0];
    if (!name || !created) continue;
    if (now - Date.parse(created) < olderThanMs) continue;
    await runner.run(['docker', 'rm', '-f', name], { timeoutMs: 20_000, maxOutputBytes: 20_000 });
    removed.push(name);
  }
  return removed;
}
