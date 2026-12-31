import { SpatialIndex } from '../dist/spatial-index.js';

import { createRandomGenerator } from './utils/random';

function distanceSq(
  positions: ArrayLike<number>,
  dim: number,
  i: number,
  q: number[]
): number {
  let sum = 0;
  for (let k = 0; k < dim; k++) {
    sum += (positions[dim * i + k] - q[k]) ** 2;
  }

  return sum;
}

function collectShell(
  index: SpatialIndex,
  q: number[],
  inner: number,
  outer: number
): number[] {
  const result: number[] = [];
  index.forEachInShell(q[0], q[1], q[2] ?? 0, inner, outer, (i, d2) => {
    result.push(i);
    expect(d2).toBe(index.distanceSquaredTo(i, q[0], q[1], q[2] ?? 0));
  });
  return result.sort((a, b) => a - b);
}

function bruteShell(
  positions: ArrayLike<number>,
  dim: number,
  count: number,
  q: number[],
  inner: number,
  outer: number,
  include: (i: number) => boolean = () => true
): number[] {
  const result: number[] = [];
  for (let i = 0; i < count; i++) {
    const d2 = distanceSq(positions, dim, i, q);
    if (
      include(i) &&
      Number.isFinite(d2) &&
      d2 >= inner ** 2 &&
      d2 <= outer ** 2
    ) {
      result.push(i);
    }
  }

  return result;
}

function bruteNearest(
  positions: ArrayLike<number>,
  dim: number,
  count: number,
  q: number[],
  maxRadius: number
): number {
  let best = -1;
  let bestD2 = maxRadius ** 2;
  for (let i = 0; i < count; i++) {
    const d2 = distanceSq(positions, dim, i, q);
    if (d2 < bestD2 || (d2 === bestD2 && best < 0)) {
      best = i;
      bestD2 = d2;
    }
  }

  return best;
}

function brutePairs(
  positions: ArrayLike<number>,
  dim: number,
  count: number,
  radius: number
): string[] {
  const result: string[] = [];
  for (let i = 0; i < count; i++) {
    for (let j = i + 1; j < count; j++) {
      const q = Array.from({ length: dim }, (_, k) => positions[dim * j + k]);
      if (distanceSq(positions, dim, i, q) <= radius ** 2) {
        result.push(`${i}-${j}`);
      }
    }
  }

  return result;
}

describe('SpatialIndex', () => {
  const random = createRandomGenerator(7);

  for (const dim of [2, 3] as const) {
    describe(`in ${dim}D`, () => {
      const configurations: Array<[number, number, number]> = [
        // [number of points, size of bounding box, cell size]
        [40, 5, 1],
        [500, 30, 1],
        [800, 200, 3],
        [300, 2, 0.25],
      ];

      test('radius and shell queries match a brute-force search', () => {
        const index = new SpatialIndex(dim);
        for (const [count, size, cellSize] of configurations) {
          const positions = Float64Array.from(
            { length: dim * count },
            () => (random() - 0.5) * size
          );
          index.build(positions, count, cellSize);
          expect(index.size).toBe(count);

          for (let n = 0; n < 30; n++) {
            const q = Array.from(
              { length: dim },
              () => (random() - 0.5) * size * 1.2
            );
            // Small radii use the grid, large ones the linear scan
            const outer = random() * size * (n % 3 === 0 ? 1 : 0.2);
            const inner = n % 2 === 0 ? 0 : outer * random();
            expect(collectShell(index, q, inner, outer)).toEqual(
              bruteShell(positions, dim, count, q, inner, outer)
            );
          }
        }
      });

      test('nearest-point queries match a brute-force search', () => {
        const index = new SpatialIndex(dim);
        for (const [count, size, cellSize] of configurations) {
          const positions = Float64Array.from(
            { length: dim * count },
            () => (random() - 0.5) * size
          );
          index.build(positions, count, cellSize);

          for (let n = 0; n < 50; n++) {
            const q = Array.from(
              { length: dim },
              () => (random() - 0.5) * size
            );
            const maxRadius = random() * cellSize * (n % 5 === 0 ? 50 : 3);
            const expected = bruteNearest(positions, dim, count, q, maxRadius);
            expect(index.nearest(q[0], q[1], q[2] ?? 0, maxRadius)).toBe(
              expected
            );

            const [found, distance] = index.nearestWithDistance(
              q[0],
              q[1],
              q[2] ?? 0,
              maxRadius
            );
            expect(found).toBe(expected);
            if (expected < 0) {
              expect(distance).toBe(Number.POSITIVE_INFINITY);
            } else {
              expect(distance).toBe(
                Math.sqrt(distanceSq(positions, dim, expected, q))
              );
            }
          }
        }
      });

      test('close-pair queries match a brute-force search', () => {
        const index = new SpatialIndex(dim);
        for (const [count, size, cellSize] of configurations) {
          const positions = Float64Array.from(
            { length: dim * count },
            () => (random() - 0.5) * size
          );
          index.build(positions, count, cellSize);

          for (const radius of [cellSize * 0.7, cellSize, cellSize * 2.5]) {
            const found: string[] = [];
            index.forEachPairWithin(radius, (i, j) => {
              expect(i).toBeLessThan(j);
              found.push(`${i}-${j}`);
            });
            expect(found.sort()).toEqual(
              brutePairs(positions, dim, count, radius).sort()
            );
          }
        }
      });
    });
  }

  test('leaves out excluded points and points with non-finite coordinates', () => {
    const positions = Float64Array.from([
      0,
      0,
      0,
      0.5,
      0,
      0,
      Number.NaN,
      0,
      0,
      0.2,
      0,
      0,
    ]);
    const index = new SpatialIndex(3).build(positions, 4, 1, (i) => i !== 1);
    expect(index.size).toBe(2);
    expect(index.has(0)).toBe(true);
    expect(index.has(1)).toBe(false);
    expect(index.has(2)).toBe(false);
    expect(collectShell(index, [0, 0, 0], 0, 10)).toEqual([0, 3]);

    const pairs: number[][] = [];
    index.forEachPairWithin(1, (i, j) => pairs.push([i, j]));
    expect(pairs).toEqual([[0, 3]]);
  });

  test('handles coordinates on the two sides of the 32-bit cell index limit', () => {
    const positions = Float64Array.from([
      2 ** 31 - 0.25,
      0,
      2 ** 31 + 0.25,
      0,
      -(2 ** 31),
      0,
    ]);
    const index = new SpatialIndex(2).build(positions, 3, 1);
    expect(index.nearest(2 ** 31 + 0.2, 0, 0, 1)).toBe(1);
    expect(collectShell(index, [2 ** 31, 0], 0, 1)).toEqual([0, 1]);

    const pairs: number[][] = [];
    index.forEachPairWithin(1, (i, j) => pairs.push([i, j]));
    expect(pairs).toEqual([[0, 1]]);
  });

  test('reuses its buffers when rebuilt with fewer points', () => {
    const index = new SpatialIndex(2);
    index.build(Float64Array.from([0, 0, 1, 1, 2, 2, 3, 3]), 4, 1);
    index.build(Float64Array.from([10, 10, 10.5, 10]), 2, 1);
    expect(index.size).toBe(2);
    expect(collectShell(index, [0, 0], 0, 100)).toEqual([0, 1]);
    expect(index.nearest(0, 0, 0, 2)).toBe(-1);
    expect(index.nearest(10.4, 10, 0, 2)).toBe(1);
  });

  test('prefers the lowest index among equally near points', () => {
    const index = new SpatialIndex(2).build(
      Float64Array.from([1, 0, -1, 0, 0, 1]),
      3,
      1
    );
    expect(index.nearest(0, 0, 0, 2)).toBe(0);
  });

  test('handles empty indices and invalid arguments', () => {
    const index = new SpatialIndex(3).build(new Float64Array(0), 0, 1);
    expect(index.size).toBe(0);
    expect(index.nearest(0, 0, 0, 10)).toBe(-1);
    expect(index.nearestWithDistance(0, 0, 0, 10)).toEqual([
      -1,
      Number.POSITIVE_INFINITY,
    ]);
    expect(collectShell(index, [0, 0, 0], 0, 10)).toEqual([]);

    expect(() => index.build(new Float64Array(3), 1, 0)).toThrow(RangeError);
    expect(() => index.build(new Float64Array(3), 1, Number.NaN)).toThrow(
      RangeError
    );
    expect(() => index.build(new Float64Array(2), 1, 1)).toThrow(RangeError);
  });
});
