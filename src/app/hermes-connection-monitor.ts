/**
 * Hermes connection monitor (task 34.5, Requirements 34.51 to 34.53). Runs the connection tests that
 * the pure reducer (`domain/hermes-connection.ts`) asks for, and feeds the results back:
 *
 * - At the start of a session (`sessionStart`, or the AR session edge seen by `update`).
 * - Before a send while the connection is `failed` (`beforeSend`, which resolves when the test has
 *   settled, so the caller can check the state again).
 * - Every `HERMES_CONNECTION.retestIntervalMs` while the connection is `failed` and the page is
 *   visible (`tick`, called by `update` once a second while failed, or by a timer on the 2D page).
 *
 * The monitor owns no timer and no network code. The caller supplies `test` (the agent's
 * `testConnection`, or the 2D page's test), an `isVisible` reading, and a clock, so tests run on a
 * manual clock. The connection state shown to the user (the HUD chip, the 2D status) is whatever the
 * test wrote to the agent's `connection`; `onState` reports the monitor's own copy for callers that
 * have no agent object (the 2D page).
 *
 * `update` allocates nothing while the connection is not `failed`. No IWSDK or DOM, so it runs under
 * Vitest.
 */
import type { ConnectionState } from '../backends/types.js';
import {
  initialHermesConnection,
  reduceHermesConnection,
  type HermesConnectionEvent,
  type HermesConnectionModel,
  type HermesTestResult,
} from '../domain/hermes-connection.js';
import type { Clock } from './clock.js';

/** How often `update` looks at a failed connection, in ms. The reducer applies the 30 s schedule. */
const TICK_EVERY_MS = 1000;

export interface HermesMonitorDeps {
  readonly initialState: ConnectionState;
  /** When the connection was last tested, if just now, so the first retest waits the full interval. */
  readonly lastTestAt?: number;
  /** Test the connection now. Never rejects; a throw counts as a network failure. */
  readonly test: () => Promise<HermesTestResult>;
  readonly clock: Clock;
  /** True while the page (or the AR session) is visible. */
  readonly isVisible: () => boolean;
  /** Called after the monitor's copy of the state changed. */
  readonly onState?: (state: ConnectionState) => void;
  /** Called at the start of each AR session, for example to start a new Hermes session. */
  readonly onSessionStart?: () => void;
}

export class HermesConnectionMonitor {
  private model: HermesConnectionModel;
  private inFlight: Promise<void> | undefined;
  private wasInSession = false;
  private lastTickAt = Number.NEGATIVE_INFINITY;
  private disposed = false;

  constructor(private readonly deps: HermesMonitorDeps) {
    this.model = initialHermesConnection(deps.initialState, deps.lastTestAt);
  }

  /** The monitor's copy of the connection state. */
  get state(): ConnectionState {
    return this.model.state;
  }

  /** True while a test runs. */
  get testing(): boolean {
    return this.model.testing;
  }

  /** A new session starts (Requirement 34.51): test the connection. */
  sessionStart(): void {
    this.dispatch({ type: 'session_start', now: this.deps.clock.now() });
  }

  /**
   * A request is about to be sent. While the connection is `failed`, it is tested first. Resolves when
   * that test (or the one already running) has settled. Never rejects.
   */
  beforeSend(): Promise<void> {
    this.dispatch({ type: 'send_requested', now: this.deps.clock.now() });
    return this.inFlight ?? Promise.resolve();
  }

  /** The timed re-test: asks for a test when the connection is failed, visible, and 30 s have passed. */
  tick(): void {
    this.dispatch({ type: 'tick', now: this.deps.clock.now(), visible: this.deps.isVisible() });
  }

  /** The state changed outside the monitor (the agent ran a test of its own, or was swapped). */
  observe(state: ConnectionState): void {
    if (this.disposed || state === this.model.state) return;
    this.model = { ...this.model, state };
    this.deps.onState?.(state);
  }

  /** The AR frame hook: the session start edge, and the throttled tick while failed. */
  update(frame: { readonly inSession: boolean }): void {
    if (this.disposed) return;
    if (frame.inSession !== this.wasInSession) {
      this.wasInSession = frame.inSession;
      if (frame.inSession) {
        this.deps.onSessionStart?.();
        this.sessionStart();
      }
      return;
    }
    if (this.model.state !== 'failed') return;
    const now = this.deps.clock.now();
    if (now - this.lastTickAt < TICK_EVERY_MS) return;
    this.lastTickAt = now;
    this.tick();
  }

  dispose(): void {
    this.disposed = true;
  }

  private dispatch(event: HermesConnectionEvent): void {
    if (this.disposed) return;
    const before = this.model.state;
    const step = reduceHermesConnection(this.model, event);
    this.model = step.model;
    if (step.model.state !== before) this.deps.onState?.(step.model.state);
    if (step.requestTest) this.inFlight = this.runTest();
  }

  private async runTest(): Promise<void> {
    let result: HermesTestResult;
    try {
      result = await this.deps.test();
    } catch {
      result = 'network';
    }
    this.inFlight = undefined;
    this.dispatch({ type: 'test_result', now: this.deps.clock.now(), result });
  }
}
