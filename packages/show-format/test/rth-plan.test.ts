import {
  createLightProgramPlayerWithRTHPlan,
  createPyroProgramWithRTHPlan,
  createTrajectoryPlayer,
  createTrajectoryWithRTHPlan,
  evaluateRTHPlanAt,
  getCollectiveRTHPlanTimes,
  getRTHPlansFromSpecification,
  getTrajectoryDuration,
  parseRTHPlan,
} from '../dist/index.js';
import { DEFAULT_RTH_TRANSITION_COLOR } from '../dist/rth-plan.js';
import type {
  Color,
  LightProgramPlayer,
  PyroProgram,
  RTHPlan,
  ShowSpecification,
  Trajectory,
  Vector3,
} from '../dist/index.js';

const vec = (): Vector3 => ({ x: 0, y: 0, z: 0 });

/**
 * Trajectory that takes off at T=5 to Z=10, reaches it at T=10, then flies
 * along the X axis to X=20 between T=10 and T=30, and stays there until T=40.
 */
const trajectory: Trajectory = {
  version: 1,
  takeoffTime: 5,
  points: [
    [0, [0, 0, 0], []],
    [5, [0, 0, 10], []],
    [25, [20, 0, 10], []],
    [35, [20, 0, 10], []],
  ],
};

const plan: RTHPlan = {
  acceleration: 2,
  landingSpeed: 2,
  landingAltitude: 0,
  entries: [
    {
      time: 20,
      action: 'goToKeepAlt',
      target: [10, 20, 30],
      duration: 10,
      preDelay: 1,
      postDelay: 2,
      preNeckSize: 0,
      preNeckDuration: 0,
      landingAltitude: 0,
    },
    {
      time: 25,
      action: 'goToStraight',
      target: [15, 20, 30],
      duration: 10,
      preDelay: 0,
      postDelay: 0,
      preNeckSize: 5,
      preNeckDuration: 3,
      landingAltitude: 1,
    },
  ],
};

describe('parseRTHPlan', () => {
  it('rejects invalid plans', () => {
    expect(parseRTHPlan(undefined)).toBeUndefined();
    expect(parseRTHPlan(42)).toBeUndefined();
    expect(parseRTHPlan({ version: 2, entries: [] })).toBeUndefined();
    expect(parseRTHPlan({ version: 1 })).toBeUndefined();
  });

  it('normalizes the plan and skips invalid entries', () => {
    const result = parseRTHPlan({
      version: 1,
      acceleration: 3,
      landingAltitude: 0.5,
      entries: [
        { time: 30, action: 'land' },
        { time: 10, action: 'goToKeepAlt', target: [1, 2, 3], duration: 7 },
        { time: 15, action: 'goToKeepAlt', duration: 7 },
        { time: 20, action: 'fly', target: [1, 2, 3] },
        { action: 'land' },
        null,
        {
          time: 25,
          action: 'goToStraight',
          target: [4, 5, 6],
          duration: -1,
          preNeckSize: -2,
          landingAltitude: 2,
        },
      ],
    });

    expect(result).toEqual({
      acceleration: 3,
      landingSpeed: 1,
      landingAltitude: 0.5,
      entries: [
        {
          time: 10,
          action: 'goToKeepAlt',
          target: [1, 2, 3],
          duration: 7,
          preDelay: 0,
          postDelay: 0,
          preNeckSize: 0,
          preNeckDuration: 0,
          landingAltitude: 0.5,
        },
        {
          time: 25,
          action: 'goToStraight',
          target: [4, 5, 6],
          duration: 0,
          preDelay: 0,
          postDelay: 0,
          preNeckSize: -2,
          preNeckDuration: 0,
          landingAltitude: 2,
        },
        {
          time: 30,
          action: 'land',
          target: undefined,
          duration: 0,
          preDelay: 0,
          postDelay: 0,
          preNeckSize: 0,
          preNeckDuration: 0,
          landingAltitude: 0.5,
        },
      ],
    });
  });
});

describe('getRTHPlansFromSpecification', () => {
  it('returns the plans of the drones in order', () => {
    const spec = {
      version: 1,
      swarm: {
        drones: [
          {
            type: 'generic',
            settings: {
              rthPlan: {
                version: 1,
                acceleration: 1,
                landingSpeed: 2,
                entries: [{ time: 5, action: 'land' }],
              },
            },
          },
          { type: 'generic', settings: {} },
        ],
      },
    } as unknown as ShowSpecification;

    const plans = getRTHPlansFromSpecification(spec);
    expect(plans).toHaveLength(2);
    expect(plans[0]?.landingSpeed).toBe(2);
    expect(plans[0]?.entries).toHaveLength(1);
    expect(plans[1]).toBeUndefined();

    expect(getRTHPlansFromSpecification(undefined)).toEqual([]);
  });
});

describe('getCollectiveRTHPlanTimes', () => {
  it('returns the unique sorted entry times', () => {
    const other: RTHPlan = {
      ...plan,
      entries: [
        { ...plan.entries[0], time: 5 },
        { ...plan.entries[0], time: 25 },
      ],
    };
    expect(getCollectiveRTHPlanTimes([plan, undefined, other])).toEqual([
      5, 20, 25,
    ]);
    expect(getCollectiveRTHPlanTimes([])).toEqual([]);
  });
});

describe('evaluateRTHPlanAt', () => {
  it('returns the first entry not earlier than the given time', () => {
    expect(evaluateRTHPlanAt(plan, 0)).toBe(plan.entries[0]);
    expect(evaluateRTHPlanAt(plan, 20)).toBe(plan.entries[0]);
    expect(evaluateRTHPlanAt(plan, 20.5)).toBe(plan.entries[1]);
  });

  it('lands in place after the last entry', () => {
    const entry = evaluateRTHPlanAt(plan, 26);
    expect(entry.action).toBe('land');
    expect(entry.time).toBe(26);
    expect(entry.landingAltitude).toBe(0);

    expect(evaluateRTHPlanAt(undefined, 3).action).toBe('land');
  });
});

describe('createTrajectoryWithRTHPlan', () => {
  const base = createTrajectoryPlayer(trajectory);

  it('follows the original trajectory until the abort time', () => {
    const result = createTrajectoryWithRTHPlan(trajectory, plan, 20);
    const player = createTrajectoryPlayer(result);
    const expected = vec();
    const actual = vec();

    for (let time = 0; time <= 20; time += 0.5) {
      base.getPositionAt(time, expected);
      player.getPositionAt(time, actual);
      expect(actual.x).toBeCloseTo(expected.x, 9);
      expect(actual.y).toBeCloseTo(expected.y, 9);
      expect(actual.z).toBeCloseTo(expected.z, 9);
    }
  });

  it('flies to the target, keeps the altitude and lands', () => {
    const result = createTrajectoryWithRTHPlan(trajectory, plan, 20);
    const player = createTrajectoryPlayer(result);
    const pos = vec();
    const vel = vec();

    // Pre-delay: hold the position at the abort time
    player.getPositionAt(20.5, pos);
    expect(pos).toEqual({ x: 10, y: 0, z: 10 });

    // End of the move and the post-delay
    for (const time of [31, 33]) {
      player.getPositionAt(time, pos);
      expect(pos.x).toBeCloseTo(10, 9);
      expect(pos.y).toBeCloseTo(20, 9);
      expect(pos.z).toBeCloseTo(10, 9);
    }

    // The drone is at rest at the end of the move
    player.getVelocityAt(31 - 1e-6, vel);
    expect(Math.hypot(vel.x, vel.y, vel.z)).toBeLessThan(1e-3);

    // Landing at 2 m/s from Z=10 to Z=0 takes 5 seconds
    expect(getTrajectoryDuration(result)).toBeCloseTo(38, 9);
    expect(result.landingTime).toBeCloseTo(38, 9);
    player.getPositionAt(38, pos);
    expect(pos.x).toBeCloseTo(10, 9);
    expect(pos.y).toBeCloseTo(20, 9);
    expect(pos.z).toBeCloseTo(0, 9);
  });

  it('respects the acceleration limit', () => {
    const result = createTrajectoryWithRTHPlan(trajectory, plan, 20);
    const player = createTrajectoryPlayer(result);
    const previous = vec();
    const current = vec();
    const dt = 0.01;

    player.getVelocityAt(21, previous);
    for (let time = 21 + dt; time < 31; time += dt) {
      player.getVelocityAt(time, current);
      const acc =
        Math.hypot(
          current.x - previous.x,
          current.y - previous.y,
          current.z - previous.z
        ) / dt;
      expect(acc).toBeLessThan(plan.acceleration * 1.01);
      Object.assign(previous, current);
    }
  });

  it('performs the pre-neck and lands at the landing altitude', () => {
    const result = createTrajectoryWithRTHPlan(trajectory, plan, 20.5);
    const player = createTrajectoryPlayer(result);
    const pos = vec();

    // Pre-neck: climb 5 meters in 3 seconds from (10.5, 0, 10)
    player.getPositionAt(23.5, pos);
    expect(pos.x).toBeCloseTo(10.5, 9);
    expect(pos.z).toBeCloseTo(15, 9);

    // Move straight to the target in 10 seconds
    player.getPositionAt(33.5, pos);
    expect(pos.x).toBeCloseTo(15, 9);
    expect(pos.y).toBeCloseTo(20, 9);
    expect(pos.z).toBeCloseTo(30, 9);

    // Land from Z=30 to Z=1 at 2 m/s
    expect(getTrajectoryDuration(result)).toBeCloseTo(33.5 + 29 / 2, 9);
    player.getPositionAt(100, pos);
    expect(pos.z).toBeCloseTo(1, 9);
  });

  it('lands in place after the last plan entry', () => {
    const result = createTrajectoryWithRTHPlan(trajectory, plan, 30);
    const player = createTrajectoryPlayer(result);
    const pos = vec();

    expect(getTrajectoryDuration(result)).toBeCloseTo(35, 9);
    player.getPositionAt(35, pos);
    expect(pos.x).toBeCloseTo(20, 9);
    expect(pos.y).toBeCloseTo(0, 9);
    expect(pos.z).toBeCloseTo(0, 9);
  });

  it('keeps the drone on the ground if it has not taken off yet', () => {
    const result = createTrajectoryWithRTHPlan(trajectory, plan, 5);
    expect(result.points).toEqual([[0, [0, 0, 0], []]]);
  });
});

describe('createLightProgramPlayerWithRTHPlan', () => {
  const blue: Color = [0, 0, 1];
  const player: LightProgramPlayer = {
    evaluateColorAt(_seconds: number, color: Color) {
      color[0] = blue[0];
      color[1] = blue[1];
      color[2] = blue[2];
    },
    *iterate() {
      for (let seconds = 0; seconds < 4; seconds++) {
        yield [seconds, [...blue]];
      }
    },
  };

  it('shows the RTH transition color from the abort time', () => {
    const wrapped = createLightProgramPlayerWithRTHPlan(player, 2);
    const color: Color = [0, 0, 0];

    wrapped.evaluateColorAt(1.9, color);
    expect(color).toEqual(blue);
    wrapped.evaluateColorAt(2, color);
    expect(color).toEqual(DEFAULT_RTH_TRANSITION_COLOR);

    expect([...wrapped.iterate()]).toEqual([
      [0, blue],
      [1, blue],
      [2, [...DEFAULT_RTH_TRANSITION_COLOR]],
      [3, [...DEFAULT_RTH_TRANSITION_COLOR]],
    ]);
  });
});

describe('createPyroProgramWithRTHPlan', () => {
  it('drops the events at or after the abort time', () => {
    const program = {
      version: 1,
      events: [
        [5, 0, 'a'],
        [10, 1, 'b'],
        [15, 0, 'a'],
      ],
      payloads: { a: { name: 'A' }, b: { name: 'B' } },
    } as unknown as PyroProgram;

    const result = createPyroProgramWithRTHPlan(program, 10);
    expect(result.events).toEqual([[5, 0, 'a']]);
    expect(result.payloads).toBe(program.payloads);
    expect(program.events).toHaveLength(3);
  });
});
