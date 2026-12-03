// Starts the Boxelino MCP bridge for Claude Code:
//   node mcp-bridge/index.mjs [--port 47321]
// Claude Code runs it through the project's .mcp.json and talks MCP over stdin and stdout.
//
// Plain JavaScript that loads the TypeScript bridge through Vite's own module graph, as
// bench/index.mjs does, so it needs no build step and always runs the current tools.
// Stdout carries the MCP protocol: nothing else may be printed there. Vite is silenced and
// every message of the bridge's own goes to stderr, which Claude Code keeps in its MCP logs.
//
// Settings: --port or BOXELINO_BRIDGE_PORT (default 47321), and BOXELINO_BRIDGE_ORIGINS, a
// comma-separated list of extra page origins allowed to connect besides http://localhost and
// http://127.0.0.1 on any port and the desktop app's app://boxelino.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const log = (message) => process.stderr.write(`[boxelino bridge] ${message}\n`);

function setting() {
  const args = process.argv.slice(2);
  const flag = args.indexOf('--port');
  const text = flag >= 0 ? args[flag + 1] : process.env.BOXELINO_BRIDGE_PORT;
  const port = text === undefined || text === '' ? 47321 : Number(text);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    log(`Ignoring the port "${text}": not a whole number from 0 to 65535. Using 47321.`);
    return 47321;
  }
  return port;
}

const started = Date.now();
const vite = await createServer({
  configFile: false,
  root,
  logLevel: 'silent',
  clearScreen: false,
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
});
let bridgeModule;
try {
  bridgeModule = await vite.ssrLoadModule('/mcp-bridge/bridge.ts');
} finally {
  await vite.close();
}

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const origins = (process.env.BOXELINO_BRIDGE_ORIGINS ?? '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const bridge = await bridgeModule.startBridge({
  port: setting(),
  origins,
  version,
  transport: new StdioServerTransport(),
  log,
});
log(`Ready in ${Date.now() - started} ms`);

// When Claude Code goes away (stdin closes) or stops the server, close the socket and exit, so no
// stray bridge keeps holding the port.
let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await bridge.close().catch(() => {});
  process.exit(0);
};
process.stdin.on('end', shutdown);
process.stdin.on('close', shutdown);
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
