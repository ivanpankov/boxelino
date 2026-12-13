import { describe, expect, it } from 'vitest';
import { moveNoticeText, MOVE_DATE, NEW_ADDRESS, OLD_HOST, showMoveNotice } from '../src/app/MoveNotice';

function prefs(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    store,
    get: (key: string) => store.get(key) ?? null,
    set: (key: string, value: string) => void store.set(key, value),
  };
}

/** What the person is told, in order. */
const told = () => {
  const messages: string[] = [];
  return { messages, tell: async (message: string) => void messages.push(message) };
};

describe('the notice about the move', () => {
  it('is shown at the old host, once, with the date, the new address and the advice to save a file', async () => {
    const p = prefs();
    const first = told();
    await showMoveNotice(OLD_HOST, p, first.tell);
    expect(first.messages).toEqual([moveNoticeText()]);
    expect(first.messages[0]).toContain(NEW_ADDRESS);
    expect(first.messages[0]).toContain(MOVE_DATE);
    expect(first.messages[0]).toContain('Save your work as a file');
    const second = told();
    await showMoveNotice(OLD_HOST, p, second.tell);
    expect(second.messages).toEqual([]);
  });

  it.each([[NEW_ADDRESS], ['localhost:5173'], ['boxelino'], ['']])(
    'is not shown at %j, nor remembered there',
    async (host) => {
      const p = prefs();
      const spoken = told();
      await showMoveNotice(host, p, spoken.tell);
      expect(spoken.messages).toEqual([]);
      expect(p.store.size).toBe(0);
    },
  );

  it('is remembered under a key of its own', async () => {
    const p = prefs();
    await showMoveNotice(OLD_HOST, p, told().tell);
    expect([...p.store.keys()]).toEqual(['boxelino.moveNotice']);
  });

  it('is shown when there is no storage, or it cannot be read or written', async () => {
    const none = told();
    await showMoveNotice(OLD_HOST, null, none.tell);
    expect(none.messages).toHaveLength(1);
    const broken = told();
    const refusing = {
      get: () => {
        throw new Error('blocked');
      },
      set: () => {
        throw new Error('blocked');
      },
    };
    await showMoveNotice(OLD_HOST, refusing, broken.tell);
    expect(broken.messages).toHaveLength(1);
  });
});
