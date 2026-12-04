import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { THINKING_INDICATOR } from '../../src/config/constants.js';
import { bubblesOverlap, stackIndicator, type BubbleRect, type MutableStackPlacement } from '../../src/domain/bubble-stack.js';
import { HudModel } from '../../src/domain/hud/hud-model.js';
import {
  HERMES_CANCEL_LABEL,
  HERMES_SETUP_HINT,
  HUD_TILE_BUTTONS,
  hudAskTileView,
  hudLayout,
  hudTileCellId,
} from '../../src/domain/hud/hud-view.js';
import {
  advanceFade,
  dotOpacity,
  dotPulse,
  dotScale,
  THINKING_DOT_COUNT,
  THINKING_INDICATOR_SIZE,
} from '../../src/domain/thinking-indicator-model.js';

// Feature: capri-spatial-companion, Property 62: HUD tiles and thinking indicator
// **Validates: Requirements 34.55, 34.56, 34.61, 34.62, 34.63, 34.64**
const RUNS = { numRuns: 100 };
const TILE_IDS = ['status', 'lights', 'commands', 'ask', 'close'];

describe('Property 62: HUD tiles and thinking indicator', () => {
  it('has exactly the tiles Status, Lights, Commands, Ask Hermes, and Close in every HUD state', () => {
    expect(HUD_TILE_BUTTONS.map((t) => t.label)).toEqual(['Status', 'Lights', 'Commands', 'Ask Hermes', 'Close']);
    fc.assert(
      fc.property(
        fc.constantFrom('status', 'lights', 'commands'),
        fc.boolean(),
        fc.boolean(),
        (tile, hasLights, textEntry) => {
          const layout = hudLayout(tile, { hasLights, textEntry });
          const tiles = layout.cells.map((c) => c.id).filter((id) => id.startsWith('hud-tile-'));
          const expected = TILE_IDS.filter((id) => textEntry || id !== 'ask').map((id) => hudTileCellId(id as 'ask'));
          expect(tiles).toEqual(expected);
          // Never a "Give Hermes a task" tile or a Type button.
          const ids = layout.cells.map((c) => c.id);
          expect(ids).not.toContain('hud-tile-task');
          expect(ids).not.toContain('hud-cmd-type');
        },
      ),
      RUNS,
    );
    // The model's content tiles are unchanged: the other two tiles act at once.
    expect(new HudModel().state.kind).toBe('closed');
  });

  it('labels the Ask Hermes tile Cancel while pending, the setup hint when not connected, and Ask Hermes otherwise', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.boolean(), (textEntry, connected, pending) => {
        const view = hudAskTileView(textEntry, connected, pending);
        expect(view.label).toBe(pending ? HERMES_CANCEL_LABEL : connected ? 'Ask Hermes' : HERMES_SETUP_HINT);
        // A pending request can always be cancelled; otherwise the tile needs the keyboard.
        expect(view.visible).toBe(textEntry || pending);
      }),
      RUNS,
    );
  });

  const arbRect = fc.record({
    x: fc.double({ min: -1, max: 1, noNaN: true }),
    y: fc.double({ min: 0.2, max: 2, noNaN: true }),
    z: fc.double({ min: -1, max: 1, noNaN: true }),
    halfWidthM: fc.double({ min: 0.05, max: 0.25, noNaN: true }),
    halfHeightM: fc.double({ min: 0.03, max: 0.12, noNaN: true }),
  });

  it('keeps the indicator rectangle clear of the Speech_Bubble and the Transcript_Bubble', () => {
    fc.assert(
      fc.property(
        fc.record({ x: fc.double({ min: -1, max: 1, noNaN: true }), y: fc.double({ min: 0.3, max: 1.5, noNaN: true }), z: fc.double({ min: -1, max: 1, noNaN: true }) }),
        fc.array(arbRect, { maxLength: 2 }),
        (anchor, rects) => {
          // Both bubbles sit in the column above Capri, as they do in the app.
          const others: BubbleRect[] = rects.map((r) => ({
            center: { x: anchor.x + (r.x % 0.05), y: r.y, z: anchor.z + (r.z % 0.05) },
            halfWidthM: r.halfWidthM,
            halfHeightM: r.halfHeightM,
          }));
          const out: MutableStackPlacement = { kind: 'alone', x: 0, y: 0, z: 0 };
          const place = stackIndicator(anchor, THINKING_INDICATOR_SIZE, others, others.length, THINKING_INDICATOR.stackGapM, out);
          const mine: BubbleRect = {
            center: { x: place.x, y: place.y, z: place.z },
            halfWidthM: THINKING_INDICATOR_SIZE.halfWidthM,
            halfHeightM: THINKING_INDICATOR_SIZE.halfHeightM,
          };
          for (const o of others) expect(bubblesOverlap(mine, o, THINKING_INDICATOR.stackGapM - 1e-9)).toBe(false);
          // It stays over Capri and only moves up.
          expect(place.x).toBe(anchor.x);
          expect(place.z).toBe(anchor.z);
          expect(place.y).toBeGreaterThanOrEqual(anchor.y);
          expect(place.kind === 'alone').toBe(place.y === anchor.y);
        },
      ),
      RUNS,
    );
  });

  it('pulses the three dots within bounds, and fades out inside 0.5 s', () => {
    expect(THINKING_DOT_COUNT).toBe(3);
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1e4, noNaN: true }), fc.integer({ min: 0, max: 2 }), fc.double({ min: 0, max: 1, noNaN: true }), (t, i, fade) => {
        const pulse = dotPulse(t, i);
        expect(pulse).toBeGreaterThanOrEqual(0);
        expect(pulse).toBeLessThanOrEqual(1);
        expect(dotScale(pulse)).toBeGreaterThanOrEqual(0.7 - 1e-9);
        expect(dotScale(pulse)).toBeLessThanOrEqual(1 + 1e-9);
        const opacity = dotOpacity(pulse, fade);
        expect(opacity).toBeGreaterThanOrEqual(0);
        expect(opacity).toBeLessThanOrEqual(THINKING_INDICATOR.maxOpacity + 1e-9);
      }),
      RUNS,
    );
    fc.assert(
      fc.property(fc.double({ min: 0.005, max: 0.1, noNaN: true }), (dt) => {
        let level = 1;
        let elapsed = 0;
        while (elapsed < 0.5 && level > 0) {
          level = advanceFade(level, false, dt);
          elapsed += dt;
        }
        // Hidden within 0.5 s of the end of the request (Requirement 34.64), counting one frame of slack.
        expect(level).toBe(0);
        expect(elapsed).toBeLessThanOrEqual(0.5 + dt);
      }),
      RUNS,
    );
  });
});
