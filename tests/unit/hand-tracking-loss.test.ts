/**
 * Task 34.1 regression tests: push-to-talk started when the left hand left the view and stayed on
 * until it came back. Root cause: a runtime that reports a pose set for a hand that is gone (all
 * joints zero) was read as `tracked`, the thumb-index distance was 0 m, and the pinch detector
 * pinched. Requirements 34.1 to 34.5.
 */
import { describe, expect, it } from 'vitest';
import { createFrameContext } from '../../src/app/frame-context.js';
import { TalkGesture, type TalkEdge } from '../../src/app/talk-gesture.js';
import { CORE_JOINT, JOINT_FLOATS } from '../../src/config/constants.js';
import { areJointsPlausible, isPlausibleHand } from '../../src/domain/pointing/hand-plausible.js';
import { PinchTracker } from '../../src/domain/pointing/pinch.js';
import { PushToTalk } from '../../src/domain/voice/push-to-talk.js';
import { DT, FLOATS, LOSS_MODES, NO_UI, handRig, joints, talkRig, type PoseMode } from '../fixtures/hand-loss-rig.js';

describe('isPlausibleHand', () => {
  it('accepts distinct finite joints', () => {
    expect(isPlausibleHand(joints(0.08))).toBe(true);
    expect(isPlausibleHand(joints(0.005))).toBe(true);
  });

  it('rejects all-zero joints', () => {
    expect(isPlausibleHand(new Float32Array(FLOATS))).toBe(false);
  });

  it('rejects NaN and infinite coordinates, anywhere in the core joints', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      for (const at of [0, CORE_JOINT.thumbTip * JOINT_FLOATS + 1, FLOATS - 1]) {
        const j = joints(0.08);
        j[at] = bad;
        expect(isPlausibleHand(j)).toBe(false);
      }
    }
    expect(isPlausibleHand(new Float32Array(FLOATS).fill(Number.NaN))).toBe(false);
  });

  it('rejects joints that are all at one point, even away from the origin', () => {
    const j = new Float32Array(FLOATS);
    for (let i = 0; i < FLOATS; i += 1) j[i] = [0.3, 1.1, -0.4][i % JOINT_FLOATS]!;
    expect(isPlausibleHand(j)).toBe(false);
  });

  it('rejects a thumb tip identical to the index tip', () => {
    expect(isPlausibleHand(joints(0))).toBe(false);
  });

  it('rejects a buffer that is missing joints', () => {
    expect(isPlausibleHand(joints(0.08).subarray(0, FLOATS - JOINT_FLOATS))).toBe(false);
    expect(areJointsPlausible(new Float32Array(0), 25)).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// The hand source: a runtime that reports poses for a hand that is gone
// ---------------------------------------------------------------------------------------------

describe('hand source with a runtime that keeps reporting a vanished hand', () => {
  it('reads a visible hand as tracked, and every kind of loss as untracked', () => {
    const { state, source } = handRig();
    const ctx = createFrameContext();
    source.read(ctx);
    expect(ctx.hands.left.tracked).toBe(true);
    for (const mode of LOSS_MODES) {
      state.mode = mode;
      source.read(ctx);
      expect(ctx.hands.left.tracked, mode).toBe(false);
      expect(ctx.hands.left.pinching, mode).toBe(false);
      state.mode = 'visible';
      source.read(ctx);
      expect(ctx.hands.left.tracked, `${mode} then back`).toBe(true);
    }
  });

  it('the left-hand-disappears sequence from the bug never starts push-to-talk', () => {
    for (const lossMode of LOSS_MODES) {
      const { state, source } = handRig();
      const ctx = createFrameContext();
      ctx.inSession = true;
      ctx.dt = DT;
      const tracker = new PinchTracker();
      const gesture = new TalkGesture();
      const ptt = new PushToTalk();
      const edges: TalkEdge[] = [];
      const run = (mode: PoseMode, frames: number): void => {
        state.mode = mode;
        for (let i = 0; i < frames; i += 1) {
          ctx.time += DT;
          source.read(ctx);
          tracker.update(ctx.hands);
          const edge = gesture.update(ctx, 'left', true, NO_UI);
          if (edge !== undefined) edges.push(edge);
          if (edge === 'start') ptt.pinchStart(ctx.time);
          expect(ptt.active, `${lossMode} frame ${i} of ${mode}`).toBe(false);
        }
      };
      run('visible', 10); // open left hand in view
      run(lossMode, 30); // the hand leaves the view
      run('visible', 10); // and comes back, open
      expect(edges, lossMode).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The talk gesture
// ---------------------------------------------------------------------------------------------

describe('hand source, held pinch, then the hand vanishes', () => {
  it('cancels the talk on the first lost frame for every kind of loss, and does not restart on return', () => {
    for (const lossMode of LOSS_MODES) {
      const { state, source } = handRig();
      const ctx = createFrameContext();
      ctx.inSession = true;
      ctx.dt = DT;
      const tracker = new PinchTracker();
      const gesture = new TalkGesture();
      const edges: TalkEdge[] = [];
      const run = (mode: PoseMode, frames: number): void => {
        state.mode = mode;
        for (let i = 0; i < frames; i += 1) {
          ctx.time += DT;
          source.read(ctx);
          tracker.update(ctx.hands);
          const edge = gesture.update(ctx, 'left', true, NO_UI);
          if (edge !== undefined) edges.push(edge);
        }
      };
      run('visible', 5);
      run('pinch', 6);
      expect(edges, lossMode).toEqual(['start']);
      run(lossMode, 1);
      expect(edges, lossMode).toEqual(['start', 'cancel']);
      run(lossMode, 30);
      run('pinch', 30); // back in view with the fingers still closed
      expect(edges, lossMode).toEqual(['start', 'cancel']);
      run('visible', 3);
      run('pinch', 3);
      expect(edges, lossMode).toEqual(['start', 'cancel', 'start']);
    }
  });
});

describe('TalkGesture with tracking loss', () => {
  function rig() {
    const frame = createFrameContext();
    frame.inSession = true;
    frame.dt = DT;
    const gesture = new TalkGesture();
    const edges: string[] = [];
    return {
      edges,
      /** Feed `n` frames with the hand tracked or not and pinching or not. */
      run(n: number, tracked: boolean, pinching: boolean): void {
        for (let i = 0; i < n; i += 1) {
          frame.time += DT;
          frame.hands.left.tracked = tracked;
          frame.hands.left.pinching = pinching;
          const edge = gesture.update(frame, 'left', true, NO_UI);
          if (edge !== undefined) edges.push(edge);
        }
      },
    };
  }

  it('cancels a held talk pinch on the first untracked frame', () => {
    const r = rig();
    r.run(3, true, false);
    r.run(5, true, true);
    r.run(1, false, false);
    expect(r.edges).toEqual(['start', 'cancel']);
    r.run(30, false, false);
    expect(r.edges).toEqual(['start', 'cancel']);
  });

  it('treats a stale pinching flag on an untracked hand as no pinch', () => {
    const r = rig();
    r.run(3, true, false);
    r.run(30, false, true);
    expect(r.edges).toEqual([]);
  });

  it('does not start when tracking returns with the fingers still closed, until a new pinch', () => {
    const r = rig();
    r.run(3, true, false);
    r.run(5, true, true);
    r.run(2, false, false);
    r.run(20, true, true); // back in view, still pinching
    expect(r.edges).toEqual(['start', 'cancel']);
    r.run(2, true, false); // opens
    r.run(4, true, true); // a new pinch
    expect(r.edges).toEqual(['start', 'cancel', 'start']);
    r.run(2, true, false);
    expect(r.edges).toEqual(['start', 'cancel', 'start', 'end']);
  });

  it('does not start from a hand that is first seen already pinching', () => {
    const r = rig();
    r.run(20, true, true);
    expect(r.edges).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// The voice loop, fed by the real hand source and pinch tracker
// ---------------------------------------------------------------------------------------------

describe('VoiceLoop with tracking loss (Requirements 34.1, 34.3, 34.4)', () => {
  it('ends push-to-talk on the frame the held-pinch hand is lost, releases the microphone and runs no command', async () => {
    for (const lossMode of LOSS_MODES) {
      const r = talkRig();
      r.step('visible', 3);
      r.step('pinch', 5);
      expect(r.loop.listening, lossMode).toBe(true);
      expect(r.counts.starts).toBe(1);
      const stopsBefore = r.counts.stops;

      r.step(lossMode);
      expect(r.loop.listening, lossMode).toBe(false);
      expect(r.ui.listening, lossMode).toEqual([true, false]);
      expect(r.counts.stops, lossMode).toBe(stopsBefore + 1);

      r.step(lossMode, 120);
      await r.settle();
      expect(r.loop.lastProcessed, lossMode).toBeUndefined();
      expect(r.ui.finals, lossMode).toEqual([]);
      expect(r.counts.said, lossMode).toBe(0);
      expect(r.counts.stops, lossMode).toBe(stopsBefore + 1);
    }
  });

  it('ends push-to-talk when the hand is lost during the trailing 400 ms after the release', async () => {
    const r = talkRig();
    r.step('visible', 3);
    r.step('pinch', 5);
    r.step('visible', 3); // released, microphone still open for the trailing time
    expect(r.loop.listening).toBe(true);
    r.step('lost-true-zero');
    expect(r.loop.listening).toBe(false);
    r.step('lost-true-zero', 120);
    await r.settle();
    expect(r.loop.lastProcessed).toBeUndefined();
    expect(r.counts.said).toBe(0);
  });

  it('still runs the command of a push-to-talk that ended by release with the hand in view', async () => {
    const r = talkRig();
    r.step('visible', 3);
    r.step('pinch', 5);
    r.step('visible', 40);
    await r.settle();
    expect(r.loop.listening).toBe(false);
    expect(r.ui.finals).toEqual(['turn off that']);
  });

  it('stays inactive while the hand is away, and when it is lost while open', () => {
    for (const lossMode of LOSS_MODES) {
      const r = talkRig();
      r.step('visible', 5);
      r.step(lossMode, 60);
      expect(r.loop.listening, lossMode).toBe(false);
      expect(r.counts.starts, lossMode).toBe(0);
    }
  });

  it('does not start when tracking returns with the fingers still close, only on a new pinch', () => {
    const r = talkRig();
    r.step('visible', 3);
    r.step('pinch', 5);
    r.step('lost-true-zero', 2);
    r.step('pinch', 30);
    expect(r.loop.listening).toBe(false);
    expect(r.counts.starts).toBe(1);
    r.step('visible', 2);
    r.step('pinch', 3);
    expect(r.loop.listening).toBe(true);
    expect(r.counts.starts).toBe(2);
  });
});
