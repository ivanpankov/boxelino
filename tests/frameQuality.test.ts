import { describe, expect, it } from 'vitest';
import { FrameQuality, SETTLE_MS, type Schedule } from '../src/render/frameQuality';

/** A fake clock: timers run when `advance` passes them. */
function clock() {
  let now = 0;
  let timers: { at: number; run: () => void }[] = [];
  const schedule: Schedule = (ms, run) => {
    const timer = { at: now + ms, run };
    timers.push(timer);
    return () => (timers = timers.filter((t) => t !== timer));
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      timers = timers.filter((t) => t !== next);
      now = next.at;
      next.run();
    }
    now = end;
  };
  return { schedule, advance, pending: () => timers.length };
}

/** A viewport stand-in: counts frame requests, and draws a frame when asked. */
function setup() {
  const c = clock();
  let requests = 0;
  const quality = new FrameQuality(() => requests++, c.schedule);
  return { ...c, quality, requests: () => requests };
}

describe('FrameQuality', () => {
  it('a drag gives moving frames, then one still frame SETTLE_MS after the last camera change', () => {
    const { quality, advance, requests, pending } = setup();
    expect(SETTLE_MS).toBeLessThanOrEqual(200);
    const kinds: boolean[] = [];
    for (let i = 0; i < 10; i++) {
      quality.cameraChanged();
      kinds.push(quality.frame(false));
      advance(16);
    }
    expect(kinds.every((moving) => moving)).toBe(true);
    expect(requests()).toBe(0); // still moving: no still frame asked for yet
    advance(SETTLE_MS - 16 - 1);
    expect(requests()).toBe(0);
    advance(1);
    expect(requests()).toBe(1); // exactly SETTLE_MS after the last moving frame
    expect(quality.frame(false)).toBe(false); // ...and that frame is still
    expect(pending()).toBe(0);
    advance(1000);
    expect(requests()).toBe(1); // nothing more until something changes
  });

  it('a pause while the mouse button is still held settles to a still frame', () => {
    const { quality, advance, requests } = setup();
    quality.cameraChanged();
    expect(quality.frame(false)).toBe(true);
    advance(SETTLE_MS); // the pointer rests mid-drag
    expect(requests()).toBe(1);
    expect(quality.frame(false)).toBe(false);
    quality.cameraChanged(); // and moves on
    expect(quality.frame(false)).toBe(true);
  });

  it('redraws without a camera change (hover, selection, edits, tool previews) are still frames', () => {
    const { quality, advance, requests } = setup();
    for (let i = 0; i < 5; i++) {
      expect(quality.frame(false)).toBe(false);
      advance(16);
    }
    expect(requests()).toBe(0);
    expect(quality.settling).toBe(false);
  });

  it('a camera animation counts as moving until it ends, then settles', () => {
    const { quality, advance, requests } = setup();
    quality.cameraChanged();
    expect(quality.frame(true)).toBe(true);
    for (let i = 0; i < 20; i++) {
      advance(16);
      expect(quality.frame(true)).toBe(true); // animating, no new input
    }
    expect(requests()).toBe(0);
    advance(16);
    expect(quality.frame(false)).toBe(false); // the animation's last frame lands
    expect(quality.settling).toBe(true); // the moving frame before it asked for a still one
    advance(SETTLE_MS);
    expect(requests()).toBe(1);
  });

  it('dispose cancels a pending still frame', () => {
    const { quality, advance, requests } = setup();
    quality.cameraChanged();
    quality.frame(false);
    quality.dispose();
    advance(1000);
    expect(requests()).toBe(0);
  });
});
