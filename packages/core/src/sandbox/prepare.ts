import type { Sandbox } from '../ports/sandbox.js';

export const FACTORY_BIN = '/workspace/.factory-bin';
export const FACTORY_PATH = `/workspace/node_modules/.bin:${FACTORY_BIN}/bin:${FACTORY_BIN}/node_modules/.bin:/usr/local/bin:/usr/bin:/bin`;

const execOpts = { timeoutMs: 180_000, maxOutputBytes: 200_000, env: sandboxEnv() };

export function sandboxEnv(): Record<string, string> {
  return {
    PATH: FACTORY_PATH,
    HOME: '/workspace/.factory-bin/home',
    npm_config_cache: '/workspace/.factory-bin/npm-cache',
    COREPACK_HOME: '/workspace/.factory-bin/corepack',
    COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
  };
}

async function exists(sandbox: Sandbox, filePath: string): Promise<boolean> {
  const result = await sandbox.exec(['test', '-f', filePath], {
    timeoutMs: 10_000,
    maxOutputBytes: 2_000,
  });
  return result.exitCode === 0;
}

async function directoryExists(sandbox: Sandbox, filePath: string): Promise<boolean> {
  const result = await sandbox.exec(['test', '-d', filePath], {
    timeoutMs: 10_000,
    maxOutputBytes: 2_000,
  });
  return result.exitCode === 0;
}

async function commandOk(sandbox: Sandbox, argv: string[]): Promise<boolean> {
  const result = await sandbox.exec(argv, {
    timeoutMs: 20_000,
    maxOutputBytes: 4_000,
    env: sandboxEnv(),
  });
  return result.exitCode === 0;
}

async function run(sandbox: Sandbox, argv: string[]): Promise<void> {
  const result = await sandbox.exec(argv, execOpts);
  if (result.exitCode !== 0) {
    const output = `${result.stdout}\n${result.stderr}`.trim();
    throw new Error(`${argv.join(' ')} failed${output ? `: ${output}` : ''}`);
  }
}

async function ensureProgram(sandbox: Sandbox, program: string): Promise<void> {
  if (await commandOk(sandbox, [program, '--version'])) return;
  if (program === 'pnpm' || program === 'yarn') {
    await run(sandbox, ['mkdir', '-p', FACTORY_BIN]);
    await run(sandbox, ['npm', 'install', '--prefix', FACTORY_BIN, `${program}@latest`]);
  }
  if (!(await commandOk(sandbox, [program, '--version']))) {
    throw new Error(`${program} is not available in the sandbox`);
  }
}

export async function prepareSandbox(
  sandbox: Sandbox,
  commands: readonly string[] = [],
): Promise<void> {
  if (!(await exists(sandbox, '/workspace/package.json'))) return;
  await sandbox.exec(
    ['mkdir', '-p', FACTORY_BIN, `${FACTORY_BIN}/home`, `${FACTORY_BIN}/npm-cache`],
    {
      timeoutMs: 10_000,
      maxOutputBytes: 2_000,
    },
  );
  const programs = new Set(
    commands
      .map((command) => command.trim().split(/\s+/)[0] ?? '')
      .filter((program) => program === 'pnpm' || program === 'yarn' || program === 'npm'),
  );
  if (await exists(sandbox, '/workspace/pnpm-lock.yaml')) programs.add('pnpm');
  if (await exists(sandbox, '/workspace/yarn.lock')) programs.add('yarn');
  if (programs.size === 0) programs.add('npm');
  for (const program of programs) {
    if (program !== 'npm') await ensureProgram(sandbox, program);
  }
  if (await directoryExists(sandbox, '/workspace/node_modules')) return;
  if (programs.has('pnpm') && (await exists(sandbox, '/workspace/pnpm-lock.yaml'))) {
    await run(sandbox, ['pnpm', 'install', '--frozen-lockfile']);
    return;
  }
  if (programs.has('yarn') && (await exists(sandbox, '/workspace/yarn.lock'))) {
    await run(sandbox, ['yarn', 'install', '--frozen-lockfile']);
    return;
  }
  if (await exists(sandbox, '/workspace/package-lock.json')) {
    await run(sandbox, ['npm', 'ci']);
    return;
  }
  await run(sandbox, ['npm', 'install']);
}
