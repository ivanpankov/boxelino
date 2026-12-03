import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { CallToolRequestSchema, type CallToolResult, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { type WebSocket, WebSocketServer } from 'ws';
import { type BridgeMessage, type TabMessage, toolSetHash } from '../src/agent/bridgeProtocol';
import { BRIDGE_INSTRUCTIONS } from '../src/agent/systemPrompt';
import { AGENT_TOOLS, resultText, type ToolResult } from '../src/agent/tools';
import { APP_ORIGIN } from '../electron/protocol';

/**
 * The MCP bridge. It serves MCP to Claude Code (or another client) on one side, offering exactly the
 * agent tools, and holds a WebSocket to one Boxelino tab on the other, listening on the loopback
 * address only. Each tool call goes to the tab, one at a time, and the tab's result comes back as MCP
 * content. Calls the tab cannot answer (no tab, the tab gone, too slow, the port taken) get the
 * bridge's own error results.
 */
export interface BridgeOptions {
  /** The WebSocket port; 0 picks a free one (tests). */
  port: number;
  /** The MCP side: stdio for Claude Code, an in-memory transport in tests. */
  transport: Transport;
  /** Origins accepted besides `http://localhost:*`, `http://127.0.0.1:*` and the desktop app's `app://boxelino`. */
  origins?: readonly string[];
  /** How long a call may wait for the tab's answer (ms). */
  callTimeoutMs?: number;
  /** How often the tab is pinged (ms); two missed pings count as gone. */
  pingMs?: number;
  /** The version reported to the MCP client. */
  version?: string;
  /** Where the bridge's own messages go: stderr in Claude Code, never stdout. */
  log?: (message: string) => void;
}

export interface Bridge {
  /** The port the bridge listens on, or null when it could not listen. */
  readonly port: number | null;
  /** Whether a tab is connected and welcomed. */
  readonly connected: boolean;
  close(): Promise<void>;
}

const LOOPBACK_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const HOST = '127.0.0.1';
/** A socket that has not said hello by then is closed. */
const HELLO_TIMEOUT_MS = 5000;

/** Close codes the tab can read. */
export const CLOSE_BUSY = 4001;
export const CLOSE_MISMATCH = 4002;

/**
 * Whether a page may connect: a tab served on the loopback address, the desktop app's own page
 * (`app://boxelino`), or an origin added in the configuration.
 */
export function originAllowed(origin: string | undefined, extra: readonly string[] = []): boolean {
  if (!origin) return false;
  return LOOPBACK_ORIGIN.test(origin) || origin === APP_ORIGIN || extra.includes(origin);
}

export async function startBridge(options: BridgeOptions): Promise<Bridge> {
  const { callTimeoutMs = 60_000, pingMs = 15_000, origins = [], log = () => {} } = options;
  const hash = toolSetHash(AGENT_TOOLS);
  let port: number | null = null;
  let listenError: string | null = null;
  let tab: WebSocket | null = null;
  /** Set when the last tab to say hello had another tool set, until a matching tab connects. */
  let mismatch = false;
  let nextId = 1;
  /** The call waiting for the tab, if any. */
  let pending: { id: number; settle: (result: ToolResult) => void } | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  // ------------------------------------------------------------------- the WebSocket side

  const wss = new WebSocketServer({
    host: HOST,
    port: options.port,
    verifyClient: (info: { origin: string }) => {
      const ok = originAllowed(info.origin, origins);
      if (!ok) log(`Refused a connection from origin ${info.origin || '(none)'}`);
      return ok;
    },
  });
  await new Promise<void>((resolve) => {
    wss.once('listening', () => {
      const address = wss.address();
      port = typeof address === 'object' && address ? address.port : options.port;
      log(`Listening for Boxelino on ws://${HOST}:${port}`);
      resolve();
    });
    wss.on('error', (error: NodeJS.ErrnoException) => {
      if (port !== null || listenError) return log(`WebSocket error: ${error.message}`);
      listenError =
        error.code === 'EADDRINUSE'
          ? `The Boxelino bridge could not listen on port ${options.port} because it is in use, perhaps by another Claude Code session's bridge. Close that session, or set BOXELINO_BRIDGE_PORT in .mcp.json and the same port in Boxelino's Preferences → Claude Code.`
          : `The Boxelino bridge could not listen on port ${options.port}: ${error.message}`;
      log(listenError);
      resolve();
    });
  });

  const send = (socket: WebSocket, message: BridgeMessage) => socket.send(JSON.stringify(message));
  const misses = new WeakMap<WebSocket, number>();

  wss.on('connection', (socket) => {
    misses.set(socket, 0);
    socket.on('pong', () => misses.set(socket, 0));
    const helloTimer = setTimeout(() => socket.close(), HELLO_TIMEOUT_MS);

    socket.on('message', (data) => {
      let message: TabMessage;
      try {
        message = JSON.parse(String(data)) as TabMessage;
      } catch {
        return;
      }
      if (message.type === 'hello') {
        clearTimeout(helloTimer);
        if (tab && tab !== socket) {
          send(socket, {
            type: 'refused',
            reason: 'busy',
            message: 'Another Boxelino tab is connected to Claude Code.',
          });
          socket.close(CLOSE_BUSY);
        } else if (message.tools !== hash) {
          mismatch = true;
          log(`Refused a tab with tool set ${message.tools}; this bridge has ${hash}`);
          send(socket, {
            type: 'refused',
            reason: 'mismatch',
            message: "Claude Code's bridge is from a different version: reload this tab or restart the server (/mcp).",
          });
          socket.close(CLOSE_MISMATCH);
        } else {
          tab = socket;
          mismatch = false;
          log('A Boxelino tab connected');
          send(socket, { type: 'welcome' });
        }
      } else if (message.type === 'result' && socket === tab && pending?.id === message.id) {
        pending.settle(message.result);
      }
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      if (socket !== tab) return;
      tab = null;
      log('The Boxelino tab disconnected');
      pending?.settle({
        ok: false,
        error:
          'The Boxelino tab disconnected during this call, so the edit may or may not have been made. Read the model again (get_model_summary) before continuing.',
      });
    });
  });

  const pinger = setInterval(() => {
    for (const socket of wss.clients) {
      const missed = misses.get(socket) ?? 0;
      if (missed >= 2) {
        socket.terminate();
        continue;
      }
      misses.set(socket, missed + 1);
      socket.ping();
    }
  }, pingMs);

  // ----------------------------------------------------------------------- calls

  const unavailable = (): string | null => {
    if (listenError) return listenError;
    if (tab) return null;
    if (mismatch)
      return 'A Boxelino tab tried to connect, but it runs a different version of the tools than this bridge. Reload the Boxelino tab, or restart the server with /mcp in Claude Code.';
    return `No Boxelino tab is connected. Open Boxelino (for example npm run dev, then http://localhost:5173) and turn on Edit → Preferences… → Claude Code → "Let Claude Code control this tab". The bridge is listening on port ${port}; the port in Preferences must match.`;
  };

  /** Sends one call to the tab and waits for its result, a disconnect or the timeout. */
  const forward = (name: string, input: unknown): Promise<ToolResult> => {
    const problem = unavailable();
    if (problem) return Promise.resolve({ ok: false, error: problem });
    const socket = tab!;
    const id = nextId++;
    return new Promise<ToolResult>((resolve) => {
      const timer = setTimeout(
        () =>
          settle({
            ok: false,
            error: `The Boxelino tab did not answer within ${Math.round(callTimeoutMs / 1000)} s, so the edit may or may not have been made. Read the model again before continuing.`,
          }),
        callTimeoutMs,
      );
      const settle = (result: ToolResult) => {
        clearTimeout(timer);
        if (pending?.id === id) pending = null;
        resolve(result);
      };
      pending = { id, settle };
      send(socket, { type: 'call', id, name, input });
    });
  };

  // ------------------------------------------------------------------------ the MCP side

  const server = new Server(
    { name: 'boxelino', version: options.version ?? '0.0.0' },
    { capabilities: { tools: {} }, instructions: BRIDGE_INSTRUCTIONS },
  );
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: AGENT_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.input_schema,
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request): Promise<CallToolResult> => {
    const { name, arguments: input = {} } = request.params;
    // One call at a time, in the order they arrive, whatever happened to the one before.
    const result = queue.then(() => forward(name, input));
    queue = result.catch(() => undefined);
    return toMcp(await result);
  });
  await server.connect(options.transport);

  return {
    get port() {
      return port;
    },
    get connected() {
      return tab !== null;
    },
    async close() {
      clearInterval(pinger);
      for (const socket of wss.clients) socket.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await server.close();
    },
  };
}

/** A tab's result as MCP content: the same text the in-app chat sends, and the capture as an image. */
export function toMcp(result: ToolResult): CallToolResult {
  const content: CallToolResult['content'] = [{ type: 'text', text: resultText(result) }];
  if (result.ok && result.image)
    content.push({ type: 'image', data: result.image.base64, mimeType: result.image.mediaType });
  return result.ok ? { content } : { content, isError: true };
}
