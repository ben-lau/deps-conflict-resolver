import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  realpathSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { resolveConfig } from 'vite';
import { createRequire } from 'node:module';
import { createResolver } from '../../src';
import { createDependencyAnalyzer } from '../../src/core/dependency-analyzer';
import { createWorkspaceDetector } from '../../src/core/workspace-detector';
import * as packageManager from '../../src/core/package-manager-adapter';
import { ResolutionError } from '../../src/core/resolution-error';
import { createPreparationResolver, getResolverBuild } from '../../src/core/resolver';
import { mockRegistry } from '../support/registry';
import { depsConflictResolverVitePlugin } from '../../src/plugins/vite';
import { clearPackageJsonCache, getCachedRealPath } from '../../src/utils/fs';
import type { AnalysisResult, PackageJson } from '../../src/types';

const roots: string[] = [];

function project(manifest: PackageJson, prefix = 'deps-resolution-'): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  roots.push(root);
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ name: 'host', version: '1.0.0', ...manifest }),
  );
  return root;
}

function pkg(root: string, name: string, manifest: PackageJson & Record<string, unknown>): string {
  const directory = join(root, 'node_modules', name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', ...manifest }),
  );
  writeFileSync(join(directory, 'index.js'), 'export {};');
  return directory;
}

function baseOptions(root: string, dependencies = ['legacy']) {
  return {
    projectRoot: root,
    dependencies,
    autoInstall: false,
    packageManager: 'npm' as const,
    registry: 'https://registry.example.test',
  };
}

function requestPath(request: Parameters<typeof fetch>[0]): string {
  return new URL(request instanceof Request ? request.url : request).pathname;
}

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
  clearPackageJsonCache();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('peer requests with an npm alias target', () => {
  it.each(['2.1.0', '3.0.0'])(
    'checks target identity even when the host request name is installed at %s',
    async (hostVersion) => {
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          api: hostVersion,
          'api-compat': 'npm:api@2.1.0',
          'engine-compat': 'npm:engine@2.1.0',
        },
      });
      const consumer = pkg(root, 'legacy', { peerDependencies: { api: 'npm:engine@^2' } });
      pkg(root, 'api', { version: hostVersion });
      pkg(root, 'api-compat', { name: 'api', version: '2.1.0' });
      pkg(root, 'engine-compat', { name: 'engine', version: '2.1.0' });

      const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });

      expect(resolver.resolveModule('api/feature', join(consumer, 'index.js'))).toBe(
        'engine-compat/feature',
      );
      expect(resolver.resolveModule('api', join(root, 'index.js'))).toBeNull();
      expect(resolver.getDiagnostics()).toEqual([]);
      const [mapping] = resolver.getAnalysisResult()!.aliasMappings;
      expect(mapping).toMatchObject({ targetPackageName: 'engine', installSpec: '' });
      expect(mapping).not.toHaveProperty('selection');
    },
  );

  it('keeps consumers of the same request name on their declared targets', async () => {
    const root = project({
      dependencies: {
        first: '1.0.0',
        second: '1.0.0',
        api: '3.0.0',
        'engine-compat': 'npm:engine@2.0.0',
        'worker-compat': 'npm:worker@2.0.0',
      },
    });
    const first = pkg(root, 'first', {
      dependencies: { second: '1.0.0' },
      peerDependencies: { api: 'npm:engine@^2' },
    });
    const second = pkg(root, 'second', { peerDependencies: { api: 'npm:worker@^2' } });
    pkg(root, 'api', { version: '3.0.0' });
    pkg(root, 'engine-compat', { name: 'engine', version: '2.0.0' });
    pkg(root, 'worker-compat', { name: 'worker', version: '2.0.0' });

    const resolver = await createResolver({
      ...baseOptions(root, ['first', 'second']),
      offline: true,
      strict: true,
    });

    expect(resolver.resolveModule('api', join(first, 'index.js'))).toBe('engine-compat');
    expect(resolver.resolveModule('api', join(second, 'index.js'))).toBe('worker-compat');
    expect(resolver.getDiagnostics()).toEqual([]);
  });

  it('reports different targets required by two routes to one physical importer', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        alternate: 'npm:legacy@1.0.0',
        api: '2.0.0',
        'engine-compat': 'npm:engine@2.0.0',
      },
    });
    const consumer = pkg(root, 'legacy', { peerDependencies: { api: 'npm:engine@^2' } });
    symlinkSync(consumer, join(root, 'node_modules/alternate'), 'junction');
    pkg(root, 'api', { version: '2.0.0' });
    pkg(root, 'engine-compat', { name: 'engine', version: '2.0.0' });

    const options = {
      ...baseOptions(root, ['legacy', 'alternate']),
      offline: true,
      peerOverrides: { alternate: { api: '^2' } },
    };
    const resolver = await createResolver(options);

    expect(resolver.resolveModule('api', join(consumer, 'index.js'))).toBeNull();
    await expect(createResolver({ ...options, strict: true })).rejects.toMatchObject({
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: 'AMBIGUOUS_IMPORTER', importerPaths: [consumer] }),
      ]),
    });
  });

  it('reuses one verified provider for different request names', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        api: '3.0.0',
        sdk: '3.0.0',
        'engine-compat': 'npm:engine@2.0.0',
      },
    });
    const consumer = pkg(root, 'legacy', {
      peerDependencies: { api: 'npm:engine@^2', sdk: 'npm:engine@^2' },
    });
    for (const name of ['api', 'sdk']) pkg(root, name, { version: '3.0.0' });
    pkg(root, 'engine-compat', { name: 'engine', version: '2.0.0' });

    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });

    expect(resolver.resolveModule('api', join(consumer, 'index.js'))).toBe('engine-compat');
    expect(resolver.resolveModule('sdk', join(consumer, 'index.js'))).toBe('engine-compat');
  });

  it('links the alias peer to the right target and keeps the host request native', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        api: '3.0.0',
        adapter: '2.0.0',
        'engine-compat': 'npm:engine@2.0.0',
        'adapter-compat': 'npm:adapter@1.0.0',
      },
    });
    const consumer = pkg(root, 'legacy', {
      peerDependencies: { api: 'npm:engine@^2', adapter: '^1' },
    });
    pkg(root, 'api', { version: '3.0.0' });
    pkg(root, 'adapter', { version: '2.0.0' });
    pkg(root, 'engine-compat', { name: 'engine', version: '2.0.0' });
    const adapter = pkg(root, 'adapter-compat', {
      name: 'adapter',
      peerDependencies: { api: 'npm:engine@^2' },
    });

    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });

    expect(resolver.resolveModule('adapter', join(consumer, 'index.js'))).toBe('adapter-compat');
    expect(resolver.resolveModule('api', join(adapter, 'index.js'))).toBe('engine-compat');
    expect(resolver.resolveModule('api', join(root, 'index.js'))).toBeNull();
  });

  it('fetches and installs the scoped target and verifies reuse of an unsaved install', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', api: '3.0.0' } });
    const consumer = pkg(root, 'legacy', { peerDependencies: { api: 'npm:@tools/engine@^2' } });
    pkg(root, 'api', { version: '3.0.0' });
    const target = { name: '@tools/engine', version: '2.1.0' };
    const fetch = mockRegistry(target);
    const install = vi.fn(async ([spec]: string[]) => {
      const aliasName = spec!.slice(0, spec!.indexOf('@npm:'));
      pkg(root, aliasName, target);
      return { success: true, exitCode: 0, stdout: '', stderr: '', timedOut: false };
    });
    vi.spyOn(packageManager, 'createPackageManagerAdapter').mockReturnValue({ install });

    const resolver = await createResolver({
      ...baseOptions(root),
      autoInstall: true,
      strict: true,
    });

    expect(fetch.mock.calls.map(([request]) => decodeURIComponent(requestPath(request)))).toEqual([
      '/@tools/engine',
    ]);
    const aliasName = resolver.resolveModule('api', join(consumer, 'index.js'));
    expect(aliasName).toBeTruthy();
    expect(install).toHaveBeenCalledExactlyOnceWith([aliasName + '@npm:@tools/engine@2.1.0']);
    expect(resolver.getInstallResult()).toMatchObject({ installed: [aliasName], failed: [] });
  });
});

describe('diagnostics and deterministic offline operation', () => {
  it('summarizes related startup warnings without discarding consumer diagnostics', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', runtime: '3.0.0' } });
    pkg(root, 'legacy', { dependencies: { first: '1.0.0', second: '1.0.0' } });
    for (const name of ['first', 'second']) {
      pkg(root, name, { peerDependencies: { runtime: '^2' } });
    }
    pkg(root, 'runtime', { version: '3.0.0' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const resolver = await createResolver({ ...baseOptions(root), offline: true });

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.stringContaining('2 observations. Run doctor for details.'),
    );
    expect(resolver.getDiagnostics()).toEqual([
      expect.objectContaining({ code: 'TRANSITIVE_PEER_CONFLICT', requestedBy: ['legacy>first'] }),
      expect.objectContaining({ code: 'TRANSITIVE_PEER_CONFLICT', requestedBy: ['legacy>second'] }),
    ]);
  });

  function vueProject(withAlias = true) {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        vue: '3.5.0',
        ...(withAlias ? { vue2: 'npm:vue@2.7.16' } : {}),
      },
    });
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^2.0.0' } });
    pkg(root, 'vue', { version: '3.5.0' });
    if (withAlias) pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    return { root, legacy };
  }

  it.each([false, true])('isolates resolver debug logging (concurrent=%s)', async (concurrent) => {
    const verbose = { ...baseOptions(vueProject().root), offline: true, debug: true };
    const quiet = { ...baseOptions(vueProject().root), offline: true, debug: false };
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);

    const first = createResolver(verbose);
    if (!concurrent) await first;
    await Promise.all([first, createResolver(quiet)]);

    expect(
      debug.mock.calls.filter(([, message]) => message === 'Starting dependency analysis...'),
    ).toHaveLength(1);
  });

  it('runs offline without network, installation, or manifest/lockfile changes', async () => {
    const { root, legacy } = vueProject();
    const fetch = vi.spyOn(globalThis, 'fetch');
    writeFileSync(join(root, 'package-lock.json'), '{"lockfileVersion":3}');
    const before = ['package.json', 'package-lock.json'].map((file) =>
      readFileSync(join(root, file), 'utf8'),
    );
    const resolver = await createResolver({
      ...baseOptions(root),
      autoInstall: true,
      offline: true,
      strict: true,
    });

    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
    expect(fetch).not.toHaveBeenCalled();
    expect(resolver.getOptions().autoInstall).toBe(false);
    expect(resolver.getInstallResult()).toBeNull();
    expect(
      ['package.json', 'package-lock.json'].map((file) => readFileSync(join(root, file), 'utf8')),
    ).toEqual(before);
  });

  it('isolates published rules from analysis results and installation notifications', async () => {
    const { root, legacy } = vueProject();
    const onInstallComplete = vi.fn((mappings: AnalysisResult['aliasMappings']) => {
      mappings[0]!.aliasName = 'vue';
    });
    const resolver = await createResolver(
      { ...baseOptions(root), autoInstall: true, strict: true },
      { onInstallComplete },
    );
    const fingerprint = resolver.getResolutionFingerprint();
    const result = resolver.getAnalysisResult()!;
    result.aliasMappings[0]!.aliasName = 'edited';
    result.analyzedDependencies.clear();
    result.diagnostics!.push({
      code: 'PEER_NOT_INSTALLED',
      severity: 'error',
      packageName: 'vue',
      message: 'edited',
    });

    expect(onInstallComplete).toHaveBeenCalledTimes(1);
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
    expect(resolver.getAliasPathMappings().map(({ aliasName }) => aliasName)).toEqual(['vue2']);
    expect(resolver.getAnalysisResult()?.analyzedDependencies.has('legacy')).toBe(true);
    expect(resolver.getDiagnostics()).toEqual([]);
    expect(resolver.getResolutionFingerprint()).toBe(fingerprint);
  });

  it('reads each prepared generation using the host visibility captured at preparation', async () => {
    const { root, legacy } = vueProject();
    const first = pkg(legacy, 'shared', { version: '1.0.0' });
    const second = pkg(root, 'second', { dependencies: { shared: '^2' } });
    const secondShared = pkg(second, 'shared', {
      version: '2.0.0',
      peerDependencies: { vue: '^3' },
    });
    writeFileSync(
      join(legacy, 'package.json'),
      JSON.stringify({
        name: 'legacy',
        version: '1.0.0',
        dependencies: { shared: '^1' },
        peerDependencies: { vue: '^2' },
      }),
    );
    const slot = join(root, 'node_modules/shared');
    symlinkSync(secondShared, slot, 'junction');
    const resolver = await createResolver({
      ...baseOptions(root, ['legacy', 'second']),
      offline: true,
      strict: true,
    });

    rmSync(slot);
    symlinkSync(first, slot, 'junction');
    writeFileSync(join(secondShared, 'package.json'), '{"name":"shared","version":"2.1.0"}');

    const previous = resolver.getAnalysisResult()!;
    expect(previous.analyzedDependencies.get('shared')).toMatchObject({
      version: '2.0.0',
      dependencyPath: ['second'],
      peerDependencies: { vue: '^3' },
    });
    resolver.invalidate();
    await resolver.initialize();

    expect(resolver.getAnalysisResult()?.analyzedDependencies.get('shared')).toMatchObject({
      version: '1.0.0',
      dependencyPath: ['legacy'],
    });
    expect(previous.analyzedDependencies.get('shared')?.version).toBe('2.0.0');
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
  });

  it('reports unresolved offline aliases and rejects them in strict mode', async () => {
    const { root } = vueProject(false);
    const fetch = vi.spyOn(globalThis, 'fetch');
    const resolver = await createResolver({ ...baseOptions(root), offline: true });
    expect(resolver.getDiagnostics()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING', severity: 'error' }),
      ]),
    );
    await expect(
      createResolver({ ...baseOptions(root), offline: true, strict: true }),
    ).rejects.toBeInstanceOf(ResolutionError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { installedPeer: 'renderer', offline: false, plannedAliasExists: false },
    { installedPeer: 'runtime', offline: false, plannedAliasExists: false },
    { installedPeer: 'runtime', offline: false, plannedAliasExists: true },
    { installedPeer: 'runtime', offline: true, plannedAliasExists: false },
  ])(
    'warns about descendants of active aliases only ($installedPeer, offline=$offline, planned alias on disk=$plannedAliasExists)',
    async ({ installedPeer, offline, plannedAliasExists }) => {
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          stable: '1.0.0',
          runtime: '4.0.0',
          [installedPeer]: '4.0.0',
          compat: `npm:${installedPeer}@1.0.0`,
        },
      });
      pkg(root, 'runtime', { version: '4.0.0' });
      if (installedPeer !== 'runtime') pkg(root, installedPeer, { version: '4.0.0' });
      pkg(root, 'compat', { name: installedPeer, version: '1.0.0' });
      if (plannedAliasExists) pkg(root, 'aliased-runtime2', { name: 'runtime', version: '2.0.0' });
      pkg(root, 'legacy', {
        dependencies: { 'uncovered-child': '1.0.0' },
        peerDependencies: { runtime: '^2.0.0' },
      });
      pkg(root, 'stable', {
        dependencies: { 'covered-child': '1.0.0' },
        peerDependencies: { [installedPeer]: '^1.0.0' },
      });
      const uncovered = pkg(root, 'uncovered-child', { peerDependencies: { runtime: '^3.0.0' } });
      const covered = pkg(root, 'covered-child', {
        peerDependencies: { [installedPeer]: '^3.0.0' },
      });
      const fetch = mockRegistry({ name: 'runtime', version: '2.0.0' });

      const resolver = await createResolver({
        ...baseOptions(root, ['legacy', 'stable']),
        offline,
      });
      const diagnostics = resolver.getDiagnostics();
      expect(diagnostics).toContainEqual(
        expect.objectContaining({
          code: offline ? 'OFFLINE_ALIAS_MISSING' : 'ALIAS_NOT_INSTALLED',
          packageName: 'runtime',
          severity: 'error',
        }),
      );
      expect(diagnostics.filter(({ code }) => code === 'ALIAS_PEER_UNSATISFIED')).toEqual([
        expect.objectContaining({
          packageName: installedPeer,
          severity: 'warning',
          importerPaths: [covered],
        }),
      ]);
      expect(resolver.resolveModule('runtime', join(uncovered, 'index.js'))).toBeNull();
      expect(resolver.resolveModule(installedPeer, join(covered, 'index.js'))).toBe('compat');
      if (offline) expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    { workspace: false, sameResolver: true },
    { workspace: false, sameResolver: false },
    { workspace: true, sameResolver: true },
    { workspace: true, sameResolver: false },
  ])(
    'reads current declarations before a new generation: workspace=$workspace, sameResolver=$sameResolver',
    async ({ workspace, sameResolver }) => {
      const { root } = vueProject();
      const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      let projectRoot = root;
      if (workspace) {
        manifest.workspaces = ['packages/*'];
        writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
        projectRoot = join(root, 'packages/app');
        mkdirSync(projectRoot, { recursive: true });
        writeFileSync(
          join(projectRoot, 'package.json'),
          JSON.stringify({ name: 'app', dependencies: { legacy: '1.0.0' } }),
        );
      }
      const options = { ...baseOptions(projectRoot), autoInstall: true, strict: true };
      const resolver = await createResolver(options);
      delete manifest.dependencies.vue;
      writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
      if (sameResolver) resolver.invalidate();
      await expect(
        sameResolver ? resolver.initialize() : createResolver(options),
      ).rejects.toMatchObject({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'PEER_NOT_DECLARED', packageName: 'vue' }),
        ]),
      });
      manifest.dependencies.vue = '3.5.0';
      writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
      if (sameResolver) await resolver.initialize();
      const recovered = sameResolver ? resolver : await createResolver(options);
      expect(recovered.getDiagnostics()).toEqual([]);
    },
  );

  it.each([false, true])(
    'rejects the wrong installed package regardless of graph traversal: visited=%s',
    async (graphVisitsAlias) => {
      const { root } = vueProject();
      pkg(root, 'vue2', { name: 'unrelated-package', version: '2.7.16' });
      pkg(root, 'legacy', {
        peerDependencies: { vue: '^2' },
        ...(graphVisitsAlias ? { dependencies: { vue2: 'npm:vue@2.7.16' } } : {}),
      });
      await expect(
        createResolver({ ...baseOptions(root), offline: true, strict: true }),
      ).rejects.toMatchObject({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING' }),
        ]),
      });
    },
  );

  it.each([
    { context: 'same consumer', recentPeer: '^4', expected: 'renderer-compatible' },
    { context: 'same consumer', recentPeer: '^3', expected: 'renderer-compatible' },
    { context: 'different consumers', recentPeer: '^3', expected: 'renderer-new' },
    { context: 'explicit exclusion', recentPeer: '^3', expected: 'renderer-new' },
    { context: 'excluded renderer consumer', recentPeer: '^3', expected: 'renderer-new' },
    { context: 'excluded renderer peer', recentPeer: '^3', expected: 'renderer-new' },
  ])(
    'chooses an installed renderer for $context and a newer $recentPeer peer',
    async ({ context, recentPeer, expected }) => {
      const shared = context !== 'different consumers';
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          ...(!shared && { 'legacy-runtime': '1.0.0' }),
          renderer: '2.0.0',
          runtime: '3.0.0',
          'renderer-new': 'npm:renderer@1.2.0',
          'renderer-compatible': 'npm:renderer@1.1.0',
          'runtime-two': 'npm:runtime@2.0.0',
        },
      });
      const legacy = pkg(root, 'legacy', {
        peerDependencies: { renderer: '^1', ...(shared && { runtime: '^2' }) },
      });
      if (!shared) pkg(root, 'legacy-runtime', { peerDependencies: { runtime: '^2' } });
      pkg(root, 'renderer', { version: '2.0.0' });
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'renderer-new', {
        name: 'renderer',
        version: '1.2.0',
        peerDependencies: { runtime: recentPeer },
      });
      pkg(root, 'renderer-compatible', {
        name: 'renderer',
        version: '1.1.0',
        peerDependencies: { runtime: '^2' },
      });
      pkg(root, 'runtime-two', { name: 'runtime', version: '2.0.0' });

      const resolver = await createResolver({
        ...baseOptions(root, shared ? ['legacy'] : ['legacy', 'legacy-runtime']),
        offline: true,
        strict: true,
        excludeRedirects: {
          runtime:
            context === 'explicit exclusion'
              ? ['legacy']
              : context === 'excluded renderer peer'
                ? ['renderer-new']
                : [],
          renderer: context === 'excluded renderer consumer' ? ['legacy'] : [],
        },
      });
      expect(resolver.getAliasPathMappings()).toContainEqual(
        expect.objectContaining({ aliasName: expected }),
      );
      expect(resolver.resolveModule('renderer', join(legacy, 'index.js'))).toBe(
        context === 'excluded renderer consumer' ? null : expected,
      );
      expect(
        resolver.resolveModule('runtime', join(root, 'node_modules', expected, 'index.js')),
      ).toBe(expected === 'renderer-compatible' ? 'runtime-two' : null);
    },
  );

  it.each(['^3', '^4'])(
    'uses registry metadata to avoid a renderer with the incompatible peer %s',
    async (recentPeer) => {
      const root = project({
        dependencies: { legacy: '1.0.0', renderer: '2.0.0', runtime: '3.0.0' },
      });
      pkg(root, 'legacy', { peerDependencies: { renderer: '^1', runtime: '^2' } });
      pkg(root, 'renderer', { version: '2.0.0' });
      pkg(root, 'runtime', { version: '3.0.0' });
      const manifests: Record<string, Record<string, PackageJson>> = {
        renderer: {
          '1.2.0': {
            name: 'renderer',
            version: '1.2.0',
            peerDependencies: { runtime: recentPeer },
          },
          '1.1.0': { name: 'renderer', version: '1.1.0', peerDependencies: { runtime: '^2' } },
        },
        runtime: { '2.0.0': { name: 'runtime', version: '2.0.0' } },
      };
      const registryFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (request) => {
        const [, name = '', version] = requestPath(request).split('/');
        const versions = manifests[name];
        return Response.json(version ? versions?.[version] : { name, versions });
      });

      const resolver = await createResolver(baseOptions(root));
      expect(resolver.getAnalysisResult()?.aliasMappings).toEqual([
        expect.objectContaining({ originalName: 'renderer', resolvedVersion: '1.1.0' }),
        expect.objectContaining({ originalName: 'runtime', resolvedVersion: '2.0.0' }),
      ]);
      expect(registryFetch.mock.calls.map(([request]) => requestPath(request)).sort()).toEqual([
        '/renderer',
        '/runtime',
      ]);
    },
  );

  it.each(['multiple installed peers', 'explicit inclusion'])(
    'reselects an installed renderer for the chosen peer with %s',
    async (context) => {
      const included = context === 'explicit inclusion';
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          ...(included && { 'legacy-runtime': '1.0.0' }),
          renderer: '2.0.0',
          runtime: '3.0.0',
          'renderer-new': 'npm:renderer@1.2.0',
          'renderer-compatible': 'npm:renderer@1.1.0',
          runtime27: 'npm:runtime@2.7.16',
          ...(!included && { runtime26: 'npm:runtime@2.6.14' }),
        },
      });
      const legacy = pkg(root, 'legacy', {
        peerDependencies: { renderer: '^1', runtime: included ? '^2 || ^3' : '^2' },
      });
      if (included) pkg(root, 'legacy-runtime', { peerDependencies: { runtime: '^2' } });
      pkg(root, 'renderer', { version: '2.0.0' });
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'renderer-new', {
        name: 'renderer',
        version: '1.2.0',
        peerDependencies: { runtime: included ? '^3' : '~2.6.0' },
      });
      const renderer = pkg(root, 'renderer-compatible', {
        name: 'renderer',
        version: '1.1.0',
        peerDependencies: { runtime: '~2.7.0' },
      });
      pkg(root, 'runtime27', { name: 'runtime', version: '2.7.16' });
      if (!included) pkg(root, 'runtime26', { name: 'runtime', version: '2.6.14' });

      const resolver = await createResolver({
        ...baseOptions(root, included ? ['legacy', 'legacy-runtime'] : ['legacy']),
        includeRedirects: included ? { runtime: ['legacy'] } : {},
        offline: true,
        strict: true,
      });
      expect(resolver.resolveModule('renderer', join(legacy, 'index.js'))).toBe(
        'renderer-compatible',
      );
      expect(resolver.resolveModule('runtime', join(legacy, 'index.js'))).toBe('runtime27');
      expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBe('runtime27');
      expect(resolver.getDiagnostics()).toEqual([]);
    },
  );

  it('reuses fetched versions when reselecting a registry alias for an explicit redirect', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        'legacy-runtime': '1.0.0',
        renderer: '2.0.0',
        runtime: '3.0.0',
        runtime27: 'npm:runtime@2.7.16',
      },
    });
    pkg(root, 'legacy', { peerDependencies: { renderer: '^1', runtime: '^2 || ^3' } });
    pkg(root, 'legacy-runtime', { peerDependencies: { runtime: '^2' } });
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'runtime', { version: '3.0.0' });
    pkg(root, 'runtime27', { name: 'runtime', version: '2.7.16' });
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json({
        name: 'renderer',
        versions: {
          '1.2.0': { name: 'renderer', version: '1.2.0', peerDependencies: { runtime: '^3' } },
          '1.1.0': { name: 'renderer', version: '1.1.0', peerDependencies: { runtime: '~2.7.0' } },
        },
      }),
    );

    const resolver = await createResolver({
      ...baseOptions(root, ['legacy', 'legacy-runtime']),
      includeRedirects: { runtime: ['legacy'] },
    });
    expect(resolver.getAnalysisResult()?.aliasMappings).toEqual([
      expect.objectContaining({ originalName: 'renderer', resolvedVersion: '1.1.0' }),
      expect.objectContaining({ aliasName: 'runtime27' }),
    ]);
    expect(resolver.getDiagnostics().map(({ code }) => code)).toEqual(['ALIAS_NOT_INSTALLED']);
    expect(fetch.mock.calls.map(([request]) => requestPath(request))).toEqual(['/renderer']);
  });

  it.each([false, true])(
    'reconsiders installed providers independently of declaration order (%s)',
    async (reverse) => {
      const providers = ['2.7.16', '2.6.14'];
      if (reverse) providers.reverse();
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          renderer: '2.0.0',
          runtime: '3.0.0',
          renderer1: 'npm:renderer@1.0.0',
          ...Object.fromEntries(
            providers.map((version) => [`runtime-${version}`, `npm:runtime@${version}`]),
          ),
        },
      });
      const legacy = pkg(root, 'legacy', { peerDependencies: { renderer: '^1', runtime: '^2' } });
      const renderer = pkg(root, 'renderer1', {
        name: 'renderer',
        peerDependencies: { runtime: '~2.6.0' },
      });
      pkg(root, 'renderer', { version: '2.0.0' });
      pkg(root, 'runtime', { version: '3.0.0' });
      for (const version of providers)
        pkg(root, `runtime-${version}`, { name: 'runtime', version });
      const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
      expect(resolver.resolveModule('renderer', join(legacy, 'index.js'))).toBe('renderer1');
      for (const consumer of [legacy, renderer]) {
        expect(resolver.resolveModule('runtime', join(consumer, 'index.js'))).toBe(
          'runtime-2.6.14',
        );
      }
      expect(resolver.getDiagnostics()).toEqual([]);
    },
  );

  it('can downgrade a pending provider using metadata fetched for this preparation', async () => {
    const root = project({
      dependencies: { legacy: '1', renderer: '2', runtime: '3', renderer1: 'npm:renderer@1.0.0' },
    });
    pkg(root, 'legacy', { peerDependencies: { renderer: '^1', runtime: '^2' } });
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'renderer1', { name: 'renderer', peerDependencies: { runtime: '~2.6.0' } });
    pkg(root, 'runtime', { version: '3.0.0' });
    const fetch = mockRegistry(
      { name: 'runtime', version: '2.7.16' },
      { name: 'runtime', version: '2.6.14' },
    );
    const resolver = await createResolver(baseOptions(root));
    expect(resolver.getAnalysisResult()?.aliasMappings).toContainEqual(
      expect.objectContaining({ originalName: 'runtime', resolvedVersion: '2.6.14' }),
    );
    expect(resolver.getDiagnostics().map(({ code }) => code)).toEqual(['ALIAS_NOT_INSTALLED']);
    expect(fetch.mock.calls.map(([request]) => requestPath(request))).toEqual(['/runtime']);
  });

  it.each([
    ['installed', true],
    ['registry', true],
    ['registry', false],
  ] as const)(
    'reconsiders a %s alias provider across peer contexts (split=%s)',
    async (source, split) => {
      const dependencies = {
        legacy: '1.0.0',
        ...(split && { 'runtime-consumer': '1.0.0' }),
        renderer: '2.0.0',
        renderer1: 'npm:renderer@1.0.0',
        runtime: '3.0.0',
        runtime27: 'npm:runtime@2.7.16',
        ...(source === 'installed' && { runtime26: 'npm:runtime@2.6.14' }),
      };
      const root = project({ dependencies });
      const legacy = pkg(root, 'legacy', {
        peerDependencies: { renderer: '^1', ...(!split && { runtime: '^2' }) },
      });
      const runtimeConsumer = split
        ? pkg(root, 'runtime-consumer', { peerDependencies: { runtime: '^2' } })
        : legacy;
      const renderer = pkg(root, 'renderer1', {
        name: 'renderer',
        peerDependencies: { runtime: '~2.6.0' },
      });
      pkg(root, 'renderer', { version: '2.0.0' });
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'runtime27', { name: 'runtime', version: '2.7.16' });
      const runtime26 = { name: 'runtime', version: '2.6.14' };
      if (source === 'installed') pkg(root, 'runtime26', runtime26);
      const fetch = mockRegistry(
        runtime26,
        { name: 'runtime', version: '2.7.16' },
        {
          name: 'renderer',
          version: '1.0.0',
          peerDependencies: { runtime: '~2.6.0' },
        },
      );
      const install = vi.fn(async ([spec]: string[]) => {
        const alias = spec!.slice(0, spec!.indexOf('@npm:'));
        pkg(root, alias, runtime26);
        writeFileSync(
          join(root, 'package.json'),
          JSON.stringify({
            name: 'host',
            dependencies: { ...dependencies, [alias]: 'npm:runtime@2.6.14' },
          }),
        );
        return { success: true, exitCode: 0, stdout: '', stderr: '', timedOut: false };
      });
      vi.spyOn(packageManager, 'createPackageManagerAdapter').mockReturnValue({ install });

      const resolver = await createResolver({
        ...baseOptions(root, split ? ['legacy', 'runtime-consumer'] : ['legacy']),
        offline: source === 'installed',
        autoInstall: source === 'registry',
        strict: true,
      });
      const alias = resolver.resolveModule('runtime', join(runtimeConsumer, 'index.js'));
      expect(alias).toBeTruthy();
      expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBe(alias);
      expect(resolver.getAnalysisResult()?.aliasMappings).toContainEqual(
        expect.objectContaining({
          aliasName: alias,
          resolvedVersion: '2.6.14',
        }),
      );
      expect(resolver.getDiagnostics()).toEqual([]);
      const requests = fetch.mock.calls.map(([request]) => requestPath(request));
      if (source === 'registry') {
        expect(install.mock.calls).toEqual([[[alias + '@npm:runtime@2.6.14']]]);
        expect(requests.filter((request) => request === '/runtime')).toEqual(['/runtime']);
      } else {
        expect(install).not.toHaveBeenCalled();
        expect(requests).toEqual([]);
      }
    },
  );

  it('rejects an alias whose peers conflict with its only consumer redirect in strict mode', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        renderer: '2.0.0',
        runtime: '3.0.0',
        renderer1: 'npm:renderer@1.0.0',
        runtime2: 'npm:runtime@2.0.0',
      },
    });
    pkg(root, 'legacy', { peerDependencies: { renderer: '^1', runtime: '^2' } });
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'runtime', { version: '3.0.0' });
    pkg(root, 'renderer1', {
      name: 'renderer',
      version: '1.0.0',
      peerDependencies: { runtime: '^3' },
    });
    pkg(root, 'runtime2', { name: 'runtime', version: '2.0.0' });

    await expect(
      createResolver({ ...baseOptions(root), offline: true, strict: true }),
    ).rejects.toMatchObject({
      diagnostics: expect.arrayContaining([
        expect.objectContaining({
          code: 'ALIAS_PEER_UNSATISFIED',
          severity: 'error',
          packageName: 'runtime',
          requestedBy: ['renderer1'],
          message: expect.stringContaining('runtime2@2.0.0'),
        }),
      ]),
    });
  });

  it.each([
    ['^1', false],
    ['npm:renderer-shim@^1', true],
  ])(
    'checks the actual name of an alias peer with requirement %s',
    async (requirement, compatible) => {
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          adapter: '2.0.0',
          adapter1: 'npm:adapter@1.0.0',
          renderer: 'npm:renderer-shim@1.0.0',
        },
      });
      const legacy = pkg(root, 'legacy', { peerDependencies: { adapter: '^1' } });
      pkg(root, 'adapter', { version: '2.0.0' });
      pkg(root, 'adapter1', { name: 'adapter', peerDependencies: { renderer: requirement } });
      pkg(root, 'renderer', { name: 'renderer-shim' });

      const preparing = createResolver({ ...baseOptions(root), offline: true, strict: true });
      if (compatible) {
        const resolver = await preparing;
        expect(resolver.resolveModule('adapter', join(legacy, 'index.js'))).toBe('adapter1');
        expect(resolver.getDiagnostics()).toEqual([]);
      } else {
        await expect(preparing).rejects.toMatchObject({
          diagnostics: [
            expect.objectContaining({ code: 'ALIAS_PEER_UNSATISFIED', packageName: 'renderer' }),
          ],
        });
      }
    },
  );

  it('assigns distinct aliases to scoped and unscoped packages with the same normalized name', async () => {
    const root = project({
      dependencies: { consumer: '1.0.0', '@scope/foo': '2.0.0', 'scope-foo': '2.0.0' },
    });
    pkg(root, 'consumer', { peerDependencies: { '@scope/foo': '^1', 'scope-foo': '^1' } });
    for (const name of ['@scope/foo', 'scope-foo']) pkg(root, name, { version: '2.0.0' });
    mockRegistry(
      { name: '@scope/foo', version: '1.0.0' },
      { name: '@scope/foo', version: '2.0.0' },
      { name: 'scope-foo', version: '1.0.0' },
      { name: 'scope-foo', version: '2.0.0' },
    );
    const resolver = await createResolver(baseOptions(root, ['consumer']));
    const mappings = resolver.getAnalysisResult()!.aliasMappings;
    expect(mappings).toHaveLength(2);
    expect(new Set(mappings.map((mapping) => mapping.aliasName)).size).toBe(2);
    expect(mappings.map((mapping) => mapping.originalName)).toEqual(['@scope/foo', 'scope-foo']);
  });

  it.each([
    { target: '@_scope/pkg', occupied: [], aliasName: 'aliased-_scope-pkg2' },
    { target: '@-scope/pkg', occupied: [], aliasName: 'aliased--scope-pkg2' },
    {
      target: '@.scope/pkg',
      occupied: ['aliased-.scope-pkg2'],
      aliasName: 'aliased-.scope-pkg-2-7-16',
    },
    {
      target: '@_scope/pkg',
      occupied: ['aliased-_scope-pkg2', 'aliased-_scope-pkg-2-7-16'],
      aliasName: 'aliased-_scope-pkg2-2',
    },
  ])('plans the valid alias $aliasName for $target with an empty prefix', async (test) => {
    const { target, occupied, aliasName } = test;
    const root = project({ dependencies: { legacy: '1.0.0', [target]: '3.0.0' } });
    pkg(root, target, { version: '3.0.0' });
    pkg(root, 'legacy', { peerDependencies: { [target]: '^2' } });
    for (const name of occupied) pkg(root, name, {});
    mockRegistry({ name: target, version: '2.7.16' });

    const resolver = await createResolver({ ...baseOptions(root), aliasPrefix: '' });

    expect(resolver.getAnalysisResult()?.aliasMappings).toEqual([
      expect.objectContaining({
        aliasName,
        originalName: target,
        installSpec: `${aliasName}@npm:${target}@2.7.16`,
      }),
    ]);
  });

  it('recognizes local and workspace aliases that link to the same physical package', async () => {
    const root = project({
      workspaces: ['packages/*'],
      dependencies: { vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
    });
    const app = join(root, 'packages/app');
    mkdirSync(join(app, 'node_modules'), { recursive: true });
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({ name: 'app', dependencies: { legacy: '1.0.0', vue2: 'npm:vue@2.7.16' } }),
    );
    const physical = pkg(root, 'vue-store', {
      name: 'vue',
      version: '2.7.16',
      exports: './index.js',
    });
    pkg(root, 'vue', { version: '3.5.0' });
    const legacy = pkg(app, 'legacy', { peerDependencies: { vue: '^2' } });
    symlinkSync(physical, join(root, 'node_modules/vue2'), 'junction');
    symlinkSync(physical, join(app, 'node_modules/vue2'), 'junction');
    const resolver = await createResolver({ ...baseOptions(app), offline: true, strict: true });
    expect(resolver.getDiagnostics()).toEqual([]);
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
  });

  it.each(['wrong-name', 'wrong-version', 'compatible-override', 'none'])(
    'validates workspace alias reuse from its host-visible location: %s',
    async (shadow) => {
      const root = project({
        workspaces: ['packages/*'],
        dependencies: { 'renderer-b': '2.0.0', compat: 'npm:renderer-b@1.0.0' },
      });
      pkg(root, 'renderer-b', { version: '2.0.0' });
      pkg(root, 'compat', { name: 'renderer-b', version: '1.0.0' });
      const app = join(root, 'packages/app');
      mkdirSync(app, { recursive: true });
      writeFileSync(
        join(app, 'package.json'),
        JSON.stringify({
          name: 'app',
          dependencies: {
            consumer: '1.0.0',
            ...(shadow === 'none'
              ? {}
              : { compat: shadow === 'wrong-name' ? 'npm:renderer-a@1.0.0' : 'file:./compat' }),
          },
        }),
      );
      const consumer = pkg(app, 'consumer', { peerDependencies: { 'renderer-b': '^1' } });
      if (shadow !== 'none')
        pkg(app, 'compat', {
          name: shadow === 'wrong-name' ? 'renderer-a' : 'renderer-b',
          version:
            shadow === 'wrong-version'
              ? '2.0.0'
              : shadow === 'compatible-override'
                ? '1.1.0'
                : '1.0.0',
        });
      const initializing = createResolver({
        ...baseOptions(app, ['consumer']),
        offline: true,
        strict: true,
      });
      if (shadow === 'wrong-name' || shadow === 'wrong-version') {
        await expect(initializing).rejects.toMatchObject({
          diagnostics: expect.arrayContaining([
            expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING' }),
          ]),
        });
      } else {
        const resolver = await initializing;
        expect(resolver.getDiagnostics()).toEqual([]);
        expect(resolver.getAnalysisResult()!.aliasMappings[0]!.resolvedVersion).toBe(
          shadow === 'none' ? '1.0.0' : '1.1.0',
        );
        expect(resolver.resolveModule('renderer-b', join(consumer, 'index.js'))).toBe('compat');
        const active = resolver.getAliasPathMappings()[0]!;
        expect(JSON.parse(readFileSync(join(active.path, 'package.json'), 'utf8')).name).toBe(
          'renderer-b',
        );
      }
    },
  );

  it('resolves alias-specific peers in either order for roots sharing one physical package', async () => {
    const root = project({
      dependencies: {
        a: 'npm:legacy@1.0.0',
        b: 'npm:legacy@1.0.0',
        helper: '1.0.0',
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
      },
    });
    const physical = pkg(root, 'legacy-store', { name: 'legacy', peerDependencies: { vue: '^2' } });
    const helper = pkg(root, 'helper', {});
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    for (const name of ['a', 'b'])
      symlinkSync(physical, join(root, 'node_modules', name), 'junction');
    for (const dependencies of [
      ['a', 'b'],
      ['b', 'a'],
    ]) {
      const resolver = await createResolver({
        ...baseOptions(root, dependencies),
        peerOverrides: { b: { helper: '^1' } },
        offline: true,
        strict: true,
      });
      expect(resolver.getDiagnostics()).toEqual([]);
      expect(resolver.getAnalysisResult()!.aliasMappings[0]!.usedBy).toEqual(dependencies);
      expect(resolver.resolveModule('vue', join(physical, 'index.js'))).toBe('vue2');
      expect(resolver.resolveModule('vue', join(helper, 'index.js'))).toBe('vue2');
    }
  });

  it('reports incompatible peer overrides for two names sharing one importer', async () => {
    const root = project({
      dependencies: {
        a: 'npm:legacy@1.0.0',
        b: 'npm:legacy@1.0.0',
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
      },
    });
    const physical = pkg(root, 'legacy-store', { name: 'legacy', peerDependencies: { vue: '^3' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    for (const alias of ['a', 'b']) {
      symlinkSync(physical, join(root, 'node_modules', alias), 'junction');
    }
    const options = {
      ...baseOptions(root, ['a', 'b']),
      peerOverrides: { b: { vue: '^2' } },
      offline: true,
    };

    const resolver = await createResolver(options);
    expect(resolver.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: 'AMBIGUOUS_IMPORTER',
        packageName: 'vue',
        importerPaths: [physical],
        requestedBy: ['a', 'b'],
      }),
    ]);
    await expect(createResolver({ ...options, strict: true })).rejects.toThrow(ResolutionError);
  });

  it.each([false, true])(
    'selects one online candidate for a shared importer with partial installed aliases: %s',
    async (withAliases) => {
      const root = project({
        dependencies: {
          a: '1.0.0',
          b: '1.0.0',
          separate: '1.0.0',
          runtime: '4.0.0',
          ...(withAliases && { runtime15: 'npm:runtime@1.5.0', runtime35: 'npm:runtime@3.5.0' }),
        },
      });
      const importer = pkg(root, 'shared-entry', {});
      pkg(root, 'runtime', { version: '4.0.0' });
      pkg(root, 'separate', { peerDependencies: { runtime: '1.5.0' } });
      for (const name of ['a', 'b'])
        symlinkSync(importer, join(root, 'node_modules', name), 'junction');
      if (withAliases) {
        pkg(root, 'runtime15', { name: 'runtime', version: '1.5.0' });
        pkg(root, 'runtime35', { name: 'runtime', version: '3.5.0' });
      }
      const fetch = mockRegistry(
        { name: 'runtime', version: '1.5.0' },
        { name: 'runtime', version: '2.5.0' },
        { name: 'runtime', version: '3.5.0' },
      );
      for (const entries of [
        ['a', 'b', 'separate'],
        ['separate', 'b', 'a'],
      ]) {
        const resolver = await createResolver({
          ...baseOptions(root, entries),
          peerOverrides: { a: { runtime: '>=1 <3' }, b: { runtime: '>=2 <4' } },
        });
        const mappings = resolver.getAnalysisResult()!.aliasMappings;
        expect(mappings.filter(({ importerPaths }) => importerPaths?.includes(importer))).toEqual([
          expect.objectContaining({
            resolvedVersion: '2.5.0',
            usedBy: expect.arrayContaining(['a', 'b']),
          }),
        ]);
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('includes host-compatible ranges when choosing a shared importer alias', async () => {
    const root = project({ dependencies: { a: '1.0.0', b: '1.0.0', runtime: '4.0.0' } });
    const importer = pkg(root, 'shared-entry', {});
    pkg(root, 'runtime', { version: '4.0.0' });
    // The closer provider satisfies a alone. Its existence cannot close the
    // peer context for b, even though b has a compatible host version.
    pkg(importer, 'runtime', { version: '1.5.0' });
    for (const name of ['a', 'b'])
      symlinkSync(importer, join(root, 'node_modules', name), 'junction');
    mockRegistry(
      { name: 'runtime', version: '1.5.0' },
      { name: 'runtime', version: '2.5.0' },
      { name: 'runtime', version: '2.9.0' },
    );
    const resolver = await createResolver({
      ...baseOptions(root, ['a', 'b']),
      peerOverrides: { a: { runtime: '>=1 <3' }, b: { runtime: '2.5.0 || ^4' } },
    });
    expect(resolver.getAnalysisResult()!.aliasMappings).toEqual([
      expect.objectContaining({ resolvedVersion: '2.5.0', usedBy: ['a', 'b'] }),
    ]);
  });

  it('reports the joint alias requirement offline and activates a compatible installed alias', async () => {
    const root = project({
      dependencies: {
        a: '1.0.0',
        b: '1.0.0',
        runtime: '4.0.0',
        runtime15: 'npm:runtime@1.5.0',
        runtime25: 'npm:runtime@2.5.0',
        runtime35: 'npm:runtime@3.5.0',
      },
    });
    const importer = pkg(root, 'shared-entry', {});
    pkg(root, 'runtime', { version: '4.0.0' });
    pkg(root, 'runtime15', { name: 'runtime', version: '1.5.0' });
    pkg(root, 'runtime35', { name: 'runtime', version: '3.5.0' });
    for (const name of ['a', 'b'])
      symlinkSync(importer, join(root, 'node_modules', name), 'junction');
    const options = {
      ...baseOptions(root, ['a', 'b']),
      offline: true,
      peerOverrides: { a: { runtime: '>=1 <3' }, b: { runtime: '>=2 <4' } },
    };
    const fetch = vi.spyOn(globalThis, 'fetch');
    const missing = await createResolver(options);
    expect(missing.getDiagnostics()).toEqual([
      expect.objectContaining({
        code: 'OFFLINE_ALIAS_MISSING',
        requestedBy: ['a', 'b'],
        message: expect.stringContaining('>=1 <3 and >=2 <4'),
      }),
    ]);
    expect(missing.getAliasPathMappings()).toEqual([]);
    await expect(createResolver({ ...options, strict: true })).rejects.toThrow(ResolutionError);

    pkg(root, 'runtime25', { name: 'runtime', version: '2.5.0' });
    const prepared = await createResolver({ ...options, strict: true });
    expect(prepared.resolveModule('runtime', join(importer, 'index.js'))).toBe('runtime25');
    expect(prepared.getDiagnostics()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { first: '>=1 <3', second: '>=2 <4', edge: true },
    { first: '>=1 <3', second: '>=2 <4', edge: false },
    { first: '>=1 <3', second: '^3', edge: true },
    { first: '^2', second: '^2', edge: true },
  ])(
    'keeps an outer redirect away from a shared importer requiring $first and $second (edge: $edge)',
    async ({ first, second, edge }) => {
      const root = project({
        dependencies: {
          a: '1.0.0',
          b: '1.0.0',
          outer: '1.0.0',
          runtime: '4.0.0',
          runtime15: 'npm:runtime@1.5.0',
          runtime35: 'npm:runtime@3.5.0',
        },
      });
      const outer = pkg(root, 'outer', {
        ...(edge && { dependencies: { a: '1.0.0' } }),
        peerDependencies: { runtime: '^1' },
      });
      const shared = pkg(outer, 'shared-entry', {});
      for (const name of ['a', 'b'])
        symlinkSync(shared, join(root, 'node_modules', name), 'junction');
      pkg(root, 'runtime', { version: '4.0.0' });
      pkg(root, 'runtime15', { name: 'runtime', version: '1.5.0' });
      pkg(root, 'runtime35', { name: 'runtime', version: '3.5.0' });
      const options = {
        ...baseOptions(root, ['outer', 'a', 'b']),
        offline: true,
        peerOverrides: { a: { runtime: first }, b: { runtime: second } },
      };
      const loose = await createResolver(options);
      expect(loose.resolveModule('runtime', join(outer, 'index.js'))).toBe('runtime15');
      expect(loose.resolveModule('runtime', join(shared, 'index.js'))).toBeNull();
      await expect(createResolver({ ...options, strict: true })).rejects.toMatchObject({
        diagnostics: expect.arrayContaining([
          expect.objectContaining({
            code: second === '^3' ? 'AMBIGUOUS_IMPORTER' : 'OFFLINE_ALIAS_MISSING',
            requestedBy: ['a', 'b'],
            ...(first !== second && { importerPaths: [shared] }),
          }),
        ]),
      });
      if (second === '^3') return;

      pkg(root, 'runtime25', { name: 'runtime', version: '2.5.0' });
      const manifestPath = join(root, 'package.json');
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as PackageJson;
      manifest.dependencies!.runtime25 = 'npm:runtime@2.5.0';
      writeFileSync(manifestPath, JSON.stringify(manifest));
      const strict = await createResolver({ ...options, strict: true });
      expect(strict.resolveModule('runtime', join(outer, 'index.js'))).toBe('runtime15');
      expect(strict.resolveModule('runtime', join(shared, 'index.js'))).toBe('runtime25');
    },
  );

  it.each([
    { range: '~2.6.0', sharesProvider: false },
    { range: '^2.6.0', sharesProvider: true },
  ])(
    'validates aliased peers sharing one physical importer with $range',
    async ({ range, sharesProvider }) => {
      const root = project({
        dependencies: {
          a: 'npm:legacy@1.0.0',
          b: 'npm:legacy@1.0.0',
          runtime: '3.0.0',
          runtime26: 'npm:runtime@2.6.14',
          runtime27: 'npm:runtime@2.7.16',
        },
      });
      const physical = pkg(root, 'legacy-store', { name: 'legacy' });
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'runtime26', { name: 'runtime', version: '2.6.14' });
      pkg(root, 'runtime27', { name: 'runtime', version: '2.7.16' });
      for (const name of ['a', 'b']) {
        symlinkSync(physical, join(root, 'node_modules', name), 'junction');
      }
      const options = {
        ...baseOptions(root, ['a', 'b']),
        peerOverrides: { a: { runtime: range }, b: { runtime: '~2.7.0' } },
        offline: true,
      };
      if (sharesProvider) {
        const resolver = await createResolver({ ...options, strict: true });
        expect(resolver.resolveModule('runtime', join(physical, 'index.js'))).toBe('runtime27');
        expect(resolver.getDiagnostics()).toEqual([]);
      } else {
        const resolver = await createResolver(options);
        const diagnostics = resolver.getDiagnostics();
        expect(diagnostics).toEqual([
          expect.objectContaining({
            code: 'AMBIGUOUS_IMPORTER',
            importerPaths: [physical],
            message: expect.stringContaining('~2.6.0 and ~2.7.0'),
          }),
        ]);
        expect(resolver.resolveModule('runtime', join(physical, 'index.js'))).toBeNull();
        expect(resolver.getAliasPathMappings()).toEqual([]);
        expect(resolver.getDiagnostics()).toEqual(diagnostics);
        await expect(createResolver({ ...options, strict: true })).rejects.toThrow(ResolutionError);
      }
    },
  );

  it('keeps the published alias paths until the next offline preparation', async () => {
    const root = project({
      workspaces: ['packages/*'],
      dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@^2' },
    });
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^2' } });
    pkg(root, 'vue', { version: '3.5.0' });
    const old = pkg(root, 'store-old', { name: 'vue', version: '2.6.14' });
    const fresh = pkg(root, 'store-new', { name: 'vue', version: '2.7.16' });
    const incompatible = pkg(root, 'store-incompatible', { name: 'vue', version: '3.5.0' });
    const link = join(root, 'node_modules/vue2');
    symlinkSync(old, link, 'junction');
    const app = join(root, 'packages/app');
    mkdirSync(app, { recursive: true });
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'app' }));
    createRequire(join(app, 'package.json')).resolve('vue2/package.json');
    const resolver = await createResolver({ ...baseOptions(app), offline: true, strict: true });
    expect(resolver.getAnalysisResult()!.aliasMappings[0]!.resolvedVersion).toBe('2.6.14');
    const fingerprint = resolver.getResolutionFingerprint();
    rmSync(link);
    symlinkSync(incompatible, link, 'junction');

    const paths = resolver.getAliasPathMappings();
    expect(paths).toEqual([{ aliasName: 'vue2', originalName: 'vue', path: old }]);
    paths[0]!.path = incompatible;
    paths.pop();
    expect(resolver.getAliasPathMappings()).toEqual([
      { aliasName: 'vue2', originalName: 'vue', path: old },
    ]);
    expect(resolver.getResolutionFingerprint()).toBe(fingerprint);

    rmSync(link);
    symlinkSync(fresh, link, 'junction');
    resolver.invalidate();
    await resolver.initialize();
    expect(resolver.getAnalysisResult()!.aliasMappings[0]!.resolvedVersion).toBe('2.7.16');
    expect(resolver.getAliasPathMappings()[0]!.path).toBe(fresh);
    expect(resolver.getResolutionFingerprint()).not.toBe(fingerprint);
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
  });

  it.each([
    'mixed',
    'same-provider',
    'no-peer',
    'optional-peer',
    'excluded',
    'included',
    'isolated',
    'outside-roots',
  ])(
    'diagnoses shared peer contexts without rejecting intentional or independent sharing: %s',
    async (kind) => {
      const root = project({
        dependencies: { legacy: '1.0.0', modern: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
      });
      const legacy = pkg(root, 'legacy', {
        peerDependencies: { vue: '^2' },
        dependencies: { shared: '1.0.0' },
      });
      const modern = pkg(root, 'modern', {
        peerDependencies: { vue: kind === 'same-provider' ? '^2' : '^3' },
        dependencies: { shared: '1.0.0' },
      });
      const sharedManifest = {
        ...(kind === 'no-peer' ? {} : { peerDependencies: { vue: '>=2' } }),
        ...(kind === 'optional-peer' ? { peerDependenciesMeta: { vue: { optional: true } } } : {}),
      };
      pkg(root, 'shared', sharedManifest);
      if (kind === 'isolated') {
        pkg(legacy, 'shared', sharedManifest);
        pkg(modern, 'shared', sharedManifest);
      }
      pkg(root, 'vue', { version: '3.5.0' });
      pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
      const resolver = await createResolver({
        ...baseOptions(root, kind === 'outside-roots' ? ['legacy'] : ['legacy', 'modern']),
        offline: true,
        strict: true,
        ...(kind === 'excluded' ? { excludeRedirects: { vue: ['shared'] } } : {}),
        ...(kind === 'included' ? { includeRedirects: { vue: ['modern'] } } : {}),
      });
      const diagnostics = resolver
        .getDiagnostics()
        .filter((diagnostic) => diagnostic.code === 'SHARED_PEER_CONTEXT');
      expect(diagnostics).toHaveLength(kind === 'mixed' ? 1 : 0);
      if (kind === 'mixed')
        expect(diagnostics[0]).toMatchObject({
          severity: 'warning',
          packageName: 'vue',
          requestedBy: expect.arrayContaining(['legacy', 'modern']),
          message: expect.stringContaining('shared'),
        });
    },
  );

  it('preserves registry errors as diagnostics rather than reporting no conflicts', async () => {
    const { root } = vueProject(false);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{}', { status: 401, statusText: 'Unauthorized' }),
    );
    const resolver = await createResolver(baseOptions(root));
    expect(resolver.getDiagnostics()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'REGISTRY_ERROR',
          message: expect.stringContaining('401'),
        }),
      ]),
    );
    await expect(createResolver({ ...baseOptions(root), strict: true })).rejects.toThrow('401');
  });

  it('explains a redirection without exposing mutable cached decisions', async () => {
    const { root, legacy } = vueProject();
    const resolver = await createResolver(baseOptions(root));
    const importer = join(legacy, 'index.js');
    const explanation = resolver.explainResolution('vue?raw', importer);
    expect(explanation).toMatchObject({
      reason: 'redirected',
      resolved: 'vue2?raw',
      aliases: ['vue2'],
    });
    explanation.aliases.push('wrong');
    explanation.matchedPaths.length = 0;
    expect(resolver.explainResolution('vue?raw', importer).aliases).toEqual(['vue2']);
    expect(resolver.resolveModule('vue', importer)).toBe('vue2');
  });

  it('distinguishes a declared but uninstalled peer even if a nested copy exists', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', vue: '3.5.0' } });
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^2.0.0' } });
    pkg(legacy, 'vue', { version: '2.7.16' });
    const resolver = await createResolver({ ...baseOptions(root), offline: true });
    expect(resolver.getDiagnostics()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'PEER_NOT_INSTALLED', packageName: 'vue' }),
      ]),
    );
    expect(resolver.getAnalysisResult()?.peerConflicts[0]?.mainProjectVersion).toBeNull();
  });

  it('reports ambiguous shared importers and rejects their resolution in strict mode', async () => {
    const root = project({
      dependencies: {
        a: '1.0.0',
        b: '1.0.0',
        vue: '3.5.0',
        vue26: 'npm:vue@2.6.14',
        vue27: 'npm:vue@2.7.16',
      },
    });
    pkg(root, 'a', { peerDependencies: { vue: '2.6.14' }, dependencies: { shared: '1.0.0' } });
    pkg(root, 'b', { peerDependencies: { vue: '2.7.16' }, dependencies: { shared: '1.0.0' } });
    const shared = pkg(root, 'shared', { peerDependencies: { vue: '>=2' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue26', { name: 'vue', version: '2.6.14' });
    pkg(root, 'vue27', { name: 'vue', version: '2.7.16' });
    const resolver = await createResolver({
      ...baseOptions(root, ['a', 'b']),
      offline: true,
      strict: true,
    });
    const importer = join(shared, 'index.js');
    expect(() => resolver.resolveModule('vue', importer)).toThrow(ResolutionError);
    expect(resolver.explainResolution('vue', importer)).toMatchObject({
      reason: 'ambiguous',
      resolved: null,
      aliases: ['vue26', 'vue27'],
    });
    expect(
      resolver.getDiagnostics().filter((diagnostic) => diagnostic.code === 'AMBIGUOUS_IMPORTER'),
    ).toHaveLength(1);
  });

  it('logs the same undeclared peer warning summary with debug evidence enabled', async () => {
    const root = project({ dependencies: { legacy: '1.0.0' } });
    pkg(root, 'legacy', { peerDependencies: { absent: '^1.0.0' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    await createResolver({ ...baseOptions(root), offline: true, debug: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.stringContaining('1 unresolved condition (PEER_NOT_DECLARED)'),
    );
    expect(debug).toHaveBeenCalledWith(expect.any(String), 'Unresolved dependency diagnostics:', [
      expect.objectContaining({
        peerRequests: [
          expect.objectContaining({ expectedName: 'absent', requiredRange: '^1.0.0' }),
        ],
      }),
    ]);
  });
});

describe('resolution correctness with installed packages', () => {
  it.each(['nested', 'pnpm instance'] as const)(
    'keeps a compatible private peer in its %s installation context',
    async (layout) => {
      const root = project({ dependencies: { legacy: '1.0.0' } });
      const store = join(root, 'node_modules/.pnpm');
      const context = layout === 'nested' ? root : join(store, 'legacy@1.0.0_runtime@2.4.0');
      const legacy = pkg(context, 'legacy', { peerDependencies: { runtime: '^2' } });
      if (layout === 'nested') {
        pkg(legacy, 'runtime', { version: '2.4.0' });
      } else {
        const provider = pkg(join(store, 'runtime@2.4.0'), 'runtime', { version: '2.4.0' });
        symlinkSync(provider, join(context, 'node_modules/runtime'), 'junction');
        symlinkSync(legacy, join(root, 'node_modules/legacy'), 'junction');
      }

      const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
      expect(resolver.getDiagnostics()).toEqual([]);
      expect(resolver.getAnalysisResult()?.missingFirstLevelPeers).toEqual([]);
      expect(resolver.getAnalysisResult()?.peerConflicts).toMatchObject([
        { packageName: 'runtime', hasConflict: false, needsAlias: false },
      ]);
      expect(resolver.resolveModule('runtime', join(legacy, 'index.js'))).toBeNull();
    },
  );

  it.each([
    { layout: 'host hoist', name: 'runtime', version: '2.4.0', compatible: true },
    { layout: 'pnpm hidden hoist', name: 'runtime', version: '2.4.0', compatible: true },
    { layout: 'linked modules directory', name: 'runtime', version: '2.4.0', compatible: true },
    { layout: 'wrong version', name: 'runtime', version: '3.1.0', compatible: false },
    { layout: 'wrong package', name: 'different', version: '2.4.0', compatible: false },
  ])(
    'rejects an undeclared peer supplied through $layout',
    async ({ layout, name, version, compatible }) => {
      const root = project({ dependencies: { legacy: '1.0.0' } });
      const store = join(root, 'node_modules/.pnpm');
      const context = join(store, 'legacy@1.0.0');
      const legacy = pkg(context, 'legacy', { peerDependencies: { runtime: '^2' } });
      symlinkSync(legacy, join(root, 'node_modules/legacy'), 'junction');
      const providerRoot = layout === 'pnpm hidden hoist' ? store : compatible ? root : context;
      const provider = pkg(providerRoot, 'runtime', { name, version });
      if (layout === 'linked modules directory') {
        symlinkSync(join(root, 'node_modules'), join(legacy, 'node_modules'), 'junction');
      }

      await expect(
        createResolver({ ...baseOptions(root), offline: true, strict: true }),
      ).rejects.toMatchObject({
        diagnostics: [
          expect.objectContaining({
            code: 'PEER_NOT_DECLARED',
            packageName: 'runtime',
            peerRequests: [
              expect.objectContaining({
                installedProvider: { path: provider, name, version, compatible },
              }),
            ],
          }),
        ],
      });
    },
  );

  it('requires a private provider to satisfy every request from the same installed consumer', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', 'legacy-next': 'npm:legacy@1.0.0' } });
    const legacy = pkg(root, 'legacy', { peerDependencies: { runtime: '^2' } });
    pkg(legacy, 'runtime', { version: '2.4.0' });
    symlinkSync(legacy, join(root, 'node_modules/legacy-next'), 'junction');

    await expect(
      createResolver({
        ...baseOptions(root, ['legacy', 'legacy-next']),
        offline: true,
        strict: true,
        peerOverrides: { 'legacy-next': { runtime: '^3' } },
      }),
    ).rejects.toMatchObject({
      diagnostics: [
        expect.objectContaining({
          code: 'PEER_NOT_DECLARED',
          packageName: 'runtime',
          requestedBy: ['legacy-next'],
        }),
      ],
    });
  });

  it.each(['^2.0.0', 'workspace:^2.0.0', 'catalog:legacy'])(
    'detects the same required peer conflict for %s',
    async (range) => {
      const root = project({ dependencies: { legacy: '1.0.0', vue: '3.5.0' } });
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'catalogs:\n  legacy:\n    vue: "^2.0.0"\n');
      pkg(root, 'legacy', { peerDependencies: { vue: range } });
      pkg(root, 'vue', { version: '3.5.0' });

      await expect(
        createResolver({ ...baseOptions(root), offline: true, strict: true }),
      ).rejects.toMatchObject({
        diagnostics: [
          expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING', packageName: 'vue' }),
        ],
      });
    },
  );

  it.each([
    ['workspace:*', '2.7.16'],
    ['workspace:^', '^2.7.16'],
    ['workspace:~', '~2.7.16'],
    ['workspace:../vue', '2.7.16'],
  ])(
    'derives %s from the installed workspace source visible to the consumer',
    async (spec, range) => {
      const root = project({ dependencies: { legacy: 'workspace:*', vue: '3.5.0' } });
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [packages/*]\n');
      const legacy = join(root, 'packages/legacy');
      const vue = join(root, 'packages/vue');
      for (const [path, manifest] of [
        [legacy, { name: 'legacy', version: '1.0.0', peerDependencies: { vue: spec } }],
        [vue, { name: 'vue', version: '2.7.16' }],
      ] as const) {
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, 'package.json'), JSON.stringify(manifest));
      }
      pkg(root, 'vue', { version: '3.5.0' });
      symlinkSync(legacy, join(root, 'node_modules/legacy'), 'junction');
      const options = { ...baseOptions(root), offline: true, strict: true };

      await expect(createResolver(options)).rejects.toMatchObject({
        diagnostics: [
          expect.objectContaining({
            code: 'WORKSPACE_PEER_UNVERIFIED',
            packageName: 'vue',
            importerPaths: [legacy],
          }),
        ],
      });

      mkdirSync(join(legacy, 'node_modules'));
      symlinkSync(vue, join(legacy, 'node_modules/vue'), 'junction');
      const resolver = await createResolver(options);
      expect(resolver.getDiagnostics()).toEqual([]);
      expect(createWorkspaceDetector(root).resolveVersionSpec('vue', spec, legacy)).toBe(range);
    },
  );

  it.each(['workspace:*', 'workspace:../vue'])(
    'verifies %s for a pnpm-injected peer using the installed source record',
    async (spec) => {
      const root = project({ dependencies: { legacy: 'workspace:*', vue: 'workspace:*' } });
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [packages/*]\n');
      const legacy = { name: 'legacy', version: '1.0.0', peerDependencies: { vue: spec } };
      const vue = { name: 'vue', version: '3.5.0' };
      const legacySource = join(root, 'packages/legacy');
      const vueSource = join(root, 'packages/vue');
      for (const [directory, manifest] of [
        [legacySource, legacy],
        [vueSource, vue],
      ] as const) {
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
      }

      const legacyStore = join(root, 'node_modules/.pnpm/legacy@file+packages+legacy');
      const vueStore = join(root, 'node_modules/.pnpm/vue@file+packages+vue');
      const installedLegacy = pkg(legacyStore, 'legacy', legacy);
      const installedVue = pkg(vueStore, 'vue', vue);
      symlinkSync(installedLegacy, join(root, 'node_modules/legacy'), 'junction');
      symlinkSync(installedVue, join(root, 'node_modules/vue'), 'junction');
      symlinkSync(installedVue, join(legacyStore, 'node_modules/vue'), 'junction');
      const options = {
        ...baseOptions(root),
        packageManager: 'pnpm' as const,
        offline: true,
        strict: true,
      };
      const unresolved = {
        diagnostics: [
          expect.objectContaining({ code: 'WORKSPACE_PEER_UNVERIFIED', packageName: 'vue' }),
        ],
      };
      await expect(createResolver(options)).rejects.toMatchObject(unresolved);

      const metadata = join(root, 'node_modules/.modules.yaml');
      writeFileSync(
        metadata,
        JSON.stringify({
          injectedDeps: {
            'packages/legacy': [relative(root, installedLegacy)],
            'packages/vue': [relative(root, installedVue)],
          },
        }),
      );
      const resolver = await createResolver(options);
      expect(resolver.getDiagnostics()).toEqual([]);
      expect(resolver.getAnalysisResult()?.watchFiles).toEqual(
        expect.arrayContaining([metadata, join(vueSource, 'package.json')]),
      );

      const workspaceFile = join(root, 'pnpm-workspace.yaml');
      writeFileSync(workspaceFile, 'packages: [packages/legacy]\n');
      await expect(createResolver(options)).rejects.toMatchObject(unresolved);
      writeFileSync(workspaceFile, 'packages: [packages/*]\n');
      writeFileSync(join(vueSource, 'package.json'), JSON.stringify({ ...vue, version: '3.5.1' }));
      await expect(createResolver(options)).rejects.toMatchObject(unresolved);
    },
  );

  it('rejects a workspace shorthand supplied by a different enclosing workspace', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', vue: 'workspace:*' } });
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [packages/vue]\n');
    const inner = join(root, 'nested');
    const legacy = join(inner, 'packages/legacy');
    const vue = join(root, 'packages/vue');
    for (const [directory, manifest] of [
      [legacy, { name: 'legacy', version: '1.0.0', peerDependencies: { vue: 'workspace:*' } }],
      [vue, { name: 'vue', version: '3.5.0' }],
    ] as const) {
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
    }
    writeFileSync(join(inner, 'pnpm-workspace.yaml'), 'packages: [packages/*]\n');
    mkdirSync(join(root, 'node_modules'));
    symlinkSync(legacy, join(root, 'node_modules/legacy'), 'junction');
    symlinkSync(vue, join(root, 'node_modules/vue'), 'junction');

    await expect(
      createResolver({ ...baseOptions(root), offline: true, strict: true }),
    ).rejects.toMatchObject({
      diagnostics: [
        expect.objectContaining({ code: 'WORKSPACE_PEER_UNVERIFIED', importerPaths: [legacy] }),
      ],
    });
  });

  it.each([
    { layout: 'pnpm', location: 'vendor/provider', patterns: ['packages/*'] },
    {
      layout: 'pnpm',
      location: 'packages/provider',
      patterns: ['packages/*', '!./packages/provider'],
    },
    { layout: 'npm', location: 'vendor/provider', patterns: ['packages/*'] },
    { layout: 'yarn', location: 'vendor/provider', patterns: ['packages/*'] },
  ])(
    'checks that a linked $layout provider at $location belongs to the workspace',
    async ({ layout, location, patterns }) => {
      const root = project({
        dependencies: { legacy: '1.0.0', provider: 'file:./' + location },
        ...(layout !== 'pnpm' && { workspaces: { packages: patterns } }),
      });
      if (layout === 'pnpm') {
        writeFileSync(join(root, 'pnpm-workspace.yaml'), JSON.stringify({ packages: patterns }));
      }
      if (layout === 'yarn') writeFileSync(join(root, 'yarn.lock'), '');
      pkg(root, 'legacy', { peerDependencies: { provider: 'workspace:*' } });
      const provider = join(root, location);
      mkdirSync(provider, { recursive: true });
      writeFileSync(join(provider, 'package.json'), '{"name":"provider","version":"1.0.0"}');
      symlinkSync(provider, join(root, 'node_modules/provider'), 'junction');
      const options = { ...baseOptions(root), offline: true, strict: true };

      await expect(createResolver(options)).rejects.toMatchObject({
        diagnostics: [
          expect.objectContaining({ code: 'WORKSPACE_PEER_UNVERIFIED', packageName: 'provider' }),
        ],
      });

      if (layout === 'pnpm') {
        writeFileSync(join(root, 'pnpm-workspace.yaml'), JSON.stringify({ packages: [location] }));
      } else {
        const file = join(root, 'package.json');
        const manifest = JSON.parse(readFileSync(file, 'utf8')) as PackageJson;
        writeFileSync(file, JSON.stringify({ ...manifest, workspaces: [location] }));
      }
      expect((await createResolver(options)).getDiagnostics()).toEqual([]);
    },
  );

  it.each([
    {
      label: 'npm cancels a matching exclusion when a later declaration names one member',
      layout: 'npm',
      patterns: ['packages/**', '!packages/sub/*', 'packages/sub/keep'],
      members: ['keep', 'drop'],
    },
    {
      label: 'npm keeps an exact exclusion when a later glob does not match the declaration',
      layout: 'npm',
      patterns: ['packages/**', '!packages/sub/drop', 'packages/sub/*'],
      members: ['keep'],
    },
    {
      label: 'npm can keep an overlapping exclusion active after canceling the first',
      layout: 'npm',
      patterns: ['packages/**', '!packages/sub/keep', '!packages/sub/*', 'packages/sub/keep'],
      members: [],
    },
    {
      label:
        'npm applies remaining exclusions to declarations and ignores matching dot directories',
      layout: 'npm',
      patterns: ['packages/**', 'packages/.hidden', '!packages/*'],
      members: [],
    },
    {
      label: 'npm treats an even number of leading exclamation marks as an inclusion',
      layout: 'npm',
      patterns: ['!!./packages/sub/keep', 'packages/sub/drop', '!!!packages/sub/drop'],
      members: ['keep'],
    },
    {
      label: 'pnpm keeps exclusions after a later inclusion and strips one exclamation mark',
      layout: 'pnpm',
      patterns: ['packages/**', '!packages/sub/drop', 'packages/sub/drop', '!!packages/sub/keep'],
      members: ['keep'],
    },
  ])('$label', ({ layout, patterns, members }) => {
    const root = project(layout === 'npm' ? { workspaces: patterns } : {});
    if (layout === 'pnpm') {
      writeFileSync(join(root, 'pnpm-workspace.yaml'), JSON.stringify({ packages: patterns }));
    }
    mkdirSync(join(root, 'node_modules'));
    const packages = [
      ['keep', 'packages/sub/keep'],
      ['drop', 'packages/sub/drop'],
      ['hidden', 'packages/.hidden'],
    ] as const;
    for (const [name, location] of packages) {
      const directory = join(root, location);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
      symlinkSync(directory, join(root, 'node_modules', name), 'junction');
    }

    const workspace = createWorkspaceDetector(root);
    expect(packages.map(([name]) => workspace.resolveVersionSpec(name, 'workspace:*'))).toEqual(
      packages.map(([name]) => (members.includes(name) ? '1.0.0' : null)),
    );
  });

  it('preserves a workspace member installed through its declared symbolic directory', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', provider: 'workspace:*' } });
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: [packages/*]\n');
    pkg(root, 'legacy', { peerDependencies: { provider: 'workspace:*' } });
    const provider = join(root, 'local/provider');
    mkdirSync(provider, { recursive: true });
    writeFileSync(join(provider, 'package.json'), '{"name":"provider","version":"1.0.0"}');
    mkdirSync(join(root, 'packages'));
    symlinkSync(provider, join(root, 'packages/provider'), 'junction');
    symlinkSync(join(root, 'packages/provider'), join(root, 'node_modules/provider'), 'junction');

    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
    expect(resolver.getDiagnostics()).toEqual([]);
  });

  it('requires a compatible peer to be visible from a linked entry', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', vue: '3.5.0' } });
    const external = project({
      name: 'legacy',
      peerDependencies: { vue: '^3' },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    symlinkSync(external, join(root, 'node_modules/legacy'), 'junction');

    const options = { ...baseOptions(root), offline: true, strict: true };
    await expect(createResolver(options)).rejects.toMatchObject({
      diagnostics: [
        expect.objectContaining({
          code: 'PEER_PROVIDER_MISSING',
          packageName: 'vue',
          requestedBy: ['legacy'],
          importerPaths: [external],
          message: expect.stringContaining('legacy requires vue@^3'),
        }),
      ],
    });

    pkg(external, 'vue', { version: '3.5.0' });
    const resolver = await createResolver(options);
    expect(resolver.getDiagnostics()).toEqual([]);
  });

  it('warns about an incompatible native peer when its redirect is explicitly excluded', async () => {
    const root = project({
      dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
    });
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^2' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });

    const resolver = await createResolver({
      ...baseOptions(root),
      offline: true,
      strict: true,
      excludeRedirects: { vue: ['legacy'] },
    });
    expect(resolver.getDiagnostics()).toContainEqual(
      expect.objectContaining({
        code: 'PEER_PROVIDER_MISMATCH',
        severity: 'warning',
        importerPaths: [legacy],
        message: expect.stringContaining('vue@3.5.0'),
      }),
    );
  });

  it.each(['shared', 'shared-alias'])(
    'warns when host dependency %s shares the legacy instance',
    async (request) => {
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          [request]: request === 'shared' ? '1.0.0' : 'npm:shared@1.0.0',
          vue: '3.5.0',
          vue2: 'npm:vue@2.7.16',
        },
      });
      pkg(root, 'legacy', {
        dependencies: { shared: '1.0.0' },
        peerDependencies: { vue: '^2' },
      });
      const shared = pkg(root, 'shared', { peerDependencies: { vue: '^2 || ^3' } });
      if (request !== 'shared')
        symlinkSync(shared, join(root, 'node_modules', request), 'junction');
      pkg(root, 'vue', { version: '3.5.0' });
      pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });

      const resolver = await createResolver({ ...baseOptions(root), strict: true, offline: true });
      expect(resolver.getDiagnostics()).toContainEqual(
        expect.objectContaining({
          code: 'SHARED_PEER_CONTEXT',
          severity: 'warning',
          packageName: 'vue',
          importerPaths: [shared],
          requestedBy: expect.arrayContaining([`host>${request}`, 'legacy']),
        }),
      );
    },
  );

  it('retries a missing watch directory once it exists and invalidates it on removal', async () => {
    const root = project({});
    const lockfile = join(root, 'package-lock.json');
    writeFileSync(lockfile, '{"lockfileVersion":3}');
    const requested = join(root, 'src');
    const resolver = createPreparationResolver(
      { ...baseOptions(requested, []), offline: true, strict: true },
      {},
    );
    const build = getResolverBuild(resolver);
    const error = 'Project directory does not exist or is not a directory: ' + requested;

    try {
      await expect(build.refreshForWatch({})).rejects.toThrow(error);
      const recovery = build.snapshot().watchFiles;
      expect(recovery?.missing).toEqual(new Set([requested, join(requested, 'package.json')]));
      expect(recovery?.existing).toEqual(new Set());

      mkdirSync(requested);
      await expect(build.refreshForWatch({})).resolves.toBe(false);
      expect(resolver.getOptions().projectRoot).toBe(root);
      expect(build.snapshot().watchFiles?.existing).toContain(lockfile);

      rmSync(requested, { recursive: true });
      await expect(build.refreshForWatch({})).rejects.toThrow(error);
      expect(build.snapshot().analysis).toBeNull();
    } finally {
      build.closeWatch();
    }
  });

  it('watches the missing owner manifest when the starting directory is valid', async () => {
    const owner = project({});
    const manifest = join(owner, 'package.json');
    const lockfile = join(owner, 'package-lock.json');
    const requested = join(owner, 'src');
    rmSync(manifest);
    writeFileSync(lockfile, '{"lockfileVersion":3}');
    mkdirSync(requested);
    const resolver = createPreparationResolver(
      { ...baseOptions(requested, []), offline: true, strict: true },
      {},
    );
    const build = getResolverBuild(resolver);

    try {
      await expect(build.refreshForWatch({})).rejects.toThrow('Could not find package.json');
      const recovery = build.snapshot().watchFiles;
      expect(recovery?.existing).toContain(lockfile);
      expect(recovery?.missing).toContain(manifest);

      writeFileSync(manifest, '{"name":"host","version":"1.0.0"}');
      await expect(build.refreshForWatch({})).resolves.toBe(false);
      expect(resolver.getOptions().projectRoot).toBe(owner);
    } finally {
      build.closeWatch();
    }
  });

  it('reuses watch analysis until a host request changes its physical scope membership', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
        bridge: 'npm:shared@1.0.0',
      },
    });
    pkg(root, 'legacy', {
      dependencies: { shared: '1.0.0', 'other-shared': '1.0.0' },
      peerDependencies: { vue: '^2' },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    const peers = { name: 'shared', peerDependencies: { vue: '^2 || ^3' } };
    const shared = pkg(root, 'shared', peers);
    const otherShared = pkg(root, 'other-shared', peers);
    const unrelated = pkg(root, 'outside-scope', peers);
    const otherUnrelated = pkg(root, 'also-outside-scope', peers);
    const slot = join(root, 'node_modules/bridge');
    const pointTo = (path?: string) => {
      rmSync(slot, { recursive: true, force: true });
      if (path) symlinkSync(path, slot, 'junction');
    };
    pointTo(unrelated);

    const resolver = createPreparationResolver(
      { ...baseOptions(root), offline: true, strict: true },
      { trackPackageLookups: true, includeNameProjection: false },
    );
    const build = getResolverBuild(resolver);
    await build.refreshForWatch({});

    const change = { modifiedFiles: new Set([join(root, 'entry.js')]) };
    const sharedDiagnostics = () =>
      resolver
        .getDiagnostics()
        .filter(
          ({ code, requestedBy }) =>
            code === 'SHARED_PEER_CONTEXT' && requestedBy?.includes('host>bridge'),
        );
    for (const target of [otherUnrelated, undefined]) {
      pointTo(target);
      await expect(build.refreshForWatch(change)).resolves.toBe(true);
      expect(sharedDiagnostics()).toEqual([]);
    }
    for (const target of [shared, otherShared, unrelated]) {
      pointTo(target);
      await expect(build.refreshForWatch(change)).resolves.toBe(false);
      expect(sharedDiagnostics().flatMap(({ importerPaths }) => importerPaths ?? [])).toEqual(
        target === unrelated ? [] : [target],
      );
    }
  });

  it('reports an incompatible peer of a direct child whose configured entry omits it', async () => {
    const root = project({ dependencies: { legacy: '1.0.0', vue: '3.5.0' } });
    pkg(root, 'legacy', { dependencies: { widget: '1.0.0' } });
    const widget = pkg(root, 'widget', { peerDependencies: { vue: '^2' } });
    pkg(root, 'vue', { version: '3.5.0' });

    const resolver = await createResolver({ ...baseOptions(root), strict: true, offline: true });
    expect(resolver.getAliasPathMappings()).toEqual([]);
    expect(resolver.getDiagnostics()).toContainEqual(
      expect.objectContaining({
        code: 'TRANSITIVE_PEER_CONFLICT',
        severity: 'warning',
        packageName: 'vue',
        requestedBy: ['legacy>widget'],
        importerPaths: [widget],
      }),
    );
  });

  it.each([
    ['vue', '2.7.16'],
    ['vue-fork', '3.5.0'],
  ])('reports a nested %s@%s that shadows a compatible host peer', async (name, version) => {
    const root = project({ dependencies: { legacy: '1.0.0', vue: '3.5.0' } });
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^3' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(legacy, 'vue', { name, version });

    await expect(
      createResolver({ ...baseOptions(root), offline: true, strict: true }),
    ).rejects.toMatchObject({
      diagnostics: [
        expect.objectContaining({
          code: 'PEER_PROVIDER_MISMATCH',
          packageName: 'vue',
          importerPaths: [legacy],
          message: expect.stringContaining(`${name}@${version}`),
        }),
      ],
    });
  });

  it.each(['nested', 'hoisted', 'hoisted-without-peer-declaration'])(
    'uses the installed local provider only when affected importers can share it: child=%s',
    async (layout) => {
      const hoisted = layout !== 'nested';
      const root = project({ dependencies: { legacy: '1.0.0', vue: '3.5.0' } });
      const legacy = pkg(root, 'legacy', {
        dependencies: { child: '1.0.0' },
        peerDependencies: { vue: '^2' },
      });
      pkg(root, 'vue', { version: '3.5.0' });
      pkg(legacy, 'vue', { version: '2.7.16' });
      pkg(
        hoisted ? root : legacy,
        'child',
        layout === 'hoisted-without-peer-declaration' ? {} : { peerDependencies: { vue: '^2' } },
      );

      const result = createResolver({ ...baseOptions(root), offline: true, strict: true });
      if (hoisted) {
        await expect(result).rejects.toMatchObject({
          diagnostics: [expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING' })],
        });
      } else {
        const resolver = await result;
        expect(resolver.getDiagnostics()).toEqual([]);
        expect(resolver.getAliasPathMappings()).toEqual([]);
        expect(resolver.getAnalysisResult()?.peerConflicts[0]?.needsAlias).toBe(false);
      }
    },
  );

  it.each([false, true])(
    'only keeps compatible nested peers when the configured entries share the instance: shared=%s',
    async (shared) => {
      const root = project({
        dependencies: { a: '1.0.0', b: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
      });
      pkg(root, 'vue', { version: '3.5.0' });
      pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
      const first = pkg(root, 'a', { peerDependencies: { vue: '^2' } });
      const second = pkg(root, 'b', { peerDependencies: { vue: '^2.6' } });
      const local = pkg(first, 'vue', { version: '2.7.16' });
      if (shared) {
        mkdirSync(join(second, 'node_modules'));
        symlinkSync(local, join(second, 'node_modules/vue'), 'junction');
      } else {
        pkg(second, 'vue', { version: '2.7.16' });
      }

      const resolver = await createResolver({
        ...baseOptions(root, ['a', 'b']),
        offline: true,
        strict: true,
      });
      const expected = shared ? null : 'vue2';
      expect(resolver.resolveModule('vue', join(first, 'index.js'))).toBe(expected);
      expect(resolver.resolveModule('vue', join(second, 'index.js'))).toBe(expected);
    },
  );

  it('discovers workspace-only configured instances through installed runtime links', async () => {
    const root = project({ name: 'workspace', workspaces: ['apps/*', 'packages/*'] });
    function writeWorkspacePackage(directory: string, manifest: PackageJson): string {
      const path = join(root, directory);
      mkdirSync(join(path, 'node_modules'), { recursive: true });
      writeFileSync(join(path, 'package.json'), JSON.stringify(manifest));
      return path;
    }
    const app = writeWorkspacePackage('apps/host', {
      name: 'host',
      dependencies: { vue: '3.5.0', vue26: 'npm:vue@2.6.14', vue27: 'npm:vue@2.7.16' },
      optionalDependencies: { bridge: 'workspace:*', 'missing-bridge': 'workspace:*' },
    });
    const bridge = writeWorkspacePackage('packages/bridge', {
      name: 'bridge',
      dependencies: { ui: 'workspace:*' },
    });
    const ui = writeWorkspacePackage('packages/ui', {
      name: 'ui',
      dependencies: { bridge: 'workspace:*', legacy: '1.0.0' },
    });
    const sibling = writeWorkspacePackage('packages/unused', {
      name: 'unused',
      dependencies: { legacy: '1.0.0' },
    });
    symlinkSync(bridge, join(app, 'node_modules/bridge'), 'junction');
    symlinkSync(ui, join(bridge, 'node_modules/ui'), 'junction');
    symlinkSync(bridge, join(ui, 'node_modules/bridge'), 'junction');
    const legacy = pkg(ui, 'legacy', { peerDependencies: { vue: '2.7.16' } });
    const unused = pkg(sibling, 'legacy', { peerDependencies: { vue: '2.6.14' } });
    pkg(app, 'vue', { version: '3.5.0' });
    pkg(app, 'vue26', { name: 'vue', version: '2.6.14' });
    pkg(app, 'vue27', { name: 'vue', version: '2.7.16' });

    const resolver = await createResolver({ ...baseOptions(app), offline: true, strict: true });
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue27');
    expect(resolver.resolveModule('vue', join(unused, 'index.js'))).toBeNull();
    expect(resolver.getAnalysisResult()?.aliasMappings.map(({ usedBy }) => usedBy)).toEqual([
      ['bridge>ui>legacy'],
    ]);
    expect(resolver.getAnalysisResult()?.watchFiles).toEqual(
      expect.arrayContaining([bridge, ui, legacy].map((path) => join(path, 'package.json'))),
    );

    writeFileSync(
      join(legacy, 'package.json'),
      JSON.stringify({ name: 'legacy', version: '1.0.0', peerDependencies: { vue: '2.6.14' } }),
    );
    resolver.invalidate();
    await resolver.initialize();
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue26');
  });

  it('reuses workspace analysis until a hoisted request starts reaching a workspace package', async () => {
    const root = project({ name: 'workspace', workspaces: ['apps/*', 'packages/*'] });
    const app = join(root, 'apps/host');
    const bridge = join(root, 'packages/bridge');
    mkdirSync(app, { recursive: true });
    mkdirSync(bridge, { recursive: true });
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({
        name: 'host',
        dependencies: { vue: '3.5.0', vue2: 'npm:vue@2.7.16', legacy: '1.0.0', bridge: '1.0.0' },
      }),
    );
    writeFileSync(
      join(bridge, 'package.json'),
      JSON.stringify({ name: 'bridge', version: '1.0.0', dependencies: { legacy: '1.0.0' } }),
    );
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    pkg(root, 'legacy', { peerDependencies: { vue: '^2' } });
    const nestedLegacy = pkg(bridge, 'legacy', { peerDependencies: { vue: '^2' } });
    const outside = pkg(root, 'bridge-external', { name: 'bridge' });
    const otherOutside = pkg(root, 'bridge-external-copy', { name: 'bridge' });
    const slot = join(root, 'node_modules/bridge');
    const pointTo = (target: string) => {
      rmSync(slot, { recursive: true, force: true });
      symlinkSync(target, slot, 'junction');
    };
    pointTo(outside);

    const resolver = createPreparationResolver(
      { ...baseOptions(app), offline: true, strict: true },
      { trackPackageLookups: true, includeNameProjection: false },
    );
    const build = getResolverBuild(resolver);
    await build.refreshForWatch({});
    const importer = join(nestedLegacy, 'index.js');
    expect(resolver.resolveModule('vue', importer)).toBeNull();

    const change = { modifiedFiles: new Set([join(app, 'entry.js')]) };
    pointTo(otherOutside);
    await expect(build.refreshForWatch(change)).resolves.toBe(true);
    pointTo(bridge);
    await expect(build.refreshForWatch(change)).resolves.toBe(false);
    expect(resolver.resolveModule('vue', importer)).toBe('vue2');
    pointTo(outside);
    await expect(build.refreshForWatch(change)).resolves.toBe(false);
    expect(resolver.resolveModule('vue', importer)).toBeNull();
  });

  it('applies peerOverrides to trigger conflict resolution and redirect the full physical subtree', async () => {
    const root = project({
      dependencies: { 'broad-legacy': '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.6.14' },
    });
    const broad = pkg(root, 'broad-legacy', {
      dependencies: { 'legacy-child': '1.0.0', 'modern-icons': '1.0.0' },
      peerDependencies: { vue: '>=2.5.17' },
    });
    const child = pkg(root, 'legacy-child', {
      peerDependencies: { vue: '>=2.5.0' },
    });
    const modernIcons = pkg(root, 'modern-icons', {
      peerDependencies: { vue: '3.x' },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.6.14' });

    // Without peerOverrides, vue@3.5.0 satisfies >=2.5.17 so no conflict is detected.
    const withoutOverride = await createResolver({
      ...baseOptions(root, ['broad-legacy']),
      offline: true,
      strict: true,
    });
    expect(withoutOverride.getAnalysisResult()?.aliasMappings).toEqual([]);

    // With peerOverrides, conflict detection and path-scoped subtree collection run normally,
    // while still skipping host-only descendants like modern-icons.
    const withOverride = await createResolver({
      ...baseOptions(root, ['broad-legacy']),
      peerOverrides: { 'broad-legacy': { vue: '>=2.5.17 <3' } },
      offline: true,
      strict: true,
    });
    expect(withOverride.resolveModule('vue', join(broad, 'index.js'))).toBe('vue2');
    expect(withOverride.resolveModule('vue', join(child, 'index.js'))).toBe('vue2');
    expect(withOverride.resolveModule('vue', join(modernIcons, 'index.js'))).toBeNull();
    expect(withOverride.resolveModule('vue', join(root, 'src/index.js'))).toBeNull();
  });

  it('allows peerOverrides to promote optional or omitted peers without ambiguity across multiple aliases', async () => {
    const root = project({
      dependencies: {
        'optional-legacy': '1.0.0',
        'omitted-legacy': '1.0.0',
        vue: '3.5.0',
        vue26: 'npm:vue@2.6.14',
        vue27: 'npm:vue@2.7.16',
      },
    });
    const optionalLegacy = pkg(root, 'optional-legacy', {
      peerDependencies: { vue: '>=2.5.0' },
      peerDependenciesMeta: { vue: { optional: true } },
    });
    const omittedLegacy = pkg(root, 'omitted-legacy', {});
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue26', { name: 'vue', version: '2.6.14' });
    pkg(root, 'vue27', { name: 'vue', version: '2.7.16' });

    const resolver = await createResolver({
      ...baseOptions(root, ['optional-legacy', 'omitted-legacy']),
      peerOverrides: {
        'optional-legacy': { vue: '^2.6.0 <2.7.0' },
        'omitted-legacy': { vue: '^2.7.0' },
      },
      offline: true,
      strict: true,
    });
    expect(resolver.resolveModule('vue', join(optionalLegacy, 'index.js'))).toBe('vue26');
    expect(resolver.resolveModule('vue', join(omittedLegacy, 'index.js'))).toBe('vue27');
  });

  it('scopes versioned peerOverrides to matching package majors without redirecting newer coexisting versions', async () => {
    const workspace = project({
      name: 'ws-versioned-peer-overrides',
      workspaces: ['packages/*'],
    });
    const app = join(workspace, 'packages', 'app');
    const legacyBridge = join(workspace, 'packages', 'legacy-bridge');
    mkdirSync(join(app, 'node_modules'), { recursive: true });
    mkdirSync(legacyBridge, { recursive: true });
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({
        name: 'app',
        version: '1.0.0',
        dependencies: {
          '@scope/ui': '2.1.0',
          'legacy-bridge': 'workspace:*',
          vue: '3.5.0',
          vue2: 'npm:vue@2.6.14',
        },
      }),
    );
    writeFileSync(
      join(legacyBridge, 'package.json'),
      JSON.stringify({
        name: 'legacy-bridge',
        version: '1.0.0',
        dependencies: { '@scope/ui': '1.16.220-feat-kso.417' },
      }),
    );
    symlinkSync(legacyBridge, join(app, 'node_modules', 'legacy-bridge'), 'dir');

    const uiV2 = pkg(app, '@scope/ui', {
      version: '2.1.0',
      dependencies: { 'ui-helper': '2.0.0' },
      peerDependencies: { vue: '>=2.5.17' },
    });
    const uiV2Helper = pkg(uiV2, 'ui-helper', {
      version: '2.0.0',
      peerDependencies: { vue: '>=2.5.0' },
    });
    const uiV1 = pkg(legacyBridge, '@scope/ui', {
      version: '1.16.220-feat-kso.417',
      dependencies: { 'ui-helper': '1.0.0' },
      peerDependencies: { vue: '>=2.5.17' },
    });
    const uiV1Helper = pkg(uiV1, 'ui-helper', {
      version: '1.0.0',
      peerDependencies: { vue: '>=2.5.0' },
    });
    pkg(app, 'vue', { version: '3.5.0' });
    pkg(app, 'vue2', { name: 'vue', version: '2.6.14' });

    const resolver = await createResolver({
      ...baseOptions(app, ['@scope/ui']),
      peerOverrides: {
        '@scope/ui@1.x': { vue: '>=2.5.17 <3' },
      },
      offline: true,
      strict: true,
    });

    expect(resolver.resolveModule('vue', join(uiV1, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(uiV1Helper, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(uiV2, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(uiV2Helper, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(app, 'src/index.js'))).toBeNull();
  });

  it('applies versioned peerOverrides to descendant pruning and installed alias peer linking', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        vue: '3.5.0',
        vue2: 'npm:vue@2.6.14',
        'vue-router': '4.5.0',
        router3: 'npm:vue-router@3.6.5',
      },
    });
    const legacy = pkg(root, 'legacy', {
      dependencies: { 'child-v1': '1.0.0', 'child-v2': '2.0.0' },
      peerDependencies: { vue: '^2.6.0', 'vue-router': '^3.6.0' },
    });
    const childV1 = pkg(root, 'child-v1', {
      name: 'shared-child',
      version: '1.2.0',
      peerDependencies: { vue: '>=2.5.0' },
    });
    const childV2 = pkg(root, 'child-v2', {
      name: 'shared-child',
      version: '2.0.0',
      peerDependencies: { vue: '>=2.5.0' },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.6.14' });
    pkg(root, 'vue-router', { version: '4.5.0' });
    const router3 = pkg(root, 'router3', {
      name: 'vue-router',
      version: '3.6.5',
      // Overly broad peer on the alias package itself: without peerOverrides,
      // linkAliasPeers would accept host vue@3.5.0 instead of linking vue2.
      peerDependencies: { vue: '>=2.5.0' },
    });

    const resolver = await createResolver({
      ...baseOptions(root, ['legacy']),
      peerOverrides: {
        'shared-child@2.x': { vue: '^3.0.0' },
        'vue-router@3.x': { vue: '^2.6.0' },
      },
      offline: true,
      strict: true,
    });

    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(childV1, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(childV2, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(router3, 'index.js'))).toBe('vue2');
  });

  it('skips host-only descendants that conflict with the selected alias while preserving compatible and shared subtrees', async () => {
    const root = project({
      dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.6.14' },
    });
    const legacy = pkg(root, 'legacy', {
      dependencies: { 'legacy-core': '1.0.0', 'modern-icons': '1.0.0', 'shared-util': '1.0.0' },
      peerDependencies: { vue: '>=2.5.0 <2.7.0' },
    });
    const legacyCore = pkg(root, 'legacy-core', {
      peerDependencies: { vue: '*' },
    });
    const modernIcons = pkg(root, 'modern-icons', {
      dependencies: { 'modern-helper': '1.0.0', 'shared-util': '1.0.0' },
      peerDependencies: { vue: '3.x' },
    });
    const modernHelper = pkg(root, 'modern-helper', {});
    const sharedUtil = pkg(root, 'shared-util', {});
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.6.14' });

    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(legacyCore, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(sharedUtil, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(modernIcons, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(modernHelper, 'index.js'))).toBeNull();
    const mapping = resolver.getAnalysisResult()?.aliasMappings[0];
    expect(mapping?.allDependents).toContain('legacy');
    expect(mapping?.allDependents).toContain('legacy-core');
    expect(mapping?.allDependents).toContain('shared-util');
    expect(mapping?.allDependents).not.toContain('modern-icons');
    expect(mapping?.allDependents).not.toContain('modern-helper');
  });

  it('prevents ancestor alias rules from leaking into pruned nested node_modules without poisoning sibling aliases', async () => {
    const root = project({
      dependencies: {
        'legacy-26': '1.0.0',
        'child-27': '1.0.0',
        vue: '3.5.0',
        vue26: 'npm:vue@2.6.14',
        vue27: 'npm:vue@2.7.16',
      },
    });
    const legacy26 = pkg(root, 'legacy-26', {
      dependencies: { 'modern-icons': '1.0.0', 'child-27': '1.0.0' },
      peerDependencies: { vue: '>=2.5.0 <2.7.0' },
    });
    // Nested inside legacy-26/node_modules (npm/yarn/hoisted conflict layout)
    const modernIcons = pkg(legacy26, 'modern-icons', {
      dependencies: { 'modern-helper': '1.0.0' },
      peerDependencies: { vue: '3.x' },
    });
    const modernHelper = pkg(modernIcons, 'modern-helper', {});
    // Nested package incompatible with vue26, but directly targeted by vue27
    const child27 = pkg(legacy26, 'child-27', {
      peerDependencies: { vue: '^2.7.0' },
    });
    symlinkSync(
      child27,
      join(root, 'node_modules', 'child-27'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue26', { name: 'vue', version: '2.6.14' });
    pkg(root, 'vue27', { name: 'vue', version: '2.7.16' });

    const resolver = await createResolver({
      ...baseOptions(root, ['legacy-26', 'child-27']),
      offline: true,
      strict: true,
    });
    expect(resolver.resolveModule('vue', join(legacy26, 'index.js'))).toBe('vue26');
    expect(resolver.resolveModule('vue', join(modernIcons, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(modernHelper, 'index.js'))).toBeNull();
    // Negative boundary for vue26 must not poison vue27's own match on child-27.
    expect(resolver.resolveModule('vue', join(child27, 'index.js'))).toBe('vue27');

    // Explicit includeRedirects on legacy-26 must not undo pruning of nested modern-icons,
    // while explicit includeRedirects on modern-icons itself still overrides pruning.
    // The one-root runs leave child-27 on its own installed Vue 2.7 provider.
    pkg(child27, 'vue', { version: '2.7.16' });
    const withParentInclude = await createResolver({
      ...baseOptions(root, ['legacy-26']),
      includeRedirects: { vue: ['legacy-26'] },
      offline: true,
      strict: true,
    });
    expect(withParentInclude.resolveModule('vue', join(modernIcons, 'index.js'))).toBeNull();

    const withTargetInclude = await createResolver({
      ...baseOptions(root, ['legacy-26']),
      includeRedirects: { vue: ['modern-icons'] },
      offline: true,
      strict: true,
    });
    expect(withTargetInclude.resolveModule('vue', join(modernIcons, 'index.js'))).toBe('vue26');
  });

  it.each(['absent', 'unrelated', 'reachable'] as const)(
    'keeps inheritance until a compatible alias covers the descendant: %s',
    async (alternative) => {
      const root = project({
        dependencies: {
          legacy: '1.0.0',
          recent: '1.0.0',
          runtime: '3.0.0',
          runtime26: 'npm:runtime@2.6.14',
          runtime27: 'npm:runtime@2.7.16',
        },
      });
      pkg(root, 'legacy', {
        peerDependencies: { runtime: '~2.6.0' },
        dependencies: { descendant: '1.0.0' },
      });
      const reachable = alternative === 'reachable';
      pkg(root, 'recent', {
        peerDependencies: { runtime: '~2.7.0' },
        ...(reachable ? { dependencies: { descendant: '1.0.0' } } : {}),
      });
      const descendant = pkg(root, 'descendant', {
        peerDependencies: { runtime: '~2.7.0' },
        dependencies: { leaf: '1.0.0' },
      });
      const leaf = pkg(root, 'leaf', {});
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'runtime26', { name: 'runtime', version: '2.6.14' });
      pkg(root, 'runtime27', { name: 'runtime', version: '2.7.16' });

      const dependencies = alternative === 'absent' ? ['legacy'] : ['legacy', 'recent'];
      const resolver = await createResolver({
        ...baseOptions(root, dependencies),
        offline: true,
        strict: true,
      });
      const expectedAlias = reachable ? 'runtime27' : 'runtime26';
      expect(resolver.resolveModule('runtime', join(descendant, 'index.js'))).toBe(expectedAlias);
      expect(resolver.resolveModule('runtime', join(leaf, 'index.js'))).toBe(expectedAlias);
      if (reachable) {
        expect(resolver.getDiagnostics()).toEqual([]);
      } else {
        expect(resolver.getDiagnostics()).toEqual([
          expect.objectContaining({
            code: 'ALIAS_PEER_UNSATISFIED',
            severity: 'warning',
            packageName: 'runtime',
            importerPaths: [descendant],
          }),
        ]);
      }
    },
  );

  it.each([false, true])(
    'keeps only compatible aliases in a shared descendant tie (excluded=%s)',
    async (excluded) => {
      const root = project({
        dependencies: {
          older: '1.0.0',
          recent: '1.0.0',
          latest: '1.0.0',
          runtime: '3.0.0',
          runtime26: 'npm:runtime@2.6.14',
          runtime27a: 'npm:runtime@2.7.10',
          runtime27b: 'npm:runtime@2.7.16',
        },
      });
      for (const [name, version] of [
        ['older', '2.6.14'],
        ['recent', '2.7.10'],
        ['latest', '2.7.16'],
      ] as const) {
        pkg(root, name, {
          dependencies: { descendant: '1.0.0' },
          peerDependencies: { runtime: version },
        });
      }
      const descendant = pkg(root, 'descendant', { peerDependencies: { runtime: '^2.7.0' } });
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'runtime26', { name: 'runtime', version: '2.6.14' });
      pkg(root, 'runtime27a', { name: 'runtime', version: '2.7.10' });
      pkg(root, 'runtime27b', { name: 'runtime', version: '2.7.16' });

      const resolver = await createResolver({
        ...baseOptions(root, ['older', 'recent', 'latest']),
        offline: true,
        ...(excluded && { excludeRedirects: { runtime: ['descendant'] } }),
      });
      const decision = resolver.explainResolution('runtime', join(descendant, 'index.js'));
      const older = resolver
        .getAnalysisResult()!
        .aliasMappings.find(({ aliasName }) => aliasName === 'runtime26')!;
      if (excluded) {
        expect(decision).toMatchObject({ reason: 'excluded', resolved: null });
        expect(older.importerPaths).toContain(descendant);
      } else {
        expect(decision).toMatchObject({
          reason: 'ambiguous',
          resolved: null,
          aliases: ['runtime27a', 'runtime27b'],
        });
        expect(older.excludedImporterPaths).toContain(descendant);
      }
    },
  );

  it('preserves all workspace entry paths sharing a hoisted physical package for Vite SSR and uses shortest BFS paths', async () => {
    const workspace = project({
      name: 'ws-hoisted-shared-root',
      workspaces: ['packages/*'],
    });
    const app = join(workspace, 'packages', 'app');
    const wsA = join(workspace, 'packages', 'ws-a');
    const wsB = join(workspace, 'packages', 'ws-b');
    mkdirSync(join(app, 'node_modules'), { recursive: true });
    mkdirSync(join(wsA, 'node_modules'), { recursive: true });
    mkdirSync(join(wsB, 'node_modules'), { recursive: true });

    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({
        name: 'app',
        version: '1.0.0',
        dependencies: {
          legacy: '1.0.0',
          // Put ws-a before ws-b to verify BFS picks shortest path ws-b>legacy over ws-a>ws-b>legacy
          'ws-a': 'workspace:*',
          'ws-b': 'workspace:*',
          vue: '3.5.0',
          vue2: 'npm:vue@2.6.14',
        },
      }),
    );
    writeFileSync(
      join(wsA, 'package.json'),
      JSON.stringify({
        name: 'ws-a',
        version: '1.0.0',
        dependencies: { 'ws-b': 'workspace:*' },
      }),
    );
    writeFileSync(
      join(wsB, 'package.json'),
      JSON.stringify({
        name: 'ws-b',
        version: '1.0.0',
        dependencies: { legacy: '1.0.0' },
      }),
    );

    // Single hoisted physical directory shared by app and ws-b
    pkg(workspace, 'legacy', { peerDependencies: { vue: '^2.6.0' } });
    pkg(workspace, 'vue', { version: '3.5.0' });
    pkg(workspace, 'vue2', { name: 'vue', version: '2.6.14' });
    symlinkSync(
      wsA,
      join(app, 'node_modules', 'ws-a'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    symlinkSync(
      wsB,
      join(app, 'node_modules', 'ws-b'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    symlinkSync(
      wsB,
      join(wsA, 'node_modules', 'ws-b'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const resolver = await createResolver({
      ...baseOptions(app, ['legacy']),
      offline: true,
      strict: true,
    });
    const usedBy = resolver.getAnalysisResult()?.aliasMappings[0]?.usedBy ?? [];
    expect(usedBy).toContain('legacy');
    expect(usedBy).toContain('ws-b>legacy');
    expect(usedBy).not.toContain('ws-a>ws-b>legacy');

    const ssrConfig = await resolveConfig(
      {
        root: app,
        configFile: false,
        logLevel: 'silent',
        plugins: [
          depsConflictResolverVitePlugin({
            dependencies: ['legacy'],
            ssr: 'auto',
            offline: true,
            strict: true,
          }),
        ],
      },
      'serve',
    );
    expect(ssrConfig.ssr.noExternal).toEqual(expect.arrayContaining(['ws-b', 'legacy', 'vue2']));
    expect(ssrConfig.ssr.optimizeDeps?.include).toEqual(
      expect.arrayContaining(['legacy', 'ws-b > legacy', 'vue2']),
    );

    // When ssr.external=true and only the bridge package ws-b is in noExternal,
    // the external target leaf "legacy" must not be forced into ssr.optimizeDeps.include.
    const externalLeafConfig = await resolveConfig(
      {
        root: app,
        configFile: false,
        logLevel: 'silent',
        ssr: { external: true, noExternal: ['ws-b'] },
        plugins: [
          depsConflictResolverVitePlugin({
            dependencies: ['legacy'],
            ssr: 'auto',
            offline: true,
            strict: true,
          }),
        ],
      },
      'serve',
    );
    expect(externalLeafConfig.ssr.optimizeDeps?.include).not.toContain('ws-b > legacy');
  });

  it('traverses omitted non-conflicting peers supplied by peerOverrides and skips dependencies-pruned nodes in shared peer checks', async () => {
    const root = project({
      dependencies: {
        'legacy-entry': '1.0.0',
        'modern-entry': '1.0.0',
        vue: '3.5.0',
        vue2: 'npm:vue@2.6.14',
      },
    });
    const legacyEntry = pkg(root, 'legacy-entry', {
      dependencies: { 'vue3-wrapper': '1.0.0' },
      // Deliberately omits both vue and peer-ui from declared peerDependencies
      peerDependencies: {},
    });
    const peerUi = pkg(root, 'peer-ui', {
      peerDependencies: { vue: '>=2.5.0' },
    });
    const modernEntry = pkg(root, 'modern-entry', {
      dependencies: { 'vue3-wrapper': '1.0.0' },
      peerDependencies: { vue: '^3.0.0' },
    });
    // Pruned from vue2 via dependencies.vue: ^3.0.0, so inner-shared must not
    // receive a false SHARED_PEER_CONTEXT warning across legacy-entry and modern-entry.
    const vue3Wrapper = pkg(root, 'vue3-wrapper', {
      dependencies: { vue: '^3.0.0', 'inner-shared': '1.0.0' },
    });
    const innerShared = pkg(root, 'inner-shared', {
      peerDependencies: { vue: '>=2.5.0' },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.6.14' });

    const resolver = await createResolver({
      ...baseOptions(root, ['legacy-entry', 'modern-entry']),
      peerOverrides: {
        'legacy-entry@1.x': { vue: '^2.6.0', 'peer-ui': '^1.0.0' },
      },
      offline: true,
      strict: false,
    });

    expect(resolver.resolveModule('vue', join(legacyEntry, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(modernEntry, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(peerUi, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue', join(vue3Wrapper, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('vue', join(innerShared, 'index.js'))).toBeNull();
    expect(
      resolver.getDiagnostics().filter((diagnostic) => diagnostic.code === 'SHARED_PEER_CONTEXT'),
    ).toEqual([]);
  });

  it('preserves descendants with private nested incompatible versions or aliased dependencies', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        foo: '3.5.0',
        foo2: 'npm:foo@2.0.0',
      },
    });
    const legacy = pkg(root, 'legacy', {
      dependencies: { 'v1-consumer': '1.0.0', 'aliased-consumer': '1.0.0' },
      peerDependencies: { foo: '^2.0.0' },
    });
    const v1Consumer = pkg(root, 'v1-consumer', {
      dependencies: { foo: '^1.0.0' },
    });
    pkg(v1Consumer, 'foo', { version: '1.0.0' });
    const aliasedConsumer = pkg(root, 'aliased-consumer', {
      dependencies: { foo: 'npm:other-pkg@3.5.0' },
    });
    pkg(aliasedConsumer, 'foo', { name: 'other-pkg', version: '3.5.0' });
    pkg(root, 'foo', { version: '3.5.0' });
    pkg(root, 'foo2', { name: 'foo', version: '2.0.0' });

    const resolver = await createResolver({
      ...baseOptions(root, ['legacy']),
      offline: true,
      strict: true,
    });
    expect(resolver.resolveModule('foo', join(legacy, 'index.js'))).toBe('foo2');
    expect(resolver.resolveModule('foo', join(v1Consumer, 'index.js'))).toBeNull();
    expect(resolver.resolveModule('foo', join(aliasedConsumer, 'index.js'))).toBeNull();
  });

  it('uses the selected alias manifest for peer closure instead of the host manifest', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        renderer: '2.0.0',
        runtime: '2.0.0',
        renderer1: 'npm:renderer@1.0.0',
        runtime1: 'npm:runtime@1.0.0',
      },
    });
    pkg(root, 'legacy', { peerDependencies: { renderer: '^1.0.0', runtime: '^1.0.0' } });
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'runtime', { version: '2.0.0' });
    const renderer = pkg(root, 'renderer1', {
      name: 'renderer',
      version: '1.0.0',
      peerDependencies: { runtime: '^1.0.0' },
    });
    pkg(root, 'runtime1', { name: 'runtime', version: '1.0.0' });

    const resolver = await createResolver(baseOptions(root));
    expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBe('runtime1');
    expect(resolver.resolveModule('runtime', join(root, 'src/index.js'))).toBeNull();
  });

  it.each<{ constraint: string; peerOverrides: Record<string, Record<string, string>> }>([
    {
      constraint: 'catalog:',
      peerOverrides: {},
    },
    {
      constraint: '>=2.5.0',
      peerOverrides: {
        'vue-router@3.x': { vue: '^3.0.0' },
        'router3@3.x': { vue: '^2.6.0' },
      },
    },
  ])(
    'links installed alias peer constraints declared as $constraint',
    async ({ constraint, peerOverrides }) => {
      const root = project({
        dependencies: {
          'legacy-ui': '1.0.0',
          'legacy-router': '1.0.0',
          vue: '3.5.0',
          vue2: 'npm:vue@2.6.14',
          'vue-router': '4.5.0',
          router3: 'npm:vue-router@3.6.5',
        },
      });
      writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages: []\ncatalog:\n  vue: "^2.6.0"\n');
      pkg(root, 'legacy-ui', { peerDependencies: { vue: '^2.6.0' } });
      pkg(root, 'legacy-router', { peerDependencies: { 'vue-router': '^3.6.0' } });
      pkg(root, 'vue', { version: '3.5.0' });
      pkg(root, 'vue2', { name: 'vue', version: '2.6.14' });
      pkg(root, 'vue-router', { version: '4.5.0' });
      const router = pkg(root, 'router3', {
        name: 'vue-router',
        version: '3.6.5',
        peerDependencies: { vue: constraint },
      });

      const resolver = await createResolver({
        ...baseOptions(root, ['legacy-ui', 'legacy-router']),
        peerOverrides,
        offline: true,
        strict: true,
      });
      expect(resolver.resolveModule('vue', join(router, 'index.js'))).toBe('vue2');
      expect(resolver.getDiagnostics()).toEqual([]);
    },
  );

  it('reports a consumer mismatch while keeping a usable peer fallback in non-strict mode', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        modern: '1.0.0',
        renderer: '2.0.0',
        vue: '4.0.0',
        renderer1: 'npm:renderer@1.0.0',
        vue2: 'npm:vue@2.7.16',
        vue3: 'npm:vue@3.5.0',
      },
    });
    pkg(root, 'legacy', { peerDependencies: { renderer: '^1.0.0', vue: '^2.0.0' } });
    pkg(root, 'modern', { peerDependencies: { vue: '^3.0.0' } });
    pkg(root, 'renderer', { version: '2.0.0', peerDependencies: { vue: '*' } });
    pkg(root, 'vue', { version: '4.0.0' });
    const renderer = pkg(root, 'renderer1', {
      name: 'renderer',
      version: '1.0.0',
      peerDependencies: { vue: '^3.0.0' },
    });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    pkg(root, 'vue3', { name: 'vue', version: '3.5.0' });

    const resolver = await createResolver(baseOptions(root, ['legacy', 'modern']));
    expect(resolver.resolveModule('vue', join(renderer, 'index.js'))).toBe('vue3');
    expect(resolver.getDiagnostics()).toContainEqual(
      expect.objectContaining({
        code: 'ALIAS_PEER_UNSATISFIED',
        severity: 'error',
        message: expect.stringContaining('legacy -> vue2@2.7.16'),
      }),
    );
  });

  it.each(['host', 'nested'])(
    'keeps a compatible %s provider ahead of another consumer alias',
    async (provider) => {
      const root = project({
        dependencies: {
          a: '1.0.0',
          b: '1.0.0',
          renderer: '2.0.0',
          runtime: '3.0.0',
          renderer1: 'npm:renderer@1.0.0',
          runtime2: 'npm:runtime@2.0.0',
        },
      });
      const a = pkg(root, 'a', { peerDependencies: { renderer: '^1', runtime: '^3' } });
      pkg(root, 'b', { peerDependencies: { runtime: '^2' } });
      pkg(root, 'renderer', { version: '2.0.0' });
      pkg(root, 'runtime', { version: '3.0.0' });
      const renderer = pkg(root, 'renderer1', {
        name: 'renderer',
        version: '1.0.0',
        peerDependencies: { runtime: '>=2' },
      });
      pkg(root, 'runtime2', { name: 'runtime', version: '2.0.0' });
      if (provider === 'nested') pkg(renderer, 'runtime', { version: '2.5.0' });

      const resolver = await createResolver({
        ...baseOptions(root, ['a', 'b']),
        offline: true,
        strict: true,
      });
      expect(resolver.resolveModule('runtime', join(a, 'index.js'))).toBeNull();
      expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBeNull();
      expect(resolver.getDiagnostics()).toEqual([]);
    },
  );

  it('keeps the consumer peer alias ahead of a compatible host provider', async () => {
    const root = project({
      dependencies: {
        a: '1.0.0',
        renderer: '2.0.0',
        runtime: '3.0.0',
        renderer1: 'npm:renderer@1.0.0',
        runtime2: 'npm:runtime@2.0.0',
      },
    });
    pkg(root, 'a', { peerDependencies: { renderer: '^1', runtime: '^2' } });
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'runtime', { version: '3.0.0' });
    const renderer = pkg(root, 'renderer1', {
      name: 'renderer',
      version: '1.0.0',
      peerDependencies: { runtime: '>=2' },
    });
    pkg(root, 'runtime2', { name: 'runtime', version: '2.0.0' });

    const resolver = await createResolver({
      ...baseOptions(root, ['a']),
      offline: true,
      strict: true,
    });
    expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBe('runtime2');
  });

  it.each(
    ['plain', 'workspace-hidden', 'workspace-exported'].flatMap((layout) =>
      ['host', 'same-alias', 'unspecified', 'override'].map((context) => ({ layout, context })),
    ),
  )('checks every consumer of a shared alias: $context, $layout', async ({ context, layout }) => {
    const root = project({
      workspaces: layout === 'plain' ? undefined : ['packages/*'],
      dependencies: {
        a: '1.0.0',
        b: '1.0.0',
        renderer: '2.0.0',
        runtime: '3.0.0',
        renderer1: 'npm:renderer@1.0.0',
        runtime2: 'npm:runtime@2.0.0',
      },
    });
    pkg(root, 'a', { peerDependencies: { renderer: '^1', runtime: '^2' } });
    pkg(root, 'b', {
      peerDependencies: {
        renderer: '^1',
        ...(context === 'unspecified'
          ? {}
          : { runtime: context === 'host' || context === 'override' ? '^3' : '^2' }),
      },
    });
    for (const name of ['a', 'b']) {
      const directory = join(root, 'node_modules', name);
      const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'));
      manifest.exports =
        layout === 'workspace-exported'
          ? { '.': './index.js', './package.json': './package.json' }
          : './index.js';
      writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
      if (layout === 'plain') continue;
      const workspace = join(root, 'packages', name);
      mkdirSync(join(root, 'packages'), { recursive: true });
      renameSync(directory, workspace);
      symlinkSync(workspace, directory, process.platform === 'win32' ? 'junction' : 'dir');
    }
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'runtime', { version: '3.0.0' });
    const renderer = pkg(root, 'renderer1', {
      name: 'renderer',
      version: '1.0.0',
      peerDependencies: { runtime: '>=2' },
    });
    pkg(root, 'runtime2', { name: 'runtime', version: '2.0.0' });
    const options = {
      ...baseOptions(root, ['a', 'b']),
      offline: true,
      excludeRedirects: { runtime: context === 'override' ? ['a'] : [] },
    };
    const resolver = await createResolver(options);
    if (context === 'host') {
      expect(resolver.getDiagnostics()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'AMBIGUOUS_IMPORTER',
            severity: 'error',
            requestedBy: ['renderer1'],
          }),
        ]),
      );
      expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBeNull();
      await expect(createResolver({ ...options, strict: true })).rejects.toBeInstanceOf(
        ResolutionError,
      );
    } else {
      expect(resolver.getDiagnostics()).toEqual(
        context === 'override'
          ? [expect.objectContaining({ code: 'PEER_PROVIDER_MISMATCH', severity: 'warning' })]
          : [],
      );
      expect(resolver.resolveModule('runtime', join(renderer, 'index.js'))).toBe(
        context === 'override' ? null : 'runtime2',
      );
    }
  });

  it.each(['valid', 'compatible-version', 'missing', 'wrong-name', 'out-of-range'])(
    'reuses workspace optional aliases offline only when verified: %s',
    async (installed) => {
      const root = project({
        workspaces: ['packages/*'],
        dependencies: { vue: '3.5.0' },
        optionalDependencies: { vue2: 'npm:vue@2.7.16' },
      });
      const app = join(root, 'packages/app');
      mkdirSync(app, { recursive: true });
      writeFileSync(
        join(app, 'package.json'),
        JSON.stringify({ name: 'app', dependencies: { legacy: '1.0.0' } }),
      );
      const legacy = pkg(app, 'legacy', { peerDependencies: { vue: '^2' } });
      pkg(root, 'vue', { version: '3.5.0' });
      if (installed !== 'missing')
        pkg(root, 'vue2', {
          name: installed === 'wrong-name' ? 'other' : 'vue',
          version:
            installed === 'out-of-range'
              ? '3.5.0'
              : installed === 'compatible-version'
                ? '2.6.14'
                : '2.7.16',
        });
      const fetch = vi.spyOn(globalThis, 'fetch');
      const resolver = await createResolver({ ...baseOptions(app), offline: true });
      if (installed === 'valid' || installed === 'compatible-version') {
        expect(resolver.getDiagnostics()).toEqual([]);
        expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
        await expect(
          createResolver({ ...baseOptions(app), offline: true, strict: true }),
        ).resolves.toBeDefined();
      } else {
        expect(resolver.getDiagnostics()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING', severity: 'error' }),
          ]),
        );
      }
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('keeps host and dependency scopes separate when the project root contains a hash', async () => {
    const root = project(
      { dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' } },
      'deps-resolution-#',
    );
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^2' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
    expect(resolver.resolveModule('vue', join(root, 'src/app.js'))).toBeNull();
    expect(resolver.resolveModule('vue?raw', join(legacy, 'index.js') + '?vue&type=script')).toBe(
      'vue2?raw',
    );
  });

  it('includes installed optional runtime dependencies and host optional declarations', async () => {
    const root = project({
      dependencies: { legacy: '1.0.0', vue2: 'npm:vue@2.7.16' },
      optionalDependencies: { vue: '3.5.0' },
    });
    pkg(root, 'legacy', {
      peerDependencies: { vue: '^2.0.0' },
      optionalDependencies: { helper: '1.0.0' },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    const helper = pkg(root, 'helper', { peerDependencies: { vue: '^2.0.0' } });

    const resolver = await createResolver(baseOptions(root));
    expect(resolver.getAnalysisResult()?.analyzedDependencies.has('helper')).toBe(true);
    expect(resolver.resolveModule('vue', join(helper, 'index.js'))).toBe('vue2');
  });

  it('refreshes peer scopes when installed metadata changes after analysis', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        'legacy-ui': '1.0.0',
        modern: '1.0.0',
        renderer: '2.0.0',
        vue: '4.0.0',
        renderer1: 'npm:renderer@1.0.0',
        vue2: 'npm:vue@2.7.16',
        vue3: 'npm:vue@3.5.0',
      },
    });
    pkg(root, 'legacy', { peerDependencies: { renderer: '^1.0.0' } });
    pkg(root, 'legacy-ui', { peerDependencies: { vue: '^2.0.0' } });
    pkg(root, 'modern', { peerDependencies: { vue: '^3.0.0' } });
    pkg(root, 'renderer', { version: '2.0.0' });
    pkg(root, 'vue', { version: '4.0.0' });
    const renderer = pkg(root, 'renderer1', {
      name: 'renderer',
      version: '1.0.0',
      peerDependencies: { vue: '^2.0.0' },
    });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    pkg(root, 'vue3', { name: 'vue', version: '3.5.0' });
    const resolver = await createResolver(
      { ...baseOptions(root, ['legacy', 'legacy-ui', 'modern']), autoInstall: true, strict: true },
      {
        onAnalysisComplete: () => {
          writeFileSync(
            join(renderer, 'package.json'),
            JSON.stringify({
              name: 'renderer',
              version: '1.0.0',
              peerDependencies: { vue: '^3.0.0' },
            }),
          );
        },
      },
    );
    expect(resolver.resolveModule('vue', join(renderer, 'index.js'))).toBe('vue3');
    expect(resolver.getDiagnostics()).toEqual([]);
  });

  it.each(['detected', 'explicit'])(
    'refreshes %s Yarn registry settings after the analysis hook',
    async (mode) => {
      const root = project({
        packageManager: 'yarn@4.5.1',
        dependencies: { runtime: '3.0.0', legacy: '1.0.0' },
      });
      pkg(root, 'runtime', { version: '3.0.0' });
      pkg(root, 'legacy', { peerDependencies: { runtime: '^2' } });
      vi.stubEnv('HOME', root);
      vi.stubEnv('YARN_RC_FILENAME', '.dcr-registry.yml');
      for (const name of [
        'YARN_NPM_REGISTRY_SERVER',
        'YARN_NPM_AUTH_TOKEN',
        'YARN_NPM_AUTH_IDENT',
        'YARN_NPM_ALWAYS_AUTH',
        'YARN_UNSAFE_HTTP_WHITELIST',
      ]) {
        vi.stubEnv(name, undefined);
      }
      const explicit = mode === 'explicit';
      const first = 'https://registry.test/before';
      const second = explicit ? first : 'https://registry.test/after';
      const writeRegistry = (address: string, token: string) =>
        writeFileSync(
          join(root, '.dcr-registry.yml'),
          `npmRegistryServer: ${address}\nnpmAlwaysAuth: true\nnpmAuthToken: ${token}\n`,
        );
      writeRegistry(first, 'before-token');
      const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_address, init) => {
        const token = new Headers(init?.headers).get('Authorization');
        const version = token === 'Bearer after-token' ? '2.2.0' : '2.1.0';
        return Response.json({
          name: 'runtime',
          versions: { [version]: { name: 'runtime', version } },
        });
      });
      const onAnalysisComplete = vi.fn((analysis: AnalysisResult) => {
        expect(analysis.aliasMappings[0]?.resolvedVersion).toBe('2.1.0');
        writeRegistry(second, 'after-token');
      });
      const resolver = await createResolver(
        {
          ...baseOptions(root),
          packageManager: 'yarn',
          registry: explicit ? first : undefined,
        },
        { onAnalysisComplete },
      );
      expect(onAnalysisComplete).toHaveBeenCalledOnce();
      expect(
        fetch.mock.calls.map(([url, init]) => [
          url,
          new Headers(init?.headers).get('Authorization'),
        ]),
      ).toEqual([
        [first + '/runtime', 'Bearer before-token'],
        [second + '/runtime', 'Bearer after-token'],
      ]);
      expect(resolver.getAnalysisResult()?.aliasMappings[0]?.resolvedVersion).toBe('2.2.0');
      expect(resolver.getOptions().registry).toBe(second);
    },
  );

  it('inherits the Vite root when no plugin projectRoot is supplied', async () => {
    const root = project({
      dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
    });
    pkg(root, 'legacy', { peerDependencies: { vue: '^2.0.0' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    let analysis: AnalysisResult | undefined;
    const plugin = depsConflictResolverVitePlugin({
      dependencies: ['legacy'],
      autoInstall: false,
      hooks: {
        onAnalysisComplete: (result) => {
          analysis = result;
        },
      },
    });
    await resolveConfig(
      { root, configFile: false, logLevel: 'silent', plugins: [plugin] },
      'build',
    );

    expect(analysis?.aliasMappings.map((mapping) => mapping.aliasName)).toEqual(['vue2']);
  });

  it('resolves catalog: specs during shared-peer context validation and checks manifest name in fast-path exclusions', async () => {
    const root = project({
      dependencies: {
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
        legacy: '1.0.0',
        modern: '1.0.0',
      },
    });
    writeFileSync(
      join(root, 'pnpm-workspace.yaml'),
      [
        'packages:',
        '  - "packages/*"',
        'catalog:',
        '  vue: "^3.0.0"',
        'catalogs:',
        '  legacy:',
        '    vue: "^2.0.0"',
      ].join('\n'),
    );
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    pkg(root, 'legacy', {
      peerDependencies: { vue: 'catalog:legacy' },
      dependencies: { bridge: '1.0.0' },
    });
    pkg(root, 'modern', {
      peerDependencies: { vue: 'catalog:' },
      dependencies: { bridge: '1.0.0' },
    });
    pkg(root, 'bridge', {
      dependencies: { shared: '1.0.0', vue: '*' },
    });
    const shared = pkg(root, 'shared', {
      peerDependencies: { vue: '^2.0.0 || ^3.0.0' },
    });

    const resolver = await createResolver(baseOptions(root, ['legacy', 'modern']));
    expect(resolver.getDiagnostics()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'SHARED_PEER_CONTEXT',
          severity: 'warning',
          packageName: 'vue',
          importerPaths: [shared],
        }),
      ]),
    );

    // Workspace package installed under a local alias whose manifest.name is in
    // excludeRedirects must not take the single-provider fast path.
    const aliasRoot = project({
      workspaces: ['packages/*'],
      dependencies: {
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
        'legacy-a': '1.0.0',
        'legacy-b-alias': 'workspace:*',
      },
    });
    pkg(aliasRoot, 'vue', { version: '3.5.0' });
    pkg(aliasRoot, 'vue2', { name: 'vue', version: '2.7.16' });
    pkg(aliasRoot, 'legacy-a', {
      peerDependencies: { vue: '^2.0.0' },
      dependencies: { shared: '1.0.0' },
    });
    const workspacePkg = join(aliasRoot, 'packages/real-legacy-b');
    mkdirSync(workspacePkg, { recursive: true });
    writeFileSync(
      join(workspacePkg, 'package.json'),
      JSON.stringify({
        name: 'real-legacy-b',
        version: '1.0.0',
        peerDependencies: { vue: '^2.0.0' },
        dependencies: { shared: '1.0.0' },
      }),
    );
    pkg(workspacePkg, 'vue', { version: '2.6.14' });
    mkdirSync(join(aliasRoot, 'node_modules'), { recursive: true });
    symlinkSync(
      workspacePkg,
      join(aliasRoot, 'node_modules/legacy-b-alias'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    const aliasShared = pkg(aliasRoot, 'shared', {
      peerDependencies: { vue: '^2.0.0 || ^3.0.0' },
    });

    const aliasResolver = await createResolver({
      ...baseOptions(aliasRoot, ['legacy-a', 'legacy-b-alias']),
      excludeRedirects: { vue: ['real-legacy-b'] },
    });
    expect(aliasResolver.getDiagnostics()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'SHARED_PEER_CONTEXT',
          severity: 'warning',
          packageName: 'vue',
          importerPaths: [aliasShared],
        }),
      ]),
    );
  });

  it('warns about shared peer contexts when a physical slot is excluded under another request name', async () => {
    const root = project({
      dependencies: {
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
        camera: 'file:node_modules/camera-slot',
        legacy: '1.0.0',
      },
    });
    const consumer = { dependencies: { shared: '1.0.0' }, peerDependencies: { vue: '^2' } };
    pkg(root, 'legacy', consumer);
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    const shared = pkg(root, 'shared', { peerDependencies: { vue: '^2' } });
    const slot = pkg(root, 'camera-slot', { ...consumer, name: 'legacy-camera' });
    pkg(slot, 'vue', { version: '2.6.14' });
    const linked = join(root, 'node_modules/camera');
    symlinkSync(slot, linked, 'junction');

    const resolver = await createResolver({
      ...baseOptions(root, ['camera', 'legacy']),
      offline: true,
      strict: true,
      excludeRedirects: { vue: ['camera-slot'] },
    });

    expect(resolver.explainResolution('vue', join(linked, 'index.js')).reason).toBe('excluded');
    expect(resolver.getDiagnostics()).toContainEqual(
      expect.objectContaining({
        code: 'SHARED_PEER_CONTEXT',
        packageName: 'vue',
        importerPaths: [shared],
        requestedBy: expect.arrayContaining(['camera', 'legacy']),
      }),
    );
  });

  it('prunes incompatible nested instances of another conflict package so they do not inherit ancestor aliases', async () => {
    const root = project({
      dependencies: {
        legacy: '1.0.0',
        vue: '3.5.0',
        vue2: 'npm:vue@2.7.16',
        'vue-router': '4.5.0',
        'vue-router3': 'npm:vue-router@3.6.5',
      },
    });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    pkg(root, 'vue-router', { version: '4.5.0', peerDependencies: { vue: '^3.2.0' } });
    pkg(root, 'vue-router3', {
      name: 'vue-router',
      version: '3.6.5',
      peerDependencies: { vue: '^2.0.0' },
    });
    const legacy = pkg(root, 'legacy', {
      peerDependencies: { vue: '^2.0.0', 'vue-router': '^3.0.0' },
      dependencies: { bridge: '1.0.0' },
    });
    const bridge = pkg(legacy, 'bridge', {
      dependencies: { 'vue-router': '4.5.0' },
    });
    const nestedRouter = pkg(bridge, 'vue-router', {
      version: '4.5.0',
      peerDependencies: { vue: '^3.2.0' },
    });

    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
    expect(resolver.resolveModule('vue-router', join(legacy, 'index.js'))).toBe('vue-router3');
    expect(resolver.resolveModule('vue', join(nestedRouter, 'index.js'))).toBeNull();
  });

  it.each([
    'encapsulated',
    'peer-pass-through',
    'incompatible-version',
    'hoisted-undeclared',
    'mixed-host-and-workspace',
  ])(
    'treats workspace-encapsulated peers as satisfied only when owned and compatible: %s',
    async (mode) => {
      const root = project({
        workspaces: ['apps/*', 'packages/*'],
        dependencies: { vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
      });
      const app = join(root, 'apps/host');
      const sharedUi = join(root, 'packages/shared-ui');
      mkdirSync(app, { recursive: true });
      mkdirSync(sharedUi, { recursive: true });
      writeFileSync(
        join(app, 'package.json'),
        JSON.stringify({
          name: 'host',
          version: '1.0.0',
          dependencies: {
            'shared-ui': 'workspace:*',
            ...(mode === 'mixed-host-and-workspace' ? { legacy: '1.0.0' } : {}),
          },
        }),
      );
      writeFileSync(
        join(sharedUi, 'package.json'),
        JSON.stringify({
          name: 'shared-ui',
          version: '1.0.0',
          dependencies: {
            legacy: '1.0.0',
            ...(mode === 'encapsulated' ||
            mode === 'incompatible-version' ||
            mode === 'mixed-host-and-workspace'
              ? { 'element-ui': '^2.15.0' }
              : {}),
          },
          ...(mode === 'peer-pass-through'
            ? { peerDependencies: { 'element-ui': '^2.15.0' } }
            : {}),
        }),
      );
      mkdirSync(join(app, 'node_modules'), { recursive: true });
      symlinkSync(
        sharedUi,
        join(app, 'node_modules/shared-ui'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );

      pkg(root, 'vue', { version: '3.5.0' });
      pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
      const legacyInWorkspace = pkg(sharedUi, 'legacy', {
        peerDependencies: { vue: '^2.0.0', 'element-ui': '^2.15.0' },
      });
      if (mode === 'mixed-host-and-workspace') {
        pkg(app, 'legacy', {
          peerDependencies: { vue: '^2.0.0', 'element-ui': '^2.15.0' },
        });
      }

      if (mode === 'hoisted-undeclared' || mode === 'peer-pass-through') {
        pkg(root, 'element-ui', { version: '2.15.14', peerDependencies: { vue: '^2.0.0' } });
      } else {
        pkg(sharedUi, 'element-ui', {
          version: mode === 'incompatible-version' ? '1.4.0' : '2.15.14',
          peerDependencies: { vue: '^2.0.0' },
        });
      }

      const options = { ...baseOptions(app, ['legacy']), offline: true };
      const resolver = await createResolver(options);
      const diagnostics = resolver
        .getDiagnostics()
        .filter((diagnostic) => diagnostic.code === 'PEER_NOT_DECLARED');
      const missing = resolver.getAnalysisResult()?.missingFirstLevelPeers ?? [];

      if (mode === 'encapsulated') {
        expect(diagnostics).toEqual([]);
        expect(missing).toEqual([]);
        expect(resolver.resolveModule('vue', join(legacyInWorkspace, 'index.js'))).toBe('vue2');
        await expect(createResolver({ ...options, strict: true })).resolves.toBeDefined();
      } else {
        expect(diagnostics).toHaveLength(1);
        expect(diagnostics[0]).toMatchObject({
          code: 'PEER_NOT_DECLARED',
          severity: 'error',
          packageName: 'element-ui',
          requestedBy: mode === 'mixed-host-and-workspace' ? ['legacy'] : ['shared-ui>legacy'],
        });
        expect(missing.map((item) => item.requestedBy)).toEqual(
          mode === 'mixed-host-and-workspace' ? ['legacy'] : ['shared-ui>legacy'],
        );
        await expect(createResolver({ ...options, strict: true })).rejects.toBeInstanceOf(
          ResolutionError,
        );
      }
    },
  );

  it('reuses canonical path cache during initialization and clears it afterwards', async () => {
    const root = project({
      dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
    });
    const legacy = pkg(root, 'legacy', { peerDependencies: { vue: '^2.0.0' } });
    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    const resolver = await createResolver({ ...baseOptions(root), offline: true, strict: true });
    expect(resolver.resolveModule('vue', join(legacy, 'index.js'))).toBe('vue2');
    // Global IO caches must be cleared once initialization completes.
    expect(getCachedRealPath(legacy)).toBeUndefined();

    // Direct analyze({ clearCache: false }) retains canonical paths for caller reuse.
    const analyzer = createDependencyAnalyzer({
      ...baseOptions(root),
      packageManager: 'npm',
      registry: 'https://registry.example.test',
      debug: false,
      aliasPrefix: 'aliased-',
      excludeRedirects: {},
      includeRedirects: {},
      peerOverrides: {},
      offline: true,
    });
    await analyzer.analyze({ clearCache: false });
    expect(getCachedRealPath(legacy)).toBe(legacy);
    clearPackageJsonCache();
    expect(getCachedRealPath(legacy)).toBeUndefined();
  });

  it('rejects a hoisted root peer when an outer workspace declares a different physical instance', async () => {
    const root = project({
      workspaces: ['apps/*', 'packages/*'],
      dependencies: { vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
    });
    const app = join(root, 'apps/host');
    const wsOuter = join(root, 'packages/ws-outer');
    const wsInner = join(root, 'packages/ws-inner');
    mkdirSync(app, { recursive: true });
    mkdirSync(wsOuter, { recursive: true });
    mkdirSync(wsInner, { recursive: true });
    writeFileSync(
      join(app, 'package.json'),
      JSON.stringify({
        name: 'host',
        version: '1.0.0',
        dependencies: { 'ws-outer': 'workspace:*' },
      }),
    );
    writeFileSync(
      join(wsOuter, 'package.json'),
      JSON.stringify({
        name: 'ws-outer',
        version: '1.0.0',
        dependencies: { 'ws-inner': 'workspace:*', 'element-ui': '^1.4.0' },
      }),
    );
    writeFileSync(
      join(wsInner, 'package.json'),
      JSON.stringify({
        name: 'ws-inner',
        version: '1.0.0',
        dependencies: { legacy: '1.0.0' },
      }),
    );
    mkdirSync(join(app, 'node_modules'), { recursive: true });
    symlinkSync(
      wsOuter,
      join(app, 'node_modules/ws-outer'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    mkdirSync(join(wsOuter, 'node_modules'), { recursive: true });
    symlinkSync(
      wsInner,
      join(wsOuter, 'node_modules/ws-inner'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    pkg(root, 'vue', { version: '3.5.0' });
    pkg(root, 'vue2', { name: 'vue', version: '2.7.16' });
    // Unrelated hoisted package at repo root (not declared by host or ws-inner)
    pkg(root, 'element-ui', { version: '2.15.14', peerDependencies: { vue: '^2.0.0' } });
    // ws-outer has its own distinct physical element-ui@1.4.0
    pkg(wsOuter, 'element-ui', { version: '1.4.0', peerDependencies: { vue: '^2.0.0' } });
    pkg(wsInner, 'legacy', { peerDependencies: { vue: '^2.0.0', 'element-ui': '^2.15.0' } });

    const options = { ...baseOptions(app, ['legacy']), offline: true };
    const resolver = await createResolver(options);
    expect(
      resolver.getDiagnostics().filter((diagnostic) => diagnostic.code === 'PEER_NOT_DECLARED'),
    ).toEqual([
      expect.objectContaining({
        code: 'PEER_NOT_DECLARED',
        packageName: 'element-ui',
        requestedBy: ['ws-outer>ws-inner>legacy'],
      }),
    ]);
    expect(resolver.getAnalysisResult()?.missingFirstLevelPeers).toEqual([
      {
        packageName: 'element-ui',
        requiredRange: '^2.15.0',
        requestedBy: 'ws-outer>ws-inner>legacy',
      },
    ]);
    await expect(createResolver({ ...options, strict: true })).rejects.toBeInstanceOf(
      ResolutionError,
    );
  });

  it.each(['owned', 'declared-by-host', 'shadowed'])(
    'checks the actual owner of a hoisted workspace entry: %s',
    async (layout) => {
      const root = project({
        workspaces: ['packages/*'],
        dependencies: {
          ui: 'workspace:*',
          ...(layout === 'declared-by-host' && { legacy: '1.0.0' }),
        },
      });
      const ui = join(root, 'packages/ui');
      mkdirSync(ui, { recursive: true });
      writeFileSync(
        join(ui, 'package.json'),
        JSON.stringify({
          name: 'ui',
          version: '1.0.0',
          dependencies: { legacy: '1.0.0', runtime: '^3' },
        }),
      );
      const legacy = pkg(root, 'legacy', { peerDependencies: { runtime: '^3' } });
      pkg(root, 'runtime', { version: '3.5.0' });
      if (layout === 'shadowed') pkg(ui, 'runtime', { version: '3.5.0' });
      symlinkSync(ui, join(root, 'node_modules/ui'), 'junction');
      const options = { ...baseOptions(root), offline: true, strict: true };

      if (layout === 'owned') {
        const resolver = await createResolver(options);
        expect(resolver.getDiagnostics()).toEqual([]);
        expect(resolver.resolveModule('runtime', join(legacy, 'index.js'))).toBeNull();
      } else {
        await expect(createResolver(options)).rejects.toMatchObject({
          diagnostics: expect.arrayContaining([
            expect.objectContaining({ code: 'PEER_NOT_DECLARED', packageName: 'runtime' }),
          ]),
        });
      }
    },
  );

  it.each(['owned', 'shadowed', 'unrelated'])(
    'resolves workspace peer ownership across cyclic routes in either manifest order: %s',
    async (layout) => {
      const manifest = { name: 'host', workspaces: ['packages/*'] };
      const root = project(manifest);
      const writeWorkspace = (name: string, dependencies: Record<string, string>) => {
        const directory = join(root, 'packages', name);
        mkdirSync(join(directory, 'node_modules'), { recursive: true });
        writeFileSync(
          join(directory, 'package.json'),
          JSON.stringify({ name, version: '1.0.0', dependencies }),
        );
        return directory;
      };
      const left = writeWorkspace('left', { ui: 'workspace:*' });
      const right = writeWorkspace('right', {
        ui: 'workspace:*',
        ...(layout !== 'unrelated' && { runtime: '^3' }),
      });
      const ui = writeWorkspace('ui', { legacy: '1.0.0', left: 'workspace:*' });
      const unrelated = writeWorkspace('unrelated', { runtime: '^3' });
      pkg(root, 'runtime', { version: '3.5.0' });
      pkg(ui, 'legacy', { peerDependencies: { runtime: '^3' } });
      if (layout === 'shadowed') pkg(right, 'runtime', { version: '3.5.0' });
      for (const [directory, name] of [
        [left, 'left'],
        [right, 'right'],
        [unrelated, 'unrelated'],
      ] as const) {
        symlinkSync(directory, join(root, 'node_modules', name), 'junction');
      }
      for (const owner of [left, right])
        symlinkSync(ui, join(owner, 'node_modules/ui'), 'junction');
      symlinkSync(left, join(ui, 'node_modules/left'), 'junction');

      const options = { ...baseOptions(root, ['legacy']), offline: true, strict: true };
      for (const entries of [
        ['left', 'right', 'unrelated'],
        ['right', 'left', 'unrelated'],
      ]) {
        writeFileSync(
          join(root, 'package.json'),
          JSON.stringify({
            ...manifest,
            dependencies: Object.fromEntries(entries.map((name) => [name, 'workspace:*'])),
          }),
        );
        const resolver = createResolver(options);
        if (layout === 'owned') {
          expect((await resolver).getDiagnostics()).toEqual([]);
        } else {
          await expect(resolver).rejects.toMatchObject({
            diagnostics: [
              expect.objectContaining({ code: 'PEER_NOT_DECLARED', packageName: 'runtime' }),
            ],
          });
        }
      }
    },
  );
});
