import { createServer } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startBridge } from '../mcp-bridge/bridge';
import {
  type BridgeClient,
  type BridgeStatus,
  type SocketConstructor,
  startBridgeClient,
} from '../src/agent/bridgeClient';
import { toolSetHash } from '../src/agent/bridgeProtocol';
import { AGENT_TOOLS, type ToolResult } from '../src/agent/tools';

const HASH = toolSetHash(AGENT_TOOLS);
const cleanups: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Node's WebSocket sends no Origin; a browser tab on the dev server sends this one. */
let opened = 0;
class TabSocket extends WebSocket {
  constructor(url: string) {
    super(url, { origin: 'http://localhost:5173' });
    opened++;
  }
}
const Socket = TabSocket as unknown as SocketConstructor;

/** A port nothing listens on. */
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function bridgeOn(port: number) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const bridge = await startBridge({ port, transport: serverSide });
  const mcp = new Client({ name: 'test', version: '0' });
  await mcp.connect(clientSide);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await mcp.close();
    await bridge.close();
  };
  cleanups.push(close);
  return { bridge, mcp, close };
}

function client(
  port: number,
  options: { hash?: string; run?: (name: string, input: unknown) => Promise<ToolResult> } = {},
) {
  const statuses: { status: BridgeStatus; message?: string }[] = [];
  const handle: BridgeClient = startBridgeClient({
    port,
    toolsHash: options.hash ?? HASH,
    run: options.run ?? (async () => ({ ok: true, value: null })),
    onStatus: (status, message) => statuses.push(message ? { status, message } : { status }),
    WebSocket: Socket,
    retryMs: 25,
  });
  cleanups.push(() => handle.stop());
  return { handle, statuses };
}

async function until(check: () => boolean, ms = 3000) {
  for (let t = 0; t < ms && !check(); t += 10) await sleep(10);
  expect(check()).toBe(true);
}

describe('bridge client, the tab side', () => {
  it('Claude Code started later: waits, connects when the bridge starts, and again after a restart', async () => {
    const port = await freePort();
    const { handle, statuses } = client(port);
    await sleep(80);
    expect(handle.status).toBe('waiting');
    expect(statuses).toEqual([{ status: 'waiting' }]);

    const first = await bridgeOn(port);
    await until(() => handle.status === 'connected');
    expect(first.bridge.connected).toBe(true);

    await first.close();
    await until(() => handle.status === 'waiting');
    const second = await bridgeOn(port);
    await until(() => handle.status === 'connected' && second.bridge.connected);
    expect(statuses.map((s) => s.status)).toEqual(['waiting', 'connected', 'waiting', 'connected']);
  });

  it('runs a call from an MCP client through run and sends the result back', async () => {
    const port = await freePort();
    const { mcp, bridge } = await bridgeOn(port);
    const seen: [string, unknown][] = [];
    const { handle } = client(port, {
      run: async (name, input) => {
        seen.push([name, input]);
        return { ok: true, value: { faces: 6 } };
      },
    });
    await until(() => handle.status === 'connected' && bridge.connected);
    const result = await mcp.callTool({ name: 'find_faces', arguments: { normal: [0, 0, 1] } });
    expect(seen).toEqual([['find_faces', { normal: [0, 0, 1] }]]);
    expect(result.content).toEqual([{ type: 'text', text: '{"faces":6}' }]);
  });

  it('turns a throwing run into an error result rather than leaving the call hanging', async () => {
    const port = await freePort();
    const { mcp, bridge } = await bridgeOn(port);
    const { handle } = client(port, {
      run: async () => {
        throw new Error('boom');
      },
    });
    await until(() => handle.status === 'connected' && bridge.connected);
    const result = await mcp.callTool({ name: 'get_selection', arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'Internal error: boom' }]);
  });

  it('shows busy while another tab is connected, and connects once it leaves', async () => {
    const port = await freePort();
    const { bridge } = await bridgeOn(port);
    const first = client(port);
    await until(() => first.handle.status === 'connected' && bridge.connected);
    const second = client(port);
    await until(() => second.handle.status === 'busy');
    expect(second.statuses.at(-1)?.message).toBe('Another Boxelino tab is connected to Claude Code.');
    first.handle.stop();
    await until(() => second.handle.status === 'connected');
  });

  it('shows mismatch for a different tool set, with the message from the bridge', async () => {
    const port = await freePort();
    await bridgeOn(port);
    const { handle, statuses } = client(port, { hash: '00000000' });
    await until(() => handle.status === 'mismatch');
    expect(statuses.at(-1)?.message).toContain('different version');
    // It keeps trying, and the refusal stays on show rather than flickering back to waiting.
    await sleep(150);
    expect(handle.status).toBe('mismatch');
    expect(statuses.filter((s) => s.status === 'waiting')).toHaveLength(1);
  });

  it('closes the connection on stop and makes no further attempts', async () => {
    const port = await freePort();
    const { bridge } = await bridgeOn(port);
    const { handle } = client(port);
    await until(() => handle.status === 'connected' && bridge.connected);
    handle.stop();
    await until(() => !bridge.connected);
    const before = opened;
    await sleep(150); // six retry periods
    expect(opened).toBe(before);
  });

  it('makes no further attempts after stop while the bridge is down', async () => {
    const port = await freePort();
    const { handle } = client(port);
    await sleep(60);
    handle.stop();
    const before = opened;
    await sleep(150);
    expect(opened).toBe(before);
  });
});
