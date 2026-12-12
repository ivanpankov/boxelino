import type { Effort } from '../agent/ChatSession';
import { ASSISTANT_EFFORTS, ASSISTANT_MODELS, BRIDGE_PORTS, parseBridgePort } from '../app/AssistantSettings';
import { THEME_LABELS, THEME_SOURCES, type ThemeSource } from '../app/Theme';
import { UI_SCALES } from '../app/UiScale';
import { UNITS } from '../units/units';
import { labelDialog } from './Dialog';
import { type PreferenceFields, type PreferencesResult, lensHint, readPreferences } from './panels/viewModels';

/** The AI assistant section: the key, the model and the effort. */
export interface AssistantFields {
  apiKey: string;
  model: string;
  effort: Effort;
}

/** The Claude Code section: the switch and the port. */
export interface BridgeFields {
  bridge: boolean;
  bridgePort: number;
}

/** The Updates section: only in the desktop app that can update itself. */
export interface UpdateFields {
  checkAtStart: boolean;
}

type Accepted = Extract<PreferencesResult, { ok: true }> & {
  assistant: AssistantFields;
  bridge: BridgeFields;
  theme: ThemeSource;
  /** The UI scale in percent. */
  uiScale: number;
  /** Present when the dialog had the Updates section. */
  updates?: UpdateFields;
};

const LABELS: Record<keyof PreferenceFields, string> = {
  unit: 'Display unit',
  precisionMm: 'Decimals for mm',
  precisionCm: 'Decimals for cm',
  precisionM: 'Decimals for m',
  circleSegments: 'Circle segments',
  polygonSides: 'Polygon sides',
  arcSegments: 'Arc segments',
  autosaveSeconds: 'Autosave after (seconds)',
  fov: 'Field of view (° or mm lens)',
};

/**
 * The Preferences dialog: the theme, the UI scale, the display unit and decimals per unit, default
 * segment counts, the autosave interval and the field of view (degrees, or a focal length such
 * as `50mm`), the AI assistant's key, model and effort, and whether Claude Code may control this
 * tab, on which port. Resolves to the checked values, or null when cancelled.
 */
export function preferencesDialog(
  initial: PreferenceFields,
  assistant: AssistantFields,
  bridge: BridgeFields,
  theme: ThemeSource,
  uiScale: number,
  updates: UpdateFields | null = null,
  parent: HTMLElement = document.body,
): Promise<Accepted | null> {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'dialog dialog-wide';
    const form = document.createElement('form');
    form.method = 'dialog';
    const title = document.createElement('h2');
    title.textContent = 'Preferences';
    labelDialog(dialog, title);
    const grid = document.createElement('div');
    grid.className = 'dialog-form';
    const error = document.createElement('p');
    error.className = 'dialog-error';
    error.setAttribute('role', 'alert');

    const themeLabel = document.createElement('label');
    themeLabel.textContent = 'Theme';
    const themeSelect = document.createElement('select');
    for (const source of THEME_SOURCES) themeSelect.add(new Option(THEME_LABELS[source], source));
    themeSelect.value = theme;
    themeSelect.id = themeLabel.htmlFor = 'pref-theme';
    grid.append(themeLabel, themeSelect);

    const scaleLabel = document.createElement('label');
    scaleLabel.textContent = 'UI scale';
    const scaleSelect = document.createElement('select');
    for (const percent of UI_SCALES) scaleSelect.add(new Option(`${percent} %`, String(percent)));
    scaleSelect.value = String(uiScale);
    scaleSelect.id = scaleLabel.htmlFor = 'pref-uiScale';
    grid.append(scaleLabel, scaleSelect);

    const controls = {} as Record<keyof PreferenceFields, HTMLInputElement | HTMLSelectElement>;
    for (const key of Object.keys(LABELS) as (keyof PreferenceFields)[]) {
      const label = document.createElement('label');
      label.textContent = LABELS[key];
      let control: HTMLInputElement | HTMLSelectElement;
      if (key === 'unit') {
        const select = document.createElement('select');
        for (const u of UNITS) select.add(new Option(u, u));
        control = select;
      } else {
        const input = document.createElement('input');
        input.type = 'text';
        input.inputMode = key === 'fov' ? 'text' : 'numeric';
        control = input;
      }
      control.value = initial[key];
      control.id = label.htmlFor = `pref-${key}`;
      controls[key] = control;
      grid.append(label, control);
    }
    const hint = document.createElement('span');
    hint.className = 'dialog-note';
    const showHint = () => {
      const checked = readPreferences(read());
      hint.textContent = checked.ok ? lensHint(checked.values.fov) : '';
    };
    grid.append(document.createElement('span'), hint);
    controls.fov.addEventListener('input', showHint);

    // AI assistant
    const section = document.createElement('h3');
    section.className = 'dialog-span';
    section.textContent = 'AI assistant';
    const keyLabel = document.createElement('label');
    keyLabel.textContent = 'Anthropic API key';
    const keyRow = document.createElement('div');
    keyRow.className = 'dialog-row';
    const key = document.createElement('input');
    key.type = 'password';
    key.autocomplete = 'off';
    key.spellcheck = false;
    key.placeholder = 'sk-ant-…';
    key.value = assistant.apiKey;
    key.id = keyLabel.htmlFor = 'pref-apiKey';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove';
    remove.title = 'Forget the key';
    remove.setAttribute('aria-label', 'Remove the API key');
    const syncRemove = () => (remove.disabled = !key.value);
    remove.addEventListener('click', () => {
      key.value = '';
      syncRemove();
      key.focus();
    });
    key.addEventListener('input', syncRemove);
    syncRemove();
    keyRow.append(key, remove);
    const keyNote = document.createElement('span');
    keyNote.className = 'dialog-note dialog-span';
    keyNote.textContent =
      'Stored in this browser only, never in your files. Requests go from this page straight to Anthropic and are billed to this key.';
    const modelLabel = document.createElement('label');
    modelLabel.textContent = 'Model';
    const model = document.createElement('select');
    for (const m of ASSISTANT_MODELS) model.add(new Option(m.label, m.id));
    model.value = assistant.model;
    model.id = modelLabel.htmlFor = 'pref-model';
    const effortLabel = document.createElement('label');
    effortLabel.textContent = 'Effort';
    const effort = document.createElement('select');
    for (const e of ASSISTANT_EFFORTS) effort.add(new Option(e, e));
    effort.value = assistant.effort;
    effort.id = effortLabel.htmlFor = 'pref-effort';
    grid.append(section, keyLabel, keyRow, keyNote, modelLabel, model, effortLabel, effort);

    // Claude Code
    const bridgeSection = document.createElement('h3');
    bridgeSection.className = 'dialog-span';
    bridgeSection.textContent = 'Claude Code';
    const allowLabel = document.createElement('label');
    allowLabel.textContent = 'Let Claude Code control this tab';
    const allow = document.createElement('input');
    allow.type = 'checkbox';
    allow.checked = bridge.bridge;
    allow.id = allowLabel.htmlFor = 'pref-bridge';
    const portLabel = document.createElement('label');
    portLabel.textContent = 'Port';
    const port = document.createElement('input');
    port.type = 'text';
    port.inputMode = 'numeric';
    port.value = String(bridge.bridgePort);
    port.id = portLabel.htmlFor = 'pref-bridgePort';
    const bridgeNote = document.createElement('span');
    bridgeNote.className = 'dialog-note dialog-span';
    bridgeNote.textContent =
      "For the boxelino MCP server in this project's .mcp.json; it must use the same port. Only pages and programs on this computer can connect.";
    grid.append(bridgeSection, allowLabel, allow, portLabel, port, bridgeNote);

    // Updates: only where the app can replace itself, and off until the person turns it on.
    let checkAtStart: HTMLInputElement | null = null;
    if (updates) {
      const updatesSection = document.createElement('h3');
      updatesSection.className = 'dialog-span';
      updatesSection.textContent = 'Updates';
      const checkLabel = document.createElement('label');
      checkLabel.textContent = 'Check for updates when Boxelino starts';
      checkAtStart = document.createElement('input');
      checkAtStart.type = 'checkbox';
      checkAtStart.checked = updates.checkAtStart;
      checkAtStart.id = checkLabel.htmlFor = 'pref-checkUpdates';
      const updatesNote = document.createElement('span');
      updatesNote.className = 'dialog-note dialog-span';
      updatesNote.textContent =
        'Off until you turn it on. Boxelino then asks GitHub, once at start-up, whether a newer version exists, and tells you only if there is one. Nothing is downloaded until you agree. Help → Check for Updates… works either way.';
      grid.append(updatesSection, checkLabel, checkAtStart, updatesNote);
    }

    const buttons = document.createElement('div');
    buttons.className = 'dialog-buttons';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    const ok = document.createElement('button');
    ok.type = 'submit';
    ok.textContent = 'OK';
    ok.className = 'primary';
    buttons.append(cancel, ok);
    form.append(title, grid, error, buttons);
    dialog.appendChild(form);

    function read(): PreferenceFields {
      return Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c.value])) as unknown as PreferenceFields;
    }
    const done = (result: Accepted | null) => {
      dialog.close();
      dialog.remove();
      resolve(result);
    };
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const result = readPreferences(read());
      if (!result.ok) {
        error.textContent = result.error;
        controls[result.field].focus();
        return;
      }
      const bridgePort = parseBridgePort(port.value);
      if (bridgePort === null) {
        error.textContent = `The port must be a whole number from ${BRIDGE_PORTS.min} to ${BRIDGE_PORTS.max}.`;
        port.focus();
        return;
      }
      done({
        ...result,
        assistant: { apiKey: key.value.trim(), model: model.value, effort: effort.value as Effort },
        bridge: { bridge: allow.checked, bridgePort },
        theme: themeSelect.value as ThemeSource,
        uiScale: Number(scaleSelect.value),
        ...(checkAtStart && { updates: { checkAtStart: checkAtStart.checked } }),
      });
    });
    cancel.addEventListener('click', () => done(null));
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      done(null);
    });
    showHint();
    parent.appendChild(dialog);
    dialog.showModal();
    themeSelect.focus();
  });
}
