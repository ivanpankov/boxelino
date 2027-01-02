/**
 * One-line summaries of tool calls for the assistant pane's rows, with lengths in the display unit,
 * for example "Push/pull face 12 by 0.750m".
 */
export function describeCall(name: string, input: unknown, format: (mm: number) => string): string {
  const i = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const num = (key: string) => (typeof i[key] === 'number' ? (i[key] as number) : undefined);
  const str = (key: string) => (typeof i[key] === 'string' ? (i[key] as string) : undefined);
  const vec = (key: string) => (isVec(i[key]) ? (i[key] as number[]) : undefined);
  const length = (v: number[] | undefined) => (v ? format(Math.hypot(v[0]!, v[1]!, v[2]!)) : '?');
  const angle = (key: string) => `${round(num(key) ?? 0)}°`;
  const named = (key: string) => (str(key) ? ` "${str(key)}"` : '');
  const id = (key: string) => num(key) ?? '?';

  switch (name) {
    case 'get_model_summary':
      return 'Read the model summary';
    case 'list_entities':
      return `List ${str('kind') ?? 'entities'}`;
    case 'list_textures':
      return 'List the textures';
    case 'get_selection':
      return 'Read the selection';
    case 'find_faces':
      return vec('normal') ? `Find faces facing [${vec('normal')!.map(round).join(', ')}]` : 'Find faces';
    case 'draw_lines': {
      const count = Array.isArray(i.points) ? i.points.length - (i.closed ? 0 : 1) : 0;
      return `Draw ${i.closed ? 'a closed shape of ' : ''}${plural(count, 'line')}`;
    }
    case 'draw_rectangle':
      return `Draw a rectangle ${length(vec('side_a'))} × ${length(vec('side_b'))}`;
    case 'draw_circle':
      return `Draw a circle, radius ${format(num('radius') ?? 0)}`;
    case 'draw_polygon':
      return `Draw a ${num('sides') ? `${num('sides')}-sided ` : ''}polygon, radius ${format(num('radius') ?? 0)}`;
    case 'draw_arc': {
      const c = vec('center');
      const s = vec('start');
      const radius = c && s ? format(Math.hypot(s[0]! - c[0]!, s[1]! - c[1]!, s[2]! - c[2]!)) : '?';
      return `Draw a ${angle('angle_degrees')} arc, radius ${radius}`;
    }
    case 'push_pull':
      return `Push/pull face ${id('face')} by ${format(num('distance') ?? 0)}`;
    case 'offset':
      return `Offset face ${id('face')} by ${format(num('distance') ?? 0)}`;
    case 'sweep':
      return `Sweep: face ${id('profile')} along ${plural(Array.isArray(i.path) ? i.path.length : 0, 'edge')}`;
    case 'move':
      return `${i.copy || (num('copies') ?? 1) > 1 ? 'Copy' : 'Move'} ${target(i)} by ${length(vec('vector'))}${times(i)}`;
    case 'rotate':
      return `${i.copy || (num('copies') ?? 1) > 1 ? 'Copy' : 'Rotate'} ${target(i)} by ${angle('angle_degrees')}${times(i)}`;
    case 'scale':
      return `Scale ${target(i)} by ${(vec('factors') ?? []).map(round).join(' × ')}`;
    case 'fillet': {
      const what = Array.isArray(i.edges) ? target({ edges: i.edges }) : `a corner of face ${id('face')}`;
      return `${num('segments') === 1 ? 'Chamfer' : 'Round'} ${what} by ${format(num('radius') ?? 0)}`;
    }
    case 'loop_cut': {
      const cuts = num('cuts') ?? 1;
      return `${cuts > 1 ? `${cuts} loop cuts` : 'Loop cut'} from edge ${id('edge')}`;
    }
    case 'erase':
      return `Erase ${target(i)}`;
    case 'make_group':
      return `Make group${named('name')} of ${target(i)}`;
    case 'make_component':
      return `Make component${named('name')} of ${target(i)}`;
    case 'explode':
      return `Explode ${target(i)}`;
    case 'rename':
      return `Rename ${str('kind') === 'instance' ? 'component' : 'group'} ${id('id')} to "${str('name') ?? ''}"`;
    case 'enter_context':
      return `Open group ${id('id')} for editing`;
    case 'leave_context':
      return 'Close the group being edited';
    case 'create_material':
      return `New material${named('name')}${str('texture') ? ` (${str('texture')})` : ''}`;
    case 'paint':
      return `Paint ${target(i)} with ${str('material') ?? '?'}`;
    case 'set_view':
      return (
        [str('view') && `Set the ${str('view')} view`, i.zoom_extents && 'zoom to fit'].filter(Boolean).join(', ') ||
        'Set the view'
      );
    case 'capture_view':
      return 'Look at the view';
    default:
      return name;
  }
}

/** "face 12", "3 faces and group 4", "the solid of face 9". */
function target(i: Record<string, unknown>): string {
  const parts: string[] = [];
  const add = (key: string, one: string) => {
    const ids = Array.isArray(i[key]) ? (i[key] as unknown[]) : [];
    if (ids.length === 1) parts.push(`${one} ${ids[0]}`);
    else if (ids.length > 1) parts.push(`${ids.length} ${one}s`);
  };
  add('faces', 'face');
  add('edges', 'edge');
  add('groups', 'group');
  add('instances', 'component');
  if (typeof i.connected_to_face === 'number') parts.push(`the solid of face ${i.connected_to_face}`);
  if (!parts.length) return 'nothing';
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

function times(i: Record<string, unknown>): string {
  const copies = typeof i.copies === 'number' ? i.copies : 1;
  return copies > 1 ? ` (×${copies})` : '';
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function isVec(v: unknown): boolean {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number');
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}
