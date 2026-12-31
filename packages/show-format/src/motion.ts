/**
 * @file Functions related to motion planning.
 *
 * Port of `motion.c` from `libskybrush`.
 */

import type { Vector3Tuple } from './types.js';

/**
 * Calculates the control points of a cubic Bézier curve that starts and ends
 * at the given points with the given velocities, and takes the given time to
 * traverse.
 *
 * Port of `sb_get_cubic_bezier_from_velocity_constraints()`.
 *
 * @param start  the start point of the curve
 * @param startVelocity  the velocity at the start point
 * @param end  the end point of the curve
 * @param endVelocity  the velocity at the end point
 * @param duration  the time needed to traverse the curve, in seconds. Must be
 *        positive.
 * @returns the two control points of the curve
 */
export function getCubicBezierFromVelocityConstraints(
  start: Vector3Tuple,
  startVelocity: Vector3Tuple,
  end: Vector3Tuple,
  endVelocity: Vector3Tuple,
  duration: number
): [Vector3Tuple, Vector3Tuple] {
  if (!(duration > 0)) {
    throw new RangeError('Duration must be positive');
  }

  const scale = duration / 3;
  return [
    [
      start[0] + scale * startVelocity[0],
      start[1] + scale * startVelocity[1],
      start[2] + scale * startVelocity[2],
    ],
    [
      end[0] - scale * endVelocity[0],
      end[1] - scale * endVelocity[1],
      end[2] - scale * endVelocity[2],
    ],
  ];
}

/**
 * Calculates the travel velocity needed for a three-phase motion of constant
 * acceleration, constant velocity and constant deceleration to move the given
 * distance in the given time. The motion starts and ends at rest.
 *
 * Port of `sb_get_travel_velocity_for_distance()`.
 *
 * @param distance  the (non-negative) distance to travel
 * @param time  the (positive) total duration of the motion
 * @param acceleration  the (positive) acceleration of the motion. Infinity
 *        means constant velocity during the entire motion.
 * @returns the travel velocity needed for the motion, or infinity if the
 *          inputs are invalid or the motion is infeasible
 */
export function getTravelVelocityForDistance(
  distance: number,
  time: number,
  acceleration: number
): number {
  if (distance < 0 || time <= 0 || acceleration <= 0) {
    return Number.POSITIVE_INFINITY;
  }

  if (distance === 0) {
    return 0;
  }

  if (acceleration === Number.POSITIVE_INFINITY) {
    return distance / time;
  }

  const d = time * time - (4 * distance) / acceleration;
  return d >= 0
    ? ((time - Math.sqrt(d)) / 2) * acceleration
    : Number.POSITIVE_INFINITY;
}
