import type { ChatSession, SessionEvents, ToolCall, TurnEnd } from '../agent/ChatSession';
import { describeCall } from '../agent/describe';
import type { ToolResult } from '../agent/tools';
import { type AssistantSettings, PANE_WIDTH } from '../app/AssistantSettings';
import type { Command } from '../commands/Command';
import type { History } from '../commands/History';
import { releaseFocus } from './focus';
import { renderMarkdown } from './markdown';

/** What the pane needs from the app. */
export interface AssistantPaneHost {
  readonly settings: AssistantSettings;
  readonly history: History;
  /** Whether a message can be sent: a key is set, or the scripted stand-in is in use (no key needed). */
  readonly canSend: boolean;
  /** Creates the chat session, loading the assistant code and the SDK on first use. */
  createSession(events: SessionEvents): Promise<ChatSession>;
  /** A length in the display unit. */
  format(mm: number): string;
  openPreferences(): void;
  /** A turn started or ended: the app stops the active tool's operation and shows the status text. */
  setWorking(working: boolean): void;
}

/** One exchange in the message list: the person's message, Claude's reply, and its footer. */
interface TurnView {
  reply: HTMLElement;
  footer: HTMLElement;
  /** The open text or thinking segment that new pieces go into. */
  segment: { kind: 'text' | 'thinking'; element: HTMLElement; text: string } | null;
  tools: Map<string, HTMLDetailsElement>;
  step: Command | null;
  undo: HTMLButtonElement | null;
}

const ERRORS: Record<NonNullable<TurnEnd['error']>['kind'], string> = {
  auth: 'Anthropic rejected the API key. Check it in Preferences.',
  network: 'Could not reach Anthropic. Check the connection, then retry.',
  rate_limit: 'Anthropic is limiting requests for this key. Wait a moment, then retry.',
  overloaded: "Anthropic's service is busy or failing. Retry in a moment.",
  bad_request: 'Anthropic refused the request:',
  other: 'Something went wrong:',
};

/**
 * The assistant pane: a message list and an input box at the right edge of the window. It shows the
 * reply as it streams, a collapsed row for each tool call and for the reasoning, and per reply the
 * way it ended, with Undo this turn or Retry. Plain DOM, like the panels.
 */
export class AssistantPane {
  readonly element: HTMLElement;
  private readonly log: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly send: HTMLButtonElement;
  private readonly turns: TurnView[] = [];
  private session: ChatSession | null = null;
  private current: TurnView | null = null;
  private busy = false;
  private pendingRender = 0;

  constructor(private readonly host: AssistantPaneHost) {
    const el = (this.element = document.createElement('aside'));
    el.className = 'assistant';
    el.setAttribute('aria-label', 'Assistant');

    const handle = document.createElement('div');
    handle.className = 'assistant-resize';
    handle.title = 'Drag to change the width';
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'vertical');
    this.dragToResize(handle);

    const header = document.createElement('header');
    header.className = 'assistant-header';
    const title = document.createElement('h2');
    title.textContent = 'Assistant';
    const newChat = this.button('New chat', 'Start a new conversation (the model is not changed)', () => this.reset());
    const close = this.button('×', 'Close the assistant', () => this.setOpen(false));
    close.classList.add('assistant-close');
    close.setAttribute('aria-label', 'Close the assistant');
    header.append(title, newChat, close);

    this.log = document.createElement('div');
    this.log.className = 'assistant-log';
    this.log.setAttribute('role', 'log');
    this.log.setAttribute('aria-live', 'polite');

    this.notice = document.createElement('div');
    this.notice.className = 'assistant-notice';
    const noticeText = document.createElement('p');
    noticeText.textContent =
      'The assistant needs your own Anthropic API key. It stays in this browser and is billed by Anthropic.';
    const preferences = this.button('Add a key in Preferences…', 'Open Preferences', () => host.openPreferences());
    this.notice.append(noticeText, preferences);

    const form = document.createElement('form');
    form.className = 'assistant-input';
    this.input = document.createElement('textarea');
    this.input.rows = 3;
    this.input.placeholder = 'Describe what to build or change… (Enter to send, Shift+Enter for a new line)';
    this.input.setAttribute('aria-label', 'Message to the assistant');
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        this.submit();
      }
    });
    this.input.addEventListener('input', () => this.refresh());
    this.send = document.createElement('button');
    this.send.type = 'submit';
    this.send.className = 'primary';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.busy) this.session?.stop();
      else this.submit();
    });
    form.append(this.input, this.send);

    el.append(handle, header, this.log, this.notice, form);
    host.settings.onChange(() => this.refresh());
    this.applyLayout();
    this.refresh();
  }

  get open(): boolean {
    return !this.element.hidden;
  }

  setOpen(open: boolean): void {
    this.host.settings.update({ paneOpen: open });
    this.applyLayout();
    if (open) this.input.focus();
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  /**
   * Whether a reply is under way, from the moment the person sends a message (before the chat
   * code has even loaded) until the reply ends. The MCP bridge refuses calls meanwhile.
   */
  get working(): boolean {
    return this.busy;
  }

  /** New chat: stops any turn and clears the conversation. The model and undo history are not touched. */
  reset(): void {
    this.session?.reset();
    this.turns.length = 0;
    this.current = null;
    this.log.replaceChildren();
    this.refresh();
  }

  /** Updates the buttons: Send or Stop, the no-key notice, and each reply's Undo this turn. */
  refresh(): void {
    const hasKey = this.host.canSend;
    this.notice.hidden = hasKey;
    this.send.textContent = this.busy ? 'Stop' : 'Send';
    this.send.title = this.busy ? 'Stop the assistant (edits made so far stay)' : 'Send (Enter)';
    this.send.disabled = !this.busy && (!hasKey || !this.input.value.trim());
    const { history } = this.host;
    for (const turn of this.turns) {
      if (!turn.undo) continue;
      const last = history.position === turn.step && !history.merging;
      turn.undo.disabled = !last;
      turn.undo.title = last
        ? 'Undo everything this reply did'
        : 'Only the last step can be undone here. Use Edit → Undo to step back further.';
    }
  }

  // ---------------------------------------------------------------------------------- turns

  private submit(): void {
    const text = this.input.value.trim();
    if (!text || this.busy || !this.host.canSend) return;
    this.input.value = '';
    void this.run(text, (session) => session.send(text));
  }

  private retry(): void {
    if (this.busy || !this.session) return;
    void this.run(null, async (session) => (await session.retry()) ?? undefined);
  }

  /** Runs a turn: shows the person's message (unless retrying) and the reply as it comes. */
  private async run(text: string | null, start: (session: ChatSession) => Promise<TurnEnd | undefined>): Promise<void> {
    this.busy = true;
    const turn = this.addTurn(text);
    this.refresh();
    try {
      this.session ??= await this.host.createSession(this.events());
      await start(this.session);
    } catch (error) {
      // Loading the assistant failed (for example offline before its code was fetched).
      this.finish(turn, {
        reason: 'error',
        error: { kind: 'other', message: error instanceof Error ? error.message : String(error) },
        step: null,
        label: '',
      });
    } finally {
      // A turn that never ran (nothing to retry) leaves no trace.
      if (turn.reply.querySelector('.assistant-working')) {
        turn.reply.parentElement?.remove();
        this.turns.splice(this.turns.indexOf(turn), 1);
      }
      this.busy = false;
      this.current = null;
      this.refresh();
    }
  }

  private events(): SessionEvents {
    return {
      turnStart: () => this.host.setWorking(true),
      text: (delta) => this.appendText('text', delta),
      thinking: (delta) => this.appendText('thinking', delta),
      toolStart: (call) => this.toolStarted(call),
      toolEnd: (call, result) => this.toolEnded(call, result),
      turnEnd: (end) => {
        this.host.setWorking(false);
        if (this.current) this.finish(this.current, end);
      },
    };
  }

  private addTurn(text: string | null): TurnView {
    const stick = this.atBottom();
    const wrap = document.createElement('div');
    wrap.className = 'assistant-turn';
    if (text !== null) {
      const user = document.createElement('div');
      user.className = 'assistant-user';
      user.textContent = text;
      wrap.append(user);
    }
    const reply = document.createElement('div');
    reply.className = 'assistant-reply';
    const working = document.createElement('div');
    working.className = 'assistant-working';
    working.textContent = 'Working…';
    reply.append(working);
    const footer = document.createElement('div');
    footer.className = 'assistant-footer';
    wrap.append(reply, footer);
    this.log.append(wrap);
    const turn: TurnView = { reply, footer, segment: null, tools: new Map(), step: null, undo: null };
    this.turns.push(turn);
    this.current = turn;
    if (stick) this.scrollToEnd();
    return turn;
  }

  private appendText(kind: 'text' | 'thinking', delta: string): void {
    const turn = this.current;
    if (!turn) return;
    if (turn.segment?.kind !== kind) {
      if (kind === 'text') {
        const element = document.createElement('div');
        element.className = 'assistant-text';
        this.place(turn, element);
        turn.segment = { kind, element, text: '' };
      } else {
        const details = document.createElement('details');
        details.className = 'assistant-thinking';
        const summary = document.createElement('summary');
        summary.textContent = 'Thinking';
        const body = document.createElement('div');
        body.className = 'assistant-thinking-body';
        details.append(summary, body);
        this.place(turn, details);
        turn.segment = { kind, element: body, text: '' };
      }
    }
    turn.segment.text += delta;
    this.scheduleRender();
  }

  /** Redraws the open segment at most once a frame while text streams in. */
  private scheduleRender(): void {
    if (this.pendingRender) return;
    this.pendingRender = requestAnimationFrame(() => {
      this.pendingRender = 0;
      const segment = this.current?.segment;
      if (!segment) return;
      const stick = this.atBottom();
      if (segment.kind === 'text') segment.element.replaceChildren(renderMarkdown(segment.text));
      else segment.element.textContent = segment.text;
      if (stick) this.scrollToEnd();
    });
  }

  private toolStarted(call: ToolCall): void {
    const turn = this.current;
    if (!turn) return;
    this.flushSegment(turn);
    const row = document.createElement('details');
    row.className = 'assistant-tool running';
    const summary = document.createElement('summary');
    const state = document.createElement('span');
    state.className = 'assistant-tool-state';
    state.setAttribute('role', 'img'); // a sign: its name says what it means
    state.setAttribute('aria-label', 'running');
    const label = document.createElement('span');
    label.textContent = describeCall(call.name, call.input, (mm) => this.host.format(mm));
    summary.append(state, label);
    const input = document.createElement('pre');
    input.textContent = `${call.name} ${JSON.stringify(call.input, null, 2)}`;
    row.append(summary, input);
    this.place(turn, row);
    turn.tools.set(call.id, row);
  }

  private toolEnded(call: ToolCall, result: ToolResult): void {
    const row = this.current?.tools.get(call.id);
    if (!row) return;
    row.classList.remove('running');
    row.classList.add(result.ok ? 'done' : 'failed');
    row.querySelector('.assistant-tool-state')?.setAttribute('aria-label', result.ok ? 'done' : 'failed');
    const output = document.createElement('pre');
    output.className = 'assistant-tool-result';
    output.textContent = result.ok
      ? JSON.stringify(result.value, null, 2) +
        (result.image ? `\n[image ${result.image.width}×${result.image.height}]` : '')
      : result.error;
    row.append(output);
  }

  private finish(turn: TurnView, end: TurnEnd): void {
    this.flushSegment(turn);
    turn.reply.querySelector('.assistant-working')?.remove();
    turn.step = end.step;
    const parts: (string | HTMLElement)[] = [];
    if (end.reason === 'stopped') parts.push(this.note('Stopped.'));
    if (end.reason === 'refusal') parts.push(this.note('Claude declined this request.'));
    if (end.reason === 'max_tokens') parts.push(this.note('The reply was cut off at its length limit.'));
    if (end.reason === 'error' && end.error) {
      const message = ERRORS[end.error.kind];
      const detail = end.error.kind === 'bad_request' || end.error.kind === 'other' ? ` ${end.error.message}` : '';
      parts.push(this.note(message + detail, true));
      if (end.error.kind === 'auth')
        parts.push(this.button('Preferences…', 'Open Preferences', () => this.host.openPreferences()));
      parts.push(this.button('Retry', 'Send the last message again', () => this.retry()));
    }
    if (end.step) {
      turn.undo = this.button('Undo this turn', '', () => {
        if (this.host.history.position === turn.step) this.host.history.undo();
      });
      parts.push(turn.undo);
    }
    turn.footer.replaceChildren(...parts);
    turn.footer.hidden = parts.length === 0;
    this.refresh();
    if (this.atBottom(80)) this.scrollToEnd();
  }

  /** Draws the open text segment in full right away (before a tool row, or at the end). */
  private flushSegment(turn: TurnView): void {
    const segment = turn.segment;
    if (segment?.kind === 'text') segment.element.replaceChildren(renderMarkdown(segment.text));
    else if (segment) segment.element.textContent = segment.text;
    turn.segment = null;
  }

  /** Adds a part of the reply before the "Working…" line, keeping the list scrolled to the end if it was. */
  private place(turn: TurnView, element: HTMLElement): void {
    const stick = this.atBottom();
    const working = turn.reply.querySelector('.assistant-working');
    turn.reply.insertBefore(element, working);
    if (stick) this.scrollToEnd();
  }

  // ---------------------------------------------------------------------------------- helpers

  private atBottom(slack = 30): boolean {
    return this.log.scrollTop + this.log.clientHeight >= this.log.scrollHeight - slack;
  }

  private scrollToEnd(): void {
    this.log.scrollTop = this.log.scrollHeight;
  }

  private note(text: string, error = false): HTMLElement {
    const p = document.createElement('span');
    p.className = error ? 'assistant-note assistant-error' : 'assistant-note';
    p.textContent = text;
    return p;
  }

  private button(label: string, title: string, onClick: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    if (title) b.title = title;
    b.addEventListener('click', () => {
      releaseFocus(b); // after a mouse click: keep keyboard shortcuts working
      onClick();
    });
    return b;
  }

  private applyLayout(): void {
    const { paneOpen, paneWidth } = this.host.settings.values;
    this.element.hidden = !paneOpen;
    this.element.style.width = `${paneWidth}px`;
  }

  /** The handle on the pane's left edge: dragging it left widens the pane. Saved when let go. */
  private dragToResize(handle: HTMLElement): void {
    let start: { x: number; width: number } | null = null;
    handle.addEventListener('pointerdown', (e) => {
      start = { x: e.clientX, width: this.element.getBoundingClientRect().width };
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener('pointermove', (e) => {
      if (!start) return;
      const width = Math.min(PANE_WIDTH.max, Math.max(PANE_WIDTH.min, start.width + start.x - e.clientX));
      this.element.style.width = `${width}px`;
    });
    const end = () => {
      if (!start) return;
      start = null;
      this.host.settings.update({ paneWidth: this.element.getBoundingClientRect().width });
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }
}
