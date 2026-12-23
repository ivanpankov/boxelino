import { Box3, Group, Matrix4, type Mesh, type Object3D, type Plane, Vector2, Vector3 } from 'three';
import type { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import type { EntitySet } from '../app/EntitySet';
import { dimensionGeometry, noteGeometry } from '../core/Annotation';
import type { ChangeSet, Entities } from '../core/Entities';
import type { Model } from '../core/Model';
import { containerBounds } from '../core/ops/query';
import { sectionRectangle } from '../core/ops/section';
import { clippingPlaneOf } from '../core/Section';
import type { Material as FaceMaterial } from '../core/Material';
import {
  type ChunkLook,
  ContainerGeometry,
  type Look,
  type MaterialSet,
  applyMaterials,
  buildMaterialSet,
  colorMaterialSet,
  disposeMaterialSet,
} from './ContainerGeometry';
import type { EditPreview, PreviewSpec } from './EditPreview';
import { DEFAULT_STYLE, type Style, cloneStyle, sameStyle } from './Style';
import { SectionCuts } from './SectionCuts';
import { LAYER_SIZE, TextureLibrary } from './TextureLibrary';
import { createImageCodec } from './imageCodec';
import { setEdgeColors } from './edgePalette';
import type { Edge } from '../core/Edge';
import { LIGHT, type ViewportPalette } from './theme';
import {
  HaloLine,
  type HaloMaterials,
  colorHalo,
  haloMaterials,
  sectionPlaneObject,
  themeSectionPlanes,
  thickLineMaterial,
} from './thickLines';

/** Guide lines are infinite; they are drawn this far (mm) either side of their origin. */
export const GUIDE_REACH = 200_000;
const GUIDE_POINT_SIZE = 60;
const MAX_DEPTH = 32;
/** Lines in space are drawn after the opaque model and before translucent faces. */
const SPACE_ORDER = 0.5;
const CUT_WIDTH = 3;

/** A drawn place of a container: the scene node its meshes sit in, and the material set they are drawn with there. */
interface Placement {
  parent: Object3D;
  materials: MaterialSet;
}

/** A live preview part as drawn: a geometry that is never picked, and its copy under each placement of the edited container. */
interface PreviewPart {
  matrix: Matrix4;
  geometry: ContainerGeometry;
  holders: { holder: Group; materials: MaterialSet }[];
}

/** A group or instance a live preview moves or copies, and its drawn nodes with their own transforms. */
interface PreviewNode {
  id: number;
  matrix: Matrix4;
  copy: boolean;
  drawn: { node: Group; transform: Matrix4 }[];
}

const NO_IDS: ReadonlySet<number> = new Set();

/**
 * Draws the model: the root container's meshes directly, and every nested group and
 * component instance as a transformed copy of its container's meshes that shares the
 * same geometry. Everything outside the container being edited is dimmed. Only the
 * chunks that contain changed ids are rebuilt.
 */
export class ModelRenderer {
  readonly object = new Group();
  /** Draw (and let the Picker find) hidden and soft edges, in grey. */
  showHidden = false;
  /** Draw (and let the Picker find) construction guides. */
  showGuides = true;
  /** Draw (and let the Picker find) section planes. */
  showSectionPlanes = true;
  /** Draw the thick lines where the active section planes cut faces (a style switch). */
  showSectionCuts = true;
  /** Section planes are drawn with a translucent fill; X-ray and hidden line styles keep only the border. */
  fillSectionPlanes = true;

  /** The textures faces are drawn with, shared by every container and material set. */
  private readonly textures = new TextureLibrary(LAYER_SIZE, {
    images: createImageCodec(),
    // An image layer is filled once the image has been read: nothing is rebuilt, the view only draws again.
    onUpdate: () => this.requestRender(),
  });
  private readonly materialSets = new Map<string, MaterialSet>();
  /** The colour a painted group or instance gives each material set's unpainted faces, for a theme change. */
  private readonly inheritedOf = new WeakMap<MaterialSet, FaceMaterial>();
  /**
   * A colour a person is trying on one material (`previewMaterialColor`): drawn, never written to the
   * model. Every place that reads a material's colour for drawing goes through `drawnColor`.
   */
  private colourPreview: { id: string; color: string } | null = null;
  private palette: Readonly<ViewportPalette> = LIGHT;
  private readonly geometries = new Map<Entities, ContainerGeometry>();
  private readonly rootGeometry: ContainerGeometry;
  private tree = new Group();
  private selectionKey = '';

  private readonly guideMaterials = haloMaterials('guide', LIGHT, { dash: [120, 80] });
  private guideLines: HaloLine | null = null;
  private readonly dimensionMaterials = haloMaterials('ink', LIGHT);
  private dimensionLines: HaloLine | null = null;
  /** The boxes around selected groups and instances. */
  private readonly boxMaterials = haloMaterials('selectionSpace', LIGHT);
  private readonly cutMaterial: LineMaterial = thickLineMaterial(CUT_WIDTH);
  private readonly cuts = new SectionCuts(this.cutMaterial);
  /** Whether any container has an active section plane: then geometry edits also redraw the cuts. */
  private sectioned = false;
  private readonly outlines = new Map<number, { key: string; corners: Vector3[] }>();
  /** Material sets used by the last tree build, so the ones a moved section plane left behind are freed. */
  private usedSets = new Set<string>();
  private currentStyle: Style = cloneStyle(DEFAULT_STYLE);
  private readonly resolution = new Vector2(1, 1);
  /** Where each container is drawn, refilled by each tree build: the live preview draws its parts there. */
  private placements = new Map<Entities, Placement[]>();
  /** The drawn nodes of the edited container's groups and instances, by id, refilled by each tree build. */
  private childNodes = new Map<number, { node: Group; transform: Matrix4 }[]>();
  private live: { container: Entities; parts: PreviewPart[]; nodes: PreviewNode[] } | null = null;
  private liveStale = false;

  /** The live edit preview tools draw through (`ToolContext.preview`). */
  readonly preview: EditPreview = ((renderer: ModelRenderer): EditPreview => ({
    show: (spec) => renderer.showPreview(spec),
    placePart: (index, matrix) => renderer.placePreviewPart(index, matrix),
    rebuildPart: (index, entities) => renderer.rebuildPreviewPart(index, entities),
    placeNode: (index, matrix) => renderer.placePreviewNode(index, matrix),
    clear: () => renderer.clearPreview(),
    get showing() {
      return renderer.live !== null;
    },
    get stale() {
      return renderer.liveStale;
    },
  }))(this);

  constructor(
    private readonly model: Model,
    private readonly selection: EntitySet,
    private readonly hover: EntitySet,
    private readonly requestRender: () => void,
  ) {
    this.colorLines();
    this.rootGeometry = this.geometryFor(model.root);
    this.object.add(this.rootGeometry.object, this.tree, this.cuts.object);
    this.applyRootMaterials();

    model.onChange((changes) => {
      this.onModelChange(changes);
      this.requestRender();
    });
    model.onContextChange(() => {
      this.dropStalePreview();
      this.applyRootMaterials();
      this.outlines.clear();
      this.rebuildTree();
      this.rebuildGuides();
      this.rebuildDimensions();
      this.paint();
      this.requestRender();
    });
    const repaint = () => {
      if (this.selectionKey !== this.currentSelectionKey()) this.rebuildTree();
      this.paint();
      this.requestRender();
    };
    selection.onChange(repaint);
    hover.onChange(repaint);
    this.rebuildTree();
    this.rebuildGuides();
    this.rebuildDimensions();
  }

  /** Thick lines are sized in pixels: call when the canvas size changes. */
  setResolution(width: number, height: number): void {
    this.resolution.set(width, height);
    this.cutMaterial.resolution.set(width, height);
    for (const set of this.materialSets.values()) set.profile.resolution.set(width, height);
  }

  /**
   * Draws the model in a theme's colours. Only colours are written: no geometry is rebuilt, and the
   * model, its style and the undo history are not touched.
   */
  setTheme(palette: Readonly<ViewportPalette>): void {
    if (palette === this.palette) return;
    this.palette = palette;
    this.colorLines();
    for (const set of this.materialSets.values())
      colorMaterialSet(set, palette, this.look(), this.drawnInherited(this.inheritedOf.get(set)));
    for (const geometry of this.geometries.values()) geometry.setTheme(palette);
    for (const part of this.live?.parts ?? []) part.geometry.setTheme(palette);
    this.requestRender();
  }

  /** Colours the edges, and the lines drawn beside the model's own geometry. */
  private colorLines(): void {
    const { palette, currentStyle } = this;
    setEdgeColors(palette, currentStyle.hiddenLine);
    for (const materials of [this.guideMaterials, this.dimensionMaterials, this.boxMaterials])
      colorHalo(materials, palette);
    themeSectionPlanes(palette);
    // Cut lines lie on faces: they are drawn as the edges are.
    this.cutMaterial.color.setHex(currentStyle.hiddenLine ? palette.hiddenLineEdge : palette.edge);
  }

  /** The display style being drawn. */
  get style(): Readonly<Style> {
    return this.currentStyle;
  }

  /**
   * Draws the model in another style. Only how things are drawn changes: the model and the undo
   * history are not touched.
   */
  setStyle(style: Readonly<Style>): void {
    if (sameStyle(style, this.currentStyle)) return;
    this.currentStyle = cloneStyle(style);
    for (const set of this.materialSets.values()) disposeMaterialSet(set);
    this.materialSets.clear();
    this.colorLines(); // before the profile lines take their colours
    for (const geometry of this.geometries.values()) geometry.setLook(this.chunkLook());
    for (const part of this.live?.parts ?? []) part.geometry.setLook(this.chunkLook());
    this.showSectionCuts = style.sectionCuts;
    this.fillSectionPlanes = !style.hiddenLine;
    this.rebuildTree();
    this.rebuildCuts();
    this.paint();
    this.requestRender();
  }

  private look(): Look {
    const s = this.currentStyle;
    return { edges: s.edges, profiles: s.profiles, backEdges: s.backEdges, hiddenLine: s.hiddenLine, xray: s.xray };
  }

  private chunkLook(): ChunkLook {
    const s = this.currentStyle;
    return { plain: s.monochrome || s.hiddenLine, profiles: s.profiles, hiddenLine: s.hiddenLine };
  }

  setShowSectionPlanes(show: boolean): void {
    if (show === this.showSectionPlanes) return;
    this.showSectionPlanes = show;
    this.rebuildTree();
    this.requestRender();
  }

  setShowSectionCuts(show: boolean): void {
    if (show === this.showSectionCuts) return;
    this.showSectionCuts = show;
    this.currentStyle.sectionCuts = show;
    this.rebuildCuts();
    this.requestRender();
  }

  /** The corners of a section plane's drawn rectangle, in the edited container's space. Empty when it does not exist. */
  sectionOutline(id: number): Vector3[] {
    const entities = this.model.activeEntities;
    const section = entities.sections.get(id);
    if (!section) return [];
    const key = `${entities.revision}|${section.origin}|${section.normal}`;
    const cached = this.outlines.get(id);
    if (cached?.key === key) return cached.corners;
    const corners = sectionRectangle(entities, section);
    this.outlines.set(id, { key, corners });
    return corners;
  }

  /** Face meshes of the container being edited, to ray-cast for face picking, front/back pairs. */
  get faceMeshes(): Mesh[] {
    return this.geometryFor(this.model.activeEntities).faceMeshes;
  }

  faceIdOfTriangle(index: number, meshIndex = 0): number | undefined {
    return this.geometryFor(this.model.activeEntities).faceIdOfTriangle(index, meshIndex);
  }

  /**
   * The groups and instances the live preview has moved away, by id, when `container` is the one
   * it edits: they are not drawn where the model has them. Copied ones stay there.
   */
  previewMovedNodes(container: Entities): ReadonlySet<number> {
    const live = this.live;
    if (!live || live.container !== container) return NO_IDS;
    return new Set(live.nodes.filter((node) => !node.copy).map((node) => node.id));
  }

  /** The faces and edges of the edited container that the live preview hides: not picked, and hiding nothing. */
  get previewHidden(): { faces: ReadonlySet<number>; edges: ReadonlySet<number> } {
    return this.geometryFor(this.model.activeEntities).suppressed;
  }

  /**
   * The live preview's faces in the edited container's space, which hide the snaps behind them. Each
   * mesh's world matrix is its part's matrix.
   */
  get previewOccluders(): Mesh[] {
    const live = this.live;
    if (!live || live.container !== this.model.activeEntities) return [];
    return live.parts.flatMap((part) =>
      part.geometry.occluders.map((mesh) => {
        mesh.matrixWorld.copy(part.matrix);
        return mesh;
      }),
    );
  }

  /**
   * Builds the picking structures not built yet, for every container, until `deadline` (a
   * `performance.now()` time). True when all are built. For idle time after a file opens.
   */
  prepareSome(deadline: number): boolean {
    for (const geometry of this.geometries.values()) if (!geometry.prepareSome(deadline)) return false;
    return true;
  }

  /** Face meshes of any container, in that container's own space (they are not placed in the scene). */
  faceMeshesOf(entities: Entities): Mesh[] {
    return this.geometryFor(entities).faceMeshes;
  }

  /** The edges drawn as thick profile lines in a container (for tests). */
  profileEdgeIdsOf(entities: Entities): number[] {
    return this.geometryFor(entities).profileEdgeIds;
  }

  faceIdOfTriangleIn(entities: Entities, index: number, meshIndex = 0): number | undefined {
    return this.geometryFor(entities).faceIdOfTriangle(index, meshIndex);
  }

  setShowHidden(show: boolean): void {
    if (show === this.showHidden) return;
    this.showHidden = show;
    for (const geometry of this.geometries.values()) geometry.rebuildEdges();
    for (const part of this.live?.parts ?? []) part.geometry.rebuildEdges();
    this.rebuildTree();
    this.paint();
    this.requestRender();
  }

  setShowGuides(show: boolean): void {
    if (show === this.showGuides) return;
    this.showGuides = show;
    this.rebuildGuides();
    this.requestRender();
  }

  /** Whether an edge is drawn and pickable right now. */
  isShown(edge: { visible: boolean }): boolean {
    return edge.visible || this.showHidden;
  }

  /** The bounds of everything in the model, nested containers included, in world space. */
  bounds(): Box3 | null {
    return containerBounds(this.model.root);
  }

  // ----------------------------------------------------------------- changes

  private onModelChange(changes: ChangeSet): void {
    this.dropStalePreview();
    const trying = this.colourPreview;
    if (
      trying &&
      (changes.reset || changes.changedMaterials.has(trying.id) || !this.model.registry.materials.has(trying.id))
    )
      this.previewMaterialColor(trying.id, null);
    const container = changes.container ?? this.model.root;
    const geometry = this.geometries.get(container) ?? (container === this.model.root ? this.rootGeometry : null);
    geometry?.update(changes);
    // A material's colour and texture are baked into the faces of every container that might use it.
    if (changes.changedMaterials.size || changes.reset) this.textures.release(this.model.registry.materials);
    if (changes.changedMaterials.size) for (const g of this.geometries.values()) g.rebuild();
    const structural =
      changes.reset ||
      container !== this.model.root ||
      changes.changedGroups.size > 0 ||
      changes.changedInstances.size > 0 ||
      changes.changedDefinitions.size > 0 ||
      changes.changedTags.size > 0 ||
      changes.changedMaterials.size > 0 ||
      changes.changedSections.size > 0;
    if (changes.changedSections.size && container === this.model.root) this.applyRootMaterials();
    if (structural) this.rebuildTree();
    // Cut lines: everything again when planes or the tree changed, else only the faces this edit touched.
    if (structural) this.rebuildCuts();
    else if (this.cuts.active) this.cuts.update(changes);
    const active = container === this.model.activeEntities;
    if (active && (changes.reset || changes.addedGuides.size || changes.removedGuides.size)) this.rebuildGuides();
    if (active || this.dimensionLines) this.rebuildDimensions();
    // Rebuilt chunks paint their own selection and hover colours; the rest are unchanged, so a
    // local edit does not repaint the whole model. Structural changes repaint everything.
    if (structural) this.paint();
  }

  private applyRootMaterials(): MaterialSet {
    const materials = this.materialSet(this.model.activeContext.length > 0, undefined, this.rootPlanes());
    this.rootGeometry.setMaterials(materials);
    return materials;
  }

  /** The root's active section plane as a clipping plane, if it has one. */
  private rootPlanes(): Plane[] {
    const active = this.model.root.activeSection;
    return active ? [clippingPlaneOf(active)] : [];
  }

  private geometryFor(entities: Entities): ContainerGeometry {
    let geometry = this.geometries.get(entities);
    if (!geometry) {
      geometry = new ContainerGeometry(
        entities,
        this.materialSet(false),
        (edge) => this.isShown(edge),
        this.chunkLook(),
        { palette: this.palette, textures: this.textures, colorOf: this.drawnColor },
      );
      this.geometries.set(entities, geometry);
    }
    return geometry;
  }

  /**
   * A material set for a dimmed or full-strength container, with the colour a painted group
   * passes to its unpainted faces and the section planes that cut it.
   */
  private materialSet(dimmed: boolean, inheritedId?: string, planes: Plane[] = []): MaterialSet {
    const plain = this.currentStyle.monochrome || this.currentStyle.hiddenLine;
    const inherited: FaceMaterial | undefined =
      inheritedId && !plain ? this.model.registry.materials.get(inheritedId) : undefined;
    const clip = planes.map((p) => `${p.normal.toArray().join(',')},${p.constant}`).join(';');
    // A textured material gives its set the textured variant of the face material (its size and turn are in the library's table, not here).
    const inheritedSlot = inherited ? this.textures.slotFor(inherited) : 0;
    const key = `${dimmed ? 'd' : 'n'}|${inherited ? `${inherited.id}|${inherited.color}|${inherited.opacity}${inheritedSlot ? `|t${inheritedSlot}` : ''}` : ''}|${clip}`;
    this.usedSets.add(key);
    let set = this.materialSets.get(key);
    if (!set) {
      set = buildMaterialSet(
        dimmed,
        this.drawnInherited(inherited),
        planes,
        this.look(),
        this.resolution,
        this.palette,
        {
          uniforms: this.textures.uniforms,
          inheritedSlot,
        },
      );
      if (inherited) this.inheritedOf.set(set, inherited);
      this.materialSets.set(key, set);
    }
    return set;
  }

  /** The colour a material is drawn in: the one being tried on it, else its own. */
  private readonly drawnColor = (material: FaceMaterial): string =>
    this.colourPreview?.id === material.id ? this.colourPreview.color : material.color;

  /** A painted group's material as its unpainted faces are drawn now. */
  private drawnInherited(material: FaceMaterial | undefined): FaceMaterial | undefined {
    return material && this.colourPreview?.id === material.id
      ? { ...material, color: this.colourPreview.color }
      : material;
  }

  /**
   * Draws material `id` in `color` while a person tries colours on it, or in its own colour again
   * with null. Only the colours of the faces that use it are rewritten (and the sets of the groups and
   * instances painted with it): no geometry is rebuilt, and the model, its revision and the undo
   * history are not touched, so nothing saved or exported has the colour. One material at a time; it
   * ends by itself when the material is gone or the model is reset.
   */
  previewMaterialColor(id: string, color: string | null): void {
    const next = color !== null && this.model.registry.materials.has(id) ? { id, color } : null;
    const was = this.colourPreview;
    if (was?.id === next?.id && was?.color === next?.color) return;
    this.colourPreview = next;
    const ids = new Set([was?.id, next?.id]);
    ids.delete(undefined);
    for (const touched of ids as Set<string>) {
      for (const geometry of this.geometries.values()) geometry.recolorMaterial(touched);
      for (const part of this.live?.parts ?? []) part.geometry.recolorMaterial(touched);
      for (const set of this.materialSets.values()) {
        const inherited = this.inheritedOf.get(set);
        if (inherited?.id === touched) colorMaterialSet(set, this.palette, this.look(), this.drawnInherited(inherited));
      }
    }
    this.requestRender();
  }

  private isEditable(path: readonly number[]): boolean {
    return startsWith(path, this.model.activeContext);
  }

  /** Selection and hover colours go on the container being edited only. */
  private paint(): void {
    const active = this.model.activeEntities;
    for (const [entities, geometry] of this.geometries) {
      if (entities === active) geometry.paint(this.selection, this.hover);
      else geometry.paint(null, null);
    }
    for (const part of this.live?.parts ?? []) part.geometry.paint(this.selection, this.hover);
  }

  private currentSelectionKey(): string {
    return `${[...this.selection.groups].join(',')}|${[...this.selection.instances].join(',')}|${[...this.selection.sections].join(',')}|${[...this.hover.sections].join(',')}`;
  }

  // -------------------------------------------------------------------- tree

  /** Rebuilds the transformed copies of every nested container. */
  private rebuildTree(): void {
    this.detachPreview();
    this.placements = new Map();
    this.childNodes = new Map();
    this.object.remove(this.tree);
    this.tree = new Group();
    this.object.add(this.tree);
    // Keep the order stable (root, tree, cut lines, then annotations), whatever was added since.
    const children = this.object.children;
    children.splice(children.indexOf(this.tree), 1);
    children.splice(1, 0, this.tree);
    this.selectionKey = this.currentSelectionKey();
    const reachable = new Set<Entities>([this.model.root]);
    const used = this.usedSets;
    this.usedSets = new Set();
    this.placements.set(this.model.root, [{ parent: this.tree, materials: this.applyRootMaterials() }]);
    this.sectioned = this.model.root.activeSection !== undefined;
    this.addSectionPlanes(this.model.root, this.tree, []);
    this.addChildren(this.model.root, this.tree, [], reachable, 0, undefined, new Matrix4(), this.rootPlanes());
    for (const [entities, geometry] of this.geometries) {
      if (reachable.has(entities)) continue;
      geometry.dispose();
      this.geometries.delete(entities);
    }
    for (const key of used) {
      if (this.usedSets.has(key)) continue;
      const set = this.materialSets.get(key);
      if (set && !key.endsWith('|')) {
        // Only clipped sets come and go with section planes; the plain ones are kept for reuse.
        disposeMaterialSet(set);
        this.materialSets.delete(key);
      }
    }
    this.attachPreview();
  }

  /** The section planes of a container, drawn in its space (`parent` is placed there). */
  private addSectionPlanes(entities: Entities, parent: Group, path: readonly number[]): void {
    if (!this.showSectionPlanes || !entities.sections.size) return;
    const editing = samePath(path, this.model.activeContext);
    for (const section of entities.sections.values()) {
      if (section.hidden) continue; // it still cuts: only the rectangle goes
      const corners = editing ? this.sectionOutline(section.id) : sectionRectangle(entities, section);
      const look =
        editing && this.selection.sections.has(section.id)
          ? 'selected'
          : editing && this.hover.sections.has(section.id)
            ? 'hover'
            : section.active
              ? 'active'
              : 'inactive';
      parent.add(sectionPlaneObject(corners, look, this.fillSectionPlanes));
    }
  }

  private addChildren(
    entities: Entities,
    parent: Group,
    path: number[],
    reachable: Set<Entities>,
    depth: number,
    inherited: string | undefined,
    world: Matrix4,
    planes: Plane[],
  ): void {
    if (depth >= MAX_DEPTH) return;
    const registry = this.model.registry;
    const editing = samePath(path, this.model.activeContext);
    // Every drawn node of the edited container's children, under each of its placements.
    const children = entities === this.model.activeEntities ? this.childNodes : null;
    const record = (id: number, transform: Matrix4, node: Group) => {
      if (!children) return;
      const list = children.get(id) ?? [];
      list.push({ node, transform });
      children.set(id, list);
    };
    const hidden = (item: { hidden: boolean; tag?: number }) =>
      item.hidden || (item.tag !== undefined && registry.tags.get(item.tag)?.visible === false);

    for (const group of entities.groups.values()) {
      if (hidden(group)) continue;
      const node = this.addNode(
        parent,
        group.entities,
        group.transform,
        [...path, group.id],
        editing && this.selection.groups.has(group.id),
        reachable,
        depth,
        group.material ?? inherited,
        world,
        planes,
      );
      record(group.id, group.transform, node);
    }
    for (const instance of entities.instances.values()) {
      const definition = registry.definitions.get(instance.definition);
      if (!definition || hidden(instance)) continue;
      const node = this.addNode(
        parent,
        definition.entities,
        instance.transform,
        [...path, instance.id],
        editing && this.selection.instances.has(instance.id),
        reachable,
        depth,
        instance.material ?? inherited,
        world,
        planes,
      );
      record(instance.id, instance.transform, node);
    }
  }

  private addNode(
    parent: Group,
    entities: Entities,
    transform: Matrix4,
    path: number[],
    selected: boolean,
    reachable: Set<Entities>,
    depth: number,
    inherited: string | undefined,
    parentWorld: Matrix4,
    parentPlanes: Plane[],
  ): Group {
    reachable.add(entities);
    const node = new Group();
    node.matrixAutoUpdate = false;
    node.matrix.copy(transform);
    const world = parentWorld.clone().multiply(transform);
    const own = entities.activeSection;
    const planes = own ? [...parentPlanes, clippingPlaneOf(own).applyMatrix4(world)] : parentPlanes;
    if (own) this.sectioned = true;

    // A copy of the container's meshes that shares their geometry, so every instance of a
    // definition costs no extra buffers. Dimmed unless it is the edited container or inside it.
    const copy = this.geometryFor(entities).object.clone(true);
    const materials = this.materialSet(!this.isEditable(path), inherited, planes);
    applyMaterials(copy, materials);
    node.add(copy);
    const placements = this.placements.get(entities) ?? [];
    placements.push({ parent: node, materials });
    this.placements.set(entities, placements);
    this.addSectionPlanes(entities, node, path);

    if (selected) {
      const box = containerBounds(entities);
      if (box) node.add(boxLines(box, this.boxMaterials));
    }
    this.addChildren(entities, node, path, reachable, depth + 1, inherited, world, planes);
    parent.add(node);
    return node;
  }

  // ------------------------------------------------------------ live preview

  private showPreview(spec: PreviewSpec): void {
    this.dropPreview();
    this.liveStale = false;
    const container = this.model.activeEntities;
    this.geometryFor(container).suppress(spec.hiddenFaces ?? [], spec.hiddenEdges ?? []);
    const parts = (spec.parts ?? []).map((part): PreviewPart => ({
      matrix: part.matrix?.clone() ?? new Matrix4(),
      geometry: this.partGeometry(part.entities),
      holders: [],
    }));
    const nodes = (spec.nodes ?? []).map((node): PreviewNode => ({
      id: node.id,
      matrix: node.matrix.clone(),
      copy: node.copy ?? false,
      drawn: [],
    }));
    this.live = { container, parts, nodes };
    this.attachPreview();
    this.requestRender();
  }

  private placePreviewPart(index: number, matrix: Matrix4): void {
    const part = this.live?.parts[index];
    if (!part) return;
    part.matrix.copy(matrix);
    for (const { holder } of part.holders) setMatrix(holder, matrix);
    this.requestRender();
  }

  /** A preview part's geometry: never picked, painted with the selection and hover (the part keeps the model's ids). */
  private partGeometry(entities: Entities): ContainerGeometry {
    const geometry = new ContainerGeometry(
      entities,
      this.materialSet(false),
      (edge) => this.isShown(edge),
      this.chunkLook(),
      {
        pickable: false,
        palette: this.palette,
        isLoose: (edge) => this.isLooseInModel(edge),
        textures: this.textures,
        colorOf: this.drawnColor,
      },
    );
    geometry.paint(this.selection, this.hover);
    return geometry;
  }

  /**
   * Whether a preview part's edge has no face. A part can hold an edge without the faces on it (a
   * moved edge of a stretched face), so the model's edge of the same ends answers where there is one.
   */
  private isLooseInModel(edge: Edge): boolean {
    const own = this.model.activeEntities.edges.get(edge.id);
    const same = own && own.start.id === edge.start.id && own.end.id === edge.end.id;
    return (same ? own : edge).faces.size === 0;
  }

  private rebuildPreviewPart(index: number, entities?: Entities): void {
    const part = this.live?.parts[index];
    if (!part) return;
    if (entities && entities !== part.geometry.entities) {
      part.geometry.dispose();
      part.geometry = this.partGeometry(entities);
    } else {
      part.geometry.rebuild();
      part.geometry.paint(this.selection, this.hover);
    }
    // Each holder draws a copy of the geometry's meshes, which the rebuild replaced.
    for (const { holder, materials } of part.holders) {
      holder.clear();
      holder.add(this.partCopy(part, materials));
    }
    this.requestRender();
  }

  private placePreviewNode(index: number, matrix: Matrix4): void {
    const node = this.live?.nodes[index];
    if (!node) return;
    node.matrix.copy(matrix);
    for (const drawn of node.drawn) setMatrix(drawn.node, matrix.clone().multiply(drawn.transform));
    this.requestRender();
  }

  private clearPreview(): void {
    this.liveStale = false;
    if (!this.live) return;
    this.dropPreview();
    this.requestRender();
  }

  /** A model or context change: the preview's ids may no longer mean what they meant, so it goes. */
  private dropStalePreview(): void {
    if (!this.live) return;
    this.dropPreview();
    this.liveStale = true;
  }

  private dropPreview(): void {
    const live = this.live;
    if (!live) return;
    this.detachPreview();
    this.geometries.get(live.container)?.unsuppress();
    for (const part of live.parts) part.geometry.dispose();
    this.live = null;
  }

  /** Puts the preview's parts under every placement of the edited container, and moves or copies its nodes. */
  private attachPreview(): void {
    const live = this.live;
    if (!live) return;
    for (const part of live.parts) {
      for (const { parent, materials } of this.placements.get(live.container) ?? []) {
        const holder = new Group();
        holder.userData.livePreview = true;
        holder.matrixAutoUpdate = false;
        setMatrix(holder, part.matrix);
        holder.add(this.partCopy(part, materials));
        parent.add(holder);
        part.holders.push({ holder, materials });
      }
    }
    for (const node of live.nodes) {
      for (const { node: drawn, transform } of this.childNodes.get(node.id) ?? []) {
        const target = node.copy ? drawn.clone(true) : drawn;
        if (node.copy) {
          target.userData.livePreview = true;
          drawn.parent?.add(target);
        }
        setMatrix(target, node.matrix.clone().multiply(transform));
        node.drawn.push({ node: target, transform });
      }
    }
  }

  /** Takes the preview out of the scene graph and puts moved nodes back. */
  private detachPreview(): void {
    const live = this.live;
    if (!live) return;
    for (const part of live.parts) {
      for (const { holder } of part.holders) holder.removeFromParent();
      part.holders = [];
    }
    for (const node of live.nodes) {
      for (const drawn of node.drawn) {
        if (node.copy) drawn.node.removeFromParent();
        else setMatrix(drawn.node, drawn.transform);
      }
      node.drawn = [];
    }
  }

  /** A copy of a part's meshes, sharing their geometry, drawn with a placement's materials. */
  private partCopy(part: PreviewPart, materials: MaterialSet): Group {
    const copy = part.geometry.object.clone(true);
    applyMaterials(copy, materials);
    return copy;
  }

  // ---------------------------------------------------------------- sections

  /** The cut segments drawn, in world space (flat). For tests and the performance pass. */
  get cutPositions(): number[] {
    return this.cuts.positions();
  }

  /** The thick lines where the active section planes cut faces, in world space. */
  private rebuildCuts(): void {
    if (!this.sectioned || !this.showSectionCuts) this.cuts.clear();
    else this.cuts.rebuild(this.model, true);
  }

  // ------------------------------------------------------------- annotations

  /** Extension lines, dimension lines, end ticks and text leaders of the container being edited. */
  private rebuildDimensions(): void {
    if (this.dimensionLines) {
      this.object.remove(this.dimensionLines);
      this.dimensionLines.dispose();
      this.dimensionLines = null;
    }
    const entities = this.model.activeEntities;
    const positions: number[] = [];
    const seg = (a: Vector3, b: Vector3) => positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (const dimension of entities.dimensions.values()) {
      const g = dimensionGeometry(entities, dimension);
      if (!g) continue;
      seg(g.a, g.lineA);
      seg(g.b, g.lineB);
      seg(g.lineA, g.lineB);
      // Ticks: a short stroke across each end of the dimension line, tilted 45° out of the line.
      const along = g.lineB.clone().sub(g.lineA);
      if (along.lengthSq() < 1e-9) continue;
      along.normalize();
      const out = new Vector3(...dimension.offset);
      const tick = Math.min(80, Math.max(10, g.length * 0.03));
      const across =
        out.lengthSq() > 1e-9 ? out.normalize() : new Vector3().crossVectors(along, new Vector3(0, 0, 1)).normalize();
      const slash = along.clone().add(across).normalize().multiplyScalar(tick);
      for (const end of [g.lineA, g.lineB]) seg(end.clone().sub(slash), end.clone().add(slash));
    }
    // Text leaders: a line from the text to its anchor, with a small arrowhead at the anchor.
    for (const note of entities.notes.values()) {
      const { position, target } = noteGeometry(entities, note);
      if (!target) continue;
      seg(position, target);
      const back = position.clone().sub(target);
      const length = back.length();
      if (length < 1e-6) continue;
      back.divideScalar(length);
      const head = Math.min(80, length * 0.2);
      const side = new Vector3().crossVectors(back, new Vector3(0, 0, 1));
      if (side.lengthSq() < 1e-9) side.set(1, 0, 0);
      side.normalize();
      for (const sign of [1, -1])
        seg(
          target,
          target
            .clone()
            .addScaledVector(back, head)
            .addScaledVector(side, sign * head * 0.35),
        );
    }
    if (!positions.length) return;
    const lines = new HaloLine(this.dimensionMaterials, SPACE_ORDER).setSegments(positions);
    this.placeInContext(lines);
    this.object.add(lines);
    this.dimensionLines = lines;
  }

  /** Dashed lines for guide lines, small crosses (and the dashed lead-in) for guide points. */
  private rebuildGuides(): void {
    if (this.guideLines) {
      this.object.remove(this.guideLines);
      this.guideLines.dispose();
      this.guideLines = null;
    }
    const entities = this.model.activeEntities;
    if (!this.showGuides || !entities.guides.size) return;
    const positions: number[] = [];
    const seg = (a: Vector3, b: Vector3) => positions.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (const guide of entities.guides.values()) {
      if (guide.kind === 'line') {
        seg(
          guide.origin.clone().addScaledVector(guide.dir, -GUIDE_REACH),
          guide.origin.clone().addScaledVector(guide.dir, GUIDE_REACH),
        );
      } else {
        const p = guide.position;
        for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]) {
          seg(p.clone().addScaledVector(axis, -GUIDE_POINT_SIZE), p.clone().addScaledVector(axis, GUIDE_POINT_SIZE));
        }
        if (guide.from) seg(guide.from, p);
      }
    }
    const lines = new HaloLine(this.guideMaterials, SPACE_ORDER).setSegments(positions);
    this.placeInContext(lines);
    this.object.add(lines);
    this.guideLines = lines;
  }

  /** Annotations live in the edited container's space; this puts them where it is. */
  private placeInContext(lines: Object3D): void {
    lines.matrixAutoUpdate = false;
    lines.matrix.copy(this.model.activeTransform);
  }
}

/** Sets a node's matrix (nodes here do not compose their matrix from position, rotation and scale). */
function setMatrix(node: Object3D, matrix: Matrix4): void {
  node.matrix.copy(matrix);
  node.matrixWorldNeedsUpdate = true;
}

/** True when `path` is the edit context or lies inside it: only that part of the model is drawn at full strength. */
function startsWith(path: readonly number[], prefix: readonly number[]): boolean {
  return prefix.length <= path.length && prefix.every((id, i) => id === path[i]);
}

function samePath(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** The twelve edges of a box, in the selection colour. */
function boxLines(box: Box3, materials: HaloMaterials): HaloLine {
  const { min, max } = box;
  const c = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const corners = [
    c(min.x, min.y, min.z),
    c(max.x, min.y, min.z),
    c(max.x, max.y, min.z),
    c(min.x, max.y, min.z),
    c(min.x, min.y, max.z),
    c(max.x, min.y, max.z),
    c(max.x, max.y, max.z),
    c(min.x, max.y, max.z),
  ];
  const pairs = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ] as const;
  const positions = pairs.flatMap(([a, b]) => [...corners[a]!.toArray(), ...corners[b]!.toArray()]);
  const lines = new HaloLine(materials, SPACE_ORDER).setSegments(positions);
  lines.userData.selectionBox = true;
  return lines;
}
