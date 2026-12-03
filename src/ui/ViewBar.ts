import { UNITS, type Unit, isUnit } from '../units/units';
import { releaseAfterMouseChoice, releaseFocus } from './focus';
import { ICON_HIDDEN_GEOMETRY, ICON_REDO, ICON_UNDO, svgIcon } from './icons';

export interface ViewBarActions {
  undo(): void;
  redo(): void;
  setShowHidden(show: boolean): void;
  setShowGuides(show: boolean): void;
  deleteGuides(): void;
  setUnit(unit: Unit): void;
}

/** Top bar: undo/redo, hidden-geometry and guide toggles, and the unit selector. (Projection and the grid are on the view cube.) */
export class ViewBar {
  readonly element: HTMLElement;
  private readonly undoButton: HTMLButtonElement;
  private readonly redoButton: HTMLButtonElement;
  private readonly unitSelect: HTMLSelectElement;

  constructor(actions: ViewBarActions) {
    this.element = document.createElement('div');
    this.element.className = 'viewbar';
    this.element.setAttribute('role', 'toolbar');
    this.element.setAttribute('aria-label', 'View bar');

    this.undoButton = this.button('Undo', actions.undo, ICON_UNDO);
    this.redoButton = this.button('Redo', actions.redo, ICON_REDO);
    this.element.append(this.undoButton, this.redoButton, this.separator());
    this.setHistory(null, null);

    const hidden = this.toggle(
      'hidden',
      'Hidden Geometry',
      false,
      (on) => actions.setShowHidden(on),
      ICON_HIDDEN_GEOMETRY,
    );
    hidden.title = 'Hidden Geometry: show hidden and soft edges';
    this.element.appendChild(hidden);

    const guides = this.toggle('guides', 'Guides', true, (on) => actions.setShowGuides(on));
    guides.title = 'Show construction guides';
    this.element.appendChild(guides);
    this.element.appendChild(this.button('Delete Guides', actions.deleteGuides));

    const spacer = document.createElement('div');
    spacer.className = 'viewbar-spacer';
    const label = document.createElement('label');
    label.className = 'bar-label';
    label.textContent = 'Units';
    this.unitSelect = document.createElement('select');
    this.unitSelect.className = 'bar-select';
    this.unitSelect.title = 'Display unit for lengths you type and see';
    label.htmlFor = this.unitSelect.id = 'unit-select';
    for (const u of UNITS) this.unitSelect.add(new Option(u, u));
    releaseAfterMouseChoice(this.unitSelect); // the keyboard back to the shortcuts and the measurements box
    this.unitSelect.addEventListener('change', () => {
      if (isUnit(this.unitSelect.value)) actions.setUnit(this.unitSelect.value);
    });
    this.element.append(spacer, label, this.unitSelect);
  }

  setUnit(unit: Unit): void {
    this.unitSelect.value = unit;
  }

  /** Enables the undo and redo buttons; the labels name the step they would undo or redo. */
  setHistory(undoLabel: string | null, redoLabel: string | null): void {
    this.undoButton.disabled = undoLabel === null;
    this.undoButton.title = undoLabel ? `Undo ${undoLabel} (Ctrl+Z)` : 'Nothing to undo';
    this.redoButton.disabled = redoLabel === null;
    this.redoButton.title = redoLabel ? `Redo ${redoLabel} (Ctrl+Y)` : 'Nothing to redo';
  }

  private separator(): HTMLElement {
    const s = document.createElement('div');
    s.className = 'viewbar-sep';
    return s;
  }

  /** A bar button with a text label, or with an icon (and the label for screen readers). */
  private button(label: string, onClick: () => void, icon?: string): HTMLButtonElement {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = icon ? 'bar-button bar-icon' : 'bar-button';
    if (icon) {
      b.setAttribute('aria-label', label);
      b.appendChild(svgIcon(icon));
    } else {
      b.textContent = label;
    }
    b.addEventListener('click', () => {
      releaseFocus(b);
      onClick();
    });
    return b;
  }

  private readonly toggles = new Map<string, { isOn(): boolean; flip(): void }>();

  /** Whether a toggle (`hidden` or `guides`) is on. For the menu bar. */
  isOn(name: string): boolean {
    return this.toggles.get(name)?.isOn() ?? false;
  }

  /** Sets a toggle on or off, as a click would if it is not already. */
  setOn(name: string, on: boolean): void {
    if (this.isOn(name) !== on) this.flip(name);
  }

  /** Flips a toggle as if its button had been clicked. */
  flip(name: string): void {
    this.toggles.get(name)?.flip();
  }

  private toggle(
    name: string,
    label: string,
    initial: boolean,
    onChange: (on: boolean) => void,
    icon?: string,
  ): HTMLButtonElement {
    let on = initial;
    const apply = () => {
      on = !on;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
      onChange(on);
    };
    const b = this.button(label, apply, icon);
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
    this.toggles.set(name, { isOn: () => on, flip: apply });
    return b;
  }
}
