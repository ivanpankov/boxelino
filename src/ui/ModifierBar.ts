import type { CommandId } from '../input/Keymap';
import {
  type ActionControl,
  FlagOverrides,
  type FlagSetter,
  type ToggleControl,
  controlsFor,
} from '../input/touchToggles';
import type { ToolAction } from '../input/types';
import type { Tool } from '../tools/Tool';
import { releaseFocus } from './focus';
import { ICON_REDO, ICON_UNDO, svgIcon } from './icons';

/** What the bar needs from the app: the same three doors the keyboard goes through. */
export interface ModifierBarHost {
  /** Forces a modifier flag on, or (null) back to what the keyboard says. */
  setFlag: FlagSetter;
  action(a: ToolAction): void;
  command(id: CommandId): void;
  /** Pen mode: whether it is on, and the person's choice of it. */
  pen: { on(): boolean; choose(on: boolean): void };
}

/**
 * The on-screen modifier bar for touch and pen: the active tool's toggles (the keys a keyboard
 * holds or taps), and always Finish, Cancel, Delete, Select All and Deselect, and Undo and Redo
 * while the primary pointer is coarse (with a fine one the view bar above it has them, and the
 * stylesheet hides this pair). It sits outside the viewport, so pressing it is not a viewport pointer: tapping Lock with one hand while
 * a finger aims with the other does not end the aim.
 */
export class ModifierBar {
  readonly element: HTMLElement;
  private readonly options: HTMLElement;
  private readonly overrides: FlagOverrides;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly deleteButton: HTMLButtonElement;
  private readonly penButton: HTMLButtonElement;
  private tool: Tool | null = null;
  private controls: ToggleControl[] = [];
  private readonly buttons = new Map<ToggleControl, HTMLButtonElement>();

  constructor(private readonly host: ModifierBarHost) {
    this.overrides = new FlagOverrides(host.setFlag);
    this.element = document.createElement('div');
    this.element.className = 'modifierbar';
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-label', 'Modifier bar');
    this.element.hidden = true;

    this.options = this.group('Tool options');
    this.options.classList.add('modbar-options');
    const history = this.group('History');
    history.classList.add('modbar-history');
    this.undoButton = this.iconButton('Undo', ICON_UNDO, () => host.action({ type: 'undo' }));
    this.redoButton = this.iconButton('Redo', ICON_REDO, () => host.action({ type: 'redo' }));
    history.append(this.undoButton, this.redoButton);

    const operation = this.group('Operation');
    operation.append(
      this.textButton('Finish', 'Finish the operation (Enter)', () => host.action({ type: 'finish' })),
      this.textButton('Cancel', 'Cancel the operation (Esc)', () => host.command('cancel')),
    );
    const selection = this.group('Selection');
    this.deleteButton = this.textButton('Delete', 'Erase the selection (Delete)', () =>
      host.action({ type: 'delete' }),
    );
    selection.append(
      this.deleteButton,
      this.textButton('Select All', 'Select everything (Ctrl+A)', () => host.action({ type: 'selectAll' })),
      this.textButton('Deselect', 'Clear the selection; with none, leave the group (Ctrl+Shift+A)', () =>
        host.command('deselect'),
      ),
    );
    const input = this.group('Input');
    this.penButton = this.textButton(
      'Pen',
      'Pen mode: the pen draws, a finger only moves the view and a resting palm is ignored',
      () => {
        host.pen.choose(!host.pen.on());
        this.refresh();
      },
    );
    this.penButton.setAttribute('aria-pressed', 'false');
    input.append(this.penButton);
    this.element.append(this.options, history, operation, selection, input);
    this.setHistory(null, null);
    this.setHasSelection(false);
    this.setTool(null);
  }

  get visible(): boolean {
    return !this.element.hidden;
  }

  setVisible(visible: boolean): void {
    this.element.hidden = !visible;
  }

  /** Shows the new tool's toggles. What the old tool's buttons held is let go: the keyboard decides again. */
  setTool(tool: Tool | null): void {
    this.overrides.reset();
    this.tool = tool;
    this.controls = controlsFor(tool?.touchToggles);
    this.buttons.clear();
    this.options.replaceChildren();
    for (const control of this.controls) {
      const button = this.controlButton(control);
      this.buttons.set(control, button);
      this.options.appendChild(button);
    }
    this.options.hidden = this.controls.length === 0;
    this.refresh();
  }

  /** Brings the pressed states in line with the flags and with the tool's own toggles. */
  refresh(): void {
    const pen = this.host.pen.on();
    this.penButton.setAttribute('aria-pressed', String(pen));
    this.penButton.classList.toggle('active', pen);
    for (const [control, button] of this.buttons) {
      const on = control.kind === 'flag' ? this.overrides.isOn(control) : this.toolHolds(control);
      if (control.kind === 'flag' || control.stateful) {
        button.setAttribute('aria-pressed', String(on));
        button.classList.toggle('active', on);
      }
    }
  }

  /** Enables Undo and Redo; the labels name the step they would undo or redo. */
  setHistory(undoLabel: string | null, redoLabel: string | null): void {
    this.undoButton.disabled = undoLabel === null;
    this.undoButton.title = undoLabel ? `Undo ${undoLabel} (Ctrl+Z)` : 'Nothing to undo';
    this.redoButton.disabled = redoLabel === null;
    this.redoButton.title = redoLabel ? `Redo ${redoLabel} (Ctrl+Y)` : 'Nothing to redo';
  }

  /** Delete has nothing to erase without a selection. */
  setHasSelection(has: boolean): void {
    this.deleteButton.disabled = !has;
  }

  private toolHolds(control: ActionControl): boolean {
    return control.stateful === true && (this.tool?.toggleState?.(control.id) ?? false);
  }

  private group(label: string): HTMLElement {
    const g = document.createElement('div');
    g.className = 'modbar-group';
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', label);
    return g;
  }

  private controlButton(control: ToggleControl): HTMLButtonElement {
    const stateful = control.kind === 'flag' || control.stateful === true;
    const button = this.textButton(control.label, control.title, () => {
      if (control.kind === 'flag') this.overrides.toggle(control, this.controls);
      else this.host.action(control.action);
      this.refresh();
    });
    if (stateful) button.setAttribute('aria-pressed', 'false');
    if (control.kind === 'action' && control.accent) button.dataset.accent = control.accent;
    return button;
  }

  private textButton(label: string, title: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bar-button';
    b.textContent = label;
    b.title = title;
    this.onPress(b, run);
    return b;
  }

  private iconButton(label: string, icon: string, run: () => void): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bar-button bar-icon';
    b.setAttribute('aria-label', label);
    b.appendChild(svgIcon(icon));
    this.onPress(b, run);
    return b;
  }

  private onPress(button: HTMLButtonElement, run: () => void): void {
    button.addEventListener('click', () => {
      releaseFocus(button);
      run();
    });
  }
}
