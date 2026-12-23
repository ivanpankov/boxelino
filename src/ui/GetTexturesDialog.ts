import { type GetTexturesState, GetTextures, type PackChoice } from '../app/getTextures';
import type { PackClient, PackInfo } from '../io/texturePacks';
import { labelDialog } from './Dialog';
import { onRovingKeys, rovingAction, tabStop } from './rovingFocus';

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

/** A download size for a person: "373 KB" or "1.2 MB". */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What a pack's line says: "Wood, 7 textures, 373 KB". */
export function packLabel(pack: PackInfo): string {
  return `${pack.name}, ${pack.textures} ${pack.textures === 1 ? 'texture' : 'textures'}, ${sizeLabel(pack.bytes)}`;
}

/**
 * Get Textures…: a modal dialog that reads the list of public packs, shows them to choose from, downloads
 * the one chosen and resolves to its textures; or to null for Cancel, Esc or a click outside, which also
 * stop a request under way. While something is read or downloaded the dialog says so (announced), and
 * can be cancelled; when it fails, it says what went wrong and offers Try again. Nothing is requested
 * before the dialog is opened. The focus starts inside and returns to the button that opened it (the
 * dialog's own doing, as it closes).
 */
export function getTexturesDialog(client: PackClient, parent: HTMLElement = document.body): Promise<PackChoice | null> {
  return new Promise((resolve) => {
    const dialog = element('dialog', 'dialog get-dialog');
    const form = element('form');
    form.method = 'dialog';
    const title = element('p', 'panel-title', 'Get Textures');
    labelDialog(dialog, title);
    const status = element('p', 'dialog-note');
    status.setAttribute('role', 'status'); // progress and errors are announced
    const body = element('div', 'get-body');
    const buttons = element('div', 'dialog-buttons');
    form.append(title, status, body, buttons);
    dialog.appendChild(form);

    const cancel = element('button', '', 'Cancel');
    cancel.type = 'button';
    let focusedPack: string | null = null;

    const flow = new GetTextures(
      client,
      (state) => render(state),
      (choice) => {
        dialog.close();
        dialog.remove();
        resolve(choice);
      },
    );

    const button = (text: string, primary: boolean, run: () => void) => {
      const b = element('button', primary ? 'primary' : '', text);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };

    function render(state: GetTexturesState): void {
      body.replaceChildren();
      buttons.replaceChildren(cancel);
      if (state.step === 'reading') {
        status.textContent = 'Reading the list of packs…';
        status.setAttribute('aria-busy', 'true');
        cancel.focus();
        return;
      }
      status.removeAttribute('aria-busy');
      if (state.step === 'downloading') {
        status.textContent = `Downloading the ${state.pack.name} pack…`;
        status.setAttribute('aria-busy', 'true');
        cancel.focus();
        return;
      }
      if (state.step === 'error') {
        status.textContent = state.message;
        const again = button('Try again', true, () => void flow.retry());
        buttons.replaceChildren(cancel, again);
        again.focus();
        return;
      }
      if (state.packs.length === 0) {
        status.textContent = 'There are no packs to get right now.';
        cancel.focus();
        return;
      }
      status.textContent =
        'Choose a pack to download. Only the pack you choose is requested; nothing about you or your models is sent.';
      const list = element('div', 'pack-list');
      list.setAttribute('role', 'listbox');
      list.setAttribute('aria-label', 'Packs');
      const stop = tabStop(
        state.packs.map((p) => p.file),
        focusedPack,
      );
      for (const pack of state.packs) {
        const option = element('button', 'pack-option');
        option.type = 'button';
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.dataset.id = pack.file;
        option.tabIndex = pack.file === stop ? 0 : -1;
        option.setAttribute('aria-label', packLabel(pack));
        option.append(
          element('span', 'pack-name', pack.name),
          element(
            'span',
            'pack-meta',
            `${pack.textures} ${pack.textures === 1 ? 'texture' : 'textures'}, ${sizeLabel(pack.bytes)}`,
          ),
        );
        option.addEventListener('focus', () => {
          focusedPack = pack.file;
          for (const other of list.querySelectorAll<HTMLElement>('.pack-option'))
            other.tabIndex = other === option ? 0 : -1;
        });
        option.addEventListener('click', () => void flow.choose(pack));
        list.appendChild(option);
      }
      onRovingKeys(list, (key, target) => {
        const items = [...list.querySelectorAll<HTMLElement>('.pack-option')];
        const action = rovingAction(
          'list',
          items.map((i) => ({ id: i.dataset.id! })),
          target.dataset.id ?? '',
          key,
        );
        if (action?.type === 'focus') items.find((i) => i.dataset.id === action.id)?.focus();
        return action !== null;
      });
      body.appendChild(list);
      (list.querySelector<HTMLElement>('.pack-option[tabindex="0"]') ?? cancel).focus();
    }

    cancel.addEventListener('click', () => flow.cancel());
    form.addEventListener('submit', (e) => e.preventDefault());
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      flow.cancel();
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) flow.cancel();
    });

    parent.appendChild(dialog);
    dialog.showModal();
    void flow.start();
  });
}
