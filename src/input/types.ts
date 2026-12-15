/**
 * Device-independent input vocabulary. Tools only ever see these types, never DOM events, key codes
 * or modifier flags.
 */

import type { InferenceResult } from '../render/InferenceEngine';
import type { PickResult } from '../render/Picker';
import type { CommandId } from './Keymap';

export type PointerKind = 'mouse' | 'pen' | 'touch';

/** Semantic modifier flags. v1 sets them from the keyboard; v2 can set them from on-screen buttons. */
export interface ModifierState {
  copy: boolean;
  fromCenter: boolean;
  uniform: boolean;
  lockInference: boolean;
  /** Place points freely, with no snapping: while Alt is held. */
  noSnap: boolean;
  selectAdd: boolean;
  selectToggle: boolean;
  selectSubtract: boolean;
  /** Eraser: hide, soften and unsoften edges instead of deleting them. */
  hide: boolean;
  soften: boolean;
  unsoften: boolean;
  /** Paint Bucket: pick up the clicked material (Alt), fill connected faces (Ctrl), replace a material (Shift). */
  sample: boolean;
  fill: boolean;
  replace: boolean;
  /** Align: give the other parallel orientation, with the face turned the opposite way. */
  flip: boolean;
}

export interface InputThresholds {
  /** Screen-space pick radius for edges and vertices, in CSS px. */
  pickRadius: number;
  /** Movement needed before a press counts as a drag, in CSS px. */
  dragStart: number;
  doubleClickMs: number;
  doubleClickDist: number;
}

export interface ToolPointerEvent {
  type: 'down' | 'move' | 'up' | 'doubleClick';
  /** CSS px relative to the viewport's top-left corner. */
  x: number;
  y: number;
  pointerType: PointerKind;
  /** True while the primary button is held. */
  pressed: boolean;
  /** True once the pointer has moved further than `thresholds.dragStart` since it went down. */
  dragged: boolean;
  clickCount: number;
  /** `performance.now()` when the event was produced. Drives the hover timers. */
  time: number;
  /** True for events the app re-sends (hover timer, lock change) rather than real pointer input. */
  replay?: boolean;
  modifiers: Readonly<ModifierState>;
  thresholds: Readonly<InputThresholds>;
  /** Attached by the app for tools that declare a `pickFilter` / `inferenceContext`. */
  pick: PickResult | null;
  inference: InferenceResult | null;
}

export type ToolAction =
  | { type: 'lockAxis'; axis: 'x' | 'y' | 'z' | 'parallel' }
  | { type: 'lockInference' }
  | { type: 'toggleCopy' }
  | { type: 'toggleFromCenter' }
  | { type: 'toggleUniform' }
  | { type: 'cancel' }
  /** Drop the operation in progress and nothing else: a second finger interrupted a drag. */
  | { type: 'abandon' }
  | { type: 'finish' }
  | { type: 'repeatLast' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'delete' }
  | { type: 'selectAll' }
  | { type: 'newDocument' }
  | { type: 'openDocument' }
  | { type: 'saveDocument' }
  | { type: 'saveDocumentAs' };

export type VcbKey = { type: 'char'; char: string } | { type: 'backspace' } | { type: 'enter' } | { type: 'clear' };

export type ViewMode = 'orbit' | 'pan' | 'zoom';

/** One step of an orbit or pan drag. `start*` is where the drag began, in CSS px. */
export interface ViewDragIntent {
  dx: number;
  dy: number;
  startX: number;
  startY: number;
  /** True for the first step of a gesture. */
  begin: boolean;
}

/** `factor > 1` zooms in. `x`/`y` is the point to zoom towards, in CSS px. */
export interface ViewZoomIntent {
  factor: number;
  x: number;
  y: number;
}

/** A two-finger twist: turn the view about the vertical axis, around the point the gesture grabbed. */
export interface ViewTwistIntent {
  /** Radians, clockwise on screen. */
  angle: number;
}

export interface InputHandler {
  orbit(i: ViewDragIntent): void;
  pan(i: ViewDragIntent): void;
  zoom(i: ViewZoomIntent): void;
  twist(i: ViewTwistIntent): void;
  endViewGesture(): void;
  pointer(e: ToolPointerEvent): void;
  /** No finger aims at the view any more (lifted, or a second finger came): take the snap marker off. */
  aimEnded(): void;
  /** A finger rested on (x, y), in CSS px, in a tool with a context menu: open it there. */
  contextMenu(x: number, y: number): void;
  action(a: ToolAction): void;
  /** A key the keymap maps to a command (a tool or an action). Goes to the app only. */
  command(id: CommandId): void;
  vcb(k: VcbKey): void;
  /** True while the measurements box holds typed text. Letters then go to it instead of being shortcuts. */
  vcbActive(): boolean;
}
