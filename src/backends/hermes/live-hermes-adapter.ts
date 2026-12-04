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
 *   run: only a connect timeout on opening a request. When the stream ends or drops before a terminal
 *   event, the run's status (`GET /v1/runs/{id}`) is read first, because a finished run's reply is
 *   there (Hermes 0.21.4 as released serves each run's stream once and has no replay). A run still
 *   going gets its stream reopened with `?last_seq=` (doubling delay up to a cap, no limit). When
 *   Hermes answers 404 to the events request, the stream is gone for good and the status is polled
 *   until the run ends. A 404 for a run Capri started never means a wrong address: it is a run
 *   Hermes no longer has, which completes with the text already received, else fails with a
 *   run-specific message. The reply is `run.completed`'s `output`, else the streamed
 *   `message.delta` text, else the `message.interim` text. Frames at or below the last seen `seq`
 *   are skipped, so a resume never repeats an event. `cancel()` sends `POST /v1/runs/{id}/stop` and
 *   ends the stream with a `failed` event, as `TaskHandle` promises.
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
  readonly streamResumeBaseDelayMs: number;
  readonly streamResumeMaxDelayMs: number;
}

export const DEFAULT_HERMES_TIMING: HermesTiming = {
  connectTimeoutMs: HERMES_CONNECT_TIMEOUT_MS,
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
/**
 * Stream failures that no resume can fix. `not_found` is not one: for a run already started it means
 * the stream is gone (handled by reading the status), never a wrong address.
 */
const FATAL_STREAM = new Set<BackendError['kind']>(['auth', 'bad_config', 'refused_scheme']);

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

/**
 * The debug log of event names: one line per change of name, and a count when a name repeats (a long
 * reply is hundreds of `message.delta` frames). Names only, never text.
 */
class EventNameLog {
  private last: string | undefined;
  private repeats = 0;

  constructor(private readonly log: HermesLog) {}

  note(name: string): void {
    if (name === this.last) {
      this.repeats += 1;
      return;
    }
    this.flush();
    this.last = name;
    this.repeats = 1;
    this.log.info(`hermes: event ${name}`);
  }

  flush(): void {
    if (this.last !== undefined && this.repeats > 1) this.log.info(`hermes: event ${this.last} x${this.repeats}`);
    this.last = undefined;
    this.repeats = 0;
  }
}

/** How one reading of the event stream ended. */
type StreamEnd =
  | { readonly kind: 'ended' | 'dropped'; readonly advanced: boolean }
  | { readonly kind: 'terminal' | 'stopped' | 'gone' }
  | { readonly kind: 'fatal'; readonly error: BackendError };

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
  /** The `message.delta` text so far: the reply when the run's own `output` is empty or never arrives. */
  deltaText: string;
  /** The `message.interim` text so far: the reply when there is no delta text either. */
  interimText: string;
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
      deltaText: '',
      interimText: '',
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

  /** The streamed reply text so far: the delta text, else the interim text. Empty when there is none. */
  private streamedReply(run: Run): string {
    const deltas = run.deltaText.trim();
    return deltas !== '' ? deltas : run.interimText.trim();
  }

  /** The event that ends the run for a terminal frame, with the streamed text standing in for an empty `output`. */
  private terminalEvent(run: Run, mapped: WireTaskEvent): TaskEvent {
    const event = mapped.event ?? { type: 'failed' as const, reason: HERMES_ERRORS.streamLost };
    if (event.type === 'completed' && event.summary.trim() === '') {
      const streamed = this.streamedReply(run);
      if (streamed !== '') return { type: 'completed', summary: streamed };
    }
    return event;
  }

  /**
   * Apply one mapped frame: `terminal` when the run ended, `advanced` when it moved the run on (a
   * new `seq`, an event, or reply text), `skipped` for a repeat or an ignorable frame.
   */
  private apply(run: Run, mapped: WireTaskEvent): 'terminal' | 'advanced' | 'skipped' {
    let advanced = false;
    if (mapped.seq !== undefined) {
      if (run.lastSeq !== undefined && mapped.seq <= run.lastSeq) return 'skipped';
      run.lastSeq = mapped.seq;
      advanced = true;
    }
    if (mapped.delta !== undefined) {
      run.deltaText = (run.deltaText + mapped.delta).slice(0, TIER2.maxReplyScanChars);
      advanced = true;
    }
    if (mapped.interim !== undefined) {
      run.interimText = `${run.interimText}${run.interimText === '' ? '' : '\n'}${mapped.interim}`.slice(0, TIER2.maxReplyScanChars);
      advanced = true;
    }
    if (mapped.terminal) {
      this.finish(run, this.terminalEvent(run, mapped));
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
   *
   * Each time the stream ends or drops before a terminal event, the status is read before anything is
   * reopened. Hermes 0.21.4 as released serves a run's stream once: a reply that finished while the
   * stream was down is only in the status, and a reopening gets a 404.
   */
  private async pump(http: HermesHttp, run: Run): Promise<void> {
    const signal = run.controller.signal;
    let failures = 0;
    let eventsGone = false;
    try {
      while (!run.finished) {
        if (!eventsGone) {
          const end = await this.readStream(http, run);
          if (run.finished || signal.aborted || end.kind === 'terminal' || end.kind === 'stopped') return;
          if (end.kind === 'fatal') return this.failFatal(run, end.error);
          if (end.kind === 'gone') {
            eventsGone = true;
            http.log.warn('hermes: the run event stream is gone, so the run status is read instead');
          } else if (end.kind === 'ended' || end.kind === 'dropped') {
            http.log.info(`hermes: the event stream ${end.kind === 'ended' ? 'ended' : 'dropped'} before a terminal event`);
            // Only real progress resets the backoff, so a server that drops right after a repeated
            // or ignorable frame keeps backing off.
            failures = end.advanced ? 1 : failures + 1;
          }
        }
        if ((await this.pollOnce(http, run)) === 'ended') return;
        if (run.finished || signal.aborted) return;
        await pause(eventsGone ? this.statusPollMs() : this.backoffMs(failures), signal);
      }
    } catch {
      // Defensive: a bug here must not leave the run waiting forever.
    } finally {
      this.finish(run, { type: 'failed', reason: HERMES_ERRORS.streamLost });
    }
  }

  /** Open the event stream after `lastSeq` and apply its frames until it ends, drops, or the run ends. */
  private async readStream(http: HermesHttp, run: Run): Promise<StreamEnd> {
    const signal = run.controller.signal;
    const url = hermesUrl(http.endpoint, this.wire.eventsRequest(run.runId, run.lastSeq).path);
    const names = new EventNameLog(http.log);
    let advanced = false;
    try {
      for await (const frame of this.source.open(url, http.auth, signal)) {
        const mapped = this.wire.fromTaskEvent(frame);
        names.note(mapped === null ? '(unreadable)' : (mapped.name ?? '(unnamed)'));
        const applied = mapped === null ? 'skipped' : this.apply(run, mapped);
        if (applied === 'terminal') return { kind: 'terminal' };
        if (applied === 'advanced') advanced = true;
      }
    } catch (cause) {
      if (run.finished || signal.aborted) return { kind: 'stopped' };
      const error = cause instanceof HermesTransportError ? cause.error : undefined;
      if (error?.kind === 'not_found') return { kind: 'gone' };
      if (error !== undefined && FATAL_STREAM.has(error.kind)) return { kind: 'fatal', error };
      return { kind: 'dropped', advanced };
    } finally {
      names.flush();
    }
    if (run.finished || signal.aborted) return { kind: 'stopped' };
    return { kind: 'ended', advanced };
  }

  /** The wait before reopening after `failures` failures in a row: doubling, up to the cap. */
  private backoffMs(failures: number): number {
    const doublings = Math.min(Math.max(failures - 1, 0), 20);
    return Math.min(this.timing.streamResumeMaxDelayMs, this.timing.streamResumeBaseDelayMs * 2 ** doublings);
  }

  /** The wait between status reads once the event stream is gone. */
  private statusPollMs(): number {
    return Math.min(this.timing.streamResumeMaxDelayMs, this.timing.streamResumeBaseDelayMs * 3);
  }

  /** End the run for a failure no retry can fix, and let a connection test judge a refused key. */
  private failFatal(run: Run, error: BackendError): void {
    if (CONNECTION_FAILURES.has(error.kind)) void this.testConnection();
    this.finish(run, { type: 'failed', reason: error.message });
  }

  /**
   * Hermes no longer has this run (its status is 404). If text of the reply already arrived, that
   * text is the reply. Otherwise the run fails with a message that blames the run, not the address.
   */
  private runForgotten(http: HermesHttp, run: Run): void {
    const streamed = this.streamedReply(run);
    if (streamed !== '') {
      http.log.info('hermes: Hermes no longer has the run, so the text received so far is the reply');
      this.finish(run, { type: 'completed', summary: streamed });
      return;
    }
    this.finish(run, { type: 'failed', reason: HERMES_ERRORS.runGone });
  }

  /** `GET /v1/runs/{id}` once: `ended` when the run is over, else `open`. */
  private async pollOnce(http: HermesHttp, run: Run): Promise<'ended' | 'open'> {
    const signal = run.controller.signal;
    const reply = await this.call(http, this.wire.statusRequest(run.runId), signal);
    if (run.finished || signal.aborted) return 'ended';
    const status = reply.ok ? this.wire.fromRunStatus(reply.value) : reply;
    if (status.ok) {
      http.log.info(`hermes: run status ${status.value.name ?? '(unnamed)'}`);
      const done = status.value;
      // Finished according to Hermes, with no text in the record and none streamed: the reply never reached Capri.
      if (done.terminal && done.event?.type === 'completed' && done.event.summary.trim() === '' && this.streamedReply(run) === '') {
        this.finish(run, { type: 'failed', reason: HERMES_ERRORS.replyLost });
        return 'ended';
      }
      return this.apply(run, done) === 'terminal' ? 'ended' : 'open';
    }
    if (status.error.kind === 'not_found') {
      this.runForgotten(http, run);
      return 'ended';
    }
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
