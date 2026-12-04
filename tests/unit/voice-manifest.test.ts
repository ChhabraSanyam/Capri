import { describe, expect, it } from 'vitest';
import manifestText from '../../voice/voice-manifest.txt?raw';
import {
  RESERVED_SITUATIONS,
  SITUATIONS,
  SITUATION_CLAIMS,
  allVoiceLines,
  countSentences,
  emptyManifest,
  formatVoiceManifest,
  parseVoiceManifest,
  validateClaims,
  validateManifest,
  type VoiceManifest,
} from '../../src/domain/speech/voice-manifest.js';

function parseOrThrow(text: string): VoiceManifest {
  const result = parseVoiceManifest(text);
  if (!result.ok) throw new Error(result.errors.map((e) => `${e.line}: ${e.message}`).join('\n'));
  return result.manifest;
}

describe('voice/voice-manifest.txt', () => {
  const manifest = parseOrThrow(manifestText);

  it('parses and passes structural validation (5 to 10 lines per used situation, 2 sentences at most)', () => {
    expect(validateManifest(manifest)).toEqual([]);
    for (const situation of SITUATIONS) {
      if (RESERVED_SITUATIONS.includes(situation)) continue;
      expect(manifest.situations[situation].length, situation).toBeGreaterThanOrEqual(5);
      expect(manifest.situations[situation].length, situation).toBeLessThanOrEqual(10);
    }
  });
  it('gives every line the claim of its situation and keeps it on subject', () => {
    expect(validateClaims(manifest)).toEqual([]);
    for (const { situation, line } of allVoiceLines(manifest)) expect(line.claims).toBe(SITUATION_CLAIMS[situation]);
  });


  it('round-trips through the formatter', () => {
    expect(parseOrThrow(formatVoiceManifest(manifest))).toEqual(manifest);
  });

  it('uses unique ids that name mp3 files safely', () => {
    const ids = allVoiceLines(manifest).map((e) => e.line.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('countSentences', () => {
  it('counts sentence ends and ignores dots inside numbers', () => {
    expect(countSentences('')).toBe(0);
    expect(countSentences('Nope, that bounced.')).toBe(1);
    expect(countSentences('On it. Jacking in!')).toBe(2);
    expect(countSentences('Wait... what? Really. Fine.')).toBe(4);
    expect(countSentences('It is 3.5 metres away')).toBe(1);
  });
});

describe('parseVoiceManifest', () => {
  it('keeps "|" inside the text and ignores comments and blank lines', () => {
    const m = parseOrThrow('# c\n\n[light_success]\nlight_success_01 | done | a | b\n');
    expect(m.situations.light_success).toEqual([{ id: 'light_success_01', claims: 'done', text: 'a | b' }]);
  });

  it('reports unknown situations, unknown claims, malformed lines, and lines with no situation', () => {
    const result = parseVoiceManifest('x_01 | ack | hi\n[nope]\n[light_success]\nq | maybe | hi\nq2 only\n');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.map((e) => e.line)).toEqual([1, 2, 4, 5]);
  });
});

describe('validateManifest', () => {
  it('flags an empty manifest in every used situation, and accepts an empty reserved one', () => {
    const issues = validateManifest(emptyManifest());
    expect(issues.map((i) => i.code)).toEqual(SITUATIONS.filter((s) => !RESERVED_SITUATIONS.includes(s)).map(() => 'variant_count'));
    expect(issues.some((i) => i.situation === 'idle')).toBe(false);
  });
  it('flags a reserved situation with fewer than 5 lines', () => {
    const m: VoiceManifest = {
      situations: { ...emptyManifest().situations, idle: [{ id: 'idle_01', claims: 'neutral', text: 'Hi.' }] },
    };
    expect(validateManifest(m).filter((i) => i.situation === 'idle').map((i) => i.code)).toEqual(['variant_count']);
  });

  it('flags a line with three sentences and a duplicate id', () => {
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `a_${i}`, claims: 'neutral' as const, text: 'Hi.' }));
    const m: VoiceManifest = {
      situations: {
        ...emptyManifest().situations,
        greeting: [...lines(5), { id: 'a_0', claims: 'neutral', text: 'One. Two. Three.' }],
      },
    };
    const codes = validateManifest(m)
      .filter((i) => i.situation === 'greeting')
      .map((i) => i.code);
    expect(codes).toEqual(['duplicate_id', 'sentence_limit']);
  });
});

describe('validateClaims', () => {
  it('flags a mismatched claim and completion wording on a pending line', () => {
    const m: VoiceManifest = {
      situations: {
        ...emptyManifest().situations,
        light_ack: [
          { id: 'light_ack_01', claims: 'done', text: 'On it.' },
          { id: 'light_ack_02', claims: 'ack', text: 'All done.' },
        ],
      },
    };
    expect(validateClaims(m).map((i) => i.code)).toEqual(['claims_mismatch', 'completion_wording']);
  });
  it('rejects a light, device, or Hermes mention outside the situations about it', () => {
    const m: VoiceManifest = {
      situations: {
        ...emptyManifest().situations,
        greeting: [
          { id: 'greeting_01', claims: 'neutral', text: 'Hi! Ready to hack the lights?' },
          { id: 'greeting_02', claims: 'neutral', text: 'Hey. Hermes says hello.' },
          { id: 'greeting_03', claims: 'neutral', text: 'Your lamp and the bulb miss you.' },
          { id: 'greeting_04', claims: 'neutral', text: 'Which device first?' },
        ],
        hermes_thinking: [{ id: 'hermes_thinking_01', claims: 'ack', text: 'Asking Hermes. One sec.' }],
        light_ack: [{ id: 'light_ack_01', claims: 'ack', text: 'Hacking the light.' }],
        timer: [{ id: 'timer_01', claims: 'neutral', text: 'Hermes, your light is up.' }],
      },
    };
    const off = validateClaims(m).filter((i) => i.code === 'off_subject');
    expect(off.map((i) => i.id)).toEqual(['greeting_01', 'greeting_02', 'greeting_03', 'greeting_04', 'timer_01', 'timer_01']);
  });
});
