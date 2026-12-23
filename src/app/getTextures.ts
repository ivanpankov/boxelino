import type { TextureFileContents } from '../io/textureFile';
import { type PackClient, PackError, type PackInfo } from '../io/texturePacks';

/** What the Get Textures dialog shows, step by step. */
export type GetTexturesState =
  /** The list of packs is being read. */
  | { step: 'reading' }
  /** The packs, to choose from; none when the repository has no pack. */
  | { step: 'packs'; packs: readonly PackInfo[] }
  /** One pack is being downloaded. */
  | { step: 'downloading'; pack: PackInfo }
  /** Something went wrong, in plain words; Try again repeats what failed. */
  | { step: 'error'; message: string };

/** The pack the person chose, as a file's textures: what `offerTextures` takes. */
export interface PackChoice {
  contents: TextureFileContents;
  /** How the pack is called in messages: "the Wood pack". */
  source: string;
}

/**
 * The steps of Get Textures…, without the page: read the list of packs, let one be chosen, download it,
 * and say what went wrong with a way to try again. Nothing is requested until `start`. `cancel` stops
 * a request that is under way and ends it with no choice; so does closing the dialog. The state is
 * reported through `onState`, and the end through `onDone`, once.
 */
export class GetTextures {
  private state: GetTexturesState = { step: 'reading' };
  private pending: AbortController | null = null;
  private retrying: (() => Promise<void>) | null = null;
  private finished = false;

  constructor(
    private readonly client: PackClient,
    private readonly onState: (state: GetTexturesState) => void,
    private readonly onDone: (choice: PackChoice | null) => void,
  ) {}

  get current(): GetTexturesState {
    return this.state;
  }

  /** Reads the list of packs. */
  start(): Promise<void> {
    this.retrying = () => this.start();
    this.set({ step: 'reading' });
    return this.request(
      (signal) => this.client.listPacks(signal),
      (packs) => this.set({ step: 'packs', packs }),
    );
  }

  /** Downloads `pack`, and ends with its textures. */
  choose(pack: PackInfo): Promise<void> {
    this.retrying = () => this.choose(pack);
    this.set({ step: 'downloading', pack });
    return this.request(
      (signal) => this.client.getPack(pack, signal),
      (contents) => this.end({ contents, source: `the ${pack.name} pack` }),
    );
  }

  /** Repeats what failed: the list of packs, or the download of the pack chosen. */
  retry(): Promise<void> {
    return this.retrying ? this.retrying() : this.start();
  }

  /** Ends with no choice, stopping any request under way. */
  cancel(): void {
    this.pending?.abort();
    this.end(null);
  }

  private async request<T>(run: (signal: AbortSignal) => Promise<T>, then: (value: T) => void): Promise<void> {
    this.pending?.abort();
    const mine = (this.pending = new AbortController());
    try {
      const value = await run(mine.signal);
      if (this.finished || this.pending !== mine) return; // cancelled, or replaced by a later request
      then(value);
    } catch (error) {
      if (this.finished || this.pending !== mine) return;
      if (error instanceof PackError && error.kind === 'cancelled') return;
      this.set({
        step: 'error',
        message: error instanceof PackError ? error.message : new PackError('unreachable').message,
      });
    } finally {
      if (this.pending === mine) this.pending = null;
    }
  }

  private set(state: GetTexturesState): void {
    if (this.finished) return;
    this.state = state;
    this.onState(state);
  }

  private end(choice: PackChoice | null): void {
    if (this.finished) return;
    this.finished = true;
    this.onDone(choice);
  }
}
