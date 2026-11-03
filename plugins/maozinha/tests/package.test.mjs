import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, access } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const json = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'));

test('pacote e marketplaces mantêm identidade, versões e caminhos válidos', async () => {
  const manifest = await json('plugin.json');
  assert.equal(manifest.$schema, 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  assert.equal(manifest.name, 'maozinha');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.ok(manifest.extensions['com.openai'].interface.shortDescription.length <= 30);
  const names = [];
  for (const host of ['bithub', 'claude', 'cursor']) {
    const compatible = await json(`.${host}-plugin/plugin.json`);
    assert.equal(compatible.name, manifest.name);
    assert.equal(compatible.version, manifest.version);
    assert.equal(compatible.mcpServers, './.mcp.json');
    const catalog = await json(`../../.${host}-plugin/marketplace.json`);
    names.push(catalog.plugins.map((entry) => entry.name));
    const entries = catalog.plugins.filter((entry) => entry.name === manifest.name);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].source, './plugins/maozinha');
    if (entries[0].version) assert.equal(entries[0].version, manifest.version);
  }
  assert.deepEqual(names[0], names[1]);
  assert.deepEqual(names[1], names[2]);
  const portable = await json('mcp.json');
  const legacy = await json('.mcp.json');
  assert.equal(portable.$schema, 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  assert.deepEqual(portable.mcpServers.maozinha.args, ['${PLUGIN_ROOT}/scripts/start.mjs']);
  assert.deepEqual(legacy.mcpServers.maozinha.args, ['${CLAUDE_PLUGIN_ROOT}/scripts/start.mjs']);
  for (const file of ['scripts/start.mjs', 'skills/desktop-control/SKILL.md', 'assets/logo.jpg']) await access(new URL(file, root));
  const dependencies = await json('server/package.json');
  const lock = await json('server/package-lock.json');
  assert.deepEqual(lock.packages[''].dependencies, dependencies.dependencies);
  assert.equal(lock.version, manifest.version);
});
