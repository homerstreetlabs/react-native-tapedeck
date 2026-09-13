import { useEffect, useState, type ComponentType } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import TrackPlayer, {
  Event,
  type EventPayloadByEvent,
} from '@anojht/react-native-audio-player';

import { scenarios } from './index';
import type {
  CheckRecord,
  LogRecord,
  RecordedEvent,
  Scenario,
  ScenarioContext,
  ScenarioPlatform,
  ScenarioResult,
  StepRecord,
} from './types';

const PORTS: Record<ScenarioPlatform, number> = {
  ios: 8099,
  android: 8098,
  web: 8097,
};
const UNSUPPORTED_EVENTS: Partial<Record<ScenarioPlatform, readonly Event[]>> =
  {
    ios: [
      Event.PlayerError,
      Event.PlaybackResume,
      Event.RemoteSetRating,
      Event.RemotePlaySearch,
      Event.RemoteSkip,
      Event.AndroidConnectorConnected,
      Event.AndroidConnectorDisconnected,
    ],
  };
const PROBE_TIMEOUT_MS = 2_000;
const EVENT_TIMEOUT_MS = 5_000;

interface ScenarioLaunch {
  platform: ScenarioPlatform;
  name: string;
  params: Record<string, unknown>;
  scenario: Scenario;
}

export function withScenarioProbe(App: ComponentType): ComponentType {
  const launch = probe();
  return function ScenarioProbe() {
    const [resolved, setResolved] = useState<ScenarioLaunch | null>();
    useEffect(() => {
      launch.then(setResolved);
    }, []);
    if (resolved === undefined) {
      return null;
    }
    return resolved ? <ScenarioRunner {...resolved} /> : <App />;
  };
}

export function ScenarioRunner({
  platform,
  name,
  params,
  scenario,
}: ScenarioLaunch) {
  const [status, setStatus] = useState('running');
  useEffect(() => {
    runScenario(platform, name, params, scenario).then((result) => {
      const outcome = result.passed ? 'passed' : 'failed';
      return postResult(platform, result).then(
        () => setStatus(outcome),
        (error) => setStatus(`${outcome}, result not delivered: ${error}`)
      );
    });
  }, [platform, name, params, scenario]);
  return (
    <View style={styles.container}>
      <Text style={styles.status}>{`scenario ${name}: ${status}`}</Text>
    </View>
  );
}

export async function probe(): Promise<ScenarioLaunch | null> {
  const platform = Platform.OS;
  if (platform !== 'ios' && platform !== 'android' && platform !== 'web') {
    return null;
  }
  const startedAt = Date.now();
  const request = await fetchScenario(platform);
  if (!request) {
    console.log(`[scenario] no scenario after ${Date.now() - startedAt} ms`);
    return null;
  }
  const scenario = Object.hasOwn(scenarios, request.name)
    ? scenarios[request.name]
    : undefined;
  if (!scenario) {
    postResult(platform, unknownScenarioResult(platform, request.name)).catch(
      (error) => console.warn('[scenario] result not delivered', error)
    );
    return null;
  }
  return { platform, ...request, scenario };
}

async function fetchScenario(
  platform: ScenarioPlatform
): Promise<Pick<ScenarioLaunch, 'name' | 'params'> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    const response = await fetch(`${collectorUrl(platform)}/scenario`, {
      signal: controller.signal,
    });
    return response.status === 200 ? await response.json() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function postResult(
  platform: ScenarioPlatform,
  result: ScenarioResult
): Promise<void> {
  await fetch(`${collectorUrl(platform)}/result`, {
    method: 'POST',
    body: JSON.stringify(result),
  });
}

function collectorUrl(platform: ScenarioPlatform) {
  return `http://127.0.0.1:${PORTS[platform]}`;
}

async function runScenario(
  platform: ScenarioPlatform,
  name: string,
  params: Record<string, unknown>,
  scenario: Scenario
): Promise<ScenarioResult> {
  const startedAt = Date.now();
  const elapsed = () => Date.now() - startedAt;
  const steps: StepRecord[] = [];
  const checks: CheckRecord[] = [];
  const events: RecordedEvent[] = [];
  const logs: LogRecord[] = [];
  const eventWaiters = new Set<(recorded: RecordedEvent) => void>();

  const unsupported = UNSUPPORTED_EVENTS[platform] ?? [];
  const subscriptions = Object.values(Event)
    .filter((event) => !unsupported.includes(event))
    .map((event) =>
      TrackPlayer.addEventListener(event, (payload: unknown) => {
        const recorded = { event, atMs: elapsed(), payload };
        events.push(recorded);
        eventWaiters.forEach((waiter) => waiter(recorded));
      })
    );

  const context: ScenarioContext = {
    platform,
    params,
    async step(stepName, fn) {
      const stepStartedAt = Date.now();
      try {
        const value = await fn();
        steps.push({
          name: stepName,
          durationMs: Date.now() - stepStartedAt,
          value,
        });
        return value;
      } catch (thrown) {
        steps.push({
          name: stepName,
          durationMs: Date.now() - stepStartedAt,
          error: describeError(thrown),
        });
        throw thrown;
      }
    },
    check(checkName, pass, detail) {
      checks.push({ name: checkName, pass, detail });
    },
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    waitForEvent<E extends Event>(
      event: E,
      predicate?: (payload: EventPayloadByEvent[E]) => boolean,
      timeoutMs = EVENT_TIMEOUT_MS
    ) {
      return new Promise<EventPayloadByEvent[E] | undefined>((resolve) => {
        const settle = (payload?: EventPayloadByEvent[E]) => {
          eventWaiters.delete(onEvent);
          clearTimeout(timer);
          resolve(payload);
        };
        const onEvent = (recorded: RecordedEvent) => {
          const payload = recorded.payload as EventPayloadByEvent[E];
          if (recorded.event === event && (!predicate || predicate(payload))) {
            settle(payload);
          }
        };
        const timer = setTimeout(settle, timeoutMs);
        eventWaiters.add(onEvent);
      });
    },
    events: () => [...events],
    log(message, data) {
      logs.push({ atMs: elapsed(), message, data });
    },
  };

  let error: string | null = null;
  try {
    await scenario(context);
  } catch (thrown) {
    error = describeError(thrown);
  } finally {
    subscriptions.forEach((subscription) => subscription.remove());
  }
  return {
    name,
    platform,
    passed:
      error === null &&
      steps.every((step) => step.error === undefined) &&
      checks.every((check) => check.pass),
    durationMs: elapsed(),
    steps,
    checks,
    events,
    logs,
    error,
  };
}

function unknownScenarioResult(
  platform: ScenarioPlatform,
  name: string
): ScenarioResult {
  return {
    name,
    platform,
    passed: false,
    durationMs: 0,
    steps: [],
    checks: [],
    events: [],
    logs: [],
    error: `Unknown scenario "${name}"`,
  };
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    return 'code' in error ? `${error.code}: ${error.message}` : error.message;
  }
  return String(error);
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#fff',
  },
  status: {
    fontSize: 18,
    color: '#000',
  },
});
