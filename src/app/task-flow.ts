/**
 * Ask flow (tasks 19.3, 34.5, Requirements 19.5, 19.6, 19.8, 19.9, 19.10, 33.20, 34.35 to 34.41). One
 * Ask Hermes request from the user's words to Capri's reply, for live Hermes only (Mock Mode has no
 * agent, so a request there gets the "Hermes isn't connected" line and never reaches this flow):
 *
 *   "ask hermes ..."  ->  thinking line  ->  agent.ask (one run)  ->  [steps and approvals -> panel]
 *     ->  the final text in the Speech_Bubble (or a Response_Contract that drives her)
 *
 * There is one path for a quick answer and for a long task. Hermes decides which it is:
 * - The Task_Panel opens on the first step or approval request, and not before. A plain answer, which
 *   reports neither, never shows it (Requirements 34.37, 34.38).
 * - When the run completes, the final text goes to `handlers.onReply`, which presents it (the voice loop
 *   interprets it: plain text in the bubble, or a Response_Contract). When steps were shown, she also
 *   plays `notify`. A run that finishes with no text gets the success line instead.
 * - A failed run gets the failure lines with the reason the backend gave. A stream that ends with no
 *   final event counts as a failure. The pending line is only an acknowledgement: it never claims
 *   anything is done.
 * - There is no timeout on a run. It ends when Hermes finishes it or the user cancels.
 * - Idle: while a run is in progress, the idle scheduler (`PersonalityWiring`, task 23.4) limits itself
 *   to the playful `fidget` and `glance` (it reads `busy`). A result interrupts them with `notify`.
 * - One run at a time. A new request while a run is pending and has shown no step replaces it (a quick
 *   question the user has moved on from). While a run with steps or an approval is in progress, a new
 *   request is only acknowledged, so the panel and the progress stay those of the run that is running.
 * - The panel's button cancels a running run (no announcement: the user did it, and the panel closes)
 *   or dismisses a finished one.
 * - Approvals (task 21.12): when the agent asks to approve one operation, Capri glances at the panel
 *   and asks (`approval_requested`, never a claim). `respondToApproval` sends the user's Approve or
 *   Deny with the request id, once. On `accepted` or `already_resolved` the buttons go.
 * - Pause (task 27.2): the run and its stream keep going while the session is paused, and the panel
 *   model follows its events. The result and approval questions wait for `resume`.
 *
 * No Three.js and no IWSDK: the panel, the Persona, the animator and the agent are ports, so this runs
 * under Node. `update` allocates nothing on a quiet frame. `dispose` cancels a running run.
 */
import type {
  AgentAskRequest,
  AgentBackend,
  ApprovalDecision,
  ApprovalOutcome,
  Result,
  TaskHandle,
} from '../backends/types.js';
import { TASK_FLOW } from '../config/constants.js';
import { TaskModel, type TaskOutcome } from '../domain/contract/task-model.js';
import type { Animator } from '../domain/animation-types.js';
import type { Persona } from '../domain/persona/persona.js';
import type { TaskPanelModel } from '../domain/task-panel-view.js';
import type { Logger } from './logger.js';
import { redactOutput } from './secrets.js';

/** What the caller wants back from one Ask Hermes run. */
export interface AskHandlers {
  /**
   * The run completed with text: the final answer, plain or a Response_Contract. Called once, after
   * the resume when the session is paused. Not called for a failure or a cancel.
   */
  onReply(text: string): void | Promise<void>;
  /** The run ended in any way (reply, failure, cancel, replaced, never started). Called once. */
  onSettled?(): void;
}

/** What the voice loop needs from the ask flow. */
export interface TaskPort {
  /**
   * Acknowledge and start one run. Resolves once the run has started (or failed to), not when it
   * ends: the handlers report the end.
   */
  ask(request: AgentAskRequest, handlers: AskHandlers): Promise<void>;
  /**
   * Stop the request now in flight (the HUD's Cancel, task 34.6), whether it is still starting or
   * running. Returns false when there is none. Optional so a plain port also fits.
   */
  cancel?(): boolean;
}

/**
 * How a Task_Panel approval press went: answered now (`accepted`), answered or timed out before
 * (`already_resolved`), or not sent (`none` with no pending approval, `not_offered` for a button the
 * request does not offer, `busy` while an answer is on its way, `unsupported` for an agent that takes
 * no answers, `failed` when the call failed; the buttons then stay for another try).
 */
export type ApprovalAnswer = ApprovalOutcome | 'none' | 'not_offered' | 'busy' | 'unsupported' | 'failed';

export interface TaskFlowDeps {
  readonly agent: Pick<AgentBackend, 'ask'>;
  /**
   * Turn the Avatar's gaze to the Task_Panel (`panel`) or back to the user (`user`). Used when an
   * approval is requested: she looks at the panel while she asks.
   */
  readonly look?: (target: 'panel' | 'user') => void;
  /** Persona lines. The flow plays the gestures itself, so it asks for lines without them. */
  readonly persona: Pick<Persona, 'say'>;
  readonly getAnimator: () => Pick<Animator, 'play'> | undefined;
  /** The panel's model. The UIKit panel draws it. */
  readonly panel: TaskPanelModel;
  readonly logger: Logger;
}

interface ActiveTask {
  readonly handle: TaskHandle;
  readonly model: TaskModel;
  readonly handlers: AskHandlers;
  /** True once a step or an approval request showed the Task_Panel. */
  shown: boolean;
  /** The user pressed Cancel. */
  cancelledByUser: boolean;
  /** A newer request replaced this run: it ends without a word. */
  replaced: boolean;
  /** The run's own final text, untouched by the panel's one-line cleaning. */
  finalText: string;
  /** The request id whose answer is on its way, so a second press is not sent twice. */
  answering: string | undefined;
}

const FAILED_NO_RESULT = 'The task stopped without a result.';
const FAILED_TO_START = 'I could not start that request.';
/** The pending line's subject: "let me think about that question". */
const THINKING_SUBJECT = { kind: 'task', label: 'question' } as const;
/** The closing lines' subject. */
const REQUEST_SUBJECT = { kind: 'task', taskKind: 'custom' } as const;
/** The panel's title for an Ask Hermes run. */
const PANEL_KIND = 'custom' as const;

export class TaskFlow implements TaskPort {
  private active: ActiveTask | undefined;
  /** True from the request until `startTask` has answered. */
  private starting = false;
  /** The user cancelled while the run was still starting: stop it as soon as it has a handle. */
  private cancelWhenStarted = false;
  private disposed = false;
  private lastTimeS = 0;
  /** When to look back at the user after glancing at an approval. Negative when no glance runs. */
  private lookBackAtS = -1;
  /** True between `pause` and `resume` (task 27.2). */
  private paused = false;
  /** Announcements and approval questions that came in while paused, in order. */
  private readonly held: (() => void)[] = [];

  constructor(private readonly deps: TaskFlowDeps) {}

  /** True while a task is starting or running. */
  get busy(): boolean {
    return this.starting || this.active !== undefined;
  }

  async ask(request: AgentAskRequest, handlers: AskHandlers): Promise<void> {
    const { persona, panel, logger } = this.deps;
    // The acknowledgement comes first and says only that she is on it (Requirement 19.5).
    persona.say({ kind: 'call', state: 'pending', subject: THINKING_SUBJECT });
    if (this.disposed) {
      handlers.onSettled?.();
      return;
    }
    const current = this.active;
    if (this.starting || (current !== undefined && (current.shown || current.model.finished))) {
      logger.info('task: a run is already in progress, so the new request was only acknowledged');
      handlers.onSettled?.();
      return;
    }
    // A pending run that has shown nothing is a quick question the user moved on from: replace it.
    if (current !== undefined) {
      current.replaced = true;
      current.handle.cancel();
    }
    this.starting = true;
    this.cancelWhenStarted = false;
    let started: Awaited<ReturnType<AgentBackend['ask']>>;
    try {
      started = await this.deps.agent.ask(request);
    } catch (cause) {
      logger.warn('task: ask threw', cause);
      started = { ok: false, error: { kind: 'invalid_response', message: FAILED_TO_START } };
    }
    this.starting = false;
    if (this.disposed) {
      if (started.ok) started.value.cancel();
      handlers.onSettled?.();
      return;
    }
    if (!started.ok) {
      logger.warn(`task: could not start (${started.error.kind})`);
      const reason = redactOutput(started.error.message);
      this.whenAwake(() => {
        this.announce({ kind: 'failed', reason });
        handlers.onSettled?.();
      });
      return;
    }
    const run: ActiveTask = {
      handle: started.value,
      model: new TaskModel(),
      handlers,
      shown: false,
      cancelledByUser: false,
      replaced: false,
      finalText: '',
      answering: undefined,
    };
    this.active = run;
    if (this.cancelWhenStarted) {
      // Cancelled while it was starting: the stream ends with a `failed` event and nothing is said.
      this.cancelWhenStarted = false;
      run.cancelledByUser = true;
      started.value.cancel();
    }
    // The panel stays closed until a step or an approval request arrives.
    logger.info(`task: started ${started.value.id}`);
    void this.consume(run);
  }

  /**
   * Cancel the request in flight (the HUD's Cancel). No announcement: the user did it. Returns false
   * when nothing is starting or running.
   */
  cancel(): boolean {
    if (this.starting) {
      this.cancelWhenStarted = true;
      return true;
    }
    const run = this.active;
    if (run === undefined || run.model.finished) return false;
    run.cancelledByUser = true;
    run.handle.cancel();
    return true;
  }

  /** The panel's button: cancel a running task, or dismiss a finished one. */
  pressButton(): void {
    const run = this.active;
    if (run === undefined || run.model.finished) {
      this.deps.panel.close();
      return;
    }
    run.cancelledByUser = true;
    run.handle.cancel();
  }

  /**
   * The panel's Approve or Deny button: answer the pending approval with its request id. Only a
   * button the request offers is sent, and only once. Once the agent has the answer (now or
   * before), the buttons go. A failed call leaves them for another try.
   */
  async respondToApproval(decision: ApprovalDecision): Promise<ApprovalAnswer> {
    const { logger } = this.deps;
    const run = this.active;
    const approval = run?.model.snapshot.approval;
    if (run === undefined || approval === undefined || run.model.finished) return 'none';
    if (!approval.choices.includes(decision)) return 'not_offered';
    if (run.answering === approval.requestId) return 'busy';
    const respond = run.handle.respondToApproval;
    if (respond === undefined) {
      logger.warn('task: this agent takes no approval answers');
      return 'unsupported';
    }
    const { requestId } = approval;
    run.answering = requestId;
    let result: Result<ApprovalOutcome>;
    try {
      result = await respond.call(run.handle, requestId, decision);
    } catch (cause) {
      logger.warn('task: the approval answer threw', cause);
      result = { ok: false, error: { kind: 'invalid_response', message: 'The answer was not sent.' } };
    }
    if (run.answering === requestId) run.answering = undefined;
    if (this.disposed || this.active !== run) return result.ok ? result.value : 'failed';
    if (!result.ok) {
      logger.warn(`task: the approval answer failed (${result.error.kind})`);
      return 'failed';
    }
    logger.info(`task: approval ${decision === 'approve' ? 'approved' : 'denied'} (${result.value})`);
    // Answered now or before: the buttons go either way. The agent's own event follows.
    run.model.apply({ type: 'approval_resolved', requestId });
    if (run.shown) this.deps.panel.show(PANEL_KIND, run.model.snapshot);
    return result.value;
  }

  /** True between `pause` and `resume`. */
  get isPaused(): boolean {
    return this.paused;
  }

  /**
   * Pause (task 27.2). The agent's task keeps running and its events keep reaching the panel model,
   * but the result (`notify` and the outcome line) and approval questions wait for `resume`, so
   * Capri says them when the user can see and hear her. Idempotent.
   */
  pause(): void {
    this.paused = true;
  }

  /** Resume: say what came in while paused, in order. An approval that was answered meanwhile is not asked. */
  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    if (this.disposed) return;
    for (const run of this.held.splice(0)) run();
  }

  /** The `orchestrator` stage: counts down the panel hold and the glance at an approval. */
  update(dtS: number, timeS: number): void {
    this.lastTimeS = timeS;
    this.deps.panel.tick(dtS);
    if (this.lookBackAtS >= 0 && timeS >= this.lookBackAtS) {
      this.lookBackAtS = -1;
      this.deps.look?.('user');
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.held.length = 0;
    const run = this.active;
    this.active = undefined;
    run?.handle.cancel();
    this.deps.panel.close();
  }

  /** Run `say` now, or after the resume while paused. */
  private whenAwake(say: () => void): void {
    if (this.paused) this.held.push(say);
    else say();
  }

  // ---- Internals ---------------------------------------------------------------------------------

  private async consume(run: ActiveTask): Promise<void> {
    const { panel, logger } = this.deps;
    try {
      for await (const event of run.handle.events) {
        if (this.disposed) return;
        const asked = run.model.snapshot.approval?.requestId;
        if (event.type === 'completed') run.finalText = event.summary;
        run.model.apply(event);
        // The Task_Panel opens on the first step or approval request, never for a plain answer.
        if (event.type === 'step' || event.type === 'approval_requested' || event.type === 'progress') run.shown = true;
        if (run.shown) panel.show(PANEL_KIND, run.model.snapshot);
        if (run.model.finished) break;
        const pending = run.model.snapshot.approval?.requestId;
        if (pending !== undefined && pending !== asked) {
          this.whenAwake(() => {
            // Asked after a pause only if that same request still waits for an answer.
            if (this.active === run && !run.model.finished && run.model.snapshot.approval?.requestId === pending) {
              this.askForApproval();
            }
          });
        }
      }
    } catch (cause) {
      logger.warn('task: the event stream failed', cause);
    }
    if (this.disposed) return;
    // A stream that ended with no final event is a failure, not a success.
    if (!run.model.finished) {
      run.model.apply({ type: 'failed', reason: FAILED_NO_RESULT });
      if (run.shown) panel.show(PANEL_KIND, run.model.snapshot);
    }
    // A newer request may already have taken over `active`.
    if (this.active === run) this.active = undefined;
    if (run.replaced) {
      logger.info('task: replaced by a newer request');
      run.handlers.onSettled?.();
      return;
    }
    if (run.cancelledByUser) {
      logger.info('task: cancelled by the user');
      if (run.shown) panel.close();
      run.handlers.onSettled?.();
      return;
    }
    const outcome = run.model.outcome();
    if (outcome === undefined) {
      run.handlers.onSettled?.();
      return;
    }
    this.whenAwake(() => {
      void this.finishRun(run, outcome);
    });
  }

  /** Say the real outcome: the reply text for a completed run, the failure lines for a failed one. */
  private async finishRun(run: ActiveTask, outcome: TaskOutcome): Promise<void> {
    try {
      if (outcome.kind === 'completed' && run.finalText.trim() !== '') {
        this.deps.logger.info('task: completed with a reply');
        if (run.shown) void this.deps.getAnimator()?.play('notify').catch(() => undefined);
        await run.handlers.onReply(run.finalText);
      } else {
        this.announce(outcome);
      }
    } catch (cause) {
      this.deps.logger.warn('task: presenting the outcome threw', cause);
    } finally {
      run.handlers.onSettled?.();
    }
  }

  /**
   * A new approval is pending: Capri glances at the panel and asks for the user's answer. The line
   * only asks; it never says the operation was allowed or done.
   */
  private askForApproval(): void {
    this.deps.logger.info('task: the agent asks for approval');
    if (this.deps.look !== undefined) {
      this.deps.look('panel');
      this.lookBackAtS = this.lastTimeS + TASK_FLOW.approvalGlanceS;
    }
    this.deps.persona.say({ kind: 'approval_requested' });
  }

  /** Interrupt the idle with `notify` and say the real outcome (Requirements 19.9, 19.10). */
  private announce(outcome: TaskOutcome): void {
    const { persona, logger } = this.deps;
    const subject = REQUEST_SUBJECT;
    // Notify first. A line without a gesture of its own is spoken with the same gesture, so it
    // carries on through the line.
    void this.deps.getAnimator()?.play('notify').catch(() => undefined);
    if (outcome.kind === 'completed') {
      logger.info('task: completed with no text');
      // The status line, the one that says what was done, closes with a celebration.
      persona.say({ kind: 'call', state: 'success', subject }, { gestures: false, closingGesture: 'celebrate' });
      return;
    }
    logger.info('task: failed');
    // The line that gives the reason closes with a shrug (an "oh well", not alarm).
    persona.say(
      { kind: 'call', state: 'failure', subject, error: outcome.reason },
      { gestures: false, closingGesture: 'shrug' },
    );
  }
}
