import { type BridgeClient, type BridgeStatus, startBridgeClient } from '../agent/bridgeClient';
import { toolSetHash } from '../agent/bridgeProtocol';
import { type AgentHost, ModelApi, type Recorder } from '../agent/ModelApi';
import { AGENT_TOOLS, runTool, type ToolResult } from '../agent/tools';
import type { History } from '../commands/History';

/**
 * How the tab runs calls from Claude Code. Loaded only when the person turns on Preferences → Claude
 * Code, with the agent tools, in their own chunk.
 *
 * Each call runs through the same registry as the in-app assistant, in the edit context the person
 * is in, as one undo step of its own named "Claude Code: …". A call that edits, or that opens or
 * leaves a group, first cancels the person's half-finished operation, as an assistant turn does;
 * reading tools and view changes leave it alone. While the in-app assistant runs a turn, calls are
 * refused.
 */
export interface BridgeRunnerHost {
  readonly history: History;
  /**
   * Whether the in-app assistant is replying, as the pane shows it: from Send until the reply
   * ends, including while its code loads before the turn (and its history merge) begins.
   */
  inAppBusy(): boolean;
  /** The app as an agent host around the given recorder (`App.agentHost`). */
  agentHost(recorder: Recorder): AgentHost;
  /** Drops the active tool's half-finished operation. */
  cancelOperation(): void;
}

export const IN_APP_BUSY = 'The in-app assistant is working in this tab. Try again when it has finished.';
export const STEP_PREFIX = 'Claude Code: ';

export function bridgeRunner(host: BridgeRunnerHost): (name: string, input: unknown) => Promise<ToolResult> {
  const recorder: Recorder = {
    record(label, operation, path) {
      host.cancelOperation();
      return host.history.record(STEP_PREFIX + label, operation, path);
    },
  };
  return async (name, input) => {
    if (host.inAppBusy() || host.history.merging) return { ok: false, error: IN_APP_BUSY };
    const base = host.agentHost(recorder);
    const api = new ModelApi({
      ...base,
      enterContext(id) {
        host.cancelOperation();
        return base.enterContext(id);
      },
      leaveContext() {
        host.cancelOperation();
        base.leaveContext();
      },
    });
    return runTool(api, name, input);
  };
}

/** Connects this tab to the bridge on `port` and runs its calls; `stop()` disconnects. */
export function connectBridge(
  host: BridgeRunnerHost,
  port: number,
  onStatus: (status: BridgeStatus) => void,
): BridgeClient {
  return startBridgeClient({ port, toolsHash: toolSetHash(AGENT_TOOLS), run: bridgeRunner(host), onStatus });
}
