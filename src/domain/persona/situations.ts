/**
 * Situations (task 34.2, Requirements 34.6 to 34.9, 34.12). Maps what the Persona is asked to say to
 * the one Situation_Tag whose Voice_Library lines it may play, so a greeting never plays a line about
 * Hermes and a Hermes acknowledgement never plays a line about lights.
 *
 * | request                                          | situation        |
 * |--------------------------------------------------|------------------|
 * | `greeting`                                       | `greeting`       |
 * | `idle_ignored`                                   | `ignored`        |
 * | `call` pending / success / failure, a light      | `light_ack` / `light_success` / `light_fail` |
 * | `call` pending / success / failure, a task       | `hermes_thinking` / `hermes_done` / `hermes_fail` |
 * | `integration_failed`                             | `generic_error`  |
 * | `timer_done` without a label                     | `timer`          |
 * | `ask_repeat`                                     | `repeat`         |
 * | a light toggled 3 times (`noteAction`)           | `toggle_tease`   |
 *
 * Every other request is dynamic text with slots (a surface, a device name, a list), so it plays no
 * library line and has no situation. A `call` in the `idle` state says nothing.
 */
import type { Situation } from '../speech/voice-manifest.js';
import type { PersonaRequest } from './persona.js';
import { cleanSlotValue } from './templates.js';

/**
 * The greeting request. The arrival greeting (`app/greeting.ts`) and the voice loop (a spoken or
 * typed "hi" or "hello", task 34.6) both use it, so every greeting plays only `greeting` lines and
 * waves, and none of them reaches Hermes.
 */
export const GREETING_REQUEST: PersonaRequest = { kind: 'greeting' };
/** The situation of a light toggle tease, which `Persona.noteAction` produces and is not a request. */
export const TOGGLE_TEASE_SITUATION: Situation = 'toggle_tease';

/** The Situation_Tag of the library line a request plays, or undefined when it plays none. */
export function situationOf(request: PersonaRequest): Situation | undefined {
  switch (request.kind) {
    case 'greeting':
      return 'greeting';
    case 'idle_ignored':
      return 'ignored';
    case 'ask_repeat':
      return 'repeat';
    case 'integration_failed':
      return 'generic_error';
    case 'timer_done':
      return request.label === undefined || cleanSlotValue(request.label) === '' ? 'timer' : undefined;
    case 'call': {
      const light = request.subject.kind === 'light';
      switch (request.state) {
        case 'idle':
          return undefined;
        case 'pending':
          return light ? 'light_ack' : 'hermes_thinking';
        case 'success':
          return light ? 'light_success' : 'hermes_done';
        case 'failure':
          return light ? 'light_fail' : 'hermes_fail';
      }
    }
    default:
      return undefined;
  }
}
