import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AvatarController, type AbilityAnimator } from '../../src/avatar/avatar-controller.js';
import type { NavigationRequest } from '../../src/domain/actions/abilities.js';
import { surfaceSourceOf } from '../../src/domain/actions/surface-source.js';
import { vec3 } from '../../src/domain/geometry.js';
import type { HeadPose } from '../../src/domain/placement.js';
import { isTableClass, isWalkableTop, type Surface } from '../../src/domain/surfaces.js';

// Feature: capri-spatial-companion, Property 57: Repeated sit and come-here sequences succeed
// **Validates: Requirements 34.25, 34.26, 34.27**

const HEAD: HeadPose = { position: vec3(0, 1.4, 0), forward: vec3(0, 0, -1) };
const DT = 1 / 72;
const RUNS = { numRuns: 100 };

type Command = 'sit_table' | 'sit_desk' | 'come_here' | 'go_away';
const REQUEST: Record<Command, NavigationRequest> = {
  sit_table: { type: 'sit_on', surface: 'table' },
  sit_desk: { type: 'sit_on', surface: 'desk' },
  come_here: { type: 'come_here' },
  go_away: { type: 'go_away' },
};
const isSit = (c: Command): boolean => c === 'sit_table' || c === 'sit_desk';

/** A table-class Surface she can sit on: up-facing top, within 3 m, a top between the floor and the head. */
const arbValidTable = fc
  .record({
    angle: fc.double({ min: 0, max: Math.PI * 2, noNaN: true }),
    distance: fc.double({ min: 0.5, max: 2.2, noNaN: true }),
    top: fc.double({ min: 0.3, max: 1.0, noNaN: true }),
    hx: fc.double({ min: 0.2, max: 0.9, noNaN: true }),
    hz: fc.double({ min: 0.2, max: 0.9, noNaN: true }),
    label: fc.constantFrom('table', 'desk'),
    tilt: fc.double({ min: 0, max: 0.2, noNaN: true }),
  })
  .map(
    ({ angle, distance, top, hx, hz, label, tilt }): Surface => ({
      id: `valid-${Math.round(angle * 1000)}-${Math.round(distance * 1000)}`,
      label,
      rawLabel: label,
      center: vec3(Math.cos(angle) * distance, top, Math.sin(angle) * distance),
      normal: vec3(Math.sin(tilt), Math.cos(tilt), 0),
      halfExtents: { x: hx, z: hz },
      topY: top,
    }),
  );

/** A table-labelled Surface with no walkable top: a vertical or down-facing plane, near or far. */
const arbDecoy = fc
  .record({
    x: fc.double({ min: -1.5, max: 1.5, noNaN: true }),
    z: fc.double({ min: -1.5, max: 1.5, noNaN: true }),
    y: fc.double({ min: 0.2, max: 1.3, noNaN: true }),
    hx: fc.double({ min: 0, max: 2, noNaN: true }),
    hz: fc.double({ min: 0, max: 2, noNaN: true }),
    normal: fc.constantFrom(vec3(1, 0, 0), vec3(0, 0, -1), vec3(0, -1, 0), vec3(0.6, 0.6, 0.5)),
    label: fc.constantFrom('table', 'desk'),
  })
  .map(
    ({ x, y, z, hx, hz, normal, label }): Surface => ({
      id: `decoy-${Math.round(x * 1000)}-${Math.round(z * 1000)}`,
      label,
      rawLabel: label,
      center: vec3(x, y, z),
      normal,
      halfExtents: { x: hx, z: hz },
      topY: y + 0.2,
    }),
  );

const FLOOR: Surface = {
  id: 'floor',
  label: 'floor',
  rawLabel: 'floor',
  center: vec3(0, 0, 0),
  normal: vec3(0, 1, 0),
  halfExtents: { x: 5, z: 5 },
  topY: 0,
};

function rig(surfaces: Surface[]) {
  let held = false;
  const animator: AbilityAnimator = {
    play: (g) => {
      if (g === 'sit' || g === 'perch') held = true;
      return Promise.resolve();
    },
    releasePosture: () => {
      held = false;
    },
    setLookTarget: () => undefined,
    setPointTarget: () => undefined,
  };
  const said: string[] = [];
  const controller = new AvatarController({
    surfaces: surfaceSourceOf(surfaces),
    persona: { situation: (s) => said.push(s.kind === 'surface_missing' ? s.reason : s.kind) },
    getAnimator: () => animator,
    getHead: () => HEAD,
  });
  controller.syncIdle(0.4, 0, -1.1, 0);
  return { controller, said, isHeld: () => held };
}

function arrive(controller: AvatarController): void {
  for (let frames = 0; controller.mode === 'moving' && frames < 72 * 40; frames += 1) controller.update(DT);
}

/** True when the pose lies over the footprint of a table-class Surface that has a walkable top. */
function seatedOnTableClass(pose: { x: number; z: number }, surfaces: readonly Surface[]): boolean {
  return surfaces.some(
    (s) =>
      isTableClass(s.label) &&
      isWalkableTop(s) &&
      Math.abs(pose.x - s.center.x) <= s.halfExtents.x + 1e-6 &&
      Math.abs(pose.z - s.center.z) <= s.halfExtents.z + 1e-6,
  );
}

describe('Property 57: Repeated sit and come-here sequences succeed', () => {
  it('every sit ends seated on a table-class Surface, and every other command releases the posture first', () => {
    fc.assert(
      fc.property(
        fc.array(arbValidTable, { minLength: 1, maxLength: 3 }),
        fc.array(fc.array(arbDecoy, { maxLength: 2 }), { minLength: 1, maxLength: 10 }),
        fc.array(fc.constantFrom<Command>('sit_table', 'sit_desk', 'come_here', 'go_away'), { minLength: 1, maxLength: 10 }),
        (valid, decoyWaves, commands) => {
          // The headset keeps scanning: more table-labelled planes appear between the requests.
          const surfaces: Surface[] = [FLOOR, ...valid];
          const { controller, said, isHeld } = rig(surfaces);
          let wasSeated = false;
          commands.forEach((command, i) => {
            surfaces.unshift(...(decoyWaves[i % decoyWaves.length] ?? []));
            const result = controller.execute(REQUEST[command]);
            expect(result.status, command).toBe('started');
            expect(said).toEqual([]);
            if (!isSit(command)) expect(isHeld(), `${command} releases the posture`).toBe(false);
            arrive(controller);
            if (isSit(command)) {
              expect(controller.mode, command).toBe('sitting');
              expect(seatedOnTableClass(controller.pose, surfaces), command).toBe(true);
              expect(isHeld()).toBe(true);
              wasSeated = true;
            } else {
              expect(controller.mode).toBe(command === 'go_away' ? 'away' : 'idle');
            }
          });
          expect(wasSeated || commands.every((c) => !isSit(c))).toBe(true);
        },
      ),
      RUNS,
    );
  });

  it('says no table was found, and stays put, when no table-class Surface has a walkable top', () => {
    fc.assert(
      fc.property(fc.array(arbDecoy, { minLength: 1, maxLength: 4 }), fc.constantFrom('table', 'desk'), (decoys, name) => {
        const { controller, said } = rig([FLOOR, ...decoys]);
        const result = controller.execute({ type: 'sit_on', surface: name });
        expect(result).toEqual({ status: 'surface_missing', reason: 'not_found' });
        expect(said).toEqual(['not_found']);
        expect(controller.mode).toBe('idle');
      }),
      RUNS,
    );
  });
});
