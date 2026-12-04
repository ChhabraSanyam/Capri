/**
 * Loading_Screen (task 34.3, Requirements 34.17 to 34.21). The full-page `#load-screen` in
 * `index.html` is part of the first HTML, so it paints before any script runs, with a CSS-only
 * progress animation and a "taking longer than usual" Reload link that needs no script either. This
 * module takes it over once the application code runs: the bar shows the combined fraction of the
 * application, the Avatar model, and the Voice_Library (`domain/load-progress.ts`), the copy follows
 * it, and at Minimum_Ready the screen fades out and `ready` resolves, which enables Enter AR. The
 * Vosk model is never part of it.
 *
 * - A fast load is held for a minimum time (default 600 ms from first paint), so a warm cache still
 *   shows the screen instead of a flash.
 * - A failed part shows the reason, Retry (reloads the page), and Continue anyway, which dismisses the
 *   screen so Enter AR stays reachable. A failed start of the app itself has Retry only.
 * - The in-session loading card (`ui/loading.ts`) is separate and stays until Capri appears.
 */
import type { LoadingSnapshot } from '../../app/loading-status.js';
import {
  computeLoadProgress,
  describeLoadScreen,
  loadInputFrom,
  remainingHoldMs,
  type LoadProgress,
} from '../../domain/load-progress.js';

export interface LoadScreenElements {
  readonly root: HTMLElement;
  readonly title: HTMLElement;
  readonly line: HTMLElement;
  /** The element with `role="progressbar"`. */
  readonly bar: HTMLElement;
  readonly fill: HTMLElement;
  readonly percent: HTMLElement;
  /** Holds Retry and Continue anyway. Hidden unless a part failed. */
  readonly actions: HTMLElement;
  readonly retry: HTMLButtonElement;
  readonly continueButton: HTMLButtonElement;
}

export interface LoadingStatusLike {
  readonly value: LoadingSnapshot;
  subscribe(listener: (snapshot: LoadingSnapshot) => void): () => void;
}

export interface LoadScreenOptions {
  readonly elements: LoadScreenElements;
  readonly status: LoadingStatusLike;
  /** The page content under the screen. Made inert while the screen is up. */
  readonly content?: HTMLElement | undefined;
  /** Minimum time the screen stays up, from first paint. Default 600 ms. */
  readonly minimumShowMs?: number;
  /** Fade length. Keep in step with the CSS transition. Default 400 ms, within the 0.5 s limit. */
  readonly fadeMs?: number;
  /** Milliseconds on the page clock. Defaults to `performance.now()`. */
  readonly now?: () => number;
  /** When the screen first painted, on the same clock as `now`. Defaults to the first paint entry or 0. */
  readonly shownAtMs?: number;
  /** Reload the page. Defaults to `location.reload()`. */
  readonly reload?: () => void;
}

export interface LoadScreen {
  /** Resolves at Minimum_Ready, or when the user continues past a failure. Never rejects. */
  readonly ready: Promise<void>;
  /** Show a failure of the app itself (it could not start). Offers Retry only. */
  fail(reason: string): void;
  dispose(): void;
}

export const MINIMUM_SHOW_MS = 600;
export const FADE_MS = 400;

function requireElement<T extends HTMLElement>(doc: Document, id: string): T {
  const element = doc.getElementById(id);
  if (element === null) throw new Error(`index.html is missing #${id}`);
  return element as T;
}

/** The `#load-screen` elements from `index.html`. */
export function findLoadScreenElements(doc: Document = document): LoadScreenElements {
  return {
    root: requireElement(doc, 'load-screen'),
    title: requireElement(doc, 'load-title'),
    line: requireElement(doc, 'load-line'),
    bar: requireElement(doc, 'load-bar'),
    fill: requireElement(doc, 'load-fill'),
    percent: requireElement(doc, 'load-percent'),
    actions: requireElement(doc, 'load-actions'),
    retry: requireElement<HTMLButtonElement>(doc, 'load-retry'),
    continueButton: requireElement<HTMLButtonElement>(doc, 'load-continue'),
  };
}

function firstPaintMs(): number {
  try {
    const entry = performance.getEntriesByType('paint').find((e) => e.name === 'first-contentful-paint');
    return entry?.startTime ?? 0;
  } catch {
    return 0;
  }
}

export function mountLoadScreen(options: LoadScreenOptions): LoadScreen {
  const el = options.elements;
  const minimumShowMs = options.minimumShowMs ?? MINIMUM_SHOW_MS;
  const fadeMs = options.fadeMs ?? FADE_MS;
  const now = options.now ?? (() => performance.now());
  const shownAtMs = options.shownAtMs ?? firstPaintMs();
  const reload = options.reload ?? (() => window.location.reload());

  let resolveReady: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    resolveReady = resolve;
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  let finished = false;
  let shownFraction = 0;
  let appFailure: string | undefined;

  // Hand the bar over from the CSS-only boot animation without a jump backwards.
  const takeOverBar = (): void => {
    const width = el.fill.getBoundingClientRect().width;
    el.fill.style.animation = 'none';
    if (width > 0) el.fill.style.width = `${width}px`;
    void el.fill.offsetWidth;
  };
  takeOverBar();
  if (options.content !== undefined) options.content.inert = true;

  const setFraction = (fraction: number): void => {
    // The bar only moves forward, so a late estimate never pulls it back.
    shownFraction = Math.max(shownFraction, fraction);
    const percent = Math.round(shownFraction * 100);
    el.fill.style.width = `${shownFraction * 100}%`;
    el.bar.setAttribute('aria-valuenow', String(percent));
  };

  const render = (progress: LoadProgress): void => {
    const copy = describeLoadScreen(progress);
    el.title.textContent = copy.title;
    el.line.textContent = copy.line;
    setFraction(progress.fraction);
    el.percent.textContent = `${Math.round(shownFraction * 100)}%`;
    el.root.dataset.state = copy.failed ? 'failed' : el.root.dataset.state === 'done' ? 'done' : 'loading';
    el.actions.hidden = !copy.failed;
    el.continueButton.hidden = !copy.failed;
  };

  const hide = (): void => {
    if (finished) return;
    finished = true;
    el.root.dataset.state = 'done';
    el.root.setAttribute('aria-hidden', 'true');
    timer = setTimeout(() => {
      el.root.hidden = true;
      if (options.content !== undefined) options.content.inert = false;
    }, fadeMs);
    resolveReady();
  };

  const onStatus = (): void => {
    if (finished || appFailure !== undefined) return;
    const { avatar, voiceLines } = options.status.value;
    const progress = computeLoadProgress(loadInputFrom(true, avatar, voiceLines));
    render(progress);
    if (progress.minimumReady && timer === undefined) {
      // Enter AR enables now (through `ready`); the screen stays for the minimum time, then fades.
      resolveReady();
      const wait = remainingHoldMs(now() - shownAtMs, minimumShowMs);
      timer = setTimeout(() => {
        timer = undefined;
        hide();
      }, wait);
    }
  };

  const onRetry = (): void => reload();
  const onContinue = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    hide();
  };
  el.retry.addEventListener('click', onRetry);
  el.continueButton.addEventListener('click', onContinue);
  const unsubscribe = options.status.subscribe(onStatus);
  onStatus();

  return {
    ready,
    fail(reason) {
      appFailure = reason;
      el.title.textContent = 'Capri failed to start';
      el.line.textContent = reason;
      el.root.dataset.state = 'failed';
      el.actions.hidden = false;
      el.continueButton.hidden = true;
      if (finished) {
        // The screen was already gone: bring it back so the failure is not hidden.
        finished = false;
        el.root.hidden = false;
        el.root.removeAttribute('aria-hidden');
        if (options.content !== undefined) options.content.inert = true;
      }
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
    dispose() {
      unsubscribe();
      if (timer !== undefined) clearTimeout(timer);
      el.retry.removeEventListener('click', onRetry);
      el.continueButton.removeEventListener('click', onContinue);
      if (options.content !== undefined) options.content.inert = false;
    },
  };
}
