import type { ViewMode } from '../input/types';
import { parseFieldOfView } from '../units/parse';
import { ORBIT_CURSOR, ORBIT_ICON } from './orbitCursor';
import { PAN_CURSOR, PAN_ICON } from './panCursor';
import type { Tool, ToolContext } from './Tool';

interface NavigationToolOptions {
  id: string;
  label: string;
  shortcut: string;
  mode: ViewMode;
  cursor: string;
  icon: string;
  status: string;
  vcbLabel?: string;
}

/**
 * Orbit, Pan and Zoom. The left-button drag itself is turned into camera intents by
 * InputManager (`navigation` tells it which); these tools carry the metadata and the
 * status text, and Zoom also accepts a field of view or a focal length in the measurements box.
 */
export class NavigationTool implements Tool {
  readonly id: string;
  readonly label: string;
  readonly shortcut: string;
  readonly navigation: ViewMode;
  readonly cursor: string;
  readonly icon: string;
  private readonly status: string;
  private readonly vcb: string;
  private ctx: ToolContext | null = null;

  constructor(o: NavigationToolOptions) {
    this.id = o.id;
    this.label = o.label;
    this.shortcut = o.shortcut;
    this.navigation = o.mode;
    this.cursor = o.cursor;
    this.icon = o.icon;
    this.status = o.status;
    this.vcb = o.vcbLabel ?? '';
  }

  activate(ctx: ToolContext): void {
    this.ctx = ctx;
  }
  deactivate(): void {
    this.ctx = null;
  }
  onPointerDown(): void {}
  onPointerMove(): void {}
  onPointerUp(): void {}
  cancel(): void {}
  statusText(): string {
    return this.status;
  }
  vcbLabel(): string {
    return this.vcb;
  }

  /** Zoom tool: `45` or `45°` sets the vertical field of view; `35mm` a focal length on 35 mm film. */
  onVcbInput(text: string): boolean {
    if (this.navigation !== 'zoom' || !this.ctx) return false;
    const deg = parseFieldOfView(text);
    if (deg === null) return false;
    this.ctx.camera.setFov(deg);
    return true;
  }
}

const icon = {
  orbit: ORBIT_ICON,
  pan: PAN_ICON,
  zoom: '<circle cx="10" cy="10" r="6"/><path d="M15 15l6 6M10 7v6M7 10h6"/>',
};

export function createNavigationTools(): NavigationTool[] {
  return [
    new NavigationTool({
      id: 'orbit',
      label: 'Orbit',
      shortcut: 'o',
      mode: 'orbit',
      cursor: ORBIT_CURSOR,
      icon: icon.orbit,
      status: 'Drag to orbit. Shift: pan. Scroll: zoom. Middle button always orbits.',
    }),
    new NavigationTool({
      id: 'pan',
      label: 'Pan',
      shortcut: 'h',
      mode: 'pan',
      cursor: PAN_CURSOR,
      icon: icon.pan,
      status: 'Drag to pan. Scroll: zoom. Middle button orbits.',
    }),
    new NavigationTool({
      id: 'zoom',
      label: 'Zoom',
      shortcut: 'z',
      mode: 'zoom',
      cursor: 'zoom-in',
      icon: icon.zoom,
      status: 'Drag up or down to zoom. Type a field of view in degrees (45) or a focal length (35mm).',
      vcbLabel: 'Field of view',
    }),
  ];
}
