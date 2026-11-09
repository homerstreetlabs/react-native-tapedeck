#!/usr/bin/env node
// Media server for the example app's device scenarios. Generates its test
// audio with ffmpeg on first run. On Android, forward the port with
// `adb reverse tcp:8093 tcp:8093`. `POST /stall?ms=<n>` holds every HLS
// segment response for the next n ms, so a live stream runs dry and
// buffers.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { port } = parseArgs({
  options: { port: { type: 'string', default: '8093' } },
}).values;

const dir = join(tmpdir(), 'rnap-scenario-media');
const SEGMENT_S = 2;
const SEGMENTS = 300;
const ICY_METAINT = 8192;
// "Windows-1252" punctuation: 0x93/0x94 curly double quotes, 0x96 en dash,
// 0x92 right single quote.
const ICY_TITLE = Buffer.concat([
  Buffer.from("StreamTitle='"),
  Buffer.from([0x93]),
  Buffer.from('Quoted'),
  Buffer.from([0x94]),
  Buffer.from(' '),
  Buffer.from([0x96]),
  Buffer.from(' It'),
  Buffer.from([0x92]),
  Buffer.from("s live';"),
]);

function ffmpeg(args) {
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args]);
}

function sine(seconds, frequency, out, codec) {
  const path = join(dir, out);
  if (existsSync(path)) return;
  ffmpeg([
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${frequency}:duration=${seconds}`,
    '-ac',
    '2',
    ...codec,
    path,
  ]);
}

function prepare() {
  mkdirSync(join(dir, 'seg'), { recursive: true });
  const aac = ['-c:a', 'aac', '-b:a', '128k'];
  const mp3 = ['-c:a', 'libmp3lame', '-b:a', '128k'];
  sine(120, 440, 'vod.m4a', aac);
  sine(5, 523, 'short.m4a', aac);
  sine(3, 659, 'tiny.m4a', aac);
  sine(8, 587, 'short.mp3', mp3);
  sine(60, 392, 'long.mp3', mp3);
  // A podcast-length episode without a Xing header. AVPlayer estimates its
  // duration slightly past the point where the item stops playing.
  sine(4680, 349, 'episode.mp3', [...mp3, '-write_xing', '0']);
  if (!existsSync(join(dir, 'seg', `${SEGMENTS - 1}.ts`))) {
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=330:duration=${SEGMENT_S * SEGMENTS}`,
      '-ac',
      '2',
      ...aac,
      '-f',
      'segment',
      '-segment_time',
      String(SEGMENT_S),
      '-segment_format',
      'mpegts',
      join(dir, 'seg', '%d.ts'),
    ]);
  }
}

const files = new Map();
function file(name) {
  if (!files.has(name)) files.set(name, readFileSync(join(dir, name)));
  return files.get(name);
}

const CONTENT_TYPES = {
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ts': 'video/mp2t',
};

const liveStarts = new Map();
function livePlaylist(run) {
  if (!liveStarts.has(run)) liveStarts.set(run, Date.now());
  const elapsed = (Date.now() - liveStarts.get(run)) / 1000;
  const count = Math.min(SEGMENTS, Math.floor(elapsed / SEGMENT_S) + 3);
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    `#EXT-X-TARGETDURATION:${SEGMENT_S}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:EVENT',
  ];
  for (let i = 0; i < count; i++) {
    lines.push(`#EXTINF:${SEGMENT_S}.0,`, `/seg/${i}.ts`);
  }
  return `${lines.join('\n')}\n`;
}

// Sends `body`, honouring a single byte range. `rate` throttles to that many
// bytes per second.
function sendFile(req, res, body, type, rate) {
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  let start = 0;
  let end = body.length - 1;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range) {
    start = range[1] ? Number(range[1]) : body.length - Number(range[2]);
    end = range[1] && range[2] ? Math.min(Number(range[2]), end) : end;
    headers['Content-Range'] = `bytes ${start}-${end}/${body.length}`;
  }
  headers['Content-Length'] = end - start + 1;
  res.writeHead(range ? 206 : 200, headers);
  const slice = body.subarray(start, end + 1);
  if (req.method === 'HEAD') return res.end();
  if (!rate) return res.end(slice);
  let offset = 0;
  const chunk = Math.max(1, Math.floor(rate / 10));
  const timer = setInterval(() => {
    if (res.destroyed || offset >= slice.length) {
      clearInterval(timer);
      res.end();
      return;
    }
    res.write(slice.subarray(offset, offset + chunk));
    offset += chunk;
  }, 100);
  res.on('close', () => clearInterval(timer));
}

// An endless MP3 stream with no Content-Length, like an Icecast station.
function sendIcy(req, res) {
  const metadata = req.headers['icy-metadata'] === '1';
  const headers = { 'Content-Type': 'audio/mpeg', 'icy-name': 'Scenario' };
  if (metadata) headers['icy-metaint'] = String(ICY_METAINT);
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  const audio = file('long.mp3');
  const block = Buffer.alloc(Math.ceil(ICY_TITLE.length / 16) * 16);
  ICY_TITLE.copy(block);
  const meta = Buffer.concat([Buffer.from([block.length / 16]), block]);
  let audioOffset = 0;
  let sinceMeta = 0;
  const perTick = 16_000 / 10;
  const timer = setInterval(() => {
    let remaining = perTick;
    while (remaining > 0) {
      const room = metadata ? ICY_METAINT - sinceMeta : remaining;
      const take = Math.min(remaining, room, audio.length - audioOffset);
      res.write(audio.subarray(audioOffset, audioOffset + take));
      audioOffset = (audioOffset + take) % audio.length;
      sinceMeta += take;
      remaining -= take;
      if (metadata && sinceMeta === ICY_METAINT) {
        res.write(meta);
        sinceMeta = 0;
      }
    }
  }, 100);
  res.on('close', () => clearInterval(timer));
}

const requests = [];
let stallUntil = 0;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (url.pathname === '/requests') {
    if (req.method === 'DELETE') requests.length = 0;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(requests));
  }
  // The host path of the media directory. The iOS Simulator shares the
  // host's file system, so a scenario can play a file:// URL from it.
  if (url.pathname === '/dir') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end(dir);
  }
  if (url.pathname === '/stall') {
    stallUntil = Date.now() + (Number(url.searchParams.get('ms')) || 0);
    return res.writeHead(204).end();
  }
  requests.push({ method: req.method, url: req.url, range: req.headers.range });
  console.log(req.method, req.url, req.headers.range ?? '');
  const rate = Number(url.searchParams.get('rate')) || 0;
  const live = /^\/live(-noext)?\/([^/]+)(\/index\.m3u8)?$/.exec(url.pathname);
  if (live) {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
    return res.end(livePlaylist(live[2]));
  }
  if (url.pathname === '/icy' || url.pathname === '/icy.mp3') {
    return sendIcy(req, res);
  }
  const name = url.pathname.slice(1);
  const ext = name.slice(name.lastIndexOf('.'));
  if (CONTENT_TYPES[ext] && existsSync(join(dir, name))) {
    const wait = ext === '.ts' ? stallUntil - Date.now() : 0;
    setTimeout(
      () => sendFile(req, res, file(name), CONTENT_TYPES[ext], rate),
      Math.max(0, wait)
    );
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
});

prepare();
server.listen(Number(port), '0.0.0.0', () => {
  console.log(`Serving ${dir} on http://127.0.0.1:${port}`);
});
