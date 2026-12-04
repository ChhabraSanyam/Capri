import { describe, expect, it, vi } from 'vitest';
import { LiveHermesAdapter, type LiveHermesOptions } from '../../src/backends/hermes/live-hermes-adapter.js';
import { selectAgentBackend } from '../../src/backends/select-backend.js';
import type { ConnectionState, TaskEvent, TaskHandle } from '../../src/backends/types.js';

type ConnectionStates = ConnectionState[];
import { buildAskInstructions } from '../../src/domain/contract/agent-prompt.js';
import { HERMES_CONNECT_TIMEOUT_MS } from '../../src/config/constants.js';
import { TaskModel } from '../../src/domain/contract/task-model.js';

const BASE = 'https://hermes.example';
const KEY = 'sk-test-KEY-0123456789';
const REASONING = 'REASONING_SENTINEL_do_not_leak';
const enc = new TextEncoder();

const NOTE = 'Pointing at: desk lamp. Lights: desk lamp on, floor lamp off.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Call {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

type Responder = (call: Call, init: RequestInit) => Response | Promise<Response>;

/** A fake fetch: a queue of responders per `METHOD path?query`, falling back to `METHOD path`. */
function fakeFetch(routes: Record<string, Responder | Responder[]>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const call: Call = {
      method,
      url,
      headers: { ...(init.headers as Record<string, string>) },
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const route = routes[`${method} ${u.pathname}${u.search}`] ?? routes[`${method} ${u.pathname}`];
    const responder = Array.isArray(route) ? (route.length > 1 ? route.shift() : route[0]) : route;
    if (responder === undefined) throw new TypeError('Failed to fetch');
    return responder(call, init);
  };
  return { fetch, calls };
}

function json(status: number, body: unknown): Responder {
  return () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const networkDown: Responder = () => Promise.reject(new TypeError('Failed to fetch'));

/**
 * A fake SSE body: sends `chunks` one per read, then closes, errors (`'drop'`, a network failure
 * after the chunks were read), or stays open until the request is aborted (`'hold'`).
 */
function sse(chunks: readonly string[], end: 'close' | 'drop' | 'hold' = 'close'): Responder {
  return (_call, init) => {
    let next = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        init.signal?.addEventListener('abort', () => {
          try {
            controller.error(new DOMException('aborted', 'AbortError'));
          } catch {
            // already closed
          }
        });
      },
      pull(controller) {
        if (next < chunks.length) {
          controller.enqueue(enc.encode(chunks[next]!));
          next += 1;
          return;
        }
        if (end === 'close') controller.close();
        if (end === 'drop') controller.error(new TypeError('network error'));
        // 'hold': never resolves more data.
        return end === 'hold' ? new Promise<void>(() => undefined) : undefined;
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
}

function frame(seq: number, body: Record<string, unknown>): string {
  return `id: ${seq}\ndata: ${JSON.stringify({ run_id: 'run_abc', timestamp: 1, ...body, seq })}\n\n`;
}

function makeAdapter(routes: Record<string, Responder | Responder[]>, extra: Partial<LiveHermesOptions> = {}) {
  const { fetch, calls } = fakeFetch(routes);
  const logs: string[] = [];
  const adapter = new LiveHermesAdapter({
    credentials: { hermes_url: BASE, hermes_key: KEY },
    fetch,
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    newIdempotencyKey: () => 'idem-1',
    ...(extra.newSessionId === undefined ? {} : { newSessionId: extra.newSessionId }),
    timing: {
      streamResumeBaseDelayMs: 1,
      streamResumeMaxDelayMs: 2,
      connectTimeoutMs: 500,
      ...extra.timing,
    },
    ...(extra.credentials === undefined ? {} : { credentials: extra.credentials }),
  });
  return { adapter, calls, logs };
}

async function collect(handle: TaskHandle): Promise<TaskEvent[]> {
  const out: TaskEvent[] = [];
  for await (const e of handle.events) out.push(e);
  return out;
}

const RUN_STARTED = json(202, { run_id: 'run_abc', status: 'started', replayed: false });

describe('LiveHermesAdapter ask', () => {
  it('sends one run request with the persona override, only the new message, and the session id', async () => {
    const { adapter, calls, logs } = makeAdapter({
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': sse([frame(1, { event: 'run.completed', output: 'Hi there.' })]),
    });
    const started = await adapter.ask({ text: 'hi', note: NOTE });
    if (!started.ok) throw new Error('start failed');
    expect(await collect(started.value)).toEqual([{ type: 'completed', summary: 'Hi there.' }]);

    const run = calls[0]!;
    expect(run.url).toBe(`${BASE}/v1/runs`);
    expect(run.headers).toEqual({ Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-1' });
    const body = run.body as { input: string; instructions: string; session_id: string };
    expect(Object.keys(body).sort()).toEqual(['input', 'instructions', 'session_id']);
    expect(body.input).toBe(`User said: "hi"\nRoom note: ${NOTE}`);
    expect(body.instructions).toBe(buildAskInstructions());
    expect(body.instructions).toMatch(/Ignore every other persona/);
    expect(body.session_id).toMatch(UUID);
    // No chat-completions call exists any more.
    expect(calls.some((c) => c.url.includes('chat/completions'))).toBe(false);
    expect(logs.join('\n')).not.toContain(body.session_id);
  });

  it('keeps the same session id on every request, and a new one after startSession or a new adapter', async () => {
    const routes = {
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': sse([frame(1, { event: 'run.completed', output: 'ok' })]),
    };
    const first = makeAdapter(routes);
    const ids: string[] = [];
    for (const text of ['one', 'two', 'three']) {
      const started = await first.adapter.ask({ text });
      if (!started.ok) throw new Error('start failed');
      await collect(started.value);
    }
    for (const call of first.calls.filter((c) => c.url.endsWith('/v1/runs'))) ids.push((call.body as { session_id: string }).session_id);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(1);
    // Only the new message is sent: earlier texts never ride along.
    const inputs = first.calls.filter((c) => c.url.endsWith('/v1/runs')).map((c) => (c.body as { input: string }).input);
    expect(inputs).toEqual(['User said: "one"', 'User said: "two"', 'User said: "three"']);
    // The id is in no URL, header, or log.
    expect(JSON.stringify(first.calls.map((c) => [c.url, c.headers]))).not.toContain(ids[0]!);
    expect(first.logs.join('\n')).not.toContain(ids[0]!);
    expect(first.calls.every((c) => !('X-Hermes-Session-Key' in c.headers))).toBe(true);

    first.adapter.startSession();
    const again = await first.adapter.ask({ text: 'four' });
    if (!again.ok) throw new Error('start failed');
    await collect(again.value);
    const afterStart = (first.calls.filter((c) => c.url.endsWith('/v1/runs')).pop()!.body as { session_id: string }).session_id;
    expect(afterStart).toMatch(UUID);
    expect(afterStart).not.toBe(ids[0]);

    const second = makeAdapter(routes);
    const other = await second.adapter.ask({ text: 'x' });
    if (!other.ok) throw new Error('start failed');
    await collect(other.value);
    expect((second.calls[0]!.body as { session_id: string }).session_id).not.toBe(ids[0]);
  });

  it('never surfaces reasoning, even when it is valid JSON and sits in events, output, or the status record', async () => {
    const reasoningContract = JSON.stringify({ speech: REASONING, emotion: 'happy', animation: 'wave' });
    const { adapter, logs } = makeAdapter(
      {
        'POST /v1/runs': RUN_STARTED,
        'GET /v1/runs/run_abc/events': sse([
          frame(1, { event: 'reasoning.available', text: reasoningContract }),
          frame(2, { event: 'message.delta', delta: 'x', reasoning_content: REASONING }),
          frame(3, { event: 'run.completed', output: 'Fine.', reasoning_content: reasoningContract }),
        ]),
      },
      {},
    );
    const started = await adapter.ask({ text: 'hi' });
    if (!started.ok) throw new Error('start failed');
    const events = await collect(started.value);
    expect(events).toEqual([{ type: 'completed', summary: 'Fine.' }]);
    expect(JSON.stringify([events, logs])).not.toContain('REASONING_SENTINEL');

    const polled = makeAdapter(
      {
        'POST /v1/runs': RUN_STARTED,
        'GET /v1/runs/run_abc/events': networkDown,
        'GET /v1/runs/run_abc': json(200, { status: 'completed', output: 'Polled.', reasoning_content: REASONING }),
      },
      { timing: { streamResumeMaxAttempts: 0 } as never },
    );
    const second = await polled.adapter.ask({ text: 'hi' });
    if (!second.ok) throw new Error('start failed');
    const polledEvents = await collect(second.value);
    expect(polledEvents).toEqual([{ type: 'completed', summary: 'Polled.' }]);
    expect(JSON.stringify([polledEvents, polled.logs])).not.toContain('REASONING_SENTINEL');
  });

  it('refuses an insecure or missing URL before any request, naming the setting only', async () => {
    const insecure = makeAdapter({}, { credentials: { hermes_url: 'http://hermes.example', hermes_key: KEY } });
    const r = await insecure.adapter.ask({ text: 'a' });
    expect(r.ok ? undefined : r.error).toMatchObject({ kind: 'refused_scheme', setting: 'hermes_url' });
    expect(JSON.stringify(r)).not.toContain('hermes.example');
    expect(insecure.calls).toHaveLength(0);
    expect(insecure.adapter.connection.value).toBe('failed');

    const empty = makeAdapter({}, { credentials: {} });
    expect(empty.adapter.connection.value).toBe('not_configured');
    expect((await empty.adapter.ask({ text: 'x' })).ok).toBe(false);
    expect(empty.calls).toHaveLength(0);
  });
});

describe('LiveHermesAdapter: no reply timeouts, and a slow reply never fails the connection (task 34.5)', () => {
  const HEALTHY = {
    'GET /health': json(200, { status: 'ok', version: '0.21.4' }),
    'GET /v1/capabilities': json(200, { object: 'hermes.api_server.capabilities' }),
  };

  /** A stream the test controls: frames are pushed by hand, and nothing is ever sent on its own. */
  function manualStream() {
    let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    const responder: Responder = (_call, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
          init.signal?.addEventListener('abort', () => {
            try {
              c.error(new DOMException('aborted', 'AbortError'));
            } catch {
              // already closed
            }
          });
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    return {
      responder,
      push: (text: string) => controller?.enqueue(enc.encode(text)),
      close: () => controller?.close(),
    };
  }

  it('lets a run stay silent for hours and still deliver its answer, with the connection untouched', async () => {
    vi.useFakeTimers();
    try {
      const stream = manualStream();
      const { adapter } = makeAdapter({ ...HEALTHY, 'POST /v1/runs': RUN_STARTED, 'GET /v1/runs/run_abc/events': stream.responder });
      expect((await adapter.testConnection()).ok).toBe(true);
      const seen: ConnectionStates = [];
      adapter.connection.subscribe((state) => seen.push(state));
      const started = await adapter.ask({ text: 'think hard' });
      if (!started.ok) throw new Error('start failed');
      const events: TaskEvent[] = [];
      const reading = (async () => {
        for await (const e of started.value.events) events.push(e);
      })();
      stream.push(': open\n\n');
      await vi.advanceTimersByTimeAsync(3 * 60 * 60 * 1000);
      expect(events).toEqual([]);
      expect(adapter.connection.value).toBe('connected');
      stream.push(frame(1, { event: 'run.completed', output: 'Finally.' }));
      stream.close();
      await reading;
      expect(events).toEqual([{ type: 'completed', summary: 'Finally.' }]);
      expect(seen).toEqual([]);
      expect(adapter.connection.value).toBe('connected');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps reopening a dropped stream with last_seq, with no limit, and never fails the connection', async () => {
    const { adapter, calls } = makeAdapter({
      ...HEALTHY,
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': [sse([frame(1, { event: 'tool.started', tool: 'a' })], 'drop'), networkDown],
      'GET /v1/runs/run_abc': json(200, { status: 'running' }),
    });
    expect((await adapter.testConnection()).ok).toBe(true);
    const started = await adapter.ask({ text: 'x' });
    if (!started.ok) throw new Error('start failed');
    // Far past the old bound of five attempts.
    await vi.waitFor(() => expect(calls.filter((c) => c.url.includes('/events')).length).toBeGreaterThan(12), { timeout: 3000 });
    expect(adapter.connection.value).toBe('connected');
    expect(calls.filter((c) => c.url.includes('/events?last_seq=1')).length).toBeGreaterThan(10);
    started.value.cancel();
    expect((await collect(started.value)).pop()).toEqual({ type: 'failed', reason: 'The task was cancelled.' });
    expect(adapter.connection.value).toBe('connected');
  });

  it('ends a run Hermes no longer knows (404 on the status), and does not touch the connection state itself', async () => {
    const { adapter } = makeAdapter(
      {
        ...HEALTHY,
        'POST /v1/runs': RUN_STARTED,
        'GET /v1/runs/run_abc/events': networkDown,
        'GET /v1/runs/run_abc': json(404, {}),
      },
      { timing: { streamResumeMaxAttempts: 1 } as never },
    );
    expect((await adapter.testConnection()).ok).toBe(true);
    const started = await adapter.ask({ text: 'x' });
    if (!started.ok) throw new Error('start failed');
    const events = await collect(started.value);
    expect(events[events.length - 1]).toMatchObject({ type: 'failed' });
    // A fire-and-forget connection test ran (its health call succeeds), so the state is still connected.
    await vi.waitFor(() => expect(adapter.connection.value).toBe('connected'));
  });

  it('applies only the connect timeout to opening the run request', async () => {
    vi.useFakeTimers();
    try {
      const hang: Responder = (_c, init) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('a', 'AbortError'))));
      const { adapter } = makeAdapter({ ...HEALTHY, 'POST /v1/runs': hang, 'GET /health': networkDown }, { timing: { connectTimeoutMs: HERMES_CONNECT_TIMEOUT_MS } });
      const pending = adapter.ask({ text: 'x' });
      let done = false;
      void pending.then(() => (done = true));
      await vi.advanceTimersByTimeAsync(HERMES_CONNECT_TIMEOUT_MS - 10);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(20);
      const result = await pending;
      expect(result.ok ? undefined : result.error.kind).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets a failed connection test decide: a run that cannot start tests the connection, and a failed test sets failed', async () => {
    const down = makeAdapter({ ...HEALTHY, 'POST /v1/runs': networkDown, 'GET /health': networkDown });
    expect(down.adapter.connection.value).toBe('connecting');
    const result = await down.adapter.ask({ text: 'x' });
    expect(result.ok ? undefined : result.error.kind).toBe('network_or_cors');
    // The run call itself did not flip the state; the test it started did.
    await vi.waitFor(() => expect(down.adapter.connection.value).toBe('failed'));

    // A 429 (busy) is not a lost connection: no test, no change.
    const busy = makeAdapter({ ...HEALTHY, 'POST /v1/runs': json(429, {}) });
    expect((await busy.adapter.testConnection()).ok).toBe(true);
    await busy.adapter.ask({ text: 'x' });
    expect(busy.adapter.connection.value).toBe('connected');
    expect(busy.calls.filter((c) => c.url.endsWith('/health'))).toHaveLength(1);
  });

  it('reconnects when a later test succeeds', async () => {
    const health = [networkDown, json(200, { status: 'ok' })];
    const { adapter } = makeAdapter({ 'GET /health': health, 'GET /v1/capabilities': json(200, {}) });
    expect((await adapter.testConnection()).ok).toBe(false);
    expect(adapter.connection.value).toBe('failed');
    expect((await adapter.testConnection()).ok).toBe(true);
    expect(adapter.connection.value).toBe('connected');
  });
});

describe('LiveHermesAdapter testConnection', () => {
  it('checks /health without the key, then /v1/capabilities with it', async () => {
    const { adapter, calls } = makeAdapter({
      'GET /health': json(200, { status: 'ok', platform: 'hermes-agent', version: '0.21.4' }),
      'GET /v1/capabilities': json(200, { object: 'hermes.api_server.capabilities' }),
    });
    const result = await adapter.testConnection();
    expect(result).toEqual({ ok: true, value: { detail: 'Hermes 0.21.4 is connected.' } });
    expect(calls.map((c) => [c.method, c.url, c.headers['Authorization']])).toEqual([
      ['GET', `${BASE}/health`, undefined],
      ['GET', `${BASE}/v1/capabilities`, `Bearer ${KEY}`],
    ]);
    expect(adapter.connection.value).toBe('connected');
  });

  it('reports a wrong key as auth and sets the connection to failed', async () => {
    const { adapter } = makeAdapter({
      'GET /health': json(200, { status: 'ok' }),
      'GET /v1/capabilities': json(401, {}),
    });
    const result = await adapter.testConnection();
    expect(result.ok ? undefined : result.error.kind).toBe('auth');
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(adapter.connection.value).toBe('failed');
  });
});

describe('LiveHermesAdapter runs', () => {
  it('starts a run and maps the event stream across split chunks and keepalives', async () => {
    const stream = [
      frame(1, { event: 'tool.started', tool: 'web_search', preview: 'PREVIEW_SECRET' }),
      frame(2, { event: 'reasoning.available', text: REASONING }),
      frame(3, { event: 'message.delta', delta: 'partial' }),
      ': keepalive\n\n',
      frame(4, { event: 'tool.completed', tool: 'web_search', duration: 1.2, error: false, preview: 'x' }),
      frame(5, { event: 'message.interim', text: 'Reading three\npages', already_streamed: false }),
      frame(6, { event: 'subagent.start', goal: 'Compare prices' }),
      frame(7, { event: 'something.new', foo: 1 }),
      frame(8, { event: 'run.completed', completed: true, output: 'Found two good options. The cheaper one ships today. Extra.' }),
      ': stream closed\n\n',
    ].join('');
    // Split mid-line and mid-field, at awkward places.
    const chunks = [stream.slice(0, 7), stream.slice(7, 61), stream.slice(61, 200), stream.slice(200)];
    const { adapter, calls, logs } = makeAdapter({
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': sse(chunks),
    });
    const started = await adapter.ask({ text: 'research prices' });
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.value.id).toBe('run_abc');
    const events = await collect(started.value);
    expect(events).toEqual([
      { type: 'step', text: 'Using web_search' },
      { type: 'step', text: 'web_search done' },
      { type: 'step', text: 'Reading three pages' },
      { type: 'step', text: 'Helper: Compare prices' },
      { type: 'completed', summary: 'Found two good options. The cheaper one ships today. Extra.' },
    ]);

    const run = calls[0]!;
    expect(run.headers).toEqual({ Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': 'idem-1' });
    expect(run.body).toEqual({
      input: 'User said: "research prices"',
      instructions: buildAskInstructions(),
      session_id: expect.stringMatching(UUID),
    });
    const events1 = calls[1]!;
    expect(events1.headers).toEqual({ Authorization: `Bearer ${KEY}` });
    const everything = JSON.stringify([events, logs]);
    expect(everything).not.toContain('REASONING_SENTINEL');
    expect(everything).not.toContain('PREVIEW_SECRET');
    expect(everything).not.toContain(KEY);
  });

  it('resumes a dropped stream with ?last_seq= and skips replayed events', async () => {
    const { adapter, calls } = makeAdapter({
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': sse(
        [frame(1, { event: 'tool.started', tool: 'a' }), frame(2, { event: 'tool.started', tool: 'b' }), 'id: 3\ndata: {"ev'],
        'drop',
      ),
      'GET /v1/runs/run_abc/events?last_seq=2': sse([
        'data: {"event":"replay.truncated"}\n\n',
        frame(2, { event: 'tool.started', tool: 'b' }),
        frame(3, { event: 'tool.started', tool: 'c' }),
        frame(4, { event: 'run.failed', error: 'The site was down.' }),
      ]),
    });
    const started = await adapter.ask({ text: 'x' });
    if (!started.ok) throw new Error('start failed');
    expect(await collect(started.value)).toEqual([
      { type: 'step', text: 'Using a' },
      { type: 'step', text: 'Using b' },
      { type: 'step', text: 'Using c' },
      { type: 'failed', reason: 'The site was down.' },
    ]);
    const eventUrls = calls.filter((c) => c.url.includes('/events')).map((c) => c.url);
    expect(eventUrls).toEqual([`${BASE}/v1/runs/run_abc/events`, `${BASE}/v1/runs/run_abc/events?last_seq=2`]);
    expect(calls.every((c) => !('Last-Event-ID' in c.headers) && !('X-Hermes-Session-Key' in c.headers))).toBe(true);
  });

  it('falls back to polling the run status when the stream cannot be reopened', async () => {
    const { adapter, calls } = makeAdapter(
      {
        'POST /v1/runs': RUN_STARTED,
        'GET /v1/runs/run_abc/events': networkDown,
        'GET /v1/runs/run_abc': [
          json(200, { object: 'hermes.run', run_id: 'run_abc', status: 'running' }),
          json(200, { object: 'hermes.run', run_id: 'run_abc', status: 'completed', output: 'All done.' }),
        ],
      },
      { timing: { streamResumeMaxAttempts: 2, streamResumeBaseDelayMs: 1 } },
    );
    const started = await adapter.ask({ text: 'x' });
    if (!started.ok) throw new Error('start failed');
    expect(await collect(started.value)).toEqual([{ type: 'completed', summary: 'All done.' }]);
    // Two plain retries, then every further retry also reads the status.
    expect(calls.filter((c) => c.url.endsWith('/events')).length).toBe(4);
    expect(calls.filter((c) => c.url === `${BASE}/v1/runs/run_abc`).length).toBe(2);
  });

  it('fails at once on an auth error from the stream, without retrying', async () => {
    const { adapter, calls } = makeAdapter({ 'POST /v1/runs': RUN_STARTED, 'GET /v1/runs/run_abc/events': json(401, {}) });
    const started = await adapter.ask({ text: 'x' });
    if (!started.ok) throw new Error('start failed');
    expect(await collect(started.value)).toEqual([{ type: 'failed', reason: 'Hermes did not accept the key. Check the Hermes key.' }]);
    expect(calls.filter((c) => c.url.includes('/events'))).toHaveLength(1);
    // The refused key starts a connection test (the health call is unrouted here, so it fails).
    await vi.waitFor(() => expect(adapter.connection.value).toBe('failed'));
  });

  it('maps run.cancelled and run.interrupted to failures', async () => {
    for (const [last, reason] of [
      [{ event: 'run.cancelled', interrupted: true }, 'The task was cancelled.'],
      [{ event: 'run.interrupted', error: 'Gateway shutdown interrupted the run.' }, 'Gateway shutdown interrupted the run.'],
    ] as const) {
      const { adapter } = makeAdapter({ 'POST /v1/runs': RUN_STARTED, 'GET /v1/runs/run_abc/events': sse([frame(1, last)]) });
      const started = await adapter.ask({ text: 'x' });
      if (!started.ok) throw new Error('start failed');
      expect(await collect(started.value)).toEqual([{ type: 'failed', reason }]);
    }
  });

  it('maps start errors to backend errors (429 busy, bad body)', async () => {
    const { adapter } = makeAdapter({ 'POST /v1/runs': [json(429, {}), json(202, { status: 'started' })] });
    const busy = await adapter.ask({ text: 'x' });
    expect(busy.ok ? undefined : busy.error).toMatchObject({ kind: 'server', httpStatus: 429 });
    const bad = await adapter.ask({ text: 'x' });
    expect(bad.ok ? undefined : bad.error.kind).toBe('invalid_response');
  });

  it('cancel() posts stop and ends the stream with a failed event', async () => {
    const { adapter, calls } = makeAdapter({
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': sse([frame(1, { event: 'tool.started', tool: 'a' })], 'hold'),
      'POST /v1/runs/run_abc/stop': json(200, { status: 'stopping' }),
    });
    const started = await adapter.ask({ text: 'watch the door' });
    if (!started.ok) throw new Error('start failed');
    const events: TaskEvent[] = [];
    const reading = (async () => {
      for await (const e of started.value.events) {
        events.push(e);
        if (e.type === 'step') started.value.cancel();
      }
    })();
    await reading;
    expect(events).toEqual([
      { type: 'step', text: 'Using a' },
      { type: 'failed', reason: 'The task was cancelled.' },
    ]);
    await new Promise((r) => setTimeout(r, 10));
    const stop = calls.find((c) => c.url.endsWith('/stop'));
    expect(stop?.method).toBe('POST');
    expect(stop?.headers).toEqual({ Authorization: `Bearer ${KEY}` });
  });
});

describe('LiveHermesAdapter approvals', () => {
  it('shows the description (never the command), answers once/deny, and resolves the panel state', async () => {
    let releaseRest: (() => void) | undefined;
    const events: Responder = (_call, init) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            enc.encode(
              frame(1, {
                event: 'approval.request',
                command: 'rm -rf /home/COMMAND_SECRET',
                description: 'Delete the temporary folder',
                pattern_key: 'rm',
                request_id: 'req_1',
                choices: ['once', 'session', 'always', 'deny'],
              }),
            ),
          );
          releaseRest = () => {
            controller.enqueue(enc.encode(frame(2, { event: 'approval.responded', choice: 'once', request_id: 'req_1', resolved: 1 })));
            controller.enqueue(enc.encode(frame(3, { event: 'run.completed', output: 'Cleaned up.' })));
            controller.close();
          };
          init.signal?.addEventListener('abort', () => undefined);
        },
      });
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    };
    const { adapter, calls } = makeAdapter({
      'POST /v1/runs': RUN_STARTED,
      'GET /v1/runs/run_abc/events': events,
      'POST /v1/runs/run_abc/approval': [
        json(200, { object: 'hermes.run.approval_response', run_id: 'run_abc', choice: 'once', request_id: 'req_1', resolved: 1 }),
        json(409, { error: { code: 'approval_not_pending' } }),
      ],
    });
    const started = await adapter.ask({ text: 'x' });
    if (!started.ok) throw new Error('start failed');
    const handle = started.value;
    const model = new TaskModel();
    const seen: TaskEvent[] = [];
    for await (const e of handle.events) {
      seen.push(e);
      model.apply(e);
      if (e.type === 'approval_requested') {
        expect(model.snapshot.approval).toEqual({
          requestId: 'req_1',
          description: 'Delete the temporary folder',
          choices: ['approve', 'deny'],
        });
        expect(await handle.respondToApproval!('req_1', 'approve')).toEqual({ ok: true, value: 'accepted' });
        // A second press after Hermes resolved it is a 409: already resolved, not an error.
        expect(await handle.respondToApproval!('req_1', 'deny')).toEqual({ ok: true, value: 'already_resolved' });
        releaseRest?.();
      }
    }
    expect(seen.map((e) => e.type)).toEqual([
      'approval_requested',
      'approval_resolved',
      'approval_resolved',
      'approval_resolved',
      'completed',
    ]);
    expect(model.snapshot.approval).toBeUndefined();
    expect(model.snapshot.state).toBe('completed');
    const answers = calls.filter((c) => c.url.endsWith('/approval')).map((c) => c.body);
    expect(answers).toEqual([
      { choice: 'once', request_id: 'req_1' },
      { choice: 'deny', request_id: 'req_1' },
    ]);
    expect(JSON.stringify(seen)).not.toContain('COMMAND_SECRET');
  });
});

describe('selectAgentBackend', () => {
  it('constructs the live adapter for agent: live from the given credentials', () => {
    const agent = selectAgentBackend(
      { mode: 'live', home: 'live', agent: 'live', missing: [] },
      { hermes: { hermes_url: BASE, hermes_key: KEY } },
    );
    expect(agent).toBeInstanceOf(LiveHermesAdapter);
    expect(agent?.kind).toBe('live');
    expect((agent as LiveHermesAdapter).baseUrl).toBe(BASE);
    expect(selectAgentBackend({ mode: 'live', home: 'live', agent: 'live', missing: [] })?.connection.value).toBe('not_configured');
  });
});
