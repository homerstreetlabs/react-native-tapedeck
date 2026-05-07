import {
  computeRemainingMs,
  fadeMultiplier,
  parseSleepTimerStatus,
  serializeSleepTimerMode,
  validateSleepTimerMode,
} from '../sleepTimer';

describe('validateSleepTimerMode', () => {
  describe('duration', () => {
    it('accepts a positive ms value', () => {
      expect(validateSleepTimerMode({ type: 'duration', ms: 1000 })).toEqual({
        type: 'duration',
        ms: 1000,
      });
    });

    it('preserves an optional fadeMs', () => {
      expect(
        validateSleepTimerMode({ type: 'duration', ms: 5000, fadeMs: 1000 })
      ).toEqual({ type: 'duration', ms: 5000, fadeMs: 1000 });
    });

    it('rejects ms = 0', () => {
      expect(() => validateSleepTimerMode({ type: 'duration', ms: 0 })).toThrow(
        RangeError
      );
    });

    it('rejects negative ms', () => {
      expect(() =>
        validateSleepTimerMode({ type: 'duration', ms: -10 })
      ).toThrow(RangeError);
    });

    it('rejects non-finite ms', () => {
      expect(() =>
        validateSleepTimerMode({
          type: 'duration',
          ms: Number.POSITIVE_INFINITY,
        })
      ).toThrow(TypeError);
    });

    it('rejects fadeMs > ms', () => {
      expect(() =>
        validateSleepTimerMode({
          type: 'duration',
          ms: 100,
          fadeMs: 1000,
        })
      ).toThrow(RangeError);
    });

    it('rejects negative fadeMs', () => {
      expect(() =>
        validateSleepTimerMode({
          type: 'duration',
          ms: 1000,
          fadeMs: -5,
        })
      ).toThrow(RangeError);
    });
  });

  describe('endOfTrack', () => {
    it('defaults tracksRemaining to 1', () => {
      expect(validateSleepTimerMode({ type: 'endOfTrack' })).toEqual({
        type: 'endOfTrack',
        tracksRemaining: 1,
      });
    });

    it('preserves a positive integer tracksRemaining', () => {
      expect(
        validateSleepTimerMode({ type: 'endOfTrack', tracksRemaining: 3 })
      ).toEqual({ type: 'endOfTrack', tracksRemaining: 3 });
    });

    it('rejects tracksRemaining = 0', () => {
      expect(() =>
        validateSleepTimerMode({ type: 'endOfTrack', tracksRemaining: 0 })
      ).toThrow(RangeError);
    });

    it('rejects fractional tracksRemaining', () => {
      expect(() =>
        validateSleepTimerMode({ type: 'endOfTrack', tracksRemaining: 1.5 })
      ).toThrow(RangeError);
    });

    it('preserves fadeMs', () => {
      expect(
        validateSleepTimerMode({
          type: 'endOfTrack',
          tracksRemaining: 1,
          fadeMs: 2000,
        })
      ).toEqual({ type: 'endOfTrack', tracksRemaining: 1, fadeMs: 2000 });
    });
  });

  it('rejects an unknown type', () => {
    expect(() =>
      // @ts-expect-error - intentionally invalid
      validateSleepTimerMode({ type: 'foo', ms: 1000 })
    ).toThrow(TypeError);
  });

  it('rejects null/undefined', () => {
    // @ts-expect-error - intentionally invalid
    expect(() => validateSleepTimerMode(null)).toThrow(TypeError);
    // @ts-expect-error - intentionally invalid
    expect(() => validateSleepTimerMode(undefined)).toThrow(TypeError);
  });
});

describe('serializeSleepTimerMode', () => {
  it('serializes a duration mode without fade', () => {
    expect(serializeSleepTimerMode({ type: 'duration', ms: 1000 })).toEqual({
      type: 'duration',
      ms: 1000,
    });
  });

  it('serializes a duration mode with fade', () => {
    expect(
      serializeSleepTimerMode({ type: 'duration', ms: 1000, fadeMs: 250 })
    ).toEqual({ type: 'duration', ms: 1000, fadeMs: 250 });
  });

  it('serializes an endOfTrack mode and fills tracksRemaining', () => {
    expect(serializeSleepTimerMode({ type: 'endOfTrack' })).toEqual({
      type: 'endOfTrack',
      tracksRemaining: 1,
    });
  });
});

describe('parseSleepTimerStatus', () => {
  it('returns inactive for a missing payload', () => {
    expect(parseSleepTimerStatus(null)).toEqual({ active: false });
    expect(parseSleepTimerStatus(undefined)).toEqual({ active: false });
    expect(parseSleepTimerStatus('garbage')).toEqual({ active: false });
  });

  it('parses an active duration timer', () => {
    expect(
      parseSleepTimerStatus({
        active: true,
        mode: { type: 'duration', ms: 60000 },
        remainingMs: 12345,
      })
    ).toEqual({
      active: true,
      mode: { type: 'duration', ms: 60000 },
      remainingMs: 12345,
    });
  });

  it('parses an active endOfTrack timer with no remainingMs', () => {
    expect(
      parseSleepTimerStatus({
        active: true,
        mode: { type: 'endOfTrack', tracksRemaining: 2 },
      })
    ).toEqual({
      active: true,
      mode: { type: 'endOfTrack', tracksRemaining: 2 },
    });
  });

  it('drops malformed mode but keeps active', () => {
    expect(
      parseSleepTimerStatus({ active: true, mode: { type: 'bogus' } })
    ).toEqual({ active: true });
  });
});

describe('computeRemainingMs', () => {
  it('returns full duration when armedAt == now', () => {
    expect(computeRemainingMs(1000, 100, 100)).toBe(1000);
  });

  it('counts down monotonically', () => {
    expect(computeRemainingMs(1000, 0, 250)).toBe(750);
    expect(computeRemainingMs(1000, 0, 999)).toBe(1);
    expect(computeRemainingMs(1000, 0, 1000)).toBe(0);
  });

  it('clamps to 0 once the timer has elapsed', () => {
    expect(computeRemainingMs(1000, 0, 5000)).toBe(0);
  });

  it('handles a replaced (re-armed) timer', () => {
    // First arming
    const t0 = 1000;
    expect(computeRemainingMs(5000, t0, t0 + 1000)).toBe(4000);
    // Replacement at t0 + 1000 with a fresh 2000ms timer:
    const t1 = t0 + 1000;
    expect(computeRemainingMs(2000, t1, t1)).toBe(2000);
    expect(computeRemainingMs(2000, t1, t1 + 1000)).toBe(1000);
    // The old timer is no longer relevant — we only ever query the
    // currently-armed timer.
  });
});

describe('fadeMultiplier (x² curve)', () => {
  it('returns 1 at the start of the fade', () => {
    expect(fadeMultiplier(0)).toBe(1);
  });

  it('returns 0 at the end of the fade', () => {
    expect(fadeMultiplier(1)).toBe(0);
  });

  it('uses an x² (quadratic) curve, not linear', () => {
    // Linear at p=0.5 would be 0.5; quadratic (1-p)^2 = 0.25
    expect(fadeMultiplier(0.5)).toBeCloseTo(0.25, 5);
    expect(fadeMultiplier(0.25)).toBeCloseTo(0.5625, 5);
    expect(fadeMultiplier(0.75)).toBeCloseTo(0.0625, 5);
  });

  it('clamps out-of-range progress', () => {
    expect(fadeMultiplier(-0.5)).toBe(1);
    expect(fadeMultiplier(1.5)).toBe(0);
  });
});
