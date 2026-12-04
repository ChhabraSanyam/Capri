import { describe, expect, it } from 'vitest';
import { createFrameContext } from '../../src/app/frame-context.js';
import { CORE_JOINT, JOINT_FLOATS, PINCH, TRACKED_JOINT_COUNT } from '../../src/config/constants.js';
import {
  PinchDetector,
  PinchTracker,
  pinchDistance,
  type HandSide,
  type PinchEventType,
} from '../../src/domain/pointing/pinch.js';

const FLOATS = TRACKED_JOINT_COUNT * JOINT_FLOATS;

/** A joint buffer for a plausible hand: each joint at its own point, so only the gap matters. */
function newJoints(): Float32Array {
  const joints = new Float32Array(FLOATS);
  for (let i = 0; i < FLOATS; i += 1) joints[i] = 0.01 * (i + 1);
  return joints;
}

/** Put the thumb tip `gap` metres below the index tip. */
function setGap(joints: Float32Array, gap: number): void {
  const idx = CORE_JOINT.indexTip * JOINT_FLOATS;
  const thumb = CORE_JOINT.thumbTip * JOINT_FLOATS;
  joints[idx] = 0.2;
  joints[idx + 1] = 1;
  joints[idx + 2] = -0.3;
  joints[thumb] = 0.2;
  joints[thumb + 1] = 1 - gap;
  joints[thumb + 2] = -0.3;
}

describe('PinchDetector', () => {
  it('uses the shared thresholds: 20 mm on, 35 mm off, 2 tracked frames', () => {
    expect(PINCH.onBelowM).toBe(0.02);
    expect(PINCH.offAboveM).toBe(0.035);
    expect(PINCH.minTrackedFrames).toBe(2);
  });

  it('measures thumb tip to index tip', () => {
    const joints = newJoints();
    setGap(joints, 0.05);
    expect(pinchDistance(joints)).toBeCloseTo(0.05);
  });

  it('starts below the on threshold, holds between the thresholds, ends above the off threshold', () => {
    const joints = newJoints();
    const d = new PinchDetector();
    const at = (gap: number) => {
      setGap(joints, gap);
      return d.update(true, joints);
    };
    expect(at(0.05)).toBeUndefined();
    expect(at(0.025)).toBeUndefined(); // between the thresholds, not pinched yet
    expect(at(0.019)).toBeUndefined(); // first closed frame
    expect(at(0.019)).toBe('start'); // second closed frame (Requirement 34.5)
    expect(at(0.03)).toBeUndefined(); // between the thresholds, stays pinched
    expect(d.isPinching).toBe(true);
    expect(at(0.036)).toBe('end');
    expect(at(0.03)).toBeUndefined();
    expect(at(0.01)).toBeUndefined();
    expect(at(0.01)).toBe('start');
    expect(d.update(false, joints)).toBe('end'); // tracking lost ends the pinch
    expect(d.update(false, joints)).toBeUndefined();
  });

  it('needs the fingers below the on threshold on 2 consecutive frames', () => {
    const joints = newJoints();
    const d = new PinchDetector();
    const at = (gap: number) => {
      setGap(joints, gap);
      return d.update(true, joints);
    };
    at(0.08);
    expect(at(0.01)).toBeUndefined();
    expect(at(0.03)).toBeUndefined(); // a flicker above the on threshold restarts the count
    expect(at(0.01)).toBeUndefined();
    expect(at(0.01)).toBe('start');
  });

  it('never pinches while untracked, whatever the joints say', () => {
    const joints = newJoints();
    setGap(joints, 0.001);
    const d = new PinchDetector();
    for (let i = 0; i < 10; i += 1) expect(d.update(false, joints)).toBeUndefined();
    expect(d.isPinching).toBe(false);
  });

  it('does not pinch on a missing joint (NaN)', () => {
    const joints = new Float32Array(FLOATS).fill(NaN);
    const d = new PinchDetector();
    for (let i = 0; i < 5; i += 1) expect(d.update(true, joints)).toBeUndefined();
    expect(d.isPinching).toBe(false);
  });

  it('does not pinch on all-zero joints, and a held pinch ends when the joints turn to zeros', () => {
    const d = new PinchDetector();
    const zeros = new Float32Array(FLOATS);
    for (let i = 0; i < 5; i += 1) expect(d.update(true, zeros)).toBeUndefined();
    expect(d.isPinching).toBe(false);

    const joints = newJoints();
    setGap(joints, 0.08);
    d.update(true, joints);
    setGap(joints, 0.005);
    d.update(true, joints);
    expect(d.update(true, joints)).toBe('start');
    expect(d.update(true, zeros)).toBe('end');
    expect(d.isPinching).toBe(false);
  });

  it('does not pinch when every joint is at one point', () => {
    const d = new PinchDetector();
    const joints = new Float32Array(FLOATS);
    for (let i = 0; i < FLOATS; i += 1) joints[i] = [0.3, 1.1, -0.4][i % JOINT_FLOATS]!;
    for (let i = 0; i < 5; i += 1) expect(d.update(true, joints)).toBeUndefined();
    expect(d.isPinching).toBe(false);
  });

  it('does not pinch when the thumb tip and index tip are the same point', () => {
    const d = new PinchDetector();
    const joints = newJoints();
    setGap(joints, 0);
    for (let i = 0; i < 5; i += 1) expect(d.update(true, joints)).toBeUndefined();
    expect(d.isPinching).toBe(false);
  });

  it('does not start a pinch when tracking returns with the fingers still close', () => {
    const joints = newJoints();
    const d = new PinchDetector();
    const at = (tracked: boolean, gap: number) => {
      setGap(joints, gap);
      return d.update(tracked, joints);
    };
    at(true, 0.08);
    at(true, 0.01);
    expect(at(true, 0.01)).toBe('start');
    expect(at(false, 0.01)).toBe('end');
    for (let i = 0; i < 5; i += 1) expect(at(true, 0.01)).toBeUndefined();
    expect(d.isPinching).toBe(false);
    // The fingers part, then close again: that is a new pinch.
    expect(at(true, 0.08)).toBeUndefined();
    expect(at(true, 0.01)).toBeUndefined();
    expect(at(true, 0.01)).toBe('start');
  });

  it('does not start a pinch on a hand that first appears with the fingers closed', () => {
    const joints = newJoints();
    setGap(joints, 0.01);
    const d = new PinchDetector();
    for (let i = 0; i < 5; i += 1) expect(d.update(true, joints)).toBeUndefined();
    expect(d.isPinching).toBe(false);
  });
});

describe('PinchTracker', () => {
  it('emits per-hand pinchStart and pinchEnd and keeps HandState.pinching current', () => {
    const frame = createFrameContext();
    frame.hands.left.joints.set(newJoints());
    frame.hands.right.joints.set(newJoints());
    const tracker = new PinchTracker();
    const events: Array<[PinchEventType, HandSide]> = [];
    const unsubscribe = tracker.subscribe((type, hand) => events.push([type, hand]));
    const feed = (left: number, right: number): void => {
      frame.hands.left.tracked = true;
      frame.hands.right.tracked = true;
      setGap(frame.hands.left.joints, left);
      setGap(frame.hands.right.joints, right);
      tracker.update(frame.hands);
    };
    feed(0.08, 0.08);
    feed(0.08, 0.01);
    expect(events).toEqual([]);
    feed(0.08, 0.01);
    expect(events).toEqual([['pinchStart', 'right']]);
    expect(frame.hands.right.pinching).toBe(true);
    expect(frame.hands.left.pinching).toBe(false);
    expect(tracker.edge('right')).toBe('start');
    feed(0.01, 0.01);
    feed(0.01, 0.01);
    expect(events).toEqual([
      ['pinchStart', 'right'],
      ['pinchStart', 'left'],
    ]);
    expect(tracker.edge('right')).toBeUndefined();
    feed(0.08, 0.01);
    expect(events[2]).toEqual(['pinchEnd', 'left']);
    expect(tracker.isPinching('left')).toBe(false);
    unsubscribe();
    feed(0.08, 0.08);
    expect(events).toHaveLength(3);
    expect(frame.hands.right.pinching).toBe(false);
  });

  it('ends a pinch when a hand loses tracking and reset clears state without events', () => {
    const frame = createFrameContext();
    frame.hands.right.joints.set(newJoints());
    const tracker = new PinchTracker();
    const events: string[] = [];
    tracker.subscribe((type, hand) => events.push(`${type}:${hand}`));
    frame.hands.right.tracked = true;
    setGap(frame.hands.right.joints, 0.08);
    tracker.update(frame.hands);
    setGap(frame.hands.right.joints, 0.01);
    tracker.update(frame.hands);
    tracker.update(frame.hands);
    frame.hands.right.tracked = false;
    tracker.update(frame.hands);
    expect(events).toEqual(['pinchStart:right', 'pinchEnd:right']);
    expect(frame.hands.right.pinching).toBe(false);
    frame.hands.right.tracked = true;
    tracker.update(frame.hands);
    tracker.reset();
    expect(tracker.isPinching('right')).toBe(false);
    expect(events).toHaveLength(2);
  });

  it('reports not pinching for an untracked hand even when pinching was left true', () => {
    const frame = createFrameContext();
    const tracker = new PinchTracker();
    frame.hands.left.pinching = true;
    frame.hands.left.tracked = false;
    tracker.update(frame.hands);
    expect(frame.hands.left.pinching).toBe(false);
  });
});
