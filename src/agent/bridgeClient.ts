import type { BridgeMessage, CallMessage, ResultMessage, TabMessage } from './bridgeProtocol';
import type { ToolResult } from './tools';

/**
 * The tab's side of the MCP bridge. While started, it keeps a WebSocket to the bridge on 127.0.0.1,
 * says hello with the tool-set hash, runs each call it receives through `run`, and sends back the
 * result. When the bridge is not running, or goes away, it tries again every few seconds until
 * stopped. No DOM: the browser's WebSocket and Node 22's have the same shape, and tests pass a class
 * that sets an Origin header.
 *
 * This is the only file under src/ that opens a WebSocket (tests/platform.test.ts).
 */
export type BridgeStatus = 'waiting' | 'connected' | 'busy' | 'mismatch';

/** The parts of the WebSocket API this module uses. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error', listener: () => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export type SocketConstructor = new (url: string) => SocketLike;

export interface BridgeClientOptions {
  port: number;
  /** `toolSetHash(AGENT_TOOLS)` of this tab. */
  toolsHash: string;
  /** Runs one call on the open model; must not throw. */
  run(name: string, input: unknown): Promise<ToolResult>;
  /** The connection's state changed. `message` explains a refusal. */
  onStatus(status: BridgeStatus, message?: string): void;
  /** Defaults to the global WebSocket. */
  WebSocket?: SocketConstructor;
  /** How long to wait before trying again (ms). */
  retryMs?: number;
}

export interface BridgeClient {
  readonly status: BridgeStatus;
  /** Closes the connection and stops trying. */
  stop(): void;
}

const OPEN = 1;

export function startBridgeClient(options: BridgeClientOptions): BridgeClient {
  const { port, toolsHash, run, onStatus, retryMs = 5000 } = options;
  const Socket = options.WebSocket ?? (globalThis.WebSocket as unknown as SocketConstructor);
  let status: BridgeStatus = 'waiting';
  let socket: SocketLike | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** Calls run one after another, in the order they arrive. */
  let queue: Promise<unknown> = Promise.resolve();

  const setStatus = (next: BridgeStatus, message?: string) => {
    if (next === status && !message) return;
    status = next;
    onStatus(next, message);
  };

  const connect = () => {
    timer = null;
    if (stopped) return;
    let current: SocketLike;
    try {
      current = new Socket(`ws://127.0.0.1:${port}`);
    } catch {
      return retry();
    }
    socket = current;
    const send = (message: TabMessage) => {
      if (current.readyState === OPEN) current.send(JSON.stringify(message));
    };
    current.addEventListener('open', () => send({ type: 'hello', tools: toolsHash }));
    current.addEventListener('message', (event) => {
      let message: BridgeMessage;
      try {
        message = JSON.parse(String(event.data)) as BridgeMessage;
      } catch {
        return;
      }
      if (message.type === 'welcome') setStatus('connected');
      else if (message.type === 'refused') setStatus(message.reason, message.message);
      else if (message.type === 'call') queue = queue.then(() => answer(message, send));
    });
    // A failed attempt fires error, then close. Only close needs handling, but the error must
    // have a listener: Node's sockets throw an unhandled error event (browsers only log it).
    current.addEventListener('error', () => {});
    current.addEventListener('close', () => {
      if (socket !== current) return;
      socket = null;
      // A refusal stays on show until a later attempt is welcomed.
      if (status === 'connected') setStatus('waiting');
      retry();
    });
  };

  const answer = async (call: CallMessage, send: (message: ResultMessage) => void) => {
    let result: ToolResult;
    try {
      result = await run(call.name, call.input);
    } catch (error) {
      result = { ok: false, error: `Internal error: ${error instanceof Error ? error.message : String(error)}` };
    }
    send({ type: 'result', id: call.id, result });
  };

  const retry = () => {
    if (!stopped && !timer) timer = setTimeout(connect, retryMs);
  };

  onStatus(status);
  connect();

  return {
    get status() {
      return status;
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
      const current = socket;
      socket = null;
      current?.close();
    },
  };
}
