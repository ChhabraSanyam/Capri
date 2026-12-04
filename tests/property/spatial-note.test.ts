import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { SPATIAL_CONTEXT } from '../../src/config/constants.js';
import { buildSpatialNote, type ContextDevice } from '../../src/domain/context/spatial-context.js';

// Feature: capri-spatial-companion, Property 60: Spatial context is bounded text without coordinates
// **Validates: Requirements 34.54**

const RUNS = { numRuns: 100 };

/** Names as a user might type them: letters, spaces, digits, punctuation, control characters, emoji. */
const arbName = fc.oneof(
  fc.stringMatching(/^[a-z]{1,12}( [a-z]{1,12}){0,3}$/),
  fc.string({ maxLength: 120 }),
  fc.constantFrom('lamp 3.14', 'light at 1.25, 0.80, -2.00', 'Küche Lampe', 'desk\nlamp\u0007', '  ', '', '💡'.repeat(60)),
);

const arbDevices = fc
  .array(arbName, { maxLength: 60 })
  .map((names): ContextDevice[] =>
    names.map((name, i) => ({
      id: `ID_${i}_SECRETID`,
      name,
      entityId: `light.ENTITY_${i}_SECRETENTITY`,
      // Fields the note must never read. The type does not allow them, so they ride along at runtime.
      ...({ position: { x: 1.2345, y: 6.789, z: -3.1415 }, anchorHandle: 'ANCHOR_SECRET' } as object),
    })),
  );

const arbOn = fc.constantFrom<boolean | undefined>(true, false, undefined);

describe('Property 60: Spatial context is bounded text without coordinates', () => {
  it('is at most 1024 characters, one line of names and states, and holds no ids, positions, or secrets', () => {
    fc.assert(
      fc.property(arbDevices, fc.array(arbOn, { maxLength: 60 }), fc.option(fc.nat({ max: 70 }), { nil: undefined }), (devices, states, pointedIndex) => {
        const note = buildSpatialNote({
          devices,
          pointedId: pointedIndex === undefined ? undefined : `ID_${pointedIndex}_SECRETID`,
          lightState: (entityId) => {
            const index = Number(/ENTITY_(\d+)_/.exec(entityId)?.[1]);
            const on = states[index];
            return on === undefined ? undefined : { on };
          },
        });
        expect(note.length).toBeLessThanOrEqual(SPATIAL_CONTEXT.maxChars);
        expect(note).not.toMatch(/[\u0000-\u001f\u007f]/);
        for (const secret of ['SECRETID', 'SECRETENTITY', 'ANCHOR_SECRET', '1.2345', '6.789', '3.1415']) {
          expect(note).not.toContain(secret);
        }
        expect(note).toMatch(/^(Pointing at: [^]+?\. )?Lights: [^]+\.$/);
        expect(note).not.toMatch(/surface|avatar|position|coordinate/i);
      }),
      RUNS,
    );
  });

  it('contains no numbers at all when the names have none, except the count of devices left out', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z]{1,12}( [a-z]{1,12}){0,2}$/), { maxLength: 80 }),
        (names) => {
          const devices = names.map((name, i): ContextDevice => ({ id: `id${i}`, name, entityId: `light.e${i}` }));
          const note = buildSpatialNote({ devices, pointedId: devices[0]?.id, lightState: () => ({ on: true }) });
          const withoutCount = note.replace(/, and \d+ more\.$/, '.');
          expect(withoutCount).not.toMatch(/\d/);
        },
      ),
      RUNS,
    );
  });

  it('drops whole entries and counts them, so shown plus left out equals the registered devices', () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[a-z]{20,40}$/), { minLength: 1, maxLength: 120 }), (names) => {
        const devices = names.map((name, i): ContextDevice => ({ id: `id${i}`, name, entityId: `light.e${i}` }));
        const note = buildSpatialNote({ devices });
        const more = Number(/, and (\d+) more\.$/.exec(note)?.[1] ?? 0);
        const list = note.replace(/^Lights: /, '').replace(/, and \d+ more\.$/, '').replace(/\.$/, '');
        const shown = list === '' ? 0 : list.split(', ').length;
        expect(shown + more).toBe(devices.length);
        expect(note.length).toBeLessThanOrEqual(SPATIAL_CONTEXT.maxChars);
      }),
      RUNS,
    );
  });
});
