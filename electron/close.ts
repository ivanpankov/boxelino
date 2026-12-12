/**
 * Holding the window's close for the page.
 *
 * Once the page holds closes, a close request is prevented and the page is asked; its answer
 * closes the window or keeps it. The person may take as long as they like over the save / discard /
 * cancel question, so there is no timer: a page that cannot answer is one that has crashed or hung,
 * and Electron reports both. Then the window is not held hostage, and closes.
 */
export class CloseGuard {
  private held = false;
  private asking = false;
  private allowed = false;
  private hung = false;

  constructor(
    private readonly ask: () => void,
    private readonly destroy: () => void,
  ) {}

  /** The page has a `mayClose` (`holdClose`). */
  hold(): void {
    this.held = true;
  }

  /** The window's `close` event. */
  onClose(event: { preventDefault(): void }): void {
    if (this.allowed || !this.held || this.hung) return;
    event.preventDefault();
    if (this.asking) return; // one question at a time
    this.asking = true;
    this.ask();
  }

  /** The page's answer (`closeAnswer`). */
  answer(close: boolean): void {
    if (!this.asking) return;
    this.asking = false;
    if (close) this.close();
  }

  /**
   * The page has already asked its close question (it asks before an update restarts the app), so the
   * close that follows is not asked again.
   */
  allowClose(): void {
    this.allowed = true;
  }

  /** The page has crashed (`render-process-gone`): nothing can answer any more. */
  pageGone(): void {
    this.held = false;
    if (this.asking) this.close();
  }

  /** The page stopped responding (`unresponsive`), or responds again. */
  setHung(hung: boolean): void {
    this.hung = hung;
    if (hung && this.asking) this.close();
  }

  /** A new page is loading (a reload): it holds closes again once it says so. */
  pageLoading(): void {
    this.held = false;
    this.asking = false;
  }

  private close(): void {
    this.allowed = true;
    this.asking = false;
    this.destroy();
  }
}
