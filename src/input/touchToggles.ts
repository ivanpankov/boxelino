import type { ModifierState, ToolAction } from './types';

/**
 * The toggles a tool can offer on the on-screen modifier bar: the keys a keyboard holds or taps,
 * as buttons. A tool lists the ones it reads in `Tool.touchToggles`; this table says what each one
 * sets, so the bar knows how to show and apply it and tools stay free of the DOM.
 */
export type TouchToggle =
  | 'copy'
  | 'fromCenter'
  | 'inscribed'
  | 'uniform'
  | 'lockInference'
  | 'noSnap'
  | 'flip'
  | 'axisLocks'
  | 'parallelLock'
  | 'eraserModes'
  | 'paintModes'
  | 'selectModes';

/** A button held like a key: it sets one modifier flag until it is tapped off or the tool changes. */
export interface FlagControl {
  kind: 'flag';
  id: string;
  label: string;
  title: string;
  flag: keyof ModifierState;
  /** Controls of one group exclude each other: turning one on turns the others off. */
  group?: string;
}

/** A button that sends one action. `stateful` ones ask the tool whether they are on. */
export interface ActionControl {
  kind: 'action';
  id: string;
  label: string;
  title: string;
  action: ToolAction;
  stateful?: boolean;
  /** An accent colour for the button's edge (the axis colours). */
  accent?: 'x' | 'y' | 'z';
}

export type ToggleControl = FlagControl | ActionControl;

const flag = (id: string, label: string, title: string, f: keyof ModifierState, group?: string): FlagControl => ({
  kind: 'flag',
  id,
  label,
  title,
  flag: f,
  ...(group && { group }),
});

export const TOUCH_TOGGLES: Readonly<Record<TouchToggle, readonly ToggleControl[]>> = {
  copy: [flag('copy', 'Copy', 'Copy: keep the original (Ctrl)', 'copy')],
  fromCenter: [flag('fromCenter', 'From center', 'Work from the center (Ctrl)', 'fromCenter')],
  inscribed: [
    {
      kind: 'action',
      id: 'inscribed',
      label: 'Inscribed',
      title: 'Inscribed radius instead of circumscribed (tap Ctrl)',
      action: { type: 'toggleFromCenter' },
      stateful: true,
    },
  ],
  uniform: [flag('uniform', 'Uniform', 'Scale evenly (Shift)', 'uniform')],
  lockInference: [flag('lockInference', 'Lock inference', 'Lock the current inference (Shift)', 'lockInference')],
  noSnap: [flag('noSnap', 'Place freely', 'Place points freely, with no snapping (Alt)', 'noSnap')],
  flip: [flag('flip', 'Flip', 'The face turned the opposite way (Shift)', 'flip')],
  axisLocks: [
    {
      kind: 'action',
      id: 'lockX',
      label: 'Red',
      title: 'Lock to the red axis; again to unlock',
      action: { type: 'lockAxis', axis: 'x' },
      accent: 'x',
    },
    {
      kind: 'action',
      id: 'lockY',
      label: 'Green',
      title: 'Lock to the green axis; again to unlock',
      action: { type: 'lockAxis', axis: 'y' },
      accent: 'y',
    },
    {
      kind: 'action',
      id: 'lockZ',
      label: 'Blue',
      title: 'Lock to the blue axis; again to unlock',
      action: { type: 'lockAxis', axis: 'z' },
      accent: 'z',
    },
  ],
  parallelLock: [
    {
      kind: 'action',
      id: 'lockParallel',
      label: 'Parallel',
      title: 'Lock parallel or perpendicular to the edge; again to unlock',
      action: { type: 'lockAxis', axis: 'parallel' },
    },
  ],
  eraserModes: [
    flag('hide', 'Hide', 'Hide edges instead of erasing them (Shift)', 'hide', 'eraser'),
    flag('soften', 'Soften', 'Soften edges instead of erasing them (Ctrl)', 'soften', 'eraser'),
    flag('unsoften', 'Unsoften', 'Unsoften and unhide edges (Ctrl+Shift)', 'unsoften', 'eraser'),
  ],
  paintModes: [
    flag('sample', 'Sample', 'Pick up the material you tap (Alt)', 'sample'),
    flag('fill', 'Fill', 'Fill all connected faces (Ctrl)', 'fill'),
    flag(
      'replace',
      'Replace',
      'Replace that material everywhere; on a group, paint everything inside it (Shift)',
      'replace',
    ),
  ],
  selectModes: [
    flag('add', 'Add', 'Add what you tap to the selection (Ctrl)', 'selectAdd', 'select'),
    flag('toggle', 'Toggle', 'Add what you tap, or remove it if it is selected (Shift)', 'selectToggle', 'select'),
    flag('subtract', 'Subtract', 'Remove what you tap from the selection (Ctrl+Shift)', 'selectSubtract', 'select'),
  ],
};

/** The controls of a tool's toggles, in the order the tool lists them. */
export function controlsFor(toggles: readonly TouchToggle[] | undefined): ToggleControl[] {
  return (toggles ?? []).flatMap((t) => [...TOUCH_TOGGLES[t]]);
}

/** Which flag overrides a bar sets. */
export type FlagSetter = (flag: keyof ModifierState, value: boolean | null) => void;

/**
 * The state of the bar's held-style controls: which are on, and the override each sets on the
 * input. Pure, so that it is tested without a DOM.
 */
export class FlagOverrides {
  private readonly on = new Map<string, FlagControl>();

  constructor(private readonly set: FlagSetter) {}

  isOn(control: FlagControl): boolean {
    return this.on.has(control.id);
  }

  /** Turns a control on or off. Turning one on turns off the others of its group. */
  toggle(control: FlagControl, siblings: readonly ToggleControl[]): void {
    if (this.isOn(control)) {
      this.off(control);
      return;
    }
    if (control.group) {
      for (const other of siblings) {
        if (other.kind === 'flag' && other.group === control.group && other !== control) this.off(other);
      }
    }
    this.on.set(control.id, control);
    this.set(control.flag, true);
  }

  /** Back to what the keyboard says: the tool changed, or the bar was reset. */
  reset(): void {
    for (const control of [...this.on.values()]) this.off(control);
  }

  private off(control: FlagControl): void {
    if (!this.on.delete(control.id)) return;
    this.set(control.flag, null);
  }
}
