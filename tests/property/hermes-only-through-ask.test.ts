import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import manifestText from '../../voice/voice-manifest.txt?raw';
import { createManualClock } from '../../src/app/clock.js';
import { createEventBus, type AppEvents } from '../../src/app/events.js';
import { createLogger } from '../../src/app/logger.js';
import { createSeededRng } from '../../src/app/rng.js';
import type { AskHandlers, TaskPort } from '../../src/app/task-flow.js';
import { VoiceLoop, type SttPort, type TextSource, type VoiceUiPort } from '../../src/app/voice-loop.js';
import { createMockHome } from '../../src/backends/mock/mock-home.js';
import { createStore } from '../../src/backends/observable.js';
import type { AgentAskRequest, ConnectionState } from '../../src/backends/types.js';
import { HackRunner } from '../../src/domain/actions/hack-runner.js';
import { PlaceBook } from '../../src/domain/actions/places.js';
import { TimerService } from '../../src/domain/actions/timers.js';
import { buildCommandCatalog } from '../../src/domain/commands/command-catalog.js';
import { TierRouter } from '../../src/domain/contract/tier-router.js';
import { DeviceRegistry } from '../../src/domain/devices/registry.js';
import { Persona } from '../../src/domain/persona/persona.js';
import type { Utterance } from '../../src/domain/persona/utterance.js';
import { GREETING_PHRASES, PHRASE_TABLE } from '../../src/domain/speech-lang/phrases.js';
import { parseVoiceManifest } from '../../src/domain/speech/voice-manifest.js';

// Feature: capri-spatial-companion, Property 61: Hermes is reached only through Ask Hermes
// **Validates: Requirements 34.35, 34.57, 34.58, 34.60, 34.65**
const RUNS = { numRuns: 100 };

function manifest() {
  const parsed = parseVoiceManifest(manifestText);
  if (!parsed.ok) throw new Error('manifest');
  return parsed.manifest;
}

/** A task port that records every request and lets the test end each one. */
function fakeTasks() {
  const asks: AgentAskRequest[] = [];
  const open: AskHandlers[] = [];
  const port: TaskPort = {
    ask: async (request, handlers) => {
      asks.push(request);
      open.push(handlers);
    },
    cancel: () => {
      const had = open.length > 0;
      for (const h of open.splice(0)) h.onSettled?.();
      return had;
    },
  };
  return { port, asks, open };
}

function rig(state: ConnectionState | undefined) {
  const clock = createManualClock(0);
  const events = createEventBus<AppEvents>(createLogger('test'));
  const home = createMockHome({ latencyMs: 0 });
  const registry = new DeviceRegistry({ events });
  registry.add({ entityId: 'mock.bulb_1', name: 'desk lamp', position: { x: 1, y: 1, z: -1 } });
  const said: Utterance[] = [];
  const persona = new Persona({ rng: createSeededRng(9), clock, manifest: manifest(), deliver: (l) => void said.push(l) });
  const stt: SttPort = {
    state: 'ready',
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(''),
    onPartial: () => () => undefined,
    onFailure: () => () => undefined,
    setGrammar: () => undefined,
  };
  const ui: VoiceUiPort = {
    setListening: () => undefined,
    showPartial: () => undefined,
    showFinal: () => undefined,
    setFailure: () => undefined,
  };
  const runner = new HackRunner({
    getAnimator: () => undefined,
    vfx: { flick: () => undefined, beam: () => undefined, pulse: () => undefined, hold: () => undefined, end: () => undefined },
    backend: home,
    persona: { say: (request) => persona.say(request, { gestures: false }) },
    resolveTarget: () => ({ x: 0, y: 1, z: -1 }),
    events,
  });
  const tasks = fakeTasks();
  const prompts: string[] = [];
  const pending: boolean[] = [];
  const loop = new VoiceLoop({
    events,
    clock,
    logger: createLogger('test'),
    stt,
    ui,
    registry,
    places: new PlaceBook(),
    pointing: { pointed: undefined, selected: undefined, deictic: undefined, confirmPointed: () => undefined },
    persona,
    abilities: {
      navigate: () => ({ status: 'started' }),
      lookAt: () => ({ status: 'done' }),
      pointAt: () => ({ status: 'done' }),
      lookAtUser: () => ({ status: 'done' }),
    },
    runner,
    timers: new TimerService(clock),
    getAnimator: () => ({ play: () => Promise.resolve(), setEmotion: () => undefined }),
    getSurfaces: () => [],
    getHead: () => undefined,
    getGazeRay: () => ({ origin: { x: 0, y: 1.2, z: 0 }, direction: { x: 0, y: 0, z: -1 } }),
    getUiAim: () => ({ panels: [], buttonCenter: undefined }),
    canTalk: () => true,
    getDominant: () => 'right',
    router: new TierRouter({ agent: state === undefined ? undefined : { connection: createStore<ConnectionState>(state) } }),
    tasks: tasks.port,
    onHermesPrompt: (mode) => void prompts.push(mode),
    onPendingChange: (p) => void pending.push(p),
  });
  return { loop, said, tasks, prompts, pending, registry };
}

const catalogTexts = buildCommandCatalog(PHRASE_TABLE, []).filter((r) => r.runText !== undefined).map((r) => r.runText!);
const arbSource = fc.constantFrom<TextSource>('speech', 'keyboard', 'quick_action');
const arbState = fc.constantFrom<ConnectionState | undefined>('connected', 'connecting', 'failed', 'not_configured', undefined);
/** Phrases, greetings, task phrases, chat text, and free text. */
const arbText = fc.oneof(
  fc.constantFrom(...catalogTexts),
  fc.constantFrom(...GREETING_PHRASES),
  fc.constantFrom('run my evening routine', 'watch the door', 'research it and tell me when done'),
  fc.constantFrom('tell me a joke', 'how are you', 'good morning', 'what can you do', 'what is the capital of france'),
  fc.string({ maxLength: 40 }),
);

describe('Property 61: Hermes is reached only through Ask Hermes', () => {
  it('sends no request to Hermes for any phrase, greeting, task phrase, or chat text, from any source', async () => {
    await fc.assert(
      fc.asyncProperty(arbText, arbSource, arbState, async (text, source, state) => {
        const r = rig(state);
        await r.loop.submitText(text, source);
        expect(r.tasks.asks).toHaveLength(0);
        expect(r.loop.hermesPending).toBe(false);
        // Only "ask hermes" opens the prompt, and only while connected.
        const askedForHermes = r.loop.lastProcessed?.intent.type === 'hermes_prompt';
        expect(r.prompts.length === 1).toBe(askedForHermes && state === 'connected');
      }),
      RUNS,
    );
  });

  it('plays one greeting-situation line with a wave for a greeting, and sends nothing to Hermes', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...GREETING_PHRASES), arbSource, arbState, async (phrase, source, state) => {
        const r = rig(state);
        await r.loop.submitText(phrase, source);
        expect(r.said).toHaveLength(1);
        const line = r.said[0]!;
        expect(line.librarySituation).toBe('greeting');
        expect(line.gesture).toBe('wave');
        expect(line.text).not.toMatch(/hermes|setup page/i);
        expect(r.tasks.asks).toHaveLength(0);
      }),
      RUNS,
    );
  });

  it('answers every other free-form text with the Tier 1 fallback line, whatever the connection', async () => {
    const arbFree = fc.oneof(
      fc.constantFrom('run my evening routine', 'tell me a joke', 'how are you', 'what is the capital of france'),
      fc.array(fc.constantFrom('blorp', 'flarn', 'capital', 'france', 'why', 'sky', 'blue'), { minLength: 1, maxLength: 5 }).map((w) => w.join(' ')),
    );
    await fc.assert(
      fc.asyncProperty(arbFree, arbSource, arbState, async (text, source, state) => {
        const r = rig(state);
        await r.loop.submitText(text, source);
        expect(r.said).toHaveLength(1);
        expect(r.said[0]!.librarySituation).toBe('repeat');
        expect(r.said[0]!.text).not.toMatch(/hermes|setup page/i);
        expect(r.tasks.asks).toHaveLength(0);
      }),
      RUNS,
    );
  });

  it('sends a request to Hermes only from the Ask Hermes entry, and only while connected', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, maxLength: 60 }), arbState, async (text, state) => {
        const r = rig(state);
        await r.loop.askHermes(text);
        const sendable = text.trim() !== '' && state === 'connected';
        expect(r.tasks.asks).toHaveLength(sendable ? 1 : 0);
        if (sendable) expect(r.tasks.asks[0]!.text).toBe(text.trim());
        if (!sendable && text.trim() !== '') {
          // Not connected: Capri says the not-connected line and nothing is sent.
          expect(r.said).toHaveLength(1);
          expect(r.said[0]!.text).toMatch(/setup page/i);
        }
      }),
      RUNS,
    );
  });
});
