import {
  createTrajectoryPlayer,
  getTrajectoryDuration,
  TrajectoryBuilder,
} from '../dist/index.js';
import { getTravelVelocityForDistance, } from '../dist/motion.js';
import type { Trajectory, Vector3 } from '../dist/index.js';

const vec = (): Vector3 => ({ x: 0, y: 0, z: 0 });
const speed = (v: Vector3) => Math.hypot(v.x, v.y, v.z);

describe('TrajectoryBuilder', () => {
  it('starts with a single keypoint', () => {
    const builder = new TrajectoryBuilder([1, 2, 3], { takeoffTime: 5 });
    expect(builder.lastPosition).toEqual([1, 2, 3]);
    expect(builder.endTime).toBe(0);
    expect(builder.toTrajectory()).toEqual({
      version: 1,
      takeoffTime: 5,
      points: [[0, [1, 2, 3], []]],
    });
  });

  it('appends lines, curves and holds', () => {
    const builder = new TrajectoryBuilder([0, 0, 0]);
    builder
      .appendLine([0, 0, 10], 5)
      .holdPositionFor(0)
      .holdPositionFor(2)
      .appendCubicBezier([5, 0, 10], [10, 5, 10], [10, 10, 10], 8);

    expect(builder.endTime).toBe(15);
    expect(builder.lastPosition).toEqual([10, 10, 10]);
    expect(builder.toTrajectory().points).toEqual([
      [0, [0, 0, 0], []],
      [5, [0, 0, 10], []],
      [7, [0, 0, 10], []],
      [
        15,
        [10, 10, 10],
        [
          [5, 0, 10],
          [10, 5, 10],
        ],
      ],
    ]);
  });

  it('rejects invalid durations', () => {
    const builder = new TrajectoryBuilder([0, 0, 0]);
    for (const duration of [0, -1, Number.NaN, Infinity]) {
      expect(() => builder.appendLine([1, 0, 0], duration)).toThrow(RangeError);
      expect(() =>
        builder.appendCubicBezier([0, 0, 0], [1, 0, 0], [1, 0, 0], duration)
      ).toThrow(RangeError);
      expect(() => builder.moveToInTime([1, 0, 0], duration, 1)).toThrow(
        RangeError
      );
    }

    expect(builder.endTime).toBe(0);
  });

  it('returns independent copies of the trajectory', () => {
    const builder = new TrajectoryBuilder([0, 0, 0]);
    const trajectory = builder.toTrajectory();
    trajectory.points[0][1][0] = 42;
    builder.lastPosition[0] = 42;

    expect(builder.toTrajectory().points[0][1]).toEqual([0, 0, 0]);
    expect(builder.lastPosition).toEqual([0, 0, 0]);
  });

  it('continues an existing trajectory', () => {
    const trajectory: Trajectory = {
      version: 1,
      takeoffTime: 3,
      points: [
        [0, [0, 0, 0], []],
        [
          4,
          [0, 0, 8],
          [
            [0, 0, 1],
            [0, 0, 7],
          ],
        ],
      ],
    };
    const original = structuredClone(trajectory);

    const builder = TrajectoryBuilder.fromTrajectory(trajectory);
    expect(builder.lastPosition).toEqual([0, 0, 8]);
    expect(builder.endTime).toBe(4);

    builder.appendLine([5, 0, 8], 2);
    expect(builder.toTrajectory()).toEqual({
      ...original,
      points: [...original.points, [6, [5, 0, 8], []]],
    });
    expect(trajectory).toEqual(original);
  });

  describe('moveToInTime', () => {
    const build = (maxAcceleration: number, duration = 10) => {
      const builder = new TrajectoryBuilder([0, 0, 10]);
      builder.moveToInTime([12, 16, 10], duration, maxAcceleration);
      return builder.toTrajectory();
    };

    it('moves to the target in the given time', () => {
      const trajectory = build(2);
      const player = createTrajectoryPlayer(trajectory);
      const pos = vec();

      expect(getTrajectoryDuration(trajectory)).toBeCloseTo(10, 9);
      player.getPositionAt(10, pos);
      expect(pos.x).toBeCloseTo(12, 9);
      expect(pos.y).toBeCloseTo(16, 9);
      expect(pos.z).toBeCloseTo(10, 9);
    });

    it('starts and ends at rest with a trapezoidal velocity profile', () => {
      const trajectory = build(2);
      const player = createTrajectoryPlayer(trajectory);
      const vel = vec();
      const travelSpeed = getTravelVelocityForDistance(20, 10, 2);

      player.getVelocityAt(0, vel);
      expect(speed(vel)).toBeCloseTo(0, 9);
      player.getVelocityAt(10 - 1e-9, vel);
      expect(speed(vel)).toBeCloseTo(0, 6);

      // Constant velocity between the acceleration and deceleration phases
      const t1 = travelSpeed / 2;
      for (const time of [t1 + 0.01, 5, 10 - t1 - 0.01]) {
        player.getVelocityAt(time, vel);
        expect(speed(vel)).toBeCloseTo(travelSpeed, 9);
        expect(vel.x / vel.y).toBeCloseTo(12 / 16, 9);
      }
    });

    it('respects the acceleration limit', () => {
      const player = createTrajectoryPlayer(build(2));
      const previous = vec();
      const current = vec();
      const dt = 0.005;

      for (let time = dt; time <= 10; time += dt) {
        player.getVelocityAt(time - dt, previous);
        player.getVelocityAt(time, current);
        const acceleration =
          Math.hypot(
            current.x - previous.x,
            current.y - previous.y,
            current.z - previous.z
          ) / dt;
        expect(acceleration).toBeLessThan(2 * 1.01);
      }
    });

    it('accelerates uniformly if the limit is too low', () => {
      // Covering 20 m in 4 s would need at least 5 m/s/s
      const trajectory = build(2, 4);
      const player = createTrajectoryPlayer(trajectory);
      const pos = vec();
      const vel = vec();

      expect(trajectory.points).toHaveLength(3);
      player.getPositionAt(4, pos);
      expect([pos.x, pos.y, pos.z]).toEqual([12, 16, 10]);
      player.getVelocityAt(2, vel);
      expect(speed(vel)).toBeCloseTo(10, 9);
    });

    it('uses a straight line for infinite acceleration', () => {
      for (const maxAcceleration of [0, -1, Infinity, Number.NaN]) {
        expect(build(maxAcceleration).points).toEqual([
          [0, [0, 0, 10], []],
          [10, [12, 16, 10], []],
        ]);
      }
    });

    it('uses a straight line for very short moves', () => {
      expect(build(2, 0.002).points).toEqual([
        [0, [0, 0, 10], []],
        [0.002, [12, 16, 10], []],
      ]);
    });

    it('holds the position if the target is the last position', () => {
      const builder = new TrajectoryBuilder([1, 2, 3]);
      builder.moveToInTime([1, 2, 3], 5, 2);
      expect(builder.toTrajectory().points).toEqual([
        [0, [1, 2, 3], []],
        [5, [1, 2, 3], []],
      ]);
    });
  });
});
