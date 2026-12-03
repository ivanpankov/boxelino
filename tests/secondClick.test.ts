import { describe, expect, it, vi } from 'vitest';
import { onSecondClick } from '../src/ui/panels/secondClick';

/** A click event as the browser counts it: `detail` is 1 for a first click, 2 for a double. */
function click(detail: number, type = 'click') {
  const event = Object.assign(new Event(type, { cancelable: true }), { detail });
  const stopped = vi.spyOn(event, 'stopPropagation');
  return { event, stopped };
}

describe('the second half of a double-click', () => {
  it('runs the action once and keeps what is under the pointer from reacting', () => {
    const root = new EventTarget();
    const action = vi.fn();
    onSecondClick(root, action);
    const second = click(2);
    root.dispatchEvent(second.event);
    expect(action).toHaveBeenCalledTimes(1);
    expect(second.event.defaultPrevented).toBe(true);
    expect(second.stopped).toHaveBeenCalled();

    const dbl = click(2, 'dblclick');
    root.dispatchEvent(dbl.event);
    expect(dbl.stopped).toHaveBeenCalled();

    const later = click(2);
    root.dispatchEvent(later.event);
    expect(action).toHaveBeenCalledTimes(1);
    expect(later.event.defaultPrevented).toBe(false);
  });

  it('lets any other next click through, and is then done', () => {
    const root = new EventTarget();
    const action = vi.fn();
    onSecondClick(root, action);
    const elsewhere = click(1);
    root.dispatchEvent(elsewhere.event);
    expect(elsewhere.event.defaultPrevented).toBe(false);
    expect(elsewhere.stopped).not.toHaveBeenCalled();
    root.dispatchEvent(click(2).event); // the double of that other click
    expect(action).not.toHaveBeenCalled();
  });

  it('keeps only the latest first click', () => {
    const root = new EventTarget();
    const first = vi.fn();
    const latest = vi.fn();
    onSecondClick(root, first);
    onSecondClick(root, latest);
    root.dispatchEvent(click(2).event);
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
