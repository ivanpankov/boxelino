import type { Sun } from '../../render/sun';
import { releaseFocus } from '../focus';
import { Panel } from './Panel';
import type { SunView } from './viewModels';

export interface ShadowsHost {
  view(): SunView;
  update(patch: Partial<Sun>): void;
}

/**
 * Shadows: shadows on or off, and the sun from a date, time and place (with the
 * north angle), or set directly with azimuth and elevation. The controls are built once and only
 * their values are refreshed, so dragging a slider is never interrupted.
 */
export class ShadowsPanel extends Panel {
  private readonly controls: Record<string, HTMLInputElement | HTMLSelectElement> = {};
  private readonly summary = document.createElement('div');
  private readonly timeRows: HTMLElement[] = [];
  private readonly directRows: HTMLElement[] = [];

  constructor(private readonly host: ShadowsHost) {
    super('Shadows');
    const shadows = this.input('shadows', 'checkbox', (el) => ({ shadows: (el as HTMLInputElement).checked }));
    const mode = document.createElement('select');
    mode.add(new Option('Date and time', 'time'));
    mode.add(new Option('Azimuth and elevation', 'direct'));
    this.watch('mode', mode, () => ({ mode: mode.value as Sun['mode'] }));

    this.body.append(
      this.row('Shadows', shadows),
      this.row('Sun from', mode),
      ...this.group(this.timeRows, [
        this.row(
          'Date',
          this.input('date', 'date', (el) => (el.value ? { date: el.value } : {})),
        ),
        this.row(
          'Time',
          this.input('minutes', 'range', (el) => ({ minutes: Number(el.value) }), { min: 0, max: 1439, step: 5 }),
        ),
        this.row(
          'Latitude',
          this.input('latitude', 'number', (el) => numeric(el, 'latitude', -90, 90), { min: -90, max: 90, step: 0.1 }),
        ),
        this.row(
          'Longitude',
          this.input('longitude', 'number', (el) => numeric(el, 'longitude', -180, 180), {
            min: -180,
            max: 180,
            step: 0.1,
          }),
        ),
        this.row(
          'UTC offset',
          this.input('utcOffset', 'number', (el) => numeric(el, 'utcOffset', -14, 14), {
            min: -14,
            max: 14,
            step: 0.5,
          }),
        ),
        this.row(
          'North angle',
          this.input('north', 'number', (el) => numeric(el, 'north', -360, 360), { min: -360, max: 360, step: 1 }),
        ),
      ]),
      ...this.group(this.directRows, [
        this.row(
          'Azimuth',
          this.input('azimuth', 'range', (el) => ({ azimuth: Number(el.value) }), { min: 0, max: 360, step: 1 }),
        ),
        this.row(
          'Elevation',
          this.input('elevation', 'range', (el) => ({ elevation: Number(el.value) }), { min: 0, max: 90, step: 1 }),
        ),
      ]),
      this.summary,
    );
    this.summary.className = 'panel-empty';
    this.refresh();
  }

  refresh(): void {
    const v = this.host.view();
    const set = (key: string, value: string | boolean) => {
      const el = this.controls[key];
      if (!el || el === document.activeElement) return; // leave a control the person is using alone
      if (typeof value === 'boolean') (el as HTMLInputElement).checked = value;
      else el.value = value;
    };
    set('shadows', v.shadows);
    set('mode', v.mode);
    set('date', v.date);
    set('minutes', String(v.minutes));
    set('latitude', String(v.latitude));
    set('longitude', String(v.longitude));
    set('utcOffset', String(v.utcOffset));
    set('north', String(v.north));
    set('azimuth', String(Math.round(v.azimuth)));
    set('elevation', String(Math.round(Math.max(0, v.elevation))));
    for (const row of this.timeRows) row.hidden = v.mode !== 'time';
    for (const row of this.directRows) row.hidden = v.mode !== 'direct';
    this.summary.textContent = `${v.mode === 'time' ? `${v.time} · ` : ''}${v.summary}`;
  }

  private input(
    key: string,
    type: string,
    read: (el: HTMLInputElement) => Partial<Sun>,
    range?: { min: number; max: number; step: number },
  ): HTMLInputElement {
    const el = document.createElement('input');
    el.type = type;
    if (range) {
      el.min = String(range.min);
      el.max = String(range.max);
      el.step = String(range.step);
    }
    this.watch(key, el, () => read(el));
    return el;
  }

  private watch(key: string, el: HTMLInputElement | HTMLSelectElement, read: () => Partial<Sun>): void {
    this.controls[key] = el;
    el.addEventListener(
      el instanceof HTMLSelectElement || (el as HTMLInputElement).type === 'checkbox' ? 'change' : 'input',
      () => {
        // After a mouse click on the switch, Space is the Select tool again.
        if (el instanceof HTMLInputElement && el.type === 'checkbox') releaseFocus(el);
        const patch = read();
        if (Object.keys(patch).length) this.host.update(patch);
      },
    );
  }

  private row(label: string, control: HTMLElement): HTMLElement {
    const row = document.createElement('label');
    row.className = 'panel-field';
    const text = document.createElement('span');
    text.className = 'panel-name';
    text.textContent = label;
    row.append(text, control);
    return row;
  }

  private group(into: HTMLElement[], rows: HTMLElement[]): HTMLElement[] {
    into.push(...rows);
    return rows;
  }
}

function numeric(
  el: HTMLInputElement,
  key: 'latitude' | 'longitude' | 'utcOffset' | 'north',
  min: number,
  max: number,
): Partial<Sun> {
  const v = Number(el.value);
  return el.value !== '' && Number.isFinite(v) && v >= min && v <= max ? { [key]: v } : {};
}
