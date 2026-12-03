import type Anthropic from '@anthropic-ai/sdk';
import type { Command } from '../commands/Command';
import type { History, MergeHandle } from '../commands/History';
import { type AgentHost, ModelApi, type Recorder } from './ModelApi';
import { SYSTEM_PROMPT } from './systemPrompt';
import { AGENT_TOOLS, resultText, runTool, type ToolResult } from './tools';
import {
  type Message,
  type MessageParam,
  type MessageRequest,
  StreamError,
  type StreamErrorKind,
  type Streamer,
} from './streaming';

type ContentBlock = Anthropic.Beta.Messages.BetaContentBlock;
type ToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;
type ToolResultBlock = Anthropic.Beta.Messages.BetaToolResultBlockParam;
type Tool = Anthropic.Beta.Messages.BetaTool;

export type Effort = 'low' | 'medium' | 'high' | 'xhigh';

export interface SessionSettings {
  model: string;
  effort: Effort;
}

/** Why a turn ended. */
export type TurnEndReason = 'done' | 'stopped' | 'refusal' | 'max_tokens' | 'error';

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}

export interface TurnEnd {
  reason: TurnEndReason;
  /** Set when `reason` is `error`. */
  error?: { kind: Exclude<StreamErrorKind, 'aborted'>; message: string };
  /** The turn's one undo step, or null when it changed nothing. */
  step: Command | null;
  label: string;
}

/** What the pane draws. The session never touches the DOM. */
export interface SessionEvents {
  turnStart?(label: string): void;
  text?(delta: string): void;
  thinking?(delta: string): void;
  toolStart?(call: ToolCall): void;
  toolEnd?(call: ToolCall, result: ToolResult): void;
  turnEnd?(end: TurnEnd): void;
}

export interface ChatSessionOptions {
  streamer: Streamer;
  history: History;
  /** Builds the agent host around a recorder (the turn's merge handle). */
  host(recorder: Recorder): AgentHost;
  settings(): SessionSettings;
  events?: SessionEvents;
}

const MAX_TOKENS = 64_000;
const LABEL_LENGTH = 40;
const STOPPED = 'Stopped by the person before this call ran.';
const CUT_OFF = 'Not run: the reply was cut off before this call was complete.';

/** The tools as the API takes them. Built once, so the cached prefix never changes. */
const API_TOOLS: Tool[] = AGENT_TOOLS.map((tool) => ({
  name: tool.name,
  description: tool.description,
  input_schema: tool.input_schema as unknown as Tool['input_schema'],
}));

/**
 * One conversation with Claude about the open model. Each `send` is a turn: stream the reply, run the
 * tools it asks for, send the results back, until Claude is done. All the turn's edits go through one
 * history merge, so the turn is one undo step. The conversation is append-only and lives only for the
 * session.
 */
export class ChatSession {
  private readonly conversation: MessageParam[] = [];
  private abort: AbortController | null = null;

  constructor(private readonly options: ChatSessionOptions) {}

  get running(): boolean {
    return this.abort !== null;
  }

  /** The conversation so far, as sent to the API. */
  get messages(): readonly MessageParam[] {
    return this.conversation;
  }

  /** Sends a message and runs the turn to its end. Resolves with how it ended; never rejects for a service error. */
  async send(text: string): Promise<TurnEnd> {
    if (this.running) throw new Error('A turn is already running');
    const label = `Assistant: ${shorten(text)}`;
    return this.turn(label, (api) => {
      this.conversation.push({
        role: 'user',
        content: [
          { type: 'text', text: contextNote(api) },
          { type: 'text', text },
        ],
      });
    });
  }

  /** Runs the last turn again after an error, without adding a message. Null when there is nothing to retry. */
  async retry(): Promise<TurnEnd | null> {
    if (this.running || this.conversation.at(-1)?.role !== 'user') return null;
    const typed = [...this.conversation].reverse().find(isTyped);
    const block = typed && Array.isArray(typed.content) ? typed.content[1] : undefined;
    const text = block?.type === 'text' ? block.text : 'retry';
    return this.turn(`Assistant: ${shorten(text)}`, () => {});
  }

  /** Stops the running turn. The tool call that is running finishes; edits made so far stay. */
  stop(): void {
    this.abort?.abort();
  }

  /** Starts a new chat: stops any turn and forgets the conversation. The model is not touched. */
  reset(): void {
    this.stop();
    this.conversation.length = 0;
  }

  // ----------------------------------------------------------------------------------------------

  private async turn(label: string, begin: (api: ModelApi) => void): Promise<TurnEnd> {
    const { history, events } = this.options;
    const abort = new AbortController();
    this.abort = abort;
    const merge: MergeHandle = history.beginMerge(label);
    const api = new ModelApi(this.options.host(merge));
    events?.turnStart?.(label);
    let end: Omit<TurnEnd, 'step' | 'label'>;
    try {
      begin(api);
      end = await this.loop(api, abort.signal);
    } catch (error) {
      // A bug in our own code: undo the turn's edits rather than leave half of them.
      merge.abort();
      this.abort = null;
      const message = error instanceof Error ? error.message : String(error);
      const failed: TurnEnd = { reason: 'error', error: { kind: 'other', message }, step: null, label };
      events?.turnEnd?.(failed);
      return failed;
    }
    const step = merge.commit();
    this.abort = null;
    const finished: TurnEnd = { ...end, step, label };
    events?.turnEnd?.(finished);
    return finished;
  }

  private async loop(api: ModelApi, signal: AbortSignal): Promise<Omit<TurnEnd, 'step' | 'label'>> {
    const { streamer, events } = this.options;
    for (;;) {
      if (signal.aborted) return { reason: 'stopped' };
      let message: Message;
      try {
        message = await streamer.stream(
          this.request(),
          { onText: (d) => events?.text?.(d), onThinking: (d) => events?.thinking?.(d) },
          signal,
        );
      } catch (error) {
        // A partial reply is shown but not kept: the conversation stays valid.
        if (signal.aborted || (error instanceof StreamError && error.kind === 'aborted')) return { reason: 'stopped' };
        const kind = error instanceof StreamError ? error.kind : 'other';
        const text = error instanceof Error ? error.message : String(error);
        return { reason: 'error', error: { kind: kind === 'aborted' ? 'other' : kind, message: text } };
      }

      // Keep the whole reply, thinking blocks included, unchanged.
      this.conversation.push({ role: 'assistant', content: message.content });
      const calls = message.content.filter((b: ContentBlock): b is ToolUseBlock => b.type === 'tool_use');

      if (message.stop_reason === 'tool_use' && calls.length) {
        const results: ToolResultBlock[] = [];
        for (const call of calls) {
          if (signal.aborted) {
            results.push({ type: 'tool_result', tool_use_id: call.id, content: STOPPED, is_error: true });
            continue;
          }
          const toolCall: ToolCall = { id: call.id, name: call.name, input: call.input };
          events?.toolStart?.(toolCall);
          const result = await runTool(api, call.name, call.input);
          events?.toolEnd?.(toolCall, result);
          results.push(toResultBlock(call.id, result));
        }
        // All results in one message, so Claude keeps making parallel calls.
        this.conversation.push({ role: 'user', content: results });
        if (signal.aborted) return { reason: 'stopped' };
        continue;
      }

      // Any call left in a reply that ended another way never ran: answer it so the next turn is valid.
      if (calls.length)
        this.conversation.push({
          role: 'user',
          content: calls.map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: CUT_OFF, is_error: true })),
        });
      if (message.stop_reason === 'pause_turn') continue;
      if (message.stop_reason === 'refusal') return { reason: 'refusal' };
      if (message.stop_reason === 'max_tokens') return { reason: 'max_tokens' };
      return { reason: 'done' };
    }
  }

  private request(): MessageRequest {
    const { model, effort } = this.options.settings();
    return {
      model,
      max_tokens: MAX_TOKENS,
      system: SYSTEM_PROMPT,
      tools: API_TOOLS,
      messages: [...this.conversation],
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort },
      cache_control: { type: 'ephemeral' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    };
  }
}

/**
 * The note that opens each message, so "make this taller" names the selection.
 */
export function contextNote(api: ModelApi): string {
  const summary = api.summary();
  const selection = api.selection();
  const parts = (['faces', 'edges', 'groups', 'instances', 'sections'] as const)
    .filter((kind) => selection[kind].length)
    .map((kind) => `${kind} ${JSON.stringify(selection[kind])}`);
  return [
    '<context>',
    `Edit context: ${summary.edit_context.name} (path ${JSON.stringify(summary.edit_context.path)})`,
    `Display unit: ${summary.display_unit}`,
    `Selection: ${parts.length ? parts.join(', ') : 'nothing'}`,
    '</context>',
  ].join('\n');
}

function toResultBlock(id: string, result: ToolResult): ToolResultBlock {
  const text = resultText(result);
  if (!result.ok) return { type: 'tool_result', tool_use_id: id, content: text, is_error: true };
  if (!result.image) return { type: 'tool_result', tool_use_id: id, content: text };
  return {
    type: 'tool_result',
    tool_use_id: id,
    content: [
      { type: 'text', text },
      { type: 'image', source: { type: 'base64', media_type: result.image.mediaType, data: result.image.base64 } },
    ],
  };
}

/** A message the person typed: a context note then their text (not a list of tool results). */
function isTyped(message: MessageParam): boolean {
  const first = Array.isArray(message.content) ? message.content[0] : undefined;
  return first?.type === 'text' && first.text.startsWith('<context>');
}

function shorten(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > LABEL_LENGTH ? `${flat.slice(0, LABEL_LENGTH - 1)}…` : flat;
}
