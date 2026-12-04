/**
 * Hold-to-talk gesture (task 13.25, Requirement 15.6): the non-dominant hand's pinch is push-to-talk.
 * It reads `HandState.pinching`, which `PinchTracker` (owned by `PointingWiring`) sets in the
 * `pointing` stage, so run `update` in the `voice` stage after it. No Three.js and no IWSDK, so it
 * runs under Node with a fake frame.
 *
 * A pinch does not start talking when
 * - it was aimed at a panel or the Wrist_Button (a button press, not a talk request). The aim is the
 *   hand's ray from 200 ms before the pinch, the same lookback the pointing wiring uses, because
 *   closing the fingers bends the index finger and drops the ray;
 * - `canTalk` is false: only while a teach step uses the non-dominant pinch ("Is this the spot?"
 *   and the pick lists, `teachUsesOtherPinch`), and while the Wrist_Button shows because the
 *   non-dominant palm faces the user (task 33.8). The teach panel then says that talking waits for the
 *   step to finish. While teach waits for a point or shows "Got it", the pinch talks as usual
 *   (task 32.2). This hold-pinch is the only push-to-talk gesture (Requirement 33.23).
 * The matching release of an ignored pinch is ignored too.
 *
 * Tracking (task 34.1, Requirements 34.1 to 34.5): an untracked hand has no pinch. Losing tracking
 * while the talk pinch is held returns `'cancel'` on that frame. A start needs one tracked frame
 * without a pinch first (the gesture is "armed"), so regaining tracking with the fingers still
 * close does not start talking.
 *
 * Frames without a pinch edge allocate nothing. An edge builds one ray and the panel rectangles.
 */
import { POINTING } from '../config/constants.js';
import type { HandSide } from '../domain/pointing/pinch.js';
import { PointingRay } from '../domain/pointing/ray.js';
import { RayHistory } from '../domain/pointing/ray-history.js';
import { isAimedAtUi, type UiAimTargets } from '../domain/pointing/ui-aim.js';
import type { FrameContext } from './frame-context.js';

export type TalkEdge = 'start' | 'end' | 'cancel' | undefined;

export class TalkGesture {
  private side: HandSide | undefined;
  /** Smoothed aim ray with the point-pose gate off: a pinch is not a pointing pose. */
  private readonly ray = new PointingRay({ requirePointPose: false });
  private readonly history = new RayHistory();
  private wasPinching = false;
  private claimed = false;
  /**
   * False from the start, a reset, or a tracking loss until one tracked frame without a pinch. A
   * start needs it, so a hand that returns with closed fingers does not start talking.
   */
  private armed = false;

  /**
   * Feed one frame. Returns `'start'` on the pinch that begins talking, `'end'` when that same
   * pinch is released, and `'cancel'` when the hand loses tracking while the pinch is held (the
   * caller drops the utterance). `nonDominant` is the hand that talks.
   */
  update(frame: FrameContext, nonDominant: HandSide, canTalk: boolean, getUiAim: () => UiAimTargets): TalkEdge {
    if (!frame.inSession) {
      const held = this.claimed;
      this.reset();
      return held ? 'end' : undefined;
    }
    let edge: TalkEdge = undefined;
    if (this.side !== nonDominant) {
      // The dominant hand setting changed: a pinch held on the old side no longer counts.
      edge = this.claimed ? 'end' : undefined;
      this.reset();
      this.side = nonDominant;
      if (edge !== undefined) return edge;
    }
    const hand = frame.hands[nonDominant];
    this.ray.update(hand.tracked, hand.joints);
    this.history.record(frame.time, this.ray.ray);

    if (!hand.tracked) {
      // Tracking lost (task 34.1, Requirements 34.1, 34.3): no pinch exists, whatever `pinching` says.
      // A talk in progress is cancelled on this frame, and the next start waits for an open hand.
      const held = this.claimed;
      this.claimed = false;
      this.wasPinching = false;
      this.armed = false;
      return held ? 'cancel' : undefined;
    }
    const pinching = hand.pinching;
    if (pinching && !this.wasPinching) {
      // Fingers that are still closed when tracking returns are not a new pinch (Requirement 34.4).
      if (this.armed && canTalk && !this.aimedAtUi(frame.time, getUiAim)) {
        this.claimed = true;
        edge = 'start';
      }
    } else if (!pinching && this.wasPinching && this.claimed) {
      this.claimed = false;
      edge = 'end';
    }
    if (!pinching) this.armed = true;
    this.wasPinching = pinching;
    return edge;
  }

  reset(): void {
    this.ray.reset();
    this.history.clear();
    this.wasPinching = false;
    this.claimed = false;
    this.armed = false;
    this.side = undefined;
  }

  private aimedAtUi(nowS: number, getUiAim: () => UiAimTargets): boolean {
    const aim = this.history.at(nowS - POINTING.confirmLookbackS);
    return aim !== undefined && isAimedAtUi(aim, getUiAim());
  }
}
