import type { Vector3 } from '../dist/index.js';
import {
  getCubicBezierFromVelocityConstraints,
  getTravelVelocityForDistance,
} from '../dist/motion.js';

const vec = (): Vector3 => ({ x: 0, y: 0, z: 0 });
const speed = (v: Vector3) => Math.hypot(v.x, v.y, v.z);

describe('getTravelVelocityForDistance', () => {
  it('returns infinity for invalid inputs', () => {
    expect(getTravelVelocityForDistance(-1, 10, 2)).toBe(Infinity);
    expect(getTravelVelocityForDistance(10, 0, 2)).toBe(Infinity);
    expect(getTravelVelocityForDistance(10, 10, 0)).toBe(Infinity);
  });

  it('handles the special cases', () => {
    expect(getTravelVelocityForDistance(0, 10, 2)).toBe(0);
    expect(getTravelVelocityForDistance(20, 10, Infinity)).toBe(2);
  });

  it('returns infinity for infeasible motions', () => {
    // Covering 100 m in 10 s needs at least 4 m/s/s
    expect(getTravelVelocityForDistance(100, 10, 3.9)).toBe(Infinity);
    expect(getTravelVelocityForDistance(100, 10, 4)).toBeCloseTo(20, 9);
  });

  it('returns the velocity of the trapezoidal profile', () => {
    const v = getTravelVelocityForDistance(20, 10, 2);
    expect(v).toBeCloseTo(10 - Math.sqrt(60), 9);

    // Acceleration and deceleration take v / a seconds each and cover
    // v * v / a meters together; the rest is covered at constant velocity
    const t1 = v / 2;
    expect((v * v) / 2 + v * (10 - 2 * t1)).toBeCloseTo(20, 9);
  });
});

describe('getCubicBezierFromVelocityConstraints', () => {
  it('returns the control points', () => {
    expect(
      getCubicBezierFromVelocityConstraints(
        [0, 0, 0],
        [3, 0, 0],
        [10, 10, 0],
        [0, 6, 0],
        2
      )
    ).toEqual([
      [2, 0, 0],
      [10, 6, 0],
    ]);
  });

  it('rejects non-positive durations', () => {
    const zero: [number, number, number] = [0, 0, 0];
    expect(() =>
      getCubicBezierFromVelocityConstraints(zero, zero, zero, zero, 0)
    ).toThrow(RangeError);
  });
});
