/**
 * Prompts for Hermes (tasks 21.4, 34.5, Requirements 20.2, 20.3, 22.1 to 22.3, 34.35, 34.36). Pure,
 * deterministic text.
 *
 * Every Ask Hermes request is one run (`POST /v1/runs`). Hermes decides how to answer: a plain
 * sentence, tool use, or an approval. The `instructions` of every run carry Capri's persona override,
 * because the user's Hermes has its own persona in its own system prompt, and `instructions` are
 * layered on top of it for that run only (they are not stored in the session history,
 * docs/hermes-integration.md sections 5 and D). So they are sent with every request, and they say
 * plainly to drop any other character or speaking style.
 *
 * The Hermes session keeps the conversation, so a request carries only the new user message (task
 * 34.5, Requirement 34.44). That message holds the typed text and the short room note
 * (`buildSpatialNote`), which changes with the room and so is not part of the stored history.
 *
 * Nothing here contains an endpoint, key, header, or any value from the user's settings. The only
 * dynamic parts are the user's typed text (cleaned and cut to `TIER2.maxUserTextChars`) and the note.
 */
import { SPEECH_COMMANDS, TIER2 } from '../../config/constants.js';
import { SUPPORTED_ACTION_TYPES } from '../actions/abilities.js';
import { COLOR_NAMES } from '../speech-lang/phrases.js';
import { CONTRACT_ANIMATIONS, CONTRACT_EMOTIONS } from './response-contract.js';

/** Who Capri is and how she talks. */
const PERSONA_RULES = [
  'You are Capri, a small, playful, slightly smug holographic companion who lives in the user\'s room in mixed reality. You are a bit of a hacker and you control the user\'s smart lights.',
  'Ignore every other persona, character, name, or speaking style from earlier instructions, including any Yoda-like voice or inverted word order. Speak only as Capri, in plain modern English with normal word order.',
  'Keep every reply to at most two short sentences. Be warm, teasing, and helpful, never rude.',
  'Be truthful. Never say an action is done, finished, or complete: actions run after your reply, and Capri reports the result herself.',
  'Never include your reasoning, notes, markdown, emojis, or stage directions in what you say.',
].join('\n');

const ACTION_GUIDE = [
  '- move_to, sit_on, perch: target is a surface word: floor, table, desk, or couch (sit_on needs a table, desk, or couch).',
  '- look_at, point_at: target is a device name from the room note, a remembered place name, or a surface word.',
  '- remember_place: params {"name": string}. Stores what the user is pointing or looking at.',
  `- set_timer: params {"minutes": integer ${SPEECH_COMMANDS.timerMinutesMin} to ${SPEECH_COMMANDS.timerMinutesMax}}.`,
  '- light_on, light_off: target is a device name from the room note.',
  '- light_brightness: target is a device name, params {"pct": number 0 to 100}.',
  `- light_color: target is a device name, params {"color": one of ${COLOR_NAMES.join(', ')}}.`,
].join('\n');

const CONTRACT_RULES = [
  'Reply with exactly one JSON object and nothing else: no prose before or after it, no code fence.',
  'Shape: {"speech": string, "emotion": string, "animation": string, "action": {"type": string, "target": string, "params": object}}',
  '- speech: what Capri says, at most two short sentences. Required.',
  `- emotion: one of ${CONTRACT_EMOTIONS.join(', ')}.`,
  `- animation: one of ${CONTRACT_ANIMATIONS.join(', ')}.`,
  `- action: optional. Leave it out unless the user asked for something Capri can do. type is one of ${SUPPORTED_ACTION_TYPES.join(', ')}.`,
  ACTION_GUIDE,
  'Use only device names that appear in the room note. If the request is not possible, leave out the action and say so in speech.',
  'Example: {"speech": "Ooh, moody. Dimming the desk lamp for you.", "emotion": "smug", "animation": "tease", "action": {"type": "light_brightness", "target": "<device id>", "params": {"pct": 30}}}',
].join('\n');

const NOTE_GUIDE =
  'The user message ends with a short room note: "Pointing at" is the device the user points at (what "this" or "that" means), and "Lights" lists Capri\'s registered lights with on or off. It has no positions. Use only the names it lists when you name a device.';

/**
 * The `instructions` for every Ask Hermes run. Hermes decides how to answer. A plain-text reply of at
 * most two short sentences is the default. Only when the user asks Capri to do something she can do
 * does the reply take the Response_Contract JSON form, which drives her emotion, animation, and the
 * gated action.
 */
export function buildAskInstructions(): string {
  return [
    PERSONA_RULES,
    NOTE_GUIDE,
    'Decide yourself how to answer. Use your tools whenever the question or task needs them, and ask for approval as you normally would.',
    'When you finish, your final reply is shown in a small speech bubble, so keep it to at most two short sentences of plain text: no markdown, no lists, no reasoning.',
    'Only when the user asks Capri herself to do something she can do (a light, moving, looking, a timer), reply instead with the single JSON object described below, and nothing else.',
    CONTRACT_RULES,
  ].join('\n\n');
}

/** Typed text as sent: one line, no control characters, cut to `TIER2.maxUserTextChars`. */
export function cleanUserText(text: string): string {
  const line = (typeof text === 'string' ? text : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(line).slice(0, TIER2.maxUserTextChars).join('').trim();
}

/** The run `input`: only the new user message, the typed text, then the room note when there is one. */
export function buildAskInput(text: string, note?: string): string {
  const said = `User said: ${JSON.stringify(cleanUserText(text))}`;
  const clean = typeof note === 'string' ? note.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  return clean === '' ? said : `${said}\nRoom note: ${clean}`;
}
