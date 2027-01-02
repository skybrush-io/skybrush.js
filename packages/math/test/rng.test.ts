import { createRandom } from '../dist/rng.js';

describe('createRandom', () => {
  test('produces the reference Mulberry32 sequence', () => {
    const random = createRandom('mulberry32', 1);

    expect(random()).toBe(0.6270739405881613);
    expect(random()).toBe(0.002735721180215478);
    expect(random()).toBe(0.5274470399599522);
  });

  test('returns the same sequence for the same seed', () => {
    const a = createRandom('mulberry32', 42);
    const b = createRandom('mulberry32', 42);

    for (let i = 0; i < 100; i++) {
      expect(a()).toBe(b());
    }
  });

  test('returns different sequences for different seeds', () => {
    const a = createRandom('mulberry32', 1);
    const b = createRandom('mulberry32', 2);

    expect(a()).not.toBe(b());
  });

  test('returns numbers in the range [0, 1)', () => {
    const random = createRandom('mulberry32', 7);

    for (let i = 0; i < 10_000; i++) {
      const value = random();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  test('throws for an unknown algorithm', () => {
    expect(() => createRandom('foo' as 'mulberry32', 1)).toThrow(
      'Unknown random number generator: foo'
    );
  });
});
