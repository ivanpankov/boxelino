import type { ProgressView, UpdateView } from '../app/Updates';
import type { UpdateProgress } from '../io/platform/updates';
import { choiceDialog, labelDialog, messageDialog } from './Dialog';

/** The project's releases page; the offer links to the page of the version it names. */
const RELEASES = 'https://github.com/ivanpankov/boxelino/releases/tag/';

/** A screen reader is told the progress each time it passes a multiple of this many percent. */
export const ANNOUNCE_EVERY_PERCENT = 10;

const MB = 1024 * 1024;

/** "12.3 of 118.0 MB", for the text beside the bar. */
export function sizeText(transferred: number, total: number): string {
  const mb = (n: number) => (n / MB).toFixed(1);
  return `${mb(transferred)} of ${mb(total)} MB`;
}

/**
 * The update dialogs. The offer, the restart question and the messages are modal and keep focus
 * inside; Esc is Not now, Later or OK. The download's progress is not modal, so the person can keep
 * working while it runs.
 */
export function createUpdateView(parent: HTMLElement = document.body): UpdateView {
  return {
    tell: (message) => messageDialog(message, parent),
    offer: (version, installed) => offerDialog(version, installed, parent),
    showProgress: (version, cancel) => progressBox(version, cancel, parent),
    askRestart: async (version) =>
      (await choiceDialog(
        `Boxelino ${version} has been downloaded. Restart now to install it, or it will be installed the next time you quit Boxelino.`,
        [
          { label: 'Later', value: false },
          { label: 'Restart now', value: true, primary: true },
        ],
        parent,
      )) === true,
    askRetry: async (message) =>
      (await choiceDialog(
        `${message} Try again?`,
        [
          { label: 'Close', value: false },
          { label: 'Try again', value: true, primary: true },
        ],
        parent,
      )) === true,
  };
}

/** "Boxelino 1.3.0 is available", with a link to what is new, and Download or Not now. */
function offerDialog(version: string, installed: string, parent: HTMLElement): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    const title = document.createElement('p');
    title.className = 'panel-title';
    title.textContent = `Boxelino ${version} is available`;
    labelDialog(dialog, title);
    const text = document.createElement('p');
    text.textContent = `You have ${installed}. Download the new version now? You can keep working while it downloads.`;
    const news = document.createElement('p');
    const link = document.createElement('a');
    link.href = `${RELEASES}v${version}`;
    link.target = '_blank';
    link.rel = 'noopener';
    link.textContent = `What is new in ${version}`;
    news.appendChild(link);
    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const later = document.createElement('button');
    later.type = 'button';
    later.textContent = 'Not now';
    const download = document.createElement('button');
    download.type = 'button';
    download.textContent = 'Download';
    download.className = 'primary';
    buttons.append(later, download);
    dialog.append(title, text, news, buttons);

    const done = (answer: boolean) => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    download.addEventListener('click', () => done(true));
    later.addEventListener('click', () => done(false));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(false);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) done(false); // the backdrop
    });
    parent.appendChild(dialog);
    dialog.showModal();
    download.focus();
  });
}

/**
 * The download's progress, in a box in the corner that does not block the app. Hide puts it away and
 * Check for Updates… brings it back. A bar and a size show the progress as it moves; a screen reader
 * is told only at each tenth, in a polite live region.
 */
function progressBox(version: string, onCancel: () => void, parent: HTMLElement): ProgressView {
  const box = document.createElement('dialog');
  box.className = 'dialog update-progress';
  const title = document.createElement('p');
  title.className = 'panel-title';
  title.textContent = `Downloading Boxelino ${version}`;
  labelDialog(box, title);
  const bar = document.createElement('progress');
  bar.max = 100;
  bar.value = 0;
  bar.setAttribute('aria-label', `Download of Boxelino ${version}`);
  const size = document.createElement('p');
  size.className = 'update-progress-size';
  size.setAttribute('aria-hidden', 'true');
  size.textContent = 'Starting…';
  const status = document.createElement('p');
  status.className = 'visually-hidden';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const buttons = document.createElement('div');
  buttons.className = 'dialog-buttons';
  const hide = document.createElement('button');
  hide.type = 'button';
  hide.textContent = 'Hide';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Cancel download';
  buttons.append(hide, cancel);
  box.append(title, bar, size, status, buttons);

  const put = () => {
    if (!box.open) box.show();
  };
  const away = () => box.open && box.close();
  hide.addEventListener('click', away);
  cancel.addEventListener('click', () => {
    cancel.disabled = true;
    size.textContent = 'Cancelling…';
    onCancel();
  });
  // A non-modal dialog is not closed by Esc by itself: Esc inside it puts it away.
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      away();
    }
  });
  parent.appendChild(box);
  put();
  status.textContent = `Downloading Boxelino ${version}.`;

  let announced = 0;
  return {
    update({ percent, transferred, total }: UpdateProgress) {
      const whole = Math.max(0, Math.min(100, Math.floor(percent)));
      bar.value = whole;
      if (!cancel.disabled) size.textContent = `${sizeText(transferred, total)} (${whole} %)`;
      const step = Math.floor(whole / ANNOUNCE_EVERY_PERCENT) * ANNOUNCE_EVERY_PERCENT;
      if (step > announced) {
        announced = step;
        status.textContent = `${step} % downloaded.`;
      }
    },
    show: put,
    close() {
      away();
      box.remove();
    },
  };
}
