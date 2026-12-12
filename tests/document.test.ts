import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Autosave } from '../src/app/Autosave';
import { Document, type SaveChoice } from '../src/app/Document';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { snapshotModel } from '../src/core/serialize';
import { type ViewState, read, write } from '../src/io/format';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { DOWNLOAD_ID } from '../src/io/platform/Platform';

const VIEW: ViewState = {
  unit: 'm',
  precision: { mm: 0, cm: 1, m: 3 },
  camera: { target: [0, 0, 0], yaw: 0, elevation: 0.3, distance: 5000, mode: 'perspective' },
};

function setup(platform = new MemoryPlatform()) {
  const model = new Model();
  const history = new History(model);
  const asked: string[] = [];
  const errors: string[] = [];
  const downloads: string[] = [];
  const state = { answer: 'discard' as SaveChoice | null };
  const doc = new Document(platform, history, {
    serialize: () => write(model, VIEW),
    load: (text) => {
      const { model: opened } = read(text); // throws before anything changes
      model.adopt(opened);
    },
    reset: () => model.adopt(new Model()),
    askSave: async (name) => {
      asked.push(name);
      return state.answer;
    },
    showError: (message) => void errors.push(message),
    downloaded: (name) => void downloads.push(name),
    changed: () => {},
  });
  const draw = (x = 0) =>
    history.run('Line', (e) => void addEdge(e, new Vector3(x, 0, 0), new Vector3(x + 1000, 0, 0)));
  const edges = () => model.root.edges.size;
  return { platform, model, history, doc, asked, errors, downloads, state, draw, edges };
}

describe('Document', () => {
  it('tells the person when saving handed the file to the browser as a download', async () => {
    const t = setup();
    t.draw();
    t.platform.saveFileAs = async (_data, name) => ({ id: DOWNLOAD_ID, name });
    expect(await t.doc.save()).toBe(true);
    expect(t.downloads).toEqual(['Untitled.boxe']);
    expect(t.doc.dirty).toBe(false);
  });

  it('says nothing when the file is saved to a place of its own', async () => {
    const t = setup();
    t.draw();
    t.platform.willSave('house.boxe');
    expect(await t.doc.save()).toBe(true);
    expect(t.downloads).toEqual([]);
  });

  it('saves, and opening the file gives the same model', async () => {
    const a = setup();
    a.draw();
    a.draw(5000);
    a.platform.willSave('house.boxe');
    expect(await a.doc.save()).toBe(true);
    expect(a.doc.name).toBe('house');
    expect(a.doc.dirty).toBe(false);

    const b = setup(a.platform);
    const ref = (await a.platform.recentFiles())[0]!;
    a.platform.willOpen(ref);
    expect(await b.doc.open()).toBe(true);
    expect(JSON.stringify(snapshotModel(b.model))).toBe(JSON.stringify(snapshotModel(a.model)));
    expect(b.doc.name).toBe('house');
    expect(b.doc.dirty).toBe(false);
    expect(b.history.canUndo).toBe(false); // history is not saved
  });

  describe('the file name extension', () => {
    const files = (platform: MemoryPlatform) => [...platform.files.values()].map((f) => f.name);
    const offered = [{ description: 'Boxelino files', extensions: ['.boxe'] }];

    /** A session with one edge drawn elsewhere, and a file of this name holding it. */
    function withFile(name: string, text?: string) {
      const source = setup();
      source.draw();
      const t = setup();
      const ref = t.platform.addFile(name, text ?? write(source.model, VIEW));
      t.platform.willOpen(ref);
      return { ...t, ref };
    }

    it('suggests Untitled.boxe for a new document, offering only .boxe', async () => {
      const t = setup();
      t.draw();
      await t.doc.save();
      expect(t.platform.saveAsked).toEqual({ suggestedName: 'Untitled.boxe', filters: offered });
      expect(files(t.platform)).toEqual(['Untitled.boxe']);
    });

    it('offers only .boxe to open, and saves the opened file in place', async () => {
      const t = withFile('house.boxe');
      expect(await t.doc.open()).toBe(true);
      expect(t.platform.openAsked).toEqual(offered);
      expect(t.doc.title).toBe('house — Boxelino');
      t.draw(5000);
      expect(await t.doc.save()).toBe(true);
      expect(t.platform.saveAsked).toBeNull(); // nothing was asked
      expect(files(t.platform)).toEqual(['house.boxe']);
      expect(read(t.platform.text(t.ref)).model.root.edges.size).toBe(2);
    });

    it('leaves the extension out of the name, whatever its letter case', async () => {
      for (const [file, name] of [
        ['HOUSE.BOXE', 'HOUSE'],
        ['house.boxe', 'house'],
        ['Shed.Boxe', 'Shed'],
      ] as const) {
        const t = withFile(file);
        expect(await t.doc.open()).toBe(true);
        expect(t.doc.title).toBe(`${name} — Boxelino`);
      }
    });

    it('refuses a file with another format marker, whatever it is called, and keeps the document', async () => {
      const other = write(new Model(), VIEW).replace('"format":"boxelino"', '"format":"other-app"');
      const t = withFile('house.boxe', other);
      t.draw(9000);
      expect(await t.doc.open()).toBe(false);
      expect(t.errors[0]).toMatch(/house\.boxe could not be opened\. This is not a Boxelino file/);
      expect(t.edges()).toBe(1);
      expect(t.doc.name).toBe('Untitled');
    });
  });

  it('is dirty after an edit, and undoing back to the saved point makes it clean again', async () => {
    const t = setup();
    expect(t.doc.dirty).toBe(false);
    t.draw();
    expect(t.doc.dirty).toBe(true);
    t.platform.willSave('a.boxe');
    await t.doc.save();
    expect(t.doc.dirty).toBe(false);
    t.draw(5000);
    expect(t.doc.dirty).toBe(true);
    t.history.undo();
    expect(t.doc.dirty).toBe(false);
    t.history.redo();
    expect(t.doc.dirty).toBe(true);
    t.history.undo();
    t.draw(9000); // a different edit at the same depth is not the saved state
    expect(t.doc.dirty).toBe(true);
    t.history.undo();
    t.history.undo();
    expect(t.doc.dirty).toBe(true); // before the save point: also different
    t.history.redo();
    expect(t.doc.dirty).toBe(false); // back at the saved point
  });

  it('puts a dot in the title while there are unsaved changes', async () => {
    const t = setup();
    t.doc.watchClose();
    expect(t.platform.titles.at(-1)).toBe('Untitled — Boxelino');
    t.draw();
    t.doc.refresh();
    expect(t.platform.titles.at(-1)).toBe('• Untitled — Boxelino');
    expect(t.platform.closeGuard!()).toBe(true);
    t.platform.willSave('plan.boxe');
    await t.doc.save();
    expect(t.platform.titles.at(-1)).toBe('plan — Boxelino');
    expect(t.platform.closeGuard!()).toBe(false);
  });

  it('saves to the same file again, and Save As moves to a new one', async () => {
    const t = setup();
    t.draw();
    t.platform.willSave('one.boxe');
    await t.doc.save();
    const first = (await t.platform.recentFiles())[0]!;
    t.draw(5000);
    await t.doc.save(); // no picker: it writes to the same file
    expect(read(t.platform.text(first)).model.root.edges.size).toBe(2);
    expect(t.platform.files.size).toBe(1);

    t.platform.willSave('two.boxe');
    expect(await t.doc.saveAs()).toBe(true);
    expect(t.doc.name).toBe('two');
    expect(t.platform.files.size).toBe(2);
    t.draw(9000);
    await t.doc.save(); // now writes to two, not one
    const second = (await t.platform.recentFiles())[0]!;
    expect(second.id).not.toBe(first.id);
    expect(read(t.platform.text(second)).model.root.edges.size).toBe(3);
    expect(read(t.platform.text(first)).model.root.edges.size).toBe(2);
  });

  it('a cancelled save changes nothing', async () => {
    const t = setup();
    t.draw();
    t.platform.willSave(null);
    expect(await t.doc.save()).toBe(false);
    expect(t.doc.dirty).toBe(true);
    expect(t.doc.name).toBe('Untitled');
  });

  it('says why when saving fails, and keeps the unsaved changes and the file', async () => {
    const t = setup();
    t.draw();
    t.platform.willSave('house.boxe');
    await t.doc.save();
    const ref = (await t.platform.recentFiles())[0]!;
    const before = t.platform.text(ref);
    t.draw(5000);
    const locked = () => Promise.reject(new DOMException('The file is locked.', 'NoModificationAllowedError'));
    t.platform.saveFile = locked;
    t.platform.saveFileAs = locked;

    expect(await t.doc.save()).toBe(false);
    expect(t.errors).toEqual(['house could not be saved. The file is locked.']);
    expect(t.doc.dirty).toBe(true);
    expect(t.doc.title).toBe('• house — Boxelino');
    expect(t.platform.text(ref)).toBe(before);
    expect(await t.doc.saveAs()).toBe(false);
    expect(t.errors).toHaveLength(2);

    // A failed save before New stops New, as a cancelled one does.
    t.state.answer = 'save';
    expect(await t.doc.newDocument()).toBe(false);
    expect(t.edges()).toBe(2);

    // Once writing works again, Save writes to the same file.
    t.platform.saveFile = MemoryPlatform.prototype.saveFile.bind(t.platform);
    expect(await t.doc.save()).toBe(true);
    expect(t.platform.text(ref)).not.toBe(before);
    expect(t.doc.dirty).toBe(false);
  });

  it('asks before New and Open when there are unsaved changes', async () => {
    const t = setup();
    t.draw();
    t.state.answer = null; // cancel
    expect(await t.doc.newDocument()).toBe(false);
    expect(t.asked).toEqual(['Untitled']);
    expect(t.edges()).toBe(1);

    t.state.answer = 'discard';
    expect(await t.doc.newDocument()).toBe(true);
    expect(t.edges()).toBe(0);
    expect(t.doc.dirty).toBe(false);

    t.draw();
    t.state.answer = 'save';
    t.platform.willSave('kept.boxe');
    expect(await t.doc.newDocument()).toBe(true);
    expect(t.platform.files.size).toBe(1);
    expect(t.edges()).toBe(0);
    expect(t.doc.name).toBe('Untitled');

    // A clean document is not asked about.
    t.asked.length = 0;
    expect(await t.doc.newDocument()).toBe(true);
    expect(t.asked).toEqual([]);
  });

  it('stops when saving was chosen but then cancelled', async () => {
    const t = setup();
    t.draw();
    t.state.answer = 'save';
    t.platform.willSave(null);
    expect(await t.doc.newDocument()).toBe(false);
    expect(t.edges()).toBe(1);
  });

  it('keeps the current document when a file is bad, and says why', async () => {
    const t = setup();
    t.draw();
    const bad = t.platform.addFile('broken.boxe', '{"format":"boxelino","version":1}');
    t.state.answer = 'discard';
    t.platform.willOpen(bad);
    expect(await t.doc.open()).toBe(false);
    expect(t.errors[0]).toMatch(/broken\.boxe could not be opened/);
    expect(t.edges()).toBe(1);
    expect(t.doc.name).toBe('Untitled');

    t.platform.willOpen(t.platform.addFile('words.boxe', 'hello'));
    await t.doc.open();
    expect(t.errors[1]).toMatch(/not valid JSON/);
  });

  it('opens a recent file, and reports one that is gone', async () => {
    const a = setup();
    a.draw();
    a.platform.willSave('r.boxe');
    await a.doc.save();
    const ref = (await a.platform.recentFiles())[0]!;
    const b = setup(a.platform);
    expect(await b.doc.openRecent(ref)).toBe(true);
    expect(b.edges()).toBe(1);
    expect(await b.doc.openRecent({ id: 'gone', name: 'gone.boxe' })).toBe(false);
    expect(b.errors[0]).toMatch(/gone\.boxe could not be opened/);
  });

  it('lets a held close request settle: false on cancel, true after save or discard', async () => {
    const t = setup();
    t.doc.watchClose();
    const settle = t.platform.closeSettle!;
    expect(await settle()).toBe(true); // nothing unsaved: closes without asking
    expect(t.asked).toEqual([]);

    t.draw();
    t.state.answer = null;
    expect(await settle()).toBe(false); // cancel: stay
    expect(t.asked).toEqual(['Untitled']);
    expect(t.doc.dirty).toBe(true);

    t.state.answer = 'discard';
    expect(await settle()).toBe(true);
    expect(t.doc.dirty).toBe(true); // discarding leaves the work as it is; the window closes

    t.state.answer = 'save';
    t.platform.willSave(null); // save chosen, then the save dialog cancelled: stay
    expect(await settle()).toBe(false);
    expect(t.doc.dirty).toBe(true);

    t.platform.willSave('kept.boxe');
    expect(await settle()).toBe(true);
    expect(t.doc.dirty).toBe(false);
    expect(read(t.platform.text((await t.platform.recentFiles())[0]!)).model.root.edges.size).toBe(1);
  });

  it('drops the autosave when the person chooses not to save before the window closes, and only then', async () => {
    const platform = new MemoryPlatform();
    const t = setup(platform);
    const autosave = new Autosave(platform, {
      serialize: () => write(t.model, VIEW),
      name: () => t.doc.name,
      dirty: () => t.doc.dirty,
    });
    const doc = new Document(platform, t.history, {
      serialize: () => write(t.model, VIEW),
      load: () => {},
      reset: () => {},
      askSave: async () => t.state.answer,
      showError: () => {},
      changed: () => {},
      discardedOnClose: () => autosave.clear(),
    });
    doc.watchClose();
    t.draw();
    await autosave.flush();
    expect(await platform.autosave.list()).toHaveLength(1);

    t.state.answer = null; // cancel: the window stays, and so does the copy
    expect(await platform.closeSettle!()).toBe(false);
    expect(await platform.autosave.list()).toHaveLength(1);

    t.state.answer = 'discard'; // don't save: the window closes, and the copy goes with it
    expect(await platform.closeSettle!()).toBe(true);
    expect(await platform.autosave.list()).toEqual([]);
    // A crash keeps it, as before: nothing but this choice removes the copy.
  });

  it('opens a file the operating system hands over, asking about unsaved changes first', async () => {
    const source = setup();
    source.draw();
    source.draw(5000);
    source.platform.willSave('handed.boxe');
    await source.doc.save();
    const ref = (await source.platform.recentFiles())[0]!;

    const t = setup(source.platform);
    t.doc.watchClose();
    t.draw();
    t.state.answer = null;
    source.platform.handOver(ref);
    await new Promise((r) => setTimeout(r, 0));
    expect(t.asked).toEqual(['Untitled']); // asked first, and cancelled: the document stays
    expect(t.doc.name).toBe('Untitled');
    expect(t.edges()).toBe(1);

    t.state.answer = 'discard';
    source.platform.handOver(ref);
    await new Promise((r) => setTimeout(r, 0));
    expect(t.asked).toEqual(['Untitled', 'Untitled']);
    expect(t.doc.name).toBe('handed');
    expect(t.edges()).toBe(2);
    expect(t.doc.dirty).toBe(false);
  });
});
