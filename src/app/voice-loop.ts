/**
 * Voice loop (task 13.25, Requirements 13.8, 14.1 to 14.5, 14.7, 15.4 to 15.7, 15.10, 15.14, 17.3,
 * 17.5, 17.6, 17.11, 22.5, 22.7, 22.9). The orchestrator that joins the finished parts of Step 6:
 *
 *   pinch  ->  PushToTalk  ->  SttEngine  ->  processText  ->  dispatch  ->  Persona  ->  speech
 *
 * - Push-to-talk: a non-dominant hold-pinch holds the microphone open (400 ms trailing), the only
 *   push-to-talk gesture (Requirement 33.23, `PushToTalk`). A pinch aimed at a panel or the
 *   Wrist_Button is a button press and starts nothing (`TalkGesture`). The UI port shows listening, the words, and
 *   a failure reason in the Transcript_Bubble above Capri (task 33.6).
 * - Text: the final speech text, text from `submitText`, and a tapped Commands_Tile row all go through
 *   `processText`, so the routes cannot differ (Requirements 15.12, 33.51). Text that matches no phrase
 *   gets the "say that again" line and goes nowhere else.
 * - Hermes access (tasks 33.9, 34.5, 34.6): Ask Hermes is the only way to Hermes. `askHermes` sends the
 *   text typed on the System_Keyboard to Hermes as one run. "ask hermes" (spoken or the HUD tile) asks
 *   `onHermesPrompt` to open that keyboard prompt. Without a connected Hermes it says the
 *   not-connected line instead. While the connection is `failed`, it is tested again before the send
 *   (`beforeSend`), so a Hermes that came back works without a reload. Greetings ("hi", "hello",
 *   "hey capri") are answered locally with a greeting line and a wave and send nothing.
 * - Dispatch: a resolved light command goes to the `DeviceActionRunner` (`HackRunner`: the hacking
 *   sequence, then the backend call). Navigation, look, point, timers, places and
 *   "that one" run here. Clarifications, "say that again", refusals and every answer are Persona
 *   lines.
 * - Ask flow (tasks 21.12, 34.5, 34.6): `ask` runs one Hermes run (`TaskFlow.ask`) with the short room
 *   note. While it is pending (`hermesPending`, from the send until a reply, a failure, or a cancel)
 *   `onPendingChange` drives the Thinking_Indicator and the HUD's Cancel, and `cancelHermes` stops
 *   the run. Capri shows a `thinking` line and look while she waits. The Task_Panel opens only if the run
 *   reports steps or an approval. The final text comes back here: a plain answer shows as a bubble
 *   plus chirp, and a Response_Contract plays its emotion and animation and runs its gated action
 *   through the same path as Tier 1. Without a connected agent, requests get the in-character
 *   "Hermes isn't connected" line and Tier 1 carries on.
 * - Grammar: rebuilt (`buildGrammar` then `stt.setGrammar`) when the devices or the places change,
 *   and when a session starts.
 * - Failure: a microphone or recogniser failure shows in the Transcript_Bubble; the Commands_Tile and
 *   the System_Keyboard are the fallback.
 * - Pause (task 27.2): `pause` drops a push-to-talk in progress and releases the microphone, and no
 *   push-to-talk starts until `resume`. Timers keep wall time and are announced in the first
 *   `orchestrator` stage after the resume, because the app does not run that stage while paused.
 *
 * No Three.js and no IWSDK: every collaborator is a port, so the loop runs under Node. It runs in
 * the `voice` stage (`update`) and the `orchestrator` stage (`updateOrchestrator`) and allocates
 * nothing on a quiet frame.
 */
import type { VoiceAbilities } from '../avatar/ability-dispatcher.js';
import type { LightState } from '../backends/types.js';
import { TIER2 } from '../config/constants.js';
import { buildSpatialNote, type SpatialWorld } from '../domain/context/spatial-context.js';
import type { ActionWorldView } from '../domain/contract/response-contract.js';
import {
  HERMES_NOT_CONNECTED,
  HERMES_UNAVAILABLE,
  TierRouter,
  interpretRunOutput,
  type ChatOutcome,
} from '../domain/contract/tier-router.js';
import type { Emotion } from '../domain/animation-types.js';
import { actionKindOf } from '../domain/persona/action-memory.js';
import { announceExpired, type TimerService } from '../domain/actions/timers.js';
import type { DeviceActionRunner } from '../domain/actions/device-runner.js';
import type { Animator } from '../domain/animation-types.js';
import type { DeviceRecord } from '../domain/devices/registry.js';
import type { Vec3 } from '../domain/geometry.js';
import type { PlaceBook, GazeRay } from '../domain/actions/places.js';
import type { Persona } from '../domain/persona/persona.js';
import { personaRequestFor } from '../domain/persona/persona.js';
import { GREETING_REQUEST } from '../domain/persona/situations.js';
import type { HeadPose } from '../domain/placement.js';
import type { HandSide } from '../domain/pointing/pinch.js';
import type { UiAimTargets } from '../domain/pointing/ui-aim.js';
import { buildGrammar } from '../domain/speech-lang/grammar-builder.js';
import type { Lexicon } from '../domain/speech-lang/lexicon.js';
import { processText, type ProcessContext, type ProcessedText } from '../domain/speech-lang/process-text.js';
import type { DeviceDirectory, ResolvedCommand } from '../domain/speech-lang/resolver.js';
import type { HermesPromptMode } from '../domain/speech-lang/phrases.js';
import type {
  SpeechFailureReason,
  SpeechRecognizerPort,
  Unsubscribe,
} from '../domain/speech-lang/speech-recognizer-port.js';
import type { Surface } from '../domain/surfaces.js';
import { aimTargetPosition } from '../domain/voice/aim-target.js';
import { PushToTalk, type TalkCommand } from '../domain/voice/push-to-talk.js';
import type { SttAvailability } from '../audio/stt-engine.js';
import type { AppEvents, EventBus } from './events.js';
import type { FrameContext } from './frame-context.js';
import type { Logger } from './logger.js';
import type { Clock } from './clock.js';
import { TalkGesture } from './talk-gesture.js';
import type { TaskPort } from './task-flow.js';

/**
 * Where the text came from: speech, the System_Keyboard, or a tapped Commands_Tile row
 * (`quick_action`). It makes no difference to what happens: no source ever reaches Hermes (task 34.6).
 */
export type TextSource = 'speech' | 'keyboard' | 'quick_action';

/** The voice panels as the loop drives them. `VoiceUi` satisfies it. */
export interface VoiceUiPort {
  setListening(listening: boolean): void;
  showPartial(text: string): void;
  showFinal(text: string): void;
  setFailure(reason: SpeechFailureReason | undefined): void;
}

/** `SttEngine` satisfies it. */
export interface SttPort extends SpeechRecognizerPort {
  onFailure(callback: (reason: SpeechFailureReason, message: string) => void): Unsubscribe;
  /** True when `start` would succeed now. Optional, so a plain recogniser also fits. */
  checkAvailability?(): Promise<SttAvailability>;
}

/** What the loop reads from the pointing code. `PointingWiring` satisfies it. */
export interface PointingPort {
  readonly pointed: string | undefined;
  readonly selected: string | undefined;
  readonly deictic: string | undefined;
  confirmPointed(): string | undefined;
}

/** The Persona calls the loop makes. `Persona` satisfies it. */
export type PersonaSink = Pick<Persona, 'say' | 'noteAction' | 'situation' | 'relay'>;

/** What the loop asks of the tier router (only whether "ask hermes" can open its prompt). `TierRouter` satisfies it. */
export type TierRouterPort = Pick<TierRouter, 'route' | 'connected' | 'agentState'>;

export interface VoiceLoopDeps {
  readonly events: Pick<EventBus<AppEvents>, 'on' | 'emit'>;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly stt: SttPort;
  readonly ui: VoiceUiPort;
  readonly registry: DeviceDirectory & { all(): readonly DeviceRecord[] };
  readonly places: PlaceBook;
  readonly pointing: PointingPort;
  readonly persona: PersonaSink;
  readonly abilities: VoiceAbilities;
  readonly runner: DeviceActionRunner;
  readonly timers: TimerService;
  readonly getAnimator: () => Pick<Animator, 'play' | 'setEmotion'> | undefined;
  readonly getSurfaces: () => readonly Surface[];
  readonly getHead: () => HeadPose | undefined;
  /** The head forward ray, for "remember this as" when nothing is pointed at. */
  readonly getGazeRay: () => GazeRay | undefined;
  /** Panels and the Wrist_Button a pinch may be aimed at. Called on a pinch edge only. */
  readonly getUiAim: () => UiAimTargets;
  /** False while another flow owns the non-dominant pinch (a teach step that uses it). */
  readonly canTalk: () => boolean;
  readonly getDominant: () => HandSide;
  /** The generated word list, or `undefined` while only the small built-in one exists. */
  readonly getLexicon?: () => Lexicon | undefined;
  /**
   * Runs one Ask Hermes request as a Hermes run (tasks 19.3, 34.5). Absent when there is no agent
   * (`agent: 'absent'`), and then a request gets the in-character "Hermes is unavailable" line.
   * `cancel` stops the pending run (Requirement 34.63).
   */
  readonly tasks?: TaskPort;
  /**
   * Picks the tier (task 21.12). Defaults to a router with no agent, so Hermes requests get the
   * "Hermes isn't connected" line.
   */
  readonly router?: TierRouterPort;
  /**
   * Called before a Hermes request while the connection is `failed`: tests the connection again and
   * resolves when the test has settled (Requirement 34.51). Absent: no retest.
   */
  readonly beforeSend?: () => Promise<void>;
  /** Current light state by entity id, for the room note. */
  readonly getLightState?: (entityId: string) => Pick<LightState, 'on'> | undefined;
  /**
   * "ask hermes" was said or tapped while Hermes is connected: open the Ask Hermes prompt on the
   * System_Keyboard (task 33.9, Requirement 33.57). Absent, the command only logs.
   */
  readonly onHermesPrompt?: (mode: HermesPromptMode) => void;
  /**
   * The pending state of Ask Hermes changed (task 34.6): true from the send until the reply, a
   * failure, or a cancel. Drives the Thinking_Indicator.
   */
  readonly onPendingChange?: (pending: boolean) => void;
}

/** Failures that show in the Transcript_Bubble (mic not allowed, missing). The model state covers the rest. */
function isMicFailure(reason: SpeechFailureReason): boolean {
  return reason !== 'model-loading' && reason !== 'model-failed' && reason !== 'stopped';
}

const NO_ANIMATOR: Pick<Animator, 'play' | 'setEmotion'> = { play: () => Promise.resolve(), setEmotion: () => undefined };

function reasonOf(error: unknown): SpeechFailureReason {
  const reason = (error as { reason?: unknown } | null)?.reason;
  return typeof reason === 'string' ? (reason as SpeechFailureReason) : 'recognizer-failed';
}

export class VoiceLoop {
  private readonly ptt = new PushToTalk();
  private readonly gesture = new TalkGesture();
  private readonly cleanups: (() => void)[] = [];
  /** Bumped by every new listening session, so a late answer for an old one cannot touch the panels. */
  private session = 0;
  private wasInSession = false;
  private lastPartial = '';
  /** The device pointed at while the user talked: the finger may drift before the words are final. */
  private latchedDeictic: string | undefined;
  private currentGrammar: readonly string[] = [];
  private processed: ProcessedText | undefined;
  private disposed = false;
  private readonly router: TierRouterPort;
  /** Bumped by every Ask Hermes request, so a late end of an older one cannot touch the face. */
  private askTurn = 0;
  /** Ask Hermes requests that were sent and have not ended (a reply, a failure, or a cancel). */
  private pendingAsks = 0;
  /** Ends every pending ask at once (the user cancelled), without waiting for the stream. */
  private readonly endPending: (() => void)[] = [];
  /** True between `pause` and `resume` (task 27.2). */
  private paused = false;

  constructor(private readonly deps: VoiceLoopDeps) {
    this.router = deps.router ?? new TierRouter({ agent: undefined });
    this.cleanups.push(
      deps.events.on('registry:changed', () => this.rebuildGrammar()),
      deps.places.subscribe((change) => {
        if (change.isNew) this.rebuildGrammar();
      }),
      deps.stt.onPartial((text) => this.onPartial(text)),
      deps.stt.onFailure((reason, message) => this.onSttFailure(reason, message)),
    );
    this.rebuildGrammar();
  }

  /** The grammar last handed to the recogniser. */
  get grammar(): readonly string[] {
    return this.currentGrammar;
  }

  /** The last text that went through `processText`, with its result. */
  get lastProcessed(): ProcessedText | undefined {
    return this.processed;
  }

  get listening(): boolean {
    return this.ptt.active;
  }

  // ---- Text in -----------------------------------------------------------------------------------

  /** Typed text (System_Keyboard) or any caller with text. Resolves when the command has finished. */
  submitText(text: string, source: TextSource = 'keyboard'): Promise<void> {
    return this.run(processText(text, this.processContext(source)));
  }

  /**
   * A tapped Commands_Tile row (task 33.9, Requirement 33.51): its phrase shows as the transcript,
   * then takes the same `processText` path as speech.
   */
  runCommand(text: string): Promise<void> {
    this.deps.ui.showFinal(text);
    return this.submitText(text, 'quick_action');
  }

  /**
   * Ask Hermes (tasks 33.9, 34.5, Requirement 34.57): the typed text goes to Hermes as one run, with the
   * thinking line while it works and the final text in the Speech_Bubble. A failed connection is tested
   * again first. Not connected: the not-connected line, and nothing is sent.
   */
  async askHermes(text: string): Promise<void> {
    const line = text.trim();
    if (line === '') return;
    if (!(await this.hermesReady())) {
      this.deps.persona.say(HERMES_NOT_CONNECTED);
      return;
    }
    await this.ask(line);
  }

  /** True from the send of an Ask Hermes request until its reply, failure, or cancel. */
  get hermesPending(): boolean {
    return this.pendingAsks > 0;
  }

  /**
   * Cancel the pending Hermes request (HUD Cancel, Requirement 34.63). The run is stopped through the
   * ask flow and the pending state ends now, so the Thinking_Indicator hides at once. Returns false
   * when nothing was pending.
   */
  cancelHermes(): boolean {
    if (this.pendingAsks === 0) return false;
    this.deps.logger.info('voice: Ask Hermes cancelled by the user');
    this.deps.tasks?.cancel?.();
    for (const end of this.endPending.splice(0)) end();
    this.setEmotion('neutral');
    return true;
  }

  /** The final recognised text of a push-to-talk. Also the seam for a fake microphone. */
  hear(text: string): Promise<void> {
    this.deps.ui.showFinal(text);
    return this.submitText(text, 'speech');
  }

  // ---- Stages ------------------------------------------------------------------------------------

  /** The `voice` stage: push-to-talk edges and timing. */
  update(frame: FrameContext): void {
    if (frame.inSession && !this.wasInSession) this.onSessionStart();
    if (!frame.inSession && this.wasInSession) this.onSessionEnd();
    this.wasInSession = frame.inSession;

    const dominant = this.deps.getDominant();
    const talkHand = dominant === 'right' ? 'left' : 'right';
    const edge = this.gesture.update(frame, talkHand, this.deps.canTalk(), this.deps.getUiAim);
    // Losing the talking hand ends push-to-talk on that frame, also inside the trailing 400 ms: the
    // microphone is released and the unfinished utterance is dropped, not run (task 34.1, 34.3).
    if (this.ptt.active && (edge === 'cancel' || (frame.inSession && !frame.hands[talkHand].tracked))) {
      this.cancelListening();
    } else if (edge === 'start' && !this.paused) {
      // While paused no push-to-talk starts, and the machine is not moved, so the resume starts clean.
      this.apply(this.ptt.pinchStart(frame.time));
    } else if (edge === 'end') {
      this.apply(this.ptt.pinchEnd(frame.time));
    }

    if (this.ptt.active) {
      const deictic = this.deps.pointing.deictic;
      if (deictic !== undefined) this.latchedDeictic = deictic;
    }
    this.apply(this.ptt.tick(frame.time));
  }

  /** The `orchestrator` stage: timers that ran out are announced (Requirement 17.7). */
  updateOrchestrator(): void {
    const expired = this.deps.timers.tick(this.deps.clock.now());
    if (expired.length === 0) return;
    announceExpired(expired, { animator: this.deps.getAnimator() ?? NO_ANIMATOR, persona: this.deps.persona });
  }

  /** True between `pause` and `resume`. */
  get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Pause (task 27.2): a push-to-talk in progress is dropped, not acted on (the words before a system
   * menu opened are not a command), and the microphone is released through the engine. Nothing opens
   * the microphone again until the user starts a new push-to-talk after `resume`, so no permission
   * prompt can appear in the session. A Hermes reply that arrives while paused is presented after the
   * resume (by the ask flow). Idempotent.
   */
  pause(): void {
    if (this.paused || this.disposed) return;
    this.paused = true;
    this.gesture.reset();
    if (this.ptt.active) {
      this.session += 1;
      this.ptt.reset();
      this.deps.ui.setListening(false);
    }
    // Also ends a start that is still waiting for the microphone.
    void this.deps.stt.stop().catch(() => '');
  }

  /** Resume: pinch edges start fresh (no talk carries over). The ask flow presents held replies. */
  resume(): void {
    if (!this.paused || this.disposed) return;
    this.paused = false;
    this.gesture.reset();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const end of this.endPending.splice(0)) end();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    this.gesture.reset();
    this.ptt.reset();
  }

  // ---- Push-to-talk ------------------------------------------------------------------------------

  private apply(command: TalkCommand): void {
    if (command === 'start' && this.paused) return;
    if (command === 'start') this.beginListening();
    else if (command === 'stop') void this.endListening();
  }

  private beginListening(): void {
    const session = ++this.session;
    this.latchedDeictic = this.deps.pointing.deictic;
    this.lastPartial = '';
    this.deps.ui.setListening(true);
    this.deps.stt.start().then(
      () => {
        if (session === this.session) this.deps.ui.setFailure(undefined);
      },
      (error: unknown) => this.onStartFailed(session, error),
    );
  }

  private onStartFailed(session: number, error: unknown): void {
    if (session !== this.session) return;
    const reason = reasonOf(error);
    this.ptt.reset();
    if (reason !== 'stopped') {
      this.deps.logger.warn(`voice: could not start listening (${reason})`);
      // The reason goes first, while Push_To_Talk is still on, so the Transcript_Bubble shows it.
      if (isMicFailure(reason)) this.deps.ui.setFailure(reason);
    }
    this.deps.ui.setListening(false);
  }

  private async endListening(): Promise<void> {
    const session = this.session;
    let text = '';
    try {
      text = await this.deps.stt.stop();
    } catch {
      text = '';
    }
    if (this.disposed) return;
    if (session === this.session) this.deps.ui.showFinal(text);
    await this.submitText(text, 'speech');
  }

  private onPartial(text: string): void {
    if (!this.ptt.active || text === this.lastPartial) return;
    this.deps.ui.showPartial(text);
    this.lastPartial = text;
  }

  private onSttFailure(reason: SpeechFailureReason, message: string): void {
    this.deps.logger.warn(`voice: ${reason}: ${message}`);
    if (!isMicFailure(reason)) return;
    this.deps.ui.setFailure(reason);
    if (reason === 'mic-unavailable' && this.ptt.active) {
      // The microphone was taken away. The engine ends its own capture, so only the panels follow.
      this.ptt.reset();
      this.deps.ui.setListening(false);
    }
  }

  // ---- Session -----------------------------------------------------------------------------------

  private onSessionStart(): void {
    this.rebuildGrammar();
    const check = this.deps.stt.checkAvailability?.();
    if (check === undefined) return;
    void check.then((availability) => {
      if (this.disposed) return;
      // Permission problems are known now, so the fallback shows before the first push-to-talk.
      this.deps.ui.setFailure(availability.available || !isMicFailure(availability.reason) ? undefined : availability.reason);
    });
  }

  private onSessionEnd(): void {
    if (this.ptt.active) this.cancelListening();
  }

  /**
   * End push-to-talk without a command: the session counter moves on (a late result for it is
   * ignored), the machine resets, the Transcript_Bubble hides, and the microphone is released. The
   * text `stop` returns is dropped.
   */
  private cancelListening(): void {
    this.session += 1;
    this.ptt.reset();
    this.deps.ui.setListening(false);
    void this.deps.stt.stop().catch(() => '');
  }

  // ---- Grammar -----------------------------------------------------------------------------------

  private rebuildGrammar(): void {
    if (this.disposed) return;
    const lexicon = this.deps.getLexicon?.();
    this.currentGrammar = buildGrammar({
      devices: this.deps.registry.all(),
      places: this.deps.places.names(),
      ...(lexicon === undefined ? {} : { lexicon }),
    });
    this.deps.stt.setGrammar(this.currentGrammar.slice());
  }

  // ---- Dispatch ----------------------------------------------------------------------------------

  private processContext(source: TextSource): ProcessContext {
    const { pointing, registry } = this.deps;
    let pointed = pointing.pointed;
    // Spoken commands take a moment to finish, so the finger may have moved on by then.
    if (pointed === undefined && source === 'speech' && this.latchedDeictic !== undefined) {
      if (registry.byId(this.latchedDeictic) !== undefined) pointed = this.latchedDeictic;
    }
    return {
      registry,
      ...(pointed === undefined ? {} : { pointed }),
      ...(pointing.selected === undefined ? {} : { selected: pointing.selected }),
    };
  }

  private async run(processed: ProcessedText): Promise<void> {
    this.processed = processed;
    const { action } = processed;
    this.deps.events.emit('intent:resolved', { intent: processed.intent.type });
    // Routing (Requirements 17.11, 20.8, 34.58): every command is Tier 1 and nothing here reaches Hermes.
    // Only "ask hermes" depends on the agent: it opens the prompt while Hermes is connected, and gets the
    // not-connected line otherwise (Mock Mode has no agent).
    let route = this.router.route(action);
    // A failed connection is tested again before the prompt opens (Requirement 34.51), so a Hermes that
    // came back answers without a reload.
    if (route.reason === 'agent_unavailable' && this.router.agentState === 'failed') {
      if (await this.hermesReady()) route = this.router.route(action);
    }
    if (route.reason === 'agent_unavailable') {
      this.deps.persona.say(route.say);
      return;
    }
    if (action.type === 'resolved') {
      await this.execute(action.command);
      return;
    }
    if (action.type === 'unsupported' && action.reason === 'unrecognised') {
      // Speech that matches no phrase can only be garble, and typed text is not a command: both get the
      // "say that again" line. Neither goes to Hermes (Requirement 34.58).
      this.deps.persona.say({ kind: 'ask_repeat' });
      return;
    }
    const request = personaRequestFor(action);
    if (request !== undefined) this.deps.persona.say(request);
  }

  // ---- Ask Hermes ------------------------------------------------------------------------------------

  /** True when Hermes can take a request. A failed connection is tested again first. */
  private async hermesReady(): Promise<boolean> {
    if (this.router.connected) return true;
    if (this.router.agentState === 'failed' && this.deps.beforeSend !== undefined) {
      try {
        await this.deps.beforeSend();
      } catch {
        // A failed retest only leaves the connection as it was.
      }
    }
    return this.router.connected;
  }

  /**
   * One Ask Hermes request through the ask flow (Requirements 16.10, 20.1, 20.3, 20.5 to 20.9, 34.35,
   * 34.61, 34.64). Capri acknowledges with a `thinking` line and look while Hermes works, however long
   * that takes, then presents the final text. The request is pending from here until the reply starts
   * to show, a failure, or a cancel. A failed or cancelled run says its own line and resets her face.
   */
  private async ask(text: string): Promise<void> {
    const { tasks, persona } = this.deps;
    persona.noteAction({ kind: 'task' });
    if (tasks === undefined) {
      // No ask flow: say so. No stand-in answer is ever substituted for a missing Hermes.
      persona.say(HERMES_UNAVAILABLE);
      return;
    }
    const turn = ++this.askTurn;
    this.setEmotion(TIER2.thinkingEmotion);
    let replied = false;
    let ended = false;
    const end = (): void => {
      if (ended) return;
      ended = true;
      this.pendingAsks -= 1;
      if (this.pendingAsks === 0) this.deps.onPendingChange?.(false);
    };
    this.endPending.push(end);
    this.pendingAsks += 1;
    if (this.pendingAsks === 1) this.deps.onPendingChange?.(true);
    try {
      await tasks.ask(
        { text, note: buildSpatialNote(this.spatialWorld()) },
        {
          onReply: async (finalText) => {
            if (this.disposed) return;
            replied = true;
            end();
            await this.present(interpretRunOutput(finalText, this.actionWorld()));
          },
          onSettled: () => {
            end();
            if (!replied && turn === this.askTurn && !this.disposed) this.setEmotion('neutral');
          },
        },
      );
    } catch {
      // `ask` does not throw; if a port ever does, the request must not stay pending.
      end();
    }
  }

  /**
   * Present a Hermes outcome. A reply plays its emotion, its speech as a bubble plus chirp (tier 3 on
   * Quest Browser, no mouth flap) with its animation, a refusal line for an action that cannot run,
   * and the accepted action through the same execution path as Tier 1 (so a light runs the hacking
   * sequence and reports the real result). A fallback says the Tier 1 "unavailable" line.
   */
  private async present(outcome: ChatOutcome): Promise<void> {
    const { persona, logger } = this.deps;
    if (outcome.tier === 1) {
      const kind = outcome.errorKind === undefined ? '' : `, ${outcome.errorKind}`;
      logger.info(`voice: Tier 2 fell back to Tier 1 (${outcome.reason}${kind})`);
      this.setEmotion('neutral');
      persona.say(outcome.say);
      return;
    }
    this.setEmotion(outcome.emotion);
    const gesture = outcome.animation === 'none' ? undefined : outcome.animation;
    const spoken =
      outcome.speech === ''
        ? []
        : persona.relay(outcome.speech, { emotion: outcome.emotion, ...(gesture === undefined ? {} : { gesture }) });
    // With no bubble the gesture still plays; with one, the speech presenter plays it with the bubble.
    if (spoken.length === 0 && gesture !== undefined) {
      void this.deps.getAnimator()?.play(gesture).catch(() => undefined);
    }
    if (outcome.refusal !== undefined) {
      logger.info(`voice: Tier 2 action ignored (${outcome.refusal.reason})`);
      persona.say(outcome.refusal.say);
    }
    if (outcome.command !== undefined) await this.execute(outcome.command);
  }

  private setEmotion(emotion: Emotion): void {
    this.deps.getAnimator()?.setEmotion(emotion);
  }

  /** The device the user means: the pointed one, else the selected one. */
  private pointedOrSelected(): string | undefined {
    return this.deps.pointing.pointed ?? this.deps.pointing.selected;
  }

  /** What `buildSpatialNote` reads, from the live state of this moment. */
  private spatialWorld(): SpatialWorld {
    const getLightState = this.deps.getLightState;
    return {
      devices: this.deps.registry.all(),
      ...(getLightState === undefined ? {} : { lightState: getLightState }),
      pointedId: this.pointedOrSelected(),
    };
  }

  /** What `gateAction` resolves a reply's action against: the same registry and places as Tier 1. */
  private actionWorld(): ActionWorldView {
    return {
      registry: this.deps.registry,
      surfaces: this.deps.getSurfaces(),
      places: this.deps.places.names(),
      pointed: this.pointedOrSelected(),
    };
  }

  private async execute(command: ResolvedCommand): Promise<void> {
    const { persona, abilities, logger } = this.deps;
    switch (command.kind) {
      case 'light': {
        const result = await this.deps.runner.run({ device: command.device, command: command.command });
        if (result.ok) {
          persona.noteAction(
            { kind: actionKindOf(command.command), deviceId: command.device.id },
            (id) => this.deps.registry.byId(id)?.name,
          );
        } else {
          logger.warn(`voice: light command failed (${result.error.kind})`);
        }
        return;
      }
      case 'navigate': {
        const result = abilities.navigate(command.request);
        persona.noteAction({ kind: 'ability' });
        if (result.status !== 'started' && result.status !== 'surface_missing') {
          logger.info(`voice: ${command.request.type} was not started (${result.status})`);
        }
        return;
      }
      case 'look_at':
      case 'point_at': {
        const position = this.aimPosition(command);
        if (position === undefined) {
          const name = command.target.kind === 'place' ? command.target.name : '';
          persona.say({ kind: 'surface_missing', surface: name, reason: 'not_found' });
          return;
        }
        if (command.kind === 'look_at') abilities.lookAt(position);
        else abilities.pointAt(position);
        persona.noteAction({ kind: 'ability' });
        return;
      }
      case 'look_user':
        abilities.lookAtUser();
        persona.noteAction({ kind: 'ability' });
        return;
      case 'hermes_prompt':
        // `run` routes it here only while Hermes is connected (otherwise the not-connected line).
        if (this.deps.onHermesPrompt === undefined) logger.info('voice: "ask hermes" with no prompt to open');
        else this.deps.onHermesPrompt(command.mode);
        return;
      case 'remember_place': {
        const pointedId = this.deps.pointing.deictic;
        const pointed = pointedId === undefined ? undefined : this.deps.registry.byId(pointedId)?.position;
        const result = this.deps.places.remember(command.name, { pointed, gazeRay: this.deps.getGazeRay() });
        persona.say(result.ok ? { kind: 'place_remembered', name: result.place.name } : { kind: 'place_failed' });
        persona.noteAction({ kind: 'ability' });
        return;
      }
      case 'set_timer': {
        const timer = this.deps.timers.start(command.minutes);
        if (timer === undefined) persona.say({ kind: 'unsupported', reason: 'bad_timer' });
        else persona.say({ kind: 'timer_set', minutes: timer.minutes });
        persona.noteAction({ kind: 'timer' });
        return;
      }
      case 'confirm_pointed': {
        const id = this.deps.pointing.confirmPointed();
        logger.info(id === undefined ? 'voice: "that one" with nothing pointed at' : 'voice: "that one" confirmed the pointed device');
        return;
      }
      case 'greeting':
        // A greeting line from the `greeting` situation, with her wave. Nothing goes to Hermes.
        persona.say(GREETING_REQUEST);
        return;
    }
  }

  private aimPosition(command: Extract<ResolvedCommand, { kind: 'look_at' | 'point_at' }>): Vec3 | undefined {
    return aimTargetPosition(command.target, {
      recall: (name) => this.deps.places.recall(name),
      surfaces: this.deps.getSurfaces(),
      head: this.deps.getHead()?.position,
    });
  }
}
