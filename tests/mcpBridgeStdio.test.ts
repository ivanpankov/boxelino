import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { describe, expect, it } from 'vitest';
import { BRIDGE_INSTRUCTIONS } from '../src/agent/systemPrompt';
import { AGENT_TOOLS } from '../src/agent/tools';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Whether something can listen on the port again (the bridge let it go). */
async function canListen(port: number): Promise<boolean> {
  const server = createServer();
  const ok = await new Promise<boolean>((resolve) => {
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => resolve(true));
  });
  if (ok) await new Promise((resolve) => server.close(resolve));
  return ok;
}

describe('the bridge started as Claude Code starts it', () => {
  it('registers the boxelino server in .mcp.json', () => {
    const config = JSON.parse(readFileSync(`${ROOT}/.mcp.json`, 'utf8')) as {
      mcpServers: Record<string, { type: string; command: string; args: string[] }>;
    };
    expect(config.mcpServers.boxelino).toEqual({ type: 'stdio', command: 'node', args: ['mcp-bridge/index.mjs'] });
  });

  it('starts over stdio, keeps stdout to JSON-RPC, lists the tools, and frees the port on close', async () => {
    const port = await freePort();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['mcp-bridge/index.mjs'],
      cwd: ROOT,
      env: { ...(process.env as Record<string, string>), BOXELINO_BRIDGE_PORT: String(port) },
      stderr: 'pipe',
    });
    let stderr = '';
    transport.stderr?.on('data', (chunk: Buffer) => (stderr += String(chunk)));
    // A line on stdout that is not JSON-RPC makes the transport report an error.
    const errors: Error[] = [];
    const client = new Client({ name: 'test', version: '0' });
    client.onerror = (error) => errors.push(error);

    const started = performance.now();
    await client.connect(transport);
    const { tools } = await client.listTools();
    const startup = performance.now() - started;

    expect(tools.map((t) => t.name)).toEqual(AGENT_TOOLS.map((t) => t.name));
    expect(client.getInstructions()).toBe(BRIDGE_INSTRUCTIONS);
    expect(client.getServerVersion()).toMatchObject({ name: 'boxelino' });
    const noTab = await client.callTool({ name: 'get_model_summary', arguments: {} });
    expect(noTab.isError).toBe(true);
    expect(JSON.stringify(noTab.content)).toContain(`port ${port}`);
    expect(errors).toEqual([]);
    expect(stderr).toContain(`ws://127.0.0.1:${port}`);
    expect(await canListen(port)).toBe(false);

    await client.close();
    let freed = false;
    for (let i = 0; i < 100 && !freed; i++) {
      freed = await canListen(port);
      if (!freed) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(freed).toBe(true);
    // Reported in the test output.
    console.info(`Bridge start-up over stdio, connect to tool list: ${Math.round(startup)} ms`);
  }, 30_000);
});
