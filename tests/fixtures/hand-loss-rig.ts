/**
 * Shared rigs for the task 34.1 tests (unit and property): a left hand source whose `fillPoses`
 * answer follows a mode, and a `VoiceLoop` with the microphone and panels reduced to counters.
 * The loop, the gesture, the pinch tracker, and the hand source are the real ones.
 */
import { createManualClock } from '../../src/app/clock.js';
import { createEventBus } from '../../src/app/events.js';
import { createFrameContext, type FrameContext } from '../../src/app/frame-context.js';
import { createLogger } from '../../src/app/logger.js';
import { VoiceLoop, type SttPort, type VoiceUiPort } from '../../src/app/voice-loop.js';
import { CORE_JOINT, JOINT_FLOATS, TRACKED_JOINT_COUNT } from '../../src/config/constants.js';
import { PlaceBook } from '../../src/domain/actions/places.js';
import { TimerService } from '../../src/domain/actions/timers.js';
import { DeviceRegistry } from '../../src/domain/devices/registry.js';
import { PinchTracker } from '../../src/domain/pointing/pinch.js';
import { HAND_JOINT_NAMES, createXrHandSource, type HandSource } from '../../src/xr/hands.js';

export const FLOATS = TRACKED_JOINT_COUNT * JOINT_FLOATS;
export const DT = 1 / 60;
export const NO_UI = () => ({ panels: [], buttonCenter: undefined });

/** Distinct, finite core joints with the thumb tip `gap` metres below the index tip. */
export function joints(gap: number): Float32Array {
  const out = new Float32Array(FLOATS);
  for (let i = 0; i < FLOATS; i += 1) out[i] = 0.01 * (i + 1);
  out.set([0.2, 1, -0.3], CORE_JOINT.indexTip * JOINT_FLOATS);
  out.set([0.2, 1 - gap, -0.3], CORE_JOINT.thumbTip * JOINT_FLOATS);
  return out;
}

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/**
 * What the runtime reports for the left hand:
 * - `visible`: an open hand (thumb tip 9 cm from the index tip). `pinch`: thumb 4 mm from the index tip.
 * - `lost-false-nan`: `fillPoses` returns false with NaN poses (the WebXR spec behaviour, and IWER).
 * - `lost-true-zero`, `lost-true-nan`, `lost-true-same`: `fillPoses` returns true for a hand that is
 *   gone, with every pose zero, NaN, or at one point. The first one reproduces the task 34.1 bug.
 */
export type PoseMode = 'visible' | 'pinch' | 'lost-false-nan' | 'lost-true-zero' | 'lost-true-nan' | 'lost-true-same';

export const LOSS_MODES: readonly PoseMode[] = ['lost-false-nan', 'lost-true-zero', 'lost-true-nan', 'lost-true-same'];

export function isLossMode(mode: PoseMode): boolean {
  return mode !== 'visible' && mode !== 'pinch';
}

export function handRig(): { state: { mode: PoseMode }; source: HandSource } {
  const state: { mode: PoseMode } = { mode: 'visible' };
  const spaces = HAND_JOINT_NAMES.map((name) => ({ name }) as unknown as XRJointSpace);
  const hand = { get: (name: XRHandJoint) => spaces[HAND_JOINT_NAMES.indexOf(name)], size: 25 } as unknown as XRHand;
  const input = { handedness: 'left', hand } as unknown as XRInputSource;
  const xrFrame = {
    fillPoses: (_spaces: Iterable<XRSpace>, _base: XRSpace, out: Float32Array): boolean => {
      for (let i = 0; i < HAND_JOINT_NAMES.length; i += 1) {
        const m = IDENTITY.slice();
        // Joint i sits at x = 0.01 i. The thumb tip (joint 4) is 9 cm from the index tip (joint 9), or 4 mm when pinching.
        m[12] = 0.01 * i + (i === 4 ? (state.mode === 'pinch' ? 0.046 : 0.14) : 0);
        m[13] = 1.1;
        m[14] = -0.4;
        if (state.mode === 'lost-true-zero') m.fill(0);
        if (state.mode === 'lost-true-nan' || state.mode === 'lost-false-nan') m.fill(Number.NaN);
        if (state.mode === 'lost-true-same') {
          m[12] = 0;
          m[13] = 1.1;
          m[14] = -0.4;
        }
        out.set(m, i * 16);
      }
      return state.mode !== 'lost-false-nan';
    },
  } as unknown as XRFrame;
  const source = createXrHandSource({
    getSession: () => ({ inputSources: [input] }) as unknown as XRSession,
    getFrame: () => xrFrame,
    getReferenceSpace: () => ({}) as XRReferenceSpace,
    getRigMatrix: () => IDENTITY,
  });
  return { state, source };
}

type VoiceLoopDepsOf = ConstructorParameters<typeof VoiceLoop>[0];

/**
 * A voice loop (dominant hand right, so the left hand talks) fed from a real hand source and pinch
 * tracker. `step` runs one frame: read the hand, track pinches, run the voice stage.
 */
export function talkRig() {
  const clock = createManualClock(0);
  const events = createEventBus<import('../../src/app/events.js').AppEvents>(createLogger('test'));
  const counts = { starts: 0, stops: 0, said: 0 };
  const ui = { listening: [] as boolean[], finals: [] as string[], partials: [] as string[] };
  const stt: SttPort = {
    state: 'ready',
    start: () => {
      counts.starts += 1;
      return Promise.resolve();
    },
    stop: () => {
      counts.stops += 1;
      return Promise.resolve('turn off that');
    },
    onPartial: () => () => undefined,
    onFailure: () => () => undefined,
    setGrammar: () => undefined,
  };
  const uiPort: VoiceUiPort = {
    setListening: (l) => void ui.listening.push(l),
    showPartial: (t) => void ui.partials.push(t),
    showFinal: (t) => void ui.finals.push(t),
    setFailure: () => undefined,
  };
  // The persona is only reached when a command runs.
  const persona = {
    say: () => void (counts.said += 1),
    noteAction: () => void (counts.said += 1),
    situation: () => void (counts.said += 1),
    relay: () => void (counts.said += 1),
  };
  const loop = new VoiceLoop({
    events,
    clock,
    logger: createLogger('test'),
    stt,
    ui: uiPort,
    registry: new DeviceRegistry({ events }),
    places: new PlaceBook(),
    pointing: { pointed: undefined, selected: undefined, deictic: undefined, confirmPointed: () => undefined },
    persona: persona as unknown as VoiceLoopDepsOf['persona'],
    abilities: {
      navigate: () => ({ status: 'started' }),
      lookAt: () => ({ status: 'done' }),
      pointAt: () => ({ status: 'done' }),
      lookAtUser: () => ({ status: 'done' }),
    },
    runner: {} as VoiceLoopDepsOf['runner'],
    timers: new TimerService(clock),
    getAnimator: () => undefined,
    getSurfaces: () => [],
    getHead: () => undefined,
    getGazeRay: () => undefined,
    getUiAim: NO_UI,
    canTalk: () => true,
    getDominant: () => 'right',
  });
  const { state, source } = handRig();
  const tracker = new PinchTracker();
  const frame: FrameContext = createFrameContext();
  frame.inSession = true;
  frame.dt = DT;
  return {
    loop,
    counts,
    ui,
    frame,
    /** One frame with the runtime reporting `mode` for the left hand. */
    step(mode: PoseMode, frames = 1): void {
      state.mode = mode;
      for (let i = 0; i < frames; i += 1) {
        frame.time += DT;
        source.read(frame);
        tracker.update(frame.hands);
        loop.update(frame);
      }
    },
    settle: () => new Promise<void>((resolve) => setTimeout(resolve, 0)),
  };
}
