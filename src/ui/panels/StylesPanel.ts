import type { Style } from '../../render/Style';
import { Panel } from './Panel';
import type { StylesView } from './viewModels';

export interface StylesHost {
  view(): StylesView;
  choosePreset(name: string): void;
  toggle(key: keyof Style): void;
}

/** Styles: presets and the individual display switches. */
export class StylesPanel extends Panel {
  constructor(private readonly host: StylesHost) {
    super('Styles');
    this.refresh();
  }

  refresh(): void {
    this.redraw(() => this.build());
  }

  private build(): void {
    const view = this.host.view();
    const presets = document.createElement('div');
    presets.className = 'panel-chips';
    for (const p of view.presets)
      presets.appendChild(
        this.button(p.name, `Use the ${p.name} style`, () => this.host.choosePreset(p.name), p.active, p.name),
      );
    const switches = document.createElement('ul');
    switches.className = 'outline';
    for (const s of view.switches) {
      const li = document.createElement('li');
      const row = document.createElement('div');
      row.className = 'outline-row';
      const name = document.createElement('span');
      name.className = 'outline-name';
      name.textContent = s.label;
      row.append(
        this.button(
          s.on ? '●' : '○',
          s.on ? `Turn ${s.label.toLowerCase()} off` : `Turn ${s.label.toLowerCase()} on`,
          () => this.host.toggle(s.key),
          s.on,
          s.label,
        ),
        name,
      );
      li.appendChild(row);
      switches.appendChild(li);
    }
    const custom = document.createElement('div');
    custom.className = 'panel-empty';
    custom.textContent = view.preset ? `Style: ${view.preset}` : 'Style: custom';
    this.body.replaceChildren(presets, custom, switches);
  }
}
