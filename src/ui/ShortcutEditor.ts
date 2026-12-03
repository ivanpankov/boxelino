import type { CommandId, KeyCombo } from '../input/Keymap';
import { labelDialog } from './Dialog';
import type { ShortcutGroup, ShortcutProposal } from './panels/viewModels';

export interface ShortcutEditorHost {
  groups(): ShortcutGroup[];
  propose(id: CommandId, combo: KeyCombo): ShortcutProposal;
  assign(id: CommandId, combo: KeyCombo): void;
  reset(id?: CommandId): void;
  /** Waits for the next key press (through the input layer, which owns the keyboard). Null: cancelled with Esc. */
  recordKey(callback: (combo: KeyCombo | null) => void): void;
  cancelRecording(): void;
}

/**
 * The shortcut editor: every command with its key. Click Change and press a key to record it; a key
 * that cannot be a shortcut is refused with the reason, and a key another command uses asks before it
 * is taken. Reset puts back the documented keys.
 */
export function shortcutEditor(host: ShortcutEditorHost, parent: HTMLElement = document.body): Promise<void> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog dialog-wide';
    const title = document.createElement('h2');
    title.textContent = 'Keyboard Shortcuts';
    labelDialog(dialog, title);
    const note = document.createElement('p');
    note.className = 'dialog-note';
    note.textContent =
      'Click Change, then press the new key. Digits and the characters of typed values stay with the measurements box.';
    const message = document.createElement('p');
    message.className = 'dialog-message';
    message.setAttribute('role', 'status');
    const list = document.createElement('div');
    list.className = 'shortcut-list';
    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const resetAll = button('Reset all', () => {
      host.reset();
      say('Every shortcut is back to its documented key.');
      draw();
    });
    const close = button('Close', () => done());
    close.className = 'primary';
    buttons.append(resetAll, close);
    dialog.append(title, note, message, list, buttons);

    const say = (text: string) => {
      message.textContent = text;
    };

    const draw = () => {
      list.replaceChildren();
      for (const group of host.groups()) {
        const heading = document.createElement('h3');
        heading.textContent = group.name;
        list.appendChild(heading);
        for (const row of group.rows) {
          const line = document.createElement('div');
          line.className = 'shortcut-row';
          const label = document.createElement('span');
          label.className = 'shortcut-label';
          label.textContent = row.label;
          const keys = document.createElement('kbd');
          keys.textContent = row.keys.join(', ') || '—';
          const change = button('Change', () => record(row.id, row.label, keys));
          change.setAttribute('aria-label', `Change the key of ${row.label}`);
          line.append(label, keys, change);
          if (row.changed) {
            const reset = button('Reset', () => {
              host.reset(row.id);
              say(`${row.label} is back to ${row.defaults.join(', ') || 'no key'}.`);
              draw();
            });
            reset.setAttribute('aria-label', `Reset the key of ${row.label}`);
            line.appendChild(reset);
          }
          list.appendChild(line);
        }
      }
    };

    const record = (id: CommandId, label: string, keys: HTMLElement) => {
      keys.textContent = 'Press a key…';
      say(`Press the new key for ${label}, or Esc to keep the old one.`);
      host.recordKey((combo) => {
        if (!combo) {
          say('');
          draw();
          return;
        }
        const proposal = host.propose(id, combo);
        if ('refused' in proposal) {
          say(proposal.refused);
          draw();
          return;
        }
        if (!proposal.conflicts.length) {
          host.assign(id, combo);
          say(`${label} is now ${proposal.key}.`);
          draw();
          return;
        }
        // Ask before taking the key from another command.
        const names = proposal.conflicts.map((c) => c.label).join(', ');
        say(`${proposal.key} is used by ${names}.`);
        const take = button(`Use for ${label}`, () => {
          host.assign(id, combo);
          say(`${label} is now ${proposal.key}; ${names} no longer has it.`);
          draw();
        });
        const keep = button('Keep', () => {
          say('');
          draw();
        });
        message.append(' ', take, ' ', keep);
        take.focus();
      });
    };

    const done = () => {
      host.cancelRecording();
      dialog.close();
      dialog.remove();
      resolve();
    };
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done();
    });
    draw();
    parent.appendChild(dialog);
    dialog.showModal();
    close.focus();
  });
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}
