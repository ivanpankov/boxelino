/** Characters that start typing in the measurements box. */
const VCB_START = /^[0-9.,\-+/[]$/;
/** Characters accepted once typing has started (units, `s`, `x`, `r`, degrees, `:` for slopes …). */
const VCB_CHAR = /^[0-9a-zA-Z.,\-+/[\]°'":]$/;

/** Where a printable key goes. */
export type KeyRoute = 'vcb' | 'shortcut' | 'ignore';

/**
 * Routes a single printable key with no Ctrl/Alt: characters that start a value, or continue
 * one while the box holds text, go to the measurements box; Space is ignored while typing (it
 * would switch to Select and drop the text); anything else is a shortcut.
 */
export function routeKey(key: string, vcbActive: boolean): KeyRoute {
  if (VCB_START.test(key) || (vcbActive && VCB_CHAR.test(key))) return 'vcb';
  if (vcbActive && key === ' ') return 'ignore';
  return 'shortcut';
}
