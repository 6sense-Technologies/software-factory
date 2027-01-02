import type { ExecResult, SandboxStart } from '@factory/core';
import { describe, expect, it } from 'vitest';
import { maskSecrets, type CommandRunner } from './command.js';
import { DockerSandbox, removeOrphanSandboxes } from './docker.js';

function ok(stdout = ''): ExecResult {
  return { exitCode: 0, stdout, stderr: '', timedOut: false, truncated: false };
}

class RecordingRunner implements CommandRunner {
  readonly calls: string[][] = [];
  constructor(
    private readonly respond: (argv: readonly string[]) => ExecResult = () => ok('container\n'),
  ) {}
  async run(argv: readonly string[]): Promise<ExecResult> {
    this.calls.push([...argv]);
    return this.respond(argv);
  }
  async copyDirectory(sourceDir: string, container: string, destPath: string): Promise<ExecResult> {
    const argv = ['copyDirectory', sourceDir, container, destPath];
    this.calls.push(argv);
    return this.respond(argv);
  }
}

const start: SandboxStart = {
  image: 'factory-sandbox:node22',
  repoUrl: 'https://github.com/org/backend.git',
  ref: 'main',
  token: 'ghp_supersecretvalue',
  limits: { cpus: 1, memoryMb: 256, pids: 64, diskMb: 512 },
  network: 'none',
  labels: { runId: 'run-1', stage: 'build', createdAt: '2026-01-01T00:00:00.000Z' },
};

describe('docker sandbox', () => {
  it('starts with dropped capabilities, no network, and no token in argv', async () => {
    const runner = new RecordingRunner();
    const sandbox = new DockerSandbox(runner);
    await sandbox.start(start);
    const argv = runner.calls[0]?.join(' ') ?? '';
    expect(argv).toContain('--cap-drop=ALL');
    expect(argv).toContain('no-new-privileges');
    expect(argv).toContain('--read-only');
    expect(argv).toContain('--network none');
    expect(argv).toContain('--pids-limit 64');
    expect(argv).not.toContain('ghp_supersecretvalue');
    await sandbox.destroy();
    expect(runner.calls.at(-1)?.slice(0, 3)).toEqual(['docker', 'rm', '-f']);
  });

  it('streams the workspace into the read-only container instead of docker cp', async () => {
    const runner = new RecordingRunner((argv) => {
      if (argv[1] === 'run') return ok('id');
      return ok();
    });
    const sandbox = new DockerSandbox(runner);
    await sandbox.start({ ...start, syncDir: '/tmp/factory-workspace' });
    expect(runner.calls.some((call) => call[1] === 'cp')).toBe(false);
    expect(runner.calls).toContainEqual([
      'copyDirectory',
      '/tmp/factory-workspace',
      'factory-run-1-build',
      '/workspace',
    ]);
    expect(
      runner.calls.some(
        (call) => call.includes('chmod') && call.includes('a+rwX') && call.includes('/workspace'),
      ),
    ).toBe(true);
    await sandbox.destroy();
  });

  it('removes the container when the workspace copy fails', async () => {
    const runner = new RecordingRunner((argv) => {
      if (argv[1] === 'run') return ok('id');
      if (argv[0] === 'copyDirectory')
        return { exitCode: 1, stdout: '', stderr: 'missing', timedOut: false, truncated: false };
      return ok();
    });
    const sandbox = new DockerSandbox(runner);
    await expect(sandbox.start({ ...start, syncDir: '/missing' })).rejects.toThrow(
      /sandbox sync failed/,
    );
    expect(runner.calls.at(-1)?.slice(0, 3)).toEqual(['docker', 'rm', '-f']);
  });

  it('rejects path traversal and masks secrets in command output', async () => {
    const runner = new RecordingRunner((argv) => {
      if (argv[0] === 'docker' && argv[1] === 'run') return ok('id');
      return ok('token ghp_supersecretvalue leaked');
    });
    const sandbox = new DockerSandbox(runner);
    await sandbox.start(start);
    await expect(sandbox.readFile('../etc/passwd')).rejects.toThrow(/escapes/);
    const result = await sandbox.exec(['echo', 'hi'], { timeoutMs: 1000, maxOutputBytes: 1000 });
    expect(result.stdout).toContain('[REDACTED]');
    expect(result.stdout).not.toContain('ghp_supersecretvalue');
    expect(maskSecrets('abcdef', ['abcd'])).toBe('[REDACTED]ef');
  });

  it('creates parent directories before writing a new file', async () => {
    const runner = new RecordingRunner((argv) => {
      if (argv[1] === 'run') return ok('id');
      return ok();
    });
    const sandbox = new DockerSandbox(runner);
    await sandbox.start(start);
    await sandbox.writeFile(
      'src/registration/registration.controller.ts',
      Buffer.from('export {}\n'),
    );
    expect(
      runner.calls.some(
        (call) =>
          call.includes('mkdir') &&
          call.includes('-p') &&
          call.includes('/workspace/src/registration'),
      ),
    ).toBe(true);
  });

  it('lists source files and skips dependency directories', async () => {
    const runner = new RecordingRunner((argv) => {
      if (argv[1] === 'run') return ok('id');
      if (argv.includes('find')) {
        return ok('/workspace/src/main.ts\n/workspace/node_modules/left.js\n');
      }
      return ok();
    });
    const sandbox = new DockerSandbox(runner);
    await sandbox.start(start);
    const files = await sandbox.listFiles('src/**/*.ts');
    const find = runner.calls.find((call) => call.includes('find'))?.join(' ') ?? '';
    expect(find).toContain('node_modules');
    expect(find).toContain('.factory-bin');
    expect(find).toContain('-prune');
    expect(files).toEqual(['src/main.ts']);
    expect(await sandbox.listFiles('src/auth/*')).toEqual([]);
  });

  it('removes orphaned sandboxes older than the ttl', async () => {
    const runner = new RecordingRunner((argv) => {
      if (argv.includes('ps')) {
        return ok(
          'old one createdAt=2026-01-01T00:00:00.000Z\nfresh one createdAt=2026-01-01T00:10:00.000Z',
        );
      }
      return ok();
    });
    const removed = await removeOrphanSandboxes(
      runner,
      60_000,
      Date.parse('2026-01-01T00:05:00.000Z'),
    );
    expect(removed).toEqual(['old']);
  });
});
