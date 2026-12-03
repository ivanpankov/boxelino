import type { ToolbarLayout } from '../app/ToolbarLayout';
import type { PaletteGroup } from '../tools/catalog';
import { labelDialog } from './Dialog';
import { svgIcon } from './icons';

export interface ToolbarDialogHost {
  /** The palette's groups, in its order. */
  groups: PaletteGroup[];
  layout: ToolbarLayout;
}

/**
 * The Customize Toolbar dialog: every tool with a checkbox that says whether its
 * button is on the palette. A change applies at once; Reset shows every tool again.
 */
export function customizeToolbar(host: ToolbarDialogHost, parent: HTMLElement = document.body): Promise<void> {
  return new Promise((resolve) => {
    const { layout } = host;
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog dialog-wide';
    const title = document.createElement('h2');
    title.textContent = 'Customize Toolbar';
    labelDialog(dialog, title);
    const note = document.createElement('p');
    note.className = 'dialog-note';
    note.textContent = 'Untick a tool to hide its button. Its shortcut and menu item still work.';
    dialog.append(title, note);

    const boxes = new Map<string, HTMLInputElement>();
    for (const group of host.groups) {
      const heading = document.createElement('h3');
      heading.textContent = group.name;
      const choices = document.createElement('div');
      choices.className = 'toolbar-choices';
      for (const tool of group.tools) {
        const line = document.createElement('label');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = layout.isShown(tool.id);
        box.disabled = !layout.canHide(tool.id);
        box.addEventListener('change', () => layout.setShown(tool.id, box.checked));
        boxes.set(tool.id, box);
        const name = document.createElement('span');
        name.textContent = tool.label;
        line.append(box, svgIcon(tool.icon), name);
        choices.appendChild(line);
      }
      dialog.append(heading, choices);
    }

    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons toolbar-dialog-buttons';
    const reset = button('Reset', () => {
      layout.reset();
      for (const [id, box] of boxes) box.checked = layout.isShown(id);
    });
    const close = button('Close', () => done());
    close.className = 'primary';
    buttons.append(reset, close);
    dialog.appendChild(buttons);

    const done = () => {
      dialog.close();
      dialog.remove();
      resolve();
    };
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done();
    });
    parent.appendChild(dialog);
    dialog.showModal();
    // The first box that can change, not Close: focusing the last control would open the list scrolled to its end.
    [...boxes.values()].find((box) => !box.disabled)?.focus();
  });
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
