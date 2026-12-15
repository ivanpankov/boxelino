import type { EntitySet } from '../app/EntitySet';
import type { PaintState } from '../app/PaintState';
import type { History } from '../commands/History';
import type { Model } from '../core/Model';
import type { TouchStyle } from '../input/TouchGestures';
import type { TouchToggle } from '../input/touchToggles';
import type { ToolAction, ToolPointerEvent, ViewMode } from '../input/types';
import type { CameraController } from '../render/CameraController';
import type { EditPreview } from '../render/EditPreview';
import type { InferenceContext, InferenceEngine } from '../render/InferenceEngine';
import type { Overlay } from '../render/Overlay';
import type { PickFilter, Picker } from '../render/Picker';
import type { UnitSettings } from '../units/UnitSettings';

export type { EditPreview, PreviewSpec } from '../render/EditPreview';

export interface ToolContext {
  model: Model;
  history: History;
  selection: EntitySet;
  /** Hover highlight: what the pointer is over, or what is about to be erased. */
  hover: EntitySet;
  camera: CameraController;
  picker: Picker;
  inference: InferenceEngine;
  overlay: Overlay;
  /** Draws an edit's geometry in its previewed place while the tool previews it. */
  preview: EditPreview;
  /** Display unit, for formatting live values and parsing typed ones. */
  units: UnitSettings;
  requestRender(): void;
  /** The material the Paint Bucket paints with, shared with the Materials panel. */
  paint: PaintState;
  /** Asks a yes/no question; `onAccept` runs only on Yes. Keeps tools free of the DOM. */
  confirm(message: string, onAccept: () => void): void;
  /** Default segment counts from the Preferences dialog. Absent: the built-in defaults. */
  preferences?: ToolPreferences;
}

/** What the Preferences dialog sets for the drawing tools. */
export interface ToolPreferences {
  circleSegments: number;
  polygonSides: number;
  arcSegments: number;
}

/**
 * A tool (docs/architecture.md). Tools never read DOM events, keys or modifier flags: they get
 * pointer events (with modifiers and thresholds attached) and device-independent actions.
 */
export interface Tool {
  id: string;
  label: string;
  /** Lower-case key that activates the tool. */
  shortcut?: string;
  cursor: string;
  /** Set on camera tools: what a left-button drag does while the tool is active. */
  navigation?: ViewMode;
  /**
   * How a finger works with this tool. Left out, it aims: the touching finger hovers and lifting it
   * clicks. `drag` makes it a press–drag–release, for tools whose gesture is a drag across the model.
   */
  touchStyle?: TouchStyle;
  /**
   * Whether a finger resting on the view opens a context menu for what is under it. The app builds
   * the menu; the flag only says the tool wants one (a drawing tool's rest is not a request).
   */
  contextMenu?: boolean;
  /**
   * The toggles the on-screen modifier bar shows with this tool (copy, locks, modes), each one a
   * modifier flag or an action the tool reads. A keyboard sets them with held keys.
   */
  touchToggles?: readonly TouchToggle[];
  /** Whether a toggle the tool keeps itself (one set by an action) is on, for the bar's button. */
  toggleState?(id: string): boolean;
  /** What the app should pick under the pointer for this tool. Omit for tools that need no picking. */
  pickFilter?: PickFilter;
  /** Return a context to get inference (snapping) results on pointer events; null for none. */
  inferenceContext?(): InferenceContext | null;
  /** Icon markup (inner SVG elements, 24 × 24 viewBox, stroke = currentColor). */
  icon: string;

  activate(ctx: ToolContext): void;
  deactivate(): void;
  onPointerDown(e: ToolPointerEvent): void;
  onPointerMove(e: ToolPointerEvent): void;
  onPointerUp(e: ToolPointerEvent): void;
  onDoubleClick?(e: ToolPointerEvent): void;
  /** Return true when the action was handled. */
  onAction?(a: ToolAction): boolean;
  /** Return true when the typed value was accepted. */
  onVcbInput?(text: string): boolean;
  /** Esc: abandon the operation in progress. */
  cancel(): void;
  /**
   * Drops the operation in progress and nothing else: never the selection or the edit context.
   * Used when something other than the person interrupts the tool (an assistant edit). Tools
   * whose Esc does only that can leave it out, and `cancel` is used.
   */
  abandon?(): void;
  /** Instruction text for the status bar. */
  statusText(): string;
  /** Label of the measurements box while this tool is active. */
  vcbLabel(): string;
  /** Live value to show in the measurements box while nothing is typed, in the display unit. */
  vcbValue?(): string;
}
