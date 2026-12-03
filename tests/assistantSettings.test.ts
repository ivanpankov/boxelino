import { describe, expect, it } from 'vitest';
import {
  AssistantSettings,
  BRIDGE_PORTS,
  DEFAULT_ASSISTANT,
  PANE_WIDTH,
  parseBridgePort,
} from '../src/app/AssistantSettings';
import { AUTOSAVE_DELAY_MS, Autosave, type Scheduler } from '../src/app/Autosave';
import { Model } from '../src/core/Model';
import { addEdge } from '../src/core/ops/addEdge';
import { type ViewState, write } from '../src/io/format';
import { MemoryPlatform } from '../src/io/platform/MemoryPlatform';
import { P } from './helpers';

const KEY = 'sk-ant-api03-secret-test-key';

describe('AssistantSettings', () => {
  it('starts with the defaults: no key, Opus 5.5, high effort, pane closed', () => {
    const settings = new AssistantSettings(new MemoryPlatform().prefs);
    expect(settings.values).toEqual(DEFAULT_ASSISTANT);
    expect(settings.hasKey).toBe(false);
    expect(settings.session).toEqual({ model: 'claude-opus-5-5', effort: 'high' });
  });

  it('survives a reload', () => {
    const platform = new MemoryPlatform();
    new AssistantSettings(platform.prefs).update({
      apiKey: `  ${KEY} `,
      model: 'claude-sonnet-5-5',
      effort: 'xhigh',
      paneOpen: true,
      paneWidth: 500,
    });
    const reloaded = new AssistantSettings(platform.prefs);
    expect(reloaded.values).toEqual({
      apiKey: KEY,
      model: 'claude-sonnet-5-5',
      effort: 'xhigh',
      paneOpen: true,
      paneWidth: 500,
      bridge: false,
      bridgePort: 47321,
    });
    expect(reloaded.hasKey).toBe(true);
  });

  it('Remove the key: it is gone after a reload', () => {
    const platform = new MemoryPlatform();
    const settings = new AssistantSettings(platform.prefs);
    settings.update({ apiKey: KEY });
    let told = 0;
    settings.onChange(() => told++);
    settings.removeKey();
    expect(told).toBe(1);
    expect(new AssistantSettings(platform.prefs).hasKey).toBe(false);
    expect(platform.prefs.get('boxelino.assistant')).not.toContain(KEY);
  });

  it('falls back to the defaults for corrupt JSON, and value by value for bad values', () => {
    const platform = new MemoryPlatform();
    platform.prefs.set('boxelino.assistant', '{not json');
    expect(new AssistantSettings(platform.prefs).values).toEqual(DEFAULT_ASSISTANT);

    platform.prefs.set(
      'boxelino.assistant',
      JSON.stringify({ apiKey: 42, model: 'gpt-9', effort: 'max', paneOpen: 'yes', paneWidth: 5000 }),
    );
    expect(new AssistantSettings(platform.prefs).values).toEqual({ ...DEFAULT_ASSISTANT, paneWidth: PANE_WIDTH.max });
    platform.prefs.set('boxelino.assistant', JSON.stringify({ paneWidth: 10, effort: 'low' }));
    expect(new AssistantSettings(platform.prefs).values).toMatchObject({ paneWidth: PANE_WIDTH.min, effort: 'low' });
  });

  it('has the Claude Code bridge off on port 47321 by default', () => {
    const settings = new AssistantSettings(new MemoryPlatform().prefs);
    expect(settings.values.bridge).toBe(false);
    expect(settings.values.bridgePort).toBe(47321);
  });

  it('remembers the bridge switch and port across a reload', () => {
    const platform = new MemoryPlatform();
    new AssistantSettings(platform.prefs).update({ bridge: true, bridgePort: 48000 });
    expect(new AssistantSettings(platform.prefs).values).toMatchObject({ bridge: true, bridgePort: 48000 });
  });

  it('corrects out-of-range and non-number ports, and a non-boolean switch', () => {
    const platform = new MemoryPlatform();
    const settings = new AssistantSettings(platform.prefs);
    settings.update({ bridgePort: 80 });
    expect(settings.values.bridgePort).toBe(BRIDGE_PORTS.min);
    settings.update({ bridgePort: 70000 });
    expect(settings.values.bridgePort).toBe(BRIDGE_PORTS.max);
    settings.update({ bridgePort: 48000.6 });
    expect(settings.values.bridgePort).toBe(48001);
    platform.prefs.set('boxelino.assistant', JSON.stringify({ bridge: 'on', bridgePort: 'abc' }));
    expect(new AssistantSettings(platform.prefs).values).toMatchObject({ bridge: false, bridgePort: 47321 });
    platform.prefs.set('boxelino.assistant', JSON.stringify({ bridgePort: Number.NaN }));
    expect(new AssistantSettings(platform.prefs).values.bridgePort).toBe(47321);
  });

  it('loads settings saved before the bridge existed with the bridge defaults', () => {
    const platform = new MemoryPlatform();
    const old = { apiKey: KEY, model: 'claude-haiku-5-5', effort: 'low', paneOpen: true, paneWidth: 400 };
    platform.prefs.set('boxelino.assistant', JSON.stringify(old));
    expect(new AssistantSettings(platform.prefs).values).toEqual({ ...old, bridge: false, bridgePort: 47321 });
  });

  it('works without storage', () => {
    const settings = new AssistantSettings(null);
    settings.update({ apiKey: KEY });
    expect(settings.hasKey).toBe(true);
  });

  it('Not in the file: neither a saved document nor an autosave contains the key', async () => {
    const platform = new MemoryPlatform();
    new AssistantSettings(platform.prefs).update({ apiKey: KEY });
    const model = new Model();
    addEdge(model.root, P(0, 0), P(1000, 0));
    const view: ViewState = {
      unit: 'm',
      precision: { mm: 0, cm: 1, m: 3 },
      camera: { target: [0, 0, 0], yaw: 0, elevation: 0.3, distance: 5000, mode: 'perspective' },
    };
    expect(write(model, view)).not.toContain(KEY);

    let pending: (() => void) | null = null;
    const clock: Scheduler = { set: (callback) => (pending = callback), clear: () => (pending = null) };
    const autosave = new Autosave(
      platform,
      { serialize: () => write(model, view), name: () => 'Untitled', dirty: () => true },
      clock,
      AUTOSAVE_DELAY_MS,
    );
    autosave.touch();
    (pending as (() => void) | null)?.();
    await Promise.resolve();
    await Promise.resolve();
    const [entry] = await platform.autosave.list();
    expect(entry).toBeDefined();
    expect(JSON.stringify(entry)).not.toContain(KEY);
  });
});

describe('parseBridgePort', () => {
  it('accepts whole numbers from 1024 to 65535 and nothing else', () => {
    expect(parseBridgePort('47321')).toBe(47321);
    expect(parseBridgePort(' 1024 ')).toBe(1024);
    expect(parseBridgePort('65535')).toBe(65535);
    for (const bad of ['1023', '65536', '80', '', 'abc', '4732.5', '-47321', '4e4', '0x1000']) {
      expect(parseBridgePort(bad)).toBeNull();
    }
  });
});
