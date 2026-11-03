import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const support = join(homedir(), 'Library', 'Application Support', 'Maozinha');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const exists = (path) => access(path).then(() => true, () => false);

function run(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    // A preparação nunca escreve no stdout reservado ao protocolo MCP.
    child.stdout?.pipe(process.stderr);
    child.once('error', reject);
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(`${command} terminou com código ${code}.`)));
  });
}

async function locked(path, action) {
  await mkdir(dirname(path), { recursive: true });
  const deadline = Date.now() + 120_000;
  for (;;) {
    try { await mkdir(path); break; } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() > deadline) throw new Error(`Preparação ocupada. Se nenhum processo estiver preparando o plugin, remova ${path}.`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  try { return await action(); } finally { await rm(path, { recursive: true, force: true }); }
}

export async function prepare() {
  if (process.platform !== 'darwin') throw new Error(`Sistema ${process.platform} ainda não suportado. Esta versão requer macOS.`);
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('Instale Node.js 20 ou superior.');
  const lock = await readFile(join(root, 'server/package-lock.json'));
  const runtime = join(support, 'runtime', hash(lock).slice(0, 16));
  const native = join(support, 'bin', 'maozinha-macos');
  await locked(join(support, 'setup.lock'), async () => {
    if (!await exists(join(runtime, '.ready'))) {
      await mkdir(runtime, { recursive: true });
      await writeFile(join(runtime, 'package.json'), await readFile(join(root, 'server/package.json')));
      await writeFile(join(runtime, 'package-lock.json'), lock);
      await run('npm', ['ci', '--prefix', runtime, '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund']);
      await writeFile(join(runtime, '.ready'), 'ok\n');
    }
    const source = join(root, 'server/native/MacOS.swift');
    const digest = hash(await readFile(source));
    const previous = await readFile(`${native}.sha256`, 'utf8').catch(() => '');
    if (previous !== digest || !await exists(native)) {
      await mkdir(dirname(native), { recursive: true });
      const temporary = `${native}.${process.pid}.tmp`;
      try {
        await run('/usr/bin/xcrun', ['swiftc', '-O', '-swift-version', '5', source, '-o', temporary]);
        await rename(temporary, native);
        await writeFile(`${native}.sha256`, digest);
      } finally { await rm(temporary, { force: true }); }
    }
  });
  return { native, require: createRequire(join(runtime, 'package.json')) };
}
