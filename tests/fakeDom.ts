/**
 * Just enough of `document` to build the real `Overlay` in Node: elements that hold what they are
 * given, and canvases whose 2D context records the colours painted, in order.
 */
export interface FakeCanvas {
  width: number;
  height: number;
  painted: string[];
  getContext(): unknown;
}

export function fakeCanvas(): FakeCanvas {
  const painted: string[] = [];
  const state = { fillStyle: '', strokeStyle: '', lineWidth: 0, lineJoin: '', lineCap: '' };
  const context = new Proxy(state, {
    get(target, key) {
      if (key === 'fill') return () => void painted.push(target.fillStyle);
      if (key === 'stroke') return () => void painted.push(target.strokeStyle);
      if (key in target) return target[key as keyof typeof target];
      return () => {};
    },
  });
  return { width: 0, height: 0, painted, getContext: () => context };
}

export function fakeDocument() {
  const element = () => ({
    className: '',
    textContent: '',
    hidden: false,
    style: {} as Record<string, string>,
    classList: { toggle: () => {} },
  });
  return { createElement: (tag: string) => (tag === 'canvas' ? fakeCanvas() : element()) };
}
