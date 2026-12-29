import { useEffect, useRef } from 'react';
import {
  clearHarmonicInterval,
  setHarmonicInterval,
} from 'set-harmonic-interval';

const useHarmonicIntervalFn = (fn: () => void, delay: number | null = 0) => {
  const latestCallbackRef = useRef<() => void>(() => {
    /* do nothing */
  });

  useEffect(() => {
    latestCallbackRef.current = fn;
  });

  useEffect(() => {
    if (delay !== null) {
      const interval = setHarmonicInterval(() => {
        latestCallbackRef.current();
      }, delay);
      return () => {
        clearHarmonicInterval(interval);
      };
    }

    return undefined;
  }, [delay]);
};

export default useHarmonicIntervalFn;
