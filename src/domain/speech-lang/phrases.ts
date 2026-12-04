/**
 * The phrase table (task 13.2, Requirements 15.2, 15.3, 15.23). One declarative table that the
 * Grammar_Builder and the Intent_Parser both read, so the words Capri listens for and the words she
 * understands cannot drift apart. Pure: plain data and one normaliser.
 *
 * Phrases are written the way a person says them. The parser compares them after `normalizeText`,
 * so a phrase may contain a filler word ("set a timer for") and still match text without it.
 */
import type { Rgb } from '../../backends/types.js';
import { SPEECH_COMMANDS } from '../../config/constants.js';
import { numberToWords, speakableName } from '../devices/naming.js';

/** The out-of-grammar token Vosk returns for speech it could not match. */
export const UNK = '[unk]';

/** Words dropped before matching (design: "drop fillers"). */
export const FILLER_WORDS: readonly string[] = ['the', 'please', 'a'];

const FILLER_SET: ReadonlySet<string> = new Set(FILLER_WORDS);
const UNK_SENTINEL = 'zzunkzz';

/**
 * Normalise text into tokens: lowercase, punctuation removed, digits spelled out ("5" becomes
 * "five"), fillers dropped, spaces collapsed. `[unk]` survives as the token `[unk]`. Total and
 * deterministic: any string gives a token list, possibly empty.
 */
export function normalizeText(text: string): string[] {
  const marked = text.replace(/\[unk\]/gi, ` ${UNK_SENTINEL} `);
  const spoken = speakableName(marked);
  const tokens: string[] = [];
  for (const word of spoken.split(' ')) {
    if (word.length === 0 || FILLER_SET.has(word)) continue;
    tokens.push(word === UNK_SENTINEL ? UNK : word);
  }
  return tokens;
}

// ---------------------------------------------------------------------------------------------
// Light commands
// ---------------------------------------------------------------------------------------------

export type DeviceVerb = 'turn_on' | 'turn_off' | 'dim' | 'brighten' | 'set_color';

export interface DeviceVerbEntry {
  readonly verb: DeviceVerb;
  /** The phrase the user says before the target. For `set_color` a colour name follows it. */
  readonly head: string;
}

export const DEVICE_VERBS: readonly DeviceVerbEntry[] = [
  { verb: 'turn_on', head: 'turn on' },
  { verb: 'turn_off', head: 'turn off' },
  { verb: 'dim', head: 'dim' },
  { verb: 'brighten', head: 'brighten' },
  { verb: 'set_color', head: 'set to' },
];

/**
 * The split verb order, "turn that off" (Requirement 15.25): a verb word, the target, then a
 * particle. Each particle gives the same verb as the joined head ("turn off that").
 */
export const SPLIT_VERB_WORDS: readonly string[] = ['turn', 'switch'];

export const SPLIT_PARTICLES: readonly { readonly particle: string; readonly verb: 'turn_on' | 'turn_off' }[] = [
  { particle: 'on', verb: 'turn_on' },
  { particle: 'off', verb: 'turn_off' },
];

/** Brightness each brightness verb sets, in percent. Absolute, so no light state is read. */
export const VERB_BRIGHTNESS_PCT: Readonly<{ dim: number; brighten: number }> = {
  dim: SPEECH_COMMANDS.dimPct,
  brighten: SPEECH_COMMANDS.brightenPct,
};

/** The fixed colour table. Names are what the user says, values are what the light is set to. */
export const COLOR_RGB: ReadonlyMap<string, Rgb> = new Map<string, Rgb>([
  ['red', [255, 0, 0]],
  ['green', [0, 200, 60]],
  ['blue', [0, 70, 255]],
  ['purple', [150, 40, 220]],
  ['pink', [255, 105, 180]],
  ['orange', [255, 140, 0]],
  ['yellow', [255, 220, 0]],
  ['white', [255, 255, 255]],
  ['cyan', [0, 230, 230]],
  ['magenta', [255, 0, 200]],
  ['warm', [255, 180, 107]],
  ['cool', [200, 220, 255]],
]);

export const COLOR_NAMES: readonly string[] = [...COLOR_RGB.keys()];

// ---------------------------------------------------------------------------------------------
// Deictic words and confirmation
// ---------------------------------------------------------------------------------------------

/** Words that stand for "the device I am pointing at" (Requirement 14.3). */
export const DEICTIC_PHRASES: readonly string[] = [
  'that',
  'this',
  'it',
  'that one',
  'this one',
  "the one i'm pointing at",
];

/** Said on their own, these confirm the current Pointed_Device (Requirement 13.8). */
export const CONFIRM_PHRASES: readonly string[] = ['that one', 'this one'];

// ---------------------------------------------------------------------------------------------
// Avatar abilities
// ---------------------------------------------------------------------------------------------

/**
 * The spoken avatar commands (task 34.4, Requirement 34.32): come here, go away, sit on the table or
 * the couch, point at that, remember this as a name, set a timer, and "look at me" below. There is no
 * perch command and no "look at a place" command: perching stays an internal ability that Hermes can
 * request, and a remembered place is used by Hermes actions.
 */
export const AVATAR_HEADS = {
  come_here: 'come here',
  go_away: 'go away',
  sit_on: 'sit on',
  point_at: 'point at',
  remember_place: 'remember this as',
  set_timer: 'set a timer for',
} as const;

/** "look at me" (task 33.9): she turns her head and eyes back to the user. A whole phrase. */
export const LOOK_AT_ME_PHRASE = 'look at me';

/**
 * The surfaces "sit on the" takes, and the only ones the grammar lists (task 34.4, Requirements
 * 34.28, 34.30): `table` stands for every table-class Surface (table and desk), `couch` is its own
 * Surface label.
 */
export const SIT_SURFACES: readonly string[] = ['table', 'couch'];

/**
 * Words the parser accepts after "sit on the" and maps to a listed surface (Requirement 34.29).
 * "desk" is the same table-class Surface as "table", so "sit on the desk" gives the same intent. The
 * grammar does not list it: it adds no phrase, so the Commands list and the Vosk fragments stay one
 * entry each.
 */
export const SIT_ALIASES: Readonly<Record<string, string>> = { desk: 'table' };

/**
 * Place names the recogniser can hear for "remember this as". A restricted grammar cannot
 * transcribe a new name, so spoken names come from this short list plus the places already
 * remembered. Any other name is typed on the System_Keyboard. "desk" and "shelf" are not here: the
 * desk is a table-class Surface she already knows, and a shelf is not somewhere a person marks.
 */
export const BUILTIN_PLACE_NAMES: readonly string[] = ['window', 'door', 'bed', 'tv', 'kitchen'];

export const MINUTE_UNITS: readonly string[] = ['minutes', 'minute'];

/** Single number words the timer grammar chains: one to nineteen, then twenty to sixty by tens. */
export const TIMER_NUMBER_WORDS: readonly string[] = [
  ...Array.from({ length: 19 }, (_, i) => numberToWords(i + 1)),
  ...[20, 30, 40, 50, 60].map((n) => numberToWords(n)),
];

/** "set a timer for N minutes", N from the timer range. */
export function timerPhrase(minutes: number): string {
  return `${AVATAR_HEADS.set_timer} ${numberToWords(minutes)} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** Every whole timer phrase the `utterances` strategy lists. One minute is listed in both forms. */
export function timerUtterances(): string[] {
  const out: string[] = [];
  for (let n = SPEECH_COMMANDS.timerMinutesMin; n <= SPEECH_COMMANDS.timerMinutesMax; n += 1) {
    out.push(timerPhrase(n));
    if (n === 1) out.push(`${AVATAR_HEADS.set_timer} one minutes`);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Greetings and the Hermes entry
// ---------------------------------------------------------------------------------------------
/** The wake phrase the parser may strip from a longer command ("hey capri turn off that"). */
export const WAKE_PHRASE = 'hey capri';
/**
 * Greetings (task 34.6, Requirement 34.60). Each is a whole phrase that Capri answers locally with a
 * greeting-situation voice line and a wave. A greeting never goes to Hermes: "ask hermes" is the only
 * way there.
 */
export const GREETING_PHRASES: readonly string[] = ['hi', 'hello', 'hey', WAKE_PHRASE, 'hi capri', 'hello capri'];
/**
 * What a Hermes request is called in the Task_Panel title and the Persona's lines. Every Ask Hermes
 * request is `custom` since task 34.5: Hermes decides whether the text needs steps. The other kinds
 * are labels only; no phrase produces them any more (task 34.6).
 */
export type TaskKind = 'routine' | 'watch' | 'research' | 'custom';
/**
 * Spoken phrases that open a Hermes prompt on the System_Keyboard (task 33.9, Requirement 33.57).
 * "ask hermes" opens the Ask Hermes prompt; the typed text then goes to Hermes as one run. It is the
 * only way to reach Hermes (task 34.6, Requirement 34.58).
 */
export type HermesPromptMode = 'ask';
export const HERMES_PROMPT_PHRASES: readonly { readonly mode: HermesPromptMode; readonly phrase: string }[] = [
  { mode: 'ask', phrase: 'ask hermes' },
];

// ---------------------------------------------------------------------------------------------
// The phrase table as one value (task 33.9)
// ---------------------------------------------------------------------------------------------

/**
 * Every phrase group above, as one value. `buildCommandCatalog` (`domain/commands/command-catalog.ts`)
 * reads it, so the Commands_Tile lists exactly what the grammar and the parser know (Requirement
 * 33.50). The constants above stay the source; this only collects them.
 */
export interface PhraseTable {
  readonly deviceVerbs: readonly DeviceVerbEntry[];
  readonly splitVerbWords: readonly string[];
  readonly splitParticles: typeof SPLIT_PARTICLES;
  readonly colorNames: readonly string[];
  readonly deicticPhrases: readonly string[];
  readonly confirmPhrases: readonly string[];
  readonly avatarHeads: typeof AVATAR_HEADS;
  readonly lookAtMe: string;
  readonly sitSurfaces: readonly string[];
  readonly builtinPlaceNames: readonly string[];
  readonly timerMinutes: { readonly min: number; readonly max: number };
  readonly greetingPhrases: readonly string[];
  readonly hermesPromptPhrases: typeof HERMES_PROMPT_PHRASES;
}

export const PHRASE_TABLE: PhraseTable = {
  deviceVerbs: DEVICE_VERBS,
  splitVerbWords: SPLIT_VERB_WORDS,
  splitParticles: SPLIT_PARTICLES,
  colorNames: COLOR_NAMES,
  deicticPhrases: DEICTIC_PHRASES,
  confirmPhrases: CONFIRM_PHRASES,
  avatarHeads: AVATAR_HEADS,
  lookAtMe: LOOK_AT_ME_PHRASE,
  sitSurfaces: SIT_SURFACES,
  builtinPlaceNames: BUILTIN_PLACE_NAMES,
  timerMinutes: { min: SPEECH_COMMANDS.timerMinutesMin, max: SPEECH_COMMANDS.timerMinutesMax },
  greetingPhrases: GREETING_PHRASES,
  hermesPromptPhrases: HERMES_PROMPT_PHRASES,
};

/**
 * The command types the phrase table defines, one id per kind of command. Property 50 checks that

 * the Commands_Tile has a row for each. "ask hermes" is not one of them: the Commands list keeps the
 * Lights and Capri commands only, and the Ask Hermes tile is the entry for Hermes (task 34.6).
 */
export type CommandType =
  | `device:${DeviceVerb}`
  | 'confirm_pointed'
  | `avatar:${keyof typeof AVATAR_HEADS}`
  | 'avatar:look_at_me'
  | 'greeting';

export function commandTypesOf(table: PhraseTable): CommandType[] {
  return [
    ...table.deviceVerbs.map((e) => `device:${e.verb}` as const),
    ...(table.confirmPhrases.length > 0 ? (['confirm_pointed'] as const) : []),
    ...(Object.keys(table.avatarHeads) as (keyof typeof AVATAR_HEADS)[]).map((k) => `avatar:${k}` as const),
    'avatar:look_at_me',
    ...(table.greetingPhrases.length > 0 ? (['greeting'] as const) : []),
  ];
}
