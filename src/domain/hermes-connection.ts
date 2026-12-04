/**
 * The Hermes connection state machine (task 34.5, Requirements 34.49 to 34.53). Pure: no timers, no
 * network. The caller supplies the time in every event (an injectable clock), runs the connection test
 * when the reducer asks for one, and feeds the result back.
 *
 * What moves the state:
 * - `test_result`: the only event that changes `state`. `ok` gives `connected`. An authentication,
 *   network, CORS, or other failure of the health check or connection test gives `failed`.
 * - `reply_slow`, `stream_dropped`: a slow or long reply, or a dropped event stream. These never change
 *   `state` (Requirement 34.49): Hermes may be thinking, and the stream resumes by itself.
 *
 * When a test is asked for (`requestTest`):
 * - `session_start`: at the start of a session (page load, AR launch). Always, unless one is running.
 * - `send_requested`: before a send while the state is `failed`.
 * - `tick`: while the state is `failed` and the page is visible, once `HERMES_CONNECTION.retestIntervalMs`
 *   has passed since the last test started.
 * At most one test runs at a time: a request while `testing` is ignored. While a failed connection is
 * tested again the state stays `failed` until the result arrives, so the chip does not flicker.
 *
 * `not_configured` has no connection to test: every event leaves it as it is.
 */
import type { ConnectionState } from '../backends/types.js';
import { HERMES_CONNECTION } from '../config/constants.js';

/** How a connection test ended. Anything but `ok` is a failure that sets `failed`. */
export type HermesTestResult = 'ok' | 'auth' | 'network' | 'cors' | 'config';

export type HermesConnectionEvent =
  | { readonly type: 'session_start'; readonly now: number }
  | { readonly type: 'send_requested'; readonly now: number }
  | { readonly type: 'test_result'; readonly now: number; readonly result: HermesTestResult }
  | { readonly type: 'tick'; readonly now: number; readonly visible: boolean }
  | { readonly type: 'reply_slow'; readonly now: number }
  | { readonly type: 'stream_dropped'; readonly now: number };

export interface HermesConnectionModel {
  readonly state: ConnectionState;
  /** True from the moment a test was asked for until its result arrives. */
  readonly testing: boolean;
  /** When the last test was asked for, or `undefined` before the first. */
  readonly lastTestAt: number | undefined;
}

export interface HermesConnectionStep {
  readonly model: HermesConnectionModel;
  /** True when the caller should run a connection test now and report `test_result`. */
  readonly requestTest: boolean;
}

export function initialHermesConnection(state: ConnectionState = 'connecting', lastTestAt?: number): HermesConnectionModel {
  return { state, testing: false, lastTestAt };
}

/** Map a backend error kind to the result the reducer takes. */
export function testResultOf(kind: string): Exclude<HermesTestResult, 'ok'> {
  switch (kind) {
    case 'auth':
      return 'auth';
    case 'bad_config':
    case 'refused_scheme':
      return 'config';
    default:
      // Network, CORS, timeout, not found, a server error, or an unreadable answer: the connection
      // cannot be used as configured, and a browser cannot tell a CORS refusal from a network error.
      return 'network';
  }
}

function startTest(model: HermesConnectionModel, now: number): HermesConnectionStep {
  return { model: { ...model, testing: true, lastTestAt: now }, requestTest: true };
}

const NO_CHANGE = (model: HermesConnectionModel): HermesConnectionStep => ({ model, requestTest: false });

/** The next model, and whether to test. Total: an unknown event leaves the model unchanged. */
export function reduceHermesConnection(model: HermesConnectionModel, event: HermesConnectionEvent): HermesConnectionStep {
  if (model.state === 'not_configured') return NO_CHANGE(model);
  switch (event.type) {
    case 'session_start':
      return model.testing ? NO_CHANGE(model) : startTest(model, event.now);
    case 'send_requested':
      return model.state === 'failed' && !model.testing ? startTest(model, event.now) : NO_CHANGE(model);
    case 'tick': {
      if (model.state !== 'failed' || model.testing || !event.visible) return NO_CHANGE(model);
      const due = model.lastTestAt === undefined || event.now - model.lastTestAt >= HERMES_CONNECTION.retestIntervalMs;
      return due ? startTest(model, event.now) : NO_CHANGE(model);
    }
    case 'test_result':
      return NO_CHANGE({ ...model, testing: false, state: event.result === 'ok' ? 'connected' : 'failed' });
    case 'reply_slow':
    case 'stream_dropped':
      return NO_CHANGE(model);
    default:
      return NO_CHANGE(model);
  }
}
