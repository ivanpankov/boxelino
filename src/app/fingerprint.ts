/**
 * A SHA-256 fingerprint of a file's contents, to tell whether a file is still the one that was
 * read or written. Null where the browser offers no digest (a page that is not a secure context).
 */
export async function fingerprint(content: string | Uint8Array): Promise<string | null> {
  try {
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}
