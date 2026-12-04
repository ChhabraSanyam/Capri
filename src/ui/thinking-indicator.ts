/**
 * Thinking_Indicator (task 34.6, Requirements 34.61, 34.62, 34.64): three small dots that pulse above
 * Capri while an Ask Hermes request is pending. It is a quiet cue, not a bubble: no text, low opacity.
 *
 * - Three discs, each with its own unlit `MeshBasicMaterial`, created once. `update` writes the scale and
 *   opacity of each dot in place from a sine of the clock, and the group's position and yaw, so a
 *   frame allocates nothing.
 * - `setPending(true)` fades it in (`fadeInS`); `setPending(false)` fades it out (`fadeOutS`, well inside
 *   the 0.5 s of Requirement 34.64) and the group hides when the fade ends.
 * - Placement: `stackIndicator` (pure, `domain/bubble-stack.ts`) puts it at its own spot above Capri, or
 *   above the Transcript_Bubble and the Speech_Bubble when either is in the way, so none overlap. It
 *   slides to a new spot and turns toward the head about +Y like the bubbles.
 *
 * `dispose()` frees the geometry, the materials, and the entity.
 */
import { CircleGeometry, Group, Mesh, MeshBasicMaterial, type Entity, type World } from '@iwsdk/core';
import { SPEECH_BUBBLE, THINKING_INDICATOR as T } from '../config/constants.js';
import { stackIndicator, type BubbleRect, type MutableStackPlacement } from '../domain/bubble-stack.js';
import type { Vec3 } from '../domain/geometry.js';
import {
  advanceFade,
  dotOpacity,
  dotPulse,
  dotScale,
  THINKING_DOT_COUNT,
  THINKING_INDICATOR_SIZE,
} from '../domain/thinking-indicator-model.js';
import { billboardYaw } from '../domain/ui-placement.js';

/** The rectangle writer shape shared with the speech bubble. */
type RectOut = { center: { x: number; y: number; z: number }; halfWidthM: number; halfHeightM: number };

export class ThinkingIndicator {
  private readonly geometry: CircleGeometry;
  private readonly materials: MeshBasicMaterial[] = [];
  private readonly dots: Mesh[] = [];
  private readonly root = new Group();
  private readonly entity: Entity;
  private readonly placement: MutableStackPlacement = { kind: 'alone', x: 0, y: 0, z: 0 };
  private pending = false;
  /** 0 hidden, 1 fully shown. */
  private fade = 0;

  constructor(world: World) {
    this.geometry = new CircleGeometry(T.dotRadiusM, 20);
    for (let i = 0; i < THINKING_DOT_COUNT; i += 1) {
      const material = new MeshBasicMaterial({ color: T.color, transparent: true, depthWrite: false, opacity: 0 });
      const dot = new Mesh(this.geometry, material);
      dot.name = `capri-thinking-dot-${i}`;
      dot.renderOrder = 902;
      dot.frustumCulled = false;
      dot.position.set((i - (THINKING_DOT_COUNT - 1) / 2) * T.spacingM, 0, 0);
      this.materials.push(material);
      this.dots.push(dot);
      this.root.add(dot);
    }
    this.root.name = 'capri-thinking-indicator';
    this.root.visible = false;
    this.root.frustumCulled = false;
    this.entity = world.createTransformEntity(this.root);
  }

  /** True while any part of the indicator is drawn (fading out included). */
  get visible(): boolean {
    return this.root.visible;
  }

  /** True while a request is pending: the indicator is on its way in or fully shown. */
  get isPending(): boolean {
    return this.pending;
  }

  /** The current fade, 0 to 1. For tests and the dev seam. */
  get level(): number {
    return this.fade;
  }

  /** World centre of the indicator. Read only. */
  get position(): Vec3 {
    return this.root.position;
  }

  setPending(pending: boolean): void {
    this.pending = pending;
  }

  /**
   * Write the indicator's rectangle into `out` while it is drawn and return true. Returns false when it is
   * not drawn. Allocation-free.
   */
  readRect(out: RectOut): boolean {
    if (!this.root.visible) return false;
    out.center.x = this.root.position.x;
    out.center.y = this.root.position.y;
    out.center.z = this.root.position.z;
    out.halfWidthM = THINKING_INDICATOR_SIZE.halfWidthM;
    out.halfHeightM = THINKING_INDICATOR_SIZE.halfHeightM;
    return true;
  }

  /**
   * Per frame, in session. `anchor` is its own spot above Capri (or in front of the head before she has
   * appeared), `others` the first `count` rectangles of the bubbles that are drawn.
   */
  update(
    dt: number,
    timeS: number,
    anchor: Vec3,
    others: readonly BubbleRect[],
    count: number,
    headX: number,
    headZ: number,
  ): void {
    const root = this.root;
    this.fade = advanceFade(this.fade, this.pending, dt);
    if (this.fade <= 0 && !this.pending) {
      if (root.visible) root.visible = false;
      return;
    }
    const place = stackIndicator(anchor, THINKING_INDICATOR_SIZE, others, count, T.stackGapM, this.placement);
    if (!root.visible) {
      root.position.set(place.x, place.y, place.z);
      root.rotation.set(0, Math.atan2(headX - place.x, headZ - place.z), 0);
      root.visible = true;
    } else {
      const k = 1 - Math.exp(-T.followRatePerS * Math.max(0, dt));
      root.position.x += (place.x - root.position.x) * k;
      root.position.y += (place.y - root.position.y) * k;
      root.position.z += (place.z - root.position.z) * k;
      const yawTarget = Math.atan2(headX - root.position.x, headZ - root.position.z);
      root.rotation.y = billboardYaw(root.rotation.y, yawTarget, dt, SPEECH_BUBBLE.turnRadPerS, 0);
    }
    for (let i = 0; i < THINKING_DOT_COUNT; i += 1) {
      const pulse = dotPulse(timeS, i);
      this.dots[i]!.scale.setScalar(dotScale(pulse));
      this.materials[i]!.opacity = dotOpacity(pulse, this.fade);
    }
  }

  /** Hide at once (the session ended). */
  hide(): void {
    this.pending = false;
    this.fade = 0;
    this.root.visible = false;
  }

  dispose(): void {
    this.entity.dispose();
    this.geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
