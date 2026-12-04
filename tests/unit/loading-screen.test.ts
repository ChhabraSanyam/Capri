// @vitest-environment jsdom
import { Group } from '@iwsdk/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { loadAvatar } from '../../src/avatar/avatar-loader.js';
import { LoadingStatus } from '../../src/app/loading-status.js';
import { describeLoading, isLoadingPanelVisible, type AvatarLoadSnapshot } from '../../src/domain/loading-view.js';
import { findLoadScreenElements, mountLoadScreen } from '../../src/ui/setup-page/load-screen.js';
import html from '../../index.html?raw';

const MB = 1024 * 1024;
const loadingAvatar = (loadedBytes = 0, totalBytes?: number): AvatarLoadSnapshot => ({
  phase: 'loading',
  loadedBytes,
  totalBytes,
  message: undefined,
});

describe('describeLoading (task 27.1)', () => {
  it('shows the VRM download in MB and percent with a bar fraction', () => {
    const view = describeLoading({ avatar: loadingAvatar(4.2 * MB, 10.8 * MB), voiceLines: 'loading', where: 'scene' });
    expect(view.title).toBe('Capri is jacking in...');
    expect(view.lines[0]!.text).toBe('Avatar: 4.2 of 10.8 MB (39%)');
    expect(view.avatarFraction).toBeCloseTo(4.2 / 10.8);
    expect(view.failed).toBe(false);
  });

  it('has no bar fraction when the server sent no length', () => {
    const view = describeLoading({ avatar: loadingAvatar(2 * MB), voiceLines: 'loading', where: 'page' });
    expect(view.lines[0]!.text).toBe('Avatar: 2.0 MB');
    expect(view.avatarFraction).toBeUndefined();
    expect(view.detail).toContain('You can enter AR now');
  });

  it('shows the failure in her own words and how to retry', () => {
    const view = describeLoading({
      avatar: { phase: 'failed', loadedBytes: 0, totalBytes: undefined, message: "Couldn't download my model file" },
      voiceLines: 'ready',
      where: 'scene',
    });
    expect(view.failed).toBe(true);
    expect(view.title).toBe('Capri glitched on the way in');
    expect(view.detail).toBe(`"Couldn't download my model file." Reload the page to try again.`);
    expect(view.lines[0]).toEqual({ text: 'Avatar: could not load', state: 'failed' });
  });

  it('reports the voice model without waiting on it, and hints at the Commands list', () => {
    const loading = describeLoading({
      avatar: loadingAvatar(),
      voiceLines: 'missing',
      voiceModel: { status: 'downloading', loadedBytes: 10 * MB, totalBytes: 40 * MB },
      where: 'scene',
    });
    expect(loading.lines.map((line) => line.text)).toEqual([
      'Avatar: starting the download',
      'Voice lines: none, she talks in text bubbles',
      'Voice commands: 10.0 of 40.0 MB',
    ]);
    expect(loading.hint).toBe('The Commands list in the wrist menu works while voice loads.');
    const ready = describeLoading({
      avatar: { phase: 'ready', loadedBytes: 0, totalBytes: undefined, message: undefined },
      voiceLines: 'ready',
      voiceModel: { status: 'failed', message: 'timeout' },
      where: 'scene',
    });
    expect(ready.title).toBe('Capri is ready');
    expect(ready.lines[2]).toEqual({ text: 'Voice commands: off, use the Commands list', state: 'failed' });
    expect(ready.hint).toBeUndefined();
  });

  it('keeps the in-scene panel up only in a session, with a head pose, until she appears', () => {
    expect(isLoadingPanelVisible({ inSession: true, headKnown: true, avatarSpawned: false })).toBe(true);
    expect(isLoadingPanelVisible({ inSession: true, headKnown: true, avatarSpawned: true })).toBe(false);
    expect(isLoadingPanelVisible({ inSession: true, headKnown: false, avatarSpawned: false })).toBe(false);
    expect(isLoadingPanelVisible({ inSession: false, headKnown: true, avatarSpawned: false })).toBe(false);
  });
});

describe('LoadingStatus', () => {
  it('records progress, then ready, and notifies only on change', () => {
    const status = new LoadingStatus();
    let calls = 0;
    status.subscribe(() => (calls += 1));
    status.progress(MB, 10 * MB);
    status.progress(MB, 10 * MB);
    expect(calls).toBe(1);
    expect(status.value.avatar).toMatchObject({ phase: 'loading', loadedBytes: MB, totalBytes: 10 * MB });
    status.ready();
    status.progress(2 * MB, 10 * MB);
    expect(status.value.avatar.phase).toBe('ready');
    expect(status.value.avatar.loadedBytes).toBe(MB);
    expect(calls).toBe(2);
  });

  it('records a failure message and the voice line count', () => {
    const status = new LoadingStatus();
    status.failed("My model file couldn't be read");
    status.voiceLinesLoaded(0);
    expect(status.value.avatar).toMatchObject({ phase: 'failed', message: "My model file couldn't be read" });
    expect(status.value.voiceLines).toBe('missing');
    status.voiceLinesLoaded(12);
    expect(status.value.voiceLines).toBe('ready');
  });
});

describe('loadAvatar progress', () => {
  it('reports the download progress, with no total when the length is unknown', async () => {
    const seen: [number, number | undefined][] = [];
    const gltf = { scene: new Group(), userData: {} } as unknown as GLTF;
    await loadAvatar('/models/x.vrm', {
      loadGltf: (_url, onProgress) => {
        onProgress?.({ loaded: 5, total: 10, lengthComputable: true } as ProgressEvent);
        onProgress?.({ loaded: 7, total: 0, lengthComputable: false } as ProgressEvent);
        return Promise.resolve(gltf);
      },
      onProgress: (loaded, total) => seen.push([loaded, total]),
    });
    expect(seen).toEqual([
      [5, 10],
      [7, undefined],
    ]);
  });
});

const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';

describe('Loading_Screen in index.html (task 34.3)', () => {
  it('is part of the first HTML, before the page content and the script, with a bar and copy', () => {
    expect(html.indexOf('id="load-screen"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="load-screen"')).toBeLessThan(html.indexOf('id="entry"'));
    expect(html.indexOf('id="load-screen"')).toBeLessThan(html.indexOf('<script type="module"'));
    expect(body).toContain('role="progressbar"');
    expect(body).toContain('Capri is jacking in...');
  });

  it('adds no inline script, no external request, and no web font (CSP and Mock Mode)', () => {
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/u);
    expect(html).not.toMatch(/(?:src|href)="https?:/u);
    expect(html).not.toMatch(/@font-face|@import|fonts\.googleapis/u);
  });
});

describe('mountLoadScreen (task 34.3)', () => {
  const ready = (status: LoadingStatus): void => {
    status.ready();
    status.voiceLinesLoaded(12);
  };
  const make = (overrides: Partial<Parameters<typeof mountLoadScreen>[0]> = {}) => {
    document.body.innerHTML = body;
    const status = new LoadingStatus();
    const content = document.getElementById('entry')!;
    let clock = 0;
    const reloads: number[] = [];
    const screen = mountLoadScreen({
      elements: findLoadScreenElements(),
      status,
      content,
      now: () => clock,
      shownAtMs: 0,
      reload: () => reloads.push(1),
      ...overrides,
    });
    const el = findLoadScreenElements();
    return { status, screen, el, content, reloads, setClock: (ms: number) => (clock = ms) };
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows the combined progress of app, avatar, and voice library and keeps the page inert', () => {
    const { status, el, content } = make();
    expect(el.root.dataset.state).toBe('loading');
    expect(content.inert).toBe(true);
    // The app is running, so its share is done. The avatar is half downloaded.
    status.progress(5 * MB, 10 * MB);
    const half = Number(el.bar.getAttribute('aria-valuenow'));
    expect(half).toBeGreaterThan(30);
    expect(half).toBeLessThan(80);
    expect(el.fill.style.width).toBe(`${half}%`);
    expect(el.percent.textContent).toBe(`${half}%`);
    status.progress(8 * MB, 10 * MB);
    expect(Number(el.bar.getAttribute('aria-valuenow'))).toBeGreaterThan(half);
    expect(el.root.hidden).toBe(false);
  });

  it('resolves ready at Minimum_Ready, holds a fast load to the minimum, then fades out within 0.5 s', async () => {
    const { status, screen, el, content, setClock } = make({ minimumShowMs: 600, fadeMs: 400 });
    let resolved = false;
    void screen.ready.then(() => (resolved = true));
    setClock(100);
    ready(status);
    await Promise.resolve();
    // Enter AR may enable at once, but the screen stays for the rest of the 600 ms.
    expect(resolved).toBe(true);
    expect(el.root.dataset.state).toBe('loading');
    expect(el.title.textContent).toBe('Capri is ready');
    expect(el.percent.textContent).toBe('100%');
    vi.advanceTimersByTime(499);
    expect(el.root.dataset.state).toBe('loading');
    vi.advanceTimersByTime(2);
    expect(el.root.dataset.state).toBe('done');
    expect(el.root.hidden).toBe(false);
    vi.advanceTimersByTime(400);
    expect(el.root.hidden).toBe(true);
    expect(content.inert).toBe(false);
  });

  it('does not hold a slow load that is already past the minimum', () => {
    const { status, el, setClock } = make({ minimumShowMs: 600 });
    setClock(9000);
    ready(status);
    vi.advanceTimersByTime(0);
    expect(el.root.dataset.state).toBe('done');
  });

  it('does not wait for the voice model: only the three parts decide', async () => {
    const { status, screen } = make();
    let resolved = false;
    void screen.ready.then(() => (resolved = true));
    status.ready();
    await Promise.resolve();
    expect(resolved).toBe(false);
    status.voiceLinesLoaded(3);
    await Promise.resolve();
    expect(resolved).toBe(true);
  });

  it('shows the failure reason with Retry and Continue anyway, and Continue lets Enter AR through', async () => {
    const { status, screen, el, content, reloads } = make();
    status.failed("Couldn't download my model file");
    expect(el.root.dataset.state).toBe('failed');
    expect(el.title.textContent).toBe('Capri glitched on the way in');
    expect(el.line.textContent).toContain("Couldn't download my model file");
    expect(el.actions.hidden).toBe(false);
    expect(el.continueButton.hidden).toBe(false);
    let resolved = false;
    void screen.ready.then(() => (resolved = true));
    el.retry.click();
    expect(reloads).toEqual([1]);
    await Promise.resolve();
    expect(resolved).toBe(false);
    el.continueButton.click();
    await Promise.resolve();
    expect(resolved).toBe(true);
    vi.advanceTimersByTime(400);
    expect(el.root.hidden).toBe(true);
    expect(content.inert).toBe(false);
  });

  it('an empty voice library is a failure too', () => {
    const { status, el } = make();
    status.ready();
    status.voiceLinesLoaded(0);
    expect(el.root.dataset.state).toBe('failed');
    expect(el.line.textContent).toContain('voice');
  });

  it('shows a failed start of the app itself, with Retry only, even after the screen faded', () => {
    const { status, screen, el } = make();
    ready(status);
    vi.advanceTimersByTime(2000);
    expect(el.root.hidden).toBe(true);
    screen.fail('Capri failed to start: boom');
    expect(el.root.hidden).toBe(false);
    expect(el.line.textContent).toBe('Capri failed to start: boom');
    expect(el.actions.hidden).toBe(false);
    expect(el.continueButton.hidden).toBe(true);
  });
});
