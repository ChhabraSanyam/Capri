import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CORE_JOINT, JOINT_FLOATS, PINCH } from '../../src/config/constants.js';
import { isPlausibleHand } from '../../src/domain/pointing/hand-plausible.js';
import { PinchDetector, pinchDistance } from '../../src/domain/pointing/pinch.js';
import { FLOATS, isLossMode, talkRig, type PoseMode } from '../fixtures/hand-loss-rig.js';

// Feature: capri-spatial-companion, Property 54: Untracked hands never pinch
// **Validates: Requirements 34.1, 34.2, 34.3, 34.4, 34.5**

const RUNS = { numRuns: 200 };

/** Frames per run: a mode held for a number of frames. */
const runArb = fc.record({
  mode: fc.constantFrom<PoseMode>(
    'visible',
    'visible',
    'pinch',
    'pinch',
    'pinch',
    'lost-false-nan',
    'lost-true-zero',
    'lost-true-nan',
    'lost-true-same',
  ),
  frames: fc.integer({ min: 1, max: 8 }),
});
const sequenceArb = fc.array(runArb, { minLength: 1, maxLength: 24 });

describe('Property 54: Untracked hands never pinch', () => {
  it('through the hand source, tracker, gesture, and voice loop: no pinch while lost, push-to-talk ends on loss, no start without a fresh 2-frame pinch', async () => {
    await fc.assert(
      fc.asyncProperty(sequenceArb, async (runs) => {
        const rig = talkRig();
        const modes: PoseMode[] = [];
        let wasListening = false;
        let normalEnds = 0;
        const check = (mode: PoseMode): void => {
          const k = modes.length - 1;
          const hand = rig.frame.hands.left;
          const lost = isLossMode(mode);
          // 34.1, 34.2: a lost hand (any shape of loss) is untracked and does not pinch.
          if (lost) {
            expect(hand.tracked).toBe(false);
            expect(hand.pinching).toBe(false);
          }
          // 34.5: pinching only on the second consecutive pinch frame onward.
          if (hand.pinching) {
            expect(mode).toBe('pinch');
            expect(modes[k - 1]).toBe('pinch');
          }
          const listening = rig.loop.listening;
          // 34.3: push-to-talk is inactive on the frame tracking is lost (well inside 0.1 s).
          if (lost) expect(listening).toBe(false);
          if (listening && !wasListening) {
            // 34.4, 34.5: a start needs the second frame of a pinch run that began after an open, tracked frame.
            let r = k;
            while (r > 0 && modes[r - 1] === 'pinch') r -= 1;
            expect(mode).toBe('pinch');
            expect(k).toBe(r + 1);
            expect(r).toBeGreaterThan(0);
            expect(modes[r - 1]).toBe('visible');
          }
          if (!listening && wasListening && !lost) normalEnds += 1;
          wasListening = listening;
        };
        for (const run of runs) {
          for (let i = 0; i < run.frames; i += 1) {
            modes.push(run.mode);
            rig.step(run.mode);
            check(run.mode);
          }
        }
        // Release the hand and wait out the trailing time so every normal session ends.
        for (let i = 0; i < 40; i += 1) {
          modes.push('visible');
          rig.step('visible');
          check('visible');
        }
        await rig.settle();
        await rig.settle();
        // A cancelled session never produces a final text, so no command ran from it.
        expect(rig.ui.finals).toHaveLength(normalEnds);
        expect(rig.loop.listening).toBe(false);
      }),
      RUNS,
    );
  });

  it('in the detector, with random joint values: pinching needs a tracked hand with plausible joints and 2 consecutive closed frames', () => {
    const coord = fc.double({ min: -2, max: 2, noNaN: true });
    const bufferArb = fc.oneof(
      // Placeholder shapes a runtime can report for a hand that is gone.
      fc.constant<(number)[]>(new Array<number>(FLOATS).fill(0)),
      fc.constant<(number)[]>(new Array<number>(FLOATS).fill(Number.NaN)),
      fc.tuple(coord, coord, coord).map(([x, y, z]) => Array.from({ length: FLOATS }, (_, i) => [x, y, z][i % JOINT_FLOATS]!)),
      // Random joints, sometimes with one NaN, a zero thumb, or a thumb on the index tip.
      fc
        .tuple(
          fc.array(coord, { minLength: FLOATS, maxLength: FLOATS }),
          fc.constantFrom('none', 'nan', 'same-tip', 'close'),
          fc.integer({ min: 0, max: FLOATS - 1 }),
        )
        .map(([values, kind, at]) => {
          const out = values.slice();
          const idx = CORE_JOINT.indexTip * JOINT_FLOATS;
          const thumb = CORE_JOINT.thumbTip * JOINT_FLOATS;
          if (kind === 'nan') out[at] = Number.NaN;
          if (kind === 'same-tip') for (let c = 0; c < JOINT_FLOATS; c += 1) out[thumb + c] = out[idx + c]!;
          if (kind === 'close') {
            for (let c = 0; c < JOINT_FLOATS; c += 1) out[thumb + c] = out[idx + c]!;
            out[thumb + 1] = out[idx + 1]! - 0.004;
          }
          return out;
        }),
    );
    const frameArb = fc.record({ tracked: fc.boolean(), joints: bufferArb });
    fc.assert(
      fc.property(fc.array(frameArb, { minLength: 1, maxLength: 60 }), (frames) => {
        const detector = new PinchDetector();
        let prevClosed = false;
        for (const frame of frames) {
          const joints = Float32Array.from(frame.joints);
          const usable = frame.tracked && isPlausibleHand(joints);
          const closed = usable && pinchDistance(joints) < PINCH.onBelowM;
          const edge = detector.update(frame.tracked, joints);
          if (!usable) expect(detector.isPinching).toBe(false);
          if (edge === 'start') {
            expect(closed).toBe(true);
            expect(prevClosed).toBe(true);
          }
          prevClosed = closed;
        }
      }),
      RUNS,
    );
  });

  it('a hand with zero, NaN, or identical joints is never plausible, and distinct finite joints are', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -3, max: 3, noNaN: true }),
        fc.double({ min: -3, max: 3, noNaN: true }),
        fc.double({ min: -3, max: 3, noNaN: true }),
        fc.integer({ min: 0, max: FLOATS - 1 }),
        (x, y, z, at) => {
          const same = Float32Array.from({ length: FLOATS }, (_, i) => [x, y, z][i % JOINT_FLOATS]!);
          expect(isPlausibleHand(same)).toBe(false);
          const nan = Float32Array.from({ length: FLOATS }, (_, i) => 0.01 * (i + 1));
          nan[at] = Number.NaN;
          expect(isPlausibleHand(nan)).toBe(false);
          const distinct = Float32Array.from({ length: FLOATS }, (_, i) => 0.01 * (i + 1));
          expect(isPlausibleHand(distinct)).toBe(true);
        },
      ),
      RUNS,
    );
  });
});
