const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { performance } = require('node:perf_hooks');
const { buildSync } = require('esbuild');

const check = process.argv.includes('--check');
const repository = path.join(__dirname, '..');
const source = path.resolve(process.argv.slice(2).find((arg) => arg !== '--check') ?? repository);
const root = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'deps-preparation-bench-')));

function pkg(directory, manifest) {
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ version: '1.0.0', ...manifest }),
  );
  const importer = path.join(directory, 'index.cjs');
  fs.writeFileSync(importer, 'module.exports = {};');
  return importer;
}

function linkPackage(packageDirectory, slot) {
  const directory = path.dirname(slot);
  fs.mkdirSync(directory, { recursive: true });
  const target =
    process.platform === 'win32' ? packageDirectory : path.relative(directory, packageDirectory);
  fs.symlinkSync(target, slot, 'junction');
}

function appFixture(directory, { conflict = false, isolated = false } = {}) {
  const app = path.join(root, directory);
  const modules = path.join(app, 'node_modules');
  const runtimeVersion = '3.0.0';
  pkg(app, {
    name: 'app',
    dependencies: {
      entry: '1.0.0',
      runtime: runtimeVersion,
      ...(conflict && { compat: 'npm:runtime@2.1.0' }),
    },
  });
  const runtime = path.join(modules, 'runtime');
  pkg(runtime, { name: 'runtime', version: runtimeVersion });
  if (conflict) pkg(path.join(modules, 'compat'), { name: 'runtime', version: '2.1.0' });
  const names = Array.from({ length: 800 }, (_, index) => 'child-' + index);
  const shared = Array.from({ length: 10 }, (_, index) => '@shared/pkg-' + index);
  const storePackage = (name) =>
    path.join(modules, '.pnpm', name.replace('/', '+') + '@1.0.0', 'node_modules', name);
  const sharedPaths = new Map(
    shared.map((name) => [name, isolated ? storePackage(name) : path.join(modules, name)]),
  );
  for (const [name, actual] of sharedPaths) pkg(actual, { name });
  const entry = isolated ? storePackage('entry') : path.join(modules, 'entry');
  const importer = pkg(entry, {
    name: 'entry',
    dependencies: Object.fromEntries(names.map((name) => [name, '1.0.0'])),
    peerDependencies: { runtime: conflict ? '^2' : '^3' },
  });
  if (isolated) {
    linkPackage(entry, path.join(modules, 'entry'));
    linkPackage(runtime, path.join(path.dirname(entry), 'runtime'));
  }
  for (const [index, name] of names.entries()) {
    const slot = path.join(isolated ? path.dirname(entry) : modules, name);
    let actual = slot;
    if (isolated) actual = storePackage(name);
    else if (index < 600) actual = path.join(modules, '.store', name, 'node_modules', name);
    const dependencies = [shared[index % 5], shared[(index % 5) + 5]];
    pkg(actual, {
      name,
      dependencies: Object.fromEntries(dependencies.map((dependency) => [dependency, '1.0.0'])),
      optionalDependencies: { ['@shared/missing-' + (index % 12)]: '1.0.0' },
    });
    if (actual !== slot) linkPackage(actual, slot);
    if (isolated) {
      for (const dependency of dependencies) {
        linkPackage(sharedPaths.get(dependency), path.join(path.dirname(actual), dependency));
      }
    }
  }
  return { app, importer };
}

function workspaceFixture() {
  const app = path.join(root, 'workspace');
  pkg(app, {
    name: 'workspace',
    workspaces: ['packages/*'],
    dependencies: { member: '^1', runtime: '3.0.0', compat: 'npm:runtime@2.1.0' },
  });
  const modules = path.join(app, 'node_modules');
  const member = path.join(app, 'packages/member');
  pkg(member, { name: 'member', dependencies: { entry: '^1' } });
  const entry = path.join(member, 'node_modules/entry');
  const importer = pkg(entry, { name: 'entry', peerDependencies: { runtime: '^2' } });
  pkg(path.join(modules, 'runtime'), { name: 'runtime', version: '3.0.0' });
  pkg(path.join(modules, 'compat'), { name: 'runtime', version: '2.1.0' });
  fs.symlinkSync(member, path.join(modules, 'member'), 'junction');
  return { app, importer, nearer: path.join(entry, 'node_modules/runtime') };
}

function options(app, offline) {
  return {
    projectRoot: app,
    dependencies: ['entry'],
    packageManager: 'npm',
    strict: true,
    offline,
  };
}

function measured(timings) {
  assert.equal(timings.counts.registryRequests, 0);
  assert.equal(timings.counts.packageManagerRuns, 0);
  return timings;
}

function summarize(samples) {
  const times = samples.map(({ elapsed }) => elapsed).sort((a, b) => a - b);
  const graphTimes = samples.map(({ graph }) => graph).sort((a, b) => a - b);
  const middle = Math.floor(samples.length / 2);
  return {
    milliseconds: +times[middle].toFixed(2),
    graphMs: +graphTimes[middle].toFixed(2),
    counts: samples[0].counts,
  };
}

async function main() {
  const entry = path.join(root, 'resolver.cjs');
  buildSync({
    stdin: {
      contents:
        "export { createResolver, DepsConflictResolver, getResolverBuild } from './src/core/resolver';",
      resolveDir: source,
    },
    bundle: true,
    platform: 'node',
    nodePaths: [path.join(repository, 'node_modules')],
    format: 'cjs',
    outfile: entry,
  });
  const { createResolver, DepsConflictResolver, getResolverBuild } = require(entry);
  const clear = appFixture('without-conflicts');
  const aliased = appFixture('with-alias', { conflict: true });
  const isolated = appFixture('with-isolated-links', { conflict: true, isolated: true });
  const workspace = workspaceFixture();
  const results = {
    noConflict: [],
    installedAlias: [],
    isolatedAlias: [],
    watchStart: [],
    watchSource: [],
    watchDependency: [],
  };
  const record = (key, start, resolver, before) => {
    const elapsed = performance.now() - start;
    const timings = measured(resolver.getTimings());
    results[key].push({
      elapsed,
      graph: timings.milliseconds.graph - (before?.milliseconds.graph ?? 0),
      counts: Object.fromEntries(
        Object.entries(timings.counts).map(([metric, count]) => [
          metric,
          count - (before?.counts[metric] ?? 0),
        ]),
      ),
    });
  };

  for (let index = 0; index < (check ? 1 : 7); index++) {
    for (const [key, { app, importer }, target, packageManager] of [
      ['noConflict', clear, null, 'npm'],
      ['installedAlias', aliased, 'compat', 'npm'],
      ['isolatedAlias', isolated, 'compat', 'pnpm'],
    ]) {
      const start = performance.now();
      const resolver = await createResolver({ ...options(app, false), packageManager });
      record(key, start, resolver);
      assert.equal(resolver.resolveModule('runtime', importer), target);
      assert.equal(resolver.resolveModule('runtime', path.join(app, 'index.cjs')), null);
      assert.equal(resolver.getTimings().counts.analysisPasses, 1);
      assert.equal(resolver.getAnalysisResult().analyzedDependencies.size, 812);
    }

    const resolver = new DepsConflictResolver(options(workspace.app, true));
    const watch = getResolverBuild(resolver);
    try {
      let start = performance.now();
      await watch.refreshForWatch({});
      record('watchStart', start, resolver);
      assert.equal(resolver.resolveModule('runtime', workspace.importer), 'compat');
      assert.equal(resolver.getTimings().counts.analysisPasses, 1);

      const changed = { modifiedFiles: new Set([workspace.importer]) };
      fs.appendFileSync(workspace.importer, '\n');
      let before = resolver.getTimings();
      start = performance.now();
      await watch.refreshForWatch(changed);
      record('watchSource', start, resolver, before);
      assert.equal(resolver.resolveModule('runtime', workspace.importer), 'compat');
      assert.equal(resolver.getTimings().counts.analysisPasses, 1);

      pkg(workspace.nearer, { name: 'runtime', version: '2.2.0' });
      before = resolver.getTimings();
      start = performance.now();
      await watch.refreshForWatch(changed);
      record('watchDependency', start, resolver, before);
      assert.equal(resolver.resolveModule('runtime', workspace.importer), null);
      assert.equal(resolver.getTimings().counts.analysisPasses, 2);
    } finally {
      watch.closeWatch();
      fs.rmSync(workspace.nearer, { force: true, recursive: true });
    }
  }
  process.stdout.write(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(results).map(([key, samples]) => [key, summarize(samples)]),
      ),
      null,
      2,
    ) + '\n',
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(root, { force: true, recursive: true }));
