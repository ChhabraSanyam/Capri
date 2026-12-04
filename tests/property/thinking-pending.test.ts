import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createManualClock } from '../../src/app/clock.js';
import { createEventBus, type AppEvents } from '../../src/app/events.js';
import { createLogger } from '../../src/app/logger.js';
import { createSeededRng } from '../../src/app/rng.js';
import type { AskHandlers, TaskPort } from '../../src/app/task-flow.js';
import { VoiceLoop, type SttPort, type VoiceUiPort } from '../../src/app/voice-loop.js';
import { createMockHome } from '../../src/backends/mock/mock-home.js';
import { createStore } from '../../src/backends/observable.js';
import type { ConnectionState } from '../../src/backends/types.js';
import { HackRunner } from '../../src/domain/actions/hack-runner.js';
import { PlaceBook } from '../../src/domain/actions/places.js';
import { TimerService } from '../../src/domain/actions/timers.js';
import { TierRouter } from '../../src/domain/contract/tier-router.js';
import { DeviceRegistry } from '../../src/domain/devices/registry.js';
import { Persona } from '../../src/domain/persona/persona.js';

// Feature: capri-spatial-companion, Property 62: HUD tiles and thinking indicator
// **Validates: Requirements 34.61, 34.63, 34.64** (the pending state that shows the indicator and the Cancel tile)
const RUNS = { numRuns: 100 };

type Op = 'start' | 'reply' | 'fail' | 'cancel';

function rig() {
  const clock = createManualClock(0);
  const events = createEventBus<AppEvents>(createLogger('test'));
  const registry = new DeviceRegistry({ events });
  const persona = new Persona({ rng: createSeededRng(4), clock, deliver: () => undefined });
  const open: AskHandlers[] = [];
  const tasks: TaskPort = {
    ask: async (_request, handlers) => void open.push(handlers),
    cancel: () => {
      const had = open.length > 0;
      for (const h of open.splice(0)) h.onSettled?.();
      return had;
    },
  };
  const stt: SttPort = {
    state: 'ready',
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(''),
    onPartial: () => () => undefined,
    onFailure: () => () => undefined,
    setGrammar: () => undefined,
  };
  const ui: VoiceUiPort = { setListening: () => undefined, showPartial: () => undefined, showFinal: () => undefined, setFailure: () => undefined };
  const home = createMockHome({ latencyMs: 0 });
  const runner = new HackRunner({
    getAnimator: () => undefined,
    vfx: { flick: () => undefined, beam: () => undefined, pulse: () => undefined, hold: () => undefined, end: () => undefined },
    backend: home,
    persona: { say: (request) => persona.say(request, { gestures: false }) },
    resolveTarget: () => ({ x: 0, y: 1, z: -1 }),
    events,
  });
  const changes: boolean[] = [];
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
    getGazeRay: () => undefined,
    getUiAim: () => ({ panels: [], buttonCenter: undefined }),
    canTalk: () => true,
    getDominant: () => 'right',
    router: new TierRouter({ agent: { connection: createStore<ConnectionState>('connected') } }),
    tasks,
    onPendingChange: (p) => void changes.push(p),
  });
  return { loop, open, changes };
}

describe('Property 62: the Thinking_Indicator shows exactly while a request is pending', () => {
  it('follows any timeline of request starts, replies, failures, and cancels', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom<Op>('start', 'start', 'reply', 'fail', 'cancel'), { maxLength: 24 }), async (ops) => {
        const r = rig();
        let outstanding = 0;
        for (const op of ops) {
          if (op === 'start') {
            await r.loop.askHermes('what is the sky');
            outstanding += 1;
          } else if (op === 'cancel') {
            r.loop.cancelHermes();
            r.open.length = 0;
            outstanding = 0;
          } else {
            const handlers = r.open.shift();
            if (handlers === undefined) continue;
            if (op === 'reply') await handlers.onReply('Blue.');
            handlers.onSettled?.();
            outstanding -= 1;
          }
          // The indicator and the Cancel tile follow the pending flag, and the flag follows the requests.
          expect(r.loop.hermesPending).toBe(outstanding > 0);
        }
        // Every change the indicator saw alternates, ending on the current state.
        for (let i = 1; i < r.changes.length; i += 1) expect(r.changes[i]).toBe(!r.changes[i - 1]);
        expect(r.changes.length === 0 ? false : r.changes[r.changes.length - 1]).toBe(r.loop.hermesPending);
      }),
      RUNS,
    );
  });
});
