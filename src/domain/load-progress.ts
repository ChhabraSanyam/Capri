/**
 * Loading_Screen progress model (task 34.3, Requirements 34.17 to 34.20). Pure: no DOM, no timers, no
 * storage. It turns the load state of the three things Capri needs before Enter AR into one number,
 * one ready flag, one failure, and the in-character words for the screen.
 *
 * - Parts: the application code (`app`), the Avatar model (`avatar`, the VRM, about 11 MB), and the
 *   Voice_Library index (`voiceLibrary`). The Vosk voice model is not a part: it has its own status
 *   tile and never gates anything (Requirement 34.19).
 * - Weights follow the expected download size, so the bar tracks bytes and not a count of parts.
 * - `minimumReady` is true when all three parts are done and none failed.
 * - `failure` names the first failed part and the reason, in the order app, avatar, voice library.
 * - `remainingHoldMs` keeps the screen up for a minimum time, so a warm-cache load does not flash by
 *   unseen.
 */
import type { AvatarLoadSnapshot, VoiceLinesPhase } from './loading-view.js';

export type LoadPart = 'app' | 'avatar' | 'voiceLibrary';

/** Load state of one part. `fraction` is 0 to 1. A failed part carries the reason. */
export interface PartLoad {
  readonly fraction: number;
  readonly done: boolean;
  readonly failure?: string | undefined;
}

export type LoadProgressInput = Readonly<Record<LoadPart, PartLoad>>;

/** Expected download size of each part in megabytes. Only the ratios matter. */
export const LOAD_WEIGHTS: Readonly<Record<LoadPart, number>> = { app: 3.5, avatar: 11, voiceLibrary: 0.5 };

const PART_ORDER: readonly LoadPart[] = ['app', 'avatar', 'voiceLibrary'];

export interface LoadFailure {
  readonly part: LoadPart;
  readonly reason: string;
}

export interface LoadProgress {
  /** Combined loaded fraction, 0 to 1. Never decreases when the inputs only advance. */
  readonly fraction: number;
  /** All three parts are done and none failed. */
  readonly minimumReady: boolean;
  /** The first failed part, or undefined. */
  readonly failure: LoadFailure | undefined;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(value, 0), 1);
}

/**
 * A part's effective fraction. A done part counts as complete whatever its reported fraction. A part
 * that is not done stops at 99%: the last bytes arrive before the file is parsed, and the bar must not
 * read 100% while Enter AR is still disabled.
 */
function effectiveFraction(part: PartLoad): number {
  return part.done ? 1 : Math.min(clamp01(part.fraction), NOT_DONE_CAP);
}

const NOT_DONE_CAP = 0.99;

export function computeLoadProgress(input: LoadProgressInput): LoadProgress {
  let weighted = 0;
  let total = 0;
  let failure: LoadFailure | undefined;
  let allDone = true;
  for (const name of PART_ORDER) {
    const part = input[name];
    const weight = LOAD_WEIGHTS[name];
    weighted += weight * effectiveFraction(part);
    total += weight;
    if (part.failure !== undefined && failure === undefined) failure = { part: name, reason: part.failure };
    if (!part.done) allDone = false;
  }
  return {
    fraction: total > 0 ? clamp01(weighted / total) : 0,
    minimumReady: allDone && failure === undefined,
    failure,
  };
}

/** The avatar's downloaded fraction, or 0 while its size is not known. */
function avatarFraction(avatar: AvatarLoadSnapshot): number {
  if (avatar.phase === 'ready') return 1;
  if (avatar.totalBytes === undefined || !(avatar.totalBytes > 0)) return 0;
  return clamp01(avatar.loadedBytes / avatar.totalBytes);
}

/**
 * The part states for the Loading_Screen. `appLoaded` is true once the application code is running,
 * which is the only moment the page can know it (the code that reports it is the code being loaded).
 * A VRM that failed, or a Voice_Library that loaded empty, is a failure with a plain reason.
 */
export function loadInputFrom(appLoaded: boolean, avatar: AvatarLoadSnapshot, voiceLines: VoiceLinesPhase): LoadProgressInput {
  const avatarFailed = avatar.phase === 'failed';
  return {
    app: { fraction: appLoaded ? 1 : 0, done: appLoaded },
    avatar: {
      fraction: avatarFraction(avatar),
      done: avatar.phase === 'ready',
      failure: avatarFailed ? (avatar.message ?? 'Her model file did not load.') : undefined,
    },
    voiceLibrary: {
      fraction: voiceLines === 'ready' ? 1 : 0,
      done: voiceLines === 'ready',
      failure: voiceLines === 'missing' ? 'Her voice lines did not load.' : undefined,
    },
  };
}

/** Milliseconds the screen must still stay up. `elapsedMs` is the time since it first painted. */
export function remainingHoldMs(elapsedMs: number, minimumShowMs: number): number {
  if (!Number.isFinite(elapsedMs) || !Number.isFinite(minimumShowMs)) return 0;
  return Math.max(0, minimumShowMs - Math.max(0, elapsedMs));
}

/** What the screen says. */
export interface LoadScreenCopy {
  readonly title: string;
  /** One in-character line under the title. */
  readonly line: string;
  /** Whole-number percent text, for example "42%". */
  readonly percent: string;
  readonly failed: boolean;
}

const PART_NAMES: Readonly<Record<LoadPart, string>> = {
  app: 'the app',
  avatar: 'her avatar',
  voiceLibrary: 'her voice',
};

/** Lines by progress band, in the Persona's playful hacker voice. Kept short and plain. */
const LINES: readonly { readonly upTo: number; readonly line: string }[] = [
  { upTo: 0.2, line: 'Warming up the uplink.' },
  { upTo: 0.5, line: 'Pulling her avatar through the wire.' },
  { upTo: 0.85, line: 'Almost through the firewall.' },
  { upTo: 1, line: 'Last bytes. Straightening her hair.' },
];

export const READY_LINE = 'She is in. Starting up.';

export function describeLoadScreen(progress: LoadProgress): LoadScreenCopy {
  const percent = `${Math.round(progress.fraction * 100)}%`;
  if (progress.failure !== undefined) {
    const said = progress.failure.reason.replace(/[.\s]+$/u, '');
    return {
      title: 'Capri glitched on the way in',
      line: `Could not load ${PART_NAMES[progress.failure.part]}. ${said}.`,
      percent,
      failed: true,
    };
  }
  if (progress.minimumReady) return { title: 'Capri is ready', line: READY_LINE, percent: '100%', failed: false };
  const band = LINES.find((entry) => progress.fraction <= entry.upTo) ?? LINES[LINES.length - 1]!;
  return { title: 'Capri is jacking in...', line: band.line, percent, failed: false };
}
