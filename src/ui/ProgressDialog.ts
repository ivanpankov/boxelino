import { labelDialog } from './Dialog';

export interface ProgressHandle {
  update(message: string, fraction: number): void;
  /** True once the person pressed Cancel. */
  readonly cancelled: boolean;
  close(): void;
}

/** A modal progress message with a Cancel button, for work that takes a while. */
export function progressDialog(title: string, parent: HTMLElement = document.body): ProgressHandle {
  const dialog = document.createElement('dialog');
  dialog.className = 'dialog';
  const heading = document.createElement('p');
  heading.className = 'panel-title';
  heading.textContent = title;
  const message = document.createElement('p');
  const bar = document.createElement('progress');
  bar.max = 1;
  bar.value = 0;
  bar.style.width = '100%';
  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  buttons.appendChild(cancel);
  dialog.append(heading, message, bar, buttons);
  labelDialog(dialog, heading);
  bar.setAttribute('aria-label', title);

  let cancelled = false;
  const stop = () => {
    cancelled = true;
    cancel.disabled = true;
    message.textContent = 'Cancelling…';
  };
  cancel.addEventListener('click', stop);
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault();
    stop();
  });
  parent.appendChild(dialog);
  dialog.showModal();

  return {
    update(text, fraction) {
      if (!cancelled) message.textContent = text;
      bar.value = fraction;
    },
    get cancelled() {
      return cancelled;
    },
    close() {
      if (dialog.open) dialog.close();
      dialog.remove();
    },
  };
}
