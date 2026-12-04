/**
 * Hand plausibility (task 34.1, Requirements 34.1, 34.2). A hand runtime can keep reporting
 * `tracked` while the joint poses are placeholders: every joint at the zero vector, NaN, or every
 * joint at one point (all zero local joints moved by the rig matrix). Read as a pinch, those joints
 * give a thumb-to-index distance of 0 m, so a hand that left the view looked like a permanent pinch.
 * A hand with such joints is treated as untracked.
 *
 * Pure, no allocation. The core joints use the `HandState.joints` layout (`TRACKED_JOINT_COUNT`
 * joints of `JOINT_FLOATS` floats). No Three.js, no IWSDK.
 */
import { CORE_JOINT, JOINT_FLOATS, TRACKED_JOINT_COUNT } from '../../config/constants.js';

/**
 * True when `count` joints in `joints` are usable: the buffer holds them all, every coordinate is
 * finite, the joints are not all the zero vector, and they are not all at the first joint's point.
 */
export function areJointsPlausible(joints: ArrayLike<number>, count: number): boolean {
  const floats = count * JOINT_FLOATS;
  if (count < 1 || joints.length < floats) return false;
  let allZero = true;
  let allSame = true;
  for (let i = 0; i < floats; i += 1) {
    const v = joints[i];
    if (!Number.isFinite(v)) return false;
    if (v !== 0) allZero = false;
    // Compare each coordinate with the same coordinate of the first joint.
    if (i >= JOINT_FLOATS && v !== joints[i % JOINT_FLOATS]) allSame = false;
  }
  // A single joint cannot be "all the same as the others".
  if (count > 1 && allSame) return false;
  return !allZero;
}

/**
 * True when the core joints of a hand are plausible: all present and finite, not all zero, not all
 * identical, and the thumb tip and index tip at different points (a pinch needs two points).
 */
export function isPlausibleHand(joints: ArrayLike<number>): boolean {
  if (!areJointsPlausible(joints, TRACKED_JOINT_COUNT)) return false;
  const a = CORE_JOINT.thumbTip * JOINT_FLOATS;
  const b = CORE_JOINT.indexTip * JOINT_FLOATS;
  return !(joints[a] === joints[b] && joints[a + 1] === joints[b + 1] && joints[a + 2] === joints[b + 2]);
}
