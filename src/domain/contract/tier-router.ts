/**
 * Tier router (tasks 21.4, 34.5, 34.6, Requirements 17.11, 20.1, 20.5 to 20.9, 34.35, 34.58). Decides
 * whether a request can run, and turns a finished Hermes run into something Capri can present. Pure;
 * it never throws.
 *
 * Routing (`routeTier`): Hermes is reached only through Ask Hermes (the HUD tile, or the spoken "ask
 * hermes"), which opens the System_Keyboard and sends what is typed as one run (`VoiceLoop.askHermes`).
 * The router therefore never sends text to Hermes. Every resolved command, a greeting, and
 * unrecognised text are Tier 1 (Requirement 17.11); unrecognised text gets the "say that again" line
 * and nothing else. The one case that depends on the agent is "ask hermes" itself: it stays Tier 1
 * (it opens the prompt) while the agent is `connected`, and gets the not-connected line otherwise
 * (Requirements 20.8, 33.18; Mock Mode has no agent).
 *
 * Output (`interpretRunOutput`): the final text of a run. A valid Response_Contract JSON object is
 * gated and checked against the truth rules (`interpretReply`) and drives emotion, animation, and the
 * action. Anything else is plain text: shown as it is, with chain-of-thought blocks removed and cut at
 * a word boundary to `TIER2.maxReplyChars` (Requirements 34.39 to 34.41).
 */
import type {
  ActionRejection,
  AgentBackend,
  BackendErrorKind,
  ConnectionState,
  ResponseContract,
} from '../../backends/types.js';
import { TIER2 } from '../../config/constants.js';
import { claimsCompletion } from '../persona/call-state.js';
import type { PersonaRequest } from '../persona/persona.js';
import type { ResolvedAction, ResolvedCommand } from '../speech-lang/resolver.js';
import { gateAction, validateContract, type ActionWorldView } from './response-contract.js';

/** The Persona request for every Tier 2 fallback. */
export const HERMES_UNAVAILABLE: PersonaRequest = Object.freeze({ kind: 'hermes_unavailable' });

/** The Persona request for a Tier 2 request while no Hermes is connected (Requirement 33.18). */
export const HERMES_NOT_CONNECTED: PersonaRequest = Object.freeze({ kind: 'hermes_not_connected' });

/** The Persona request when a reply's action cannot run (Requirement 20.7). */
export const ACTION_NOT_POSSIBLE: PersonaRequest = Object.freeze({ kind: 'unsupported', reason: 'unrecognised' });

/** Safe replacement for Tier 2 speech that claims an action is already finished. */
export const TIER2_ACK_TEXT = 'Working on it.';

export type TierRoute =
  /** Run the Tier 1 path as usual. */
  | { readonly tier: 1; readonly reason: 'deterministic' }
  /** "ask hermes" with the agent absent or not connected: say `say` (not connected), nothing else runs. */
  | { readonly tier: 1; readonly reason: 'agent_unavailable'; readonly say: PersonaRequest };
const DETERMINISTIC: TierRoute = Object.freeze({ tier: 1, reason: 'deterministic' });
const UNAVAILABLE: TierRoute = Object.freeze({ tier: 1, reason: 'agent_unavailable', say: HERMES_NOT_CONNECTED });
/** Pick the route for a resolved line of text. Total and deterministic. */
export function routeTier(action: ResolvedAction, agent: ConnectionState | undefined): TierRoute {
  if (action.type === 'resolved' && action.command.kind === 'hermes_prompt') {
    return agent === 'connected' ? DETERMINISTIC : UNAVAILABLE;
  }
  return DETERMINISTIC;
}
/** A Tier 2 reply, ready to present: emotion, animation, the speech to show, and what to run. */
export interface Tier2Reply {
  readonly tier: 2;
  readonly contract: ResponseContract;
  readonly emotion: ResponseContract['emotion'];
  readonly animation: ResponseContract['animation'];
  /**
   * What Capri says. The contract's speech, except that speech claiming a finished action becomes
   * `TIER2_ACK_TEXT` when the action runs, and is empty when the action was refused (the refusal
   * line is said instead). Empty means "show no bubble for the reply itself".
   */
  readonly speech: string;
  /** The accepted action, in the Tier 1 resolver's shape, to run through the same execution path. */
  readonly command?: ResolvedCommand;
  /** Set when the reply carried an action that will not run: say `say` in character. */
  readonly refusal?: { readonly reason: ActionRejection; readonly say: PersonaRequest };
}

export type Tier1Reason = 'not_connected' | 'failed' | 'timeout' | 'invalid_response';

export interface Tier1Fallback {
  readonly tier: 1;
  readonly reason: Tier1Reason;
  /** The backend error kind, for logs. Never a message, body, URL, or credential. */
  readonly errorKind?: BackendErrorKind;
  readonly say: PersonaRequest;
}

export type ChatOutcome = Tier2Reply | Tier1Fallback;

function fallback(reason: Tier1Reason, errorKind?: BackendErrorKind): Tier1Fallback {
  const say = reason === 'not_connected' ? HERMES_NOT_CONNECTED : HERMES_UNAVAILABLE;
  return { tier: 1, reason, ...(errorKind === undefined ? {} : { errorKind }), say };
}

/**
 * Turn a reply into what to present and run. `raw` is revalidated, so a reply from any backend is
 * held to the same contract. Returns a Tier 1 fallback for an invalid reply.
 */
export function interpretReply(raw: unknown, world: ActionWorldView): ChatOutcome {
  const valid = validateContract(raw);
  if (!valid.ok) return fallback('invalid_response', valid.error.kind);
  const contract = valid.value;
  const claimsDone = claimsCompletion(contract.speech);
  const base = { tier: 2 as const, contract, emotion: contract.emotion, animation: contract.animation };

  if (contract.action !== undefined) {
    const gate = gateAction(contract.action, world);
    if (gate.ok) {
      return { ...base, speech: claimsDone ? TIER2_ACK_TEXT : contract.speech, command: gate.resolved };
    }
    return { ...base, speech: claimsDone ? '' : contract.speech, refusal: { reason: gate.reason, say: ACTION_NOT_POSSIBLE } };
  }
  if (contract.droppedAction !== undefined) {
    return {
      ...base,
      speech: claimsDone ? '' : contract.speech,
      refusal: { reason: contract.droppedAction, say: ACTION_NOT_POSSIBLE },
    };
  }
  return { ...base, speech: contract.speech };
}

/** Reasoning blocks some models put in their text. Never shown or spoken (Requirement 34.40). */
const REASONING_BLOCK = /<(think|thinking|reasoning|thought)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
/** An opening reasoning tag whose block never closed: everything after it is reasoning. */
const REASONING_OPEN = /<(think|thinking|reasoning|thought)\b[^>]*>[\s\S]*$/i;

/**
 * Plain reply text: reasoning blocks removed, one line, no control characters, and cut at a word
 * boundary to at most `TIER2.maxReplyChars` characters. Empty when nothing is left.
 */
export function plainReplyText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const visible = raw.replace(REASONING_BLOCK, ' ').replace(REASONING_OPEN, ' ');
  const line = visible.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(line);
  const max = TIER2.maxReplyChars;
  if (chars.length <= max) return line;
  // The cut is clean when the next character is already a space. Otherwise back up to the last space.
  if (/\s/.test(chars[max]!)) return chars.slice(0, max).join('').trim();
  const cut = chars.slice(0, max).join('');
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).trim();
}

/**
 * Turn the final text of a Hermes run into what to present and run. A valid Response_Contract drives
 * the emotion, the animation, and the gated action. Any other text is a plain answer (Requirements
 * 34.39, 34.41). Total: nothing here throws.
 */
export function interpretRunOutput(raw: string, world: ActionWorldView): ChatOutcome {
  const valid = validateContract(raw);
  if (valid.ok) return interpretReply(valid.value, world);
  const speech = plainReplyText(raw);
  if (speech === '') return fallback('invalid_response', valid.error.kind);
  const contract: ResponseContract = { speech, emotion: 'neutral', animation: 'none' };
  return { tier: 2, contract, emotion: 'neutral', animation: 'none', speech };
}

export class TierRouter {
  private readonly agent: Pick<AgentBackend, 'connection'> | undefined;

  constructor(options: { readonly agent: Pick<AgentBackend, 'connection'> | undefined }) {
    this.agent = options.agent;
  }

  /** The agent's connection state, or `undefined` with no agent. */
  get agentState(): ConnectionState | undefined {
    return this.agent?.connection.value;
  }

  get connected(): boolean {
    return this.agentState === 'connected';
  }

  route(action: ResolvedAction): TierRoute {
    return routeTier(action, this.agentState);
  }
}
