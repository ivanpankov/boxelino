import type { BridgeClient, BridgeStatus } from '../agent/bridgeClient';
import type { AgentHost, Recorder } from '../agent/ModelApi';
import type { Streamer } from '../agent/streaming';
import { History } from '../commands/History';
import type { Entities } from '../core/Entities';
import { Model } from '../core/Model';
import { checkMove, moveNode, type MoveResult } from '../core/ops/moveNode';
import { connectedGeometry, selectAllIds } from '../core/ops/query';
import { InputManager } from '../input/InputManager';
import { type CommandId, Keymap, commandsFor } from '../input/Keymap';
import type { InputHandler, ToolAction, ToolPointerEvent } from '../input/types';
import { ORBIT_SPEED } from '../render/CameraController';
import { InferenceEngine, TRACK_DWELL_MS } from '../render/InferenceEngine';
import { ModelRenderer } from '../render/ModelRenderer';
import { Picker } from '../render/Picker';
import { Viewport } from '../render/Viewport';
import { thresholdsFor } from '../input/thresholds';
import { ContextMenu } from '../ui/ContextMenu';
import { PanelSheet } from '../ui/PanelSheet';
import { PenSetting } from './PenSetting';
import { Loupe } from '../ui/Loupe';
import { createTools, type PaletteGroup, paletteGroups } from '../tools/catalog';
import { AssistantSettings } from './AssistantSettings';
import { UpdateSettings } from './UpdateSettings';
import { Updates } from './Updates';
import { PaintState } from './PaintState';
import { deselect } from './deselect';
import { createImageCodec } from '../render/imageCodec';
import { materialsHost } from './materialsHost';
import { type NameClash, SavedTextures } from './SavedTextures';
import { loadStarterSet } from './starterSet';
import { groupOf } from '../core/textureGroups';
import { ModifierBarVisibility } from './ModifierBarVisibility';
import {
  componentIds,
  deletePlane,
  type EntityIds,
  eraseIds,
  explodeIds,
  groupIds,
  makeUniqueIds,
  type NodeRef,
  renamePlane,
  selectPlane,
  setPlaneActive,
  setPlaneShown,
} from './edits';
import type { Tool } from '../tools/Tool';
import { ToolManager } from '../tools/ToolManager';
import { createDockResize } from '../ui/DockResize';
import { MeasurementsBox } from '../ui/MeasurementsBox';
import { StatusBar } from '../ui/StatusBar';
import { Toolbar } from '../ui/Toolbar';
import { customizeToolbar } from '../ui/ToolbarDialog';
import { ToolbarLayout } from './ToolbarLayout';
import { choiceDialog, confirmDialog, messageDialog } from '../ui/Dialog';
import { AnnotationLabels } from '../ui/AnnotationLabels';
import { ATTACHMENT_FILTERS, IMPORT_FILTERS, MTL_FILTERS, baseName, extensionOf } from '../io/fileTypes';
import { toText } from '../io/platform/Platform';
import { progressDialog } from '../ui/ProgressDialog';
import { exportDialog } from '../ui/ExportDialog';
import { importImageDialog } from '../ui/ImageImportDialog';
import { textureChecklistDialog } from '../ui/TextureChecklistDialog';
import { getTexturesDialog } from '../ui/GetTexturesDialog';
import { createPackClient } from '../io/texturePacks';
import { Autosave } from './Autosave';
import { Document as FileDocument, FILTERS } from './Document';
import { type PhaseRecorder, read, write, type ViewState } from '../io/format';
import { MenuBar, type MenuDef } from '../ui/MenuBar';
import { type MenuHost, NATIVE_MENUS_CLASS, addUpdateMenuItem, buildMenus, usesNativeMenus } from './menus';
import { EntityInfoPanel } from '../ui/panels/EntityInfoPanel';
import { MaterialsPanel } from '../ui/panels/MaterialsPanel';
import { NewSelection } from '../ui/panels/NewSelection';
import { OutlineExpansion } from '../ui/panels/OutlineExpansion';
import { OutlinerPanel } from '../ui/panels/OutlinerPanel';
import type { Panel } from '../ui/panels/Panel';
import { TagsPanel } from '../ui/panels/TagsPanel';
import { StylesPanel } from '../ui/panels/StylesPanel';
import { ShadowsPanel } from '../ui/panels/ShadowsPanel';
import {
  type OutlineNode,
  buildOutline,
  selectedPaths,
  describeScenes,
  describeSelection,
  describeShortcuts,
  describeStyles,
  describeSun,
  describeTexture,
  describePreferences,
  emptyHint,
  aboutLines,
  aboutLinks,
  listTags,
  proposeShortcut,
} from '../ui/panels/viewModels';
import { aboutBox, shortcutSheet } from '../ui/HelpDialogs';
import { VERSION } from '../version';
import { shortcutEditor } from '../ui/ShortcutEditor';
import { preferencesDialog } from '../ui/PreferencesDialog';
import { createUpdateView } from '../ui/UpdateDialog';
import { AssistantPane } from '../ui/AssistantPane';
import { Preferences } from './Preferences';
import { Theme } from './Theme';
import { Motion } from './Motion';
import { UiScale } from './UiScale';
import { SceneController } from './Scenes';
import { SceneTabs } from '../ui/SceneTabs';
import { DEFAULT_SUN, type Sun, cloneSun } from '../render/sun';
import { DEFAULT_STYLE, STYLE_PRESETS, type Style } from '../render/Style';
import { Keypad } from '../ui/Keypad';
import { alreadySelected, contextTarget } from './contextTarget';
import { ModifierBar } from '../ui/ModifierBar';
import { ViewBar } from '../ui/ViewBar';
import { ViewCube } from '../ui/ViewCube';
import type { Platform } from '../io/platform/Platform';
import { UnitSettings } from '../units/UnitSettings';
import { EntitySet } from './EntitySet';
import { openGuide } from './guide';
import { enrichPointer } from './enrichPointer';

/** The parts of the app the in-browser benchmark uses. */
export interface BenchmarkHost {
  model: Model;
  viewport: Viewport;
  /** Opens file text as File → Open does (without the file dialog); `phases` receives each phase's time. */
  open(text: string, phases?: PhaseRecorder): void;
  /** True while the spatial index and picking BVHs are still being built in idle time after an open. */
  preparing(): boolean;
  /** Switches drawn edges on or off (a display style switch, not an undo step). */
  showEdges(on: boolean): void;
}

/** The status bar's text for each state of the Claude Code connection. */
const BRIDGE_STATUS_TEXT: Record<BridgeStatus, string> = {
  waiting: 'Waiting for Claude Code',
  connected: 'Claude Code connected',
  busy: 'Another Boxelino tab is connected to Claude Code',
  mismatch: "Claude Code's bridge is from a different version: reload this tab or restart the server (/mcp)",
};

/** Wires document, viewport, input, tools and UI together. */
export class App {
  private readonly model = new Model();
  private readonly history = new History(this.model);
  private readonly selection = new EntitySet();
  private readonly hover = new EntitySet();
  private readonly units: UnitSettings;
  /** Segment defaults, autosave interval and field of view. */
  private readonly preferences: Preferences;
  private readonly assistantSettings: AssistantSettings;
  /** Whether to look for a newer version at start-up (the desktop app that can update itself). */
  private readonly updateSettings: UpdateSettings;
  /** Updating the app; none where the platform has no way to (a browser). */
  private updates: Updates | null = null;
  /** True once the shell has said this install can update itself. */
  private canUpdate = false;
  /** Light or dark, for the interface and the viewport together. */
  private readonly theme: Theme;
  /** How large the interface is drawn. */
  private readonly uiScale: UiScale;
  private readonly paint = new PaintState();
  private readonly autosave: Autosave;
  private readonly doc: FileDocument;

  private readonly viewport: Viewport;
  private readonly loupe = new Loupe();
  /** The menu a long-press opens, in the view. */
  private readonly contextMenu: ContextMenu;
  /** The side dock, which a panel shown from a menu opens into. */
  private dockElement: HTMLElement | null = null;
  /** The dock as a sheet, where the primary pointer is coarse. */
  private panelSheet: PanelSheet | null = null;
  private readonly modelRenderer: ModelRenderer;
  private readonly picker: Picker;
  private readonly inference: InferenceEngine;
  private readonly input: InputManager;
  private readonly tools: ToolManager;
  private readonly toolbar: Toolbar;
  private readonly palette: PaletteGroup[];
  private readonly toolbarLayout: ToolbarLayout;
  private readonly viewBar: ViewBar;
  private readonly modifierBar: ModifierBar;
  private modifierBarVisibility!: ModifierBarVisibility;
  private readonly viewCube: ViewCube;
  private readonly statusBar: StatusBar;
  private readonly vcb = new MeasurementsBox();
  /** The Textures list: the panel shows it and the assistant reads it, so they are one. */
  private readonly textureList: SavedTextures;
  /** Every shortcut, remembered through the platform. */
  private readonly keymap: Keymap;

  private shownStatus = '';
  /** Tells a native menu bar that what it shows may have changed (a no-op in the browser). */
  private menuChanged: () => void = () => {};
  private assistant: AssistantPane | null = null;
  /** A turn of the assistant is running. */
  private assistantWorking = false;
  /** The connection to Claude Code's bridge while Preferences → Claude Code is on. */
  private bridge: BridgeClient | null = null;
  /** The port the bridge client was started for, or null while the switch is off. */
  private bridgePort: number | null = null;
  /** Bumped on every start or stop, so a slow lazy load cannot start a client that is no longer wanted. */
  private bridgeGeneration = 0;
  private shownVcbLabel: string | null = null;
  private shownLive: string | null = null;
  /** Last pointer event for an inference tool: replayed when a hover timer fires or a lock changes. */
  private lastPointer: ToolPointerEvent | null = null;
  private hoverTimer = 0;
  private readonly panels: Panel[] = [];
  /** Which Outliner items are open: kept for this document only. */
  private readonly outlineOpen = new OutlineExpansion();
  private readonly newSelection = new NewSelection();
  private outliner: OutlinerPanel | null = null;
  private panelFrame = 0;
  /** The sun and shadows: view state, saved in files and scenes, not in the undo history. */
  private sun: Sun = cloneSun(DEFAULT_SUN);
  private readonly scenes: SceneController;
  private readonly sceneTabs: SceneTabs;
  /** How to start, shown while the model is empty. */
  private readonly hint = document.createElement('div');

  /** `platform` is the web one in a browser and the desktop one inside Electron (`createPlatform`). */
  constructor(
    root: HTMLElement,
    private readonly platform: Platform,
  ) {
    this.units = UnitSettings.load(platform.prefs);
    this.textureList = new SavedTextures(platform.savedTextures, { starter: loadStarterSet });
    this.preferences = new Preferences(platform.prefs);
    this.assistantSettings = new AssistantSettings(platform.prefs);
    this.updateSettings = new UpdateSettings(platform.prefs);
    this.theme = new Theme(platform.prefs, {
      matchMedia: window.matchMedia?.bind(window),
      root: document.documentElement,
      host: platform,
    });
    this.uiScale = new UiScale(platform.prefs, document.documentElement);
    this.autosave = new Autosave(platform, {
      serialize: () => write(this.model, this.viewState()),
      name: () => this.doc.name,
      file: () => this.doc.file(),
      dirty: () => this.doc.dirty,
    });
    this.doc = new FileDocument(platform, this.history, {
      serialize: () => write(this.model, this.viewState()),
      load: (text) => this.loadText(text),
      reset: () => this.resetModel(),
      askSave: (name) =>
        choiceDialog(`Save changes to “${name}”?`, [
          { label: 'Save', value: 'save' as const, primary: true },
          { label: "Don't save", value: 'discard' as const },
          { label: 'Cancel', value: null },
        ]),
      showError: (message) => void messageDialog(message),
      downloaded: (name) => this.statusBar.flash(`Downloaded “${name}” (this browser cannot save in place)`),
      changed: (dirty) => {
        this.refreshPanels();
        if (!dirty) void this.autosave.clear(); // saved, new or opened: nothing unsaved to keep
      },
      // "Don't save" when the desktop window closes: no restore offer for it at the next start.
      discardedOnClose: () => this.autosave.clear(),
    });

    const viewportEl = document.createElement('main');
    viewportEl.className = 'viewport';
    this.viewport = new Viewport(viewportEl);
    const cam = this.viewport.camera;
    const motion = new Motion({ matchMedia: window.matchMedia?.bind(window) });
    const followMotion = () => cam.setReducedMotion(motion.reduced);
    motion.onChange(followMotion);
    followMotion();

    this.modelRenderer = new ModelRenderer(this.model, this.selection, this.hover, () => this.viewport.requestRender());
    this.viewport.scene.add(this.modelRenderer.object);
    this.viewport.onTheme((palette) => this.modelRenderer.setTheme(palette));
    const applyTheme = () => this.viewport.setTheme(this.theme.palette);
    this.theme.onChange(applyTheme);
    applyTheme();
    this.viewport.onResize = (w, h) => {
      this.modelRenderer.setResolution(w, h);
      this.viewport.requestRender();
    };
    viewportEl.appendChild(this.loupe.element);
    this.contextMenu = new ContextMenu(viewportEl);
    this.viewport.onDrawn = () => {
      if (this.loupe.shown) this.loupe.copy(this.viewport.canvas, this.viewport.pixelRatio);
    };
    const size = this.viewport.size;
    this.modelRenderer.setResolution(size.width, size.height);
    this.picker = new Picker(this.model, this.modelRenderer, cam);
    this.inference = new InferenceEngine(cam, this.picker, this.model);
    // Orbit and pan pivot on the face under the cursor when there is one, else the ground.
    cam.pivotResolver = (x, y) => this.picker.surfacePoint(x, y) ?? this.viewport.groundPoint(x, y);
    // No ground here: with the cursor just off a part, a step towards distant ground would jump past it.
    cam.zoomResolver = (x, y) => this.picker.surfacePoint(x, y);

    // Selection follows the model: ids of erased or undone entities drop out.
    this.model.onChange(() => {
      this.selection.prune(this.model.activeEntities);
      this.viewport.overlay.setSpace(this.model.space.matrix);
      // Shadows fit the model: refit when it changes (nothing to do while they are off).
      if (this.sun.shadows) this.viewport.setSun(this.sun, this.modelRenderer.bounds());
    });
    // Tools work in the edited container's space; the overlay carries their previews into the world.
    this.model.onContextChange(() => {
      this.selection.clear();
      this.hover.clear();
      this.viewport.overlay.setSpace(this.model.space.matrix);
    });

    const toolGroups = createTools();
    const { basics, draw, modify, construct, annotate, materials, navigation } = toolGroups;
    const allTools = [...basics, ...draw, ...modify, ...construct, ...annotate, ...materials, ...navigation];
    this.keymap = new Keymap(commandsFor(allTools), this.platform.prefs);
    this.input = new InputManager(this.viewport.canvas, this.handler, this.keymap);
    this.tools = new ToolManager(this.input, {
      model: this.model,
      history: this.history,
      selection: this.selection,
      hover: this.hover,
      camera: cam,
      picker: this.picker,
      inference: this.inference,
      overlay: this.viewport.overlay,
      preview: this.modelRenderer.preview,
      units: this.units,
      requestRender: () => this.viewport.requestRender(),
      paint: this.paint,
      preferences: this.preferences,
      confirm: (message, onAccept) => {
        void confirmDialog(message).then((yes) => {
          if (yes) onAccept();
          this.viewport.requestRender();
          this.syncToolText();
        });
      },
    });

    this.paint.current = [...this.model.registry.materials.values()].find((m) => m.name === 'Brick')?.id;
    allTools.forEach((t) => this.tools.register(t));

    this.palette = paletteGroups(toolGroups);
    this.toolbarLayout = new ToolbarLayout(
      this.platform.prefs,
      allTools.map((t) => t.id),
    );
    this.toolbar = new Toolbar(
      this.palette.map((g) => g.tools),
      this.toolbarLayout,
      (id) => this.tools.activate(id),
      () => this.customizeToolbar(),
      (id) => this.keymap.labelOf(id),
    );
    this.keymap.onChange(() => this.toolbar.refreshKeys());
    this.statusBar = new StatusBar(this.vcb);
    // oxlint-disable-next-line no-new -- the Keypad attaches itself to the two elements; nothing refers to it later.
    new Keypad(this.vcb.element, this.statusBar.element, { key: (k) => this.handler.vcb(k) });
    this.viewBar = new ViewBar({
      undo: () => this.history.undo(),
      redo: () => this.history.redo(),
      setShowHidden: (v) => this.modelRenderer.setShowHidden(v),
      setShowGuides: (v) => this.modelRenderer.setShowGuides(v),
      deleteGuides: () => this.deleteGuides(),
      setUnit: (u) => this.units.setUnit(u),
    });
    this.viewBar.setUnit(this.units.unit);
    this.modifierBar = this.createModifierBar();
    // Changing the unit reformats what is shown; the geometry is untouched.
    this.units.onChange(() => {
      this.viewBar.setUnit(this.units.unit);
      this.shownLive = null;
      this.syncToolText();
    });
    this.history.onChange = () => {
      this.repairContext(); // a move or an undo can remove the group being edited
      // Greyed out while an assistant turn holds the history.
      const h = this.history;
      this.viewBar.setHistory(h.canUndo ? h.undoLabel : null, h.canRedo ? h.redoLabel : null);
      this.modifierBar.setHistory(h.canUndo ? h.undoLabel : null, h.canRedo ? h.redoLabel : null);
      this.refreshPanels();
      this.doc.refresh();
      this.autosave.touch();
      this.assistant?.refresh();
    };
    this.model.onChange(() => this.refreshPanels());
    this.model.onContextChange(() => {
      this.outlineOpen.contextChanged(this.model.activeContext); // entering opens the way in the Outliner
      this.refreshPanels();
    });
    this.selection.onChange(() => {
      this.modifierBar.setHasSelection(this.selection.size > 0);
      this.showNewSelection();
      this.refreshPanels();
    });
    this.history.onChange();

    this.scenes = new SceneController({
      model: this.model,
      history: this.history,
      camera: cam,
      style: () => this.modelRenderer.style,
      setStyle: (style) => this.applyStyle(style),
      sun: () => this.sun,
      setSun: (sun) => this.applySun(sun),
    });
    this.sceneTabs = new SceneTabs({
      tabs: () => describeScenes(this.scenes.scenes, this.scenes.current),
      apply: (id) => {
        this.scenes.apply(id);
        this.viewCube.setParallel(cam.mode === 'parallel');
        this.refreshPanels();
      },
      deselect: () => {
        this.scenes.deselect();
        this.sceneTabs.refresh();
      },
      add: () => void this.scenes.add(),
      update: (id) => void this.scenes.update(id),
      rename: (id, name) => void this.scenes.rename(id, name),
      remove: (id) => void this.scenes.remove(id),
      move: (id, delta) => void this.scenes.move(id, delta),
    });
    viewportEl.appendChild(this.sceneTabs.element);
    this.hint.className = 'empty-hint';
    this.hint.setAttribute('role', 'note');
    viewportEl.appendChild(this.hint);
    this.updateHint();
    this.model.onChange(() => this.updateHint());
    this.keymap.onChange(() => this.updateHint());

    const dock = this.createDock();
    this.dockElement = dock;
    this.setUpPanelSheet(dock);
    this.assistant = this.createAssistant();
    const menus = buildMenus(this.menuHost([basics, draw, modify, construct, annotate, materials], dock));
    const menuBar = new MenuBar(menus);
    // On the desktop the menus are native: the in-app bar is hidden, and the native one is rebuilt
    // after changes the menus show. In-app clicks cover the view bar, panels and assistant.
    if (usesNativeMenus(this.platform)) {
      root.classList.add(NATIVE_MENUS_CLASS);
      this.menuChanged = this.platform.showMenus!(menus);
      root.addEventListener('click', () => this.menuChanged());
      this.keymap.onChange(() => this.menuChanged());
    }
    this.setUpUpdates(menus);
    root.append(
      menuBar.element,
      this.viewBar.element,
      this.modifierBar.element,
      this.toolbar.element,
      viewportEl,
      dock,
      createDockResize(dock, this.platform.prefs),
      this.assistant.element,
      this.statusBar.element,
    );

    this.viewCube = new ViewCube(viewportEl, {
      setViewDirection: (d) => cam.setViewDirection(d),
      step: (yaw, elevation) => cam.orbitBy(yaw, elevation),
      orbit: (dx, dy) => cam.orbitAroundTarget(dx, dy),
      home: () => cam.setView('iso'),
      setProjection: (m) => cam.setProjection(m),
      setGrid: (v) => {
        this.viewport.grid.visible = v;
        this.viewport.requestRender();
      },
      zoomExtents: () => this.zoomExtents(),
      zoomExtentsKey: () => this.keymap.labelOf('zoomExtents'),
    });
    this.keymap.onChange(() => this.viewCube.refreshKeys());
    this.viewport.grid.visible = this.viewCube.grid; // the view cube holds the start-up state
    const annotationLabels = new AnnotationLabels(viewportEl, this.model, cam, this.units, (id, text) => {
      if (this.model.activeEntities.dimensions.has(id)) {
        this.history.run('Edit Dimension', (entities) => entities.updateDimension(id, { text }));
      } else if (text) {
        this.history.run('Edit Text', (entities) => entities.updateNote(id, { text }));
      }
    });
    this.viewport.onRender = () => {
      const { right, up, forward } = cam.basis();
      this.viewCube.update(right, up, forward);
      annotationLabels.update();
    };

    this.applyPreferences();
    this.syncBridge();
    this.assistantSettings.onChange(() => this.syncBridge());
    this.doc.watchClose();
    // The start-up update check waits for the restore question, so only one dialog is up at a time.
    void this.recoverAutosave().finally(() => void this.updates?.checkAtStart());
    this.tools.onSwitch = () => this.clearToolDisplay();
    this.tools.onChange = (tool) => this.onToolChanged(tool);
    this.tools.activate('select');
    this.viewport.requestRender();
  }

  /** The Pen toggle: remembers the person's choice and tells the input, which the first pen contact then leaves be. */
  private choosePen(pen: PenSetting, on: boolean): void {
    pen.choose(on);
    this.input.setPenMode(on, true);
  }

  /** The modifier bar, with the doors the keyboard goes through; it shows for touch (ModifierBarVisibility). */
  private createModifierBar(): ModifierBar {
    const pen = new PenSetting(this.platform.prefs);
    this.input.setPenMode(pen.on, pen.chosen);
    // The first pen contact turns it on for the session; the bar shows it.
    this.input.onPenModeOn = () => {
      pen.autoOn();
      bar.refresh();
    };
    const bar = new ModifierBar({
      setFlag: (flag, value) => this.input.setModifierOverride(flag, value),
      action: (a) => this.handler.action(a),
      command: (id) => this.runCommand(id),
      pen: { on: () => pen.on, choose: (on) => this.choosePen(pen, on) },
    });
    const coarse = window.matchMedia?.('(pointer: coarse)');
    const visibility = new ModifierBarVisibility(this.platform.prefs, () => coarse?.matches ?? false);
    visibility.onChange = () => {
      bar.setVisible(visibility.visible);
      this.menuChanged();
    };
    coarse?.addEventListener?.('change', () => visibility.deviceChanged());
    this.input.onTouchOrPenSeen = () => visibility.touchSeen();
    this.modifierBarVisibility = visibility;
    bar.setVisible(visibility.visible);
    return bar;
  }

  private zoomExtents(): void {
    this.viewport.camera.zoomExtents(this.modelRenderer.bounds());
  }

  /**
   * The app as the assistant's agent host, around the turn's recorder. View changes do not animate,
   * so a capture right after one shows where the camera ends up.
   */
  private agentHost(recorder: Recorder): AgentHost {
    const camera = this.viewport.camera;
    return {
      model: this.model,
      recorder,
      selection: this.selection,
      preferences: this.preferences,
      units: this.units,
      enterContext: (id) => this.model.enter(id),
      leaveContext: () => this.model.leave(),
      // Read from storage each time, so a texture added in another tab is there, and the starter set
      // is there before the person has ever opened Textures.
      textures: async () => {
        await this.textureList.load();
        return this.textureList.list();
      },
      view: {
        setView: (preset) => {
          camera.setView(preset, false);
          this.viewport.requestRender();
        },
        zoomExtents: () => {
          camera.zoomExtents(this.modelRenderer.bounds(), false);
          this.viewport.requestRender();
        },
        capture: () => this.viewport.capture(),
      },
    };
  }

  /**
   * Starts, restarts or stops the connection to Claude Code's bridge to match Preferences → Claude
   * Code. The client, the call handling and the agent tools load on first use, in their own chunk.
   */
  private syncBridge(): void {
    const { bridge: on, bridgePort } = this.assistantSettings.values;
    const wanted = on ? bridgePort : null;
    if (wanted === this.bridgePort) return;
    this.bridge?.stop();
    this.bridge = null;
    this.bridgePort = wanted;
    const generation = ++this.bridgeGeneration;
    if (wanted === null) {
      this.statusBar.setBridge(null);
      return;
    }
    this.statusBar.setBridge(BRIDGE_STATUS_TEXT.waiting);
    void import('./bridgeRunner').then(({ connectBridge }) => {
      if (generation !== this.bridgeGeneration) return;
      this.bridge = connectBridge(
        {
          history: this.history,
          inAppBusy: () => this.assistant?.working ?? false,
          agentHost: (recorder) => this.agentHost(recorder),
          cancelOperation: () => this.tools.abandon(),
        },
        wanted,
        (status) => this.statusBar.setBridge(BRIDGE_STATUS_TEXT[status]),
      );
    });
  }

  /**
   * The assistant pane. The chat code and the SDK load on the first message, as their own chunk. The
   * streamer picks up a changed key on the next request.
   */
  private createAssistant(): AssistantPane {
    const scripted = new URLSearchParams(location.search).get('assistant') === 'scripted';
    const settings = this.assistantSettings;
    return new AssistantPane({
      settings,
      history: this.history,
      get canSend() {
        return scripted || settings.hasKey;
      },
      format: (mm) => this.units.format(mm),
      openPreferences: () => void this.editPreferences(),
      codec: createImageCodec(),
      pickAttachment: async () => {
        const opened = await this.platform.openFile(ATTACHMENT_FILTERS, { remember: false });
        return opened && { name: opened.ref.name, bytes: opened.bytes };
      },
      setWorking: (working) => {
        this.assistantWorking = working;
        if (working) this.tools.abandon(); // drop a half-finished operation once, keeping selection and context
        this.syncToolText();
      },
      createSession: async (events) => {
        const { ChatSession } = await import('../agent/ChatSession');
        let streamer: Streamer;
        if (scripted) {
          // Browser checks: a scripted reply, no network, no key sent.
          streamer = (await import('../agent/scriptedStreamer')).scriptedStreamer();
        } else {
          const { anthropicStreamer } = await import('../agent/anthropicStreamer');
          let client: { key: string; streamer: Streamer } | null = null;
          streamer = {
            stream: (request, handlers, signal) => {
              const key = this.assistantSettings.values.apiKey;
              if (client?.key !== key) client = { key, streamer: anthropicStreamer(key) };
              return client.streamer.stream(request, handlers, signal);
            },
          };
        }
        return new ChatSession({
          streamer,
          history: this.history,
          host: (recorder) => this.agentHost(recorder),
          settings: () => this.assistantSettings.session,
          events,
        });
      },
    });
  }

  /** Takes away what the tool being left showed, before the next one draws anything. */
  private clearToolDisplay(): void {
    this.viewport.overlay.clear();
    this.vcb.clear();
    this.inference.reset();
    this.lastPointer = null;
    window.clearTimeout(this.hoverTimer);
  }

  private onToolChanged(tool: Tool | null): void {
    this.menuChanged();
    this.toolbar.setActive(tool?.id ?? null);
    this.modifierBar.setTool(tool);
    this.viewport.canvas.style.cursor = tool?.cursor ?? 'default';
    this.syncToolText();
    // A resting mouse sends no event, so the new tool is told where it is.
    this.input.hoverAgain();
    this.viewport.requestRender();
  }

  /** Status text and measurements label can change as a tool moves between steps. */
  private syncToolText(): void {
    const tool = this.tools.active;
    const status = this.assistantWorking
      ? 'The assistant is working… You can look around and select; edits wait until it finishes or you press Stop.'
      : (tool?.statusText() ?? '');
    const label = tool?.vcbLabel() ?? '';
    if (status !== this.shownStatus) {
      this.shownStatus = status;
      this.statusBar.setText(status);
    }
    if (label !== this.shownVcbLabel) {
      this.shownVcbLabel = label;
      this.vcb.setLabel(label);
    }
    this.modifierBar.refresh();
    const live = tool?.vcbValue?.() ?? '';
    if (live !== this.shownLive) {
      this.shownLive = live;
      this.vcb.setLive(live);
    }
  }

  /** Adds what the tool asked for (pick, inference) to a pointer event, then hands it over. */
  private dispatchPointer(e: ToolPointerEvent, scheduleHoverTick = true): void {
    const tool = this.tools.active;
    if (!tool) return;
    const overlay = this.viewport.overlay;

    // A finger that aims (touching, not pressing a drag) gets the loupe, as the finger hides the point.
    if (e.pointerType === 'touch' && e.type === 'move' && !e.pressed) this.loupe.show(e.x, e.y, this.viewport.size);
    const enriched = enrichPointer(tool, e, this.picker, this.inference);
    if (tool.pickFilter) {
      overlay.setMarker(enriched.inference);
      overlay.setGuides(enriched.inference?.guides ?? [], this.viewport.camera.worldPerPixel());
      overlay.setTooltip(enriched.inference?.tooltip ?? null, e.x, e.y);
    }
    this.tools.pointer(enriched);
    this.viewport.canvas.style.cursor = tool.cursor; // some tools show the mode a click would use
    this.viewport.requestRender();
    this.syncToolText();

    // Resting on a point for a moment remembers it, but no pointer event arrives while the
    // mouse is still, so a timer replays the last one.
    if (tool.inferenceContext && scheduleHoverTick) {
      this.lastPointer = e;
      window.clearTimeout(this.hoverTimer);
      this.hoverTimer = window.setTimeout(() => this.replayPointer(), TRACK_DWELL_MS + 40);
    }
  }

  /**
   * Takes the cursor's snap marker, guides and tooltip off the view while it orbits or pans. The
   * pointer from before is forgotten, so no timer or key replays it into the moved view.
   */
  private hideSnap(): void {
    const overlay = this.viewport.overlay;
    overlay.setMarker(null);
    overlay.setGuides([], 1);
    overlay.setTooltip(null);
    this.lastPointer = null;
    window.clearTimeout(this.hoverTimer);
  }

  /** Re-runs inference at the last pointer position, for example after a lock changes. */
  private replayPointer(): void {
    if (this.lastPointer) this.dispatchPointer({ ...this.lastPointer, time: performance.now(), replay: true }, false);
  }

  /**
   * A long-press in the Select tool: selects what is under the finger unless it is selected already
   * (a press on part of a selection keeps it), then opens the menu for it. On nothing, no menu opens.
   */
  private openContextMenu(x: number, y: number): void {
    const tool = this.tools.active;
    if (!tool?.contextMenu || !tool.pickFilter) return;
    const pick = this.picker.pick(x, y, thresholdsFor('touch').pickRadius, tool.pickFilter);
    const target = contextTarget(pick, this.model.activeEntities);
    if (!target) return;
    if (!alreadySelected(target, this.selection))
      this.selection.set(target.edges, target.faces, target.groups, target.instances, target.sections);
    const sel = this.selection;
    this.loupe.hide();
    this.contextMenu.open(x, y, 'Selection', [
      {
        label: 'Select connected',
        run: () => this.selectConnected(),
        enabled: () => sel.edges.size + sel.faces.size > 0,
      },
      { label: 'Group', run: () => this.makeGroup(), shortcut: this.keymap.labelOf('makeGroup') },
      { label: 'Erase', run: () => this.deleteSelection(), shortcut: this.keymap.labelOf('delete') },
      {
        label: 'Entity Info',
        run: () => {
          this.showPanel(0);
          this.panelSheet?.reveal();
        },
      },
    ]);
    this.viewport.requestRender();
  }

  /** Selects everything joined to the selected edges and faces, as a triple-click does. */
  private selectConnected(): void {
    const entities = this.model.activeEntities;
    const all = connectedGeometry(
      [...this.selection.edges].flatMap((id) => entities.edges.get(id) ?? []),
      [...this.selection.faces].flatMap((id) => entities.faces.get(id) ?? []),
    );
    this.selection.set(
      [...all.edges].filter((e) => e.visible).map((e) => e.id),
      [...all.faces].map((f) => f.id),
      this.selection.groups,
      this.selection.instances,
    );
  }

  /**
   * On a touch screen the dock is a sheet (CSS, under a coarse pointer): the view bar gets its
   * Panels button, and the tools bar becomes a row, which it says to assistive technology.
   */
  private setUpPanelSheet(dock: HTMLElement): void {
    const coarse = window.matchMedia?.('(pointer: coarse)');
    this.panelSheet = new PanelSheet(
      dock,
      { ensurePanel: () => (this.panels.some((p) => p.visible) ? undefined : this.showPanel(0)) },
      () => coarse?.matches ?? false,
    );
    this.viewBar.element.append(this.panelSheet.button);
    const orient = () => this.toolbar.setOrientation(coarse?.matches ? 'horizontal' : 'vertical');
    orient();
    coarse?.addEventListener?.('change', () => {
      orient();
      this.panelSheet?.sync();
    });
  }

  /** Shows a panel of the dock (the index into `panels`) and brings it up to date. */
  private showPanel(index: number): void {
    const panel = this.panels[index];
    if (!panel) return;
    panel.setVisible(true);
    if (this.dockElement) this.dockElement.hidden = false;
    panel.refresh();
  }

  private deleteSelection(): void {
    if (this.selection.size === 0) return;
    const ids = {
      edges: [...this.selection.edges],
      faces: [...this.selection.faces],
      groups: [...this.selection.groups],
      instances: [...this.selection.instances],
      sections: [...this.selection.sections],
    };
    this.history.run('Erase', (entities) => eraseIds(entities, ids));
  }

  // ---------------------------------------------------------------- documents

  /** What a file keeps besides the model: the display unit, the camera and the style. */
  private viewState(): ViewState {
    const cam = this.viewport.camera;
    const s = cam.state;
    return {
      unit: this.units.unit,
      precision: this.units.precisions,
      camera: { target: s.target.toArray(), yaw: s.yaw, elevation: s.elevation, distance: s.distance, mode: cam.mode },
      style: { ...this.modelRenderer.style },
      sun: cloneSun(this.sun),
    };
  }

  /** Moves the sun or switches shadows: view state, so nothing goes on the undo stack. */
  private applySun(sun: Readonly<Sun>): void {
    this.sun = cloneSun(sun);
    this.viewport.setSun(this.sun, this.sun.shadows ? this.modelRenderer.bounds() : null);
    this.refreshPanels();
  }

  /** Draws the model in a style: view state only, so nothing goes on the undo stack. */
  private applyStyle(style: Readonly<Style>): void {
    this.modelRenderer.setStyle(style);
    this.viewport.setBackground(style.sky, style.ground);
    this.refreshPanels();
  }

  /** What the in-browser benchmark (`?bench`, `app/Benchmark.ts`) drives. Not used by the app itself. */
  benchmarkHost(): BenchmarkHost {
    return {
      model: this.model,
      viewport: this.viewport,
      open: (text, phases) => {
        this.loadText(text, phases);
        this.history.clear();
      },
      preparing: () => this.preparingIdle,
      showEdges: (on) => this.applyStyle({ ...this.modelRenderer.style, edges: on }),
    };
  }

  /** Replaces the model and view with a file's. A bad file throws before anything changes. */
  /** `phases` (benchmarks only) receives the read's phases, then `display` (the display rebuilt). */
  private loadText(text: string, phases?: PhaseRecorder): void {
    const { model: opened, view } = read(text, undefined, phases); // checked and built apart from the live model
    const displayStart = performance.now();
    this.replaceModel(opened);
    phases?.('display', performance.now() - displayStart);
    this.units.apply(view.unit, view.precision);
    this.viewBar.setUnit(view.unit);
    const cam = this.viewport.camera;
    this.viewCube.setParallel(view.camera.mode === 'parallel');
    cam.restoreView(view.camera);
    this.applyStyle(view.style ?? DEFAULT_STYLE);
    this.applySun(view.sun ?? DEFAULT_SUN);
    this.prepareInIdleTime();
  }

  /** Bumped by each open, so an older idle-time preparation stops. */
  private prepareToken = 0;
  private preparingIdle = false;

  /**
   * After a file opens: builds the spatial index and the picking BVHs in idle time, a slice at a
   * time, so neither opening nor the first hover or edit waits for them. An edit or pick before they
   * are done completes them on the spot.
   */
  private prepareInIdleTime(): void {
    const token = ++this.prepareToken;
    this.preparingIdle = true;
    const step = (budgetMs: number) => {
      if (token !== this.prepareToken) return;
      const deadline = performance.now() + budgetMs;
      if (this.model.indexSome(deadline) && this.modelRenderer.prepareSome(deadline)) {
        this.preparingIdle = false;
        return;
      }
      schedule();
    };
    const schedule = () => {
      if (typeof requestIdleCallback === 'function')
        requestIdleCallback((idle) => step(Math.min(20, Math.max(2, idle.timeRemaining()))), { timeout: 1000 });
      else setTimeout(() => step(8), 16);
    };
    schedule();
  }

  /**
   * Where the platform can replace the app with a newer version, asks whether this install can; if so,
   * adds Help → Check for Updates… and the Preferences option. Elsewhere there is nothing to add.
   */
  private setUpUpdates(menus: MenuDef[]): void {
    const service = this.platform.updates;
    if (!service) return;
    const updates = new Updates({
      service,
      view: createUpdateView(),
      settings: this.updateSettings,
      installed: VERSION,
      mayClose: () => this.doc.mayClose(),
    });
    this.updates = updates;
    void updates.supported().then((yes) => {
      if (!yes) return;
      this.canUpdate = true;
      addUpdateMenuItem(menus, () => void updates.checkNow());
      this.menuChanged();
    });
  }

  /** At start-up: offers to restore work that was not saved when the app last closed. */
  private async recoverAutosave(): Promise<void> {
    await this.autosave.recover(
      (entry) =>
        choiceDialog<'restore' | 'discard'>(
          `Restore unsaved work from “${entry.name}” (${new Date(entry.savedAt).toLocaleString()})?`,
          [
            { label: 'Restore', value: 'restore', primary: true },
            { label: 'Discard', value: 'discard' },
          ],
        ),
      (entry) => {
        try {
          this.doc.recover(entry.text, entry.name, entry.file);
        } catch (error) {
          void messageDialog(`The unsaved work could not be restored. ${error instanceof Error ? error.message : ''}`);
          void this.autosave.clear();
        }
      },
    );
  }

  /** File → Export: asks what and how, builds the mesh from the model, and writes the file or files. */
  private async exportModel(): Promise<void> {
    const sel = this.selection;
    const hasSelection = sel.faces.size + sel.groups.size + sel.instances.size > 0;
    const choice = await exportDialog({ hasSelection });
    if (!choice) return;
    // The mesh builder and the writers load only now (code-split from the main bundle).
    const [{ analyzeMesh, buildMesh, visitsForModel, visitsForSelection }, { exportFiles }] = await Promise.all([
      import('../io/meshExport'),
      import('../io/exportModel'),
    ]);
    const visits =
      choice.scope === 'selection'
        ? visitsForSelection(this.model, { faces: sel.faces, groups: sel.groups, instances: sel.instances })
        : visitsForModel(this.model);
    const mesh = buildMesh(visits, this.model.registry.materials);
    if (mesh.triangleCount === 0) {
      await messageDialog('There is nothing to export.');
      return;
    }
    if (choice.format === 'stl') {
      const report = analyzeMesh(mesh);
      if (!report.closed || report.inverted) {
        const problem = report.inverted
          ? 'is turned inside out'
          : `has ${report.openEdges} open and ${report.inconsistentEdges} inconsistent edges`;
        const answer = await choiceDialog(
          'This geometry is not a closed solid: it ' +
            problem +
            '. A slicer may refuse it or print it wrongly. Export anyway?',
          [
            { label: 'Export anyway', value: 'go' as const },
            { label: 'Cancel', value: null, primary: true },
          ],
        );
        if (answer === null) return;
      }
    }
    try {
      for (const file of exportFiles(mesh, choice.format, this.doc.name))
        await this.platform.exportFile(file.bytes, file.name, file.mime);
    } catch (error) {
      await messageDialog(`The export failed. ${error instanceof Error ? error.message : ''}`);
    }
  }

  /**
   * File → Import: reads a model file (the formats of `IMPORT_FORMATS`), turns its triangles into
   * flat faces in steps (with progress and Cancel), and adds them as a new group in one undo step.
   */
  private async importFile(): Promise<void> {
    const opened = await this.platform.openFile(IMPORT_FILTERS, { remember: false });
    if (!opened) return;
    const name = opened.ref.name;
    // The parsers and the face builder load only now (code-split from the main bundle).
    const [{ applyImport, prepareImport }, { mtlLibraryOf }, { ImportError }, { parseForImport }] = await Promise.all([
      import('../io/import/prepare'),
      import('../io/import/parseObj'),
      import('../io/import/soup'),
      import('../io/importModel'),
    ]);
    try {
      // An OBJ keeps its colours in a second file: offer to pick it.
      let mtl: string | undefined;
      if (extensionOf(name) === '.obj') {
        const library = mtlLibraryOf(toText(opened.bytes));
        if (library) {
          const answer = await choiceDialog(
            `${name} uses the material library “${library}”. Choose it to bring in the colours?`,
            [
              { label: 'Choose…', value: 'yes' as const, primary: true },
              { label: 'Skip', value: 'no' as const },
            ],
          );
          if (answer === 'yes') {
            const file = await this.platform.openFile(MTL_FILTERS, { remember: false });
            if (file) mtl = toText(file.bytes);
          }
        }
      }
      const soup = parseForImport(name, opened.bytes, mtl);
      const progress = progressDialog(`Importing ${name}`);
      let prepared;
      try {
        prepared = await prepareImport(soup, {
          progress: (message, fraction) => progress.update(message, fraction),
          cancelled: () => progress.cancelled,
        });
      } finally {
        progress.close();
      }
      if (!prepared) return;
      if (!prepared.faces.length) {
        await messageDialog(`${name} has no surfaces to import.`);
        return;
      }
      let created: number | undefined;
      this.history.run('Import', (entities) => {
        created = applyImport(entities, prepared, baseName(name)).id;
      });
      if (created !== undefined) {
        this.selection.set([], [], [created]);
        this.zoomExtents();
      }
    } catch (error) {
      await messageDialog(error instanceof ImportError ? error.message : `${name} could not be imported.`);
    }
  }

  private resetModel(): void {
    this.replaceModel(new Model());
    this.units.applyPreferred(); // a new document starts in the preferred unit and decimals
    this.applyStyle(DEFAULT_STYLE);
    this.applySun(DEFAULT_SUN);
  }

  /** Moves a separately built model in as the document (`Model.adopt`: no copy, no second build). */
  private replaceModel(next: Model): void {
    this.assistant?.reset(true); // a new or opened document starts a new chat, with nothing carried over
    this.tools.active?.cancel();
    this.scenes.current = null;
    this.model.adopt(next);
    this.outlineOpen.clear(); // after adopt, whose return to the root opens nothing
    this.model.notify(this.model.root.takeChanges()); // marked as a reset: every renderer rebuilds
    this.selection.clear();
    this.hover.clear();
    if (!this.model.registry.materials.has(this.paint.current ?? ''))
      this.paint.current = [...this.model.registry.materials.keys()][0];
    this.viewport.requestRender();
  }

  // ----------------------------------------------------------- panels, menus

  private createDock(): HTMLElement {
    const fmt = { length: (mm: number) => this.units.format(mm), area: (mm2: number) => this.units.formatArea(mm2) };
    const selectedNodes = () => [
      ...[...this.selection.groups].map((id) => ({ kind: 'group' as const, id })),
      ...[...this.selection.instances].map((id) => ({ kind: 'instance' as const, id })),
    ];
    const update = (
      nodes: { kind: 'group' | 'instance'; id: number }[],
      label: string,
      patch: Record<string, unknown>,
      path?: readonly number[],
    ) => {
      this.history.run(
        label,
        (entities) => {
          for (const n of nodes) {
            if (n.kind === 'group') entities.updateGroup(n.id, patch);
            else entities.updateInstance(n.id, patch);
          }
        },
        path,
      );
    };
    const parentOf = (node: OutlineNode) => node.path.slice(0, -1);
    const only = (node: OutlineNode) => [{ kind: node.kind as 'group' | 'instance', id: node.id }];

    // The one selected plane is in the edited container.
    const planePath = (id: number) => [...this.model.activeContext, id];
    const info = new EntityInfoPanel({
      info: () => describeSelection(this.model, this.selection, fmt),
      tags: () => listTags(this.model),
      rename: (name) => update(selectedNodes(), 'Rename', { name }),
      setTag: (tag) => update(selectedNodes(), 'Set Tag', { tag }),
      setHidden: (hidden) => update(selectedNodes(), hidden ? 'Hide' : 'Show', { hidden }),
      setLocked: (locked) => update(selectedNodes(), locked ? 'Lock' : 'Unlock', { locked }),
      renameSection: (id, name) => renamePlane(this.history, planePath(id), name),
      setSectionHidden: (id, hidden) => setPlaneShown(this.history, planePath(id), !hidden),
      setSectionActive: (id, active) => setPlaneActive(this.history, planePath(id), active),
    });
    const outliner = (this.outliner = new OutlinerPanel({
      outline: () => buildOutline(this.model, this.selection),
      select: (node) => {
        if (node.kind === 'section') return selectPlane(this.model, this.selection, node);
        this.model.setContext(parentOf(node));
        this.selection.set([], [], node.kind === 'group' ? [node.id] : [], node.kind === 'instance' ? [node.id] : []);
      },
      enter: (node) => {
        if (node.kind !== 'section') this.model.setContext(node.path);
      },
      rename: (node, name) => {
        if (node.kind === 'section') renamePlane(this.history, node.path, name);
        else update(only(node), 'Rename', { name }, parentOf(node));
      },
      toggleHidden: (node) => {
        if (node.kind === 'section') setPlaneShown(this.history, node.path, node.hidden);
        else update(only(node), node.hidden ? 'Show' : 'Hide', { hidden: !node.hidden }, parentOf(node));
      },
      erase: (node) => {
        this.tools.abandon(); // an operation may hold the plane
        deletePlane(this.history, node.path);
      },
      toggleCut: (node) => setPlaneActive(this.history, node.path, !node.cutting),
      toggleLocked: (node) =>
        update(only(node), node.locked ? 'Unlock' : 'Lock', { locked: !node.locked }, parentOf(node)),
      explode: (node) => {
        if (!node.locked) this.explodeNodes(only(node), parentOf(node)); // a locked one is not edited
      },
      canMove: (from, to) => checkMove(this.model.root, from, to) === null,
      move: (from, to) => this.moveOutlineNode(from, to),
      expansion: this.outlineOpen,
    }));
    const tagOf = (id: number) => this.model.registry.tags.get(id);
    const tags = new TagsPanel({
      tags: () => listTags(this.model),
      add: () =>
        this.history.run('Add Tag', (entities) => void entities.addTag(`Tag ${this.model.registry.tags.size + 1}`)),
      rename: (id, name) => void this.history.run('Rename Tag', (entities) => entities.updateTag(id, { name })),
      remove: (id) => void this.history.run('Delete Tag', (entities) => entities.removeTag(id)),
      toggle: (id) =>
        void this.history.run('Toggle Tag', (entities) => entities.updateTag(id, { visible: !tagOf(id)?.visible })),
      assign: (id) => update(selectedNodes(), 'Set Tag', { tag: id }),
      canAssign: () => this.selection.groups.size + this.selection.instances.size > 0,
    });
    const savedTextures = this.textureList;
    savedTextures.onChange(() => this.refreshPanels());
    const materials = new MaterialsPanel(
      materialsHost(
        this.model,
        this.history,
        this.paint,
        this.units,
        {
          platform: this.platform,
          codec: createImageCodec(),
          askImportOptions: (prompt) => importImageDialog(prompt),
          message: messageDialog,
        },
        {
          textures: savedTextures,
          flash: (message) => this.statusBar.flash(message),
          message: messageDialog,
          confirm: (text) => confirmDialog(text),
          askNameClash: async (name) =>
            (await choiceDialog<NameClash>(
              `Textures already has a different texture named “${name}”. Replace it, or keep both?`,
              [
                { label: 'Cancel', value: 'cancel' },
                { label: 'Replace', value: 'replace' },
                { label: 'Keep both', value: 'keep', primary: true },
              ],
            )) ?? 'cancel',
          chooseToRemove: (entries) =>
            textureChecklistDialog({
              title: 'Remove Textures',
              note: 'Tick the textures to remove from Textures. Models that use them keep their own copy.',
              action: 'Remove',
              items: entries.map(({ id, material }) => ({
                id,
                name: material.name,
                color: material.color,
                opacity: material.opacity,
                texture: describeTexture(material.texture),
                group: groupOf(material),
              })),
            }),
          openTextureFile: async () => {
            const opened = await this.platform.openFile(FILTERS, { remember: false });
            return opened ? { name: opened.ref.name, text: new TextDecoder().decode(opened.bytes) } : null;
          },
          choosePack: () => getTexturesDialog(createPackClient()),
          chooseToAdd: async ({ title, note, offers }) => {
            const ticked = await textureChecklistDialog({
              title,
              note,
              action: 'Add',
              items: offers.map(({ material, alreadyThere }, i) => ({
                id: String(i),
                name: material.name,
                color: material.color,
                opacity: material.opacity,
                texture: describeTexture(material.texture),
                group: groupOf(material),
                ...(alreadyThere && { unavailable: 'already in Textures' }),
              })),
            });
            return ticked && ticked.map(Number);
          },
        },
        (id, color) => this.modelRenderer.previewMaterialColor(id, color),
      ),
    );
    const styles = new StylesPanel({
      view: () => describeStyles(this.modelRenderer.style),
      choosePreset: (name) => {
        const preset = STYLE_PRESETS.find((p) => p.name === name);
        if (preset) this.applyStyle(preset.style);
      },
      toggle: (key) => this.applyStyle({ ...this.modelRenderer.style, [key]: !this.modelRenderer.style[key] }),
    });
    styles.setVisible(false);
    const shadows = new ShadowsPanel({
      view: () => describeSun(this.sun),
      update: (patch) => this.applySun({ ...this.sun, ...patch }),
    });
    shadows.setVisible(false);
    this.paint.onChange(() => this.refreshPanels());
    this.panels.push(info, outliner, materials, tags, styles, shadows);

    const dock = document.createElement('aside');
    dock.className = 'dock';
    dock.setAttribute('aria-label', 'Panels');
    dock.append(info.element, outliner.element, materials.element, tags.element, styles.element, shadows.element);
    return dock;
  }

  /** Opens the way to newly selected groups, instances and section planes in the Outliner, and has it show one. */
  private showNewSelection(): void {
    const context = this.model.activeContext;
    const added = this.newSelection.added(selectedPaths(context, this.selection));
    if (!added.length) return;
    this.outlineOpen.openPath(context); // they are all in the edited container
    this.outliner?.show(added);
  }

  /** Redraws the panels once per frame, however many things changed. */
  private refreshPanels(): void {
    this.menuChanged();
    if (this.panelFrame) return;
    this.panelFrame = requestAnimationFrame(() => {
      this.panelFrame = 0;
      for (const panel of this.panels) if (panel.visible) panel.refresh();
      this.sceneTabs.refresh();
    });
  }

  /** What the menus call (`buildMenus`): the in-app bar and, on the desktop, the native menu. */
  private menuHost(toolGroups: Tool[][], dock: HTMLElement): MenuHost {
    const sel = this.selection;
    const panelNames = ['Entity Info', 'Outliner', 'Materials', 'Tags', 'Styles', 'Shadows'];
    return {
      keymap: this.keymap,
      activeTool: () => this.tools.active?.id,
      activateTool: (id) => this.tools.activate(id),
      toolGroups,
      newDocument: () => void this.doc.newDocument(),
      openDocument: () => void this.doc.open(),
      recentFiles: () => this.platform.recentFiles(),
      openRecent: (ref) => void this.doc.openRecent(ref),
      saveDocument: () => void this.doc.save(),
      saveDocumentAs: () => void this.doc.saveAs(),
      importFile: () => void this.importFile(),
      exportModel: () => void this.exportModel(),
      canUndo: () => this.history.canUndo,
      canRedo: () => this.history.canRedo,
      undo: () => this.history.undo(),
      redo: () => this.history.redo(),
      hasSelection: () => sel.size > 0,
      hasNodes: () => sel.groups.size + sel.instances.size > 0,
      hasInstances: () => sel.instances.size > 0,
      deleteSelection: () => this.deleteSelection(),
      selectAll: () => this.selectAll(),
      makeGroup: () => this.makeGroup(),
      makeComponent: () => this.makeComponent(),
      explodeSelection: () => this.explodeSelection(),
      makeUnique: () => this.makeUnique(),
      hasGuides: () => this.model.activeEntities.guides.size > 0,
      deleteGuides: () => this.deleteGuides(),
      canActivateSection: () => this.selectedSection()?.active === false,
      hasActiveSection: () => this.model.activeEntities.activeSection !== undefined,
      setSectionActive: (active) => this.setSectionActive(active),
      editShortcuts: () => void this.editShortcuts(),
      editPreferences: () => void this.editPreferences(),
      customizeToolbar: () => this.customizeToolbar(),
      view: (name) =>
        name === 'parallel'
          ? { on: () => this.viewCube.parallel, flip: () => this.viewCube.flipParallel() }
          : name === 'grid'
            ? { on: () => this.viewCube.grid, flip: () => this.viewCube.flipGrid() }
            : { on: () => this.viewBar.isOn(name), flip: () => this.viewBar.flip(name) },
      sectionPlanes: {
        on: () => this.modelRenderer.showSectionPlanes,
        flip: () => this.modelRenderer.setShowSectionPlanes(!this.modelRenderer.showSectionPlanes),
      },
      panels: this.panels.map((p, i) => ({
        label: panelNames[i]!,
        toggle: {
          on: () => p.visible,
          flip: () => {
            p.setVisible(!p.visible);
            dock.hidden = !this.panels.some((x) => x.visible);
            if (p.visible) {
              p.refresh();
              this.panelSheet?.reveal();
            }
          },
        },
      })),
      shadows: { on: () => this.sun.shadows, flip: () => this.applySun({ ...this.sun, shadows: !this.sun.shadows }) },
      assistant: { on: () => this.assistant?.open ?? false, flip: () => this.assistant?.toggle() },
      modifierBar: {
        on: () => this.modifierBar.visible,
        flip: () => this.modifierBarVisibility.choose(!this.modifierBar.visible),
      },
      zoomExtents: () => this.zoomExtents(),
      openGuide: () => openGuide(),
      showShortcuts: () => void shortcutSheet(describeShortcuts(this.keymap)),
      showAbout: () => void aboutBox(aboutLines(VERSION), aboutLinks()),
    };
  }

  // -------------------------------------------------------------- organize

  /** Wraps the selection in a group (G). */
  makeGroup(): void {
    this.organize('Make Group', groupIds, 'groups');
  }

  makeComponent(): void {
    this.organize('Make Component', componentIds, 'instances');
  }

  /** Explodes the selected groups and instances into the container being edited. */
  explodeSelection(): void {
    this.explodeNodes([
      ...[...this.selection.groups].map((id) => ({ kind: 'group' as const, id })),
      ...[...this.selection.instances].map((id) => ({ kind: 'instance' as const, id })),
    ]);
  }

  /**
   * Explodes groups and instances as one step. `path` is the container that holds them: the one
   * being edited, unless they were picked in the Outliner, which can show any container.
   */
  private explodeNodes(nodes: NodeRef[], path?: readonly number[]): void {
    if (!nodes.length) return;
    this.history.run('Explode', (entities) => explodeIds(entities, nodes), path);
    this.selection.clear();
    this.repairContext(); // the container being edited may be the one that just dissolved
  }

  /** When part of the edit context no longer exists, goes back to the nearest container that is left. */
  private repairContext(path: readonly number[] = this.model.activeContext): void {
    const context = [...path];
    while (context.length && !this.model.resolve(context)) context.pop();
    this.model.setContext(context);
  }

  /** A drag in the Outliner: one step, run at the root. */
  private moveOutlineNode(from: readonly number[], to: readonly number[]): void {
    const context = [...this.model.activeContext];
    this.tools.abandon();
    let result: MoveResult | null = null;
    this.history.run('Move in Outliner', (root) => void (result = moveNode(root, from, to)), []);
    const moved = result as MoveResult | null; // assigned inside the step, which TypeScript cannot see
    if (!moved) return;
    // Editing inside the moved item carries on at its new place.
    const inside = from.every((id, i) => context[i] === id);
    this.repairContext(inside ? [...moved.path, ...context.slice(from.length)] : context);
    this.outlineOpen.openPath(to);
    const active = this.model.activeContext;
    if (active.length === to.length && to.every((id, i) => active[i] === id)) {
      const id = moved.path[moved.path.length - 1]!;
      if (this.model.activeEntities.groups.has(id)) this.selection.set([], [], [id], []);
      else this.selection.set([], [], [], [id]);
    }
    this.refreshPanels();
  }

  /** Gives each selected instance its own copy of its component. */
  makeUnique(): void {
    const instances = [...this.selection.instances];
    if (!instances.length) return;
    this.history.run('Make Unique', (entities) => makeUniqueIds(this.model.root, entities, instances));
  }

  private organize(
    label: string,
    operation: (entities: Entities, ids: EntityIds) => number | undefined,
    select: 'groups' | 'instances',
  ): void {
    if (this.selection.size === 0) return;
    const ids = {
      edges: [...this.selection.edges],
      faces: [...this.selection.faces],
      groups: [...this.selection.groups],
      instances: [...this.selection.instances],
    };
    let created: number | undefined;
    const ok = this.history.run(label, (entities) => {
      created = operation(entities, ids);
    });
    if (ok && created !== undefined)
      this.selection.set([], [], select === 'groups' ? [created] : [], select === 'instances' ? [created] : []);
  }

  /** The one selected section plane, if exactly one is selected. */
  private selectedSection() {
    if (this.selection.sections.size !== 1) return undefined;
    return this.model.activeEntities.sections.get([...this.selection.sections][0]!);
  }

  /** Activates the selected plane (the others in its container go inactive), or deactivates the active one. */
  private setSectionActive(active: boolean): void {
    const target = active ? this.selectedSection() : this.model.activeEntities.activeSection;
    if (target) setPlaneActive(this.history, [...this.model.activeContext, target.id], active);
  }

  private deleteGuides(): void {
    if (this.model.activeEntities.guides.size === 0) return;
    this.history.run('Delete Guides', (entities) => {
      for (const id of [...entities.guides.keys()]) entities.removeGuide(id);
    });
  }

  private selectAll(): void {
    const { edges, faces, groups, instances } = selectAllIds(this.model.activeEntities);
    this.selection.set(edges, faces, groups, instances);
  }

  /** Shows the empty-model hint, with the current keys, until the model has something in it. */
  private updateHint(): void {
    const text = emptyHint(this.model, (id) => this.keymap.labelOf(id));
    this.hint.hidden = text === null;
    if (text !== null && this.hint.textContent !== text) this.hint.textContent = text;
  }

  /** Edit → Preferences: the theme, the UI scale, units, defaults, autosave, field of view, the AI assistant and Claude Code, saved through the platform. */
  private async editPreferences(): Promise<void> {
    const { apiKey, model, effort, bridge, bridgePort } = this.assistantSettings.values;
    const result = await preferencesDialog(
      describePreferences(this.units.unit, this.units.precisions, this.preferences.values),
      { apiKey, model, effort },
      { bridge, bridgePort },
      this.theme.source,
      this.uiScale.percent,
      this.canUpdate ? { checkAtStart: this.updateSettings.values.checkAtStart } : null,
    );
    if (!result) return;
    if (result.updates) this.updateSettings.update(result.updates);
    this.theme.set(result.theme);
    this.uiScale.set(result.uiScale);
    this.assistantSettings.update({ ...result.assistant, ...result.bridge });
    for (const [unit, decimals] of Object.entries(result.precision) as [keyof typeof result.precision, number][])
      this.units.setPrecision(unit, decimals);
    this.units.setUnit(result.unit);
    this.preferences.update(result.values);
    this.applyPreferences();
  }

  /** Puts the preferences that are not read on demand into effect. */
  private applyPreferences(): void {
    this.viewport.camera.setFov(this.preferences.values.fov);
    this.autosave.setDelay(this.preferences.values.autosaveSeconds * 1000);
  }

  /** View → Customize Toolbar, and a right click on the palette: which tool buttons it shows. */
  private customizeToolbar(): void {
    void customizeToolbar({ groups: this.palette, layout: this.toolbarLayout });
  }

  /** Edit → Keyboard Shortcuts: remap keys; the keymap saves them through the platform. */
  private async editShortcuts(): Promise<void> {
    await shortcutEditor({
      groups: () => describeShortcuts(this.keymap),
      propose: (id, combo) => proposeShortcut(this.keymap, id, combo),
      assign: (id, combo) => void this.keymap.assign(id, combo),
      reset: (id) => this.keymap.reset(id),
      recordKey: (callback) => this.input.recordNextKey(callback),
      cancelRecording: () => this.input.cancelRecording(),
    });
  }

  /** Runs a keymap command: a tool, or an action. */
  private runCommand(id: CommandId): void {
    const actions: Partial<Record<CommandId, ToolAction>> = {
      undo: { type: 'undo' },
      redo: { type: 'redo' },
      delete: { type: 'delete' },
      selectAll: { type: 'selectAll' },
      newDocument: { type: 'newDocument' },
      openDocument: { type: 'openDocument' },
      saveDocument: { type: 'saveDocument' },
      saveDocumentAs: { type: 'saveDocumentAs' },
      lockX: { type: 'lockAxis', axis: 'x' },
      lockY: { type: 'lockAxis', axis: 'y' },
      lockZ: { type: 'lockAxis', axis: 'z' },
      lockParallel: { type: 'lockAxis', axis: 'parallel' },
    };
    const action = actions[id];
    if (action) return this.handler.action(action);
    if (id === 'cancel') {
      this.handler.vcb({ type: 'clear' });
      this.handler.action({ type: 'cancel' });
    } else if (id === 'deselect') deselect(this.selection, this.model);
    else if (id === 'makeGroup') this.makeGroup();
    else if (id === 'explode') this.explodeSelection();
    else if (id === 'zoomExtents') this.zoomExtents();
    else if (id === 'toggleAssistant') {
      this.assistant?.toggle();
      this.menuChanged();
    } else this.tools.command(id);
    this.syncToolText();
  }

  /** Everything InputManager produces ends up here. */
  private readonly handler: InputHandler = {
    orbit: (i) => {
      this.hideSnap();
      this.viewport.camera.orbit(i.dx, i.dy, i.startX, i.startY, i.begin);
    },
    pan: (i) => {
      this.hideSnap();
      this.viewport.camera.pan(i.dx, i.dy, i.startX, i.startY, i.begin);
    },
    zoom: (i) => this.viewport.camera.zoom(i.factor, i.x, i.y),
    // A clockwise twist turns the model clockwise, so the camera goes the other way round: the
    // opposite of a drag to the right. It turns about the point the gesture grabbed.
    twist: (i) => {
      this.hideSnap();
      this.viewport.camera.orbit(-i.angle / ORBIT_SPEED, 0, 0, 0, false);
    },
    endViewGesture: () => this.viewport.camera.endGesture(),
    pointer: (e) => this.dispatchPointer(e),
    aimEnded: () => {
      this.hideSnap();
      this.loupe.hide();
      this.viewport.requestRender();
    },
    contextMenu: (x, y) => this.openContextMenu(x, y),
    action: (a) => {
      if (a.type === 'undo') this.history.undo();
      else if (a.type === 'redo') this.history.redo();
      else if (a.type === 'delete') this.deleteSelection();
      else if (a.type === 'selectAll') this.selectAll();
      else if (a.type === 'newDocument') void this.doc.newDocument();
      else if (a.type === 'openDocument') void this.doc.open();
      else if (a.type === 'saveDocument') void this.doc.save();
      else if (a.type === 'saveDocumentAs') void this.doc.saveAs();
      else this.tools.action(a);
      if (a.type === 'lockAxis') this.replayPointer();
      this.syncToolText();
    },
    command: (id) => this.runCommand(id),
    vcb: (k) => {
      if (k.type === 'char') this.vcb.append(k.char);
      else if (k.type === 'backspace') this.vcb.backspace();
      else if (k.type === 'clear') this.vcb.clear();
      else if (!this.tools.vcb(this.vcb.take())) {
        this.vcb.reject();
        this.statusBar.announce('Value not accepted');
      }
      this.viewport.requestRender();
      this.syncToolText();
    },
    vcbActive: () => this.vcb.active,
  };
}
