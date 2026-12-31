/**
 * @file Detector that finds all pairs of points that are closer to each other
 * than a given distance.
 */

import { SpatialIndex } from './spatial-index.js';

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
export class Proximit yDetector {
  private readonly _index = new SpatialIndex(3);
  private _result: Uint8Array = new Uint8Array(0);
  private _minDistanceSq = 0;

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

    this._result = result;
    this._minDistanceSq = minDistance * minDistance;
    this._index
      .build(positions, count, minDistance, include)
      .forEachPairWithin(minDistance, this._markPair);
  }

  // Pairs exactly at the threshold are within the radius of the index but
  // are not too close
  private readonly _markPair = (
    first: number,
    second: number,
    distanceSq: number
  ): void => {
    if (distanceSq < this._minDistanceSq) {
      this._result[first] = 1;
      this._result[second] = 1;
    }
  };
}
