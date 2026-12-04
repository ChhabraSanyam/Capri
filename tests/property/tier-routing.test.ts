import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createManualClock } from '../../src/app/clock.js';
import { createSeededRng } from '../../src/app/rng.js';
import { createStore } from '../../src/backends/observable.js';
import type { ConnectionState } from '../../src/backends/types.js';
import type { ActionWorldView } from '../../src/domain/contract/response-contract.js';
import {
  HERMES_NOT_CONNECTED,
  HERMES_UNAVAILABLE,
  interpretRunOutput,
  routeTier,
  TierRouter,
} from '../../src/domain/contract/tier-router.js';
import { DeviceRegistry } from '../../src/domain/devices/registry.js';
import { Persona } from '../../src/domain/persona/persona.js';
import { sentenceCount } from '../../src/domain/persona/truncate.js';
import { buildCommandCatalog } from '../../src/domain/commands/command-catalog.js';
import { GREETING_PHRASES, HERMES_PROMPT_PHRASES, PHRASE_TABLE } from '../../src/domain/speech-lang/phrases.js';
import { processText } from '../../src/domain/speech-lang/process-text.js';

// Feature: capri-spatial-companion, Property 42: Tier routing and fallback
// **Validates: Requirements 17.11, 20.1, 20.8, 20.9, 33.17, 33.18, 33.57, 34.39, 34.40, 34.41, 34.58, 34.59**

const RUNS = { numRuns: 100 };

let n = 0;
const registry = new DeviceRegistry({ idFactory: () => `id-${(n += 1)}` });
registry.add({ entityId: 'light.desk', name: 'desk lamp', position: { x: 1, y: 1, z: -1 } });
const pointed = registry.all()[0]!.id;
const ctx = { registry, places: ['reading nook'], pointed };
const world: ActionWorldView = { registry, surfaces: [], places: ['reading nook'] };

/** Deterministic (Tier 1) phrases: lights, abilities, timers, places. */
const TIER1_TEXTS: readonly string[] = [
  // The tappable Commands_Tile rows: the Lights and Capri groups (tasks 33.9, 34.6).
  ...buildCommandCatalog(PHRASE_TABLE, registry.all())
    .filter((r) => r.runText !== undefined)
    .map((r) => r.runText!),
  'turn on the desk lamp',
  'set a timer for five minutes',
  'remember this as my corner',
  'look at me',
  'that one',
];

const arbText = fc.oneof(
  fc.constantFrom(...TIER1_TEXTS),
  fc.constantFrom(...GREETING_PHRASES),
  fc.constantFrom('run my evening routine', 'watch the door', 'tell me a joke', 'how are you', 'research it and tell me when done'),
  fc.constantFrom(...HERMES_PROMPT_PHRASES.map((p) => p.phrase)),
  fc.string({ maxLength: 40 }),
  fc.array(fc.constantFrom('blorp', 'flarn', 'capital', 'france', 'why', 'sky', 'blue'), { minLength: 1, maxLength: 5 }).map((w) => w.join(' ')),
);
const arbState = fc.constantFrom<ConnectionState | undefined>('connected', 'connecting', 'failed', 'not_configured', undefined);
describe('Property 42: Tier routing and fallback', () => {
  it('never routes text to Hermes, and only "ask hermes" depends on the connection', () => {
    fc.assert(
      fc.property(arbText, arbState, (text, state) => {
        const { action } = processText(text, ctx);
        const route = routeTier(action, state);
        if (action.type === 'resolved' && action.command.kind === 'hermes_prompt') {
          // "ask hermes" opens the prompt on Tier 1 while Hermes can answer, else the not-connected line.
          expect(route).toEqual(
            state === 'connected'
              ? { tier: 1, reason: 'deterministic' }
              : { tier: 1, reason: 'agent_unavailable', say: HERMES_NOT_CONNECTED },
          );
          return;
        }
        // Every other line, free-form text and greetings included, stays on Tier 1 with or without an
        // agent (Requirements 17.11, 34.58).
        expect(route).toEqual({ tier: 1, reason: 'deterministic' });
      }),
      RUNS,
    );
  });
  it('the router reads only the agent connection and has no Tier 2 route at all', () => {
    fc.assert(
      fc.property(arbText, arbState, (text, state) => {
        const router = new TierRouter({ agent: state === undefined ? undefined : { connection: createStore<ConnectionState>(state) } });
        const route = router.route(processText(text, ctx).action);
        expect(route.tier).toBe(1);
      }),
      RUNS,
    );
  });
  it('shows any final run text as a bounded plain reply or a validated contract, never reasoning', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 700 }),
        fc.string({ maxLength: 60 }),
        fc.constantFrom('think', 'thinking', 'reasoning', 'thought'),
        (answer, reasoning, tag) => {
          const raw = `<${tag}>REASONING_SENTINEL ${reasoning}</${tag}>${answer}`;
          const out = interpretRunOutput(raw, world);
          expect(JSON.stringify(out)).not.toContain('REASONING_SENTINEL');
          if (out.tier === 1) {
            expect(out.say).toEqual(HERMES_UNAVAILABLE);
            return;
          }
          expect(Array.from(out.speech).length).toBeLessThanOrEqual(280);
          expect(out.speech).not.toMatch(/[\u0000-\u001f]/);
        },
      ),
      RUNS,
    );
  });

  it('the not-connected line names Hermes and the setup page in at most two sentences', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 - 1 }), (seed) => {
        const persona = new Persona({ rng: createSeededRng(seed), clock: createManualClock(0) });
        const lines = persona.utter(HERMES_NOT_CONNECTED);
        expect(lines).toHaveLength(1);
        const line = lines[0]!;
        expect(line.claims).toBe('neutral');
        expect(line.text).toMatch(/hermes/i);
        expect(line.text).toMatch(/setup page/i);
        expect(sentenceCount(line.text)).toBeLessThanOrEqual(2);
      }),
      RUNS,
    );
  });
});
