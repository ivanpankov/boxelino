import type { InputManager } from '../input/InputManager';
import type { CommandId, Keymap } from '../input/Keymap';
import type { ToolAction, ToolPointerEvent } from '../input/types';
import type { Tool, ToolContext } from './Tool';

/** Keeps the registry and the one active tool, and routes input to it. */
export class ToolManager {
  private readonly tools = new Map<string, Tool>();
  private current: Tool | null = null;
  /** Runs between two tools: what is cleared here cannot take away what the next one draws. */
  onSwitch: () => void = () => {};
  /** Runs once the next tool is active. */
  onChange: (tool: Tool | null) => void = () => {};

  constructor(
    private readonly input: InputManager,
    private readonly ctx: ToolContext,
  ) {}

  register(tool: Tool): void {
    this.tools.set(tool.id, tool);
  }

  all(): Tool[] {
    return [...this.tools.values()];
  }

  get active(): Tool | null {
    return this.current;
  }

  activate(id: string): void {
    const next = this.tools.get(id);
    if (!next || next === this.current) return;
    // Switching tools drops the operation in progress but keeps the selection and the open group.
    this.abandon();
    this.current?.deactivate();
    this.onSwitch();
    this.current = next;
    next.activate(this.ctx);
    this.input.setLeftDragMode(next.navigation ?? null);
    this.input.setTouchStyle(next.touchStyle ?? 'aim');
    this.input.setContextMenu(next.contextMenu ?? false);
    this.onChange(next);
  }

  /**
   * Hands a pointer event to the active tool. A re-sent press, release or double click stops
   * here: the app re-sends its last event for inference (the hover timers, a lock change), which
   * has run by now, and the tool would take it for the person doing it again.
   */
  pointer(e: ToolPointerEvent): void {
    const t = this.current;
    if (!t || (e.replay && e.type !== 'move')) return;
    if (e.type === 'down') t.onPointerDown(e);
    else if (e.type === 'move') t.onPointerMove(e);
    else if (e.type === 'up') t.onPointerUp(e);
    else t.onDoubleClick?.(e);
  }

  action(a: ToolAction): void {
    if (a.type === 'abandon') {
      this.abandon();
      return;
    }
    if (a.type === 'cancel') this.current?.cancel();
    this.current?.onAction?.(a);
  }

  /**
   * Drops the active tool's half-finished operation, keeping the selection and the edit context,
   * unlike Esc, which in the Select tool clears the selection or leaves the group.
   */
  abandon(): void {
    const t = this.current;
    if (!t) return;
    if (t.abandon) t.abandon();
    else t.cancel();
  }

  /** Activates the tool a keymap command names (`tool:<id>`). Returns false for other commands. */
  command(id: CommandId): boolean {
    if (!id.startsWith('tool:')) return false;
    const toolId = id.slice('tool:'.length);
    if (!this.tools.has(toolId)) return false;
    this.activate(toolId);
    return true;
  }

  /** The current key of a tool, from the keymap (menus and tooltips show it). */
  keyOf(toolId: string, keymap: Keymap): string | undefined {
    return keymap.labelOf(`tool:${toolId}`);
  }

  vcb(text: string): boolean {
    return this.current?.onVcbInput?.(text) ?? false;
  }
}
