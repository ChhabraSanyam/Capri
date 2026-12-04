import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { HERMES_CONNECTION } from '../../src/config/constants.js';
import {
  initialHermesConnection,
  reduceHermesConnection,
  type HermesConnectionEvent,
  type HermesConnectionModel,
  type HermesTestResult,
} from '../../src/domain/hermes-connection.js';
import type { ConnectionState } from '../../src/backends/types.js';

// Feature: capri-spatial-companion, Property 59: Slow replies never fail the connection
// **Validates: Requirements 34.46, 34.48, 34.49, 34.50, 34.51, 34.52, 34.53**

const RUNS = { numRuns: 100 };
const FAILURES: readonly HermesTestResult[] = ['auth', 'network', 'cors'];

/** One step of a timeline: some time passes, then something happens. */
type Step =
  | { kind: 'slow'; after: number }
  | { kind: 'dropped'; after: number }
  | { kind: 'session'; after: number }
  | { kind: 'send'; after: number }
  | { kind: 'tick'; after: number; visible: boolean }
  | { kind: 'result'; after: number; result: HermesTestResult };

const after = fc.integer({ min: 0, max: 90_000 });
const arbStep: fc.Arbitrary<Step> = fc.oneof(
  after.map((a) => ({ kind: 'slow' as const, after: a })),
  after.map((a) => ({ kind: 'dropped' as const, after: a })),
  after.map((a) => ({ kind: 'session' as const, after: a })),
  after.map((a) => ({ kind: 'send' as const, after: a })),
  fc.record({ kind: fc.constant('tick' as const), after, visible: fc.boolean() }),
  fc.record({ kind: fc.constant('result' as const), after, result: fc.constantFrom<HermesTestResult>('ok', 'auth', 'network', 'cors') }),
);
const arbInitial = fc.constantFrom<ConnectionState>('connecting', 'connected', 'failed');

function toEvent(step: Step, now: number): HermesConnectionEvent {
  switch (step.kind) {
    case 'slow':
      return { type: 'reply_slow', now };
    case 'dropped':
      return { type: 'stream_dropped', now };
    case 'session':
      return { type: 'session_start', now };
    case 'send':
      return { type: 'send_requested', now };
    case 'tick':
      return { type: 'tick', now, visible: step.visible };
    case 'result':
      return { type: 'test_result', now, result: step.result };
  }
}

describe('Property 59: Slow replies never fail the connection', () => {
  it('becomes failed only after an auth, network, or CORS test result, and slow or dropped events change nothing', () => {
    fc.assert(
      fc.property(arbInitial, fc.array(arbStep, { maxLength: 60 }), (initial, steps) => {
        let model: HermesConnectionModel = initialHermesConnection(initial);
        let now = 0;
        for (const step of steps) {
          now += step.after;
          const before = model;
          const { model: next, requestTest } = reduceHermesConnection(before, toEvent(step, now));
          if (next.state === 'failed' && before.state !== 'failed') {
            expect(step.kind).toBe('result');
            expect(FAILURES).toContain((step as Extract<Step, { kind: 'result' }>).result);
          }
          if (step.kind === 'slow' || step.kind === 'dropped') {
            expect(next).toBe(before);
            expect(requestTest).toBe(false);
          }
          if (step.kind === 'result' && step.result === 'ok') expect(next.state).toBe('connected');
          if (step.kind !== 'result') expect(next.state).toBe(before.state);
          model = next;
        }
      }),
      RUNS,
    );
  });

  it('asks for a test at session start, and before a send while failed', () => {
    fc.assert(
      fc.property(arbInitial, fc.boolean(), fc.integer({ min: 0, max: 1_000_000 }), (initial, running, now) => {
        const model: HermesConnectionModel = { ...initialHermesConnection(initial), testing: running };
        expect(reduceHermesConnection(model, { type: 'session_start', now }).requestTest).toBe(!running);
        expect(reduceHermesConnection(model, { type: 'send_requested', now }).requestTest).toBe(initial === 'failed' && !running);
      }),
      RUNS,
    );
  });

  it('re-tests every 30 s while failed and visible, and never while hidden, connected, or already testing', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1_000_000 }),
        fc.integer({ min: 0, max: 120_000 }),
        fc.boolean(),
        fc.constantFrom<ConnectionState>('connecting', 'connected', 'failed'),
        fc.boolean(),
        (lastTestAt, elapsed, visible, state, testing) => {
          const model: HermesConnectionModel = { state, testing, lastTestAt };
          const step = reduceHermesConnection(model, { type: 'tick', now: lastTestAt + elapsed, visible });
          const due = state === 'failed' && visible && !testing && elapsed >= HERMES_CONNECTION.retestIntervalMs;
          expect(step.requestTest).toBe(due);
          if (due) expect(step.model).toMatchObject({ testing: true, lastTestAt: lastTestAt + elapsed });
        },
      ),
      RUNS,
    );
  });

  it('keeps testing on schedule over a whole failed timeline until a test succeeds', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 100, max: 20_000 }), { minLength: 1, maxLength: 80 }), fc.integer({ min: 0, max: 60 }), (gaps, succeedAt) => {
        // Every test takes 1 s and fails until the `succeedAt`-th one.
        let model: HermesConnectionModel = initialHermesConnection('failed', 0);
        let now = 0;
        let pendingResultAt: number | undefined;
        let tests = 0;
        const starts: number[] = [];
        for (const gap of gaps) {
          now += gap;
          if (pendingResultAt !== undefined && now >= pendingResultAt) {
            tests += 1;
            model = reduceHermesConnection(model, { type: 'test_result', now, result: tests > succeedAt ? 'ok' : 'network' }).model;
            pendingResultAt = undefined;
          }
          const step = reduceHermesConnection(model, { type: 'tick', now, visible: true });
          model = step.model;
          if (step.requestTest) {
            starts.push(now);
            pendingResultAt = now + 1000;
          }
        }
        for (let i = 1; i < starts.length; i += 1) {
          expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(HERMES_CONNECTION.retestIntervalMs);
        }
        // Once connected, no further test is asked for.
        if (model.state === 'connected') expect(reduceHermesConnection(model, { type: 'tick', now: now + 10 * 60_000, visible: true }).requestTest).toBe(false);
      }),
      RUNS,
    );
  });
});
