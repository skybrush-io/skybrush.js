/**
 * @file Spatial index of 2D or 3D points based on a hashed uniform grid.
 */

/**
 * Callback that receives the index of a point and its squared distance from
 * the query point.
 */
export type SpatialIndexPointCallback = (
  index: number,
  distanceSquared: number
) => void;

/**
 * Callback that receives the indices of two points and their squared
 * distance. The first index is always smaller than the second one.
 */
export type SpatialIndexPairCallback = (
  first: number,
  second: number,
  distanceSquared: number
) => void;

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
 * Spatial index of 2D or 3D points for radius, shell, nearest-neighbor and
 * close-pair queries.
 *
 * The points are sorted into a uniform grid. The grid is stored in a hash
 * table, so the coordinates of the points are not limited to a bounding box,
 * and empty space has zero runtime cost. Queries visit only the cells that
 * overlap the query region. The queries are fast when the query radius is
 * comparable to the cell size, so use a cell size that is approximately
 * equal to the typical query radius or the typical spacing of the input
 * points. For nearest-neighbor checks in a drone show, the safety distance
 * is a good starting point.
 *
 * The index is built with `build()` and can be rebuilt any time. Rebuilding
 * reuses the internal buffers and does not allocate memory unless the number
 * of points grows, which makes the index suitable for real-time use even in
 * tight animation loops.
 */
export class SpatialIndex {
  /** Number of dimensions of the indexed points */
  readonly dimensions: 2 | 3;

  /** Flat array of the coordinates of the points stored in the index */
  private _positions: ArrayLike<number> = [];

  /** The total number of points that were used to build the index */
  private _count = 0;

  /**
   * The number of points in the index, not including the ones that the predicate
   * did not match.
   */
  private _size = 0;

  /** The cell size used in the most recent build of the index */
  private _cellSize = 1;

  /**
   * Bitmask that is used with the calculated hash to decide the index of the bucket
   * in which a point is placed.
   */
  private _mask = 0;

  // Range of the cell coordinates of the indexed points. Queries are clamped
  // to this range.
  private readonly _minCell = new Float64Array(3);
  private readonly _maxCell = new Float64Array(3);

  // State of the nearest-point search, kept in fields to avoid allocating a
  // closure for every query
  private _best = -1;
  private _bestDistanceSq = 0;

  // Cell coordinates are stored as doubles. Int32 storage would wrap around
  // for large coordinates or small cell sizes, and the points in two
  // neighboring cells on the two sides of the wrap-around point would not be
  // considered neighbors.
  private _cells = new Float64Array(0);
  private _bucketOf = new Int32Array(0);
  private _bucketStart = new Int32Array(1);
  private _items = new Int32Array(0);

  constructor(dimensions: 2 | 3 = 3) {
    this.dimensions = dimensions;
  }

  /** The cell size used in the most recent build */
  get cellSize(): number {
    return this._cellSize;
  }

  /**
   * The number of points in the index, not counting the ones that the filter
   * predicate did not match.
   */
  get size(): number {
    return this._size;
  }

  /**
   * Builds the index from the given points, replacing its earlier contents.
   *
   * @param positions - the coordinates of the points, in a flat array
   * @param count - the number of points
   * @param cellSize - the size of the grid cells
   * @param include - optional predicate that returns whether the point with
   *        the given index should be indexed
   */
  build(
    positions: ArrayLike<number>,
    count: number,
    cellSize: number,
    include?: (index: number) => boolean
  ): this {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError('Cell size must be a positive finite number');
    }

    const dim = this.dimensions;
    if (positions.length < dim * count) {
      throw new RangeError('Not enough coordinates for the given point count');
    }

    this._ensureCapacity(count);
    this._positions = positions;
    this._count = count;
    this._cellSize = cellSize;

    const cells = this._cells;
    const bucketOf = this._bucketOf;
    const tableSize = this._bucketStart.length - 1;
    const mask = tableSize - 1;
    const bucketStart = this._bucketStart;
    this._mask = mask;

    bucketStart.fill(0);
    this._minCell.fill(Infinity);
    this._maxCell.fill(-Infinity);
    let size = 0;

    for (let i = 0; i < count; i++) {
      const x = positions[dim * i];
      const y = positions[dim * i + 1];
      const z = dim === 3 ? positions[dim * i + 2] : 0;

      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(z) ||
        (include !== undefined && !include(i))
      ) {
        bucketOf[i] = -1;
        continue;
      }

      const cx = Math.floor(x / cellSize);
      const cy = Math.floor(y / cellSize);
      const cz = Math.floor(z / cellSize);
      const bucket = hashCell(cx, cy, cz, mask);

      cells[3 * i] = cx;
      cells[3 * i + 1] = cy;
      cells[3 * i + 2] = cz;
      bucketOf[i] = bucket;
      bucketStart[bucket + 1]++;
      this._extendCellRange(cx, cy, cz);
      size++;
    }

    // Counting sort of the points by bucket. The points of a bucket end up
    // next to each other in `_items`, between `bucketStart[bucket]` and
    // `bucketStart[bucket + 1]`.
    for (let b = 0; b < tableSize; b++) {
      bucketStart[b + 1] += bucketStart[b];
    }

    const items = this._items;
    for (let i = 0; i < count; i++) {
      const bucket = bucketOf[i];
      if (bucket >= 0) {
        items[bucketStart[bucket]++] = i;
      }
    }

    // The fill pointers now hold the end of each bucket; shift them back
    for (let b = tableSize; b > 0; b--) {
      bucketStart[b] = bucketStart[b - 1];
    }

    bucketStart[0] = 0;
    this._size = size;
    return this;
  }

  /**
   * Returns the squared distance between the point with the given index and
   * the given coordinates.
   */
  distanceSquaredTo(index: number, x: number, y: number, z = 0): number {
    const positions = this._positions;
    const dim = this.dimensions;
    const dx = positions[dim * index] - x;
    const dy = positions[dim * index + 1] - y;
    const dz = dim === 3 ? positions[dim * index + 2] - z : 0;
    return dx * dx + dy * dy + dz * dz;
  }

  /**
   * Calls the callback for every point whose distance from the query point
   * is at most `radius`.
   */
  forEachWithin(
    x: number,
    y: number,
    z: number,
    radius: number,
    callback: SpatialIndexPointCallback
  ): void {
    this.forEachInShell(x, y, z, 0, radius, callback);
  }

  /**
   * Calls the callback for every point whose distance from the query point
   * is between `inner` and `outer`, inclusive.
   */
  forEachInShell(
    x: number,
    y: number,
    z: number,
    inner: number,
    outer: number,
    callback: SpatialIndexPointCallback
  ): void {
    if (this._size === 0 || !(outer >= 0) || !(outer >= inner)) {
      return;
    }

    const dim = this.dimensions;
    const lo2 = inner > 0 ? inner * inner : 0;
    const hi2 = outer * outer;

    // Fall back to a linear scan if the query region spans far more cells
    // than there are points
    const cell = this._cellSize;
    const span = Math.floor((2 * outer) / cell) + 2;
    if (span ** dim > 4 * this._size + 64) {
      this._scan(x, y, z, lo2, hi2, callback);
      return;
    }

    if (dim === 2) {
      z = 0;
    }

    const iy0 = Math.max(this._minCell[1], Math.floor((y - outer) / cell));
    const iy1 = Math.min(this._maxCell[1], Math.floor((y + outer) / cell));
    const iz0 = Math.max(this._minCell[2], Math.floor((z - outer) / cell));
    const iz1 = Math.min(this._maxCell[2], Math.floor((z + outer) / cell));

    for (let iz = iz0; iz <= iz1; iz++) {
      // Distance from the query point to the nearest and the farthest point
      // of the slab of cells with this Z index
      let nearZ = 0;
      let farZ = 0;
      if (dim === 3) {
        const lo = iz * cell;
        const hi = lo + cell;
        nearZ = z < lo ? lo - z : z > hi ? z - hi : 0;
        farZ = Math.max(Math.abs(z - lo), Math.abs(z - hi));
      }

      for (let iy = iy0; iy <= iy1; iy++) {
        const lo = iy * cell;
        const hi = lo + cell;
        const nearY = y < lo ? lo - y : y > hi ? y - hi : 0;
        const farY = Math.max(Math.abs(y - lo), Math.abs(y - hi));
        const near2 = nearY * nearY + nearZ * nearZ;
        if (near2 > hi2) {
          continue;
        }

        // Every point of this row of cells that is closer than xInner to
        // the query point along the X axis is inside the inner sphere, so
        // the shell may cross the row in two separate intervals
        const far2 = farY * farY + farZ * farZ;
        const xOuter = Math.sqrt(hi2 - near2);
        const xInner = lo2 > far2 ? Math.sqrt(lo2 - far2) : 0;
        const left = Math.max(
          this._minCell[0],
          Math.floor((x - xOuter) / cell)
        );
        const right = Math.min(
          this._maxCell[0],
          Math.floor((x + xOuter) / cell)
        );
        const gapStart = Math.floor((x - xInner) / cell) + 1;
        const gapEnd = Math.floor((x + xInner) / cell) - 1;

        for (let ix = left; ix <= right; ix++) {
          if (ix >= gapStart && ix <= gapEnd) {
            ix = gapEnd;
            continue;
          }

          this._visitCell(ix, iy, iz, x, y, z, lo2, hi2, callback);
        }
      }
    }
  }

  /**
   * Calls the callback for every pair of points in the index whose distance
   * is at most `radius`. Each pair is reported once, with the smaller index
   * first.
   */
  forEachPairWithin(radius: number, callback: SpatialIndexPairCallback): void {
    if (this._size < 2 || !(radius >= 0)) {
      return;
    }

    const dim = this.dimensions;
    const positions = this._positions;
    const cells = this._cells;
    const bucketOf = this._bucketOf;
    const bucketStart = this._bucketStart;
    const items = this._items;
    const mask = this._mask;
    const radiusSq = radius * radius;
    const reach = Math.ceil(radius / this._cellSize);
    const reachZ = dim === 3 ? reach : 0;

    for (let i = 0; i < this._count; i++) {
      if (bucketOf[i] < 0) {
        continue;
      }

      const cx = cells[3 * i];
      const cy = cells[3 * i + 1];
      const cz = cells[3 * i + 2];
      const xi = positions[dim * i];
      const yi = positions[dim * i + 1];
      const zi = dim === 3 ? positions[dim * i + 2] : 0;

      for (let dz = -reachZ; dz <= reachZ; dz++) {
        const nz = cz + dz;
        for (let dy = -reach; dy <= reach; dy++) {
          const ny = cy + dy;
          for (let dx = -reach; dx <= reach; dx++) {
            const nx = cx + dx;
            const bucket = hashCell(nx, ny, nz, mask);
            const end = bucketStart[bucket + 1];

            // Different cells may share a bucket. Checking the cell
            // coordinates ensures that each pair is examined only once.
            for (let k = bucketStart[bucket]; k < end; k++) {
              const j = items[k];
              if (
                j > i &&
                cells[3 * j] === nx &&
                cells[3 * j + 1] === ny &&
                cells[3 * j + 2] === nz
              ) {
                const ddx = positions[dim * j] - xi;
                const ddy = positions[dim * j + 1] - yi;
                const ddz = dim === 3 ? positions[dim * j + 2] - zi : 0;
                const distanceSq = ddx * ddx + ddy * ddy + ddz * ddz;
                if (distanceSq <= radiusSq) {
                  callback(i, j, distanceSq);
                }
              }
            }
          }
        }
      }
    }
  }

  /**
   * Returns whether the spatial index contains the point with the given index
   * (i.e. the point was not filtered by the filter predicate).
   */
  has(index: number): boolean {
    return index >= 0 && index < this._count && this._bucketOf[index] >= 0;
  }

  /**
   * Returns the index of the point nearest to the query point among the
   * points within `maxRadius`, or -1 if there is no such point. The point with
   * the lowest index wins among equally near points.
   */
  nearest(x: number, y: number, z: number, maxRadius: number): number {
    this._findNearest(x, y, z, maxRadius);
    return this._best;
  }

  /**
   * Returns the index of the point nearest to the query point among the
   * points within `maxRadius`, together with its distance from the query
   * point. Returns `[-1, Infinity]` if there is no such point. The point with
   * the lowest index wins among equally near points.
   */
  nearestWithDistance(
    x: number,
    y: number,
    z: number,
    maxRadius: number
  ): [index: number, distance: number] {
    this._findNearest(x, y, z, maxRadius);
    return this._best < 0
      ? [-1, Number.POSITIVE_INFINITY]
      : [this._best, Math.sqrt(this._bestDistanceSq)];
  }

  /**
   * Finds the point nearest to the query point within `maxRadius`. Stores its
   * index in `_best` (-1 if there is no such point) and its squared distance
   * in `_bestDistanceSq`.
   */
  private _findNearest(
    x: number,
    y: number,
    z: number,
    maxRadius: number
  ): void {
    this._best = -1;
    if (this._size === 0 || !(maxRadius >= 0)) {
      return;
    }

    const dim = this.dimensions;
    const cell = this._cellSize;
    let best = -1;
    let bestDistanceSq = maxRadius * maxRadius;

    const span = Math.floor((2 * maxRadius) / cell) + 2;
    if (span ** dim > 4 * this._size + 64) {
      for (let i = 0; i < this._count; i++) {
        if (this._bucketOf[i] >= 0) {
          const distanceSq = this.distanceSquaredTo(i, x, y, z);
          if (
            distanceSq < bestDistanceSq ||
            (distanceSq === bestDistanceSq && best < 0)
          ) {
            best = i;
            bestDistanceSq = distanceSq;
          }
        }
      }

      this._best = best;
      this._bestDistanceSq = bestDistanceSq;
      return;
    }

    if (dim === 2) {
      z = 0;
    }

    // The cell of the query point usually contains a close point. Finding it
    // first shrinks the region that the rest of the search has to cover.
    this._bestDistanceSq = maxRadius * maxRadius;
    const cx = Math.floor(x / cell);
    const cy = Math.floor(y / cell);
    const cz = dim === 3 ? Math.floor(z / cell) : 0;
    this._nearestInCell(cx, cy, cz, x, y, z);

    const r = Math.sqrt(this._bestDistanceSq);
    const iy0 = Math.max(this._minCell[1], Math.floor((y - r) / cell));
    const iy1 = Math.min(this._maxCell[1], Math.floor((y + r) / cell));
    const iz0 = Math.max(this._minCell[2], Math.floor((z - r) / cell));
    const iz1 = Math.min(this._maxCell[2], Math.floor((z + r) / cell));

    // Cells that cannot contain a point closer than the best one so far are
    // skipped without a lookup
    for (let iz = iz0; iz <= iz1; iz++) {
      let nearZ = 0;
      if (dim === 3) {
        const lo = iz * cell;
        nearZ = z < lo ? lo - z : z > lo + cell ? z - lo - cell : 0;
      }

      for (let iy = iy0; iy <= iy1; iy++) {
        const lo = iy * cell;
        const nearY = y < lo ? lo - y : y > lo + cell ? y - lo - cell : 0;
        const near2 = nearY * nearY + nearZ * nearZ;
        if (near2 > this._bestDistanceSq) {
          continue;
        }

        const half = Math.sqrt(this._bestDistanceSq - near2);
        const left = Math.max(this._minCell[0], Math.floor((x - half) / cell));
        const right = Math.min(this._maxCell[0], Math.floor((x + half) / cell));
        for (let ix = left; ix <= right; ix++) {
          if (ix === cx && iy === cy && iz === cz) {
            continue;
          }

          const colLo = ix * cell;
          const nearX =
            x < colLo ? colLo - x : x > colLo + cell ? x - colLo - cell : 0;
          if (near2 + nearX * nearX <= this._bestDistanceSq) {
            this._nearestInCell(ix, iy, iz, x, y, z);
          }
        }
      }
    }
  }

  private _ensureCapacity(count: number) {
    if (this._bucketOf.length < count) {
      this._cells = new Float64Array(3 * count);
      this._bucketOf = new Int32Array(count);
      this._items = new Int32Array(count);
    }

    let tableSize = 1;
    while (tableSize < 2 * count) {
      tableSize *= 2;
    }

    if (this._bucketStart.length < tableSize + 1) {
      this._bucketStart = new Int32Array(tableSize + 1);
    }
  }

  private _extendCellRange(cx: number, cy: number, cz: number): void {
    const min = this._minCell;
    const max = this._maxCell;
    if (cx < min[0]) min[0] = cx;
    if (cx > max[0]) max[0] = cx;
    if (cy < min[1]) min[1] = cy;
    if (cy > max[1]) max[1] = cy;
    if (cz < min[2]) min[2] = cz;
    if (cz > max[2]) max[2] = cz;
  }

  private _nearestInCell(
    cx: number,
    cy: number,
    cz: number,
    x: number,
    y: number,
    z: number
  ): void {
    const cells = this._cells;
    const items = this._items;
    const bucket = hashCell(cx, cy, cz, this._mask);
    const end = this._bucketStart[bucket + 1];

    for (let k = this._bucketStart[bucket]; k < end; k++) {
      const i = items[k];
      if (
        cells[3 * i] === cx &&
        cells[3 * i + 1] === cy &&
        cells[3 * i + 2] === cz
      ) {
        const distanceSq = this.distanceSquaredTo(i, x, y, z);
        if (
          distanceSq < this._bestDistanceSq ||
          (distanceSq === this._bestDistanceSq &&
            (this._best < 0 || i < this._best))
        ) {
          this._best = i;
          this._bestDistanceSq = distanceSq;
        }
      }
    }
  }

  private _visitCell(
    cx: number,
    cy: number,
    cz: number,
    x: number,
    y: number,
    z: number,
    lo2: number,
    hi2: number,
    callback: SpatialIndexPointCallback
  ): void {
    const dim = this.dimensions;
    const positions = this._positions;
    const cells = this._cells;
    const items = this._items;
    const bucket = hashCell(cx, cy, cz, this._mask);
    const end = this._bucketStart[bucket + 1];

    for (let k = this._bucketStart[bucket]; k < end; k++) {
      const i = items[k];
      if (
        cells[3 * i] === cx &&
        cells[3 * i + 1] === cy &&
        cells[3 * i + 2] === cz
      ) {
        const dx = positions[dim * i] - x;
        const dy = positions[dim * i + 1] - y;
        const dz = dim === 3 ? positions[dim * i + 2] - z : 0;
        const distanceSq = dx * dx + dy * dy + dz * dz;
        if (distanceSq >= lo2 && distanceSq <= hi2) {
          callback(i, distanceSq);
        }
      }
    }
  }

  private _scan(
    x: number,
    y: number,
    z: number,
    lo2: number,
    hi2: number,
    callback: SpatialIndexPointCallback
  ): void {
    for (let i = 0; i < this._count; i++) {
      if (this._bucketOf[i] >= 0) {
        const distanceSq = this.distanceSquaredTo(i, x, y, z);
        if (distanceSq >= lo2 && distanceSq <= hi2) {
          callback(i, distanceSq);
        }
      }
    }
  }
}
