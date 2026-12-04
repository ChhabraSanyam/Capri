/**
 * Thinking_Indicator maths (task 34.6, Requirements 34.61, 34.62, 34.64). Pure: the pulse of the three
 * dots, the fade, and the rectangle used to stack the indicator with the other bubbles.
 */
import { THINKING_INDICATOR as T } from '../config/constants.js';
import type { BubbleSize } from './bubble-stack.js';

/** Number of dots. */
export const THINKING_DOT_COUNT = 3;

/** The indicator's size for stacking: the three dots with a little padding. */
export const THINKING_INDICATOR_SIZE: BubbleSize = {
  halfWidthM: T.spacingM + T.dotRadiusM + T.padM,
  halfHeightM: T.dotRadiusM + T.padM,
};

/** Pulse of dot `index` at `timeS`, from 0 to 1. Each dot trails its neighbour by `phaseS`. */
export function dotPulse(timeS: number, index: number): number {
  const phase = (timeS - index * T.phaseS) / T.periodS;
  return 0.5 + 0.5 * Math.sin(2 * Math.PI * phase);
}

/** Dot scale for a pulse value: from 0.7 to 1. */
export function dotScale(pulse: number): number {
  return 0.7 + 0.3 * pulse;
}

/** Dot opacity for a pulse value and the fade (0 to 1): within `minOpacity` to `maxOpacity`, times the fade. */
export function dotOpacity(pulse: number, fade: number): number {
  return (T.minOpacity + (T.maxOpacity - T.minOpacity) * pulse) * fade;
}

/** Move the fade level toward the wanted state. Total: a bad `dt` leaves the level where it is. */
export function advanceFade(level: number, shown: boolean, dtS: number): number {
  if (!(dtS > 0)) return level;
  return shown ? Math.min(1, level + dtS / T.fadeInS) : Math.max(0, level - dtS / T.fadeOutS);
}
