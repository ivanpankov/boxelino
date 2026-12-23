import Anthropic, {
  APIConnectionError,
  APIError,
  APIUserAbortError,
  AuthenticationError,
  BadRequestError,
  PermissionDeniedError,
  RateLimitError,
} from '@anthropic-ai/sdk';
import { StreamError, type StreamErrorKind, type Streamer } from './streaming';

/**
 * The real `Streamer`: the Claude API called straight from the browser with the person's own key.
 * This is the only file that loads the SDK; the pane imports it on first use, so the SDK is a
 * separate chunk.
 */
export function anthropicStreamer(
  apiKey: string,
  /** For tests: a stand-in `fetch` and no retries. */
  options: { fetch?: typeof fetch; maxRetries?: number } = {},
): Streamer {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, ...options });
  return {
    async stream(request, handlers, signal) {
      if (signal.aborted) throw new StreamError('aborted', 'Stopped');
      const stream = client.beta.messages.stream(request, { signal });
      stream.on('text', (delta) => handlers.onText(delta));
      stream.on('thinking', (delta) => handlers.onThinking(delta));
      try {
        return await stream.finalMessage();
      } catch (error) {
        throw new StreamError(kindOf(error, signal), messageOf(error));
      }
    },
  };
}

function kindOf(error: unknown, signal: AbortSignal): StreamErrorKind {
  if (signal.aborted || error instanceof APIUserAbortError) return 'aborted';
  if (error instanceof AuthenticationError || error instanceof PermissionDeniedError) return 'auth';
  if (error instanceof RateLimitError) return 'rate_limit';
  if (error instanceof APIConnectionError) return 'network';
  if (error instanceof BadRequestError) return 'bad_request';
  if (error instanceof APIError && typeof error.status === 'number' && error.status >= 500) return 'overloaded';
  return 'other';
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
