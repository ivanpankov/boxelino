import { type Message, type MessageParam, StreamError, type Streamer } from './streaming';

/**
 * A stand-in for the Claude API for browser checks, used when the page is opened with
 * `?assistant=scripted`: no key is sent anywhere and nothing is billed. Every message gets the same
 * reply, built from the real tool results: draw a 1 m square, push it up 1 m, group it, set the iso
 * view and capture it (three calls in one reply), then finish. It streams in small pieces with
 * pauses, so a check can press Stop part-way. A message carrying a PDF whose name contains "unreadable"
 * is refused as a bad request, as the service refuses a file it cannot read.
 */
export function scriptedStreamer(pause = 250): Streamer {
  return {
    async stream(request, handlers, signal) {
      const step = stepOf(request.messages);
      if (step === 0 && hasUnreadableFile(request.messages))
        throw new StreamError('bad_request', 'messages.0.content.1.document: the PDF specified was not valid');
      const wait = (ms: number) =>
        new Promise<void>((resolve, reject) => {
          if (signal.aborted) return reject(new StreamError('aborted', 'Stopped'));
          const timer = setTimeout(resolve, ms);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new StreamError('aborted', 'Stopped'));
          });
        });
      const say = async (kind: 'text' | 'thinking', text: string) => {
        for (const word of text.split(/(?<= )/)) {
          await wait(pause / 8);
          if (kind === 'text') handlers.onText(word);
          else handlers.onThinking(word);
        }
      };
      await wait(pause);

      const content: Record<string, unknown>[] = [];
      const use = (name: string, input: object) =>
        content.push({ type: 'tool_use', id: `toolu_${step}_${content.length}`, name, input });
      if (step === 0) {
        const thinking = 'A box is a square pushed up, then grouped so it does not stick to anything.';
        const text = "I'll draw a 1 m square on the ground and push it up 1 m.";
        await say('thinking', thinking);
        await say('text', text);
        content.push({ type: 'thinking', thinking, signature: 'scripted' }, { type: 'text', text });
        use('draw_rectangle', { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [0, 1000, 0] });
      } else if (step === 1) {
        use('push_pull', { face: createdFace(request.messages), distance: 1000 });
      } else if (step === 2) {
        use('make_group', { connected_to_face: createdFace(request.messages), name: 'Box' });
        use('set_view', { view: 'iso', zoom_extents: true });
        use('capture_view', {});
      } else {
        const text = 'Done: a **1 m** cube, grouped as `Box`.';
        await say('text', text);
        content.push({ type: 'text', text });
      }
      await wait(pause / 2);
      return {
        id: `msg_scripted_${step}`,
        type: 'message',
        role: 'assistant',
        model: request.model,
        content,
        stop_reason: step < 3 ? 'tool_use' : 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 0, output_tokens: 0 },
      } as unknown as Message;
    },
  };
}

/** Whether the person's last message carries a document named "unreadable": the stand-in's way to refuse a file. */
function hasUnreadableFile(messages: readonly MessageParam[]): boolean {
  const content = messages.at(-1)?.content;
  return (
    Array.isArray(content) && content.some((b) => b.type === 'document' && /unreadable/i.test(String(b.title ?? '')))
  );
}

/** How many replies Claude has given since the person's last message. */
function stepOf(messages: readonly MessageParam[]): number {
  let step = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    const first = Array.isArray(m.content) ? m.content[0] : undefined;
    if (m.role === 'user' && first?.type === 'text' && first.text.startsWith('<context>')) break;
    if (m.role === 'assistant') step++;
  }
  return step;
}

/** The first face the last tool result reports as created. */
function createdFace(messages: readonly MessageParam[]): number {
  const last = messages.at(-1);
  const block = Array.isArray(last?.content) ? last.content[0] : undefined;
  const text = block?.type === 'tool_result' && typeof block.content === 'string' ? block.content : '{}';
  try {
    return (JSON.parse(text) as { created?: { faces?: { id: number }[] } }).created?.faces?.[0]?.id ?? -1;
  } catch {
    return -1;
  }
}
