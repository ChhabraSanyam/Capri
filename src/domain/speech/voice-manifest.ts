/**
 * Voice_Manifest: parser, formatter, and validator (task 13.14, Requirements 16.2, 16.3, 16.5, 22.2;
 * task 34.2, Requirements 34.6 to 34.12).
 *
 * The manifest (`voice/voice-manifest.txt`) is line based and diff friendly:
 *
 *     # comment
 *     [light_ack]
 *     light_ack_01 | ack | On it. Jacking in.
 *
 * A `[situation]` header opens a section, and every line below it carries that Situation_Tag, so a
 * line has exactly one tag and a line outside a section is a syntax error. Each line is
 * `id | claims | text`. The text is everything after the second `|`, so it may contain `|` itself.
 * Blank lines and `#` lines are ignored.
 *
 * `claims` says what a line may assert (design: Speech output), so the Persona can prove it never
 * reports completion early (Requirements 22.7, 22.9):
 * - `ack`: safe while a call is pending ("on it").
 * - `done`: only after the call succeeded.
 * - `fail`: a failure report.
 * - `neutral`: asserts nothing about an action.
 *
 * The Situation_Tag says where a line may be played. The Persona picks a line only from the tag of
 * the request it answers (`persona/situations.ts`), and the validator rejects a line that talks
 * about lights, devices, or Hermes in a situation that is not about that subject.
 */
import { VOICE_LIBRARY } from '../../config/constants.js';
/** The closed set of Situation_Tags (Requirement 34.7), in manifest order. */
export const SITUATIONS = [
  'greeting',
  'idle',
  'ignored',
  'light_ack',
  'light_success',
  'light_fail',
  'toggle_tease',
  'hermes_thinking',
  'hermes_done',
  'hermes_fail',
  'timer',
  'generic_error',
  'repeat',
] as const;
export type Situation = (typeof SITUATIONS)[number];
export const VOICE_CLAIMS = ['ack', 'done', 'fail', 'neutral'] as const;
export type VoiceClaims = (typeof VOICE_CLAIMS)[number];
/** The claim every line of a situation carries (design: Speech output). */
export const SITUATION_CLAIMS: Readonly<Record<Situation, VoiceClaims>> = {
  greeting: 'neutral',
  idle: 'neutral',
  ignored: 'neutral',
  light_ack: 'ack',
  light_success: 'done',
  light_fail: 'fail',
  toggle_tease: 'neutral',
  hermes_thinking: 'ack',
  hermes_done: 'done',
  hermes_fail: 'fail',
  timer: 'neutral',
  generic_error: 'fail',
  repeat: 'neutral',
};
/**
 * Situations that no Persona request plays yet. They are valid tags, and they may hold no lines.
 * Every other situation needs 5 to 10 lines (Requirement 34.9).
 */
export const RESERVED_SITUATIONS: readonly Situation[] = ['idle'];
/** The subject a situation is about, if any. Lines may only mention a subject in its own situations. */
export type VoiceSubject = 'light' | 'hermes';
/** Situations that are about each subject (Requirement 34.10). */
export const SUBJECT_SITUATIONS: Readonly<Record<VoiceSubject, readonly Situation[]>> = {
  light: ['light_ack', 'light_success', 'light_fail', 'toggle_tease'],
  hermes: ['hermes_thinking', 'hermes_done', 'hermes_fail'],
};
/** Words that name a subject. A line that matches one is about that subject. */
export const SUBJECT_WORDS: Readonly<Record<VoiceSubject, RegExp>> = {
  light: /\b(lights?|lamps?|bulbs?|devices?)\b/i,
  hermes: /\b(hermes|agents?|tasks?)\b/i,
};
export interface VoiceLine {
  /** Unique across the manifest. Also the audio file name: `public/voice/<id>.mp3`. */
  readonly id: string;
  readonly claims: VoiceClaims;
  readonly text: string;
}
export interface VoiceManifest {
  /** Every situation is present. A situation with no lines holds an empty array. */
  readonly situations: Readonly<Record<Situation, readonly VoiceLine[]>>;
}
export interface ManifestParseError {
  /** 1-based line number in the source text. */
  readonly line: number;
  readonly message: string;
}
export type ManifestParseResult =
  | { readonly ok: true; readonly manifest: VoiceManifest }
  | { readonly ok: false; readonly errors: readonly ManifestParseError[] };
export type ManifestIssueCode =
  | 'variant_count'
  | 'sentence_limit'
  | 'empty_text'
  | 'bad_text'
  | 'bad_id'
  | 'duplicate_id'
  | 'claims_mismatch'
  | 'completion_wording'
  | 'off_subject';
export interface ManifestIssue {
  readonly code: ManifestIssueCode;
  readonly situation: Situation;
  /** The offending line, absent for situation-level issues such as `variant_count`. */
  readonly id?: string;
  readonly message: string;
}
const ID_PATTERN = /^[a-z][a-z0-9_]*$/;
export function isSituation(value: string): value is Situation {
  return (SITUATIONS as readonly string[]).includes(value);
}
export function isVoiceClaims(value: string): value is VoiceClaims {
  return (VOICE_CLAIMS as readonly string[]).includes(value);
}
/** A manifest with every situation present and no lines. */
export function emptyManifest(): VoiceManifest {
  return { situations: buildSituations(() => []) };
}
/** Build a manifest from a flat line list, grouping by the given situation of each entry. */
export function manifestFrom(entries: readonly { situation: Situation; line: VoiceLine }[]): VoiceManifest {
  return { situations: buildSituations((situation) => entries.filter((e) => e.situation === situation).map((e) => e.line)) };
}
/** Every line with its situation, in situation order then file order. */
export function allVoiceLines(manifest: VoiceManifest): { situation: Situation; line: VoiceLine }[] {
  const out: { situation: Situation; line: VoiceLine }[] = [];
  for (const situation of SITUATIONS) {
    for (const line of manifest.situations[situation]) out.push({ situation, line });
  }
  return out;
}
/** The line with this id and its situation, or undefined. */
export function findVoiceLine(
  manifest: VoiceManifest,
  id: string,
): { situation: Situation; line: VoiceLine } | undefined {
  return allVoiceLines(manifest).find((entry) => entry.line.id === id);
}
/**
 * Number of sentences in `text`. A sentence ends at `.`, `!`, or `?` (a run of them counts once,
 * with an optional closing quote or bracket) followed by whitespace or the end of the text. A dot
 * inside a word or number ("3.5") does not end a sentence. Blank text has zero sentences.
 */
export function countSentences(text: string): number {
  const trimmed = text.trim();
  if (trimmed === '') return 0;
  return trimmed.split(/(?<=[.!?]+["')\]]*)\s+/).filter((part) => part !== '').length;
}
/** Parse manifest text. Collects every syntax error instead of stopping at the first. */
export function parseVoiceManifest(source: string): ManifestParseResult {
  const errors: ManifestParseError[] = [];
  const lines: Record<Situation, VoiceLine[]> = buildSituations(() => []);
  const seenSections = new Set<Situation>();
  let current: Situation | undefined;
  let skipSection = false;
  source.split(/\r?\n/).forEach((raw, index) => {
    const lineNo = index + 1;
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const header = /^\[([^\]]*)\]$/.exec(line);
    if (header) {
      const name = header[1].trim();
      skipSection = false;
      if (!isSituation(name)) {
        errors.push({ line: lineNo, message: `Unknown situation "${name}".` });
        current = undefined;
        skipSection = true;
      } else if (seenSections.has(name)) {
        errors.push({ line: lineNo, message: `Situation "${name}" appears more than once.` });
        current = name;
      } else {
        seenSections.add(name);
        current = name;
      }
      return;
    }
    if (skipSection) return;
    if (current === undefined) {
      errors.push({ line: lineNo, message: 'A voice line must come after a [situation] header.' });
      return;
    }
    const first = line.indexOf('|');
    const second = first < 0 ? -1 : line.indexOf('|', first + 1);
    if (second < 0) {
      errors.push({ line: lineNo, message: 'Expected "id | claims | text".' });
      return;
    }
    const id = line.slice(0, first).trim();
    const claims = line.slice(first + 1, second).trim();
    const text = line.slice(second + 1).trim();
    if (!isVoiceClaims(claims)) {
      errors.push({ line: lineNo, message: `Unknown claims "${claims}". Use ${VOICE_CLAIMS.join(', ')}.` });
      return;
    }
    lines[current].push({ id, claims, text });
  });
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, manifest: { situations: lines } };
}
/**
 * Format a manifest as text that `parseVoiceManifest` reads back to an equal manifest (for any
 * manifest that `validateManifest` accepts). Sections follow `SITUATIONS` order, and a situation
 * with no lines is left out.
 */
export function formatVoiceManifest(manifest: VoiceManifest): string {
  const out: string[] = [
    '# Voice_Manifest. One section per situation (the Situation_Tag), one line per variant: id | claims | text',
    '# A line is played only for its own situation. Mention lights, devices, or Hermes only in a situation about them.',
    '# claims: ack (safe while pending), done (only after success), fail, neutral.',
    '# Keep every line to two short sentences at most. Playful, never mean.',
  ];
  const claimsWidth = Math.max(...VOICE_CLAIMS.map((c) => c.length));
  for (const situation of SITUATIONS) {
    const lines = manifest.situations[situation];
    if (lines.length === 0) continue;
    out.push('', `[${situation}]`);
    for (const line of lines) {
      out.push(`${line.id} | ${line.claims.padEnd(claimsWidth)} | ${line.text}`);
    }
  }
  return `${out.join('\n')}\n`;
}
/**
 * Structural validity (Requirements 16.2, 16.3, 22.2, 34.9, 34.11): every situation that a request
 * plays has 5 to 10 lines (a reserved situation has none or 5 to 10), every line has at most two
 * sentences, and ids and texts are well formed. Returns no issues when valid.
 */
export function validateManifest(manifest: VoiceManifest): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  const seen = new Set<string>();
  for (const situation of SITUATIONS) {
    const lines = manifest.situations[situation];
    const reservedAndEmpty = lines.length === 0 && RESERVED_SITUATIONS.includes(situation);
    if (!reservedAndEmpty && (lines.length < VOICE_LIBRARY.minVariants || lines.length > VOICE_LIBRARY.maxVariants)) {
      issues.push({
        code: 'variant_count',
        situation,
        message: `Situation "${situation}" has ${lines.length} lines. It needs ${VOICE_LIBRARY.minVariants} to ${VOICE_LIBRARY.maxVariants}.`,
      });
    }
    for (const line of lines) {
      if (!ID_PATTERN.test(line.id)) {
        issues.push({
          code: 'bad_id',
          situation,
          id: line.id,
          message: `Id "${line.id}" must be lowercase letters, digits, and underscores, starting with a letter.`,
        });
      }
      if (seen.has(line.id)) {
        issues.push({ code: 'duplicate_id', situation, id: line.id, message: `Id "${line.id}" is used twice.` });
      }
      seen.add(line.id);
      if (line.text.trim() === '') {
        issues.push({ code: 'empty_text', situation, id: line.id, message: `Line "${line.id}" has no text.` });
        continue;
      }
      if (line.text !== line.text.trim() || /[\r\n]/.test(line.text)) {
        issues.push({
          code: 'bad_text',
          situation,
          id: line.id,
          message: `Line "${line.id}" must be one line with no leading or trailing space.`,
        });
      }
      const sentences = countSentences(line.text);
      if (sentences > VOICE_LIBRARY.maxSentences) {
        issues.push({
          code: 'sentence_limit',
          situation,
          id: line.id,
          message: `Line "${line.id}" has ${sentences} sentences. The limit is ${VOICE_LIBRARY.maxSentences}.`,
        });
      }
    }
  }
  return issues;
}
/** Words that report an action as finished. Only `done` lines may say them (Requirement 22.9). */
const COMPLETION_WORDS = /\b(done|finished|completed?|all set|all wrapped up|accomplished)\b/i;
/**
 * The subjects a line talks about, by keyword. A line that names a subject outside the situations
 * about it is off subject (Requirement 34.10).
 */
export function subjectsOf(text: string): VoiceSubject[] {
  const found: VoiceSubject[] = [];
  for (const subject of ['light', 'hermes'] as const) {
    if (SUBJECT_WORDS[subject].test(text)) found.push(subject);
  }
  return found;
}
/**
 * Truthfulness and subject checks (Requirements 22.7, 22.9, 34.10). Each line carries the claim of
 * its situation, a line that may be played before the work has finished (`ack`, `neutral`) must not
 * use completion wording, and a line must not mention a light, a device, or Hermes outside the
 * situations about that subject. Kept apart from `validateManifest` because it is a content rule,
 * not a structural one.
 */
export function validateClaims(manifest: VoiceManifest): ManifestIssue[] {
  const issues: ManifestIssue[] = [];
  for (const situation of SITUATIONS) {
    const expected = SITUATION_CLAIMS[situation];
    for (const line of manifest.situations[situation]) {
      if (line.claims !== expected) {
        issues.push({
          code: 'claims_mismatch',
          situation,
          id: line.id,
          message: `Line "${line.id}" is claims "${line.claims}" but situation "${situation}" needs "${expected}".`,
        });
      }
      if ((line.claims === 'ack' || line.claims === 'neutral') && COMPLETION_WORDS.test(line.text)) {
        issues.push({
          code: 'completion_wording',
          situation,
          id: line.id,
          message: `Line "${line.id}" is "${line.claims}" but uses completion wording.`,
        });
      }
      for (const subject of subjectsOf(line.text)) {
        if (SUBJECT_SITUATIONS[subject].includes(situation)) continue;
        issues.push({
          code: 'off_subject',
          situation,
          id: line.id,
          message: `Line "${line.id}" mentions ${subject === 'light' ? 'a light or device' : 'Hermes or a task'} but situation "${situation}" is not about it.`,
        });
      }
    }
  }
  return issues;
}
function buildSituations(make: (situation: Situation) => VoiceLine[]): Record<Situation, VoiceLine[]> {
  const out = {} as Record<Situation, VoiceLine[]>;
  for (const situation of SITUATIONS) out[situation] = make(situation);
  return out;
}
// Exported (task 13.7) so the Persona can apply the same completion-wording rule to dynamic lines.
export { COMPLETION_WORDS };
