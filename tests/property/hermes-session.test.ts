import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiveHermesAdapter } from '../../src/backends/hermes/live-hermes-adapter.js';
import type { TaskHandle } from '../../src/backends/types.js';

// Feature: capri-spatial-companion, Property 58: One Hermes session per page load
// **Validates: Requirements 34.42, 34.43, 34.44, 34.45**

const RUNS = { numRuns: 100 };
const BASE = 'https://hermes.example';
const KEY = 'sk-test-KEY-0123456789';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const enc = new TextEncoder();

interface Seen {
  readonly method: string;
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}

/** A fake Hermes: every run starts and completes at once. Records each request. */
function fakeHermes() {
  const seen: Seen[] = [];
  const fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? 'GET';
    seen.push({
      method,
      url,
      headers: { ...(init.headers as Record<string, string>) },
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    });
    const path = new URL(url).pathname;
    if (method === 'POST' && path === '/v1/runs') {
      return new Response(JSON.stringify({ run_id: 'run_abc', status: 'started' }), { status: 202, headers: { 'content-type': 'application/json' } });
    }
    if (path.endsWith('/events')) {
      const frame = `id: 1\ndata: ${JSON.stringify({ event: 'run.completed', output: 'ok', seq: 1 })}\n\n`;
      return new Response(new Blob([enc.encode(frame)]).stream(), { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    throw new TypeError('Failed to fetch');
  };
  return { seen, fetch };
}

async function drain(handle: TaskHandle): Promise<void> {
  for await (const event of handle.events) void event;
}

function newAdapter(logs: string[]) {
  const hermes = fakeHermes();
  const adapter = new LiveHermesAdapter({
    credentials: { hermes_url: BASE, hermes_key: KEY },
    fetch: hermes.fetch,
    log: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
  });
  return { adapter, hermes };
}

const sessionIds = (seen: readonly Seen[]): string[] =>
  seen.filter((s) => s.method === 'POST' && s.url === `${BASE}/v1/runs`).map((s) => (s.body as { session_id: string }).session_id);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Property 58: One Hermes session per page load', () => {
  it('sends the same session id with every request, only the new message, and keeps the id out of storage, URLs, headers, and logs', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 8 }), fc.array(fc.stringMatching(/^[a-z]{6,14}$/), { minLength: 8, maxLength: 8 }), async (count, words) => {
        const writes: string[] = [];
        const storage = { setItem: (k: string, v: string) => void writes.push(`${k}=${v}`), getItem: () => null, removeItem: () => undefined };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('sessionStorage', storage);
        const logs: string[] = [];
        const { adapter, hermes } = newAdapter(logs);
        const texts = words.slice(0, count).map((w, i) => `t${i}-${w}`);
        for (const text of texts) {
          const started = await adapter.ask({ text, note: 'Lights: lamp on.' });
          if (!started.ok) throw new Error('start failed');
          await drain(started.value);
        }
        const ids = sessionIds(hermes.seen);
        expect(ids).toHaveLength(count);
        expect(ids[0]).toMatch(UUID);
        expect(new Set(ids).size).toBe(1);

        // Only the new user message: no earlier text rides along.
        const inputs = hermes.seen.filter((s) => s.url === `${BASE}/v1/runs`).map((s) => (s.body as { input: string }).input);
        inputs.forEach((input, i) => {
          expect(input).toContain(`"${texts[i]!}"`);
          texts.slice(0, i).forEach((earlier) => expect(input).not.toContain(`"${earlier}"`));
        });

        // The id is nowhere but the body of the run request.
        const id = ids[0]!;
        expect(writes).toEqual([]);
        expect(JSON.stringify(hermes.seen.map((s) => [s.url, s.headers]))).not.toContain(id);
        expect(logs.join('\n')).not.toContain(id);
        expect(hermes.seen.every((s) => !('X-Hermes-Session-Key' in s.headers))).toBe(true);
      }),
      RUNS,
    );
  });

  it('starts a different session on a new page load (a new adapter) and on a new AR launch (startSession)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 4 }), async (launches) => {
        const ids = new Set<string>();
        const first = newAdapter([]);
        for (let launch = 0; launch < launches; launch += 1) {
          if (launch > 0) first.adapter.startSession();
          const started = await first.adapter.ask({ text: 'hello' });
          if (!started.ok) throw new Error('start failed');
          await drain(started.value);
          ids.add(sessionIds(first.hermes.seen).slice(-1)[0]!);
        }
        const reload = newAdapter([]);
        const started = await reload.adapter.ask({ text: 'hello' });
        if (!started.ok) throw new Error('start failed');
        await drain(started.value);
        ids.add(sessionIds(reload.hermes.seen)[0]!);
        expect(ids.size).toBe(launches + 1);
      }),
      RUNS,
    );
  });
});
