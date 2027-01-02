/**
 * Seeded pseudo-random number generators.
 *
 * The generators in this module are meant for reproducible results in
 * algorithms and tests. They are not suitable for cryptographic purposes.
 */

/** A function that returns a random number in the range [0; 1) on every call */
export type RandomNumberGenerator = () => number;

/** Names of the supported random number generator algorithms */
export type RandomNumberGeneratorAlgorithm = 'mulberry32';

/**
 * Mulberry32, a small and fast generator with a 32-bit state.
 */
function mulberry32(seed: number): RandomNumberGenerator {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Creates a seeded random number generator with the given algorithm.
 *
 * @param algorithm - the name of the algorithm to use
 * @param seed - the seed of the generator. Generators created with the same
 *        algorithm and seed return the same sequence of numbers.
 * @returns a function that returns a new random number in the range [0; 1)
 *          on every call
 */
export function createRandom(
  algorithm: RandomNumberGeneratorAlgorithm,
  seed: number
): RandomNumberGenerator {
  switch (algorithm) {
    case 'mulberry32':
      return mulberry32(seed);

    default:
      throw new Error(`Unknown random number generator: ${String(algorithm)}`);
  }
}
