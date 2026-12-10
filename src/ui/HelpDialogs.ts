import markUrl from '../assets/app-icon.svg';
import { labelDialog } from './Dialog';
import type { AboutLink, ShortcutGroup } from './panels/viewModels';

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

/** Help → About Boxelino: the app mark over the given lines, then the links. */
export function aboutBox(lines: string[], links: AboutLink[], parent: HTMLElement = document.body): Promise<void> {
  const mark = document.createElement('img');
  mark.className = 'about-mark';
  mark.src = markUrl;
  mark.alt = 'Boxelino logo: a box with its top pulled up';
  const text = lines.map((line) => {
    const p = document.createElement('p');
    p.textContent = line;
    return p;
  });
  return modal('About', [mark, ...text, ...links.map(linkLine)], parent);
}

/** A labelled link that opens outside the app, so the model and its undo history stay where they are. */
function linkLine({ label, text, href }: AboutLink): HTMLElement {
  const p = document.createElement('p');
  const link = document.createElement('a');
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.textContent = text;
  p.append(`${label}: `, link);
  return p;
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
