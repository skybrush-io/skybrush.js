/**
 * @file Builder that constructs a trajectory from consecutive motion
 * primitives.
 *
 * Port of `trajectory/builder.c` from `libskybrush`. The `libskybrush`
 * version measures durations in whole milliseconds. This version uses seconds
 * without rounding, matching the trajectory format of the show files.
 */

import {
  getCubicBezierFromVelocityConstraints,
  getTravelVelocityForDistance,
} from './motion.js';
import type { Trajectory, TrajectorySegment, Vector3Tuple } from './types.js';
import { ensurePositiveDuration } from './utils.js';

/**
 * Shortest duration of the acceleration and deceleration phases of a move,
 * in seconds.
 */
const MIN_PHASE_DURATION = 0.001;

/**
 * Shortest duration of a move that is split into acceleration, constant
 * velocity and deceleration phases, in seconds. Shorter moves become a single
 * straight line.
 */
const MIN_PHASED_MOVE_DURATION = 0.003;

const ZERO: Readonly<Vector3Tuple> = Object.freeze([0, 0, 0]);

type TrajectoryBuilderOptions = {
  /** The takeoff time of the trajectory, in seconds since the start of the show */
  takeoffTime?: number;
};

/**
 * Builder that constructs a trajectory from consecutive motion primitives:
 * straight lines, cubic Bézier curves, holds and smooth moves with an
 * acceleration limit.
 *
 * The timestamps of the keypoints are relative to the takeoff time of the
 * trajectory.
 */
export class TrajectoryBuilder {
  private readonly _points: TrajectorySegment[];
  private readonly _takeoffTime: number;
  private _lastPosition: Vector3Tuple;
  private _endTime: number;

  /**
   * Creates a new builder for a trajectory that starts at the given position.
   *
   * @param start  the start position of the trajectory
   * @param options  additional options
   * @param options.takeoffTime  the takeoff time of the trajectory, in
   *        seconds since the start of the show
   */
  constructor(start: Vector3Tuple, { takeoffTime = 0 }: TrajectoryBuilderOptions = {}) {
    this._lastPosition = [start[0], start[1], start[2]];
    this._endTime = 0;
    this._points = [[0, [...this._lastPosition], []]];
    this._takeoffTime = takeoffTime;
  }

  /**
   * Creates a new builder that continues the given trajectory. The given
   * trajectory is not modified.
   */
  static fromTrajectory(trajectory: Trajectory): TrajectoryBuilder {
    const [first, ...rest] = trajectory.points;
    const builder = new TrajectoryBuilder(first[1], {
      takeoffTime: trajectory.takeoffTime ?? 0,
    });

    builder._points[0][0] = first[0];
    builder._endTime = first[0];

    for (const [time, point, controlPoints] of rest) {
      builder._points.push([
        time,
        [...point],
        controlPoints.map((p) => [...p]),
      ]);
      builder._lastPosition = [point[0], point[1], point[2]];
      builder._endTime = time;
    }

    return builder;
  }

  /**
   * The last position of the trajectory being built.
   */
  get lastPosition(): Vector3Tuple {
    return [...this._lastPosition];
  }

  /**
   * The timestamp of the last keypoint of the trajectory being built,
   * relative to the takeoff time.
   */
  get endTime(): number {
    return this._endTime;
  }

  /**
   * Appends a cubic Bézier segment to the trajectory.
   *
   * @param control1  the first control point of the curve
   * @param control2  the second control point of the curve
   * @param target  the end point of the curve
   * @param duration  the duration of the segment, in seconds. Must be
   *        positive.
   */
  appendCubicBezier(
    control1: Vector3Tuple,
    control2: Vector3Tuple,
    target: Vector3Tuple,
    duration: number
  ): this {
    ensurePositiveDuration(duration);
    return this._append(target, duration, [[...control1], [...control2]]);
  }

  /**
   * Appends a straight line segment to the trajectory.
   *
   * @param target  the end point of the line
   * @param duration  the duration of the segment, in seconds. Must be
   *        positive.
   */
  appendLine(target: Vector3Tuple, duration: number): this {
    ensurePositiveDuration(duration);
    return this._append(target, duration, []);
  }

  /**
   * Appends a segment that holds the last position for the given duration.
   * Does nothing if the duration is not positive.
   *
   * @param duration  the duration of the segment, in seconds
   */
  holdPositionFor(duration: number): this {
    return duration > 0 ? this.appendLine(this._lastPosition, duration) : this;
  }

  /**
   * Appends segments that move from the last position to the given target in
   * the given time, starting and ending at rest.
   *
   * The motion has a trapezoidal velocity profile: it accelerates to a travel
   * velocity, keeps it, and decelerates to zero. The acceleration limit is
   * not respected if the given time is too short to reach the target with
   * it.
   *
   * Port of `sb_trajectory_builder_move_to_in_time()`.
   *
   * @param target  the target to move to
   * @param duration  the duration of the motion, in seconds. Must be
   *        positive.
   * @param maxAcceleration  the maximum acceleration, in m/s/s. Values that
   *        are not positive and finite mean infinite acceleration; the motion
   *        becomes a straight line with constant velocity.
   */
  moveToInTime(
    target: Vector3Tuple,
    duration: number,
    maxAcceleration: number
  ): this {
    ensurePositiveDuration(duration);

    const start = this._lastPosition;
    const delta: Vector3Tuple = [
      target[0] - start[0],
      target[1] - start[1],
      target[2] - start[2],
    ];
    const distance = Math.hypot(...delta);

    if (distance === 0) {
      // The motion profile below would divide by the zero length of the move
      return this.holdPositionFor(duration);
    }

    if (
      !Number.isFinite(maxAcceleration) ||
      maxAcceleration <= 0 ||
      duration < MIN_PHASED_MOVE_DURATION
    ) {
      return this.appendLine(target, duration);
    }

    let travelSpeed = getTravelVelocityForDistance(
      distance,
      duration,
      maxAcceleration
    );
    let constantPhaseDuration = duration - (2 * travelSpeed) / maxAcceleration;
    if (constantPhaseDuration < 0) {
      // The acceleration limit is too low. Accelerate uniformly to the
      // required velocity and decelerate back to zero.
      constantPhaseDuration = 0;
      travelSpeed = (2 * distance) / duration;
    }

    const phaseDuration = Math.max(
      (duration - constantPhaseDuration) / 2,
      MIN_PHASE_DURATION
    );
    const velocity = delta.map(
      (d) => (travelSpeed * d) / distance
    ) as Vector3Tuple;

    // Accelerate from zero to the travel velocity
    const accelerationEnd = start.map(
      (x, i) => x + (velocity[i] * phaseDuration) / 2
    ) as Vector3Tuple;
    this.appendCubicBezier(
      ...getCubicBezierFromVelocityConstraints(
        start,
        ZERO as Vector3Tuple,
        accelerationEnd,
        velocity,
        phaseDuration
      ),
      accelerationEnd,
      phaseDuration
    );

    // Move with constant velocity
    const decelerationStart = target.map(
      (x, i) => x - (velocity[i] * phaseDuration) / 2
    ) as Vector3Tuple;
    if (duration > 2 * phaseDuration) {
      this.appendLine(decelerationStart, duration - 2 * phaseDuration);
    }

    // Decelerate from the travel velocity to zero
    this.appendCubicBezier(
      ...getCubicBezierFromVelocityConstraints(
        decelerationStart,
        velocity,
        target,
        ZERO as Vector3Tuple,
        phaseDuration
      ),
      target,
      phaseDuration
    );

    return this;
  }

  /**
   * Returns a new Trajectory_ object for the trajectory built so far.
   */
  toTrajectory(): Trajectory {
    const [first, ...rest] = this._points.map(
      ([time, point, controlPoints]): TrajectorySegment => [
        time,
        [...point],
        controlPoints.map((p) => [...p]),
      ]
    );

    return {
      version: 1,
      takeoffTime: this._takeoffTime,
      points: [first, ...rest],
    };
  }

  private _append(
    target: Vector3Tuple,
    duration: number,
    controlPoints: Vector3Tuple[]
  ): this {
    this._endTime += duration;
    this._lastPosition = [target[0], target[1], target[2]];
    this._points.push([this._endTime, [...this._lastPosition], controlPoints]);
    return this;
  }
}
