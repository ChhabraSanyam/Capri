// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectHome, type ConnectHome } from '../../src/ui/setup-page/connect-home.js';
import { createEntryPage, findConnectHomeElements } from '../../src/ui/setup-page/entry-page.js';
import { CredentialStore } from '../../src/persistence/credential-store.js';
import { createMemoryStorage, type KeyValueStorage } from '../../src/persistence/local-store.js';
import type { HaFetch } from '../../src/backends/ha/ha-client.js';
import html from '../../index.html?raw';

const HA_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.SECRET-TOKEN-abcdefghijklmnopqrstuvwxyz0123456789';
const HERMES_KEY = 'hermes-SECRET-KEY-0123456789';
const ORIGIN = 'https://capri.example';

const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';

const unreachable: HaFetch = () => Promise.reject(new TypeError('Failed to fetch'));

function mount(local: KeyValueStorage, session: KeyValueStorage = createMemoryStorage()): { view: ConnectHome; store: CredentialStore } {
  document.body.innerHTML = body;
  const store = new CredentialStore({ local, session });
  const view = createConnectHome({ elements: findConnectHomeElements(), store, fetch: unreachable, pageOrigin: ORIGIN });
  return { view, store };
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function fill(values: Record<string, string>): void {
  for (const [id, value] of Object.entries(values)) $<HTMLInputElement>(id).value = value;
}

function pageText(): string {
  return document.documentElement.outerHTML;
}

describe('Connect your own home', () => {
  let local: KeyValueStorage;
  beforeEach(() => {
    local = createMemoryStorage();
  });

  it('says in one plain sentence what Hermes does in Capri (Requirement 33.59)', () => {
    mount(local);
    const about = $<HTMLParagraphElement>('hermes-about').textContent?.trim() ?? '';
    expect(about).toMatch(/^Hermes /);
    expect(about.match(/[.!?]/g)).toHaveLength(1);
    expect(about).toMatch(/Ask Hermes/);
    expect(about).not.toMatch(/Give Hermes a task/);
  });

  it('starts closed, empty, in Mock Mode, with masked secret fields and no length limits', () => {
    mount(local);
    expect($<HTMLDetailsElement>('connect-home').open).toBe(false);
    expect($<HTMLInputElement>('ha-token').type).toBe('password');
    expect($<HTMLInputElement>('hermes-key').type).toBe('password');
    for (const id of ['ha-url', 'ha-token', 'hermes-url', 'hermes-key']) {
      const input = $<HTMLInputElement>(id);
      expect(input.hasAttribute('maxlength')).toBe(false);
      expect(input.getAttribute('autocapitalize')).toBe('none');
      expect(input.getAttribute('spellcheck')).toBe('false');
      expect(document.querySelector(`label[for="${id}"]`)).not.toBeNull();
    }
    expect($<HTMLInputElement>('ha-url').getAttribute('inputmode')).toBe('url');
    expect($('connect-missing').hidden).toBe(true);
  });

  it('refuses an http URL with a message naming the setting, and stores nothing', () => {
    const { view } = mount(local);
    fill({ 'ha-url': 'http://my-ha.lan:8123', 'ha-token': HA_TOKEN });
    expect(view.save()).toBe(false);
    expect($('ha-url-error').textContent).toContain('ha_url');
    expect($('ha-url-error').hidden).toBe(false);
    expect($<HTMLInputElement>('ha-url').getAttribute('aria-invalid')).toBe('true');
    expect(local.getItem('capri.v1.credentials')).toBeNull();
    expect(pageText()).not.toContain('my-ha.lan');
  });

  it('saves pasted values, keeps them across a reload with Remember on, and forgets them', () => {
    const { view, store } = mount(local);
    fill({ 'ha-url': ' https://ha.example\n', 'ha-token': `${HA_TOKEN.slice(0, 20)}\n${HA_TOKEN.slice(20)}` });
    expect(view.save()).toBe(true);
    expect(store.mode.value.mode).toBe('live');
    expect(store.snapshot().credentials.ha_token).toBe(HA_TOKEN);
    expect(pageText()).not.toContain(HA_TOKEN);

    // Reload: a new page over the same storage.
    view.dispose();
    const reloaded = mount(local);
    expect($<HTMLDetailsElement>('connect-home').open).toBe(true);
    expect($<HTMLInputElement>('ha-url').value).toBe('https://ha.example');
    expect($<HTMLInputElement>('ha-token').value).toBe(HA_TOKEN);

    $('connect-forget').click();
    expect($<HTMLInputElement>('ha-token').value).toBe('');
    expect(reloaded.store.mode.value.mode).toBe('mock');
    expect(local.getItem('capri.v1.credentials')).toBeNull();
    expect($('connect-status').textContent).toContain('Mock Mode');
  });

  it('names the missing setting of a half-entered set and stays in Mock Mode', () => {
    const { view, store } = mount(local);
    fill({ 'ha-url': 'https://ha.example' });
    view.save();
    expect(store.mode.value.mode).toBe('mock');
    expect($('connect-missing').textContent).toContain('ha_token');
    expect($('connect-missing').hidden).toBe(false);
    expect($('connect-missing').dataset.tone).toBe('warn');
  });
  it('has no Live Mode switch, and saving or forgetting moves the mode badge at once', () => {
    const { view, store } = mount(local);
    expect(document.getElementById('live-mode')).toBeNull();
    const page = createEntryPage();
    page.setMode(store.mode.value);
    store.mode.subscribe((state) => page.setMode(state));
    const badge = $('mode-badge');
    expect(badge.textContent).toBe('Mock Mode');
    fill({ 'hermes-url': 'https://hermes.example', 'hermes-key': HERMES_KEY });
    expect(view.save()).toBe(true);
    // Same turn, no timer: well inside the 0.5 s limit (Requirement 34.24).
    expect(badge.textContent).toBe('Live Mode');
    expect(badge.dataset.mode).toBe('live');
    expect($('connect-status').textContent).toContain('Live Mode');
    expect($('connect-missing').dataset.tone).toBe('info');
    $('connect-forget').click();
    expect(badge.textContent).toBe('Mock Mode');
    expect(badge.dataset.mode).toBe('mock');
  });

  it('show toggles one secret field and saving masks it again', () => {
    const { view } = mount(local);
    $('ha-token-show').click();
    expect($<HTMLInputElement>('ha-token').type).toBe('text');
    expect($('ha-token-show').getAttribute('aria-pressed')).toBe('true');
    view.save();
    expect($<HTMLInputElement>('ha-token').type).toBe('password');
  });

  it('tests unreachable endpoints with honest failures and no secret on the page', async () => {
    const { view } = mount(local);
    fill({
      'ha-url': 'https://ha.invalid',
      'ha-token': HA_TOKEN,
      'hermes-url': 'https://hermes.invalid',
      'hermes-key': HERMES_KEY,
    });
    const outcome = await view.test();
    expect(outcome?.ran).toBe(true);
    const items = [...document.querySelectorAll('#connect-results li')];
    expect(items.map((li) => (li as HTMLElement).dataset.result)).toEqual(['failed', 'failed']);
    const results = $('connect-results').textContent ?? '';
    expect(results).toContain('Could not reach Home Assistant');
    expect(results).toContain(ORIGIN);
    for (const secret of [HA_TOKEN, HERMES_KEY, 'ha.invalid', 'hermes.invalid']) {
      expect(results).not.toContain(secret);
      expect(pageText()).not.toContain(secret);
    }
  });
});

describe('Hermes automatic re-test on the 2D page (task 34.5, Requirements 34.52, 34.53)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  }

  function mountWith(fetchImpl: HaFetch, visible: () => boolean = () => true) {
    document.body.innerHTML = body;
    const store = new CredentialStore({ local: createMemoryStorage(), session: createMemoryStorage() });
    const view = createConnectHome({ elements: findConnectHomeElements(), store, fetch: fetchImpl, pageOrigin: ORIGIN, isVisible: visible });
    fill({ 'hermes-url': 'https://hermes.example', 'hermes-key': HERMES_KEY });
    return view;
  }

  it('shows a failed Hermes, tests again every 30 s while visible, and shows connected when Hermes returns, with no reload', async () => {
    vi.useFakeTimers();
    let up = false;
    const requests: string[] = [];
    const fetchImpl: HaFetch = async (input) => {
      requests.push(new URL(String(input)).pathname);
      if (!up) throw new TypeError('Failed to fetch');
      return String(input).endsWith('/health') ? jsonResponse({ status: 'ok', version: '0.21.4' }) : jsonResponse({ object: 'caps' });
    };
    const view = mountWith(fetchImpl);
    await view.test();
    const item = (): HTMLElement => document.querySelector('li[data-integration="hermes"]') as HTMLElement;
    expect(item().dataset.result).toBe('failed');
    const afterFirst = requests.length;

    // Hermes comes back, but the next test is not due for 30 s.
    up = true;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests.length).toBe(afterFirst);
    expect(item().dataset.result).toBe('failed');

    await vi.advanceTimersByTimeAsync(11_000);
    expect(item().dataset.result).toBe('ok');
    expect($('connect-status').textContent).toBe('Hermes is connected now.');

    // Connected: the repeat stops.
    const settled = requests.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(requests.length).toBe(settled);
    expect(document.documentElement.outerHTML).not.toContain(HERMES_KEY);
  });

  it('keeps a failed Hermes failed and tests on the schedule, not faster', async () => {
    vi.useFakeTimers();
    let tests = 0;
    const fetchImpl: HaFetch = async (input) => {
      if (String(input).endsWith('/health')) tests += 1;
      throw new TypeError('Failed to fetch');
    };
    const view = mountWith(fetchImpl);
    await view.test();
    expect(tests).toBe(1);
    await vi.advanceTimersByTimeAsync(95_000);
    // Re-tests at about 31 s, 62 s, and 93 s.
    expect(tests).toBe(4);
    expect((document.querySelector('li[data-integration="hermes"]') as HTMLElement).dataset.result).toBe('failed');
  });

  it('does not test while the page is hidden, and stops when the settings are saved again', async () => {
    vi.useFakeTimers();
    let tests = 0;
    let visible = false;
    const fetchImpl: HaFetch = async (input) => {
      if (String(input).endsWith('/health')) tests += 1;
      throw new TypeError('Failed to fetch');
    };
    const view = mountWith(fetchImpl, () => visible);
    await view.test();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tests).toBe(1);
    visible = true;
    await vi.advanceTimersByTimeAsync(1_500);
    expect(tests).toBe(2);
    view.save();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(tests).toBe(2);
  });
});
