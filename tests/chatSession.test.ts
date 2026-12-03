import { describe, expect, it } from 'vitest';
import { ChatSession, type SessionSettings, type TurnEnd } from '../src/agent/ChatSession';
import type { CapturedImage } from '../src/agent/ModelApi';
import { SYSTEM_PROMPT } from '../src/agent/systemPrompt';
import { AGENT_TOOLS, type ToolResult } from '../src/agent/tools';
import {
  type Message,
  type MessageParam,
  type MessageRequest,
  StreamError,
  type StreamHandlers,
  type Streamer,
} from '../src/agent/streaming';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { P, headlessHost } from './helpers';

type Block = Record<string, unknown> & { type: string };

/** One scripted reply: text and thinking to stream, then the final message. */
interface Reply {
  text?: string[];
  thinking?: string[];
  content: Block[];
  stop_reason: string;
}
type Step =
  Reply | StreamError | ((request: MessageRequest, signal: AbortSignal, h: StreamHandlers) => Promise<Message>);

const message = (reply: Reply): Message =>
  ({
    id: 'msg',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: reply.content,
    stop_reason: reply.stop_reason,
    stop_sequence: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  }) as unknown as Message;

/** A streamer that plays the steps in order and records every request. */
function scripted(steps: Step[]) {
  const requests: MessageRequest[] = [];
  const streamer: Streamer = {
    async stream(request, handlers, signal) {
      requests.push(structuredClone(request));
      const step = steps.shift();
      if (!step) throw new Error('No more scripted replies');
      if (step instanceof StreamError) throw step;
      if (typeof step === 'function') return step(request, signal, handlers);
      for (const t of step.thinking ?? []) handlers.onThinking(t);
      for (const t of step.text ?? []) handlers.onText(t);
      return message(step);
    },
  };
  return { streamer, requests };
}

const rectangle = (id: string, x = 0): Block => ({
  type: 'tool_use',
  id,
  name: 'draw_rectangle',
  input: { corner: [x, 0, 0], side_a: [1000, 0, 0], side_b: [0, 500, 0] },
});
const circle = (id: string): Block => ({
  type: 'tool_use',
  id,
  name: 'draw_circle',
  input: { center: [5000, 0, 0], normal: [0, 0, 1], radius: 300 },
});
const done = (text = 'Done.'): Reply => ({ text: [text], content: [{ type: 'text', text }], stop_reason: 'end_turn' });

function setup(steps: Step[], settings: SessionSettings = { model: 'claude-opus-5-5', effort: 'high' }) {
  const model = new Model();
  const history = new History(model);
  const base = headlessHost(model, history);
  const { streamer, requests } = scripted(steps);
  const log: string[] = [];
  const toolResults: ToolResult[] = [];
  let view: { capture(): Promise<CapturedImage> } | undefined;
  const session = new ChatSession({
    streamer,
    history,
    host: (recorder) => ({
      ...base,
      recorder,
      ...(view && { view: { setView: () => {}, zoomExtents: () => {}, capture: view.capture } }),
    }),
    settings: () => settings,
    events: {
      turnStart: (label) => log.push(`start ${label}`),
      text: (d) => log.push(`text ${d}`),
      thinking: (d) => log.push(`thinking ${d}`),
      toolStart: (call) => log.push(`tool ${call.name}`),
      toolEnd: (call, result) => {
        toolResults.push(result);
        log.push(`${result.ok ? 'ok' : 'failed'} ${call.name}`);
      },
      turnEnd: (end) => log.push(`end ${end.reason}`),
    },
  });
  return {
    session,
    model,
    history,
    selection: base.selection,
    requests,
    log,
    toolResults,
    withView: (capture: () => Promise<CapturedImage>) => (view = { capture }),
  };
}

const userMessages = (messages: readonly MessageParam[]) => messages.filter((m) => m.role === 'user');
const blocks = (m: MessageParam) => m.content as unknown as Block[];

// ------------------------------------------------------------------------------------------------

describe('ChatSession turns', () => {
  it('runs parallel tool calls and sends all their results back in one message', async () => {
    const s = setup([
      {
        text: ['Drawing two shapes.'],
        content: [{ type: 'text', text: 'Drawing two shapes.' }, rectangle('a'), circle('b')],
        stop_reason: 'tool_use',
      },
      done(),
    ]);
    const end = await s.session.send('Draw a rectangle and a circle');
    expect(end.reason).toBe('done');
    expect(s.model.root.faces.size).toBe(2);
    expect(s.requests).toHaveLength(2);

    const [, assistant, results, final] = s.session.messages;
    expect(assistant!.role).toBe('assistant');
    expect(results!.role).toBe('user');
    expect(blocks(results!).map((b) => [b.type, b.tool_use_id, b.is_error])).toEqual([
      ['tool_result', 'a', undefined],
      ['tool_result', 'b', undefined],
    ]);
    expect(JSON.parse(blocks(results!)[0]!.content as string).created.faces).toHaveLength(1);
    expect(final!.role).toBe('assistant');
    expect(s.log).toEqual([
      'start Assistant: Draw a rectangle and a circle',
      'text Drawing two shapes.',
      'tool draw_rectangle',
      'ok draw_rectangle',
      'tool draw_circle',
      'ok draw_circle',
      'text Done.',
      'end done',
    ]);
  });

  it('opens every message with the context note: selection, edit context and display unit', async () => {
    const s = setup([done(), done()]);
    await s.session.send('Hello');
    s.selection.set([], [7, 9], [3]);
    await s.session.send('Make this taller');
    const [first, second] = userMessages(s.session.messages).map(blocks);
    expect(first![0]!.text).toBe(
      '<context>\nEdit context: the top level (path [])\nDisplay unit: m\nSelection: nothing\n</context>',
    );
    expect(first![1]!.text).toBe('Hello');
    expect(second![0]!.text).toContain('Selection: faces [7,9], groups [3]');
    expect(second![1]!.text).toBe('Make this taller');
  });

  it('keeps thinking blocks unchanged and streams the reasoning summary', async () => {
    const thinking = { type: 'thinking', thinking: 'A box is a pushed rectangle.', signature: 'sig-123' };
    const s = setup([
      {
        thinking: ['A box is a pushed rectangle.'],
        content: [thinking, { type: 'text', text: 'Hi' }],
        stop_reason: 'end_turn',
      },
    ]);
    await s.session.send('Hi');
    expect(blocks(s.session.messages[1]!)[0]).toEqual(thinking);
    expect(s.log).toContain('thinking A box is a pushed rectangle.');
  });

  it('sends the fixed tools and system prompt, caching, thinking summaries, the settings and fallbacks', async () => {
    const s = setup([{ content: [rectangle('a')], stop_reason: 'tool_use' }, done()], {
      model: 'claude-sonnet-5-5',
      effort: 'medium',
    });
    await s.session.send('Draw');
    const [first, second] = s.requests;
    expect(first).toMatchObject({
      model: 'claude-sonnet-5-5',
      max_tokens: 64_000,
      system: SYSTEM_PROMPT,
      thinking: { type: 'adaptive', display: 'summarized' },
      output_config: { effort: 'medium' },
      cache_control: { type: 'ephemeral' },
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    expect(first!.tools!.map((t) => (t as { name: string }).name)).toEqual(AGENT_TOOLS.map((t) => t.name));
    for (const tool of first!.tools!) expect(tool).not.toHaveProperty('strict');
    // The prefix (tools and system prompt) is the same on every request, so it stays cached.
    expect(second!.tools).toEqual(first!.tools);
    expect(second!.system).toBe(first!.system);
    expect(second!.messages.slice(0, first!.messages.length)).toEqual(first!.messages);
  });

  it('sends a capture back as an image in the tool result', async () => {
    const s = setup([
      { content: [{ type: 'tool_use', id: 'c', name: 'capture_view', input: {} }], stop_reason: 'tool_use' },
      done(),
    ]);
    s.withView(async () => ({ mediaType: 'image/png', base64: 'iVBORw0KGgo=', width: 4, height: 3 }));
    await s.session.send('Look');
    const result = blocks(s.session.messages[2]!)[0]!;
    expect(result.content).toEqual([
      { type: 'text', text: '{"captured":true}' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
    ]);
  });

  it('reports a failed tool call as an error result and carries on', async () => {
    const s = setup([
      {
        content: [{ type: 'tool_use', id: 'x', name: 'push_pull', input: { face: 99, distance: 10 } }],
        stop_reason: 'tool_use',
      },
      done(),
    ]);
    const end = await s.session.send('Push');
    expect(end.reason).toBe('done');
    expect(blocks(s.session.messages[2]!)[0]).toMatchObject({
      is_error: true,
      content: 'There is no face 99 in the top level',
    });
    expect(s.log).toContain('failed push_pull');
  });
});

// ------------------------------------------------------------------------------------------------

describe('ChatSession stop, errors and the merge', () => {
  it('Stop mid-build: the edits made so far stay, the rest are answered "stopped", one undo removes the turn', async () => {
    const s = setup([
      { content: [rectangle('a'), rectangle('b', 2000), rectangle('c', 4000)], stop_reason: 'tool_use' },
    ]);
    let calls = 0;
    const session = s.session;
    // Stop after the first call has run (the person presses Stop while Claude works).
    const original = s.log.push.bind(s.log);
    s.log.push = (...items: string[]) => {
      if (items[0] === 'ok draw_rectangle' && ++calls === 1) session.stop();
      return original(...items);
    };
    const end = await session.send('Make three boxes');
    expect(end.reason).toBe('stopped');
    expect(s.requests).toHaveLength(1); // nothing sent after Stop
    expect(s.model.root.faces.size).toBe(1);
    const results = blocks(session.messages[2]!);
    expect(results.map((b) => b.is_error)).toEqual([undefined, true, true]);
    expect(results[1]!.content).toBe('Stopped by the person before this call ran.');
    expect(end.step?.label).toBe('Assistant: Make three boxes');
    s.history.undo();
    expect(s.model.root.faces.size).toBe(0);
  });

  it('stopped while streaming: the partial reply is not kept', async () => {
    const s = setup([
      (_request, signal, handlers) => {
        handlers.onText('I will build');
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(new StreamError('aborted', 'Stopped'))),
        );
      },
    ]);
    const pending = s.session.send('Build a shed');
    expect(s.session.running).toBe(true);
    s.session.stop();
    const end = await pending;
    expect(end.reason).toBe('stopped');
    expect(end.step).toBeNull();
    expect(s.session.messages.map((m) => m.role)).toEqual(['user']);
    expect(s.session.running).toBe(false);
  });

  it('Wrong key: the turn ends with an auth error and the model is unchanged', async () => {
    const s = setup([new StreamError('auth', 'invalid x-api-key')]);
    const end = await s.session.send('Hello');
    expect(end).toEqual({
      reason: 'error',
      error: { kind: 'auth', message: 'invalid x-api-key' },
      step: null,
      label: 'Assistant: Hello',
    });
    expect(s.history.canUndo).toBe(false);
  });

  for (const kind of ['network', 'rate_limit', 'overloaded'] as const) {
    it(`a ${kind} error ends the turn and keeps earlier edits as one step`, async () => {
      const s = setup([{ content: [rectangle('a')], stop_reason: 'tool_use' }, new StreamError(kind, 'it failed')]);
      const end = await s.session.send('Draw');
      expect(end.reason).toBe('error');
      expect(end.error?.kind).toBe(kind);
      expect(s.model.root.faces.size).toBe(1);
      expect(s.history.undoLabel).toBe('Assistant: Draw');
      s.history.undo();
      expect(s.model.root.faces.size).toBe(0);
    });
  }

  it('a refusal ends the turn, keeping earlier edits', async () => {
    const s = setup([
      { content: [rectangle('a')], stop_reason: 'tool_use' },
      { content: [], stop_reason: 'refusal' },
    ]);
    const end = await s.session.send('Draw');
    expect(end.reason).toBe('refusal');
    expect(end.step).not.toBeNull();
    expect(s.model.root.faces.size).toBe(1);
  });

  it('a reply cut off at max_tokens does not run its tool call, and the next message still works', async () => {
    const s = setup([
      { content: [{ type: 'text', text: 'Let me' }, rectangle('cut')], stop_reason: 'max_tokens' },
      done(),
    ]);
    const end = await s.session.send('Draw');
    expect(end.reason).toBe('max_tokens');
    expect(s.model.root.faces.size).toBe(0);
    expect(blocks(s.session.messages[2]!)[0]).toMatchObject({ tool_use_id: 'cut', is_error: true });
    expect((await s.session.send('Try again')).reason).toBe('done');
  });

  it('labels the turn with the start of the message', async () => {
    const s = setup([{ content: [rectangle('a')], stop_reason: 'tool_use' }, done()]);
    const end = await s.session.send('Make a table, 1.8 m by 0.9 m, 75 cm high, with four square legs');
    expect(end.label).toBe('Assistant: Make a table, 1.8 m by 0.9 m, 75 cm hig…');
    expect(end.label.length).toBe('Assistant: '.length + 40);
    expect(s.history.undoLabel).toBe(end.label);
  });

  it('keeps the history merged while a turn runs, so the person cannot undo mid-turn', async () => {
    const s = setup([{ content: [rectangle('a')], stop_reason: 'tool_use' }, done()]);
    s.history.run('Line', (e) => addEdge(e, P(0, 5000), P(1000, 5000)));
    expect(s.history.canUndo).toBe(true);
    let mergingDuringTool = false;
    const original = s.log.push.bind(s.log);
    s.log.push = (...items: string[]) => {
      if (items[0] === 'ok draw_rectangle') mergingDuringTool = s.history.merging && !s.history.canUndo;
      return original(...items);
    };
    await s.session.send('Draw');
    expect(mergingDuringTool).toBe(true);
    expect(s.history.merging).toBe(false);
  });

  it('New chat (reset) forgets the conversation and leaves the model and history alone', async () => {
    const s = setup([{ content: [rectangle('a')], stop_reason: 'tool_use' }, done()]);
    await s.session.send('Draw');
    const position = s.history.position;
    s.session.reset();
    expect(s.session.messages).toEqual([]);
    expect(s.model.root.faces.size).toBe(1);
    expect(s.history.position).toBe(position);
  });

  it('retries after an error without adding a message', async () => {
    const s = setup([new StreamError('network', 'offline'), done()]);
    expect((await s.session.send('Hello')).reason).toBe('error');
    const end: TurnEnd | null = await s.session.retry();
    expect(end?.reason).toBe('done');
    expect(end?.label).toBe('Assistant: Hello');
    expect(userMessages(s.session.messages)).toHaveLength(1);
    expect(await s.session.retry()).toBeNull(); // the last message is Claude's: nothing to retry
  });
});

describe('the scripted streamer for browser checks', () => {
  it('builds a grouped 1 m cube from the real tool results, and stops when asked', async () => {
    const { scriptedStreamer } = await import('../src/agent/scriptedStreamer');
    const model = new Model();
    const history = new History(model);
    const base = headlessHost(model, history);
    const image: CapturedImage = { mediaType: 'image/png', base64: 'AA==', width: 1024, height: 700 };
    const session = new ChatSession({
      streamer: scriptedStreamer(0),
      history,
      host: (recorder) => ({
        ...base,
        recorder,
        view: { setView: () => {}, zoomExtents: () => {}, capture: async () => image },
      }),
      settings: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
    });
    const end = await session.send('Build a box');
    expect(end.reason).toBe('done');
    const groups = [...model.root.groups.values()];
    expect(groups.map((g) => g.name)).toEqual(['Box']);
    expect(groups[0]!.entities.faces.size).toBe(6);
    history.undo();
    expect(model.root.groups.size).toBe(0);

    const slow = new ChatSession({
      streamer: scriptedStreamer(40),
      history,
      host: (recorder) => ({ ...base, recorder }),
      settings: () => ({ model: 'claude-opus-5-5', effort: 'high' }),
      events: { toolEnd: () => slow.stop() },
    });
    const stopped = await slow.send('Build a box');
    expect(stopped.reason).toBe('stopped');
    expect(model.root.faces.size).toBe(1); // the square stayed
  });
});
