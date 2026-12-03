let titles = 0;

/** Names a dialog after the element that is its title. */
export function labelDialog(dialog: HTMLElement, title: HTMLElement): void {
  title.id ||= `dialog-title-${++titles}`;
  dialog.setAttribute('aria-labelledby', title.id);
}

/** A small modal yes/no question. Resolves true on Yes, false on No, Esc or a click outside. */
export function confirmDialog(message: string, parent: HTMLElement = document.body): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    const text = document.createElement('p');
    text.textContent = message;
    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const no = document.createElement('button');
    no.type = 'button';
    no.textContent = 'No';
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.textContent = 'Yes';
    yes.className = 'primary';
    buttons.append(no, yes);
    dialog.append(text, buttons);
    labelDialog(dialog, text);

    const done = (answer: boolean) => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    yes.addEventListener('click', () => done(true));
    no.addEventListener('click', () => done(false));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(false);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) done(false); // the backdrop
    });
    parent.appendChild(dialog);
    dialog.showModal();
    yes.focus();
  });
}

export interface Choice<T> {
  label: string;
  value: T;
  /** The choice Enter picks. */
  primary?: boolean;
}

/**
 * A modal question with any number of answers. Esc, a click outside and closing it all
 * resolve to null, which callers treat as "cancel".
 */
export function choiceDialog<T>(
  message: string,
  choices: Choice<T>[],
  parent: HTMLElement = document.body,
): Promise<T | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog';
    const text = document.createElement('p');
    text.textContent = message;
    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    dialog.append(text, buttons);
    labelDialog(dialog, text);

    const done = (answer: T | null) => {
      dialog.close();
      dialog.remove();
      resolve(answer);
    };
    let primary: HTMLButtonElement | null = null;
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = choice.label;
      if (choice.primary) {
        button.className = 'primary';
        primary = button;
      }
      button.addEventListener('click', () => done(choice.value));
      buttons.appendChild(button);
    }
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) done(null);
    });
    parent.appendChild(dialog);
    dialog.showModal();
    (primary ?? (buttons.firstElementChild as HTMLButtonElement | null))?.focus();
  });
}

/** Tells the person something, with one OK button. */
export function messageDialog(message: string, parent: HTMLElement = document.body): Promise<void> {
  return choiceDialog(message, [{ label: 'OK', value: true, primary: true }], parent).then(() => undefined);
}
