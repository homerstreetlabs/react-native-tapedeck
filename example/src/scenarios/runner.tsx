import { useEffect, useState, type ComponentType } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { scenarios } from './index';
import {
  fetchScenario,
  postResult,
  runScenario,
  unknownScenarioResult,
} from './run';
import type { Scenario, ScenarioPlatform } from './types';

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
