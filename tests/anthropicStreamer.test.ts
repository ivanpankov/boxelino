import { describe, expect, it } from 'vitest';
import { anthropicStreamer } from '../src/agent/anthropicStreamer';
import { type MessageRequest, StreamError } from '../src/agent/streaming';

/** The real SDK, with canned HTTP responses instead of the network. */
function withResponses(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
  const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, headers: new Headers(init.headers), body: JSON.parse(String(init.body ?? '{}')) });
    return respond(url, init);
  }) as typeof globalThis.fetch;
  return { streamer: anthropicStreamer('sk-test', { fetch, maxRetries: 0 }), calls };
}

const request: MessageRequest = {
  model: 'claude-opus-5-5',
  max_tokens: 64_000,
  messages: [{ role: 'user', content: 'Hi' }],
  thinking: { type: 'adaptive', display: 'summarized' },
  betas: ['server-side-fallback-2026-07-01'],
  fallbacks: 'default',
};

const handlers = () => {
  const text: string[] = [];
  const thinking: string[] = [];
  return { text, thinking, onText: (d: string) => text.push(d), onThinking: (d: string) => thinking.push(d) };
};

function sse(events: [string, object][]): Response {
  const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

function apiError(status: number, type: string, message: string): Response {
  return new Response(JSON.stringify({ type: 'error', error: { type, message } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('anthropicStreamer', () => {
  it('streams text and thinking and resolves with the whole message', async () => {
    const { streamer, calls } = withResponses(() =>
      sse([
        [
          'message_start',
          {
            type: 'message_start',
            message: {
              id: 'msg_1',
              type: 'message',
              role: 'assistant',
              model: 'claude-opus-5-5',
              content: [],
              stop_reason: null,
              stop_sequence: null,
              usage: { input_tokens: 5, output_tokens: 0 },
            },
          },
        ],
        [
          'content_block_start',
          { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } },
        ],
        [
          'content_block_delta',
          { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Plan.' } },
        ],
        [
          'content_block_delta',
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
        ],
        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hel' } }],
        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'lo' } }],
        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
        [
          'message_delta',
          {
            type: 'message_delta',
            delta: { stop_reason: 'end_turn', stop_sequence: null },
            usage: { output_tokens: 3 },
          },
        ],
        ['message_stop', { type: 'message_stop' }],
      ]),
    );
    const h = handlers();
    const message = await streamer.stream(request, h, new AbortController().signal);
    expect(h.text).toEqual(['Hel', 'lo']);
    expect(h.thinking).toEqual(['Plan.']);
    expect(message.stop_reason).toBe('end_turn');
    expect(message.content).toEqual([
      { type: 'thinking', thinking: 'Plan.', signature: 'sig' },
      expect.objectContaining({ type: 'text', text: 'Hello' }),
    ]);

    const [call] = calls;
    expect(call!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(call!.headers.get('authorization')).toBe('Bearer sk-test'); // SDK 1.x sends API keys as a bearer token
    expect(call!.headers.get('anthropic-dangerous-direct-browser-access')).toBe('true');
    expect(call!.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01');
    expect(call!.body).toMatchObject({ model: 'claude-opus-5-5', stream: true, fallbacks: 'default' });
    expect(call!.body).not.toHaveProperty('betas');
  });

  const failures: [string, () => Response | Promise<Response>, string][] = [
    ['a rejected key', () => apiError(401, 'authentication_error', 'invalid x-api-key'), 'auth'],
    ['a key without access', () => apiError(403, 'permission_error', 'no access'), 'auth'],
    ['a rate limit', () => apiError(429, 'rate_limit_error', 'slow down'), 'rate_limit'],
    ['an overloaded service', () => apiError(529, 'overloaded_error', 'overloaded'), 'overloaded'],
    ['a server error', () => apiError(500, 'api_error', 'oops'), 'overloaded'],
    ['a bad request', () => apiError(400, 'invalid_request_error', 'bad field'), 'bad_request'],
    [
      'no network',
      () => {
        throw new TypeError('Failed to fetch');
      },
      'network',
    ],
  ];
  for (const [what, respond, kind] of failures) {
    it(`turns ${what} into a "${kind}" error`, async () => {
      const { streamer } = withResponses(respond);
      const error = await streamer.stream(request, handlers(), new AbortController().signal).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StreamError);
      expect((error as StreamError).kind).toBe(kind);
    });
  }

  it('reports "aborted" when stopped, and sends nothing when already stopped', async () => {
    const { streamer, calls } = withResponses(() => apiError(500, 'api_error', 'never'));
    const abort = new AbortController();
    abort.abort();
    const error = await streamer.stream(request, handlers(), abort.signal).catch((e: unknown) => e);
    expect((error as StreamError).kind).toBe('aborted');
    expect(calls).toHaveLength(0);
  });
});
