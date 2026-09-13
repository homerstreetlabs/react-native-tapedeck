import type {
  Event,
  EventPayloadByEvent,
} from '@anojht/react-native-audio-player';

export type ScenarioPlatform = 'ios' | 'android' | 'web';

export interface RecordedEvent {
  event: Event;
  atMs: number;
  payload: unknown;
}

export interface StepRecord {
  name: string;
  durationMs: number;
  value?: unknown;
  error?: string;
}

export interface CheckRecord {
  name: string;
  pass: boolean;
  detail?: unknown;
}

export interface LogRecord {
  atMs: number;
  message: string;
  data?: unknown;
}

export interface ScenarioResult {
  name: string;
  platform: ScenarioPlatform;
  passed: boolean;
  durationMs: number;
  steps: StepRecord[];
  checks: CheckRecord[];
  events: RecordedEvent[];
  logs: LogRecord[];
  error: string | null;
}

export interface ScenarioContext {
  platform: ScenarioPlatform;
  params: Record<string, unknown>;
  step<T>(name: string, fn: () => Promise<T> | T): Promise<T>;
  check(name: string, pass: boolean, detail?: unknown): void;
  wait(ms: number): Promise<void>;
  /**
   * Resolves with the payload of the first matching event emitted after the
   * call, or `undefined` after `timeoutMs`. Call it before the action that
   * emits the event.
   */
  waitForEvent<E extends Event>(
    event: E,
    predicate?: (payload: EventPayloadByEvent[E]) => boolean,
    timeoutMs?: number
  ): Promise<EventPayloadByEvent[E] | undefined>;
  events(): RecordedEvent[];
  log(message: string, data?: unknown): void;
}

export type Scenario = (t: ScenarioContext) => Promise<void>;
