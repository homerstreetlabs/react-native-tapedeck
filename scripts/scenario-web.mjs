// Builds and serves the browser scenario harness in example/web on
// http://localhost:8096. Run with Bun: `bun scripts/scenario-web.mjs`, or
// add `--dev` for a development build. Open the page, start
// `node scripts/scenario.mjs --platform web --name <scenario>`, then press
// "Run scenario".
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dir, '..');
const web = join(root, 'example/web');
const dev = process.argv.includes('--dev');

const result = await Bun.build({
  entrypoints: [join(web, 'main.ts')],
  target: 'browser',
  define: {
    '__DEV__': String(dev),
    'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
  },
  plugins: [
    {
      name: 'react-native-web-shim',
      setup(build) {
        build.onResolve({ filter: /^react-native$/ }, () => ({
          path: join(web, 'react-native.ts'),
        }));
        build.onResolve(
          { filter: /^@anojht\/react-native-audio-player$/ },
          () => ({ path: join(web, 'library.ts') })
        );
        // Prefer `.web.ts` modules, as a web bundler would.
        build.onResolve({ filter: /^\.\.?\// }, (args) => {
          const base = resolve(dirname(args.importer), args.path);
          const webModule = `${base}.web.ts`;
          return existsSync(webModule) ? { path: webModule } : undefined;
        });
      },
    },
  ],
});

if (!result.success) {
  for (const message of result.logs) console.error(message);
  process.exit(1);
}
const bundle = await result.outputs[0].text();

Bun.serve({
  port: 8096,
  fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === '/main.js') {
      return new Response(bundle, {
        headers: { 'Content-Type': 'text/javascript' },
      });
    }
    return new Response(Bun.file(join(web, 'index.html')));
  },
});
console.log(
  `Serving the ${dev ? 'development' : 'production'} web harness on http://localhost:8096`
);
