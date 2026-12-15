import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { type Bridge, CLOSE_BUSY, CLOSE_MISMATCH, originAllowed, startBridge } from '../mcp-bridge/bridge';
import type { BridgeMessage, CallMessage } from '../src/agent/bridgeProtocol';
import { toolSetHash } from '../src/agent/bridgeProtocol';
import { BRIDGE_INSTRUCTIONS } from '../src/agent/systemPrompt';
import { AGENT_TOOLS, type ToolResult } from '../src/agent/tools';

const HASH = toolSetHash(AGENT_TOOLS);
const ORIGIN = 'http://localhost:5173';
const cleanups: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

type CallResult = { content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean };

/** A bridge on a free port with an MCP client attached over an in-memory transport. */
async function setup(options: { port?: number; origins?: string[]; callTimeoutMs?: number; pingMs?: number } = {}) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const bridge = await startBridge({ port: options.port ?? 0, transport: serverSide, ...options });
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  cleanups.push(
    () => bridge.close(),
    () => client.close(),
  );
  const call = (name: string, args: Record<string, unknown> = {}) =>
    client.callTool({ name, arguments: args }) as Promise<CallResult>;
  return { bridge, client, call };
}

/** A fake tab: connects with an origin, says hello, and answers calls with `answer`. */
async function tab(
  bridge: Bridge,
  options: {
    origin?: string | null;
    hash?: string;
    autoPong?: boolean;
    answer?: (call: CallMessage) => ToolResult | null;
  } = {},
) {
  const {
    origin = ORIGIN,
    hash = HASH,
    autoPong = true,
    answer = () => ({ ok: true, value: { fine: true } }),
  } = options;
  const socket = new WebSocket(`ws://127.0.0.1:${bridge.port}`, origin === null ? { autoPong } : { origin, autoPong });
  const messages: BridgeMessage[] = [];
  const calls: CallMessage[] = [];
  socket.on('message', (data) => {
    const message = JSON.parse(String(data)) as BridgeMessage;
    messages.push(message);
    if (message.type !== 'call') return;
    calls.push(message);
    const result = answer(message);
    if (result) socket.send(JSON.stringify({ type: 'result', id: message.id, result }));
  });
  const closed = new Promise<number>((resolve) => socket.on('close', (code) => resolve(code)));
  const opened = await new Promise<boolean>((resolve) => {
    socket.on('open', () => resolve(true));
    socket.on('error', () => resolve(false));
  });
  if (opened) socket.send(JSON.stringify({ type: 'hello', tools: hash }));
  cleanups.push(() => socket.terminate());
  const first = async () => {
    for (let i = 0; i < 100 && !messages.length; i++) await sleep(10);
    return messages[0];
  };
  return { socket, opened, messages, calls, closed, first };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('MCP bridge server', () => {
  it('lists every agent tool with no tab connected, in registry order, with the same schemas', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(AGENT_TOOLS.map((t) => t.name));
    expect(tools).toHaveLength(28);
    for (const [i, tool] of tools.entries()) {
      expect(tool.description).toBe(AGENT_TOOLS[i]!.description);
      expect(tool.inputSchema).toEqual(AGENT_TOOLS[i]!.input_schema);
    }
    // The group repaint option reaches this host with the app's schema and a description that says what it does.
    const paint = tools.find((t) => t.name === 'paint')!;
    expect(paint.inputSchema.properties).toHaveProperty('repaint_contents', {
      type: 'boolean',
      description: expect.stringContaining('remove the material of every face and group inside'),
    });
    expect(paint.description).toMatch(/keep it, unless repaint_contents is set/);
  });

  it('gives the working instructions and its name on connect', async () => {
    const { client } = await setup();
    expect(client.getInstructions()).toBe(BRIDGE_INSTRUCTIONS);
    expect(client.getServerVersion()?.name).toBe('boxelino');
  });

  it('answers a call with no tab with an error that says how to connect and names the port', async () => {
    const { bridge, call } = await setup();
    const result = await call('get_model_summary');
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('No Boxelino tab is connected');
    expect(result.content[0]!.text).toContain('Preferences');
    expect(result.content[0]!.text).toContain(String(bridge.port));
  });

  it('forwards a call to the tab and returns its success as JSON text', async () => {
    const { bridge, call } = await setup();
    const t = await tab(bridge, { answer: () => ({ ok: true, value: { created: { faces: [{ id: 7 }] } } }) });
    expect(await t.first()).toEqual({ type: 'welcome' });
    expect(bridge.connected).toBe(true);
    const result = await call('draw_rectangle', { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [0, 500, 0] });
    expect(t.calls[0]).toMatchObject({ name: 'draw_rectangle', input: { side_a: [1000, 0, 0] } });
    expect(result.isError).toBeFalsy();
    expect(result.content).toEqual([{ type: 'text', text: '{"created":{"faces":[{"id":7}]}}' }]);
  });

  it("returns the tab's failure as an error result", async () => {
    const { bridge, call } = await setup();
    await (await tab(bridge, { answer: () => ({ ok: false, error: 'There is no face 99 in Model' }) })).first();
    const result = await call('push_pull', { face: 99, distance: 10 });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'There is no face 99 in Model' }]);
  });

  it('returns a capture as an image/png content block beside the text', async () => {
    const { bridge, call } = await setup();
    const image = { mediaType: 'image/png' as const, base64: 'iVBORw0KGgo=', width: 697, height: 1024 };
    await (await tab(bridge, { answer: () => ({ ok: true, value: { captured: true }, image }) })).first();
    const result = await call('capture_view');
    expect(result.content).toEqual([
      { type: 'text', text: '{"captured":true}' },
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
    ]);
  });

  it('sends parallel calls to the tab one after the other', async () => {
    const { bridge, call } = await setup();
    let open = 0;
    let most = 0;
    const t = await tab(bridge, { answer: () => null });
    // Answer each call 30 ms after it arrives, counting how many are outstanding at once.
    t.socket.on('message', (data) => {
      const message = JSON.parse(String(data)) as BridgeMessage;
      if (message.type !== 'call') return;
      most = Math.max(most, ++open);
      setTimeout(() => {
        open--;
        t.socket.send(JSON.stringify({ type: 'result', id: message.id, result: { ok: true, value: message.name } }));
      }, 30);
    });
    await t.first();
    const results = await Promise.all([call('get_selection'), call('get_model_summary'), call('find_faces')]);
    expect(most).toBe(1);
    expect(t.calls.map((c) => c.name)).toEqual(['get_selection', 'get_model_summary', 'find_faces']);
    expect(results.map((r) => r.content[0]!.text)).toEqual(['"get_selection"', '"get_model_summary"', '"find_faces"']);
  });

  it('fails the running call when the tab disconnects, and says to read the model again', async () => {
    const { bridge, call } = await setup();
    const t = await tab(bridge, { answer: () => null });
    await t.first();
    const pending = call('push_pull', { face: 3, distance: 100 });
    for (let i = 0; i < 100 && !t.calls.length; i++) await sleep(10);
    t.socket.close();
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('disconnected');
    expect(result.content[0]!.text).toContain('Read the model again');
    expect((await call('get_selection')).content[0]!.text).toContain('No Boxelino tab is connected');
  });

  it('fails a call the tab does not answer in time', async () => {
    const { bridge, call } = await setup({ callTimeoutMs: 100 });
    const t = await tab(bridge, { answer: () => null });
    await t.first();
    const result = await call('get_model_summary');
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('did not answer');
  });

  it('refuses a second tab as busy and keeps sending calls to the first', async () => {
    const { bridge, call } = await setup();
    const first = await tab(bridge, { answer: () => ({ ok: true, value: 'first' }) });
    await first.first();
    const second = await tab(bridge, { answer: () => ({ ok: true, value: 'second' }) });
    expect(await second.first()).toMatchObject({ type: 'refused', reason: 'busy' });
    expect(await second.closed).toBe(CLOSE_BUSY);
    expect((await call('get_selection')).content[0]!.text).toBe('"first"');
    // Once the first tab leaves, another can connect.
    first.socket.close();
    await first.closed;
    const third = await tab(bridge);
    expect(await third.first()).toEqual({ type: 'welcome' });
  });

  it('refuses a tab with another tool set, and later calls say the versions differ', async () => {
    const { bridge, call } = await setup();
    const stale = await tab(bridge, { hash: '00000000' });
    expect(await stale.first()).toMatchObject({ type: 'refused', reason: 'mismatch' });
    expect(await stale.closed).toBe(CLOSE_MISMATCH);
    const result = await call('get_model_summary');
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain('different version');
    // A matching tab clears it.
    const fresh = await tab(bridge);
    expect(await fresh.first()).toEqual({ type: 'welcome' });
  });

  it('refuses other websites and connections without an origin, and accepts configured origins', async () => {
    const { bridge } = await setup({ origins: ['https://boxelino.example'] });
    expect((await tab(bridge, { origin: 'https://example.com' })).opened).toBe(false);
    expect((await tab(bridge, { origin: null })).opened).toBe(false);
    expect((await tab(bridge, { origin: 'http://localhost.evil.com:5173' })).opened).toBe(false);
    const allowed = await tab(bridge, { origin: 'https://boxelino.example' });
    expect(allowed.opened).toBe(true);
    expect(await allowed.first()).toEqual({ type: 'welcome' });
  });

  it('accepts the desktop app, whose page is app://boxelino', async () => {
    expect(originAllowed('app://boxelino')).toBe(true);
    expect(originAllowed('app://other')).toBe(false);
    expect(originAllowed('app://boxelino.evil.com')).toBe(false);
    expect(originAllowed('https://boxelino')).toBe(false);
    const { bridge } = await setup();
    const desktop = await tab(bridge, { origin: 'app://boxelino' });
    expect(desktop.opened).toBe(true);
    expect(await desktop.first()).toEqual({ type: 'welcome' });
    expect(bridge.connected).toBe(true);
  });

  it('accepts loopback origins on any port, and nothing else by default', () => {
    expect(originAllowed('http://localhost:5173')).toBe(true);
    expect(originAllowed('http://127.0.0.1:4173')).toBe(true);
    expect(originAllowed('http://localhost')).toBe(true);
    expect(originAllowed('https://localhost:5173')).toBe(false);
    expect(originAllowed('http://192.168.1.5:5173')).toBe(false);
    expect(originAllowed(undefined)).toBe(false);
    expect(originAllowed('')).toBe(false);
  });

  it('keeps serving MCP when its port is taken, and its calls say so', async () => {
    const { bridge: first } = await setup();
    const { bridge: second, client, call } = await setup({ port: first.port! });
    expect(second.port).toBeNull();
    expect((await client.listTools()).tools).toHaveLength(28);
    const result = await call('get_model_summary');
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain(`port ${first.port} because it is in use`);
  });

  it('drops a tab that stops answering pings, and keeps one that answers', async () => {
    const { bridge } = await setup({ pingMs: 30 });
    const t = await tab(bridge, { autoPong: false });
    await t.first();
    for (let i = 0; i < 100 && bridge.connected; i++) await sleep(10);
    expect(bridge.connected).toBe(false);
    const live = await tab(bridge);
    expect(await live.first()).toEqual({ type: 'welcome' });
    await sleep(200);
    expect(bridge.connected).toBe(true);
  });
});
