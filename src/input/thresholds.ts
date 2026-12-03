import type { InputThresholds, PointerKind } from './types';

const THRESHOLDS: Record<PointerKind, InputThresholds> = {
  mouse: { pickRadius: 6, dragStart: 4, doubleClickMs: 400, doubleClickDist: 5 },
  pen: { pickRadius: 12, dragStart: 6, doubleClickMs: 450, doubleClickDist: 10 },
  touch: { pickRadius: 20, dragStart: 10, doubleClickMs: 500, doubleClickDist: 24 },
};

export function pointerKind(pointerType: string): PointerKind {
  return pointerType === 'pen' || pointerType === 'touch' ? pointerType : 'mouse';
}

export function thresholdsFor(pointerType: string): InputThresholds {
  return THRESHOLDS[pointerKind(pointerType)];
}
