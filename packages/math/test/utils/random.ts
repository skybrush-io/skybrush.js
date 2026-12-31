/**
 * Creates a deterministic pseudo-random number generator for reproducible
 * tests. The generator returns numbers in the range [0, 1).
 */
export function createRandomGenerator(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}
