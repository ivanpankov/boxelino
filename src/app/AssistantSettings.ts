import { DEFAULT_BRIDGE_PORT } from '../agent/bridgeProtocol';
import type { Effort, SessionSettings } from '../agent/ChatSession';

/** The models Preferences offers, best first. */
export const ASSISTANT_MODELS: readonly { id: string; label: string }[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
];

export const ASSISTANT_EFFORTS: readonly Effort[] = ['low', 'medium', 'high', 'xhigh'];

/** The pane's width limits (px). */
export const PANE_WIDTH: Readonly<{ min: number; max: number; initial: number }> = { min: 280, max: 720, initial: 380 };

/** The ports Preferences accepts for the Claude Code bridge (no privileged ports). */
export const BRIDGE_PORTS: Readonly<{ min: number; max: number }> = { min: 1024, max: 65535 };

export interface AssistantValues {
  /** The person's Anthropic API key, or '' for none. Stored in this browser only. */
  apiKey: string;
  model: string;
  effort: Effort;
  paneOpen: boolean;
  paneWidth: number;
  /** "Let Claude Code control this tab": off until the person turns it on. */
  bridge: boolean;
  /** The port the tab connects to; the bridge must listen on the same one. */
  bridgePort: number;
}

export const DEFAULT_ASSISTANT: Readonly<AssistantValues> = Object.freeze({
  apiKey: '',
  model: 'claude-opus-5-5',
  effort: 'high',
  paneOpen: false,
  paneWidth: PANE_WIDTH.initial,
  bridge: false,
  bridgePort: DEFAULT_BRIDGE_PORT,
});

const KEY = 'boxelino.assistant';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/**
 * The assistant's settings: the API key, the model, the effort, and whether the pane is open and how
 * wide; also the Claude Code bridge's switch and port. Kept as JSON through the platform's
 * preferences, separately from the documents, so a key never reaches a file, an autosave or an
 * export.
 */
export class AssistantSettings {
  private current: AssistantValues = { ...DEFAULT_ASSISTANT };
  private readonly listeners = new Set<() => void>();

  constructor(private readonly prefs: Prefs | null = null) {
    try {
      const saved = JSON.parse(prefs?.get(KEY) ?? 'null') as Partial<Record<keyof AssistantValues, unknown>> | null;
      if (saved && typeof saved === 'object') this.current = sanitize(saved);
    } catch {
      /* corrupt or unavailable storage: the defaults */
    }
  }

  get values(): Readonly<AssistantValues> {
    return this.current;
  }

  get hasKey(): boolean {
    return this.current.apiKey.length > 0;
  }

  /** What the chat session reads before each request. */
  get session(): SessionSettings {
    return { model: this.current.model, effort: this.current.effort };
  }

  /** Changes some values (unknown or invalid ones are ignored), saves and tells the listeners. */
  update(patch: Partial<AssistantValues>): void {
    this.current = sanitize({ ...this.current, ...patch });
    try {
      this.prefs?.set(KEY, JSON.stringify(this.current));
    } catch {
      /* storage unavailable: the change lasts for this session */
    }
    for (const listener of this.listeners) listener();
  }

  /** Forgets the key (Preferences → Remove). */
  removeKey(): void {
    this.update({ apiKey: '' });
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** A port typed in Preferences, or null when it is not a whole number from 1024 to 65535. */
export function parseBridgePort(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const port = Number(trimmed);
  return port >= BRIDGE_PORTS.min && port <= BRIDGE_PORTS.max ? port : null;
}

function sanitize(raw: Partial<Record<keyof AssistantValues, unknown>>): AssistantValues {
  const d = DEFAULT_ASSISTANT;
  const width = typeof raw.paneWidth === 'number' && Number.isFinite(raw.paneWidth) ? raw.paneWidth : d.paneWidth;
  const port = typeof raw.bridgePort === 'number' && Number.isFinite(raw.bridgePort) ? raw.bridgePort : d.bridgePort;
  return {
    apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : d.apiKey,
    model: ASSISTANT_MODELS.some((m) => m.id === raw.model) ? (raw.model as string) : d.model,
    effort: ASSISTANT_EFFORTS.includes(raw.effort as Effort) ? (raw.effort as Effort) : d.effort,
    paneOpen: typeof raw.paneOpen === 'boolean' ? raw.paneOpen : d.paneOpen,
    paneWidth: Math.round(Math.min(PANE_WIDTH.max, Math.max(PANE_WIDTH.min, width))),
    bridge: typeof raw.bridge === 'boolean' ? raw.bridge : d.bridge,
    bridgePort: Math.round(Math.min(BRIDGE_PORTS.max, Math.max(BRIDGE_PORTS.min, port))),
  };
}
