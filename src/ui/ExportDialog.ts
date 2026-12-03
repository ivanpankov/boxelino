import { EXPORT_FORMATS, type ExportFormat } from '../io/fileTypes';
import { labelDialog } from './Dialog';

export interface ExportChoice {
  format: ExportFormat;
  scope: 'model' | 'selection';
}

/** Asks for the export format, and whether to export the whole model or the selection. Null when cancelled. */
export function exportDialog(
  options: { hasSelection: boolean },
  parent: HTMLElement = document.body,
): Promise<ExportChoice | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    const form = document.createElement('form');
    form.method = 'dialog';

    const title = document.createElement('p');
    title.textContent = 'Export';
    title.className = 'panel-title';
    form.appendChild(title);
    labelDialog(dialog, title);

    const group = (
      name: string,
      legend: string,
      items: { value: string; label: string; disabled?: boolean; checked?: boolean }[],
    ) => {
      const set = document.createElement('fieldset');
      set.className = 'dialog-group';
      const l = document.createElement('legend');
      l.textContent = legend;
      set.appendChild(l);
      for (const item of items) {
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = name;
        input.value = item.value;
        input.checked = item.checked ?? false;
        input.disabled = item.disabled ?? false;
        label.append(input, ` ${item.label}`);
        set.appendChild(label);
      }
      form.appendChild(set);
    };
    group(
      'format',
      'Format',
      (Object.keys(EXPORT_FORMATS) as ExportFormat[]).map((f, i) => ({
        value: f,
        label: EXPORT_FORMATS[f].label,
        checked: i === 0,
      })),
    );
    group('scope', 'What', [
      { value: 'model', label: 'The whole model', checked: true },
      { value: 'selection', label: 'Only the selection', disabled: !options.hasSelection },
    ]);

    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.textContent = 'Export';
    ok.className = 'primary';
    buttons.append(cancel, ok);
    form.appendChild(buttons);
    dialog.appendChild(form);

    const done = (choice: ExportChoice | null) => {
      dialog.close();
      dialog.remove();
      resolve(choice);
    };
    cancel.addEventListener('click', () => done(null));
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const data = new FormData(form);
      done({ format: data.get('format') as ExportFormat, scope: data.get('scope') as ExportChoice['scope'] });
    });
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) done(null);
    });
    parent.appendChild(dialog);
    dialog.showModal();
    ok.focus();
  });
}
