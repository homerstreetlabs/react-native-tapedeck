import type { SleepTimerMode, SleepTimerStatus } from './interfaces';

/**
 * Validate a `SleepTimerMode` and return a normalized copy. Throws on
 * invalid input so the caller can surface a useful error to the JS side
 * before crossing the bridge.
 */
export function validateSleepTimerMode(mode: SleepTimerMode): SleepTimerMode {
  if (mode == null || typeof mode !== 'object') {
    throw new TypeError('SleepTimerMode must be an object or null');
  }
  if (mode.type === 'duration') {
    if (typeof mode.ms !== 'number' || !Number.isFinite(mode.ms)) {
      throw new TypeError(
        'SleepTimerMode.duration: `ms` must be a finite number'
      );
    }
    if (mode.ms <= 0) {
      throw new RangeError(
        'SleepTimerMode.duration: `ms` must be greater than 0'
      );
    }
    if (mode.fadeMs !== undefined) {
      if (typeof mode.fadeMs !== 'number' || !Number.isFinite(mode.fadeMs)) {
        throw new TypeError(
          'SleepTimerMode.duration: `fadeMs` must be a finite number'
        );
      }
      if (mode.fadeMs < 0) {
        throw new RangeError('SleepTimerMode.duration: `fadeMs` must be >= 0');
      }
      if (mode.fadeMs > mode.ms) {
        throw new RangeError(
          'SleepTimerMode.duration: `fadeMs` must be <= `ms`'
        );
      }
    }
    return {
      type: 'duration',
      ms: mode.ms,
      ...(mode.fadeMs !== undefined ? { fadeMs: mode.fadeMs } : {}),
    };
  }
  if (mode.type === 'endOfTrack') {
    const tracksRemaining = mode.tracksRemaining ?? 1;
    if (
      typeof tracksRemaining !== 'number' ||
      !Number.isInteger(tracksRemaining) ||
      tracksRemaining < 1
    ) {
      throw new RangeError(
        'SleepTimerMode.endOfTrack: `tracksRemaining` must be a positive integer'
      );
    }
    if (mode.fadeMs !== undefined) {
      if (typeof mode.fadeMs !== 'number' || !Number.isFinite(mode.fadeMs)) {
        throw new TypeError(
          'SleepTimerMode.endOfTrack: `fadeMs` must be a finite number'
        );
      }
      if (mode.fadeMs < 0) {
        throw new RangeError(
          'SleepTimerMode.endOfTrack: `fadeMs` must be >= 0'
        );
      }
    }
    return {
      type: 'endOfTrack',
      tracksRemaining,
      ...(mode.fadeMs !== undefined ? { fadeMs: mode.fadeMs } : {}),
    };
  }
  throw new TypeError(
    `SleepTimerMode.type must be 'duration' or 'endOfTrack' (got ${
      // @ts-expect-error -- runtime guard for invalid input
      String(mode.type)
    })`
  );
}

/**
 * Serialize a normalized `SleepTimerMode` for the bridge. Currently a
 * shallow copy, but isolated here so we can adjust the wire format
 * without touching call sites.
 */
export function serializeSleepTimerMode(
  mode: SleepTimerMode
): Record<string, unknown> {
  if (mode.type === 'duration') {
    const out: Record<string, unknown> = { type: 'duration', ms: mode.ms };
    if (mode.fadeMs !== undefined) out.fadeMs = mode.fadeMs;
    return out;
  }
  const out: Record<string, unknown> = {
    type: 'endOfTrack',
    tracksRemaining: mode.tracksRemaining ?? 1,
  };
  if (mode.fadeMs !== undefined) out.fadeMs = mode.fadeMs;
  return out;
}

/**
 * Parse a status object from the native side into a typed
 * `SleepTimerStatus`. Defensive against missing/unexpected fields.
 */
export function parseSleepTimerStatus(raw: unknown): SleepTimerStatus {
  if (!raw || typeof raw !== 'object') {
    return { active: false };
  }
  const obj = raw as Record<string, unknown>;
  const active = obj.active === true;
  if (!active) {
    return { active: false };
  }
  const status: SleepTimerStatus = { active: true };
  const mode = obj.mode;
  if (mode && typeof mode === 'object') {
    const m = mode as Record<string, unknown>;
    if (m.type === 'duration' && typeof m.ms === 'number') {
      status.mode = {
        type: 'duration',
        ms: m.ms,
        ...(typeof m.fadeMs === 'number' ? { fadeMs: m.fadeMs } : {}),
      };
    } else if (m.type === 'endOfTrack') {
      status.mode = {
        type: 'endOfTrack',
        tracksRemaining:
          typeof m.tracksRemaining === 'number' ? m.tracksRemaining : 1,
        ...(typeof m.fadeMs === 'number' ? { fadeMs: m.fadeMs } : {}),
      };
    }
  }
  if (typeof obj.remainingMs === 'number') {
    status.remainingMs = obj.remainingMs;
  }
  return status;
}

/**
 * Pure-JS helper used by tests and by the native bridge layer to
 * compute the remaining ms for a `duration` timer given an arm time
 * and a "now" timestamp.
 */
export function computeRemainingMs(
  durationMs: number,
  armedAtMs: number,
  nowMs: number
): number {
  const elapsed = nowMs - armedAtMs;
  return Math.max(0, durationMs - elapsed);
}

/**
 * Compute the `x²` fade-curve volume multiplier given how far into the
 * fade we are. Returns a number in `[0, 1]` to multiply the original
 * volume by.
 *
 * `fadeProgress` is 0 at fade start (full volume) and 1 at fade end
 * (silent). The curve is `(1 - p)²` so the perceived loudness drops
 * roughly linearly while the linear-volume scale drops fast at the
 * end, which sounds smoother than a linear fade.
 */
export function fadeMultiplier(fadeProgress: number): number {
  const p = Math.max(0, Math.min(1, fadeProgress));
  const inv = 1 - p;
  return inv * inv;
}
