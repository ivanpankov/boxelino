/**
 * The notice shown at the address the app is moving away from. A browser keeps preferences, autosaved
 * work, recent files and an entered API key for one address only, so at the new address the app starts
 * without them: the notice says so, once, while there is still time to save work as a file.
 */

/** The host name the app is served from until the move, which is the only place the notice is shown. */
export const OLD_HOST = 'ivanpankov.github.io';

/** Where the app goes. */
export const NEW_ADDRESS = 'boxelino.com';

/** The day of the move. */
export const MOVE_DATE = '21 December 2026';

/** Its own platform key: whether the notice has been shown at this address. */
const KEY = 'boxelino.moveNotice';

interface Prefs {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export const moveNoticeText = (): string =>
  `Boxelino is moving to ${NEW_ADDRESS} on ${MOVE_DATE}. The new address starts empty: your preferences, ` +
  'autosaved work, recent files and API key stay here, at this address. Save your work as a file ' +
  '(File → Save) before then, and open the file again at the new address.';

/**
 * Tells the person about the move, once: only at the old host, never again after it has been shown,
 * and never in the desktop app or on a development server, which have other hosts. Storage that cannot
 * be read counts as "not shown yet" and one that cannot be written shows it again next time, which
 * is the safer way to be wrong.
 */
export async function showMoveNotice(
  hostname: string,
  prefs: Prefs | null,
  tell: (message: string) => Promise<void>,
): Promise<void> {
  if (hostname !== OLD_HOST) return;
  try {
    if (prefs?.get(KEY) === 'shown') return;
  } catch {
    /* unreadable: show it */
  }
  try {
    prefs?.set(KEY, 'shown');
  } catch {
    /* unwritable: it will be shown again */
  }
  await tell(moveNoticeText());
}
