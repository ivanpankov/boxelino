import { type RovingItem, tabStop } from '../rovingFocus';
import { ISSUES_URL, SUPPORT_EMAIL, WEBSITE_URL } from '../../app/contact';
import type { EntitySet } from '../../app/EntitySet';
import type { Entities } from '../../core/Entities';
import type { Model } from '../../core/Model';
import { type Material, type Texture, isPatternTexture } from '../../core/Material';
import { faceArea } from '../../core/ops/query';
import { canSaveTexture, sameLook } from '../../core/ops/textureMaterial';
import { KNOWN_GROUPS, NO_GROUP, groupOf, orderGroups } from '../../core/textureGroups';
import type { SavedMaterial } from '../../io/savedTextureFormat';
import { STYLE_KEYS, STYLE_LABELS, STYLE_PRESETS, type Style, presetOf } from '../../render/Style';
import { type Sun, sunAngles } from '../../render/sun';
import { textureInfo } from '../../textures/catalogue';
import { isImageDataUrl } from '../../textures/imageFile';
import { type CommandId, type KeyCombo, type Keymap, comboLabel, refusal } from '../../input/Keymap';
import { PREFERENCE_LIMITS, type PreferenceValues } from '../../app/Preferences';
import { fovToFocalLength, parseFieldOfView } from '../../units/parse';
import { type Unit, isUnit } from '../../units/units';

/**
 * What the panels show, as plain data. The panels (DOM) only draw these and call back
 * into the app; nothing here touches the document, so it is tested without a browser.
 */

export interface InfoRow {
  label: string;
  value: string;
}

export interface NodeInfo {
  kind: 'group' | 'instance';
  id: number;
  name: string;
  tag?: number;
  hidden: boolean;
  locked: boolean;
  /** Instances: the component's name and how many instances share it. */
  definition?: { id: number; name: string; count: number };
}

export interface SectionInfo {
  id: number;
  name: string;
  hidden: boolean;
  active: boolean;
}

export interface SelectionInfo {
  title: string;
  rows: InfoRow[];
  /** Set when exactly one group or instance is selected: the panel offers to edit it. */
  node?: NodeInfo;
  /** Set when exactly one section plane is selected: the panel offers to edit it. */
  section?: SectionInfo;
}

export interface Formatters {
  length(mm: number): string;
  area(mm2: number): string;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Entity Info: the type and count of the selection, and details for one thing. */
export function describeSelection(model: Model, selection: EntitySet, fmt: Formatters): SelectionInfo {
  const entities = model.activeEntities;
  const edges = [...selection.edges].flatMap((id) => entities.edges.get(id) ?? []);
  const faces = [...selection.faces].flatMap((id) => entities.faces.get(id) ?? []);
  const groups = [...selection.groups].flatMap((id) => entities.groups.get(id) ?? []);
  const instances = [...selection.instances].flatMap((id) => entities.instances.get(id) ?? []);
  const sections = [...selection.sections].flatMap((id) => entities.sections.get(id) ?? []);
  const total = edges.length + faces.length + groups.length + instances.length + sections.length;

  if (total === 0) {
    return {
      title: 'Nothing selected',
      rows: [
        { label: 'Editing', value: contextName(model) },
        { label: 'Edges', value: String(entities.edges.size) },
        { label: 'Faces', value: String(entities.faces.size) },
        { label: 'Groups', value: String(entities.groups.size) },
        { label: 'Components', value: String(entities.instances.size) },
      ],
    };
  }

  if (total === 1) {
    if (sections.length) {
      const s = sections[0]!;
      return {
        title: 'Section Plane',
        rows: [],
        section: { id: s.id, name: s.name, hidden: s.hidden ?? false, active: s.active },
      };
    }
    if (edges.length) {
      const e = edges[0]!;
      return {
        title: e.curveId ? 'Curve segment' : 'Edge',
        rows: [{ label: 'Length', value: fmt.length(e.length()) }],
      };
    }
    if (faces.length) {
      const f = faces[0]!;
      return {
        title: 'Face',
        rows: [
          { label: 'Area', value: fmt.area(faceArea(f)) },
          { label: 'Front material', value: materialName(model, f.frontMaterial) },
          { label: 'Back material', value: materialName(model, f.backMaterial) },
          { label: 'Edges', value: String(f.loops().reduce((n, loop) => n + loop.length, 0)) },
          ...(f.inner.length ? [{ label: 'Holes', value: String(f.inner.length) }] : []),
        ],
      };
    }
    const group = groups[0];
    const instance = instances[0];
    const item = group ?? instance!;
    const node: NodeInfo = {
      kind: group ? 'group' : 'instance',
      id: item.id,
      name: item.name,
      ...(item.tag !== undefined && { tag: item.tag }),
      hidden: item.hidden,
      locked: item.locked,
    };
    const rows: InfoRow[] = [
      { label: 'Type', value: group ? 'Group' : 'Component instance' },
      { label: 'Material', value: materialName(model, item.material) },
    ];
    if (instance) {
      const definition = model.registry.definitions.get(instance.definition);
      if (definition) {
        node.definition = { id: definition.id, name: definition.name, count: countInstances(model, definition.id) };
        rows.push(
          { label: 'Definition', value: definition.name },
          { label: 'Instances', value: String(node.definition.count) },
        );
      }
    }
    return { title: group ? 'Group' : 'Component', rows, node };
  }

  const parts = [
    edges.length && plural(edges.length, 'edge'),
    faces.length && plural(faces.length, 'face'),
    groups.length && plural(groups.length, 'group'),
    instances.length && plural(instances.length, 'component'),
    sections.length && plural(sections.length, 'section plane'),
  ].filter(Boolean) as string[];
  const rows: InfoRow[] = [];
  if (edges.length)
    rows.push({ label: 'Total length', value: fmt.length(edges.reduce((sum, e) => sum + e.length(), 0)) });
  if (faces.length) rows.push({ label: 'Total area', value: fmt.area(faces.reduce((sum, f) => sum + faceArea(f), 0)) });
  return { title: parts.join(', '), rows };
}

/** A material's name for display, "Default" when there is none (or it no longer exists). */
export function materialName(model: Model, id: string | undefined): string {
  return (id && model.registry.materials.get(id)?.name) || 'Default';
}

/** The names from the root down to the container being edited, for example "Model › House › Window". */
export function contextName(model: Model): string {
  const names = ['Model'];
  let container: Entities = model.root;
  for (const id of model.activeContext) {
    const group = container.groups.get(id);
    const instance = container.instances.get(id);
    names.push((group ?? instance)?.name ?? '?');
    const next = group?.entities ?? (instance && model.registry.definitions.get(instance.definition)?.entities);
    if (!next) break;
    container = next;
  }
  return names.join(' › ');
}

// ----------------------------------------------------------------------------

export interface OutlineNode {
  /**
   * Where the node is: the group and instance ids from the root, ending in the plane's id for a
   * section plane. Empty for the root. Ids are counted per container, so no two nodes share one.
   */
  path: number[];
  kind: 'root' | 'group' | 'instance' | 'section';
  id: number;
  name: string;
  hidden: boolean;
  /** A group's or instance's own lock. For a section plane: a group or instance it is in is locked. */
  locked: boolean;
  /** A section plane that is active, so it cuts. False for every other node. */
  cutting: boolean;
  tag?: number;
  /** This is the container being edited. */
  active: boolean;
  /** The edit context passes through (or ends at) this node. */
  onContext: boolean;
  /** Selected: a group, instance or section plane of the container being edited that is in the selection. */
  selected: boolean;
  children: OutlineNode[];
}

const MAX_DEPTH = 16;

/** An Outliner row's id: its path. The root's is empty. */
export const outlineKey = (path: readonly number[]): string => path.join('/');

/** The row a row is inside, or undefined for the root. */
export function outlineParent(key: string): string | undefined {
  if (key === '') return undefined;
  const cut = key.lastIndexOf('/');
  return cut < 0 ? '' : key.slice(0, cut);
}

/** The Outliner's rows as shown, in order: what the arrow keys move over. Below a closed item there are none. */
export function outlineItems(root: OutlineNode, isOpen: (path: readonly number[]) => boolean): RovingItem[] {
  const out: RovingItem[] = [];
  const walk = (node: OutlineNode, parent: string | undefined) => {
    const id = outlineKey(node.path);
    // As drawn: the root is always open, and an item with nothing inside neither opens nor closes.
    const canClose = node.kind !== 'root' && node.children.length > 0;
    const open = node.kind === 'root' || isOpen(node.path);
    const expanded = node.kind === 'root' ? (node.children.length ? true : undefined) : canClose ? open : undefined;
    out.push({ id, ...(parent !== undefined && { parent }), ...(expanded !== undefined && { expanded }) });
    if (open) for (const child of node.children) walk(child, id);
  };
  walk(root, undefined);
  return out;
}

/** The Outliner row that holds the tree's Tab stop: the focused one while shown, else what it was inside. */
export function outlineTabStop(items: readonly RovingItem[], focused: string | null): string {
  return (
    tabStop(
      items.map((item) => item.id),
      focused,
      outlineParent,
    ) ?? ''
  );
}

/** The scene tab that holds the strip's Tab stop: the focused one, else the current one, else the first. */
export function sceneTabStop(tabs: readonly SceneTab[], focused: string | null): string | null {
  const current = tabs.find((tab) => tab.current);
  return tabStop(
    tabs.map((tab) => String(tab.id)),
    focused,
    undefined,
    current && String(current.id),
  );
}

/** The swatch that holds the Materials list's Tab stop: the focused one, else the current one, else the first. */
export function materialTabStop(materials: readonly MaterialInfo[], focused: string | null): string | null {
  return tabStop(
    materials.map((m) => m.id),
    focused,
    undefined,
    materials.find((m) => m.current)?.id,
  );
}

/**
 * The Materials panel's Properties disclosure: the material whose properties show (the current one,
 * while open) and whether the button can be used (only while a material is current).
 */
export function materialProperties(
  materials: readonly MaterialInfo[],
  open: boolean,
): { shown: MaterialInfo | null; available: boolean } {
  const current = materials.find((m) => m.current) ?? null;
  return { shown: open ? current : null, available: current !== null };
}

/** The groups, instances and section planes selected in the container being edited, by id. */
export interface SelectedNodes {
  readonly groups: ReadonlySet<number>;
  readonly instances: ReadonlySet<number>;
  readonly sections: ReadonlySet<number>;
}

/** The Outliner paths of what is selected in the container at `context`, to tell what is newly selected. */
export function selectedPaths(context: readonly number[], selection: SelectedNodes): number[][] {
  return [...selection.groups, ...selection.instances, ...selection.sections].map((id) => [...context, id]);
}

/**
 * The tree of groups, component instances and section planes. An instance lists what its component
 * contains. Each container lists its planes after its groups and instances.
 */
export function buildOutline(model: Model, selection?: SelectedNodes): OutlineNode {
  const context = model.activeContext;
  const onContext = (path: readonly number[]) =>
    path.length <= context.length && path.every((id, i) => id === context[i]);
  const sameAsContext = (path: readonly number[]) => path.length === context.length && onContext(path);

  /** `underLock`: the container at `path` is a locked group or instance, or is inside one. */
  const children = (entities: Entities, path: number[], depth: number, underLock: boolean): OutlineNode[] => {
    if (depth >= MAX_DEPTH) return [];
    const out: OutlineNode[] = [];
    // Selection ids belong to the edited container: elsewhere the same id is another item.
    const here = sameAsContext(path) ? selection : undefined;
    for (const g of entities.groups.values()) {
      const p = [...path, g.id];
      out.push({
        path: p,
        kind: 'group',
        id: g.id,
        name: g.name,
        hidden: g.hidden,
        locked: g.locked,
        cutting: false,
        ...(g.tag !== undefined && { tag: g.tag }),
        active: sameAsContext(p),
        onContext: onContext(p),
        selected: here?.groups.has(g.id) ?? false,
        children: children(g.entities, p, depth + 1, underLock || g.locked),
      });
    }
    for (const i of entities.instances.values()) {
      const p = [...path, i.id];
      const definition = model.registry.definitions.get(i.definition);
      out.push({
        path: p,
        kind: 'instance',
        id: i.id,
        name: i.name,
        hidden: i.hidden,
        locked: i.locked,
        cutting: false,
        ...(i.tag !== undefined && { tag: i.tag }),
        active: sameAsContext(p),
        onContext: onContext(p),
        selected: here?.instances.has(i.id) ?? false,
        children: definition ? children(definition.entities, p, depth + 1, underLock || i.locked) : [],
      });
    }
    for (const s of entities.sections.values()) {
      out.push({
        path: [...path, s.id],
        kind: 'section',
        id: s.id,
        name: s.name,
        hidden: s.hidden ?? false,
        locked: underLock,
        cutting: s.active,
        active: false,
        onContext: false,
        selected: here?.sections.has(s.id) ?? false,
        children: [],
      });
    }
    return out;
  };

  return {
    path: [],
    kind: 'root',
    id: 0,
    name: 'Model',
    hidden: false,
    locked: false,
    cutting: false,
    active: context.length === 0,
    onContext: true,
    selected: false,
    children: children(model.root, [], 0, false),
  };
}

/** Finds an outline node by path. */
export function findNode(outline: OutlineNode, path: readonly number[]): OutlineNode | null {
  let node: OutlineNode | undefined = outline;
  for (const id of path) {
    node = node.children.find((c) => c.id === id);
    if (!node) return null;
  }
  return node;
}

// ----------------------------------------------------------------------------

export interface TagInfo {
  id: number;
  name: string;
  visible: boolean;
  /** Groups and instances using the tag, anywhere in the model. */
  count: number;
}

export function listTags(model: Model): TagInfo[] {
  const counts = new Map<number, number>();
  forEachContainer(model, (entities) => {
    for (const item of [...entities.groups.values(), ...entities.instances.values()]) {
      if (item.tag !== undefined) counts.set(item.tag, (counts.get(item.tag) ?? 0) + 1);
    }
  });
  return [...model.registry.tags.values()].map((t) => ({
    id: t.id,
    name: t.name,
    visible: t.visible,
    count: counts.get(t.id) ?? 0,
  }));
}

function countInstances(model: Model, definitionId: number): number {
  let n = 0;
  forEachContainer(model, (entities) => {
    for (const i of entities.instances.values()) if (i.definition === definitionId) n++;
  });
  return n;
}

/** Visits the root, every group's container and every used component definition once. */
function forEachContainer(model: Model, visit: (entities: Entities) => void): void {
  const seen = new Set<Entities>();
  const walk = (entities: Entities) => {
    if (seen.has(entities)) return;
    seen.add(entities);
    visit(entities);
    for (const g of entities.groups.values()) walk(g.entities);
    for (const i of entities.instances.values()) {
      const d = model.registry.definitions.get(i.definition);
      if (d) walk(d.entities);
    }
  };
  walk(model.root);
}

// ----------------------------------------------------------------------------

/** A material's texture as the panel shows it. */
export interface MaterialTextureInfo {
  /** A library pattern, or an image the person imported. */
  kind: 'pattern' | 'image';
  /** The library id of a pattern; undefined for an image. */
  pattern?: string;
  /** The image as a data URL (a reference to the model's string, not a copy); undefined for a pattern. */
  image?: string;
  /** An image's average colour, `#rrggbb`, when the file has it. */
  average?: string;
  /** The library's name for it ("Oak"), "Image" for an image, or the id as it is for a pattern this version lacks. */
  name: string;
  /** Whether it can be drawn: a texture of the library, or an image held as a PNG, JPEG or WebP data URL. Anything else shows the colour. */
  known: boolean;
  /** The size of one repeat (mm) and the quarter turn. */
  width: number;
  height: number;
  turned: boolean;
}

export interface MaterialInfo {
  id: string;
  name: string;
  color: string;
  opacity: number;
  /** Faces sides, groups and instances that use it, anywhere in the model. */
  uses: number;
  current: boolean;
  texture?: MaterialTextureInfo;
  /** The group the Group field shows: its own, or for a built-in texture without one the library's. Undefined for none. */
  group?: string;
  /**
   * The material's own group, as written in the file: what an edit compares with, as the one shown may
   * come from the library.
   */
  ownGroup?: string;
  /**
   * Whether Save to Textures is offered: its texture can be shown (see `canSaveTexture`). Worked out
   * for the current material only, the one whose properties show, as reading a picture is not free.
   */
  canSave: boolean;
}

/**
 * What the colour field of a material's properties is called. The colour of a material whose texture is
 * drawn multiplies the texture (white leaves it as it is), so it is a tint; of any other material it is
 * the colour its faces show.
 */
export function colourFieldLabel(texture: MaterialTextureInfo | undefined): 'Tint' | 'Colour' {
  return texture?.known ? 'Tint' : 'Colour';
}

/** A texture of the Textures list, as the panel's swatches show it. */
export interface ListedTexture {
  id: string;
  name: string;
  /** Its group; undefined for none (shown under Other). */
  group: string | undefined;
  color: string;
  opacity: number;
  texture: MaterialTextureInfo;
  /** It looks like the current material: the same texture, size, turn, colour and opacity. */
  current: boolean;
}

/** The textures in the order given, each marked when it looks like the current material. */
export function listTextures(
  entries: readonly { id: string; material: SavedMaterial }[],
  current: Material | undefined,
): ListedTexture[] {
  return entries.map(({ id, material }) => ({
    id,
    name: material.name,
    group: groupOf(material),
    color: material.color,
    opacity: material.opacity,
    texture: describeTexture(material.texture),
    current: current?.texture !== undefined && sameLook(material, current),
  }));
}

/** What a texture's thumbnail is called to assistive technology: its name and its group ("Oak, Wood", "cladding, Other"). */
export function listedTextureName(texture: Pick<ListedTexture, 'name' | 'group'>): string {
  return `${texture.name}, ${texture.group ?? NO_GROUP}`;
}

/** The choice that shows every group. */
export const ALL_GROUPS = 'All';

/** What the Textures section shows for the group chosen, and what it offers with it. */
export interface TexturesView {
  /** What the filter offers: All, then each group that holds a texture, in the order they are shown. */
  filters: string[];
  /** The filter in force: the one chosen, or All when no texture is in that group any more. */
  filter: string;
  /** The textures shown, by group (the known groups, the person's own by name, then Other), the oldest first within a group. */
  shown: ListedTexture[];
  /** Each group in `shown` with its textures, for the headings. */
  sections: { label: string; textures: ListedTexture[] }[];
  /** The list holds no texture at all: the grid gives way to a line saying how to add some. */
  empty: boolean;
  /** Remove Textures… is offered: the list holds some. */
  canRemove: boolean;
}

/** The Textures section for `textures` (oldest first) and the filter the person chose. */
export function texturesView(textures: readonly ListedTexture[], chosen: string): TexturesView {
  const groups = orderGroups(textures.map((t) => t.group));
  const filters = [ALL_GROUPS, ...groups.map((g) => g ?? NO_GROUP)];
  const filter = filters.includes(chosen) ? chosen : ALL_GROUPS;
  const sections = groups
    .filter((g) => filter === ALL_GROUPS || (g ?? NO_GROUP) === filter)
    .map((g) => ({ label: g ?? NO_GROUP, textures: textures.filter((t) => t.group === g) }));
  return {
    filters,
    filter,
    shown: sections.flatMap((section) => section.textures),
    sections,
    empty: textures.length === 0,
    canRemove: textures.length > 0,
  };
}

/**
 * What the Group field suggests: the known groups, then every other group in use (by the textures in
 * the list and by the model's materials), by name, with each spelling once whatever its letter case.
 */
export function groupSuggestions(used: Iterable<string | undefined>): string[] {
  const spelled = new Map<string, string>();
  for (const group of used) if (group) spelled.set(group.toLowerCase(), spelled.get(group.toLowerCase()) ?? group);
  const known = KNOWN_GROUPS.map((g) => g);
  const own = [...spelled.values()].filter((g) => !KNOWN_GROUPS.some((k) => k.toLowerCase() === g.toLowerCase()));
  return [...known, ...own.sort((a, b) => a.localeCompare(b))];
}

/** The texture of a material, described for the panel. */
export function describeTexture(texture: Texture): MaterialTextureInfo {
  if (isPatternTexture(texture)) {
    const info = textureInfo(texture.pattern);
    return {
      kind: 'pattern',
      pattern: texture.pattern,
      name: info?.name ?? texture.pattern,
      known: info !== undefined,
      width: texture.width,
      height: texture.height,
      turned: texture.turned === true,
    };
  }
  return {
    kind: 'image',
    image: texture.image,
    ...(texture.average !== undefined && { average: texture.average }),
    name: 'Image',
    known: isImageDataUrl(texture.image),
    width: texture.width,
    height: texture.height,
    turned: texture.turned === true,
  };
}

/**
 * The materials for the panel's swatch grid. With `inModelOnly`, only those something uses
 * (the current one always stays, so it can be seen and changed).
 */
export function listMaterials(model: Model, current: string | undefined, inModelOnly: boolean): MaterialInfo[] {
  const uses = new Map<string, number>();
  const count = (id: string | undefined) => {
    if (id) uses.set(id, (uses.get(id) ?? 0) + 1);
  };
  forEachContainer(model, (entities) => {
    for (const f of entities.faces.values()) {
      count(f.frontMaterial);
      count(f.backMaterial);
    }
    for (const item of [...entities.groups.values(), ...entities.instances.values()]) count(item.material);
  });
  return [...model.registry.materials.values()]
    .map((m) => ({
      id: m.id,
      name: m.name,
      color: m.color,
      opacity: m.opacity,
      uses: uses.get(m.id) ?? 0,
      current: m.id === current,
      canSave: m.id === current && canSaveTexture(m.texture),
      ...(m.texture && { texture: describeTexture(m.texture) }),
      ...(m.texture && groupOf(m) !== undefined && { group: groupOf(m) }),
      ...(m.group !== undefined && { ownGroup: m.group }),
    }))
    .filter((m) => !inModelOnly || m.uses > 0 || m.current);
}

// ---------------------------------------------------------------------- styles

export interface StylesView {
  /** The preset the current style matches, or null for a custom mix. */
  preset: string | null;
  presets: { name: string; active: boolean }[];
  switches: { key: keyof Style; label: string; on: boolean }[];
}

/** The Styles panel: the presets, which one is in use, and every switch. */
export function describeStyles(style: Readonly<Style>): StylesView {
  const current = presetOf(style)?.name ?? null;
  return {
    preset: current,
    presets: STYLE_PRESETS.map((p) => ({ name: p.name, active: p.name === current })),
    switches: STYLE_KEYS.map((key) => ({ key, label: STYLE_LABELS[key], on: style[key] })),
  };
}

// ------------------------------------------------------------------------ sun

export interface SunView {
  shadows: boolean;
  mode: Sun['mode'];
  date: string;
  /** The clock time as `HH:MM`. */
  time: string;
  minutes: number;
  latitude: number;
  longitude: number;
  utcOffset: number;
  north: number;
  /** Where the sun is, whichever way it is set (degrees). */
  azimuth: number;
  elevation: number;
  /** For example "Azimuth 180°, elevation 62°", or a note that the sun is down. */
  summary: string;
}

/** The Shadows panel: the sun setting, and where it puts the sun. */
export function describeSun(sun: Readonly<Sun>): SunView {
  const { azimuth, elevation } = sunAngles(sun);
  const hh = String(Math.floor(sun.minutes / 60) % 24).padStart(2, '0');
  const mm = String(Math.round(sun.minutes % 60)).padStart(2, '0');
  return {
    shadows: sun.shadows,
    mode: sun.mode,
    date: sun.date,
    time: `${hh}:${mm}`,
    minutes: sun.minutes,
    latitude: sun.latitude,
    longitude: sun.longitude,
    utcOffset: sun.utcOffset,
    north: sun.north,
    azimuth,
    elevation,
    summary:
      elevation <= 0
        ? 'The sun is below the horizon'
        : `Azimuth ${Math.round(azimuth)}°, elevation ${Math.round(elevation)}°`,
  };
}

// --------------------------------------------------------------------- scenes

export interface SceneTab {
  id: number;
  name: string;
  /** The scene applied or added last: Update, Rename, Delete and the arrows act on it. */
  current: boolean;
}

/** The scene tab strip, in tab order. */
export function describeScenes(scenes: readonly { id: number; name: string }[], current: number | null): SceneTab[] {
  return scenes.map((s) => ({ id: s.id, name: s.name, current: s.id === current }));
}

// ------------------------------------------------------------------ shortcuts

export interface ShortcutRow {
  id: CommandId;
  label: string;
  /** The current keys as shown, for example `["Ctrl+Y", "Ctrl+Shift+Z"]`. Empty when it has none. */
  keys: string[];
  /** The documented keys. */
  defaults: string[];
  changed: boolean;
}

export interface ShortcutGroup {
  name: string;
  rows: ShortcutRow[];
}

/** Every command with its current key, by group: the shortcut editor and the shortcut sheet. */
export function describeShortcuts(keymap: Keymap): ShortcutGroup[] {
  const groups = new Map<string, ShortcutRow[]>();
  for (const c of keymap.commands) {
    const keys = keymap.keysOf(c.id).map(comboLabel);
    const defaults = c.defaults.map(comboLabel);
    const row: ShortcutRow = { id: c.id, label: c.label, keys, defaults, changed: keys.join() !== defaults.join() };
    groups.set(c.group, [...(groups.get(c.group) ?? []), row]);
  }
  return [...groups].map(([name, rows]) => ({ name, rows }));
}

/** What assigning a recorded key would do: refused (with why), or allowed, naming the commands it would be taken from. */
export type ShortcutProposal = { refused: string } | { key: string; conflicts: { id: CommandId; label: string }[] };

export function proposeShortcut(keymap: Keymap, id: CommandId, combo: KeyCombo): ShortcutProposal {
  const reason = refusal(combo);
  if (reason) return { refused: reason };
  const labels = new Map(keymap.commands.map((c) => [c.id, c.label]));
  return {
    key: comboLabel(combo),
    conflicts: keymap.conflicts(id, combo).map((other) => ({ id: other, label: labels.get(other) ?? other })),
  };
}

/** A tooltip or menu label with the current key, for example "Line (L)". */
export function withKey(label: string, key: string | undefined): string {
  return key ? `${label} (${key})` : label;
}

// ---------------------------------------------------------------- preferences

/** The Preferences dialog's fields, as text, in the order it shows them. */
export interface PreferenceFields {
  unit: string;
  precisionMm: string;
  precisionCm: string;
  precisionM: string;
  circleSegments: string;
  polygonSides: string;
  arcSegments: string;
  autosaveSeconds: string;
  /** Degrees (`35`) or a focal length (`50mm`). */
  fov: string;
}

/** The dialog's starting text from the current settings. The field of view is shown as degrees and lens. */
export function describePreferences(
  unit: Unit,
  precision: Record<Unit, number>,
  values: Readonly<PreferenceValues>,
): PreferenceFields {
  return {
    unit,
    precisionMm: String(precision.mm),
    precisionCm: String(precision.cm),
    precisionM: String(precision.m),
    circleSegments: String(values.circleSegments),
    polygonSides: String(values.polygonSides),
    arcSegments: String(values.arcSegments),
    autosaveSeconds: String(values.autosaveSeconds),
    fov: `${Math.round(values.fov * 10) / 10}`,
  };
}

/** A focal length to show next to a field of view, for example "≈ 37mm lens". */
export function lensHint(fov: number): string {
  return `≈ ${Math.round(fovToFocalLength(fov))}mm lens`;
}

export type PreferencesResult =
  | { ok: true; unit: Unit; precision: Record<Unit, number>; values: PreferenceValues }
  | { ok: false; field: keyof PreferenceFields; error: string };

/** Checks the dialog's text. The first bad field is reported with a message for the person. */
export function readPreferences(fields: PreferenceFields): PreferencesResult {
  if (!isUnit(fields.unit)) return { ok: false, field: 'unit', error: 'Choose mm, cm or m.' };
  const whole = (field: keyof PreferenceFields, min: number, max: number, what: string): number | string => {
    const text = fields[field].trim();
    const n = Number(text);
    return text !== '' && Number.isInteger(n) && n >= min && n <= max
      ? n
      : `${what} must be a whole number from ${min} to ${max}.`;
  };
  const checks: [keyof PreferenceFields, number, number, string][] = [
    ['precisionMm', 0, 6, 'Decimals for mm'],
    ['precisionCm', 0, 6, 'Decimals for cm'],
    ['precisionM', 0, 6, 'Decimals for m'],
    ['circleSegments', ...PREFERENCE_LIMITS.circleSegments, 'Circle segments'],
    ['polygonSides', ...PREFERENCE_LIMITS.polygonSides, 'Polygon sides'],
    ['arcSegments', ...PREFERENCE_LIMITS.arcSegments, 'Arc segments'],
    ['autosaveSeconds', ...PREFERENCE_LIMITS.autosaveSeconds, 'The autosave interval'],
  ];
  const n: Partial<Record<keyof PreferenceFields, number>> = {};
  for (const [field, min, max, what] of checks) {
    const v = whole(field, min, max, what);
    if (typeof v === 'string') return { ok: false, field, error: v };
    n[field] = v;
  }
  const fov = parseFieldOfView(fields.fov);
  if (fov === null)
    return {
      ok: false,
      field: 'fov',
      error: 'The field of view is degrees from 1 to 120 (for example 35) or a focal length (for example 50mm).',
    };
  return {
    ok: true,
    unit: fields.unit,
    precision: { mm: n.precisionMm!, cm: n.precisionCm!, m: n.precisionM! },
    values: {
      circleSegments: n.circleSegments!,
      polygonSides: n.polygonSides!,
      arcSegments: n.arcSegments!,
      autosaveSeconds: n.autosaveSeconds!,
      fov,
    },
  };
}

// ------------------------------------------------------------------------ help

/** True when the model has nothing in it at all: no geometry, guides, notes, groups or components. */
export function isEmptyModel(model: Model): boolean {
  const root = model.root;
  return (
    !root.vertices.size &&
    !root.groups.size &&
    !root.instances.size &&
    !root.guides.size &&
    !root.notes.size &&
    !root.dimensions.size &&
    !root.sections.size
  );
}

/**
 * The hint an empty model shows: how to start, with the current keys. Null once
 * the model has anything in it, so it goes away with the first edge drawn.
 */
export function emptyHint(model: Model, keyOf: (id: CommandId) => string | undefined): string | null {
  if (!isEmptyModel(model)) return null;
  const key = (id: CommandId) => (keyOf(id) ? ` (${keyOf(id)})` : '');
  return `Draw a rectangle${key('tool:rectangle')} on the ground, then pull it up with Push/Pull${key('tool:pushpull')}. Type exact sizes at any time.`;
}

/** The About box: the app's name and version, and what it is. */
export function aboutLines(version: string): string[] {
  return [
    `Boxelino ${version}`,
    'Free 3D software for hobby enthusiasts: a push/pull modeller that runs in the browser.',
    'Built with three.js. Your models stay on your computer.',
  ];
}

/** A link in the About box, shown as "label: text". */
export interface AboutLink {
  label: string;
  text: string;
  href: string;
}

/** The About box: how to reach Boxelino. */
export function aboutLinks(): AboutLink[] {
  return [
    { label: 'Website', text: new URL(WEBSITE_URL).host, href: WEBSITE_URL },
    { label: 'Support', text: SUPPORT_EMAIL, href: `mailto:${SUPPORT_EMAIL}` },
    { label: 'Report a problem', text: 'GitHub Issues', href: ISSUES_URL },
  ];
}
