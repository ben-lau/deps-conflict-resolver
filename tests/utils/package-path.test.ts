import { afterEach, expect, it } from 'vitest';
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DependencyInputs } from '../../src/utils/dependency-inputs';
import {
  canonicalPath,
  clearPackageJsonCache,
  createFileSystemCache,
  findMatchingPackagePaths,
  findPackagePath,
  getCachedRealPath,
  withFileSystemCache,
  type PackageLookupTrace,
} from '../../src/utils/fs';
import { PreparationMetrics } from '../../src/utils/preparation-metrics';

const roots: string[] = [];
function root(): string {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'deps-package-path-')));
  roots.push(directory);
  return directory;
}
function pkg(directory: string, data: object): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify(data));
}
afterEach(() => {
  roots.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }));
  clearPackageJsonCache();
});

it('preserves package self-reference ahead of another installed package with the same name', () => {
  const directory = root();
  pkg(directory, { name: 'provider', exports: { './package.json': './package.json' } });
  pkg(join(directory, 'node_modules/provider'), { name: 'provider', version: '2.0.0' });
  mkdirSync(join(directory, 'src'));
  expect(findPackagePath('provider', join(directory, 'src'))).toBe(directory);
});

it.each([false, true])(
  'locates a hoisted scoped manifest using Node lookup order (hiddenManifest=%s)',
  (hiddenManifest) => {
    const name = '@scope/provider';
    const request = name + '/package.json';
    const directory = root();
    const consumer = join(directory, 'node_modules/consumer');
    pkg(consumer, { name: 'consumer' });
    const provider = join(directory, 'node_modules', name);
    const manifest = join(provider, 'package.json');
    pkg(provider, { name, ...(hiddenManifest ? { exports: './index.js' } : {}) });
    writeFileSync(join(provider, 'index.js'), 'module.exports = {};');
    pkg(join(directory, 'node_modules/node_modules', name), { name: 'wrong-provider' });

    const nativeRequire = createRequire(join(consumer, 'package.json'));
    if (hiddenManifest) {
      expect(() => nativeRequire.resolve(request)).toThrow(
        expect.objectContaining({ code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' }),
      );
    } else {
      expect(nativeRequire.resolve(request)).toBe(manifest);
    }

    const trace: PackageLookupTrace = { missing: new Map() };
    const nearer = join(consumer, 'node_modules');
    expect(findPackagePath(name, consumer, undefined, trace)).toBe(provider);
    expect(trace).toEqual({
      manifest,
      missing: new Map([[join(nearer, request), nearer]]),
    });
  },
);

it.each(['retargeted', 'removed'])(
  'uses the current installation after a scoped alias link is %s',
  (change) => {
    const directory = root();
    const name = '@compat/dcr-test-provider';
    pkg(directory, { name: 'host' });
    const old = join(directory, 'store/old');
    const fresh = join(directory, 'store/fresh');
    pkg(old, { name: 'provider', version: '1.0.0' });
    pkg(fresh, { name: 'provider', version: '2.0.0' });
    const modules = join(directory, 'node_modules');
    const link = join(modules, name);
    const manifest = join(link, 'package.json');
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(old, link, 'junction');
    const nativeRequire = createRequire(join(directory, 'package.json'));
    expect(nativeRequire.resolve(name + '/package.json')).toBe(join(old, 'package.json'));

    const inputs = new DependencyInputs();
    const trace: PackageLookupTrace = { missing: new Map() };
    expect(inputs.record(() => findPackagePath(name, directory, undefined, trace))).toBe(old);
    expect(trace.manifest).toBe(manifest);
    expect(inputs.matches()).toBe(true);

    unlinkSync(link);
    const target = change === 'retargeted' ? fresh : null;
    if (target) symlinkSync(target, link, 'junction');
    expect(inputs.matches()).toBe(false);

    const nextTrace: PackageLookupTrace = { missing: new Map() };
    expect(findPackagePath(name, directory, undefined, nextTrace)).toBe(target);
    expect(nextTrace.manifest).toBe(target ? manifest : undefined);
    expect(nextTrace.missing.get(manifest)).toBe(target ? undefined : modules);
  },
);

it('checks a newly created lookup directory for a different package outside preparation', () => {
  const directory = root();
  pkg(directory, { name: 'host' });
  expect(findPackagePath('first', directory)).toBeNull();

  const provider = join(directory, 'node_modules', 'second');
  pkg(provider, { name: 'second', version: '1.0.0' });
  expect(findPackagePath('second', directory)).toBe(provider);
});

it.each(['directory', 'manifest'])(
  'observes a missing %s ahead of the hoisted package',
  (missing) => {
    const workspace = root();
    const app = join(workspace, 'app');
    const modules = join(app, 'node_modules');
    const nearer = join(modules, 'provider');
    const hoisted = join(workspace, 'node_modules/provider');
    pkg(app, { name: 'app' });
    pkg(hoisted, { name: 'provider' });
    if (missing === 'manifest') mkdirSync(modules);

    const inputs = new DependencyInputs();
    expect(inputs.record(() => findPackagePath('provider', app))).toBe(hoisted);
    expect(inputs.includes(missing === 'directory' ? modules : join(nearer, 'package.json'))).toBe(
      true,
    );
    expect(inputs.matches()).toBe(true);

    pkg(nearer, { name: 'provider' });
    expect(inputs.matches()).toBe(false);
    expect(findPackagePath('provider', app)).toBe(nearer);
  },
);

it('reuses exact manifest probes across importers without losing nearer missing inputs', () => {
  const workspace = root();
  const host = join(workspace, 'app');
  const a = join(host, 'modules/a');
  const b = join(host, 'modules/b');
  const hoisted = join(workspace, 'node_modules/provider');
  const nearer = join(host, 'node_modules/provider');
  for (const [directory, name] of [
    [a, 'a'],
    [b, 'b'],
    [hoisted, 'provider'],
  ] as const) {
    pkg(directory, { name });
  }
  mkdirSync(nearer, { recursive: true });
  const observations = new DependencyInputs();
  const metrics = new PreparationMetrics();
  const cache = createFileSystemCache(metrics);
  const traces = [a, b].map(() => ({ missing: new Map<string, string>() }));

  withFileSystemCache(cache, () =>
    observations.record(() => {
      expect(findPackagePath('provider', a, undefined, traces[0])).toBe(hoisted);
      const first = metrics.counts.lookupProbes;
      expect(findPackagePath('provider', b, undefined, traces[1])).toBe(hoisted);
      // The second importer only checks its own node_modules directory.
      expect(metrics.counts.lookupProbes - first).toBe(1);
    }),
  );
  const manifest = join(nearer, 'package.json');
  expect(traces.every(({ missing }) => missing.has(manifest))).toBe(true);
  expect(observations.matches()).toBe(true);
  pkg(nearer, { name: 'provider' });
  expect(observations.matches()).toBe(false);
  expect(new DependencyInputs().record(() => findPackagePath('provider', b))).toBe(nearer);
});

it.runIf(process.platform !== 'win32')(
  'skips a looping package directory when looking for metadata',
  () => {
    const workspace = root();
    const app = join(workspace, 'app');
    const hoisted = join(workspace, 'node_modules/provider');
    pkg(app, { name: 'app' });
    pkg(hoisted, { name: 'provider' });
    mkdirSync(join(app, 'node_modules'));
    symlinkSync('provider', join(app, 'node_modules/provider'), 'dir');

    const inputs = new DependencyInputs();
    expect(inputs.record(() => findPackagePath('provider', app))).toBe(hoisted);
    expect(inputs.reusable).toBe(false);
  },
);

it.runIf(process.platform !== 'win32' && process.getuid?.() !== 0)(
  'does not claim a manifest in an inaccessible lookup directory',
  () => {
    const workspace = root();
    const app = join(workspace, 'app');
    const modules = join(app, 'node_modules');
    const hoisted = join(workspace, 'node_modules/provider');
    pkg(app, { name: 'app' });
    pkg(hoisted, { name: 'provider' });
    pkg(join(modules, 'provider'), { name: 'provider' });

    chmodSync(modules, 0o600);
    try {
      const inputs = new DependencyInputs();
      expect(
        inputs.record(() => [
          findPackagePath('provider', app),
          findPackagePath('missing-provider', app),
        ]),
      ).toEqual([hoisted, null]);
      expect(inputs.reusable).toBe(false);
    } finally {
      chmodSync(modules, 0o700);
    }
  },
);

it('skips a directory named package.json even if it belongs to a nearer package directory', () => {
  const workspace = root();
  const app = join(workspace, 'app');
  const hoisted = join(workspace, 'node_modules/provider');
  pkg(app, { name: 'app' });
  pkg(hoisted, { name: 'provider' });
  mkdirSync(join(app, 'node_modules/provider/package.json'), { recursive: true });

  expect(findPackagePath('provider', app)).toBe(hoisted);
});

it.runIf(process.platform !== 'win32')(
  'revalidates a previously absent manifest that now has a broken link',
  () => {
    const workspace = root();
    const app = join(workspace, 'app');
    const hoisted = join(workspace, 'node_modules/provider');
    const nearer = join(app, 'node_modules/provider');
    pkg(app, { name: 'app' });
    pkg(hoisted, { name: 'provider' });
    mkdirSync(nearer, { recursive: true });

    const inputs = new DependencyInputs();
    expect(inputs.record(() => findPackagePath('provider', app))).toBe(hoisted);
    expect(inputs.matches()).toBe(true);

    symlinkSync('package.json', join(nearer, 'package.json'), 'file');
    expect(inputs.matches()).toBe(false);
    expect(findPackagePath('provider', app)).toBe(nearer);
  },
);

it.runIf(process.platform !== 'win32')(
  'keeps realpathSync semantics when a link target climbs after a segment',
  () => {
    const directory = root();
    const modules = join(directory, 'node_modules');
    const lexical = join(modules, 'pkg');
    const physical = join(modules, 'store/pkg');
    pkg(lexical, { name: 'pkg' });
    pkg(physical, { name: 'pkg' });
    const other = join(modules, 'other');
    pkg(other, { name: 'other' });
    symlinkSync('../other', join(lexical, 'sub'), 'dir');
    mkdirSync(join(physical, 'sub'));
    mkdirSync(join(modules, 'store/inside'), { recursive: true });
    symlinkSync('store/inside', join(modules, 'jump'), 'dir');
    const linked = join(modules, 'linked');
    symlinkSync('jump/../pkg', linked, 'dir');

    // Node and the kernel follow different parents here. A cached parent
    // must not be combined with the kernel's view of the child.
    expect(canonicalPath(linked)).toBe(realpathSync(linked));
    const child = join(linked, 'sub');
    expect(realpathSync(child)).toBe(other);
    expect(canonicalPath(child)).toBe(realpathSync(child));
  },
);

it('invalidates direct and speculative lookups when an unchanged link leads to a new package', () => {
  const app = root();
  const modules = join(app, 'node_modules');
  const target = join(app, 'store/pkg');
  const other = join(app, 'other');
  pkg(app, { name: 'app' });
  pkg(target, { name: 'pkg' });
  pkg(other, { name: 'pkg' });
  mkdirSync(modules);
  symlinkSync(
    process.platform === 'win32' ? target : '../store/pkg',
    join(modules, 'pkg'),
    'junction',
  );

  const direct = new DependencyInputs();
  const speculative = new DependencyInputs();
  const matches = () => findMatchingPackagePaths(['pkg'], app, (_, path) => path === other);
  expect(direct.record(() => findPackagePath('pkg', app))).toBe(target);
  expect(speculative.record(matches).size).toBe(0);
  expect(direct.matches()).toBe(true);
  expect(speculative.matches()).toBe(true);

  rmSync(target, { recursive: true });
  symlinkSync(other, target, 'junction');
  expect(direct.matches()).toBe(false);
  expect(speculative.matches()).toBe(false);
  expect(matches().get('pkg')).toBe(other);
});

it.runIf(process.platform !== 'win32')(
  'resolves a link with leading parent segments without a full realpath',
  () => {
    const directory = root();
    const target = join(directory, 'store/pkg');
    pkg(target, { name: 'pkg' });
    const holder = join(directory, 'a/b');
    mkdirSync(holder, { recursive: true });
    const link = join(holder, 'link');
    symlinkSync('../../store/pkg', link, 'junction');

    const metrics = new PreparationMetrics();
    const cache = createFileSystemCache(metrics);
    withFileSystemCache(cache, () => {
      canonicalPath(holder, cache);
      const before = metrics.counts.realpaths;
      expect(canonicalPath(link, cache)).toBe(target);
      expect(metrics.counts.realpaths).toBe(before);
    });
  },
);

it('invalidates inputs when a path swaps between a link and a directory', () => {
  const directory = root();
  const target = join(directory, 'store/pkg');
  pkg(target, { name: 'pkg' });
  const modules = join(directory, 'node_modules');
  const slot = join(modules, 'slot');
  mkdirSync(modules, { recursive: true });
  symlinkSync(target, slot, 'junction');

  const linkedInputs = new DependencyInputs();
  const linkedCache = createFileSystemCache();
  withFileSystemCache(linkedCache, () =>
    linkedInputs.record(() => canonicalPath(slot, linkedCache)),
  );
  expect(linkedInputs.matches()).toBe(true);

  unlinkSync(slot);
  mkdirSync(slot);
  writeFileSync(join(slot, 'package.json'), '{}');
  expect(linkedInputs.matches()).toBe(false);

  const directoryInputs = new DependencyInputs();
  const directoryCache = createFileSystemCache();
  withFileSystemCache(directoryCache, () =>
    directoryInputs.record(() => canonicalPath(slot, directoryCache)),
  );
  expect(directoryInputs.matches()).toBe(true);

  rmSync(slot, { recursive: true, force: true });
  symlinkSync(target, slot, 'junction');
  expect(directoryInputs.matches()).toBe(false);
});

it('does not trust a dangling link or reuse its parent checks after clearing the cache', () => {
  const app = root();
  const slot = join(app, 'slot');
  const target = join(app, 'store/pkg');
  const other = join(app, 'other');
  const cache = createFileSystemCache();
  mkdirSync(join(app, 'store'));
  symlinkSync(target, slot, 'junction');
  expect(canonicalPath(slot, cache)).toBe(slot);
  expect(getCachedRealPath(slot, cache)).toBeUndefined();

  pkg(target, { name: 'pkg' });
  clearPackageJsonCache(cache);
  expect(canonicalPath(slot, cache)).toBe(target);

  pkg(join(other, 'pkg'), { name: 'pkg' });
  rmSync(join(app, 'store'), { recursive: true });
  symlinkSync(other, join(app, 'store'), 'junction');
  clearPackageJsonCache(cache);
  expect(canonicalPath(slot, cache)).toBe(realpathSync(slot));
  expect(getCachedRealPath(slot, cache)).toBe(join(other, 'pkg'));
});
