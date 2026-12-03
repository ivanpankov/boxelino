import { describe, expect, it } from 'vitest';
import type { Recorder } from '../src/agent/ModelApi';
import { IN_APP_BUSY, bridgeRunner } from '../src/app/bridgeRunner';
import { Model } from '../src/core/Model';
import { headlessHost } from './helpers';

/** A runner over the headless host, counting how often the person's operation is cancelled. */
function setup() {
  const model = new Model();
  const host = headlessHost(model);
  let cancels = 0;
  const pane = { working: false };
  const run = bridgeRunner({
    history: host.history,
    inAppBusy: () => pane.working,
    agentHost: (recorder: Recorder) => ({ ...host, recorder }),
    cancelOperation: () => cancels++,
  });
  return { model, host, run, pane, cancels: () => cancels };
}

const RECTANGLE = { corner: [0, 0, 0], side_a: [1000, 0, 0], side_b: [0, 500, 0] };

describe('bridge runner: how the tab runs Claude Code calls', () => {
  it('Undo a call: each edit is one step named "Claude Code: " and the edit\'s name', async () => {
    const { host, run, model } = setup();
    const result = await run('draw_circle', { center: [0, 0, 0], normal: [0, 0, 1], radius: 300 });
    expect(result.ok).toBe(true);
    expect(host.history.undoLabel).toBe('Claude Code: Circle');
    expect(model.root.edges.size).toBeGreaterThan(0);
    host.history.undo();
    expect(model.root.edges.size).toBe(0);
    expect(host.history.redoLabel).toBe('Claude Code: Circle');
  });

  it('Draw and push: a box from two calls, the push reporting an upward face', async () => {
    const { host, run } = setup();
    const drawn = await run('draw_rectangle', RECTANGLE);
    expect(drawn.ok).toBe(true);
    const face = (drawn.ok && (drawn.value as { created: { faces: { id: number }[] } }).created.faces[0]!.id) as number;
    const pushed = await run('push_pull', { face, distance: 750 });
    expect(pushed.ok).toBe(true);
    const faces = (pushed.ok && (pushed.value as { created: { faces: { normal: number[] }[] } }).created.faces) || [];
    expect(faces.some((f) => f.normal[2] === 1)).toBe(true);
    expect(host.history.undoLabel).toBe('Claude Code: Push/Pull');
  });

  it('In-app turn running: the call is refused and no step is added', async () => {
    const { host, run, model } = setup();
    const merge = host.history.beginMerge('Assistant: build');
    const before = host.history.position;
    const result = await run('draw_rectangle', RECTANGLE);
    expect(result).toEqual({ ok: false, error: IN_APP_BUSY });
    expect(host.history.position).toBe(before);
    expect(model.root.faces.size).toBe(0);
    // Reading is refused too while the turn runs: the model is changing under it.
    expect((await run('get_model_summary', {})).ok).toBe(false);
    merge.commit();
    expect((await run('get_model_summary', {})).ok).toBe(true);
  });

  it('refuses calls while the pane is replying, even before the turn has begun', async () => {
    const { host, run, pane, model } = setup();
    pane.working = true; // Send pressed; the chat code is still loading, no merge yet
    expect(host.history.merging).toBe(false);
    expect(await run('draw_rectangle', RECTANGLE)).toEqual({ ok: false, error: IN_APP_BUSY });
    expect(model.root.faces.size).toBe(0);
    pane.working = false;
    expect((await run('draw_rectangle', RECTANGLE)).ok).toBe(true);
  });

  it("Half-drawn line: an edit cancels the person's operation; reading and view calls do not", async () => {
    const { run, cancels } = setup();
    await run('get_model_summary', {});
    await run('get_selection', {});
    await run('find_faces', { normal: [0, 0, 1] });
    await run('set_view', { view: 'top' }); // no view in the headless host: an error, still no cancel
    expect(cancels()).toBe(0);
    await run('draw_rectangle', RECTANGLE);
    expect(cancels()).toBe(1);
  });

  it('a failed edit does not cancel the operation', async () => {
    const { run, cancels } = setup();
    const result = await run('push_pull', { face: 999, distance: 10 });
    expect(result.ok).toBe(false);
    expect(cancels()).toBe(0);
  });

  it('Inside a group being edited: the rectangle goes into that group; opening and leaving cancel', async () => {
    const { run, model, cancels } = setup();
    const drawn = await run('draw_rectangle', RECTANGLE);
    const face = (drawn.ok && (drawn.value as { created: { faces: { id: number }[] } }).created.faces[0]!.id) as number;
    const grouped = await run('make_group', { connected_to_face: face, name: 'Box' });
    const group = (grouped.ok && (grouped.value as { created: { groups: number[] } }).created.groups[0]) as number;
    const cancelsBefore = cancels();
    expect((await run('enter_context', { id: group })).ok).toBe(true);
    expect(cancels()).toBe(cancelsBefore + 1);
    const topFacesBefore = model.root.faces.size;
    await run('draw_rectangle', { corner: [0, 0, 100], side_a: [100, 0, 0], side_b: [0, 100, 0] });
    expect(model.root.faces.size).toBe(topFacesBefore);
    expect(model.activeEntities).not.toBe(model.root);
    expect(model.activeEntities.faces.size).toBe(2);
    await run('leave_context', {});
    expect(model.activeEntities).toBe(model.root);
    expect(cancels()).toBe(cancelsBefore + 3);
  });

  it('Nothing changed: a zero move adds no step', async () => {
    const { host, run } = setup();
    const drawn = await run('draw_rectangle', RECTANGLE);
    const face = (drawn.ok && (drawn.value as { created: { faces: { id: number }[] } }).created.faces[0]!.id) as number;
    const grouped = await run('make_group', { connected_to_face: face, name: 'Box' });
    const group = (grouped.ok && (grouped.value as { created: { groups: number[] } }).created.groups[0]) as number;
    const position = host.history.position;
    const moved = await run('move', { groups: [group], vector: [0, 0, 0] });
    expect(moved.ok).toBe(true);
    expect(host.history.position).toBe(position);
  });
});
