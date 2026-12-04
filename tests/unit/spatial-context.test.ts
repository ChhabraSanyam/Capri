import { describe, expect, it } from 'vitest';
import { SPATIAL_CONTEXT } from '../../src/config/constants.js';
import { buildSpatialNote, type ContextDevice } from '../../src/domain/context/spatial-context.js';

function device(n: number, name = `lamp ${n}`): ContextDevice {
  return { id: `id-${n}`, name, entityId: `light.secret_entity_${n}` };
}

describe('buildSpatialNote (task 34.5, Requirement 34.54)', () => {
  it('names the pointed device and lists the devices with on or off', () => {
    const devices = [device(1, 'desk lamp'), device(2, 'floor lamp')];
    const note = buildSpatialNote({
      devices,
      pointedId: 'id-1',
      lightState: (entityId) => ({ on: entityId === 'light.secret_entity_1' }),
    });
    expect(note).toBe('Pointing at: desk lamp. Lights: desk lamp on, floor lamp off.');
  });

  it('omits the pointing sentence when nothing is pointed at, and the state when it is unknown', () => {
    const devices = [device(1, 'desk lamp'), device(2, 'floor lamp')];
    expect(buildSpatialNote({ devices, lightState: (e) => (e.endsWith('1') ? { on: true } : undefined) })).toBe(
      'Lights: desk lamp on, floor lamp.',
    );
    expect(buildSpatialNote({ devices, pointedId: 'missing' })).toBe('Lights: desk lamp, floor lamp.');
  });

  it('puts the pointed device first and says so when there are no devices', () => {
    const devices = [device(1, 'a'), device(2, 'b'), device(3, 'c')];
    expect(buildSpatialNote({ devices, pointedId: 'id-3' })).toBe('Pointing at: c. Lights: c, a, b.');
    expect(buildSpatialNote({ devices: [] })).toBe('Lights: none registered.');
  });

  it('cleans names: one line, no control characters, cut to the name limit', () => {
    const note = buildSpatialNote({ devices: [device(1, `  desk\nlamp\u0007 ${'x'.repeat(100)}`)] });
    expect(note).not.toMatch(/[\u0000-\u001f]/);
    expect(note).toBe(`Lights: desk lamp ${'x'.repeat(SPATIAL_CONTEXT.maxNameChars - 'desk lamp '.length)}.`);
  });

  it('stays within 1024 characters by dropping whole entries and counting them', () => {
    const devices = Array.from({ length: 200 }, (_, i) => device(i, `living room lamp number ${i}`));
    const note = buildSpatialNote({ devices, lightState: () => ({ on: true }) });
    expect(note.length).toBeLessThanOrEqual(SPATIAL_CONTEXT.maxChars);
    expect(note).toMatch(/, and \d+ more\.$/);
    const shown = (note.match(/lamp number/g) ?? []).length;
    const more = Number(/and (\d+) more/.exec(note)?.[1]);
    expect(shown + more).toBe(200);
  });

  it('carries no coordinates, ids, entity ids, or surfaces', () => {
    const note = buildSpatialNote({ devices: [device(1, 'desk lamp')], pointedId: 'id-1', lightState: () => ({ on: true }) });
    expect(note).not.toMatch(/id-1|entity|light\.|\[|\{|\d\.\d|surface|avatar/i);
  });
});
