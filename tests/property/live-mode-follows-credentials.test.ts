// @vitest-environment jsdom
import fc from 'fast-check';
import { beforeEach, describe, expect, it } from 'vitest';
import { createEntryPage } from '../../src/ui/setup-page/entry-page.js';
import { CredentialStore } from '../../src/persistence/credential-store.js';
import { createMemoryStorage } from '../../src/persistence/local-store.js';
import { CREDENTIALS_STORAGE_KEY, SETTINGS_STORAGE_KEY, parseLivePreferences } from '../../src/domain/settings/credential-persistence.js';
import { resolveMode } from '../../src/domain/settings/mode-resolver.js';
import { modeLabel } from '../../src/domain/settings/status.js';
import type { Credentials } from '../../src/domain/settings/credentials.js';
import html from '../../index.html?raw';

const body = /<body>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';

/** One action on the Setup_Page: save the whole form (complete, partial, or blank sets), or forget. */
type Action = { readonly kind: 'save'; readonly values: Credentials; readonly remember: boolean } | { readonly kind: 'forget' };

const value = (sample: string): fc.Arbitrary<string> => fc.constantFrom('', '   ', sample);

const saveAction: fc.Arbitrary<Action> = fc.record({
  kind: fc.constant('save' as const),
  values: fc.record({
    ha_url: value('https://ha.example'),
    ha_token: value('ha-token-123'),
    hermes_url: value('https://hermes.example'),
    hermes_key: value('hermes-key-456'),
  }),
  remember: fc.boolean(),
});

const actions: fc.Arbitrary<Action[]> = fc.array(
  fc.oneof({ weight: 4, arbitrary: saveAction }, { weight: 1, arbitrary: fc.constant<Action>({ kind: 'forget' }) }),
  { minLength: 1, maxLength: 12 },
);

const complete = (a: string, b: string): boolean => a.trim() !== '' && b.trim() !== '';

describe('Property 56: Live mode follows credentials', () => {
  beforeEach(() => {
    document.body.innerHTML = body;
  });

  it('Feature: capri-spatial-companion, Property 56: Live mode follows credentials', () => {
    fc.assert(
      fc.property(actions, (sequence) => {
        const local = createMemoryStorage();
        const session = createMemoryStorage();
        const store = new CredentialStore({ local, session, secrets: { register: () => undefined, forget: () => undefined } });
        const page = createEntryPage();
        page.setMode(store.mode.value);
        store.mode.subscribe((state) => page.setMode(state));
        const badge = document.getElementById('mode-badge')!;

        for (const action of sequence) {
          if (action.kind === 'save') {
            store.save({ credentials: action.values, remember: action.remember });
            const v = action.values;
            const expectLive = complete(v.ha_url, v.ha_token) || complete(v.hermes_url, v.hermes_key);
            expect(store.mode.value.mode).toBe(expectLive ? 'live' : 'mock');
            expect(store.mode.value.home).toBe(complete(v.ha_url, v.ha_token) ? 'live' : 'mock');
            expect(store.mode.value.agent === 'live').toBe(complete(v.hermes_url, v.hermes_key));
          } else {
            store.forget();
            // Forget always returns to Mock Mode, and nothing stays in either storage.
            expect(store.mode.value.mode).toBe('mock');
            expect(local.getItem(CREDENTIALS_STORAGE_KEY)).toBeNull();
            expect(session.getItem(CREDENTIALS_STORAGE_KEY)).toBeNull();
          }
          // The badge shows the resolved mode right after the action, and the stored flag agrees.
          const resolved = resolveMode(store.snapshot().credentials);
          expect(store.mode.value).toEqual(resolved);
          expect(badge.textContent).toBe(modeLabel(resolved.mode));
          expect(badge.dataset.mode).toBe(resolved.mode);
          expect(parseLivePreferences(local.getItem(SETTINGS_STORAGE_KEY)).liveRequested).toBe(resolved.mode === 'live');
        }

        // A reload over the same storage resolves to the same mode.
        const reopened = new CredentialStore({ local, session, secrets: { register: () => undefined, forget: () => undefined } });
        expect(reopened.mode.value).toEqual(store.mode.value);
      }),
      { numRuns: 100 },
    );
  });
});
