/**
 * Spatial_Context as a short text note (task 34.5, Requirements 34.54, 20.3, 20.4). Pure.
 *
 * Hermes does not need positions. The note says only what the user can mean by "this" and what Capri
 * can switch: the name of the pointed device, when there is one, and the registered device names with
 * their on or off state. For example:
 *
 *   `Pointing at: desk lamp. Lights: desk lamp on, floor lamp off.`
 *
 * Rules:
 * - No coordinates, no Surfaces, no Avatar state, no registry or Home Assistant ids, no credentials.
 *   The builder never reads those fields, so they cannot leak by accident.
 * - Names are one line, without control characters, cut to `SPATIAL_CONTEXT.maxNameChars`.
 * - The note is at most `SPATIAL_CONTEXT.maxChars` characters. Device entries are dropped whole,
 *   last first, and the note then says how many were left out ("and 3 more").
 * - The pointed device comes first in the list, then the rest in registry order.
 */
import type { LightState } from '../../backends/types.js';
import { SPATIAL_CONTEXT } from '../../config/constants.js';
import type { DeviceRecord } from '../devices/registry.js';

/** The device fields the note reads. `entityId` is used only to look up the light state. */
export type ContextDevice = Pick<DeviceRecord, 'id' | 'name' | 'entityId'>;

/** Everything `buildSpatialNote` reads. The app fills this from its live state each request. */
export interface SpatialWorld {
  readonly devices: readonly ContextDevice[];
  /** Current light state by entity id, when known. An unknown state is left out of the entry. */
  readonly lightState?: (entityId: string) => Pick<LightState, 'on'> | undefined;
  /** Registry id of the Pointed_Device (or Selected_Device), if any. */
  readonly pointedId?: string | undefined;
}

/** Printable single-line text, cut to `max` characters. Control characters become spaces. */
function cleanText(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  return Array.from(text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .slice(0, max)
    .join('')
    .trim();
}

function entryOf(device: ContextDevice, lightState: SpatialWorld['lightState']): string {
  const name = cleanText(device.name, SPATIAL_CONTEXT.maxNameChars);
  if (name === '') return '';
  const state = lightState?.(device.entityId);
  if (state === undefined || typeof state.on !== 'boolean') return name;
  return `${name} ${state.on ? 'on' : 'off'}`;
}

const NO_DEVICES = 'Lights: none registered.';

/**
 * Build the note. Pure and total: never throws, always at most `SPATIAL_CONTEXT.maxChars` characters.
 */
export function buildSpatialNote(world: SpatialWorld): string {
  const max = SPATIAL_CONTEXT.maxChars;
  const devices = Array.isArray(world.devices) ? world.devices : [];
  const pointed = world.pointedId === undefined ? undefined : devices.find((d) => d.id === world.pointedId);
  const pointedName = pointed === undefined ? '' : cleanText(pointed.name, SPATIAL_CONTEXT.maxNameChars);
  const head = pointedName === '' ? '' : `Pointing at: ${pointedName}.`;

  const ordered = pointed === undefined ? devices : [pointed, ...devices.filter((d) => d !== pointed)];
  const entries: string[] = [];
  for (const device of ordered) {
    const entry = entryOf(device, world.lightState);
    if (entry !== '') entries.push(entry);
  }
  if (entries.length === 0) return head === '' ? NO_DEVICES : `${head} ${NO_DEVICES}`;

  const prefix = head === '' ? 'Lights: ' : `${head} Lights: `;
  // Keep whole entries while the note, with its closing "and N more" worst case, still fits.
  let kept = entries.length;
  const compose = (count: number): string => {
    const shown = entries.slice(0, count).join(', ');
    const rest = entries.length - count;
    return `${prefix}${shown}${rest > 0 ? `, and ${rest} more` : ''}.`;
  };
  while (kept > 0 && compose(kept).length > max) kept -= 1;
  if (kept === 0) return head === '' ? NO_DEVICES : head.slice(0, max);
  return compose(kept);
}
