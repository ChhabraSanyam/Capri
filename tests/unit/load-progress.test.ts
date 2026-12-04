import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  LOAD_WEIGHTS,
  computeLoadProgress,
  describeLoadScreen,
  loadInputFrom,
  remainingHoldMs,
  type LoadProgressInput,
  type PartLoad,
} from '../../src/domain/load-progress.js';
import type { AvatarLoadSnapshot } from '../../src/domain/loading-view.js';

const MB = 1024 * 1024;
const part = (fraction: number, done = false, failure?: string): PartLoad => ({ fraction, done, failure });
const input = (app: PartLoad, avatar: PartLoad, voiceLibrary: PartLoad): LoadProgressInput => ({ app, avatar, voiceLibrary });
const avatarState = (phase: AvatarLoadSnapshot['phase'], loadedBytes = 0, totalBytes?: number, message?: string): AvatarLoadSnapshot => ({
  phase,
  loadedBytes,
  totalBytes,
  message,
});

describe('computeLoadProgress (task 34.3)', () => {
  it('starts at zero and is not ready', () => {
    const progress = computeLoadProgress(input(part(0), part(0), part(0)));
    expect(progress).toEqual({ fraction: 0, minimumReady: false, failure: undefined });
  });

  it('weights the parts by expected size, so the avatar dominates the bar', () => {
    const sum = LOAD_WEIGHTS.app + LOAD_WEIGHTS.avatar + LOAD_WEIGHTS.voiceLibrary;
    const appOnly = computeLoadProgress(input(part(1, true), part(0), part(0)));
    expect(appOnly.fraction).toBeCloseTo(LOAD_WEIGHTS.app / sum);
    const half = computeLoadProgress(input(part(1, true), part(0.5), part(1, true)));
    expect(half.fraction).toBeCloseTo((LOAD_WEIGHTS.app + LOAD_WEIGHTS.avatar / 2 + LOAD_WEIGHTS.voiceLibrary) / sum);
    expect(LOAD_WEIGHTS.avatar).toBeGreaterThan(LOAD_WEIGHTS.app);
  });

  it('is Minimum_Ready only when the app, the avatar, and the voice library are all done', () => {
    const done = part(1, true);
    expect(computeLoadProgress(input(done, done, done))).toEqual({ fraction: 1, minimumReady: true, failure: undefined });
    expect(computeLoadProgress(input(done, done, part(0.9))).minimumReady).toBe(false);
    expect(computeLoadProgress(input(part(0.9), done, done)).minimumReady).toBe(false);
  });

  it('reports the first failed part and is never ready with a failure', () => {
    const done = part(1, true);
    const progress = computeLoadProgress(input(done, part(0.3, false, 'Model file missing'), part(0, false, 'No index')));
    expect(progress.failure).toEqual({ part: 'avatar', reason: 'Model file missing' });
    expect(progress.minimumReady).toBe(false);
    expect(computeLoadProgress(input(done, done, part(1, true, 'broken'))).minimumReady).toBe(false);
  });

  it('keeps the fraction in 0 to 1 for any input, including NaN and out-of-range values', () => {
    const odd = fc.oneof(fc.double({ min: -5, max: 5 }), fc.constant(Number.NaN), fc.constant(Infinity));
    const arbitraryPart = fc.record({ fraction: odd, done: fc.boolean() });
    fc.assert(
      fc.property(arbitraryPart, arbitraryPart, arbitraryPart, (a, b, c) => {
        const { fraction } = computeLoadProgress(input(a, b, c));
        expect(fraction).toBeGreaterThanOrEqual(0);
        expect(fraction).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('never decreases as the parts only advance', () => {
    const steps = fc.array(fc.tuple(fc.constantFrom('app', 'avatar', 'voiceLibrary'), fc.double({ min: 0, max: 1, noNaN: true })), { maxLength: 30 });
    fc.assert(
      fc.property(steps, (list) => {
        const state: Record<'app' | 'avatar' | 'voiceLibrary', number> = { app: 0, avatar: 0, voiceLibrary: 0 };
        let last = 0;
        for (const [name, fraction] of list) {
          state[name] = Math.max(state[name], fraction);
          const now = computeLoadProgress(input(part(state.app), part(state.avatar), part(state.voiceLibrary))).fraction;
          expect(now).toBeGreaterThanOrEqual(last - 1e-12);
          last = now;
        }
      }),
    );
  });
});

describe('loadInputFrom', () => {
  it('maps the VRM download, the voice lines, and the app flag onto the parts', () => {
    const loading = loadInputFrom(true, avatarState('loading', 5 * MB, 10 * MB), 'loading');
    expect(loading.app.done).toBe(true);
    expect(loading.avatar.fraction).toBeCloseTo(0.5);
    expect(loading.voiceLibrary.done).toBe(false);
    expect(computeLoadProgress(loading).minimumReady).toBe(false);
    const ready = loadInputFrom(true, avatarState('ready'), 'ready');
    expect(computeLoadProgress(ready).minimumReady).toBe(true);
  });

  it('counts an unknown VRM size as zero, and the app as not loaded until it runs', () => {
    expect(loadInputFrom(false, avatarState('loading', 3 * MB), 'loading').avatar.fraction).toBe(0);
    expect(loadInputFrom(false, avatarState('loading'), 'loading').app).toEqual({ fraction: 0, done: false });
  });

  it('turns a failed VRM and an empty voice library into failures with a reason', () => {
    const avatar = computeLoadProgress(loadInputFrom(true, avatarState('failed', 0, undefined, "Couldn't download my model file"), 'ready'));
    expect(avatar.failure).toEqual({ part: 'avatar', reason: "Couldn't download my model file" });
    const voice = computeLoadProgress(loadInputFrom(true, avatarState('ready'), 'missing'));
    expect(voice.failure?.part).toBe('voiceLibrary');
    expect(voice.minimumReady).toBe(false);
  });
});

describe('remainingHoldMs', () => {
  it('holds a fast load up to the minimum and never goes negative', () => {
    expect(remainingHoldMs(100, 600)).toBe(500);
    expect(remainingHoldMs(600, 600)).toBe(0);
    expect(remainingHoldMs(5000, 600)).toBe(0);
    expect(remainingHoldMs(-50, 600)).toBe(600);
    expect(remainingHoldMs(Number.NaN, 600)).toBe(0);
  });
});

describe('describeLoadScreen', () => {
  it('uses in-character copy that follows the progress and ends at ready', () => {
    const at = (fraction: number) => describeLoadScreen({ fraction, minimumReady: false, failure: undefined });
    expect(at(0).title).toBe('Capri is jacking in...');
    expect(at(0.1).line).not.toBe(at(0.9).line);
    expect(at(0.42).percent).toBe('42%');
    const ready = describeLoadScreen({ fraction: 1, minimumReady: true, failure: undefined });
    expect(ready).toMatchObject({ title: 'Capri is ready', percent: '100%', failed: false });
  });

  it('names the failed part and the reason', () => {
    const copy = describeLoadScreen({ fraction: 0.4, minimumReady: false, failure: { part: 'avatar', reason: "Couldn't download my model file." } });
    expect(copy.failed).toBe(true);
    expect(copy.title).toBe('Capri glitched on the way in');
    expect(copy.line).toBe("Could not load her avatar. Couldn't download my model file.");
  });
});
