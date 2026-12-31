/**
 * @file Functions for evaluating the collective return-to-home (RTH) plans
 * of a show and for turning them into trajectories, light programs and pyro
 * programs.
 *
 * The trajectory generation logic is a port of
 * `sb_trajectory_update_from_rth_plan_entry()` and its helpers from
 * `libskybrush`. The drones execute the same logic in their firmware.
 */

import type { LightProgramPlayer } from './lights.js';
import { TrajectoryBuilder } from './trajectory-builder.js';
import { truncateTrajectoryAt } from './trajectory.js';
import type {
  Color,
  PyroProgram,
  ShowSpecification,
  Trajectory,
  Vector3Tuple,
} from './types.js';
import { isFiniteNumber, isObject } from './utils.js';

/**
 * Action types that may appear in an RTH plan entry.
 */
export type RTHAction = 'land' | 'goToKeepAlt' | 'goToStraight';

/**
 * Validated and normalized representation of a single RTH plan entry.
 */
export type RTHPlanEntry = {
  /** Time of the entry, in seconds since the start of the show */
  time: number;

  /** Action to perform */
  action: RTHAction;

  /** Target of the action. Ignored for the 'land' action since the drone lands in place. */
  target?: Vector3Tuple;

  /** Duration of the action, in seconds */
  duration: number;

  /** Number of seconds to wait before starting the action */
  preDelay: number;

  /** Number of seconds to wait after the action has been performed */
  postDelay: number;

  /** Altitude change before the action, in meters */
  preNeckSize: number;

  /** Duration of the altitude change before the action, in seconds */
  preNeckDuration: number;

  /** Final altitude of the landing phase, in meters */
  landingAltitude: number;
};

/**
 * Validated and normalized representation of the RTH plan of a single drone.
 */
export type RTHPlan = {
  /** Linear acceleration used in all entries, in m/s/s */
  acceleration: number;

  /** Vertical speed of the landing phase in all entries, in m/s */
  landingSpeed: number;

  /** Default final altitude of the landing phase, in meters */
  landingAltitude: number;

  /** Entries of the plan, sorted by time */
  entries: RTHPlanEntry[];
};

/**
 * Default color to use for the drones after triggering a collective RTH plan.
 */
export const DEFAULT_RTH_TRANSITION_COLOR: Readonly<Color> = Object.freeze([
  1,
  128 / 255,
  0,
]);

/**
 * Landing speed to use when the RTH plan does not specify one, in m/s. The
 * firmware leaves the landing to the autopilot in this case. This value is
 * only an approximation of the autopilot's landing speed.
 */
const DEFAULT_LANDING_SPEED = 1;

/**
 * Shortest duration of a transition in the generated trajectories, in seconds.
 * The firmware uses the same value.
 */
const MIN_TRANSITION_DURATION = 0.001;

const RTH_ACTIONS = new Set<string>(['land', 'goToKeepAlt', 'goToStraight']);

const isFiniteVector3Tuple = (value: unknown): value is Vector3Tuple =>
  Array.isArray(value) && value.length >= 3 && value.every(isFiniteNumber);

const convertToNonNegativeOrZero = (value: unknown): number =>
  isFiniteNumber(value) && value > 0 ? value : 0;

/**
 * Parses the RTH plan of a single drone from its specification in the show
 * file. Returns undefined if the plan is missing or invalid.
 *
 * The parser is more lenient than the specification of the show format.
 * Entries with an unknown action, and entries without a target (except
 * landing), are skipped. A missing landing speed falls back to 1 m/s.
 *
 * @param spec  the `rthPlan` property from the settings of a drone
 */
export function parseRTHPlan(spec: unknown): RTHPlan | undefined {
  if (!isObject(spec) || spec.version !== 1 || !Array.isArray(spec.entries)) {
    return undefined;
  }

  const landingAltitude = isFiniteNumber(spec.landingAltitude)
    ? spec.landingAltitude
    : 0;
  const entries: RTHPlanEntry[] = [];

  for (const entry of spec.entries as unknown[]) {
    if (!isObject(entry)) {
      continue;
    }

    const { action, target, time } = entry;
    const hasTarget = isFiniteVector3Tuple(target);
    if (
      !isFiniteNumber(time) ||
      typeof action !== 'string' ||
      !RTH_ACTIONS.has(action) ||
      (action !== 'land' && !hasTarget)
    ) {
      continue;
    }

    entries.push({
      time,
      action: action as RTHAction,
      target: hasTarget ? [target[0], target[1], target[2]] : undefined,
      duration: convertToNonNegativeOrZero(entry.duration),
      preDelay: convertToNonNegativeOrZero(entry.preDelay),
      postDelay: convertToNonNegativeOrZero(entry.postDelay),
      preNeckSize: isFiniteNumber(entry.preNeckSize) ? entry.preNeckSize : 0,
      preNeckDuration: convertToNonNegativeOrZero(entry.preNeckDuration),
      landingAltitude: isFiniteNumber(entry.landingAltitude)
        ? entry.landingAltitude
        : landingAltitude,
    });
  }

  entries.sort((a, b) => a.time - b.time);

  return {
    acceleration: isFiniteNumber(spec.acceleration) ? spec.acceleration : 0,
    landingSpeed:
      isFiniteNumber(spec.landingSpeed) && spec.landingSpeed > 0
        ? spec.landingSpeed
        : DEFAULT_LANDING_SPEED,
    landingAltitude,
    entries,
  };
}

/**
 * Returns an array containing the RTH plans of all the drones in the swarm,
 * in the same order as the drones themselves. The array contains undefined
 * for all the drones that have no valid RTH plan in the show.
 */
export function getRTHPlansFromSpecification(
  spec: ShowSpecification | null | undefined
): Array<RTHPlan | undefined> {
  return (spec?.swarm?.drones ?? []).map((drone) =>
    parseRTHPlan(drone?.settings?.rthPlan)
  );
}

/**
 * Returns the sorted list of unique timestamps where at least one drone has
 * an RTH plan entry. Each timestamp is a point where the show can be aborted
 * with the collective RTH plan.
 */
export function getCollectiveRTHPlanTimes(
  plans: ReadonlyArray<RTHPlan | undefined>
): number[] {
  const times = new Set<number>();
  for (const plan of plans) {
    for (const entry of plan?.entries ?? []) {
      times.add(entry.time);
    }
  }

  return [...times].sort((a, b) => a - b);
}

/**
 * Creates an RTH plan entry that makes the drone land at its current position
 * at the given time. The landing altitude is taken from the plan.
 *
 * @param plan  the RTH plan that provides the landing altitude
 * @param time  the time of the entry, in seconds since the start of the show
 */
function createLandInPlaceEntryAt(plan: RTHPlan | undefined, time: number): RTHPlanEntry {
  return {
    time,
    action: 'land',
    duration: 0,
    preDelay: 0,
    postDelay: 0,
    preNeckSize: 0,
    preNeckDuration: 0,
    landingAltitude: plan?.landingAltitude ?? 0,
  };
}

/**
 * Returns the RTH plan entry that a drone executes when the show is aborted
 * at the given time.
 *
 * This is the first entry whose timestamp is not earlier than the given time.
 * When there is no such entry, the drone lands at its current position. This
 * matches `sb_rth_plan_evaluate_at()` in `libskybrush`.
 */
export function evaluateRTHPlanAt(
  plan: RTHPlan | undefined,
  time: number
): RTHPlanEntry {
  const entry = plan?.entries.find((item) => item.time >= time);
  return entry ?? createLandInPlaceEntryAt(plan, time);
}

/**
 * Creates a new trajectory for a drone that follows the given trajectory
 * until the given abort time and then executes its RTH plan.
 *
 * Drones that have not taken off by the abort time stay on the ground.
 *
 * The returned trajectory does not model the slowdown before the RTH
 * maneuver; see the description of this module for details.
 *
 * @param trajectory  the trajectory of the drone in the show
 * @param plan  the RTH plan of the drone
 * @param abortTime  the time when the show is aborted, in seconds since
 *        the start of the show
 */
export function createTrajectoryWithRTHPlan(
  trajectory: Trajectory,
  plan: RTHPlan | undefined,
  abortTime: number
): Trajectory {
  const takeoffTime = trajectory.takeoffTime ?? 0;
  const firstPoint = trajectory.points[0];

  if (abortTime <= takeoffTime) {
    return {
      version: 1,
      takeoffTime: 0,
      points: [[0, firstPoint[1], []]],
    };
  }

  const [first, ...rest] = truncateTrajectoryAt(trajectory, abortTime);
  const builder = TrajectoryBuilder.fromTrajectory({
    version: 1,
    takeoffTime: 0,
    points: [first, ...rest],
  });
  const entry = evaluateRTHPlanAt(plan, abortTime);
  const maxAcc = plan?.acceleration ?? 0;

  // The firmware starts the RTH maneuver at the abort time even if the entry
  // that it evaluated has a later timestamp
  builder.holdPositionFor(entry.preDelay);

  const target = builder.lastPosition;

  if (entry.preNeckSize !== 0 || entry.preNeckDuration > 0) {
    target[2] += entry.preNeckSize;
    builder.moveToInTime(
      target,
      Math.max(entry.preNeckDuration, MIN_TRANSITION_DURATION),
      maxAcc
    );
  }

  if (entry.action !== 'land' && entry.target) {
    target[0] = entry.target[0];
    target[1] = entry.target[1];
    if (entry.action === 'goToStraight') {
      target[2] = entry.target[2];
    }

    builder.moveToInTime(
      target,
      Math.max(entry.duration, MIN_TRANSITION_DURATION),
      maxAcc
    );
  }

  builder.holdPositionFor(entry.postDelay);

  const landingSpeed = plan?.landingSpeed ?? DEFAULT_LANDING_SPEED;
  const landingDuration =
    Math.abs(target[2] - entry.landingAltitude) / landingSpeed;
  target[2] = entry.landingAltitude;
  builder.moveToInTime(
    target,
    Math.max(landingDuration, MIN_TRANSITION_DURATION),
    maxAcc
  );

  return { ...builder.toTrajectory(), landingTime: builder.endTime };
}

/**
 * Wraps a light program player to show the RTH transition color from the
 * given abort time. The firmware replaces the light program with a constant
 * color when a collective RTH plan is triggered.
 */
export function createLightProgramPlayerWithRTHPlan(
  player: LightProgramPlayer,
  abortTime: number,
  { rthColor }: { rthColor?: Color } = {}
): LightProgramPlayer {
  const effectiveRthColor = rthColor ?? DEFAULT_RTH_TRANSITION_COLOR;
  return {
    evaluateColorAt(seconds: number, color: Color) {
      if (seconds >= abortTime) {
        color[0] = effectiveRthColor[0];
        color[1] = effectiveRthColor[1];
        color[2] = effectiveRthColor[2];
      } else {
        player.evaluateColorAt(seconds, color);
      }
    },

    *iterate(fps?: number) {
      for (const [seconds, color] of player.iterate(fps)) {
        yield [
          seconds,
          seconds >= abortTime ? [...effectiveRthColor] : color,
        ];
      }
    },
  };
}

/**
 * Creates a new pyro program that contains the events of the given program
 * before the given abort time. The drones do not trigger pyro events after a
 * collective RTH plan has started.
 */
export function createPyroProgramWithRTHPlan(
  program: PyroProgram,
  abortTime: number
): PyroProgram {
  return {
    ...program,
    events: program.events.filter(([time]) => time < abortTime),
  };
}
