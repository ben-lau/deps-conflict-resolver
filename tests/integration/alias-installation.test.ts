import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { expect, it, vi } from 'vitest';
import { createResolver } from '../../src/core/resolver';
import { runCli } from '../../src/core/cli-runner';
import { depsConflictResolverVitePlugin } from '../../src/plugins/vite';
import { createPackageManagerAdapter } from '../../src/core/package-manager-adapter';
import { resolvePackageManagerInvocation } from '../../src/core/package-manager-invocation';

const run = promisify(execFile);

it.each(['npm', 'pnpm'] as const)(
  '%s requests a scoped alias from the explicit registry without changing a similar scope',
  async (packageManager) => {
    const root = await mkdtemp(join(tmpdir(), 'deps-scoped-install-'));
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(decodeURIComponent(request.url ?? ''));
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end('{}');
    });
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
      });
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing registry address');
      const host = 'http://127.0.0.1:' + address.port;
      const userConfig = join(root, 'user.npmrc');
      const globalConfig = join(root, 'global.npmrc');
      await writeFile(userConfig, '');
      await writeFile(globalConfig, '');
      vi.stubEnv('npm_config_userconfig', userConfig);
      vi.stubEnv('npm_config_globalconfig', globalConfig);
      vi.stubEnv('NPM_CONFIG_USERCONFIG', userConfig);
      vi.stubEnv('NPM_CONFIG_GLOBALCONFIG', globalConfig);
      await writeFile(
        join(root, '.npmrc'),
        [
          '@review_team:registry=' + host + '/original/',
          '@review-team:registry=' + host + '/neighbor/',
          'cache=' + join(root, 'cache'),
          'store-dir=' + join(root, 'pnpm-store'),
          'ignore-scripts=true',
          'audit=false',
          'fund=false',
          'fetch-retries=0',
          'fetch-timeout=2000',
          'update-notifier=false',
        ].join('\n'),
      );
      await writeFile(
        join(root, 'package.json'),
        JSON.stringify({
          name: 'scoped-host',
          private: true,
          dependencies: { '@review-team/neighbor': '1.0.0' },
        }),
      );
      const adapter = createPackageManagerAdapter(
        { projectRoot: root, packageManager, registry: host + '/explicit/' },
        { timeoutMs: 6500, terminateGraceMs: 1000 },
      );
      const result = await adapter.install(['runtime@npm:@review_team/runtime@1.0.0']);
      expect(result.timedOut).toBe(false);
      expect(requests.filter((url) => url.includes('/@review'))).toEqual(
        expect.arrayContaining([
          '/explicit/@review_team/runtime',
          '/neighbor/@review-team/neighbor',
        ]),
      );
      expect(requests).not.toContain('/original/@review_team/runtime');
      expect(requests).not.toContain('/explicit/@review-team/neighbor');
    } finally {
      vi.unstubAllEnvs();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  },
  10_000,
);

async function verifyAliasInstall({
  version,
  occupied,
  alias,
}: {
  version: string;
  occupied: string[];
  alias: string;
}) {
  const root = await mkdtemp(join(tmpdir(), 'deps-real-install-'));
  const server = createServer();
  try {
    const packageDir = join(root, 'package-source');
    const tarballs = join(root, 'tarballs');
    await mkdir(packageDir);
    await mkdir(tarballs);
    await writeFile(
      join(packageDir, 'package.json'),
      JSON.stringify({
        name: 'vue',
        version,
        main: 'index.js',
        files: ['index.js'],
      }),
    );
    await writeFile(
      join(packageDir, 'index.js'),
      'module.exports = ' + JSON.stringify({ version }) + ';',
    );
    const invocation = resolvePackageManagerInvocation('npm');
    const packed = await run(
      invocation.command,
      [
        ...invocation.argsPrefix,
        'pack',
        '--json',
        '--ignore-scripts',
        '--pack-destination',
        tarballs,
      ],
      {
        cwd: packageDir,
        env: {
          ...process.env,
          npm_config_cache: join(root, 'npm-cache'),
          npm_config_offline: 'true',
          npm_config_update_notifier: 'false',
        },
        timeout: 10_000,
      },
    );
    const filename = (JSON.parse(packed.stdout) as Array<{ filename: string }>)[0]!.filename;
    const tarball = await readFile(join(tarballs, filename));

    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing registry address');
    const registry = 'http://127.0.0.1:' + address.port;
    const manifest = {
      name: 'vue',
      version,
      main: 'index.js',
      dist: {
        tarball: registry + '/vue/-/' + filename,
        shasum: createHash('sha1').update(tarball).digest('hex'),
        integrity: 'sha512-' + createHash('sha512').update(tarball).digest('base64'),
      },
    };
    let requests = 0;
    server.on('request', (request, response) => {
      requests++;
      if (request.url === '/vue/-/' + filename) {
        response.end(tarball);
      } else if (request.url === '/vue/' + encodeURIComponent(version)) {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(manifest));
      } else if (request.url === '/vue') {
        response.setHeader('Content-Type', 'application/json');
        response.end(
          JSON.stringify({
            name: 'vue',
            'dist-tags': { latest: version },
            versions: {
              [version]: manifest,
              // npm indexes exact version lookups without build metadata.
              [version.split('+', 1)[0]!]: manifest,
            },
          }),
        );
      } else {
        response.statusCode = 404;
        response.end('{}');
      }
    });

    const packages = {
      vue: { version: '3.5.0' },
      legacy: { version: '1.0.0', peerDependencies: { vue: '>=2' } },
      ...Object.fromEntries(occupied.map((name) => [name, { version: '1.0.0' }])),
    };
    for (const [name, packageManifest] of Object.entries(packages)) {
      for (const directory of [join(root, 'fixtures', name), join(root, 'node_modules', name)]) {
        await mkdir(directory, { recursive: true });
        await writeFile(
          join(directory, 'package.json'),
          JSON.stringify({ name, main: 'index.js', ...packageManifest }),
        );
        const code =
          name === 'legacy'
            ? 'exports.version = require("vue").version;'
            : 'exports.version = ' + JSON.stringify(packageManifest.version) + ';';
        await writeFile(join(directory, 'index.js'), code);
      }
    }
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'real-install-host',
        private: true,
        dependencies: Object.fromEntries(
          Object.keys(packages).map((name) => [name, 'file:fixtures/' + name]),
        ),
      }),
    );
    await writeFile(
      join(root, '.npmrc'),
      [
        'cache=' + join(root, 'npm-cache'),
        'ignore-scripts=true',
        'audit=false',
        'fund=false',
        'fetch-retries=0',
        'fetch-timeout=3000',
        'update-notifier=false',
      ].join('\n'),
    );

    const options = {
      dependencies: ['legacy'],
      peerOverrides: { legacy: { vue: version.includes('-') ? version : '^2' } },
      aliasPrefix: 'compat-',
      packageManager: 'npm' as const,
      registry,
      strict: true,
    };
    const configFile = join(root, 'resolver-options.mjs');
    await writeFile(configFile, 'export default ' + JSON.stringify(options));
    let report = '';
    let error = '';
    const exit = await runCli(['prepare', '--root', root, '--config', configFile, '--json'], {
      stdout: (text) => {
        report += text;
      },
      stderr: (text) => {
        error += text;
      },
    });
    expect(exit, report + error).toBe(0);
    expect(JSON.parse(report).installation).toMatchObject({
      success: true,
      installed: [alias],
      failed: [],
    });
    const installed = JSON.parse(
      await readFile(join(root, 'node_modules', alias, 'package.json'), 'utf8'),
    );
    expect(installed).toMatchObject({ name: 'vue', version });
    expect(JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).dependencies[alias]).toBe(
      'npm:vue@' + version,
    );
    const importer = await realpath(join(root, 'node_modules/legacy/index.js'));

    const before = await Promise.all(
      ['package.json', 'package-lock.json'].map((file) => readFile(join(root, file), 'utf8')),
    );
    await run(
      invocation.command,
      [...invocation.argsPrefix, 'ci', '--legacy-peer-deps', '--ignore-scripts'],
      { cwd: root, env: { ...process.env, npm_config_registry: registry }, timeout: 10_000 },
    );
    const requestCount = requests;
    const offline = await createResolver({ ...options, projectRoot: root, offline: true });
    expect(offline.resolveModule('vue', importer)).toBe(alias);
    expect(offline.getInstallResult()).toBeNull();
    if (version.includes('+')) {
      const entry = join(root, 'entry.mjs');
      await writeFile(entry, 'export { version } from "legacy";');
      await build({
        root,
        configFile: false,
        logLevel: 'silent',
        plugins: [depsConflictResolverVitePlugin({ ...options, offline: true, ssr: 'auto' })],
        build: {
          ssr: entry,
          commonjsOptions: { include: [/node_modules/, /fixtures/] },
          rollupOptions: { output: { entryFileNames: 'entry.mjs' } },
        },
      });
      const built = await import(pathToFileURL(join(root, 'dist/entry.mjs')).href);
      expect(built.version).toBe(version);
    }
    for (const name of occupied) {
      const occupant = JSON.parse(
        await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'),
      );
      expect(occupant).toMatchObject({ name, version: '1.0.0' });
    }
    expect(requests).toBe(requestCount);
    expect(
      await Promise.all(
        ['package.json', 'package-lock.json'].map((file) => readFile(join(root, file), 'utf8')),
      ),
    ).toEqual(before);
  } finally {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await rm(root, { recursive: true, force: true });
  }
}

it.each([
  { version: '2.7.16', occupied: [], alias: 'compat-vue2' },
  {
    version: '2.7.16+20260101',
    occupied: ['compat-vue2'],
    alias: 'compat-vue-2-7-16-20260101',
  },
  {
    version: '2.7.0-Beta.1',
    occupied: ['compat-vue2', 'compat-vue-2-7-0-beta-1'],
    alias: 'compat-vue2-2',
  },
])('prepares and reuses $alias offline after a frozen npm install', verifyAliasInstall, 30_000);
