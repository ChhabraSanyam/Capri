/**
 * Tier 2 wiring (task 21.12): the voice loop routes through the `TierRouter`, presents replies, runs
 * gated actions through the Tier 1 path, and the task flow answers approvals. Real domain parts,
 * fake agent edges (no network).
 */
import { describe, expect, it, vi } from 'vitest';
import manifestText from '../../voice/voice-manifest.txt?raw';
import { createManualClock } from '../../src/app/clock.js';
import { createEventBus, type AppEvents } from '../../src/app/events.js';
import { createLogger } from '../../src/app/logger.js';
import { createSeededRng } from '../../src/app/rng.js';
import { TaskFlow } from '../../src/app/task-flow.js';
import { VoiceLoop, type SttPort, type VoiceUiPort } from '../../src/app/voice-loop.js';
import { connectAgent, storedHermesCredentials } from '../../src/app/agent-wiring.js';
import { AgentSlot } from '../../src/backends/agent-slot.js';
import { createMockHome } from '../../src/backends/mock/mock-home.js';
import { createStore } from '../../src/backends/observable.js';
import {
  ok,
  err,
  type AgentAskRequest,
  type AgentBackend,
  type ApprovalDecision,
  type ApprovalOutcome,
  type BackendError,
  type ConnectionState,
  type Result,
  type TaskEvent,
  type TaskHandle,
} from '../../src/backends/types.js';
import { HackRunner } from '../../src/domain/actions/hack-runner.js';
import { PlaceBook } from '../../src/domain/actions/places.js';
import { TimerService } from '../../src/domain/actions/timers.js';
import type { Emotion } from '../../src/domain/animation-types.js';
import { TierRouter } from '../../src/domain/contract/tier-router.js';
import { DeviceRegistry } from '../../src/domain/devices/registry.js';
import { Persona } from '../../src/domain/persona/persona.js';
import type { Utterance } from '../../src/domain/persona/utterance.js';
import { resolveMode } from '../../src/domain/settings/mode-resolver.js';
import { parseVoiceManifest } from '../../src/domain/speech/voice-manifest.js';
import {
  TASK_BUTTON_APPROVE,
  TASK_BUTTON_DENY,
  TASK_BUTTON_MAIN,
  TaskPanelModel,
  taskPanelLayout,
  taskPanelView,
} from '../../src/domain/task-panel-view.js';
import { initialTask, reduceTask } from '../../src/domain/contract/task-model.js';

function manifest() {
  const parsed = parseVoiceManifest(manifestText);
  if (!parsed.ok) throw new Error('manifest');
  return parsed.manifest;
}

/** A single-reader async event queue for a fake task handle. */
function eventQueue() {
  const buffer: TaskEvent[] = [];
  let closed = false;
  let wake: (() => void) | undefined;
  return {
    push(event: TaskEvent) {
      buffer.push(event);
      wake?.();
    },
    close() {
      closed = true;
      wake?.();
    },
    iterable: {
      async *[Symbol.asyncIterator]() {
        for (;;) {
          const next = buffer.shift();
          if (next !== undefined) {
            yield next;
            continue;
          }
          if (closed) return;
          await new Promise<void>((resolve) => (wake = resolve));
          wake = undefined;
        }
      },
    } as AsyncIterable<TaskEvent>,
  };
}

interface FakeAgent extends AgentBackend {
  asks: AgentAskRequest[];
  answers: { requestId: string; decision: ApprovalDecision }[];
  queue: ReturnType<typeof eventQueue>;
  cancelled: number;
  sessions: number;
  tests: number;
}

/**
 * A fake agent. `reply` is the run's final text (the run completes by itself), or `undefined` to leave
 * the run open for the test to drive through `queue`. `startError` makes the run fail to start.
 */
function fakeAgent(options: {
  state?: ConnectionState;
  reply?: string;
  startError?: BackendError;
  answer?: () => Result<ApprovalOutcome>;
  /** The state a connection test leaves behind. Defaults to leaving it as it is. */
  testLeaves?: ConnectionState;
}): FakeAgent {
  const queue = eventQueue();
  const agent: FakeAgent = {
    kind: 'live',
    connection: createStore<ConnectionState>(options.state ?? 'connected'),
    asks: [],
    answers: [],
    queue,
    cancelled: 0,
    sessions: 0,
    tests: 0,
    testConnection: async () => {
      agent.tests += 1;
      if (options.testLeaves !== undefined) (agent.connection as ReturnType<typeof createStore<ConnectionState>>).set(options.testLeaves);
      return ok({ detail: 'fake' });
    },
    startSession: () => void (agent.sessions += 1),
    ask: async (req) => {
      agent.asks.push(req);
      if (options.startError !== undefined) return err(options.startError);
      if (options.reply !== undefined) {
        queue.push({ type: 'completed', summary: options.reply });
        queue.close();
      }
      const handle: TaskHandle = {
        id: 'run_1',
        events: queue.iterable,
        cancel: () => {
          agent.cancelled += 1;
          queue.push({ type: 'failed', reason: 'The task was cancelled.' });
          queue.close();
        },
        respondToApproval: async (requestId, decision) => {
          agent.answers.push({ requestId, decision });
          return options.answer?.() ?? ok('accepted');
        },
      };
      return ok(handle);
    },
  };
  return agent;
}

function rig(
  agent: AgentBackend | undefined,
  extra: { beforeSend?: () => Promise<void>; onHermesPrompt?: (mode: 'ask') => void; onPendingChange?: (pending: boolean) => void } = {},
) {
  const clock = createManualClock(0);
  const events = createEventBus<AppEvents>(createLogger('test'));
  const home = createMockHome({ latencyMs: 0 });
  const registry = new DeviceRegistry({ events });
  const said: Utterance[] = [];
  const persona = new Persona({ rng: createSeededRng(5), clock, manifest: manifest(), deliver: (l) => void said.push(l) });
  const emotions: Emotion[] = [];
  const gestures: string[] = [];
  const animator = {
    play: (g: string) => (gestures.push(g), Promise.resolve()),
    setEmotion: (e: Emotion) => void emotions.push(e),
  };
  const stt: SttPort = {
    state: 'ready',
    start: () => Promise.resolve(),
    stop: () => Promise.resolve(''),
    onPartial: () => () => undefined,
    onFailure: () => () => undefined,
    setGrammar: () => undefined,
  };
  const ui: VoiceUiPort = {
    setListening: () => undefined,
    showPartial: () => undefined,
    showFinal: () => undefined,
    setFailure: () => undefined,
  };
  const runner = new HackRunner({
    getAnimator: () => undefined,
    vfx: { flick: () => undefined, beam: () => undefined, pulse: () => undefined, hold: () => undefined, end: () => undefined },
    backend: home,
    persona: { say: (request) => persona.say(request, { gestures: false }) },
    resolveTarget: () => ({ x: 0, y: 1, z: -1 }),
    events,
  });
  const panel = new TaskPanelModel();
  const flow =
    agent === undefined
      ? undefined
      : new TaskFlow({
          agent,
          persona,
          getAnimator: () => animator,
          panel,
          logger: createLogger('test'),
        });
  const loop = new VoiceLoop({
    events,
    clock,
    logger: createLogger('test'),
    stt,
    ui,
    registry,
    places: new PlaceBook(),
    pointing: { pointed: undefined, selected: undefined, deictic: undefined, confirmPointed: () => undefined },
    persona,
    abilities: {
      navigate: () => ({ status: 'started' }),
      lookAt: () => ({ status: 'done' }),
      pointAt: () => ({ status: 'done' }),
      lookAtUser: () => ({ status: 'done' }),
    },
    runner,
    timers: new TimerService(clock),
    getAnimator: () => animator,
    getSurfaces: () => [],
    getHead: () => undefined,
    getGazeRay: () => ({ origin: { x: 0, y: 1.2, z: 0 }, direction: { x: 0, y: 0, z: -1 } }),
    getUiAim: () => ({ panels: [], buttonCenter: undefined }),
    canTalk: () => true,
    getDominant: () => 'right',
    router: new TierRouter({ agent }),
    ...(flow === undefined ? {} : { tasks: flow }),
    ...(extra.beforeSend === undefined ? {} : { beforeSend: extra.beforeSend }),
    ...(extra.onHermesPrompt === undefined ? {} : { onHermesPrompt: extra.onHermesPrompt }),
    ...(extra.onPendingChange === undefined ? {} : { onPendingChange: extra.onPendingChange }),
  });
  return {
    home,
    registry,
    said,
    emotions,
    gestures,
    loop,
    panel,
    flow,
    async settle<T>(promise: Promise<T>): Promise<T> {
      let done = false;
      void promise.then(() => (done = true));
      for (let i = 0; i < 600 && !done; i += 1) {
        runner.update(1 / 30);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return promise;
    },
  };
}

const neutralText = (said: readonly Utterance[]) => said.filter((l) => l.claims === 'neutral').map((l) => l.text);

describe('VoiceLoop Ask Hermes (one run path)', () => {
  it('shows a thinking acknowledgement, then relays a plain answer in the speech bubble, with no Task_Panel', async () => {
    const agent = fakeAgent({ reply: 'Paris, obviously.' });
    const r = rig(agent);
    await r.loop.askHermes('what is the capital of france');
    await r.settle(Promise.resolve());
    await vi.waitFor(() => expect(r.said.some((l) => l.text === 'Paris, obviously.')).toBe(true));
    expect(agent.asks).toHaveLength(1);
    expect(agent.asks[0]!.text).toBe('what is the capital of france');
    // A short text note, no coordinates and no object (Requirement 34.54).
    expect(typeof agent.asks[0]!.note).toBe('string');
    expect(agent.asks[0]!.note).not.toMatch(/[{}\[\]]|\d\.\d/);
    expect(r.said[0]?.claims).toBe('ack');
    expect(r.said.find((l) => l.text === 'Paris, obviously.')).toMatchObject({ claims: 'neutral', emotion: 'neutral' });
    expect(r.panel.view.visible).toBe(false);
    expect(r.emotions).toEqual(['relaxed', 'neutral']);
  });

  it('plays the emotion and animation of a Response_Contract answer', async () => {
    const agent = fakeAgent({ reply: JSON.stringify({ speech: 'Paris, obviously.', emotion: 'smug', animation: 'tease' }) });
    const r = rig(agent);
    await r.loop.askHermes('what is the capital of france');
    await vi.waitFor(() => expect(r.said.some((l) => l.text === 'Paris, obviously.')).toBe(true));
    expect(r.said.find((l) => l.text === 'Paris, obviously.')).toMatchObject({ claims: 'neutral', gesture: 'tease', emotion: 'smug' });
    expect(r.emotions).toEqual(['relaxed', 'smug']);
  });

  it('runs a contract action through the hack runner and reports the real result', async () => {
    const agent = fakeAgent({
      reply: JSON.stringify({ speech: 'Lights out, coming up.', emotion: 'smug', animation: 'none', action: { type: 'light_off', target: 'desk lamp' } }),
    });
    const r = rig(agent);
    r.registry.add({ entityId: 'mock.bulb_1', name: 'desk lamp', position: { x: 0, y: 1, z: -1 } });
    await r.home.applyCommand('mock.bulb_1', { kind: 'on' });
    await r.loop.askHermes('make it dark over here');
    await r.settle(vi.waitFor(() => expect(r.said.some((l) => l.text === 'Lights out, coming up.')).toBe(true)));
    await r.settle(vi.waitFor(async () => {
      const lights = await r.home.listLights();
      expect(lights.ok && lights.value.find((l) => l.entityId === 'mock.bulb_1')?.state.on).toBe(false);
    }));
    await vi.waitFor(() => expect(r.said.some((l) => l.claims === 'done')).toBe(true));
    expect(r.gestures).not.toContain('none');
    // The room note names the device, with its state, and nothing else about it.
    expect(agent.asks[0]!.note).toContain('desk lamp');
    expect(agent.asks[0]!.note).not.toContain('mock.bulb_1');
  });

  it('shows an answer that is not JSON as plain text, trimmed to 280 characters', async () => {
    const long = Array.from({ length: 100 }, (_, i) => `word${i}`).join(' ');
    const r = rig(fakeAgent({ reply: long }));
    await r.loop.askHermes('tell me something deep');
    await vi.waitFor(() => expect(neutralText(r.said).length).toBeGreaterThan(0));
    const shown = neutralText(r.said).find((t) => t.startsWith('word0'))!;
    expect(shown.length).toBeLessThanOrEqual(280);
    expect(long.startsWith(shown)).toBe(true);
  });

  it('says a failure line when the run cannot start, and a not-connected line while the agent is down', async () => {
    const failing = rig(fakeAgent({ startError: { kind: 'server', message: 'Hermes had a problem on its side.' } }));
    await failing.loop.askHermes('hello there friend');
    await vi.waitFor(() => expect(failing.said.length).toBeGreaterThan(1));
    expect(failing.said.some((l) => /problem on its side/i.test(l.text))).toBe(true);
    expect(failing.emotions[failing.emotions.length - 1]).toBe('neutral');

    const offline = fakeAgent({ state: 'failed' });
    const r = rig(offline);
    await r.loop.askHermes('hello there friend');
    expect(offline.asks).toHaveLength(0);
    expect(r.said).toHaveLength(1);
    expect(r.said[0]?.text).toMatch(/setup page/i);
  });

  it('tests a failed connection again before the send, and sends when it has come back (Requirement 34.51)', async () => {
    const agent = fakeAgent({ state: 'failed', reply: 'Back again.', testLeaves: 'connected' });
    const r = rig(agent, { beforeSend: async () => void (await agent.testConnection()) });
    await r.loop.askHermes('hello there friend');
    await vi.waitFor(() => expect(r.said.some((l) => l.text === 'Back again.')).toBe(true));
    expect(agent.tests).toBe(1);
    expect(agent.asks).toHaveLength(1);

    const stillDown = fakeAgent({ state: 'failed' });
    const down = rig(stillDown, { beforeSend: async () => void (await stillDown.testConnection()) });
    await down.loop.askHermes('anyone there');
    expect(stillDown.tests).toBe(1);
    expect(stillDown.asks).toHaveLength(0);
    expect(down.said[down.said.length - 1]?.text).toMatch(/setup page/i);
  });

  it('says the refusal line, and no bubble for the reply, when its action cannot run', async () => {
    const r = rig(fakeAgent({ reply: JSON.stringify({ speech: 'All done!', emotion: 'happy', animation: 'none', action: { type: 'light_off', target: 'ghost' } }) }));
    await r.loop.askHermes('banish the haunting spirit');
    await vi.waitFor(() => expect(r.said.length).toBeGreaterThan(1));
    expect(r.said.some((l) => l.text === 'All done!')).toBe(false);
    expect(r.said[r.said.length - 1]?.claims).toBe('neutral');
  });

  it('never sends typed text, chat phrases, or task phrases to Hermes: only Ask Hermes does (task 34.6)', async () => {
    const agent = fakeAgent({ reply: 'Should never be asked.' });
    const r = rig(agent);
    const texts = ['run my evening routine', 'watch the door', 'tell me a joke', 'what is the capital of france', 'how are you'];
    for (const text of texts) {
      await r.loop.submitText(text, 'keyboard');
      await r.loop.submitText(text, 'speech');
      await r.loop.runCommand(text);
    }
    expect(agent.asks).toHaveLength(0);
    // Each one got the Tier 1 "say that again" line.
    expect(r.said).toHaveLength(texts.length * 3);
    for (const line of r.said) expect(line.text).not.toMatch(/hermes|setup page/i);
    expect(r.said.every((l) => l.librarySituation === 'repeat' || l.claims === 'neutral')).toBe(true);
  });
  it('answers hi, hello, and hey capri with a greeting line and a wave, and sends nothing to Hermes', async () => {
    const agent = fakeAgent({ reply: 'Should never be asked.' });
    const r = rig(agent);
    for (const text of ['hi', 'hello', 'hey', 'hey capri', 'hi capri', 'hello capri']) {
      const before = r.said.length;
      await r.loop.submitText(text, 'speech');
      expect(r.said.length, text).toBe(before + 1);
      const line = r.said[r.said.length - 1]!;
      expect(line.librarySituation ?? 'greeting', text).toBe('greeting');
      expect(line.gesture, text).toBe('wave');
      expect(line.text).not.toMatch(/hermes/i);
    }
    expect(agent.asks).toHaveLength(0);
    expect(r.loop.hermesPending).toBe(false);
  });
  it('greets locally with no agent too, and never says the not-connected line', async () => {
    const r = rig(undefined);
    await r.loop.submitText('hello', 'speech');
    expect(r.said).toHaveLength(1);
    expect(r.said[0]!.text).not.toMatch(/hermes|setup page/i);
  });
  it('says the not-connected line for "ask hermes" and opens the prompt only while connected', async () => {
    const prompts: string[] = [];
    const down = rig(fakeAgent({ state: 'not_configured' }), { onHermesPrompt: (m) => void prompts.push(m) });
    await down.loop.submitText('ask hermes', 'speech');
    expect(prompts).toEqual([]);
    expect(down.said).toHaveLength(1);
    expect(down.said[0]!.text).toMatch(/setup page/i);
    const up = rig(fakeAgent({}), { onHermesPrompt: (m) => void prompts.push(m) });
    await up.loop.submitText('ask hermes', 'speech');
    expect(prompts).toEqual(['ask']);
    expect(up.said).toHaveLength(0);
  });
  it('is pending from the send until the reply, and tells onPendingChange', async () => {
    const changes: boolean[] = [];
    const agent = fakeAgent({});
    const r = rig(agent, { onPendingChange: (p) => void changes.push(p) });
    expect(r.loop.hermesPending).toBe(false);
    await r.loop.askHermes('is it raining');
    expect(r.loop.hermesPending).toBe(true);
    expect(changes).toEqual([true]);
    agent.queue.push({ type: 'completed', summary: 'Not yet.' });
    agent.queue.close();
    await vi.waitFor(() => expect(r.said.some((l) => l.text === 'Not yet.')).toBe(true));
    expect(r.loop.hermesPending).toBe(false);
    expect(changes).toEqual([true, false]);
  });
  it('ends the pending state on a failed run', async () => {
    const changes: boolean[] = [];
    const r = rig(fakeAgent({ startError: { kind: 'server', message: 'Hermes had a problem on its side.' } }), {
      onPendingChange: (p) => void changes.push(p),
    });
    await r.loop.askHermes('anyone there');
    await vi.waitFor(() => expect(changes).toEqual([true, false]));
    expect(r.loop.hermesPending).toBe(false);
  });
  it('cancels a pending request: the run is stopped, the pending state ends at once, and no reply is shown', async () => {
    const changes: boolean[] = [];
    const agent = fakeAgent({});
    const r = rig(agent, { onPendingChange: (p) => void changes.push(p) });
    expect(r.loop.cancelHermes()).toBe(false);
    await r.loop.askHermes('think about it for ages');
    expect(r.loop.hermesPending).toBe(true);
    expect(r.loop.cancelHermes()).toBe(true);
    expect(r.loop.hermesPending).toBe(false);
    expect(changes).toEqual([true, false]);
    await vi.waitFor(() => expect(agent.cancelled).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    // Nothing was said about a failure, and the pending state stays off.
    expect(r.said.filter((l) => l.claims === 'fail')).toHaveLength(0);
    expect(r.loop.hermesPending).toBe(false);
    expect(r.emotions[r.emotions.length - 1]).toBe('neutral');
    expect(r.loop.cancelHermes()).toBe(false);
  });
  it('keeps garbled speech in Tier 1 even with a connected agent', async () => {
    const agent = fakeAgent({});
    const r = rig(agent);
    await r.loop.submitText('blorp flarn', 'speech');
    expect(agent.asks).toHaveLength(0);
  });
});

describe('TaskFlow approvals', () => {
  function flowRig(answer?: () => Result<ApprovalOutcome>) {
    const agent = fakeAgent({ ...(answer === undefined ? {} : { answer }) });
    const said: Utterance[] = [];
    const looks: string[] = [];
    const panel = new TaskPanelModel();
    const flow = new TaskFlow({
      agent,
      look: (t) => void looks.push(t),
      persona: new Persona({ rng: createSeededRng(2), clock: createManualClock(0), deliver: (l) => void said.push(l) }),
      getAnimator: () => undefined,
      panel,
      logger: createLogger('test'),
    });
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    const replies: string[] = [];
    let settled = 0;
    const handlers = { onReply: (text: string) => void replies.push(text), onSettled: () => void (settled += 1) };
    const ask = (text: string) => flow.ask({ text }, handlers);
    return { agent, said, looks, panel, flow, tick, replies, ask, settledCount: () => settled, handlers };
  }

  it('shows the step, asks for approval while looking at the panel, and sends the answer once', async () => {
    const r = flowRig();
    await r.ask('research y');
    // No step and no approval yet: no Task_Panel.
    expect(r.panel.view.visible).toBe(false);
    r.agent.queue.push({ type: 'step', text: 'Using web_search' });
    await r.tick();
    expect(r.panel.view).toMatchObject({ label: 'Using web_search', showProgress: false, percentText: '' });
    r.agent.queue.push({ type: 'approval_requested', requestId: 'req-1', description: 'Run a shell command', choices: ['approve', 'deny'] });
    await r.tick();
    expect(r.panel.view).toMatchObject({ status: 'waiting', canApprove: true, canDeny: true, detail: 'Run a shell command' });
    expect(r.looks).toEqual(['panel']);
    const asked = r.said[r.said.length - 1]!;
    expect(asked.claims).toBe('neutral');
    expect(asked.text).toMatch(/panel/i);

    const first = r.flow.respondToApproval('approve');
    expect(await r.flow.respondToApproval('approve')).toBe('busy');
    expect(await first).toBe('accepted');
    expect(r.agent.answers).toEqual([{ requestId: 'req-1', decision: 'approve' }]);
    expect(r.panel.view.canApprove).toBe(false);
    expect(r.panel.view.status).toBe('running');

    r.flow.update(1 / 60, 10);
    expect(r.looks).toEqual(['panel', 'user']);
    r.agent.queue.push({ type: 'completed', summary: 'Found it.' });
    r.agent.queue.close();
    await r.tick();
    expect(r.panel.view.status).toBe('completed');
    expect(r.replies).toEqual(['Found it.']);
    expect(r.settledCount()).toBe(1);
  });

  it('clears the buttons when the approval was already resolved, and keeps them after a failed send', async () => {
    let outcome: Result<ApprovalOutcome> = err({ kind: 'network_or_cors', message: 'x' });
    const r = flowRig(() => outcome);
    await r.ask('research y');
    r.agent.queue.push({ type: 'approval_requested', requestId: 'req-2', description: 'Delete a file', choices: ['deny'] });
    await r.tick();
    expect(r.panel.view).toMatchObject({ canApprove: false, canDeny: true });
    expect(await r.flow.respondToApproval('approve')).toBe('not_offered');
    expect(await r.flow.respondToApproval('deny')).toBe('failed');
    expect(r.panel.view.canDeny).toBe(true);
    outcome = ok('already_resolved');
    expect(await r.flow.respondToApproval('deny')).toBe('already_resolved');
    expect(r.panel.view.canDeny).toBe(false);
  });

  it('cancels through the handle', async () => {
    const r = flowRig();
    await r.ask('watch the door');
    r.agent.queue.push({ type: 'step', text: 'Using the camera' });
    await r.tick();
    expect(r.panel.view.visible).toBe(true);
    r.flow.pressButton();
    await r.tick();
    expect(r.agent.cancelled).toBe(1);
    expect(r.panel.view.visible).toBe(false);
    expect(r.replies).toEqual([]);
    expect(r.settledCount()).toBe(1);
  });

  it('never shows the Task_Panel for a plain answer, and presents the final text', async () => {
    const r = flowRig();
    await r.ask('what time is it');
    r.agent.queue.push({ type: 'completed', summary: 'Quarter past four.' });
    r.agent.queue.close();
    await r.tick();
    expect(r.panel.view.visible).toBe(false);
    expect(r.replies).toEqual(['Quarter past four.']);
    expect(r.settledCount()).toBe(1);
  });

  it('replaces a pending run that showed no step, but only acknowledges a new request during a run with steps', async () => {
    const r = flowRig();
    await r.ask('first question');
    await r.ask('second question');
    await r.tick();
    expect(r.agent.asks.map((a) => a.text)).toEqual(['first question', 'second question']);
    expect(r.agent.cancelled).toBe(1);

    const busy = flowRig();
    await busy.ask('research y');
    busy.agent.queue.push({ type: 'step', text: 'Using web_search' });
    await busy.tick();
    await busy.ask('another question');
    expect(busy.agent.asks.map((a) => a.text)).toEqual(['research y']);
    expect(busy.agent.cancelled).toBe(0);
    expect(busy.settledCount()).toBe(1);
  });

  it('says the failure line, and no reply, when a run fails', async () => {
    const r = flowRig();
    await r.ask('x');
    r.agent.queue.push({ type: 'failed', reason: 'The site was down.' });
    r.agent.queue.close();
    await r.tick();
    expect(r.replies).toEqual([]);
    expect(r.said.some((l) => /site was down/i.test(l.text))).toBe(true);
    expect(r.settledCount()).toBe(1);
  });

  it('keeps the stream running while paused and says the result only after the resume (task 27.2)', async () => {
    const r = flowRig();
    await r.ask('research y');
    const before = r.said.length;
    r.flow.pause();
    r.agent.queue.push({ type: 'approval_requested', requestId: 'req-3', description: 'Run it', choices: ['approve', 'deny'] });
    await r.tick();
    // The panel follows the stream, but she asks nothing while paused.
    expect(r.panel.view.canApprove).toBe(true);
    expect(r.said.length).toBe(before);
    expect(r.looks).toEqual([]);
    r.agent.queue.push({ type: 'completed', summary: 'Found it.' });
    r.agent.queue.close();
    await r.tick();
    expect(r.panel.view.status).toBe('completed');
    expect(r.said.length).toBe(before);
    expect(r.replies).toEqual([]);

    r.flow.resume();
    r.flow.resume();
    await r.tick();
    const after = r.said.slice(before);
    // The approval ended with the run, so only the reply is presented, once.
    expect(r.replies).toEqual(['Found it.']);
    expect(after.some((l) => /panel/i.test(l.text))).toBe(false);
    expect(r.looks).toEqual([]);
  });

  it('asks a held approval on resume when it still waits for an answer', async () => {
    const r = flowRig();
    await r.ask('research y');
    r.flow.pause();
    r.agent.queue.push({ type: 'approval_requested', requestId: 'req-4', description: 'Run it', choices: ['approve', 'deny'] });
    await r.tick();
    expect(r.looks).toEqual([]);
    r.flow.resume();
    expect(r.looks).toEqual(['panel']);
    expect(r.said[r.said.length - 1]?.text).toMatch(/panel/i);
  });
});

describe('Task_Panel view and layout', () => {
  it('keeps the percentage for tasks that report progress', () => {
    const s = reduceTask(initialTask(), { type: 'progress', fraction: 0.25, label: 'Checking the lights' });
    expect(taskPanelView('routine', s)).toMatchObject({ showProgress: true, percentText: '25%', label: 'Checking the lights' });
  });

  it('shows the step and no percentage for live runs, and never shows approval buttons when finished', () => {
    let s = reduceTask(initialTask(), { type: 'step', text: 'Using terminal' });
    s = reduceTask(s, { type: 'approval_requested', requestId: 'r', description: 'x'.repeat(150), choices: ['approve', 'deny'] });
    const waiting = taskPanelView('research', s);
    expect(waiting).toMatchObject({ showProgress: false, percentText: '', label: 'Using terminal', status: 'waiting' });
    expect(waiting.detail.length).toBeLessThanOrEqual(84);
    const done = taskPanelView('research', reduceTask(s, { type: 'completed', summary: 'ok' }));
    expect(done).toMatchObject({ canApprove: false, canDeny: false, status: 'completed', buttonLabel: 'Dismiss' });
  });

  it('lays out only the offered buttons, in fixed slots on the bottom row', () => {
    expect(taskPanelLayout({ canApprove: false, canDeny: false }).cells.map((c) => c.id)).toEqual([TASK_BUTTON_MAIN]);
    const both = taskPanelLayout({ canApprove: true, canDeny: true }).cells;
    expect(both.map((c) => c.id)).toEqual([TASK_BUTTON_APPROVE, TASK_BUTTON_DENY, TASK_BUTTON_MAIN]);
    const denyOnly = taskPanelLayout({ canApprove: false, canDeny: true }).cells;
    expect(denyOnly.find((c) => c.id === TASK_BUTTON_DENY)?.x).toBe(both.find((c) => c.id === TASK_BUTTON_DENY)?.x);
    for (let i = 1; i < both.length; i += 1) expect(both[i]!.x - both[i]!.halfW).toBeGreaterThan(both[i - 1]!.x + both[i - 1]!.halfW);
    const layout = taskPanelLayout({ canApprove: true, canDeny: true });
    for (const c of both) expect(c.y - c.halfH).toBeGreaterThan(-layout.halfH);
  });
});

/** The credential store with nothing saved. */
const noStoredHermes = storedHermesCredentials({ snapshot: () => ({ credentials: {} }) });

describe('AgentSlot and connectAgent', () => {
  it('mirrors the current agent and reports not_configured with none', async () => {
    const slot = new AgentSlot();
    expect(slot.connection.value).toBe('not_configured');
    const seen: ConnectionState[] = [];
    slot.connection.subscribe((s) => void seen.push(s));
    const agent = fakeAgent({ state: 'connecting' });
    slot.set(agent);
    (agent.connection as ReturnType<typeof createStore<ConnectionState>>).set('connected');
    slot.set(undefined);
    expect(seen).toEqual(['connecting', 'connected', 'not_configured']);
    expect((await slot.ask({ text: 'x' })).ok).toBe(false);
  });

  it('puts no agent in Mock Mode and makes no Hermes request, and none when Hermes is absent', async () => {
    const slot = new AgentSlot();
    const requests: string[] = [];
    let credentialReads = 0;
    await connectAgent(resolveMode({}), slot, {
      credentials: () => {
        credentialReads += 1;
        return { hermes_url: 'https://hermes.example', hermes_key: 'k' };
      },
      logger: createLogger('test', () => undefined),
      fetch: (input) => {
        requests.push(String(input));
        return Promise.reject(new TypeError('offline'));
      },
    });
    expect(slot.current).toBeUndefined();
    expect(slot.connection.value).toBe('not_configured');
    expect(credentialReads).toBe(0);
    expect(requests).toEqual([]);
    const absent = resolveMode({ ha_url: 'https://ha.example', ha_token: 't' });
    await connectAgent(absent, slot, { credentials: noStoredHermes, logger: createLogger('test') });
    expect(slot.current).toBeUndefined();
    expect(slot.connection.value).toBe('not_configured');
  });

  it('builds the live adapter with no stored credentials as not_configured, without a network call', async () => {
    const slot = new AgentSlot();
    const live = { mode: 'live', home: 'live', agent: 'live', missing: [] } as const;
    await connectAgent({ ...live, missing: [] }, slot, { credentials: noStoredHermes, logger: createLogger('test') });
    expect(slot.current?.kind).toBe('live');
    expect(slot.connection.value).toBe('not_configured');
  });

  it('reads the Hermes settings from the store and sends them only to the Hermes origin', async () => {
    const provider = storedHermesCredentials({
      snapshot: () => ({ credentials: { ha_url: 'https://ha.example', ha_token: 'ha-secret', hermes_url: 'https://hermes.example', hermes_key: 'hermes-secret' } }),
    });
    expect(provider()).toEqual({ hermes_url: 'https://hermes.example', hermes_key: 'hermes-secret' });
    const origins: string[] = [];
    const slot = new AgentSlot();
    const live = { mode: 'live', home: 'live', agent: 'live', missing: [] } as const;
    await connectAgent({ ...live, missing: [] }, slot, {
      credentials: provider,
      logger: createLogger('test', () => undefined),
      fetch: (input) => {
        origins.push(new URL(input).origin);
        return Promise.reject(new TypeError('offline'));
      },
    });
    expect(slot.current?.kind).toBe('live');
    expect(origins.length).toBeGreaterThan(0);
    expect(new Set(origins)).toEqual(new Set(['https://hermes.example']));
  });

  it('says the not-connected line for Ask Hermes in Mock Mode, and answers task phrases and chat with the Tier 1 fallback', async () => {
    const slot = new AgentSlot();
    await connectAgent(resolveMode({}), slot, { credentials: noStoredHermes, logger: createLogger('test', () => undefined) });
    const r = rig(slot);
    for (const text of ['run my evening routine', 'watch the door', 'tell me a joke', 'what is the capital of france']) {
      const before = r.said.length;
      await r.loop.submitText(text, 'keyboard');
      const lines = r.said.slice(before);
      expect(lines, text).toHaveLength(1);
      expect(lines[0]?.claims, text).toBe('neutral');
      expect(lines[0]?.text, text).not.toMatch(/hermes|setup page/i);
    }
    const before = r.said.length;
    await r.loop.submitText('ask hermes', 'speech');
    await r.loop.askHermes('what is the capital of france');
    const lines = r.said.slice(before);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.claims).toBe('neutral');
      expect(line.text).toMatch(/hermes/i);
      expect(line.text).toMatch(/setup page/i);
    }
    expect(r.said.some((l) => l.claims === 'done' || l.claims === 'ack')).toBe(false);
  });
});
