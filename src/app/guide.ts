/** The published user guide: the same address from the published app, the dev server and the desktop app. */
export const GUIDE_URL = 'https://ivanpankov.github.io/boxelino/';

/**
 * Opens the user guide in a new tab, so the model and its undo history stay where they are. The new
 * page gets no handle on the app's. The desktop app hands it to the system's browser instead
 * (electron/security.ts).
 */
export function openGuide(browser: Pick<Window, 'open'> = window): void {
  browser.open(GUIDE_URL, '_blank', 'noopener');
}
