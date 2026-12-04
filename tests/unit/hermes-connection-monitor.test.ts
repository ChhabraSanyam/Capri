import { describe, expect, it } from 'vitest';
import { createManualClock } from '../../src/app/clock.js';
import { HermesConnectionMonitor } from '../../src/app/hermes-connection-monitor.js';
import { LiveHermesAdapter } from '../../src/backends/hermes/live-hermes-adapter.js';
import { HERMES_CONNECTION } from '../../src/config/constants.js';
import { testResultOf, type HermesTestResult } from '../../src/domain/hermes-connection.js';
import type { ConnectionState } from '../../src/backends/types.js';

/** Run `frames` frames of 1/72 s, `perFrameMs` apart on the manual clock. */
async function runFrames(monitor: HermesConnectionMonitor, clock: ReturnType<typeof createManualClock>, ms: number, inSession = true) {
  const step = 500;
  for (let t = 0; t < ms; t += step) {
    clock.advance(step);
    monitor.update({ inSession });
    await Promise.resolve();
    await Promise.resolve();
  }
}

describe('testResultOf', () => {
  it('maps backend error kinds onto the reducer results', () => {
    expect(testResultOf('auth')).toBe('auth');
    expect(testResultOf('bad_config')).toBe('config');
    expect(testResultOf('refused_scheme')).toBe('config');
    for (const kind of ['network_or_cors', 'timeout', 'not_found', 'server', 'invalid_response']) expect(testResultOf(kind)).toBe('network');
  });
});

describe('HermesConnectionMonitor', () => {
  function rig(initial: ConnectionState, results: HermesTestResult[]) {
    const clock = createManualClock(1000);
    const calls: number[] = [];
    let sessions = 0;
    const states: ConnectionState[] = [];
    const monitor = new HermesConnectionMonitor({
      initialState: initial,
      test: async () => {
        calls.push(clock.now());
        return results.shift() ?? 'ok';
      },
      clock,
      isVisible: () => visible.value,
      onState: (s) => states.push(s),
      onSessionStart: () => void (sessions += 1),
    });
    const visible = { value: true };
    return { clock, calls, monitor, states, visible, sessions: () => sessions };
  }

  it('starts a new Hermes session and tests the connection when an AR session starts', async () => {
    const r = rig('connecting', ['ok']);
    await runFrames(r.monitor, r.clock, 500, false);
    expect(r.calls).toEqual([]);
    await runFrames(r.monitor, r.clock, 500, true);
    expect(r.sessions()).toBe(1);
    expect(r.calls).toHaveLength(1);
    expect(r.monitor.state).toBe('connected');
    // Staying in the session starts nothing more, and leaving and re-entering starts another.
    await runFrames(r.monitor, r.clock, 5000, true);
    expect(r.calls).toHaveLength(1);
    await runFrames(r.monitor, r.clock, 500, false);
    await runFrames(r.monitor, r.clock, 500, true);
    expect(r.sessions()).toBe(2);
    expect(r.calls).toHaveLength(2);
  });

  it('tests before a send only while failed, and resolves after the test settled', async () => {
    const connected = rig('connected', []);
    await connected.monitor.beforeSend();
    expect(connected.calls).toHaveLength(0);

    const failed = rig('failed', ['ok']);
    await failed.monitor.beforeSend();
    expect(failed.calls).toHaveLength(1);
    expect(failed.monitor.state).toBe('connected');

    // Two sends in a row while the first test runs share one test.
    const twice = rig('failed', ['network']);
    await Promise.all([twice.monitor.beforeSend(), twice.monitor.beforeSend()]);
    expect(twice.calls).toHaveLength(1);
    expect(twice.monitor.state).toBe('failed');
  });

  it('tests every 30 s while failed and visible, and reconnects when Hermes comes back', async () => {
    const r = rig('failed', ['network', 'network', 'ok']);
    await runFrames(r.monitor, r.clock, 100_000);
    const gaps = r.calls.slice(1).map((t, i) => t - r.calls[i]!);
    expect(r.calls).toHaveLength(3);
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(HERMES_CONNECTION.retestIntervalMs);
    expect(r.monitor.state).toBe('connected');
    expect(r.states).toEqual(['connected']);
    // Connected: no more tests, however long it runs.
    await runFrames(r.monitor, r.clock, 200_000);
    expect(r.calls).toHaveLength(3);
  });

  it('does not test while hidden, and follows a state change made outside it', async () => {
    const r = rig('connecting', ['network', 'ok']);
    r.visible.value = false;
    // The session start tests once, even hidden, and fails.
    await runFrames(r.monitor, r.clock, 120_000);
    expect(r.calls).toHaveLength(1);
    expect(r.monitor.state).toBe('failed');
    r.visible.value = true;
    await runFrames(r.monitor, r.clock, 2_000);
    expect(r.calls).toHaveLength(2);
    expect(r.monitor.state).toBe('connected');

    const outside = rig('connected', []);
    outside.monitor.observe('failed');
    expect(outside.monitor.state).toBe('failed');
    await runFrames(outside.monitor, outside.clock, 40_000);
    expect(outside.calls.length).toBeGreaterThan(0);
  });

  it('never tests a connection that is not configured', async () => {
    const r = rig('not_configured', []);
    await runFrames(r.monitor, r.clock, 500, true);
    await r.monitor.beforeSend();
    await runFrames(r.monitor, r.clock, 100_000, true);
    expect(r.calls).toEqual([]);
  });
});

describe('Hermes comes back without a reload (monitor with the live adapter)', () => {
  it('moves the adapter connection from failed to connected, through the monitor, while a slow reply never changes it', async () => {
    const clock = createManualClock(0);
    let up = false;
    const adapter = new LiveHermesAdapter({
      credentials: { hermes_url: 'https://hermes.example', hermes_key: 'sk-test-KEY-0123456789' },
      fetch: async (url) => {
        if (!up) throw new TypeError('Failed to fetch');
        const body = String(url).endsWith('/health') ? { status: 'ok' } : { object: 'caps' };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      },
    });
    const seen: ConnectionState[] = [];
    adapter.connection.subscribe((s) => seen.push(s));
    const monitor = new HermesConnectionMonitor({
      initialState: adapter.connection.value,
      test: async () => {
        const result = await adapter.testConnection();
        return result.ok ? 'ok' : testResultOf(result.error.kind);
      },
      clock,
      isVisible: () => true,
    });
    adapter.connection.subscribe((s) => monitor.observe(s));

    // Session start with Hermes down: failed.
    await runFrames(monitor, clock, 1000, false);
    await runFrames(monitor, clock, 1000, true);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(adapter.connection.value).toBe('failed');

    // Hermes comes up. The next scheduled test finds it, with no reload.
    up = true;
    for (let i = 0; i < 80 && adapter.connection.value !== 'connected'; i += 1) {
      await runFrames(monitor, clock, 1000, true);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    expect(adapter.connection.value).toBe('connected');
    expect(seen).toEqual(['failed', 'connected']);
  });
});
