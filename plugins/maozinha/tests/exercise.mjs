import assert from 'node:assert/strict';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { root } from '../scripts/runtime.mjs';
import { connect, call } from './helpers.mjs';

const run = promisify(execFile);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const { client } = await connect();
let directory, fixture;
let previous;
try {
  const permissions = await call(client, 'desktop_permissions');
  assert.equal(permissions.accessibility, true, 'Conceda Acessibilidade antes de executar o ensaio.');
  if (process.argv.includes('--screenshot')) assert.equal(permissions.screenCapture, true, 'Conceda Gravação de Tela antes do ensaio com screenshot.');
  previous = (await call(client, 'desktop_apps')).apps.find((app) => app.frontmost);
  directory = await mkdtemp(join(tmpdir(), 'maozinha-exercise-'));
  const contents = join(directory, 'MaozinhaFixture.app/Contents');
  await mkdir(join(contents, 'MacOS'), { recursive: true });
  await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.carsio.maozinha.fixture</string><key>CFBundleExecutable</key><string>fixture</string><key>CFBundleName</key><string>MaozinhaFixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
  const binary = join(contents, 'MacOS/fixture');
  await run('/usr/bin/xcrun', ['swiftc', '-swift-version', '5', join(root, 'tests/Fixture.swift'), '-o', binary]);
  fixture = spawn(binary, [], { stdio: 'ignore' });
  const pid = fixture.pid;
  const snap = () => call(client, 'desktop_snapshot', { pid, maxDepth: 12 });
  let snapshot;
  for (let attempt = 0; attempt < 40; attempt++) {
    await pause(100);
    snapshot = await snap().catch(() => null);
    if (snapshot?.nodes.some((node) => node.AXIdentifier === 'fixture-input')) break;
  }
  const find = (state, identifier) => {
    const node = state.nodes.find((item) => item.AXIdentifier === identifier);
    assert.ok(node, `Elemento ausente: ${identifier}`);
    return node;
  };
  const center = (node) => ({ x: node.bounds.x + node.bounds.width / 2, y: node.bounds.y + node.bounds.height / 2 });
  find(snapshot, 'fixture-input');
  const secure = find(snapshot, 'fixture-secure');
  assert.equal(secure.valueRedacted, true);
  assert.equal(secure.value, undefined);
  assert.ok(!JSON.stringify(snapshot).includes('fixture-secret-value'));
  const oldRef = find(snapshot, 'fixture-input').ref;
  await call(client, 'desktop_element_action', { ref: oldRef, action: 'set_value', value: 'ação 🖐️' });
  const stale = await client.callTool({ name: 'desktop_element_action', arguments: { ref: oldRef, action: 'focus' } });
  assert.equal(stale.isError, true);
  snapshot = await snap();
  assert.equal(find(snapshot, 'fixture-input').value, 'ação 🖐️');
  await call(client, 'desktop_element_action', { ref: find(snapshot, 'fixture-input').ref, action: 'focus' });
  await call(client, 'desktop_key', { expectedPid: pid, key: 'a', modifiers: ['command'] });
  await call(client, 'desktop_type_text', { expectedPid: pid, text: 'Mãozinha — olá 👋 日本語' });
  await call(client, 'desktop_key', { expectedPid: pid, key: 'tab' });
  await pause(150);
  snapshot = await snap();
  assert.equal(find(snapshot, 'fixture-input').value, 'Mãozinha — olá 👋 日本語');
  await call(client, 'desktop_element_action', { ref: find(snapshot, 'fixture-button').ref, action: 'press' });
  await pause(100);
  snapshot = await snap();
  assert.equal(find(snapshot, 'fixture-status').value, 'Status: 1');
  const button = center(find(snapshot, 'fixture-button'));
  await call(client, 'desktop_click', { expectedPid: pid, ...button });
  await pause(150);
  snapshot = await snap();
  assert.equal(find(snapshot, 'fixture-status').value, 'Status: 2');
  const input = center(find(snapshot, 'fixture-input'));
  await call(client, 'desktop_click', { expectedPid: pid, ...input, count: 2 });
  await call(client, 'desktop_drag', { expectedPid: pid, fromX: input.x - 50, fromY: input.y, toX: input.x + 50, toY: input.y, durationMs: 150 });
  snapshot = await snap();
  const scroll = snapshot.nodes.find((node) => node.role === 'AXScrollArea');
  assert.ok(scroll);
  const beforeScroll = snapshot.nodes.find((node) => node.role === 'AXScrollBar')?.value;
  await call(client, 'desktop_scroll', { expectedPid: pid, ...center(scroll), dy: -500 });
  await pause(200);
  snapshot = await snap();
  const afterScroll = snapshot.nodes.find((node) => node.role === 'AXScrollBar')?.value;
  assert.ok(afterScroll > beforeScroll, `Rolagem deve avançar: ${beforeScroll} -> ${afterScroll}`);
  const wrongApp = await client.callTool({ name: 'desktop_click', arguments: { expectedPid: 1, ...button } });
  assert.equal(wrongApp.isError, true);
  const outside = await client.callTool({ name: 'desktop_click', arguments: { expectedPid: pid, x: 99999, y: 99999 } });
  assert.equal(outside.isError, true);
  assert.match(outside.content[0].text, /fora dos monitores/);
  const activated = await call(client, 'desktop_open_app', { bundleId: 'com.carsio.maozinha.fixture' });
  assert.equal(activated.pid, pid);
  if (process.argv.includes('--screenshot')) {
    const screenshot = await client.callTool({ name: 'desktop_screenshot', arguments: { maxWidth: 640 } });
    assert.ok(!screenshot.isError);
    const image = screenshot.content.find((item) => item.type === 'image');
    assert.ok(Buffer.from(image.data, 'base64').subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
    const metadata = JSON.parse(screenshot.content[0].text);
    assert.ok(metadata.pixelWidth <= 640);
    assert.ok(metadata.pointsPerPixelX > 0);
  }
  console.log('Ensaio aprovado: snapshot, campo seguro, set_value, foco, Unicode, atalhos, refs expirados, press, clique simples/duplo, arraste, rolagem, limites de tela, proteção de foco e ativação de app.');
} finally {
  fixture?.kill();
  if (previous?.bundleId) await call(client, 'desktop_open_app', { bundleId: previous.bundleId }).catch(() => {});
  await client.close();
  if (directory) await rm(directory, { recursive: true, force: true });
}
