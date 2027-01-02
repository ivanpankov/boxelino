import type { AgentHost } from '../src/agent/ModelApi';
import { DEFAULT_PREFERENCES } from '../src/app/Preferences';
import { Box3, Mesh, Vector3, type BufferAttribute } from 'three';
import { EntitySet } from '../src/app/EntitySet';
import { enrichPointer } from '../src/app/enrichPointer';
import { History } from '../src/commands/History';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { thresholdsFor } from '../src/input/thresholds';
import type { ModifierState, ToolPointerEvent } from '../src/input/types';
import { CameraController, type ViewPreset } from '../src/render/CameraController';
import { InferenceEngine } from '../src/render/InferenceEngine';
import { ModelRenderer } from '../src/render/ModelRenderer';
import type { Anchor, Overlay } from '../src/render/Overlay';
import type { SpaceRole } from '../src/render/theme';
import { Picker } from '../src/render/Picker';
import { PaintState } from '../src/app/PaintState';
import { UnitSettings } from '../src/units/UnitSettings';
import type { Tool, ToolContext } from '../src/tools/Tool';
import type { DesktopHost } from '../src/io/platform/DesktopHost';
import type { NativeItem, NativeSubmenu } from '../src/ui/nativeMenu';
import type { FileRef } from '../src/io/platform/Platform';
import { type MenuHost, type Toggle, buildMenus } from '../src/app/menus';
import { Keymap, commandsFor } from '../src/input/Keymap';
import { createTools } from '../src/tools/catalog';

export const P = (x: number, y: number, z = 0) => new Vector3(x, y, z);

export const NO_MODIFIERS: ModifierState = {
  copy: false,
  fromCenter: false,
  uniform: false,
  lockInference: false,
  noSnap: false,
  selectAdd: false,
  selectToggle: false,
  selectSubtract: false,
  hide: false,
  soften: false,
  unsoften: false,
  sample: false,
  fill: false,
  replace: false,
  flip: false,
};
export const CTRL: Partial<ModifierState> = { copy: true, fromCenter: true, selectAdd: true, soften: true, fill: true };
export const SHIFT: Partial<ModifierState> = {
  uniform: true,
  lockInference: true,
  selectToggle: true,
  hide: true,
  replace: true,
  flip: true,
};
export const ALT: Partial<ModifierState> = { sample: true, noSnap: true };

/** Records what a tool draws on the overlay, without needing a DOM. */
export class FakeOverlay {
  marker: unknown = null;
  band: [Vector3, Vector3] | null = null;
  bandRole: SpaceRole = 'ink';
  guides: unknown[] = [];
  marquee: { rect: unknown; crossing: boolean } | null = null;
  preview: { points: Vector3[]; closed: boolean; role: SpaceRole } | null = null;
  segments: [Vector3, Vector3][] | null = null;
  segmentsRole: SpaceRole = 'ink';
  protractor: { center: Vector3; normal: Vector3; radius: number } | null = null;
  space: unknown = null;
  setSpace(m: unknown) {
    this.space = m;
  }
  grips: Vector3[] = [];
  activeGrip: Vector3 | null = null;
  setMarker(m: unknown) {
    this.marker = m;
  }
  anchor: Anchor | null = null;
  setAnchor(a: Anchor | null) {
    this.anchor = a ? { ...a, point: a.point.clone() } : null;
  }
  setRubberBand(a: Vector3 | null, b?: Vector3, role: SpaceRole = 'ink') {
    this.band = a && b ? [a.clone(), b.clone()] : null;
    this.bandRole = role;
  }
  setGuides(g: unknown[]) {
    this.guides = g;
  }
  setPreview(points: readonly Vector3[], closed: boolean, role: SpaceRole = 'ink') {
    this.preview = points.length ? { points: points.map((p) => p.clone()), closed, role } : null;
  }
  setSegments(segments: readonly (readonly [Vector3, Vector3])[], role: SpaceRole = 'ink') {
    this.segmentsRole = role;
    this.segments = segments.map(([a, b]) => [a.clone(), b.clone()]);
  }
  setProtractor(center: Vector3 | null, normal = P(0, 0, 1), radius = 1000) {
    this.protractor = center ? { center: center.clone(), normal: normal.clone(), radius } : null;
  }
  setGrips(points: readonly Vector3[], active: Vector3 | null = null) {
    this.grips = points.map((p) => p.clone());
    this.activeGrip = active && points.length ? active.clone() : null;
  }
  tooltip: string | null = null;
  setTooltip(text: string | null) {
    this.tooltip = text;
  }
  setMarquee(rect: unknown, crossing = false) {
    this.marquee = rect ? { rect, crossing } : null;
  }
  clear() {
    this.marker = null;
    this.anchor = null;
    this.band = null;
    this.marquee = null;
    this.preview = null;
    this.segments = null;
    this.tooltip = null;
    this.protractor = null;
    this.grips = [];
    this.activeGrip = null;
  }
}

/** A real document, camera, renderer and picker; only the DOM overlay is faked. */
export class World {
  readonly model = new Model();
  readonly history = new History(this.model);
  readonly selection = new EntitySet();
  readonly hover = new EntitySet();
  readonly camera = new CameraController();
  readonly overlay = new FakeOverlay();
  readonly units = new UnitSettings();
  /** Clock for the hover timers, in ms. Advance it to simulate resting on a point. */
  now = 1000;
  readonly renderer: ModelRenderer;
  readonly picker: Picker;
  readonly inference: InferenceEngine;
  readonly ctx: ToolContext;
  readonly paint = new PaintState();
  tool: Tool | null = null;
  /** Questions tools asked through `ctx.confirm`; answered Yes unless `autoConfirm` is off. */
  readonly confirmations: string[] = [];
  autoConfirm = true;

  constructor(view: ViewPreset = 'top', size = 1000) {
    this.camera.setViewport(900, 700);
    this.camera.setView(view, false);
    // A fixed region so pixel positions are stable across tests.
    this.camera.zoomExtents(new Box3(P(-size, -size, 0), P(size * 3, size * 3, size)), false);
    this.renderer = new ModelRenderer(this.model, this.selection, this.hover, () => {});
    this.picker = new Picker(this.model, this.renderer, this.camera);
    this.inference = new InferenceEngine(this.camera, this.picker, this.model);
    this.model.onChange(() => this.selection.prune(this.model.root));
    this.ctx = {
      model: this.model,
      history: this.history,
      selection: this.selection,
      hover: this.hover,
      camera: this.camera,
      picker: this.picker,
      inference: this.inference,
      overlay: this.overlay as unknown as Overlay,
      preview: this.renderer.preview,
      units: this.units,
      requestRender: () => {},
      paint: this.paint,
      confirm: (message, onAccept) => {
        this.confirmations.push(message);
        if (this.autoConfirm) onAccept();
      },
    };
  }

  use(tool: Tool): void {
    this.tool?.deactivate();
    this.tool = tool;
    tool.activate(this.ctx);
  }

  /** Draws a line straight into the model, as the Line tool would. */
  draw(...pts: Vector3[]): void {
    this.history.run('Line', (e) => {
      for (let i = 0; i + 1 < pts.length; i++) addEdge(e, pts[i]!, pts[i + 1]!);
    });
  }

  /** Screen position (CSS px) of a world point. */
  px(p: Vector3): { x: number; y: number } {
    const { width, height } = this.camera.viewportSize;
    this.camera.camera.updateMatrixWorld();
    const ndc = p.clone().project(this.camera.camera);
    return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
  }

  /** Sends a pointer event for the active tool, enriched like the app does. */
  send(
    type: ToolPointerEvent['type'],
    at: Vector3 | { x: number; y: number },
    over: Partial<Omit<ToolPointerEvent, 'modifiers'>> & { modifiers?: Partial<ModifierState> } = {},
  ): void {
    const tool = this.tool!;
    const { x, y } = at instanceof Vector3 ? this.px(at) : at;
    const { modifiers, ...rest } = over;
    const raw: ToolPointerEvent = {
      type,
      x,
      y,
      pointerType: 'mouse',
      pressed: type === 'down',
      dragged: false,
      clickCount: type === 'down' ? 1 : 0,
      modifiers: { ...NO_MODIFIERS, ...modifiers },
      thresholds: thresholdsFor('mouse'),
      time: this.now,
      pick: null,
      inference: null,
      ...rest,
    };
    const e = enrichPointer(tool, raw, this.picker, this.inference);
    if (tool.pickFilter) this.overlay.setMarker(e.inference); // as the app does
    if (type === 'down') tool.onPointerDown(e);
    else if (type === 'move') tool.onPointerMove(e);
    else if (type === 'up') tool.onPointerUp(e);
    else tool.onDoubleClick?.(e);
  }

  advance(ms: number): void {
    this.now += ms;
  }

  hoverAt(at: Vector3 | { x: number; y: number }, mods?: Partial<ModifierState>): void {
    this.send('move', at, { modifiers: mods });
  }

  /** A click: down then up at the same place. */
  click(at: Vector3 | { x: number; y: number }, over: Parameters<World['send']>[2] = {}): void {
    this.send('down', at, over);
    this.send('up', at, { ...over, pressed: false, clickCount: 0 });
  }

  /** A press, a drag through the given points and a release at the last one. */
  drag(path: (Vector3 | { x: number; y: number })[], mods?: Partial<ModifierState>): void {
    const [first, ...rest] = path;
    this.send('down', first!, { modifiers: mods });
    for (const p of rest) this.send('move', p, { pressed: true, dragged: true, modifiers: mods });
    this.send('up', rest.at(-1) ?? first!, { pressed: false, dragged: rest.length > 0, modifiers: mods });
  }

  get faces() {
    return [...this.model.root.faces.values()];
  }
  get edges() {
    return [...this.model.root.edges.values()];
  }
}

/**
 * An agent host with no window: a bare model and history, the default preferences, display unit
 * metres, and no view.
 */
export function headlessHost(
  model = new Model(),
  history = new History(model),
  textures: AgentHost['textures'] = async () => [],
): AgentHost & { history: History; selection: EntitySet } {
  const selection = new EntitySet();
  return {
    model,
    history,
    recorder: history,
    selection,
    preferences: { ...DEFAULT_PREFERENCES },
    units: new UnitSettings(),
    enterContext: (id) => model.enter(id),
    leaveContext: () => model.leave(),
    textures,
  };
}

/**
 * A desktop shell in memory, for `DesktopPlatform`: a file system with an app-data folder, scripted
 * dialog answers, a held close request, and the recorded title.
 */
export class FakeDesktopHost implements DesktopHost {
  static readonly APP_DATA = '/home/me/.local/share/com.boxelino.desktop';
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Set<string>();
  readonly titles: string[] = [];
  /** Every dialog shown, in order. */
  readonly dialogs: ('open' | 'save' | 'ask')[] = [];
  /** Paths whose writes fail (read-only, or outside what the shell allows). */
  readonly readOnly = new Set<string>();
  /** True once a close request was let through. */
  closed = false;
  macos = false;
  /** Every native menu bar set, in order. */
  readonly menus: NativeSubmenu[][] = [];
  private menuClick: ((id: string) => void) | null = null;
  private openAnswers: (string | null)[] = [];
  private saveAnswers: (string | null)[] = [];
  private askAnswers: boolean[] = [];
  private mayClose: (() => Promise<boolean>) | null = null;
  private opened: string[] = [];
  private openedHandlers: (() => void)[] = [];

  /** The next Open dialogs answer these paths, in order; null cancels. */
  willOpen(...paths: (string | null)[]): void {
    this.openAnswers.push(...paths);
  }
  willSave(...paths: (string | null)[]): void {
    this.saveAnswers.push(...paths);
  }
  willAsk(...answers: boolean[]): void {
    this.askAnswers.push(...answers);
  }
  text(path: string): string {
    return new TextDecoder().decode(this.files.get(path)!);
  }
  put(path: string, text: string): void {
    this.files.set(path, new TextEncoder().encode(text));
  }
  /** The person clicks the window's close button. Resolves to whether the window closed. */
  async requestClose(): Promise<boolean> {
    const may = this.mayClose ? await this.mayClose() : true;
    if (may) this.closed = true;
    return may;
  }
  /** The operating system hands the running app these files (a second launch or a double-click). */
  handOver(...paths: string[]): void {
    this.opened.push(...paths);
    for (const h of this.openedHandlers) h();
  }
  /** Files queued before the front end asked (the start-up argument). */
  queueAtStart(...paths: string[]): void {
    this.opened.push(...paths);
  }

  async appDataDir(): Promise<string> {
    return FakeDesktopHost.APP_DATA;
  }
  async join(...parts: string[]): Promise<string> {
    return parts.join('/').replace(/\/+/g, '/');
  }
  async pickOpen(): Promise<string | null> {
    this.dialogs.push('open');
    return this.openAnswers.shift() ?? null;
  }
  async pickSave(): Promise<string | null> {
    this.dialogs.push('save');
    return this.saveAnswers.shift() ?? null;
  }
  async ask(): Promise<boolean> {
    this.dialogs.push('ask');
    return this.askAnswers.shift() ?? false;
  }
  async readFile(path: string): Promise<Uint8Array> {
    const bytes = this.files.get(path);
    if (!bytes) throw new Error(`not found: ${path}`);
    return bytes.slice();
  }
  async writeFile(path: string, bytes: Uint8Array): Promise<void> {
    if (this.readOnly.has(path)) throw new Error(`not allowed: ${path}`);
    const parent = path.slice(0, path.lastIndexOf('/'));
    if (parent.startsWith(FakeDesktopHost.APP_DATA) && !this.dirs.has(parent)) throw new Error(`no folder: ${parent}`);
    this.files.set(path, bytes.slice());
  }
  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.dirs.has(path);
  }
  async rename(from: string, to: string): Promise<void> {
    const bytes = this.files.get(from);
    if (!bytes) throw new Error(`not found: ${from}`);
    this.files.delete(from);
    this.files.set(to, bytes);
  }
  async remove(path: string): Promise<void> {
    if (!this.files.delete(path)) throw new Error(`not found: ${path}`);
  }
  async mkdir(path: string): Promise<void> {
    for (let p = path; p.length > 1; p = p.slice(0, p.lastIndexOf('/'))) this.dirs.add(p);
  }
  async readDir(path: string): Promise<string[]> {
    const prefix = `${path}/`;
    return [...this.files.keys()]
      .filter((f) => f.startsWith(prefix) && !f.slice(prefix.length).includes('/'))
      .map((f) => f.slice(prefix.length));
  }
  setTitle(title: string): void {
    this.titles.push(title);
  }
  /** Every theme choice the window was told, in order. */
  readonly themes: string[] = [];
  async setTheme(source: string): Promise<void> {
    this.themes.push(source);
  }
  async setMenu(submenus: NativeSubmenu[], onClick: (id: string) => void): Promise<void> {
    this.menus.push(submenus);
    this.menuClick = onClick;
  }
  /** The current native menu's item `text` under `menu`, in one of its submenus too. */
  menuItem(menu: string, text: string): Extract<NativeItem, { id: string }> | undefined {
    const items = this.menus.at(-1)?.find((s) => s.text === menu)?.items ?? [];
    return items
      .flatMap((i): NativeItem[] => (i.kind === 'submenu' ? i.items : [i]))
      .find((i): i is Extract<NativeItem, { id: string }> => 'id' in i && i.text === text);
  }
  /** The current native menu's submenu `text` under `menu`. */
  submenu(menu: string, text: string): Extract<NativeItem, { kind: 'submenu' }> | undefined {
    const items = this.menus.at(-1)?.find((s) => s.text === menu)?.items ?? [];
    return items.find((i): i is Extract<NativeItem, { kind: 'submenu' }> => i.kind === 'submenu' && i.text === text);
  }
  /** The person clicks that item in the native menu bar. */
  click(menu: string, text: string): void {
    this.menuClick!(this.menuItem(menu, text)!.id);
  }
  onCloseRequested(mayClose: () => Promise<boolean>): void {
    this.mayClose = mayClose;
  }
  async takeOpenedFiles(): Promise<string[]> {
    return this.opened.splice(0);
  }
  onFileOpened(handler: () => void): void {
    this.openedHandlers.push(handler);
  }
}

/** The app's real menus (`buildMenus`, as `App` builds them) over a recording host. */
export function menuWorld() {
  const groups = createTools();
  const { basics, draw, modify, construct, annotate, materials, navigation } = groups;
  const keymap = new Keymap(
    commandsFor([...basics, ...draw, ...modify, ...construct, ...annotate, ...materials, ...navigation]),
  );
  const ran: string[] = [];
  const state = {
    tool: 'select' as string | undefined,
    canUndo: false,
    selection: false,
    recent: [] as FileRef[],
    on: new Set<string>(['grid', 'guides']),
  };
  const toggle = (name: string): Toggle => ({
    on: () => state.on.has(name),
    flip: () => {
      ran.push(`flip ${name}`);
      if (!state.on.delete(name)) state.on.add(name);
    },
  });
  const record = (name: string) => () => void ran.push(name);
  const host: MenuHost = {
    keymap,
    activeTool: () => state.tool,
    activateTool: (id) => {
      ran.push(`tool ${id}`);
      state.tool = id;
    },
    toolGroups: [basics, draw, modify, construct, annotate, materials],
    newDocument: record('new'),
    openDocument: record('open'),
    recentFiles: async () => state.recent,
    openRecent: (ref) => void ran.push(`recent ${ref.id}`),
    saveDocument: record('save'),
    saveDocumentAs: record('saveAs'),
    importFile: record('import'),
    exportModel: record('export'),
    canUndo: () => state.canUndo,
    canRedo: () => false,
    undo: record('undo'),
    redo: record('redo'),
    hasSelection: () => state.selection,
    hasNodes: () => false,
    hasInstances: () => false,
    deleteSelection: record('delete'),
    selectAll: record('selectAll'),
    makeGroup: record('makeGroup'),
    makeComponent: record('makeComponent'),
    explodeSelection: record('explode'),
    makeUnique: record('makeUnique'),
    hasGuides: () => false,
    deleteGuides: record('deleteGuides'),
    canActivateSection: () => false,
    hasActiveSection: () => false,
    setSectionActive: (a) => void ran.push(`section ${a}`),
    editShortcuts: record('editShortcuts'),
    editPreferences: record('editPreferences'),
    customizeToolbar: record('customizeToolbar'),
    view: toggle,
    sectionPlanes: toggle('sectionPlanes'),
    panels: ['Entity Info', 'Outliner', 'Materials', 'Tags', 'Styles', 'Shadows'].map((label) => ({
      label,
      toggle: toggle(label),
    })),
    shadows: toggle('shadows'),
    assistant: toggle('assistant'),
    modifierBar: toggle('modifierBar'),
    zoomExtents: record('zoomExtents'),
    openGuide: record('openGuide'),
    showShortcuts: record('showShortcuts'),
    showAbout: record('showAbout'),
  };
  return { host, menus: buildMenus(host), keymap, ran, state };
}

/** The colour (RGBA, before the material's own colour) a face side is drawn with, read from the geometry the renderer draws. */
export function colorsOf(w: World, side: 'front' | 'back', faceId: number): number[] {
  // The double-sided face mesh binds both sides' colour buffers; they cover every vertex of the chunk.
  const mesh = w.renderer.object.children[0]!.children.find(
    (o) => o instanceof Mesh && o.userData.kind === 'faces',
  ) as Mesh;
  const tri = [...Array(w.renderer.faceMeshes[0]!.geometry.index!.count / 3).keys()].find(
    (i) => w.renderer.faceIdOfTriangle(i) === faceId,
  )!;
  const colors = mesh.geometry.getAttribute(side === 'front' ? 'colorFront' : 'colorBack') as BufferAttribute;
  const v = w.renderer.faceMeshes[0]!.geometry.index!.getX(tri * 3); // the triangle's first corner
  return [colors.getX(v), colors.getY(v), colors.getZ(v), colors.getW(v)];
}
