import { EventEmitter, once } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterEach, expect, it } from 'vitest';
import webpack from 'webpack';
import { getProjectPreparation, withProjectPreparation } from '../../src/core/project-preparation';
import { DepsConflictResolverWebpackPlugin } from '../../src/plugins/webpack';

const require = createRequire(import.meta.url);
const roots: string[] = [];
const entrySource = 'module.exports = { host: require("vue"), legacy: require("legacy") };';

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function manifest(directory: string, value: object) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify(value));
}

function setLegacyPeer(root: string, range: string) {
  manifest(join(root, 'node_modules', 'legacy'), {
    name: 'legacy',
    version: '1.0.0',
    peerDependencies: { vue: range },
  });
}

function temporaryRoot() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'deps-webpack-compilers-')));
  roots.push(root);
  return root;
}

function writeRuntime(directory: string, version: string) {
  manifest(directory, { name: 'vue', version });
  writeFileSync(join(directory, 'index.js'), 'module.exports = ' + JSON.stringify(version));
}

function fixture(hostVersion: string, legacyVersion: string, root = temporaryRoot()) {
  manifest(root, {
    name: 'host',
    dependencies: { legacy: '1.0.0', vue: hostVersion, vue2: 'npm:vue@' + legacyVersion },
  });
  writeRuntime(join(root, 'node_modules', 'vue'), hostVersion);
  writeRuntime(join(root, 'node_modules', 'vue2'), legacyVersion);
  const legacy = join(root, 'node_modules', 'legacy');
  setLegacyPeer(root, '^2');
  writeFileSync(join(legacy, 'index.js'), 'module.exports = require("vue");');
  writeFileSync(join(root, 'entry.cjs'), entrySource);
  return root;
}

function configuration(
  root: string,
  plugin: DepsConflictResolverWebpackPlugin,
): webpack.Configuration {
  return {
    context: root,
    mode: 'development',
    target: 'node',
    entry: './entry.cjs',
    output: { path: join(root, 'dist'), filename: 'entry.cjs', library: { type: 'commonjs2' } },
    plugins: [plugin],
  };
}

function expectSuccessful(stats: webpack.Stats | webpack.MultiStats) {
  expect(stats.hasErrors(), stats.toString({ all: false, errors: true })).toBe(false);
}

function run<T extends webpack.Stats | webpack.MultiStats>(
  start: (callback: (error?: Error | null, stats?: T) => void) => void,
): Promise<T> {
  return new Promise((resolve, reject) =>
    start((error, stats) => {
      if (error || !stats) reject(error ?? new Error('Missing compilation stats'));
      else resolve(stats);
    }),
  );
}

function readBundle(root: string) {
  const output = join(root, 'dist', 'entry.cjs');
  delete require.cache[output];
  return require(output);
}

it.each([false, true])(
  'builds each webpack configuration from its own project when sharing a plugin (reversed=%s)',
  async (reversed) => {
    const first = fixture('3.1.0', '2.7.16');
    const second = fixture('3.2.0', '2.7.17');
    const plugin = new DepsConflictResolverWebpackPlugin({
      dependencies: ['legacy'],
      offline: true,
      strict: true,
    });
    const projects = reversed ? [second, first] : [first, second];
    const stats = await run<webpack.MultiStats>((done) => {
      webpack(
        projects.map((root) => configuration(root, plugin)),
        done,
      );
    });

    expectSuccessful(stats);
    expect(readBundle(first)).toEqual({ host: '3.1.0', legacy: '2.7.16' });
    expect(readBundle(second)).toEqual({ host: '3.2.0', legacy: '2.7.17' });
  },
);

it('uses the explicit project root and exposes its analysis and aliases on a single compiler', async () => {
  const projectRoot = fixture('3.1.0', '2.7.16');
  const context = fixture('3.2.0', '2.7.17');
  const first = join(projectRoot, 'node_modules', 'legacy');
  const second = join(projectRoot, 'node_modules', 'other');
  manifest(first, {
    name: 'legacy',
    version: '1.0.0',
    dependencies: { shared: '^1' },
    peerDependencies: { vue: '^2' },
  });
  manifest(second, { name: 'other', version: '1.0.0', dependencies: { shared: '^2' } });
  const firstShared = join(first, 'node_modules', 'shared');
  const secondShared = join(second, 'node_modules', 'shared');
  manifest(firstShared, { name: 'shared', version: '1.0.0' });
  manifest(secondShared, { name: 'shared', version: '2.0.0' });
  const slot = join(projectRoot, 'node_modules', 'shared');
  symlinkSync(secondShared, slot, 'junction');
  const plugin = new DepsConflictResolverWebpackPlugin({
    projectRoot,
    dependencies: ['legacy', 'other'],
    offline: true,
    strict: true,
  });
  const stats = await run<webpack.Stats>((done) => {
    webpack({ ...configuration(context, plugin), entry: join(projectRoot, 'entry.cjs') }, done);
  });

  expectSuccessful(stats);
  expect(readBundle(context)).toEqual({ host: '3.1.0', legacy: '2.7.16' });
  expect(plugin.isInitialized()).toBe(true);
  expect(plugin.getResolver()?.getOptions().projectRoot).toBe(projectRoot);
  rmSync(slot);
  symlinkSync(firstShared, slot, 'junction');
  manifest(secondShared, { name: 'shared', version: '2.1.0' });

  const result = plugin.getAnalysisResult()!;
  expect(result.analyzedDependencies.get('shared')).toMatchObject({
    version: '2.0.0',
    dependencyPath: ['other'],
  });
  expect(result.aliasMappings).toEqual([
    expect.objectContaining({ originalName: 'vue', aliasName: 'vue2', resolvedVersion: '2.7.16' }),
  ]);
  result.analyzedDependencies.clear();
  result.aliasMappings[0]!.aliasName = 'edited';
  expect(plugin.getAnalysisResult()?.analyzedDependencies.get('shared')?.version).toBe('2.0.0');
  expect(plugin.getAliasConfig()).toEqual({ vue2: join(projectRoot, 'node_modules', 'vue2') });
});

function startWatch(compiler: webpack.Compiler) {
  const events = new EventEmitter();
  const buildInputs = new WeakMap<webpack.Compilation, { files: Set<string>; revision: number }>();
  let editRevision = 0;
  let buildRevision = 0;
  compiler.hooks.watchRun.tap({ name: 'RecordWatchInputs', stage: -Infinity }, () => {
    buildRevision = editRevision;
  });
  compiler.hooks.thisCompilation.tap('RecordWatchInputs', (compilation) => {
    buildInputs.set(compilation, {
      files: new Set(compiler.modifiedFiles),
      revision: buildRevision,
    });
  });
  const next = async (file?: string, revision = 0) => {
    const signal = AbortSignal.timeout(4_000);
    for (;;) {
      const [error, stats] = (await once(events, 'build', { signal })) as [
        Error | undefined,
        webpack.Stats | undefined,
      ];
      if (error || !stats) throw error ?? new Error('Missing watch compilation stats');
      expectSuccessful(stats);
      const inputs = buildInputs.get(stats.compilation);
      // An earlier build can report the same file and finish after the edit.
      if (!file || (inputs && inputs.revision >= revision && inputs.files.has(file))) return stats;
    }
  };
  const watching = compiler.watch({ aggregateTimeout: 20, poll: 30 }, (error, stats) =>
    events.emit('build', error, stats),
  );
  if (!watching) throw new Error('Webpack did not start watching');
  const afterEdit = (file: string, edit: () => void) => {
    edit();
    return next(file, ++editRevision);
  };
  return { initial: next(), afterEdit, watching };
}

function close(compiler: webpack.Compiler | webpack.Watching) {
  return new Promise<void>((resolve, reject) =>
    compiler.close((error) => (error ? reject(error) : resolve())),
  );
}

it('refreshes and closes one watch while another keeps its subscriptions and cached modules', async () => {
  const first = fixture('3.1.0', '2.7.16');
  const second = fixture('3.2.0', '2.7.17');
  const plugin = new DepsConflictResolverWebpackPlugin({
    dependencies: ['legacy'],
    offline: true,
    strict: true,
  });
  const firstLockfile = join(first, 'package-lock.json');
  const secondLockfile = join(second, 'package-lock.json');
  writeFileSync(firstLockfile, '{}');
  writeFileSync(secondLockfile, '{}');
  const firstCompiler = webpack(configuration(first, plugin));
  const secondCompiler = webpack(configuration(second, plugin));

  try {
    const firstWatch = startWatch(firstCompiler);
    const secondWatch = startWatch(secondCompiler);
    const [firstStats, secondStats] = await Promise.all([firstWatch.initial, secondWatch.initial]);
    expect(firstStats.compilation.fileDependencies.has(firstLockfile)).toBe(true);
    expect(firstStats.compilation.fileDependencies.has(secondLockfile)).toBe(false);
    expect(secondStats.compilation.fileDependencies.has(secondLockfile)).toBe(true);
    expect(secondStats.compilation.fileDependencies.has(firstLockfile)).toBe(false);
    expect(readBundle(first)).toEqual({ host: '3.1.0', legacy: '2.7.16' });
    expect(readBundle(second)).toEqual({ host: '3.2.0', legacy: '2.7.17' });

    // Let Watchpack establish its timestamp baseline before editing a manifest.
    await setTimeout(100);
    const firstManifest = join(first, 'node_modules', 'legacy', 'package.json');
    await firstWatch.afterEdit(firstManifest, () => setLegacyPeer(first, '^3'));
    expect(readBundle(first)).toEqual({ host: '3.1.0', legacy: '3.1.0' });
    expect(readBundle(second)).toEqual({ host: '3.2.0', legacy: '2.7.17' });

    const entry = join(second, 'entry.cjs');
    const stats = await secondWatch.afterEdit(entry, () =>
      writeFileSync(entry, entrySource + '\nmodule.exports.edited = true;'),
    );
    expect(readBundle(second)).toEqual({ host: '3.2.0', legacy: '2.7.17', edited: true });
    const modules = stats.toJson({ all: false, modules: true, cachedModules: true }).modules;
    expect(modules?.find(({ name }) => name === './node_modules/legacy/index.js')?.built).toBe(
      false,
    );

    await close(firstWatch.watching);
    await setTimeout(100);
    const secondManifest = join(second, 'node_modules', 'legacy', 'package.json');
    await secondWatch.afterEdit(secondManifest, () => setLegacyPeer(second, '^3'));
    expect(readBundle(second)).toEqual({ host: '3.2.0', legacy: '3.2.0', edited: true });
  } finally {
    await Promise.all([close(firstCompiler), close(secondCompiler)]);
  }
}, 10_000);

it('waits for shared workspace preparation before either compiler uses the hoisted alias', async () => {
  const workspace = temporaryRoot();
  manifest(workspace, {
    name: 'workspace',
    workspaces: ['packages/*'],
    dependencies: { vue2: 'npm:vue@2.7.16' },
  });
  const first = fixture('3.1.0', '2.7.16', join(workspace, 'packages', 'first'));
  const second = fixture('3.2.0', '2.7.16', join(workspace, 'packages', 'second'));
  for (const root of [first, second])
    rmSync(join(root, 'node_modules', 'vue2'), { recursive: true });
  const plugin = new DepsConflictResolverWebpackPlugin({
    dependencies: ['legacy'],
    offline: true,
    strict: true,
  });

  let enter!: () => void;
  let finish!: () => void;
  const entered = new Promise<void>((resolve) => (enter = resolve));
  const install = new Promise<void>((resolve) => (finish = resolve));
  // Hold the workspace's preparation lock while its hoisted alias is missing.
  const preparing = withProjectPreparation(getProjectPreparation(first), async (markChanged) => {
    markChanged();
    enter();
    await install;
    writeRuntime(join(workspace, 'node_modules', 'vue2'), '2.7.16');
  });
  try {
    await Promise.race([entered, preparing]);
    const building = run<webpack.MultiStats>((done) => {
      webpack([configuration(first, plugin), configuration(second, plugin)], done);
    });
    const finishedBeforeInstall = await Promise.race([
      building.then(
        () => true,
        () => true,
      ),
      setTimeout(100, false),
    ]);
    finish();
    await preparing;

    expectSuccessful(await building);
    expect(finishedBeforeInstall).toBe(false);
    expect(readBundle(first)).toEqual({ host: '3.1.0', legacy: '2.7.16' });
    expect(readBundle(second)).toEqual({ host: '3.2.0', legacy: '2.7.16' });
  } finally {
    finish();
    await preparing;
  }
});
