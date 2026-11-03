import { pathToFileURL } from 'node:url';
import { prepare } from './runtime.mjs';
import { createServer } from '../server/server.mjs';
import { MacOSAdapter } from '../server/adapters/macos.mjs';
try {
  const runtime = await prepare();
  const load = (name) => import(pathToFileURL(runtime.require.resolve(name)).href);
  const [{ McpServer }, { StdioServerTransport }, { z }] = await Promise.all([
    load('@modelcontextprotocol/sdk/server/mcp.js'),
    load('@modelcontextprotocol/sdk/server/stdio.js'), load('zod'),
  ]);
  const adapter = new MacOSAdapter(runtime.native);
  const server = createServer({ McpServer, z, adapter });
  const close = () => { adapter.close(); process.exit(0); };
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
  process.stdin.on('end', close);
  await server.connect(new StdioServerTransport());
} catch (error) {
  console.error(`Mãozinha: ${error.message}`);
  process.exitCode = 1;
}
