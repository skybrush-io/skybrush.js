/**
 * @file Detector that finds all pairs of points that are closer to each other
 * than a given distance.
 */

/**
 * Offsets of the neighboring cells in the grid, including the cell itself.
 */
const NEIGHBOR_OFFSETS: ReadonlyArray<readonly [number, number, number]> =
  (() => {
    const result: Array<[number, number, number]> = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dz = -1; dz <= 1; dz++) {
          result.push([dx, dy, dz]);
        }
      }
    }

    return result;
  })();

/**
 * Hashes the integer coordinates of a grid cell into a bucket index of a hash
 * table whose size is a power of two.
 */
function hashCell(x: number, y: number, z: number, mask: number): number {
  return (
    (Math.imul(x, 73_856_093) ^
      Math.imul(y, 19_349_663) ^
      Math.imul(z, 83_492_791)) &
    mask
  );
}

/**
 * Finds all pairs of points that are closer to each other than a given
 * distance.
 *
 * The points are sorted into a uniform grid with a cell size equal to the
 * distance threshold. Two points closer than the threshold must be in the
 * same or in neighboring cells. The expected running time is linear in the
 * number of points as long as the points are not packed densely.
 *
 * The detector reuses its internal buffers between calls. It does not
 * allocate memory unless the number of points grows.
 */
export class ProximityDetector {
  // Cell coordinates are stored as doubles. Int32 storage would wrap around
  // for large coordinates or small thresholds, and pairs in two neighboring
  // cells on the two sides of the wrap-around point would be missed.
  private _cells = new Float64Array(0);
  private _heads = new Int32Array(0);
  private _next = new Int32Array(0);

  /**
   * Finds all pairs of points that are closer to each other than the given
   * distance, and marks the points involved in the given result array.
   *
   * @param positions  the coordinates of the points, three numbers per point
   * @param count  the number of points
   * @param minDistance  the distance threshold
   * @param include  optional function that returns whether the point with
   *        the given index should be considered. All points are considered
   *        when omitted.
   * @param result  array that receives 1 for each point that is too close to
   *        another one, and 0 for all other points
   */
  findPointsTooClose(
    positions: Float64Array,
    count: number,
    minDistance: number,
    include: ((index: number) => boolean) | undefined,
    result: Uint8Array
  ): void {
    result.fill(0, 0, count);

    if (!(minDistance > 0) || !Number.isFinite(minDistance) || count < 2) {
      return;
    }

    this._ensureCapacity(count);

    const cells = this._cells;
    const heads = this._heads;
    const next = this._next;
    const mask = heads.length - 1;
    const minDistanceSq = minDistance * minDistance;

    heads.fill(-1);

    for (let i = 0; i < count; i++) {
      const x = positions[3 * i];
      const y = positions[3 * i + 1];
      const z = positions[3 * i + 2];

      if (
        (include !== undefined && !include(i)) ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z)
      ) {
        next[i] = -2;
        continue;
      }

      const cx = Math.floor(x / minDistance);
      const cy = Math.floor(y / minDistance);
      const cz = Math.floor(z / minDistance);
      const bucket = hashCell(cx, cy, cz, mask);

      cells[3 * i] = cx;
      cells[3 * i + 1] = cy;
      cells[3 * i + 2] = cz;
      next[i] = heads[bucket];
      heads[bucket] = i;
    }

    for (let i = 0; i < count; i++) {
      if (next[i] === -2) {
        continue;
      }

      const cx = cells[3 * i];
      const cy = cells[3 * i + 1];
      const cz = cells[3 * i + 2];

      for (const [dx, dy, dz] of NEIGHBOR_OFFSETS) {
        const nx = cx + dx;
        const ny = cy + dy;
        const nz = cz + dz;

        // Different cells may share a bucket. Checking the cell coordinates
        // ensures that each pair is examined only once.
        let j = heads[hashCell(nx, ny, nz, mask)];
        while (j >= 0) {
          if (
            j > i &&
            cells[3 * j] === nx &&
            cells[3 * j + 1] === ny &&
            cells[3 * j + 2] === nz
          ) {
            const ddx = positions[3 * i] - positions[3 * j];
            const ddy = positions[3 * i + 1] - positions[3 * j + 1];
            const ddz = positions[3 * i + 2] - positions[3 * j + 2];
            if (ddx * ddx + ddy * ddy + ddz * ddz < minDistanceSq) {
              result[i] = 1;
              result[j] = 1;
            }
          }

          j = next[j];
        }
      }
    }
  }

  private _ensureCapacity(count: number) {
    if (this._next.length >= count) {
      return;
    }

    let tableSize = 1;
    while (tableSize < 2 * count) {
      tableSize *= 2;
    }

    this._cells = new Float64Array(3 * count);
    this._heads = new Int32Array(tableSize);
    this._next = new Int32Array(count);
  }
}
