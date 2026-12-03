/**
 * A small insertion-ordered set for the kernel's adjacency: a vertex's edges and an edge's
 * faces. It behaves like the `Set` it replaces for the methods the kernel uses (`size`, `has`,
 * `add`, `delete`, `clear`, iteration in insertion order, also after deletes), but holds its
 * first few items in fields of its own and keeps an array only beyond them, so a typical vertex
 * (3 to 6 edges) or edge (1 or 2 faces) costs one small object instead of a `Set` and its
 * hash table.
 *
 * `has` and `delete` are linear in the number of items. Hot loops walk it with `size` and `at`,
 * which makes no iterator object.
 *
 * Unlike `Set`, items must not be removed while a `for … of` over the same set is running.
 */
export class SmallSet<T extends object> implements Iterable<T> {
  // Slots past `n` are always undefined, so `clear` and `delete` drop their references.
  private s0: T | undefined = undefined;
  private s1: T | undefined = undefined;
  private s2: T | undefined = undefined;
  private s3: T | undefined = undefined;
  /** Items from the fifth on, in order; null while there are four or fewer. */
  private more: T[] | null = null;
  private n = 0;

  /** The number of items. */
  get size(): number {
    return this.n;
  }

  /** The item at insertion position `i`, for `0 <= i < size`. */
  at(i: number): T {
    switch (i) {
      case 0:
        return this.s0!;
      case 1:
        return this.s1!;
      case 2:
        return this.s2!;
      case 3:
        return this.s3!;
      default:
        return this.more![i - SLOTS]!;
    }
  }

  has(item: T): boolean {
    return this.indexOf(item) >= 0;
  }

  /** Adds the item at the end unless it is already there. Returns the set, like `Set.add`. */
  add(item: T): this {
    if (this.indexOf(item) >= 0) return this;
    switch (this.n) {
      case 0:
        this.s0 = item;
        break;
      case 1:
        this.s1 = item;
        break;
      case 2:
        this.s2 = item;
        break;
      case 3:
        this.s3 = item;
        break;
      default:
        if (this.more === null) this.more = [item];
        else this.more.push(item);
    }
    this.n++;
    return this;
  }

  /** Removes the item, keeping the order of the rest. Returns whether it was there. */
  delete(item: T): boolean {
    const i = this.indexOf(item);
    if (i < 0) return false;
    const more = this.more;
    if (i >= SLOTS) {
      more!.splice(i - SLOTS, 1);
    } else {
      // Shift the slots after it down by one; the first overflow item, if any, moves into the last slot.
      if (i < 1) this.s0 = this.s1;
      if (i < 2) this.s1 = this.s2;
      if (i < 3) this.s2 = this.s3;
      this.s3 = more !== null ? more.shift() : undefined;
    }
    if (more !== null && more.length === 0) this.more = null;
    this.n--;
    return true;
  }

  clear(): void {
    this.s0 = this.s1 = this.s2 = this.s3 = undefined;
    this.more = null;
    this.n = 0;
  }

  [Symbol.iterator](): Iterator<T> {
    return new SmallSetIterator(this);
  }

  /** The insertion position of the item, or -1. */
  private indexOf(item: T): number {
    const n = this.n;
    if (n === 0) return -1;
    if (this.s0 === item) return 0;
    if (n === 1) return -1;
    if (this.s1 === item) return 1;
    if (n === 2) return -1;
    if (this.s2 === item) return 2;
    if (n === 3) return -1;
    if (this.s3 === item) return 3;
    if (n === SLOTS) return -1;
    const k = this.more!.indexOf(item);
    return k < 0 ? -1 : k + SLOTS;
  }
}

/** The number of items a `SmallSet` holds in fields of its own. */
const SLOTS = 4;

class SmallSetIterator<T extends object> implements Iterator<T> {
  private i = 0;

  constructor(private readonly set: SmallSet<T>) {}

  next(): IteratorResult<T> {
    return this.i < this.set.size ? { value: this.set.at(this.i++), done: false } : { value: undefined, done: true };
  }
}
