import markUrl from '../assets/app-icon.svg';
import { labelDialog } from './Dialog';
import type { ShortcutGroup } from './panels/viewModels';

/** The keys that are not shortcuts but always do the same thing, for the shortcut sheet. */
const FIXED_KEYS: [string, string][] = [
  ['Digits, . , - [ ]', 'Type a value in the measurements box'],
  ['Enter', 'Enter the typed value, or finish'],
  ['Backspace', 'Edit the typed value (with nothing typed: Delete)'],
  ['Middle drag', 'Orbit (Shift: pan)'],
  ['Wheel', 'Zoom towards the pointer'],
];

/** Help → Keyboard Shortcuts: every command with its current key, read only. */
export function shortcutSheet(groups: ShortcutGroup[], parent: HTMLElement = document.body): Promise<void> {
  const body = document.createElement('div');
  body.className = 'shortcut-sheet';
  for (const group of groups) {
    const heading = document.createElement('h3');
    heading.textContent = group.name;
    body.appendChild(heading);
    for (const row of group.rows) body.appendChild(line(row.keys.join(', ') || '—', row.label));
  }
  const fixed = document.createElement('h3');
  fixed.textContent = 'Always';
  body.appendChild(fixed);
  for (const [keys, what] of FIXED_KEYS) body.appendChild(line(keys, what));
  return modal('Keyboard Shortcuts', [body], parent);
}

/** Help → About Boxelino: the app mark over the given lines. */
export function aboutBox(lines: string[], parent: HTMLElement = document.body): Promise<void> {
  const mark = document.createElement('img');
  mark.className = 'about-mark';
  mark.src = markUrl;
  mark.alt = 'Boxelino logo: a box with its top pulled up';
  const text = lines.map((line) => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  });
  return modal('About', [mark, ...text], parent);
}

function line(keys: string, what: string): HTMLElement {
  const row = document.createElement('div');
  row.className = 'shortcut-row';
  const label = document.createElement('span');
  label.className = 'shortcut-label';
  label.textContent = what;
  const kbd = document.createElement('kbd');
  kbd.textContent = keys;
  row.append(label, kbd);
  return row;
}

function modal(title: string, content: HTMLElement[], parent: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog dialog-wide';
    const heading = document.createElement('h2');
    heading.textContent = title;
    labelDialog(dialog, heading);
    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Close';
    close.className = 'primary';
    buttons.appendChild(close);
    dialog.append(heading, ...content, buttons);
    const done = () => {
      dialog.close();
      dialog.remove();
      resolve();
    };
    close.addEventListener('click', done);
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done();
    });
    parent.appendChild(dialog);
    dialog.showModal();
    close.focus();
  });
}
