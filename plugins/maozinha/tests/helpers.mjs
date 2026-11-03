import { pathToFileURL } from 'node:url';
import { prepare, root } from '../scripts/runtime.mjs';
import { join } from 'node:path';

export async function dependencies() {
  const runtime = await prepare();
  const load = (name) => import(pathToFileURL(runtime.require.resolve(name)).href);
  const [{ Client }, { StdioClientTransport }, { McpServer }, { z }] = await Promise.all([
    load('@modelcontextprotocol/sdk/client/index.js'), load('@modelcontextprotocol/sdk/client/stdio.js'),
    load('@modelcontextprotocol/sdk/server/mcp.js'), load('zod'),
  ]);
  return { ...runtime, Client, StdioClientTransport, McpServer, z, load };
}

export async function connect() {
  const { Client, StdioClientTransport } = await dependencies();
  const transport = new StdioClientTransport({
    command: process.execPath, args: [join(root, 'scripts/start.mjs')], stderr: 'pipe',
  });
  let errors = '';
  transport.stderr?.on('data', (data) => { errors += data.toString(); });
  const client = new Client({ name: 'maozinha-tests', version: '0.1.0' });
  try { await client.connect(transport); } catch (error) {
    await transport.close();
    throw new Error(`${error.message}\n${errors}`);
  }
  return { client, transport, errors: () => errors };
}

export async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(result.content.map((item) => item.text ?? '').join('\n'));
  return JSON.parse(result.content.find((item) => item.type === 'text').text);
}
