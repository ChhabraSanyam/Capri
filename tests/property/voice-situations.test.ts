import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import manifestText from '../../voice/voice-manifest.txt?raw';
import { createManualClock } from '../../src/app/clock.js';
import { createSeededRng } from '../../src/app/rng.js';
import { Persona, type PersonaRequest } from '../../src/domain/persona/persona.js';
import { situationOf } from '../../src/domain/persona/situations.js';
import { VariantPicker } from '../../src/domain/speech/variant-picker.js';
import {
  RESERVED_SITUATIONS,
  SITUATIONS,
  SITUATION_CLAIMS,
  SUBJECT_SITUATIONS,
  allVoiceLines,
  formatVoiceManifest,
  parseVoiceManifest,
  validateClaims,
  validateManifest,
  type Situation,
  type VoiceLine,
  type VoiceManifest,
} from '../../src/domain/speech/voice-manifest.js';

const parsed = parseVoiceManifest(manifestText);
if (!parsed.ok) throw new Error('voice manifest does not parse');
const SHIPPED = parsed.manifest;

const lamp = { kind: 'light', device: 'desk lamp', command: { kind: 'off' } } as const;
const task = { kind: 'task', taskKind: 'research' } as const;
const requestArb: fc.Arbitrary<PersonaRequest> = fc.constantFrom<PersonaRequest>(
  { kind: 'greeting' },
  { kind: 'idle_ignored' },
  { kind: 'ask_repeat' },
  { kind: 'timer_done', minutes: 5 },
  { kind: 'integration_failed', integration: 'hermes', error: 'No route.' },
  { kind: 'call', state: 'pending', subject: lamp },
  { kind: 'call', state: 'success', subject: lamp },
  { kind: 'call', state: 'failure', subject: lamp, error: 'Offline.' },
  { kind: 'call', state: 'pending', subject: task },
  { kind: 'call', state: 'success', subject: task },
  { kind: 'call', state: 'failure', subject: task, error: 'Timed out.' },
  { kind: 'ask_pointed' },
  { kind: 'hermes_not_connected' },
  { kind: 'timer_set', minutes: 2 },
);

const wordArb = fc.stringMatching(/^[A-Za-z]{1,8}$/);
const filler = fc.array(wordArb, { minLength: 0, maxLength: 3 }).map((w) => w.join(' '));
const SUBJECT_WORD = fc.constantFrom('light', 'lights', 'lamp', 'bulb', 'device', 'Hermes');

function lines(prefix: string, count: number, claims: VoiceLine['claims']): VoiceLine[] {
  return Array.from({ length: count }, (_, i) => ({ id: `${prefix}_${String(i + 1).padStart(2, '0')}`, claims, text: `Line ${i + 1}.` }));
}

describe('Property 55: Voice lines match their situation', () => {
  // Feature: capri-spatial-companion, Property 55: Voice lines match their situation
  it('plays only lines of the situation mapped to the request, and never the previous line of that situation', () => {
    fc.assert(
      fc.property(fc.integer(), fc.array(requestArb, { minLength: 1, maxLength: 30 }), (seed, requests) => {
        const persona = new Persona({ rng: createSeededRng(seed), clock: createManualClock(0), manifest: SHIPPED });
        const previous = new Map<Situation, string>();
        for (const request of requests) {
          const situation = situationOf(request);
          for (const line of persona.utter(request)) {
            if (line.libraryId === undefined) continue;
            expect(situation).toBeDefined();
            expect(line.librarySituation).toBe(situation);
            expect(SHIPPED.situations[situation!].some((l) => l.id === line.libraryId)).toBe(true);
            expect(line.claims).toBe(SITUATION_CLAIMS[situation!]);
            expect(line.libraryId).not.toBe(previous.get(situation!));
            previous.set(situation!, line.libraryId);
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('rejects any line that mentions a light, a device, or Hermes outside the situations about it', () => {
    const subjectSituations = new Set<Situation>([...SUBJECT_SITUATIONS.light, ...SUBJECT_SITUATIONS.hermes]);
    const off = SITUATIONS.filter((s) => !subjectSituations.has(s));
    fc.assert(
      fc.property(fc.constantFrom(...off), SUBJECT_WORD, filler, filler, (situation, word, before, after) => {
        const text = `${before} ${word} ${after}`.replace(/\s+/g, ' ').trim();
        const manifest: VoiceManifest = {
          situations: { ...SHIPPED.situations, [situation]: [{ id: `${situation}_01`, claims: SITUATION_CLAIMS[situation], text }] },
        };
        expect(validateClaims(manifest).some((i) => i.code === 'off_subject' && i.id === `${situation}_01`)).toBe(true);
      }),
      { numRuns: 120 },
    );
  });

  it('accepts a subject word in the situations about the subject', () => {
    fc.assert(
      fc.property(fc.constantFrom('light_ack', 'light_success', 'light_fail', 'toggle_tease'), fc.constantFrom('light', 'lamp', 'bulb', 'device'), (situation, word) => {
        const manifest: VoiceManifest = {
          situations: { ...SHIPPED.situations, [situation]: [{ id: `${situation}_01`, claims: SITUATION_CLAIMS[situation], text: `The ${word} is fun.` }] },
        };
        expect(validateClaims(manifest).filter((i) => i.code === 'off_subject')).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  it('keeps every shipped greeting, idle, and ignored line free of Hermes, light, lamp, and bulb words', () => {
    for (const situation of ['greeting', 'idle', 'ignored'] as const) {
      for (const line of SHIPPED.situations[situation]) expect(line.text).not.toMatch(/\b(hermes|lights?|lamps?|bulbs?)\b/i);
    }
  });
});

describe('Property 23: No immediate variant repeat (per Situation_Tag)', () => {
  it('never picks the same variant twice in a row within a situation, for any interleaving', () => {
    fc.assert(
      fc.property(fc.integer(), fc.array(fc.constantFrom(...SITUATIONS), { minLength: 1, maxLength: 120 }), (seed, order) => {
        const picker = new VariantPicker(createSeededRng(seed));
        const last = new Map<Situation, string>();
        for (const situation of order) {
          const variants = SHIPPED.situations[situation].length >= 2 ? SHIPPED.situations[situation] : lines(situation, 5, 'neutral');
          const picked = picker.pick(situation, variants);
          expect(picked?.id).not.toBe(last.get(situation));
          last.set(situation, picked!.id);
        }
      }),
      { numRuns: 100 },
    );
  });
});

describe('Property 25: Voice manifest round trip and validity', () => {
  const countArb = fc.integer({ min: 0, max: 12 });
  const manifestArb = fc.tuple(...SITUATIONS.map(() => countArb)).map((counts): VoiceManifest => {
    const situations = {} as Record<Situation, VoiceLine[]>;
    SITUATIONS.forEach((s, i) => (situations[s] = lines(s, counts[i]!, SITUATION_CLAIMS[s])));
    return { situations };
  });

  it('round-trips through the formatter, and validates exactly when every used situation has 5 to 10 lines', () => {
    fc.assert(
      fc.property(manifestArb, (manifest) => {
        expect(parseVoiceManifest(formatVoiceManifest(manifest))).toEqual({ ok: true, manifest });
        const expected = SITUATIONS.every((s) => {
          const n = manifest.situations[s].length;
          return (n >= 5 && n <= 10) || (n === 0 && RESERVED_SITUATIONS.includes(s));
        });
        expect(validateManifest(manifest).length === 0).toBe(expected);
      }),
      { numRuns: 150 },
    );
  });

  it('keeps the shipped manifest valid, truthful, and round-trippable', () => {
    expect(validateManifest(SHIPPED)).toEqual([]);
    expect(validateClaims(SHIPPED)).toEqual([]);
    expect(parseVoiceManifest(formatVoiceManifest(SHIPPED))).toEqual({ ok: true, manifest: SHIPPED });
    expect(allVoiceLines(SHIPPED).length).toBeGreaterThan(0);
  });
});
