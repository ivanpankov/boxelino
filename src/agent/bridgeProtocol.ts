import type { ToolResult } from './tools';

/**
 * The messages between the MCP bridge (`mcp-bridge/`, in Node) and the Boxelino tab, sent as JSON over
 * one WebSocket on 127.0.0.1. No DOM and no Node imports, so both sides share it.
 *
 * 1. The tab opens the socket and says `hello` with the hash of its tool set.
 * 2. The bridge answers `welcome`, or `refused` (another tab is connected, or the tool sets
 *    differ) and closes.
 * 3. The bridge sends one `call` at a time; the tab answers each with a `result`.
 */

/** The port the bridge listens on and the tab connects to, unless the person changes both. */
export const DEFAULT_BRIDGE_PORT = 47321;

export interface HelloMessage {
  type: 'hello';
  /** `toolSetHash` of the tab's tools. */
  tools: string;
}

export interface WelcomeMessage {
  type: 'welcome';
}

export type RefusedReason = 'busy' | 'mismatch';

export interface RefusedMessage {
  type: 'refused';
  reason: RefusedReason;
  /** A sentence for the person, shown in the tab's status bar. */
  message: string;
}

export interface CallMessage {
  type: 'call';
  id: number;
  name: string;
  input: unknown;
}

export interface ResultMessage {
  type: 'result';
  id: number;
  result: ToolResult;
}

export type TabMessage = HelloMessage | ResultMessage;
export type BridgeMessage = WelcomeMessage | RefusedMessage | CallMessage;

/** What the hash covers: the parts of a tool the MCP client sees. */
export interface ToolShape {
  readonly name: string;
  readonly description: string;
  readonly input_schema: unknown;
}

/**
 * A short fingerprint of a tool set: 32-bit FNV-1a over the JSON of every tool's name,
 * description and input schema, in order, as 8 hex digits. The tab and the bridge compare it on
 * connect, so a tab running older code than the bridge (or newer) is refused instead of getting
 * calls it would read differently. It only has to tell versions apart, not resist tampering.
 */
export function toolSetHash(tools: readonly ToolShape[]): string {
  const text = JSON.stringify(tools.map((tool) => [tool.name, tool.description, tool.input_schema]));
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}
