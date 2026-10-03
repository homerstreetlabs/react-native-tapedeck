#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import http from 'node:http';
import { parseArgs } from 'node:util';

const PORTS = new Map([
  ['ios', 8099],
  ['android', 8098],
  ['web', 8097],
]);
const USAGE = `Usage: node scripts/scenario.mjs --platform <ios|android|web> --name <scenario> [--params '<json>'] [--timeout <seconds>] [--out <file>] [--launch]
--launch restarts the example app on the booted iOS Simulator or the adb device once the collector listens.
Exits 0 when the scenario passed, 1 when it failed, 2 on timeout, and 3 on bad arguments or a port in use.`;

function usageError(message) {
  console.error(`${message}\n${USAGE}`);
  process.exit(3);
}

let options;
try {
  options = parseArgs({
    options: {
      platform: { type: 'string' },
      name: { type: 'string' },
      params: { type: 'string', default: '{}' },
      timeout: { type: 'string', default: '120' },
      out: { type: 'string' },
      launch: { type: 'boolean', default: false },
    },
  }).values;
} catch (error) {
  usageError(error.message);
}

const port = PORTS.get(options.platform);
if (!port) {
  usageError('--platform must be ios, android, or web');
}
if (!options.name) {
  usageError('--name is required');
}
let params;
try {
  params = JSON.parse(options.params);
} catch {
  usageError('--params must be JSON');
}
if (typeof params !== 'object' || params === null || Array.isArray(params)) {
  usageError('--params must be a JSON object');
}
const timeoutSeconds = Number(options.timeout);
if (!(timeoutSeconds > 0)) {
  usageError('--timeout must be a positive number of seconds');
}

const APP_ID = 'trackplayer.example';

function launchApp(platform) {
  const run = (command, args) =>
    execFileSync(command, args, { stdio: ['ignore', 'ignore', 'inherit'] });
  if (platform === 'android') {
    run('adb', ['shell', 'am', 'force-stop', APP_ID]);
    run('adb', ['shell', 'am', 'start', '-n', `${APP_ID}/.MainActivity`]);
  } else if (platform === 'ios') {
    try {
      run('xcrun', ['simctl', 'terminate', 'booted', APP_ID]);
    } catch {
      // Not running.
    }
    run('xcrun', ['simctl', 'launch', 'booted', APP_ID]);
  } else {
    console.error('--launch supports ios and android; reload the web page');
  }
}

const scenario = JSON.stringify({ name: options.name, params });

async function report(body) {
  let result;
  try {
    result = JSON.parse(body);
  } catch {
    console.error(`Result is not JSON:\n${body}`);
    process.exit(1);
  }
  const json = JSON.stringify(result, null, 2);
  console.log(json);
  if (options.out) {
    await writeFile(options.out, `${json}\n`);
  }
  process.exit(result.passed === true ? 0 : 1);
}

let served = false;

const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'GET' && req.url === '/scenario') {
    if (served) {
      console.error(`Answered 204, ${options.name} was already served`);
      res.writeHead(204).end();
      return;
    }
    served = true;
    console.error(`Served ${options.name}`);
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(scenario);
  } else if (req.method === 'POST' && req.url === '/result') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => res.writeHead(204).end(() => report(body)));
  } else {
    res.writeHead(404).end();
  }
});

server.on('error', (error) => {
  console.error(`Cannot listen on 127.0.0.1:${port}: ${error.message}`);
  process.exit(3);
});

server.listen(port, '127.0.0.1', () => {
  console.error(
    `Waiting up to ${timeoutSeconds} s for ${options.platform} to run ${options.name} (http://127.0.0.1:${port})`
  );
  if (options.launch) launchApp(options.platform);
});

setTimeout(() => {
  console.error(`No result within ${timeoutSeconds} s`);
  process.exit(2);
}, timeoutSeconds * 1000);
