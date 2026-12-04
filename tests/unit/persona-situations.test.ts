import { describe, expect, it } from 'vitest';
import manifestText from '../../voice/voice-manifest.txt?raw';
import { createManualClock } from '../../src/app/clock.js';
import { createSeededRng } from '../../src/app/rng.js';
import { Persona, type PersonaRequest } from '../../src/domain/persona/persona.js';
import { GREETING_REQUEST, TOGGLE_TEASE_SITUATION, situationOf } from '../../src/domain/persona/situations.js';
import { STATE_SITUATIONS } from '../../src/domain/persona/call-state.js';
import {
  RESERVED_SITUATIONS,
  SITUATIONS,
  SITUATION_CLAIMS,
  parseVoiceManifest,
  type Situation,
  type VoiceManifest,
} from '../../src/domain/speech/voice-manifest.js';

function manifest(): VoiceManifest {
  const parsed = parseVoiceManifest(manifestText);
  if (!parsed.ok) throw new Error('manifest');
  return parsed.manifest;
}

const lamp = { kind: 'light', device: 'desk lamp', command: { kind: 'on' } } as const;
const ask = { kind: 'task', label: 'question' } as const;
const routine = { kind: 'task', taskKind: 'routine' } as const;

/** One request for every Persona request kind (and every call state and subject), with the situation it must play. */
const REQUESTS: readonly { request: PersonaRequest; situation: Situation | undefined }[] = [
  { request: { kind: 'greeting' }, situation: 'greeting' },
  { request: { kind: 'idle_ignored' }, situation: 'ignored' },
  { request: { kind: 'ask_repeat' }, situation: 'repeat' },
  { request: { kind: 'timer_done', minutes: 5 }, situation: 'timer' },
  { request: { kind: 'timer_done', minutes: 5, label: 'check the oven' }, situation: undefined },
  { request: { kind: 'integration_failed', integration: 'homeAssistant', error: 'No route.' }, situation: 'generic_error' },
  { request: { kind: 'integration_failed', integration: 'hermes' }, situation: 'generic_error' },
  { request: { kind: 'call', state: 'pending', subject: lamp }, situation: 'light_ack' },
  { request: { kind: 'call', state: 'success', subject: lamp }, situation: 'light_success' },
  { request: { kind: 'call', state: 'failure', subject: lamp, error: 'Offline.' }, situation: 'light_fail' },
  { request: { kind: 'call', state: 'pending', subject: ask }, situation: 'hermes_thinking' },
  { request: { kind: 'call', state: 'pending', subject: routine }, situation: 'hermes_thinking' },
  { request: { kind: 'call', state: 'success', subject: routine }, situation: 'hermes_done' },
  { request: { kind: 'call', state: 'failure', subject: routine, error: 'Timed out.' }, situation: 'hermes_fail' },
  { request: { kind: 'call', state: 'idle', subject: lamp }, situation: undefined },
  // Dynamic text with slots: no library line, so no situation.
  { request: { kind: 'ask_which', candidates: ['desk lamp', 'floor lamp'] }, situation: undefined },
  { request: { kind: 'ask_pointed' }, situation: undefined },
  { request: { kind: 'timer_set', minutes: 3 }, situation: undefined },
  { request: { kind: 'place_remembered', name: 'window' }, situation: undefined },
  { request: { kind: 'place_failed' }, situation: undefined },
  { request: { kind: 'unsupported', reason: 'unrecognised' }, situation: undefined },
  { request: { kind: 'hermes_unavailable' }, situation: undefined },
  { request: { kind: 'hermes_not_connected' }, situation: undefined },
  { request: { kind: 'approval_requested' }, situation: undefined },
  { request: { kind: 'surface_missing', surface: 'table', reason: 'not_found' }, situation: undefined },
];

const KEYWORDS = /\b(hermes|lights?|lamps?|bulbs?)\b/i;

describe('Persona request kinds against the Voice_Manifest (Requirement 34)', () => {
  const m = manifest();

  it('covers every Persona request kind', () => {
    const kinds = new Set(REQUESTS.map((r) => r.request.kind));
    for (const kind of [
      'greeting', 'idle_ignored', 'ask_which', 'ask_pointed', 'ask_repeat', 'timer_set', 'place_remembered', 'place_failed',
      'unsupported', 'hermes_unavailable', 'hermes_not_connected', 'approval_requested', 'integration_failed', 'call',
      'surface_missing', 'timer_done',
    ]) {
      expect(kinds.has(kind as PersonaRequest['kind']), kind).toBe(true);
    }
  });

  it('maps each request to its situation, and every used situation has 5 to 10 lines', () => {
    for (const { request, situation } of REQUESTS) {
      expect(situationOf(request), JSON.stringify(request)).toBe(situation);
      if (situation !== undefined) {
        expect(m.situations[situation].length, situation).toBeGreaterThanOrEqual(5);
        expect(m.situations[situation].length, situation).toBeLessThanOrEqual(10);
      }
    }
  });

  it('plays only lines of the request situation, for many seeds', () => {
    for (const { request, situation } of REQUESTS) {
      for (let seed = 1; seed <= 40; seed += 1) {
        const p = new Persona({ rng: createSeededRng(seed), clock: createManualClock(0), manifest: m });
        const ids = new Set((situation === undefined ? [] : m.situations[situation]).map((l) => l.id));
        const lines = p.utter(request);
        for (const line of lines) {
          if (line.libraryId === undefined) continue;
          expect(situation, JSON.stringify(request)).toBeDefined();
          expect(line.librarySituation, line.libraryId).toBe(situation);
          expect(ids.has(line.libraryId), line.libraryId).toBe(true);
          expect(line.claims).toBe(SITUATION_CLAIMS[situation!]);
        }
        // A request with a situation and a manifest always plays a library line (a pending ack included).
        if (situation !== undefined) expect(lines.some((l) => l.libraryId !== undefined), JSON.stringify(request)).toBe(true);
      }
    }
  });

  it('delivers a greeting from the voice loop through say(), with a wave and only greeting lines', () => {
    const delivered: { libraryId?: string; gesture?: string; librarySituation?: string }[] = [];
    const p = new Persona({
      rng: createSeededRng(3),
      clock: createManualClock(0),
      manifest: m,
      deliver: (line) => delivered.push(line),
    });
    expect(GREETING_REQUEST).toEqual({ kind: 'greeting' });
    for (let i = 0; i < 20; i += 1) p.say(GREETING_REQUEST);
    expect(delivered).toHaveLength(20);
    const ids = new Set(m.situations.greeting.map((l) => l.id));
    for (const line of delivered) {
      expect(line.librarySituation).toBe('greeting');
      expect(ids.has(line.libraryId!)).toBe(true);
      expect(line.gesture).toBe('wave');
    }
  });

  it('plays a toggle tease only from toggle_tease lines', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const clock = createManualClock(0);
      const p = new Persona({ rng: createSeededRng(seed), clock, manifest: m });
      p.noteAction({ kind: 'toggle', deviceId: 'a' });
      clock.advance(1000);
      p.noteAction({ kind: 'toggle', deviceId: 'a' });
      clock.advance(1000);
      const [tease] = p.noteAction({ kind: 'toggle', deviceId: 'a' });
      expect(tease!.librarySituation).toBe(TOGGLE_TEASE_SITUATION);
      expect(m.situations.toggle_tease.some((l) => l.id === tease!.libraryId)).toBe(true);
    }
  });

  it('uses every non-reserved situation, and only the situations the call states list', () => {
    const used = new Set<Situation>([TOGGLE_TEASE_SITUATION]);
    for (const { situation } of REQUESTS) if (situation !== undefined) used.add(situation);
    for (const situation of SITUATIONS) {
      expect(used.has(situation), situation).toBe(!RESERVED_SITUATIONS.includes(situation));
    }
    const listed = new Set(Object.values(STATE_SITUATIONS).flat());
    for (const situation of SITUATIONS) expect(listed.has(situation), situation).toBe(true);
  });

  it('keeps greeting, idle, and ignored lines free of Hermes, light, lamp, and bulb words', () => {
    for (const situation of ['greeting', 'idle', 'ignored'] as const) {
      for (const line of m.situations[situation]) expect(line.text, line.id).not.toMatch(KEYWORDS);
    }
    for (const request of [{ kind: 'greeting' }, { kind: 'idle_ignored' }] as const) {
      for (let seed = 1; seed <= 60; seed += 1) {
        const p = new Persona({ rng: createSeededRng(seed), clock: createManualClock(0), manifest: m });
        for (const line of p.utter(request)) expect(line.text).not.toMatch(KEYWORDS);
      }
    }
  });

  it('never repeats the previous line of a situation back to back', () => {
    const p = new Persona({ rng: createSeededRng(5), clock: createManualClock(0), manifest: m });
    let previous: string | undefined;
    for (let i = 0; i < 100; i += 1) {
      const [line] = p.utter({ kind: 'greeting' });
      expect(line!.libraryId).not.toBe(previous);
      previous = line!.libraryId;
    }
  });

  it('falls back to dynamic text, never to another situation, when the situation has no lines', () => {
    const empty: VoiceManifest = { situations: { ...m.situations, hermes_thinking: [] } };
    const p = new Persona({ rng: createSeededRng(2), clock: createManualClock(0), manifest: empty });
    const lines = p.utter({ kind: 'call', state: 'pending', subject: ask });
    expect(lines.every((l) => l.libraryId === undefined)).toBe(true);
    expect(lines.length).toBeGreaterThan(0);
  });
});
