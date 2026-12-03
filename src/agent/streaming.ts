import type Anthropic from '@anthropic-ai/sdk';

/** A Messages API request as the chat sends it (the streaming flag is set by the streamer). */
export type MessageRequest = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
export type Message = Anthropic.Beta.Messages.BetaMessage;
export type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;

/** What went wrong with a request, as the assistant pane explains it. */
export type StreamErrorKind = 'auth' | 'network' | 'rate_limit' | 'overloaded' | 'bad_request' | 'aborted' | 'other';

export class StreamError extends Error {
  constructor(
    readonly kind: StreamErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface StreamHandlers {
  /** A piece of reply text, as it arrives. */
  onText(delta: string): void;
  /** A piece of the reasoning summary, as it arrives. */
  onThinking(delta: string): void;
}

/**
 * Sends one request and streams the reply. The chat session talks only to this, so tests can script
 * replies; `anthropicStreamer` is the real one. Resolves with the whole message; rejects with a
 * `StreamError` (kind `aborted` when `signal` was aborted).
 */
export interface Streamer {
  stream(request: MessageRequest, handlers: StreamHandlers, signal: AbortSignal): Promise<Message>;
}
