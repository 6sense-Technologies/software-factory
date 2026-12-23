import { describe, expect, it } from 'vitest';
import { PodmanSandbox } from './podman.js';

const image = process.env.SANDBOX_IMAGE || 'factory-sandbox:node22';

describe('podman abuse', () => {
  it('blocks traversal, network, hangs, and output floods', async () => {
    const sandbox = new PodmanSandbox();
    await sandbox.start({
      image,
      repoUrl: 'local',
      ref: 'main',
      limits: { cpus: 0.5, memoryMb: 128, pids: 32, diskMb: 64 },
      network: 'none',
      labels: { runId: 'abuse', stage: 'test', createdAt: new Date().toISOString() },
    });
    try {
      await expect(sandbox.readFile('../../etc/passwd')).rejects.toThrow(/escapes/);
      const net = await sandbox.exec(
        [
          'node',
          '-e',
          'fetch("http://1.1.1.1").then(()=>process.exit(0)).catch(()=>process.exit(2))',
        ],
        {
          timeoutMs: 10_000,
          maxOutputBytes: 10_000,
        },
      );
      expect(net.exitCode).not.toBe(0);
      const flood = await sandbox.exec(['node', '-e', 'process.stdout.write("x".repeat(200000))'], {
        timeoutMs: 10_000,
        maxOutputBytes: 1_000,
      });
      expect(flood.truncated).toBe(true);
      expect(flood.stdout.length).toBeLessThan(5_000);
      const hung = await sandbox.exec(['node', '-e', 'setInterval(() => {}, 1000)'], {
        timeoutMs: 500,
        maxOutputBytes: 1_000,
      });
      expect(hung.timedOut).toBe(true);
      await sandbox.exec(
        [
          'node',
          '-e',
          'const {spawn}=require("child_process"); for (let i=0;i<100;i++){ try { spawn(process.execPath,["-e","setInterval(()=>{},1000)"]); } catch {} } setTimeout(()=>process.exit(0), 300);',
        ],
        { timeoutMs: 5_000, maxOutputBytes: 10_000 },
      );
      const alive = await sandbox.exec(['echo', 'alive'], {
        timeoutMs: 5_000,
        maxOutputBytes: 1_000,
      });
      expect(alive.stdout).toContain('alive');
    } finally {
      await sandbox.destroy();
    }
  }, 120_000);
});
