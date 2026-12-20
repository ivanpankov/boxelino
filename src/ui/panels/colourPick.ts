/** What the panel does next with a colour being picked. */
export type PickAction =
  /** Show this colour on the model and the swatch, without changing the model. */
  | { do: 'preview'; color: string }
  /** Show the material's own colour again. */
  | { do: 'end' }
  /** Keep this colour: one undo step. Always follows `end`, if a preview was showing. */
  | { do: 'commit'; color: string };

/** What a colour field reports. `gone` is the field leaving the panel (the panel was drawn again). */
export type PickEvent = 'input' | 'change' | 'blur' | 'gone';

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/**
 * The state of one colour field while a person picks. The field's `input` events come with each colour
 * tried, and `change` when the picker closes with a colour kept. A cancel is not the same in every
 * browser: Chrome sends one last `input` with the colour from before and no `change` or `blur`, so that
 * colour is taken as the end of the preview. No browser event is trusted to come, so `blur` and the field
 * going away end a preview too.
 *
 * | The field reports | Result |
 * |---|---|
 * | `input`, a colour other than the material's | preview it |
 * | `input`, the material's own colour | end the preview |
 * | `change`, another colour | end the preview, then commit |
 * | `change`, the material's own colour | end the preview, no step |
 * | `blur`, or the field going away | end the preview |
 */
export class ColourPick {
  /** The colour the material has in the model: what a cancel brings back. Kept up to date by the caller. */
  own: string;
  private trying: string | null = null;

  constructor(own: string) {
    this.own = own;
  }

  /** The colour being previewed, or null. */
  get previewing(): string | null {
    return this.trying;
  }

  report(event: PickEvent, value = ''): PickAction[] {
    const end: PickAction[] = this.trying === null ? [] : [{ do: 'end' }];
    if (event === 'input') {
      if (same(value, this.own)) {
        this.trying = null;
        return end;
      }
      if (this.trying !== null && same(value, this.trying)) return [];
      this.trying = value;
      return [{ do: 'preview', color: value }];
    }
    this.trying = null;
    if (event === 'change' && !same(value, this.own)) return [...end, { do: 'commit', color: value }];
    return end;
  }
}
