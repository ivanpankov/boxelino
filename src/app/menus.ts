import type { CommandId, Keymap } from '../input/Keymap';
import type { FileRef, Platform } from '../io/platform/Platform';
import type { Tool } from '../tools/Tool';
import type { MenuDef, MenuEntry } from '../ui/MenuBar';

/** A switch shown with a check mark: a view option, a panel, the assistant. */
export interface Toggle {
  on(): boolean;
  flip(): void;
}

/**
 * What the menus need from the app. Items only call things the app already does. The in-app menu
 * bar draws them, and on the desktop the native menu mirrors the same definitions, so tests build them
 * here without a DOM.
 */
export interface MenuHost {
  keymap: Keymap;
  activeTool(): string | undefined;
  activateTool(id: string): void;
  /** Tool groups as the toolbar has them: basics, draw, modify, construct, annotate, materials. */
  toolGroups: Tool[][];

  newDocument(): void;
  openDocument(): void;
  recentFiles(): Promise<FileRef[]>;
  openRecent(ref: FileRef): void;
  saveDocument(): void;
  saveDocumentAs(): void;
  importFile(): void;
  exportModel(): void;

  canUndo(): boolean;
  canRedo(): boolean;
  undo(): void;
  redo(): void;
  hasSelection(): boolean;
  /** Groups or component instances are selected. */
  hasNodes(): boolean;
  hasInstances(): boolean;
  deleteSelection(): void;
  selectAll(): void;
  makeGroup(): void;
  makeComponent(): void;
  explodeSelection(): void;
  makeUnique(): void;
  hasGuides(): boolean;
  deleteGuides(): void;
  canActivateSection(): boolean;
  hasActiveSection(): boolean;
  setSectionActive(active: boolean): void;
  editShortcuts(): void;
  editPreferences(): void;

  /** The view switches, by name: parallel and grid (on the view cube), hidden and guides (on the view bar). */
  view(name: string): Toggle;
  sectionPlanes: Toggle;
  /** The dock's panels, in menu order. */
  panels: { label: string; toggle: Toggle }[];
  shadows: Toggle;
  assistant: Toggle;
  /** The on-screen modifier bar for touch and pen. */
  modifierBar: Toggle;
  customizeToolbar(): void;
  zoomExtents(): void;
  openGuide(): void;
  showShortcuts(): void;
  showAbout(): void;
}

/** The class on the app's root while the host shows the menus natively: the in-app bar is then hidden (style.css). */
export const NATIVE_MENUS_CLASS = 'native-menus';

/** Whether the platform shows the menus in a native menu bar (the desktop), so the in-app bar must not. */
export function usesNativeMenus(platform: Platform): boolean {
  return typeof platform.showMenus === 'function';
}

/** Where the Help menu's Check for Updates… goes: before About. */
export function addUpdateMenuItem(menus: MenuDef[], run: () => void): void {
  const help = menus.find((m) => m.label === 'Help');
  if (!help || help.items.some((i) => typeof i === 'object' && 'label' in i && i.label === UPDATE_LABEL)) return;
  const about = help.items.findIndex((i) => typeof i === 'object' && 'label' in i && i.label === 'About Boxelino');
  help.items.splice(about < 0 ? help.items.length : about, 0, { label: UPDATE_LABEL, run });
}

export const UPDATE_LABEL = 'Check for Updates…';

/** The app's menus. */
export function buildMenus(h: MenuHost): MenuDef[] {
  const key = (id: CommandId) => () => h.keymap.labelOf(id);
  const tool = (t: Tool): MenuEntry => ({
    label: t.label,
    shortcut: key(`tool:${t.id}`),
    run: () => h.activateTool(t.id),
    checked: () => h.activeTool() === t.id,
  });
  const toggle = (label: string, t: Toggle, shortcut?: () => string | undefined): MenuEntry => ({
    label,
    ...(shortcut && { shortcut }),
    run: () => t.flip(),
    checked: () => t.on(),
  });
  const [basics, draw, modify, construct, annotate, paintTools] = h.toolGroups as [
    Tool[],
    Tool[],
    Tool[],
    Tool[],
    Tool[],
    Tool[],
  ];

  return [
    {
      label: 'File',
      items: [
        { label: 'New', shortcut: key('newDocument'), run: () => h.newDocument() },
        { label: 'Open…', shortcut: key('openDocument'), run: () => h.openDocument() },
        {
          label: 'Recent',
          items: async () => (await h.recentFiles()).map((ref) => ({ label: ref.name, run: () => h.openRecent(ref) })),
        },
        'separator',
        { label: 'Save', shortcut: key('saveDocument'), run: () => h.saveDocument() },
        { label: 'Save As…', shortcut: key('saveDocumentAs'), run: () => h.saveDocumentAs() },
        'separator',
        { label: 'Import…', run: () => h.importFile() },
        { label: 'Export…', run: () => h.exportModel() },
      ],
    },
    {
      label: 'Edit',
      items: [
        { label: 'Undo', shortcut: key('undo'), run: () => h.undo(), enabled: () => h.canUndo() },
        { label: 'Redo', shortcut: key('redo'), run: () => h.redo(), enabled: () => h.canRedo() },
        'separator',
        { label: 'Delete', shortcut: key('delete'), run: () => h.deleteSelection(), enabled: () => h.hasSelection() },
        { label: 'Select All', shortcut: key('selectAll'), run: () => h.selectAll() },
        'separator',
        { label: 'Make Group', shortcut: key('makeGroup'), run: () => h.makeGroup(), enabled: () => h.hasSelection() },
        { label: 'Make Component', run: () => h.makeComponent(), enabled: () => h.hasSelection() },
        { label: 'Explode', shortcut: key('explode'), run: () => h.explodeSelection(), enabled: () => h.hasNodes() },
        { label: 'Make Unique', run: () => h.makeUnique(), enabled: () => h.hasInstances() },
        'separator',
        { label: 'Delete Guides', run: () => h.deleteGuides(), enabled: () => h.hasGuides() },
        'separator',
        {
          label: 'Activate Section Plane',
          run: () => h.setSectionActive(true),
          enabled: () => h.canActivateSection(),
        },
        {
          label: 'Deactivate Section Plane',
          run: () => h.setSectionActive(false),
          enabled: () => h.hasActiveSection(),
        },
        'separator',
        { label: 'Keyboard Shortcuts…', run: () => h.editShortcuts() },
        { label: 'Preferences…', run: () => h.editPreferences() },
      ],
    },
    {
      label: 'View',
      items: [
        toggle('Parallel Projection', h.view('parallel')),
        toggle('Grid', h.view('grid')),
        toggle('Hidden Geometry', h.view('hidden')),
        toggle('Guides', h.view('guides')),
        toggle('Section Planes', h.sectionPlanes),
        'separator',
        ...h.panels.map((p) => toggle(p.label, p.toggle)),
        toggle('Shadows On', h.shadows),
        toggle('Assistant', h.assistant, key('toggleAssistant')),
        toggle('Modifier Bar', h.modifierBar),
        'separator',
        { label: 'Customize Toolbar…', run: () => h.customizeToolbar() },
        'separator',
        { label: 'Zoom Extents', shortcut: key('zoomExtents'), run: () => h.zoomExtents() },
      ],
    },
    { label: 'Draw', items: [tool(basics[1]!), ...draw.map(tool)] },
    {
      label: 'Tools',
      items: [
        tool(basics[0]!),
        tool(basics[2]!),
        'separator',
        ...modify.map(tool),
        'separator',
        ...construct.map(tool),
        'separator',
        ...annotate.map(tool),
        'separator',
        ...paintTools.map(tool),
      ],
    },
    {
      label: 'Help',
      items: [
        { label: 'User Guide', run: () => h.openGuide() },
        { label: 'Keyboard Shortcuts', run: () => h.showShortcuts() },
        { label: 'About Boxelino', run: () => h.showAbout() },
      ],
    },
  ];
}
