/** The material the Paint Bucket paints with. Shared by the tool and the Materials panel. */
export class PaintState {
  private id: string | undefined;
  private readonly listeners = new Set<() => void>();

  get current(): string | undefined {
    return this.id;
  }

  set current(id: string | undefined) {
    if (id === this.id) return;
    this.id = id;
    for (const l of this.listeners) l();
  }

  onChange(listener: () => void): void {
    this.listeners.add(listener);
  }
}
