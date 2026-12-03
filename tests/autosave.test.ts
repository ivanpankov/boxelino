import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AUTOSAVE_DELAY_MS, Autosave, type Scheduler } from '../src/app/Autosave';
import { Document } from '../src/app/Document';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { restoreModel, snapshotModel } from '../src/core/serialize';
import { type ViewState, read, write } from '../src/io/format';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';

const VIEW: ViewState = {
  unit: 'm',
  precision: { mm: 0, cm: 1, m: 3 },
  camera: { target: [0, 0, 0], yaw: 0, elevation: 0.3, distance: 5000, mode: 'perspective' },
};

/** The newest stored copy, or null. */
async function latest(platform: MemoryPlatform) {
  return (await platform.autosave.list())[0] ?? null;
}

/** A clock the test turns by hand. */
class FakeScheduler implements Scheduler {
  now = 0;
  private next = 1;
  private readonly timers = new Map<number, { at: number; run: () => void }>();
  set(callback: () => void, ms: number): unknown {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, run: callback });
    return id;
  }
  clear(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  get pending(): number {
    return this.timers.size;
  }
  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (const [id, timer] of [...this.timers]) {
      if (timer.at <= this.now) {
        this.timers.delete(id);
        timer.run();
      }
    }
    await settled();
  }
}

/** Lets a write in progress finish: it waits for the file's fingerprint. */
const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

function setup(platform = new MemoryPlatform()) {
  const model = new Model();
  const history = new History(model);
  const clock = new FakeScheduler();
  let doc!: Document;
  const autosave = new Autosave(
    platform,
    { serialize: () => write(model, VIEW), name: () => doc.name, dirty: () => doc.dirty, file: () => doc.file() },
    clock,
  );
  doc = new Document(platform, history, {
    serialize: () => write(model, VIEW),
    load: (text) => restoreModel(model, snapshotModel(read(text).model)),
    reset: () => restoreModel(model, snapshotModel(new Model())),
    askSave: async () => 'discard',
    showError: () => {},
    changed: (dirty) => {
      if (!dirty) void autosave.clear();
    },
  });
  history.onChange = () => autosave.touch();
  const draw = (x = 0) =>
    history.run('Line', (e) => void addEdge(e, new Vector3(x, 0, 0), new Vector3(x + 1000, 0, 0)));
  return { platform, model, history, clock, autosave, doc, draw };
}

describe('Autosave', () => {
  it('writes a few seconds after a change, not on the change itself', async () => {
    const t = setup();
    t.draw();
    expect(await latest(t.platform)).toBeNull();
    await t.clock.advance(AUTOSAVE_DELAY_MS - 1);
    expect(await latest(t.platform)).toBeNull();
    await t.clock.advance(1);
    const entry = (await latest(t.platform))!;
    expect(entry.name).toBe('Untitled');
    expect(read(entry.text).model.root.edges.size).toBe(1);
  });

  it('waits for editing to pause: each change pushes the write back, and it keeps the latest state', async () => {
    const t = setup();
    t.draw();
    await t.clock.advance(2000);
    t.draw(5000);
    await t.clock.advance(2000); // 4 s since the first change, but only 2 since the last
    expect(await latest(t.platform)).toBeNull();
    await t.clock.advance(1000);
    expect(read((await latest(t.platform))!.text).model.root.edges.size).toBe(2);
    expect(t.clock.pending).toBe(0); // one write, not one per change
  });

  it('writes nothing for a document with no changes', async () => {
    const t = setup();
    await t.clock.advance(AUTOSAVE_DELAY_MS * 3);
    expect(await latest(t.platform)).toBeNull();
    t.draw();
    t.history.undo(); // back to clean before the timer
    expect(t.clock.pending).toBe(0);
  });

  it('removes the copy when the work is saved, or goes back to the saved state', async () => {
    const t = setup();
    t.draw();
    await t.clock.advance(AUTOSAVE_DELAY_MS);
    expect(await latest(t.platform)).not.toBeNull();
    t.platform.willSave('a.boxe');
    await t.doc.save();
    await Promise.resolve();
    expect(await latest(t.platform)).toBeNull();

    t.draw(5000);
    await t.clock.advance(AUTOSAVE_DELAY_MS);
    expect(await latest(t.platform)).not.toBeNull();
    t.history.undo(); // the saved state again: the copy is stale
    await Promise.resolve();
    expect(await latest(t.platform)).toBeNull();
  });

  it('removes the copy when a new document is started', async () => {
    const t = setup();
    t.draw();
    await t.clock.advance(AUTOSAVE_DELAY_MS);
    await t.doc.newDocument();
    await Promise.resolve();
    expect(await latest(t.platform)).toBeNull();
  });
});

describe('recovery', () => {
  async function crashed() {
    const first = setup();
    first.draw();
    first.draw(5000);
    await first.clock.advance(AUTOSAVE_DELAY_MS);
    return first.platform; // the "tab" is gone; the storage remains
  }

  it('offers the saved work at start-up and restores it as unsaved', async () => {
    const platform = await crashed();
    const t = setup(platform);
    let asked = '';
    const result = await t.autosave.recover(
      async (entry) => {
        asked = entry.name;
        return 'restore';
      },
      (entry) => t.doc.recover(entry.text, entry.name),
    );
    expect(result).toBe('restored');
    expect(asked).toBe('Untitled');
    expect(t.model.root.edges.size).toBe(2);
    expect(t.doc.dirty).toBe(true); // not on disk yet
    expect(await latest(platform)).not.toBeNull(); // kept until it is saved
    platform.willSave('rescued.boxe');
    await t.doc.save();
    await Promise.resolve();
    expect(await latest(platform)).toBeNull();
    expect(t.doc.name).toBe('rescued');
  });

  it('removes the copy when it is discarded, and keeps it when the question is cancelled', async () => {
    const platform = await crashed();
    const a = setup(platform);
    expect(
      await a.autosave.recover(
        async () => null,
        () => {},
      ),
    ).toBe('kept');
    expect(await latest(platform)).not.toBeNull();
    expect(
      await a.autosave.recover(
        async () => 'discard',
        () => {},
      ),
    ).toBe('discarded');
    expect(await latest(platform)).toBeNull();
    expect(
      await a.autosave.recover(
        async () => 'restore',
        () => {},
      ),
    ).toBe('none');
  });

  it('keeps a copy whose question was closed, even while this session autosaves, and offers it next time', async () => {
    const platform = await crashed();
    const [kept] = await platform.autosave.list();
    const b = setup(platform);
    expect(
      await b.autosave.recover(
        async () => null,
        () => {},
      ),
    ).toBe('kept');
    b.draw(); // new work in this session
    await b.clock.advance(AUTOSAVE_DELAY_MS);
    const copies = await platform.autosave.list();
    expect(copies).toHaveLength(2);
    expect(copies.find((e) => e.id === kept!.id)?.text).toBe(kept!.text); // untouched

    const c = setup(platform); // the next start
    const offered: string[] = [];
    await c.autosave.recover(
      async (entry) => {
        offered.push(entry.id);
        return 'discard';
      },
      () => {},
    );
    expect(offered).toContain(kept!.id);
    expect(await platform.autosave.list()).toEqual([]);
  });

  it('rejects a damaged copy without changing the document', async () => {
    const platform = new MemoryPlatform();
    await platform.autosave.write({ id: 'old', text: '{"format":"boxelino","version":1}', name: 'bad', savedAt: 1 });
    const t = setup(platform);
    t.draw();
    expect(() => t.doc.recover('{"format":"boxelino","version":1}', 'bad')).toThrow();
    expect(t.model.root.edges.size).toBe(1);
    expect(t.history.canUndo).toBe(true);
  });

  describe("the recovered document's file", () => {
    /** A session that saves to a file, draws more, and is gone with that unsaved. */
    async function crashedAfterSaving(platform = new MemoryPlatform()) {
      const first = setup(platform);
      first.draw();
      first.platform.willSave('house.boxe');
      await first.doc.save();
      const ref = (await platform.recentFiles())[0]!;
      first.draw(5000);
      await first.clock.advance(AUTOSAVE_DELAY_MS);
      return { platform, ref };
    }

    async function restore(platform: MemoryPlatform) {
      const t = setup(platform);
      await t.autosave.recover(
        async () => 'restore',
        (entry) => t.doc.recover(entry.text, entry.name, entry.file),
      );
      return t;
    }

    const edges = (platform: MemoryPlatform, ref: { id: string }) =>
      read(platform.text(ref as never)).model.root.edges.size;

    it('is the same file when it is unchanged: Save writes to it without asking', async () => {
      const { platform, ref } = await crashedAfterSaving();
      const t = await restore(platform);
      expect(t.doc.dirty).toBe(true);
      platform.willSave(null); // were Save to ask, this would cancel it
      expect(await t.doc.save()).toBe(true);
      expect(edges(platform, ref)).toBe(2);
      expect(platform.files.size).toBe(1);
      expect(t.doc.name).toBe('house');
      expect(t.doc.dirty).toBe(false);
    });

    it('is not used when someone else has written it since: Save asks, and the file is left alone', async () => {
      const { platform, ref } = await crashedAfterSaving();
      const other = write(new Model(), VIEW);
      platform.files.set(ref.id, { name: ref.name, bytes: new TextEncoder().encode(other) });
      const t = await restore(platform);
      platform.willSave(null);
      expect(await t.doc.save()).toBe(false);
      expect(platform.text(ref)).toBe(other);
    });

    it('is not used when it is gone: Save asks', async () => {
      const { platform, ref } = await crashedAfterSaving();
      platform.files.delete(ref.id);
      const t = await restore(platform);
      platform.willSave('again.boxe');
      expect(await t.doc.save()).toBe(true);
      expect(t.doc.name).toBe('again');
    });

    it('is remembered for a file that was opened, and across a second restore before any save', async () => {
      const platform = new MemoryPlatform();
      const source = setup();
      const ref = platform.addFile('plan.boxe', write(source.model, VIEW));
      const first = setup(platform);
      platform.willOpen(ref);
      await first.doc.open();
      first.draw();
      await first.clock.advance(AUTOSAVE_DELAY_MS);

      const second = await restore(platform);
      second.draw(5000);
      await second.clock.advance(AUTOSAVE_DELAY_MS);
      const third = await restore(platform);
      platform.willSave(null);
      expect(await third.doc.save()).toBe(true);
      expect(edges(platform, ref)).toBe(2);
    });

    it('is not carried into a new document, even when the check finishes late', async () => {
      const { platform, ref } = await crashedAfterSaving();
      const before = platform.text(ref);
      const t = setup(platform);
      const [entry] = await platform.autosave.list();
      t.doc.recover(entry!.text, entry!.name, entry!.file);
      await t.doc.newDocument(); // before the check is done
      await settled();
      t.draw();
      platform.willSave(null);
      expect(await t.doc.save()).toBe(false);
      expect(platform.text(ref)).toBe(before);
    });

    it('stays in the copy while the check waits, without holding up the autosave', async () => {
      const { platform } = await crashedAfterSaving();
      platform.openRecent = () => new Promise(() => {}); // a permission question nobody answers
      const t = await restore(platform);
      t.draw(9000);
      await t.clock.advance(AUTOSAVE_DELAY_MS);
      const copy = (await latest(platform))!;
      expect(read(copy.text).model.root.edges.size).toBe(3);
      expect(copy.file?.ref.name).toBe('house.boxe');
    });

    it('is not recorded for a document that was never saved', async () => {
      const t = setup();
      t.draw();
      await t.clock.advance(AUTOSAVE_DELAY_MS);
      expect((await latest(t.platform))!.file).toBeUndefined();
    });
  });
});
