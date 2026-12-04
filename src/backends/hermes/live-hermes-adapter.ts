/**
 * The live Hermes agent backend (tasks 21.10, 34.5, Requirements 19.7, 19.11, 20.2, 24.6, 29.7, 34.35
 * to 34.53).
 *
 * Built only from docs/hermes-integration.md "Confirmed surface". The wire format is `HermesWire`
 * (`hermes-wire.ts`) and the transport is `SseSource` (`fetch` streaming). This class adds:
 *
 * - The URL guard: the base URL must pass `guardEndpointUrl('hermes_url', ...)`, and every request
 *   URL is built with `endpointPath`, so the key goes only to the configured `https://` origin. An
 *   unusable URL or key makes every call return a `bad_config` or `refused_scheme` error that names
 *   the setting and never its value. The connection state is then `failed` or `not_configured`.
 * - Connection state: `connecting` until `testConnection` settles it; `connected` after a success;
 *   `failed` after a failed test (authentication, network or CORS, not found, or a config failure).
 *   Only `testConnection` moves it. A slow reply, a long run, a dropped stream, or a failed run never
 *   does (Requirement 34.49). A call that fails in a way that looks like a lost connection (the run
 *   cannot be started, the key is refused mid-run) starts a test, and the test decides. The
 *   `HermesConnectionMonitor` (app layer) tests again at session start, before a send while failed,
 *   and every 30 s while failed.
 * - One session per page load or AR launch: the adapter holds a session id made with
 *   `crypto.randomUUID`, in memory only. `startSession()` makes a new one. It is sent as `session_id`
 *   in the body of every `POST /v1/runs`, and the server then loads that session's history, so each
 *   request carries only the new user message (docs/hermes-integration.md, "Sessions on the runs
 *   endpoint").
 * - Ask: `POST /v1/runs` with an `Idempotency-Key`, then the event stream. There is no timeout on a
 *   run: only a connect timeout on opening a request. A dropped stream is reopened with `?last_seq=`
 *   for as long as the run lives (doubling delay up to a cap). After a few failed reopenings, each
 *   retry also reads `GET /v1/runs/{id}`, which ends the run when it finished meanwhile or when
 *   Hermes no longer knows it. Frames at or below the last seen `seq` are skipped, so a resume never
 *   repeats an event. `cancel()` sends `POST /v1/runs/{id}/stop` and ends the stream with a `failed`
 *   event, as `TaskHandle` promises.
 * - Approvals: `respondToApproval` posts `once` or `deny` with the request id. 409 means it was
 *   already answered; either way the stream gets `approval_resolved` so the panel hides its buttons.
 * - Every text that leaves the adapter (step, description, summary, reason) is scrubbed of the key,
 *   as defense in depth on top of Hermes' own redaction.
 */
import { createStore } from '../observable.js';
import { HERMES_CONNECT_TIMEOUT_MS, TIER2 } from '../../config/constants.js';
import { guardEndpointUrl, type GuardedEndpoint } from '../../domain/settings/url-guard.js';
import type { Credentials } from '../../domain/settings/credentials.js';
import { isRedactableSecret, redactSecrets } from '../../domain/settings/redact.js';
import {
  err,
  ok,
  type AgentAskRequest,
  type AgentBackend,
  type ApprovalDecision,
  type ApprovalOutcome,
  type BackendError,
  type ConnectionState,
  type Observable,
  type Result,
  type TaskEvent,
  type TaskHandle,
} from '../types.js';
import {
  HermesTransportError,
  type FetchLike,
  type HermesLog,
  type HermesRequest,
  type HermesWire,
  type TaskEventSource,
  type WireTaskEvent,
} from './hermes-adapter.js';
import {
  HERMES_ERRORS,
  hermesUrl,
  isSendableKey,
  sendHermesRequest,
  type HermesHttp,
} from './hermes-http.js';
import { HERMES_WIRE } from './hermes-wire.js';
import { SseSource } from './sse-source.js';

/** Timing knobs. Defaults come from `HERMES_CONNECT_TIMEOUT_MS` and `TIER2`; tests shrink them. */
export interface HermesTiming {
  /** The only timeout: opening a request. Never applied to a reply or to a stream that is open. */
  readonly connectTimeoutMs: number;
  readonly streamResumeMaxAttempts: number;
  readonly streamResumeBaseDelayMs: number;
  readonly streamResumeMaxDelayMs: number;
}

export const DEFAULT_HERMES_TIMING: HermesTiming = {
  connectTimeoutMs: HERMES_CONNECT_TIMEOUT_MS,
  streamResumeMaxAttempts: TIER2.streamResumeMaxAttempts,
  streamResumeBaseDelayMs: TIER2.streamResumeBaseDelayMs,
  streamResumeMaxDelayMs: TIER2.streamResumeMaxDelayMs,
};

/** The two Live Mode settings this backend needs, as the credential store holds them. */
export type HermesCredentials = Partial<Pick<Credentials, 'hermes_url' | 'hermes_key'>>;

export interface LiveHermesOptions {
  readonly credentials: HermesCredentials;
  /** Defaults to the global `fetch`. */
  readonly fetch?: FetchLike;
  /** Defaults to a silent log. Lines carry host, path, and status only. */
  readonly log?: HermesLog;
  /** Defaults to `HERMES_WIRE`. */
  readonly wire?: HermesWire;
  /** Defaults to an `SseSource` on the same `fetch` and log. */
  readonly source?: TaskEventSource;
  readonly timing?: Partial<HermesTiming>;
  /** Makes the `Idempotency-Key` for each run. Defaults to `crypto.randomUUID`. */
  readonly newIdempotencyKey?: () => string;
  /** Makes a Hermes session id. Defaults to `crypto.randomUUID`. Called once per `startSession`. */
  readonly newSessionId?: () => string;
}

const SILENT_LOG: HermesLog = { info: () => undefined, warn: () => undefined };

const KEY_MISSING: BackendError = Object.freeze({
  kind: 'bad_config',
  message: 'The Hermes key is empty. Enter it in the Hermes key field.',
  setting: 'hermes_key',
});
const KEY_UNSENDABLE: BackendError = Object.freeze({
  kind: 'bad_config',
  message: 'The Hermes key has spaces or characters that cannot be sent. Paste it again.',
  setting: 'hermes_key',
});
const NO_FETCH: BackendError = Object.freeze({ kind: 'network_or_cors', message: HERMES_ERRORS.network });

/** Kinds that look like a lost connection: a connection test settles whether it really is. */
const CONNECTION_FAILURES = new Set<BackendError['kind']>(['auth', 'network_or_cors', 'not_found', 'bad_config', 'refused_scheme']);
/** Stream failures that no resume can fix. */
const FATAL_STREAM = new Set<BackendError['kind']>(['auth', 'not_found', 'bad_config', 'refused_scheme']);

function randomId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === 'function') return c.randomUUID();
  return `capri-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Wait `ms`, or less if `signal` aborts. Resolves either way. */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, Math.max(0, ms));
    signal.addEventListener('abort', done, { once: true });
  });
}

/** A single-reader async queue of task events. Push from anywhere; iterate once. */
class TaskEventQueue {
  private readonly buffer: TaskEvent[] = [];
  private closed = false;
  private waiter: (() => void) | undefined;

  get isClosed(): boolean {
    return this.closed;
  }

  push(event: TaskEvent): void {
    if (this.closed) return;
    this.buffer.push(event);
    this.wake();
  }

  close(): void {
    this.closed = true;
    this.wake();
  }

  readonly iterable: AsyncIterable<TaskEvent> = {
    [Symbol.asyncIterator]: () => this.iterate(),
  };

  private async *iterate(): AsyncGenerator<TaskEvent, void, undefined> {
    for (;;) {
      const next = this.buffer.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (this.closed) return;
      await new Promise<void>((resolve) => {
        this.waiter = resolve;
      });
    }
  }

  private wake(): void {
    const w = this.waiter;
    this.waiter = undefined;
    w?.();
  }
}

interface Configured {
  readonly http: HermesHttp;
}

/** A running live task. */
interface Run {
  readonly runId: string;
  readonly queue: TaskEventQueue;
  readonly controller: AbortController;
  lastSeq: number | undefined;
  finished: boolean;
}

export class LiveHermesAdapter implements AgentBackend {
  readonly kind = 'live' as const;
  private readonly state = createStore<ConnectionState>('connecting');
  private readonly wire: HermesWire;
  private readonly source: TaskEventSource;
  private readonly timing: HermesTiming;
  private readonly newIdempotencyKey: () => string;
  private readonly newSessionId: () => string;
  private readonly configured: Result<Configured>;
  private readonly key: string;
  /** The Hermes session of this page load or AR launch. In memory only: never stored, shown, or logged. */
  private sessionId: string;

  constructor(options: LiveHermesOptions) {
    this.wire = options.wire ?? HERMES_WIRE;
    this.timing = { ...DEFAULT_HERMES_TIMING, ...options.timing };
    this.newIdempotencyKey = options.newIdempotencyKey ?? randomId;
    this.newSessionId = options.newSessionId ?? randomId;
    this.sessionId = this.newSessionId();
    const log = options.log ?? SILENT_LOG;
    const fetchImpl: FetchLike | undefined =
      options.fetch ?? (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : undefined);
    this.key = typeof options.credentials.hermes_key === 'string' ? options.credentials.hermes_key.trim() : '';
    // Without `fetch`, `configured` fails below and the source is never opened.
    this.source =
      options.source ??
      new SseSource({
        fetch: fetchImpl ?? (() => Promise.reject(new TypeError())),
        log,
        connectTimeoutMs: this.timing.connectTimeoutMs,
      });
    this.configured = this.configure(options.credentials.hermes_url, fetchImpl, log);
    if (!this.configured.ok) {
      const { hermes_url: url, hermes_key: key } = options.credentials;
      const empty = (v: unknown): boolean => typeof v !== 'string' || v.trim() === '';
      this.state.set(empty(url) || empty(key) ? 'not_configured' : 'failed');
    }
  }

  get connection(): Observable<ConnectionState> {
    return this.state;
  }

  /** The guarded base URL (`https://host[/prefix]`), or `undefined` when the URL was refused. */
  get baseUrl(): string | undefined {
    return this.configured.ok ? this.configured.value.http.endpoint.baseUrl : undefined;
  }

  /** A new conversation: later runs carry a new session id (Requirements 34.42, 34.45). */
  startSession(): void {
    this.sessionId = this.newSessionId();
  }

  /**
   * `GET /health` without the key, then `GET /v1/capabilities` with it. Updates `connection`: the
   * result decides `connected` or `failed`. The state is not moved while the test runs, so a retest
   * of a failed connection does not flicker the chip.
   */
  async testConnection(): Promise<Result<{ detail: string }>> {
    if (!this.configured.ok) return this.configured;
    const { http } = this.configured.value;
    const health = await this.call(http, this.wire.healthRequest());
    const healthy = health.ok ? this.wire.fromHealth(health.value) : health;
    if (!healthy.ok) return this.settle(healthy);
    const caps = await this.call(http, this.wire.capabilitiesRequest());
    const capable = caps.ok ? this.wire.fromCapabilities(caps.value) : caps;
    if (!capable.ok) return this.settle(capable);
    const version = healthy.value.version;
    return this.settle(ok({ detail: version === undefined ? 'Hermes is connected.' : `Hermes ${version} is connected.` }));
  }

  async ask(req: AgentAskRequest): Promise<Result<TaskHandle>> {
    if (!this.configured.ok) return this.configured;
    const { http } = this.configured.value;
    const reply = await this.call(http, this.wire.runRequest(req, this.sessionId, this.newIdempotencyKey()));
    const started = reply.ok ? this.wire.fromRunStarted(reply.value) : reply;
    if (!started.ok) {
      // A run that cannot start may mean the connection is gone. The test decides, not this call.
      if (CONNECTION_FAILURES.has(started.error.kind)) void this.testConnection();
      return started;
    }

    const run: Run = {
      runId: started.value.runId,
      queue: new TaskEventQueue(),
      controller: new AbortController(),
      lastSeq: undefined,
      finished: false,
    };
    void this.pump(http, run);
    return ok({
      id: run.runId,
      events: run.queue.iterable,
      cancel: () => this.cancel(http, run),
      respondToApproval: (requestId, decision) => this.respondToApproval(http, run, requestId, decision),
    });
  }

  // ---- Internals ---------------------------------------------------------------------------------

  private configure(rawUrl: unknown, fetchImpl: FetchLike | undefined, log: HermesLog): Result<Configured> {
    const guarded = guardEndpointUrl('hermes_url', rawUrl);
    if (!guarded.ok) {
      const { kind, message, setting } = guarded.error;
      return err({ kind, message, setting });
    }
    if (this.key === '') return err(KEY_MISSING);
    if (!isSendableKey(this.key)) return err(KEY_UNSENDABLE);
    if (fetchImpl === undefined) return err(NO_FETCH);
    const endpoint: GuardedEndpoint = guarded.value;
    return ok({ http: { endpoint, auth: { bearerKey: this.key }, fetch: fetchImpl, log } });
  }

  /** One short request, with only the connect timeout. Never used for the event stream or a reply. */
  private call(http: HermesHttp, req: HermesRequest, signal?: AbortSignal) {
    return sendHermesRequest(http, req, this.timing.connectTimeoutMs, signal);
  }

  /** Apply a connection test result to the state, and return it unchanged. */
  private settle<T>(result: Result<T>): Result<T> {
    this.state.set(result.ok ? 'connected' : 'failed');
    return result;
  }

  /** Remove the key from any text before it leaves the adapter. */
  private scrub(event: TaskEvent): TaskEvent {
    const key = this.key;
    if (!isRedactableSecret(key)) return event;
    const secrets = [key];
    const clean = (text: string): string => redactSecrets(text, secrets);
    switch (event.type) {
      case 'step':
        return { type: 'step', text: clean(event.text) };
      case 'approval_requested':
        return { ...event, description: clean(event.description) };
      case 'completed':
        return { type: 'completed', summary: clean(event.summary) };
      case 'failed':
        return { type: 'failed', reason: clean(event.reason) };
      default:
        return event;
    }
  }

  private emit(run: Run, event: TaskEvent): void {
    if (run.finished) return;
    run.queue.push(this.scrub(event));
  }

  private finish(run: Run, event?: TaskEvent): void {
    if (run.finished) return;
    if (event !== undefined) this.emit(run, event);
    run.finished = true;
    run.controller.abort();
    run.queue.close();
  }

  /**
   * Apply one mapped frame: `terminal` when the run ended, `advanced` when it moved the run on (a
   * new `seq` or an event), `skipped` for a repeat or an ignorable frame.
   */
  private apply(run: Run, mapped: WireTaskEvent): 'terminal' | 'advanced' | 'skipped' {
    let advanced = false;
    if (mapped.seq !== undefined) {
      if (run.lastSeq !== undefined && mapped.seq <= run.lastSeq) return 'skipped';
      run.lastSeq = mapped.seq;
      advanced = true;
    }
    if (mapped.terminal) {
      this.finish(run, mapped.event ?? { type: 'failed', reason: HERMES_ERRORS.streamLost });
      return 'terminal';
    }
    if (mapped.event !== undefined) {
      this.emit(run, mapped.event);
      advanced = true;
    }
    return advanced ? 'advanced' : 'skipped';
  }

  /**
   * Stream and resume until the run ends. Never throws; always ends the run. There is no limit on the
   * number of reopenings and no timeout: a run lives until Hermes finishes it, Hermes no longer knows
   * it, the key is refused, or the user cancels.
   */
  private async pump(http: HermesHttp, run: Run): Promise<void> {
    const signal = run.controller.signal;
    let failures = 0;
    try {
      while (!run.finished) {
        const url = hermesUrl(http.endpoint, this.wire.eventsRequest(run.runId, run.lastSeq).path);
        let fatal: BackendError | undefined;
        try {
          for await (const frame of this.source.open(url, http.auth, signal)) {
            const mapped = this.wire.fromTaskEvent(frame);
            const applied = mapped === null ? 'skipped' : this.apply(run, mapped);
            if (applied === 'terminal') return;
            // Only real progress resets the backoff, so a server that drops right after a repeated
            // or ignorable frame keeps backing off.
            if (applied === 'advanced') failures = 0;
          }
        } catch (cause) {
          const error = cause instanceof HermesTransportError ? cause.error : undefined;
          if (error !== undefined && FATAL_STREAM.has(error.kind)) fatal = error;
        }
        if (run.finished || signal.aborted) return;
        if (fatal !== undefined) return this.failFatal(run, fatal);
        // The stream ended or dropped before a terminal event: reopen after `lastSeq`.
        failures += 1;
        await pause(this.backoffMs(failures), signal);
        if (run.finished || signal.aborted) return;
        // Past a few failures the event buffer may be gone, so each retry also reads the status.
        if (failures > this.timing.streamResumeMaxAttempts && (await this.pollOnce(http, run)) === 'ended') return;
      }
    } catch {
      // Defensive: a bug here must not leave the run waiting forever.
    } finally {
      this.finish(run, { type: 'failed', reason: HERMES_ERRORS.streamLost });
    }
  }

  /** The wait before reopening after `failures` failures in a row: doubling, up to the cap. */
  private backoffMs(failures: number): number {
    const doublings = Math.min(Math.max(failures - 1, 0), 20);
    return Math.min(this.timing.streamResumeMaxDelayMs, this.timing.streamResumeBaseDelayMs * 2 ** doublings);
  }

  /** End the run for a failure no retry can fix, and let a connection test judge a refused key. */
  private failFatal(run: Run, error: BackendError): void {
    if (CONNECTION_FAILURES.has(error.kind)) void this.testConnection();
    this.finish(run, { type: 'failed', reason: error.message });
  }

  /** `GET /v1/runs/{id}` once: `ended` when the run is over, else `open`. */
  private async pollOnce(http: HermesHttp, run: Run): Promise<'ended' | 'open'> {
    const signal = run.controller.signal;
    const reply = await this.call(http, this.wire.statusRequest(run.runId), signal);
    if (run.finished || signal.aborted) return 'ended';
    const status = reply.ok ? this.wire.fromRunStatus(reply.value) : reply;
    if (status.ok) return this.apply(run, status.value) === 'terminal' ? 'ended' : 'open';
    if (FATAL_STREAM.has(status.error.kind)) {
      this.failFatal(run, status.error);
      return 'ended';
    }
    return 'open';
  }

  private cancel(http: HermesHttp, run: Run): void {
    if (run.finished) return;
    this.finish(run, { type: 'failed', reason: 'The task was cancelled.' });
    // Tell Hermes to stop. A fresh request: the run's signal is already aborted.
    void this.call(http, this.wire.stopRequest(run.runId)).then((reply) => {
      const stopped = reply.ok ? this.wire.fromStopResponse(reply.value) : reply;
      if (!stopped.ok) http.log.warn(`hermes: stop was not confirmed (${stopped.error.kind})`);
    });
  }

  private async respondToApproval(
    http: HermesHttp,
    run: Run,
    requestId: string,
    decision: ApprovalDecision,
  ): Promise<Result<ApprovalOutcome>> {
    if (decision !== 'approve' && decision !== 'deny') {
      return err({ kind: 'invalid_response', message: 'That is not an approval answer.' });
    }
    if (typeof requestId !== 'string' || requestId.trim() === '') {
      return err({ kind: 'invalid_response', message: 'That approval has no request id.' });
    }
    // The run is over, so there is nothing left to answer.
    if (run.finished) return ok('already_resolved');
    const reply = await this.call(http, this.wire.approvalRequest(run.runId, requestId, decision));
    const outcome = reply.ok ? this.wire.fromApprovalResponse(reply.value) : reply;
    // Answered now or before: the buttons go either way. Hermes' own `approval.responded` follows.
    if (outcome.ok) this.emit(run, { type: 'approval_resolved', requestId });
    return outcome;
  }
}

/** Construct the live agent from the stored Hermes settings. */
export function createLiveHermesAdapter(options: LiveHermesOptions): LiveHermesAdapter {
  return new LiveHermesAdapter(options);
}
