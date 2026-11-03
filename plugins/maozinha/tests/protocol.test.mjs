import assert from 'node:assert/strict';
import test from 'node:test';
import { connect, call, dependencies } from './helpers.mjs';
import { createServer } from '../server/server.mjs';

test('MCP stdio: handshake, descoberta, permissões e validação sem ações', { skip: process.platform !== 'darwin' }, async (t) => {
  const { client, errors } = await connect();
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.equal(tools.length, 12);
  assert.equal(new Set(tools.map((tool) => tool.name)).size, 12);
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(typeof tool.annotations.readOnlyHint, 'boolean');
  }
  const permissions = await call(client, 'desktop_permissions');
  assert.equal(permissions.platform, 'macos');
  assert.equal(typeof permissions.accessibility, 'boolean');
  assert.equal(typeof permissions.screenCapture, 'boolean');
  assert.ok(permissions.executable.endsWith('maozinha-macos'));
  assert.ok(Array.isArray(permissions.screens));
  const { apps } = await call(client, 'desktop_apps');
  assert.ok(apps.length > 0);
  assert.ok(apps.every((app) => Number.isInteger(app.pid)));
  const cases = [
    ['desktop_click', { expectedPid: 1, x: 0, y: 0, count: 3 }],
    ['desktop_type_text', { expectedPid: 1, text: '' }],
    ['desktop_key', { expectedPid: 1, key: 'a', modifiers: ['sudo'] }],
    ['desktop_key', { expectedPid: 999999999999, key: 'a' }],
    ['desktop_snapshot', { maxNodes: 1001 }],
    ['desktop_open_app', { bundleId: 'x; touch /tmp/invalid' }],
    ['desktop_request_permission', { permission: 'all' }],
  ];
  for (const [name, args] of cases) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(result.isError, true, name);
  }
  const wrongForeground = await client.callTool({ name: 'desktop_click', arguments: { expectedPid: 1, x: 0, y: 0 } });
  assert.equal(wrongForeground.isError, true);
  assert.match(wrongForeground.content[0].text, permissions.accessibility ? /primeiro plano mudou/ : /não autorizada/);
  const stale = await client.callTool({ name: 'desktop_element_action', arguments: { ref: 'invalid', action: 'press' } });
  assert.equal(stale.isError, true);
  assert.match(stale.content[0].text, permissions.accessibility ? /expirada ou desconhecida/ : /não autorizada/);
  if (!permissions.screenCapture) {
    const screenshot = await client.callTool({ name: 'desktop_screenshot', arguments: {} });
    assert.equal(screenshot.isError, true);
    assert.match(screenshot.content[0].text, /não autorizada/);
  }
  assert.equal(errors(), '');
});

test('erros do adaptador e imagens seguem o formato MCP', { skip: process.platform !== 'darwin' }, async () => {
  const { McpServer, z, Client, load } = await dependencies();
  const { InMemoryTransport } = await load('@modelcontextprotocol/sdk/inMemory.js');
  const calls = [];
  const adapter = { async call(operation, parameters) {
    calls.push({ operation, parameters });
    if (operation === 'screenshot') return { image: 'aW1hZ2U=', pixelWidth: 1, pointsPerPixelX: 2 };
    throw new Error('resultado incerto');
  } };
  const server = createServer({ McpServer, z, adapter });
  const client = new Client({ name: 'contract-test', version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const screenshot = await client.callTool({ name: 'desktop_screenshot', arguments: {} });
    assert.deepEqual(screenshot.content[1], { type: 'image', data: 'aW1hZ2U=', mimeType: 'image/png' });
    assert.deepEqual(JSON.parse(screenshot.content[0].text), { pixelWidth: 1, pointsPerPixelX: 2 });
    assert.deepEqual(calls[0].parameters, { screenIndex: 0, maxWidth: 1440 });
    const error = await client.callTool({ name: 'desktop_key', arguments: { expectedPid: 123, key: 'a' } });
    assert.equal(error.isError, true);
    assert.equal(error.content[0].text, 'resultado incerto');
    assert.equal(calls.length, 2, 'nenhuma repetição automática');
    assert.deepEqual(calls[1].parameters.modifiers, []);
  } finally { await client.close(); await server.close(); }
});
