import { describe, expect, it } from 'vitest';
import { createStore } from '../../src/backends/observable.js';
import type { ConnectionState } from '../../src/backends/types.js';
import { buildAskInput, buildAskInstructions, cleanUserText } from '../../src/domain/contract/agent-prompt.js';
import type { ActionWorldView } from '../../src/domain/contract/response-contract.js';
import {
  ACTION_NOT_POSSIBLE,
  HERMES_NOT_CONNECTED,
  HERMES_UNAVAILABLE,
  interpretReply,
  interpretRunOutput,
  plainReplyText,
  routeTier,
  TIER2_ACK_TEXT,
  TierRouter,
} from '../../src/domain/contract/tier-router.js';
import { DeviceRegistry } from '../../src/domain/devices/registry.js';
import type { ResolvedAction } from '../../src/domain/speech-lang/resolver.js';
const registry = new DeviceRegistry({ idFactory: () => 'lamp-1' });
const lamp = registry.add({ entityId: 'light.desk', name: 'desk lamp', position: { x: 1, y: 1, z: -1 } })!;
const world: ActionWorldView = { registry, surfaces: [], places: [] };
const unrecognised: ResolvedAction = { type: 'unsupported', reason: 'unrecognised', text: 'what is the meaning of life' };
const lightOn: ResolvedAction = { type: 'resolved', command: { kind: 'light', device: lamp, command: { kind: 'on' } } };
const greeting: ResolvedAction = { type: 'resolved', command: { kind: 'greeting' } };
const askHermes: ResolvedAction = { type: 'resolved', command: { kind: 'hermes_prompt', mode: 'ask' } };
describe('routeTier', () => {
  it('keeps every command, greeting, and unrecognised text on Tier 1 whatever the agent state', () => {
    for (const state of ['connected', 'connecting', 'failed', 'not_configured', undefined] as const) {
      for (const action of [lightOn, greeting, unrecognised, { type: 'repeat' } as const]) {
        expect(routeTier(action, state)).toEqual({ tier: 1, reason: 'deterministic' });
      }
    }
  });
  it('lets "ask hermes" open its prompt only while connected, and says the not-connected line otherwise', () => {
    expect(routeTier(askHermes, 'connected')).toEqual({ tier: 1, reason: 'deterministic' });
    for (const state of ['connecting', 'failed', 'not_configured', undefined] as const) {
      expect(routeTier(askHermes, state)).toEqual({ tier: 1, reason: 'agent_unavailable', say: HERMES_NOT_CONNECTED });
    }
  });
  it('never routes text to Hermes: there is no Tier 2 route', () => {
    for (const action of [unrecognised, greeting, lightOn, askHermes]) {
      expect(routeTier(action, 'connected').tier).toBe(1);
    }
  });
});
describe('interpretReply', () => {
  it('runs a gated action and replaces premature completion wording', () => {
    const out = interpretReply({ speech: 'Done, the lamp is on.', emotion: 'happy', action: { type: 'light_on', target: lamp.id } }, world);
    expect(out).toMatchObject({ tier: 2, emotion: 'happy', speech: TIER2_ACK_TEXT, command: { kind: 'light', device: { id: lamp.id } } });
  });

  it('refuses an action that cannot run and keeps honest speech', () => {
    const out = interpretReply({ speech: 'Let me try the fridge.', action: { type: 'light_on', target: 'fridge' } }, world);
    expect(out).toMatchObject({ tier: 2, speech: 'Let me try the fridge.', refusal: { reason: 'unknown_target', say: ACTION_NOT_POSSIBLE } });
    expect(out.tier === 2 && out.command).toBeFalsy();
    const dropped = interpretReply('{"speech": "Opening the garage.", "action": {"type": "open_garage"}}', world);
    expect(dropped).toMatchObject({ tier: 2, refusal: { reason: 'unsupported_type' } });
  });

  it('falls back to Tier 1 on an invalid reply', () => {
    expect(interpretReply('Strong with the Force, this lamp is.', world)).toEqual({
      tier: 1,
      reason: 'invalid_response',
      errorKind: 'invalid_response',
      say: HERMES_UNAVAILABLE,
    });
  });
});

describe('plainReplyText', () => {
  it('keeps a short answer as it is, on one line', () => {
    expect(plainReplyText('  Paris,\nobviously.  ')).toBe('Paris, obviously.');
  });
  it('cuts a long answer at a word boundary to at most 280 characters', () => {
    const words = Array.from({ length: 120 }, (_, i) => `word${i}`).join(' ');
    const out = plainReplyText(words);
    expect(out.length).toBeLessThanOrEqual(280);
    expect(words.startsWith(out)).toBe(true);
    // The cut falls between words: the text after it starts with a space.
    expect(words[out.length]).toBe(' ');
  });
  it('cuts a text with no spaces hard at 280 characters', () => {
    expect(plainReplyText('x'.repeat(1000))).toHaveLength(280);
  });
  it('removes reasoning blocks, closed or not', () => {
    expect(plainReplyText('<think>secret plan</think>It is blue.')).toBe('It is blue.');
    expect(plainReplyText('It is blue. <thinking>hmm, maybe')).toBe('It is blue.');
    expect(plainReplyText('<think>only reasoning</think>')).toBe('');
  });
});

describe('interpretRunOutput', () => {
  it('shows plain text as a neutral reply, with no action', () => {
    const out = interpretRunOutput('The capital of France is Paris.', world);
    expect(out).toMatchObject({ tier: 2, speech: 'The capital of France is Paris.', emotion: 'neutral', animation: 'none' });
    expect(out.tier === 2 && out.command).toBeFalsy();
  });
  it('lets a valid Response_Contract drive emotion, animation, and the gated action', () => {
    const json = JSON.stringify({ speech: 'Lights out.', emotion: 'smug', animation: 'tease', action: { type: 'light_off', target: 'desk lamp' } });
    expect(interpretRunOutput(json, world)).toMatchObject({
      tier: 2,
      emotion: 'smug',
      animation: 'tease',
      command: { kind: 'light', device: { id: lamp.id } },
    });
  });
  it('falls back to Tier 1 only when nothing is left to show', () => {
    expect(interpretRunOutput('', world)).toMatchObject({ tier: 1, reason: 'invalid_response', say: HERMES_UNAVAILABLE });
    expect(interpretRunOutput('<think>nothing else</think>', world)).toMatchObject({ tier: 1, say: HERMES_UNAVAILABLE });
  });
  it('never carries reasoning text into the speech', () => {
    const out = interpretRunOutput('<think>REASONING_SENTINEL</think>Done thinking. It is Tuesday.', world);
    expect(out.tier === 2 && out.speech).toBe('Done thinking. It is Tuesday.');
    expect(JSON.stringify(out)).not.toContain('REASONING_SENTINEL');
  });
});

describe('TierRouter', () => {
  it('reads the agent connection and routes "ask hermes" with it', () => {
    const state = createStore<ConnectionState>('connecting');
    const router = new TierRouter({ agent: { connection: state } });
    expect(router.connected).toBe(false);
    expect(router.route(askHermes)).toEqual({ tier: 1, reason: 'agent_unavailable', say: HERMES_NOT_CONNECTED });
    state.set('connected');
    expect(router.connected).toBe(true);
    expect(router.agentState).toBe('connected');
    expect(router.route(askHermes)).toEqual({ tier: 1, reason: 'deterministic' });
    expect(new TierRouter({ agent: undefined }).agentState).toBeUndefined();
  });
});
describe('agent prompts', () => {
  it('states the persona override, the decide-yourself rule, and the full contract', () => {
    const prompt = buildAskInstructions();
    expect(prompt).toContain('You are Capri');
    expect(prompt).toMatch(/Ignore every other persona/);
    expect(prompt).toMatch(/Decide yourself/);
    expect(prompt).toContain('"speech"');
    expect(prompt).toContain('light_brightness');
    expect(prompt).toContain('neutral');
    expect(prompt).not.toMatch(/https?:\/\//);
    expect(prompt).not.toMatch(/coordinates|"pos"|surfaces/i);
  });
  it('cleans the typed text and appends the room note', () => {
    expect(cleanUserText('  hi\nthere\u0007 ')).toBe('hi there');
    expect(cleanUserText('x'.repeat(2000)).length).toBe(500);
    expect(buildAskInput('turn "it" off', 'Pointing at: desk lamp.')).toBe(
      'User said: "turn \\"it\\" off"\nRoom note: Pointing at: desk lamp.',
    );
    expect(buildAskInput('watch the door')).toBe('User said: "watch the door"');
  });
});
