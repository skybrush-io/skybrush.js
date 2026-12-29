import { ProximityDetector } from '../dist/proximity.js';

/**
 * Reference implementation that checks all pairs of points.
 */
function findPointsTooCloseByBruteForce(
  positions: Float64Array,
  count: number,
  minDistance: number,
  include: (index: number) => boolean = () => true
): Uint8Array {
  const result = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      if (!include(i) || !include(j)) {
        continue;
      }

      const distance = Math.hypot(
        positions[3 * i] - positions[3 * j],
        positions[3 * i + 1] - positions[3 * j + 1],
        positions[3 * i + 2] - positions[3 * j + 2]
      );
      if (distance < minDistance) {
        result[i] = 1;
        result[j] = 1;
      }
    }
  }

  return result;
}

/**
 * Deterministic pseudo-random number generator for reproducible tests.
 */
function createRandomGenerator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

function run(
  points: number[][],
  minDistance: number,
  include?: (index: number) => boolean
): number[] {
  const detector = new ProximityDetector();
  const result = new Uint8Array(points.length);
  detector.findPointsTooClose(
    Float64Array.from(points.flat()),
    points.length,
    minDistance,
    include,
    result
  );
  return [...result];
}

describe('ProximityDetector', () => {
  test('marks both points of a close pair', () => {
    expect(
      run(
        [
          [0, 0, 0],
          [0.5, 0, 0],
          [10, 0, 0],
        ],
        1
      )
    ).toEqual([1, 1, 0]);
  });

  test('does not mark points exactly at the threshold', () => {
    expect(
      run(
        [
          [0, 0, 0],
          [1, 0, 0],
        ],
        1
      )
    ).toEqual([0, 0]);
  });

  test('finds pairs across cell boundaries and negative coordinates', () => {
    expect(
      run(
        [
          [-0.1, -0.1, -0.1],
          [0.1, 0.1, 0.1],
        ],
        1
      )
    ).toEqual([1, 1]);
  });

  test('skips points that are not included', () => {
    expect(
      run(
        [
          [0, 0, 0],
          [0.5, 0, 0],
          [0.2, 0, 0],
        ],
        1,
        (index) => index !== 1
      )
    ).toEqual([1, 0, 1]);
  });

  test('skips points with non-finite coordinates', () => {
    expect(
      run(
        [
          [0, 0, 0],
          [Number.NaN, 0, 0],
        ],
        1
      )
    ).toEqual([0, 0]);
  });

  test('marks nothing for invalid thresholds or fewer than two points', () => {
    const points = [
      [0, 0, 0],
      [0, 0, 0],
    ];
    expect(run(points, 0)).toEqual([0, 0]);
    expect(run(points, Number.NaN)).toEqual([0, 0]);
    expect(run(points, Number.POSITIVE_INFINITY)).toEqual([0, 0]);
    expect(run([[0, 0, 0]], 1)).toEqual([0]);
  });

  test('finds pairs on the two sides of the 32-bit cell index limit', () => {
    // The two points are in cells 2^31 - 1 and 2^31. These cell indices
    // would wrap around to opposite signs in a 32-bit integer.
    expect(
      run(
        [
          [2 ** 31 - 0.25, 0, 0],
          [2 ** 31 + 0.25, 0, 0],
          [-(2 ** 31), 0, 0],
        ],
        1
      )
    ).toEqual([1, 1, 0]);
  });

  test('clears the result array and reuses its buffers between calls', () => {
    const detector = new ProximityDetector();
    const result = new Uint8Array(3);
    detector.findPointsTooClose(
      Float64Array.from([0, 0, 0, 0.5, 0, 0, 5, 0, 0]),
      3,
      1,
      undefined,
      result
    );
    expect([...result]).toEqual([1, 1, 0]);

    detector.findPointsTooClose(
      Float64Array.from([0, 0, 0, 5, 0, 0, 5.5, 0, 0]),
      3,
      1,
      undefined,
      result
    );
    expect([...result]).toEqual([0, 1, 1]);
  });

  test('matches a brute-force search on random point clouds', () => {
    const random = createRandomGenerator(42);
    const detector = new ProximityDetector();
    const configurations: Array<[number, number, number]> = [
      // [number of points, size of bounding box, distance threshold]
      [50, 5, 1],
      [300, 2, 0.5],
      [500, 200, 3],
      [800, 30, 1.5],
    ];

    for (const [count, size, minDistance] of configurations) {
      for (let iteration = 0; iteration < 5; iteration++) {
        const positions = Float64Array.from(
          { length: 3 * count },
          () => (random() - 0.5) * size
        );
        const include =
          iteration % 2 === 0 ? undefined : (index: number) => index % 3 !== 0;
        const result = new Uint8Array(count);

        detector.findPointsTooClose(
          positions,
          count,
          minDistance,
          include,
          result
        );

        expect([...result]).toEqual([
          ...findPointsTooCloseByBruteForce(
            positions,
            count,
            minDistance,
            include
          ),
        ]);
      }
    }
  });
});
