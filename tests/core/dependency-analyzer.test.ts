import { describe, it, expect, vi, afterEach } from 'vitest';
import { createResolver } from '../../src';
import { DependencyAnalyzer } from '../../src/core/dependency-analyzer';
import { AliasManager } from '../../src/core/alias-manager';
import type { PhysicalPeerRequest } from '../../src/core/planning-types';
import type { ResolvedOptions, PackageJson } from '../../src/types';
import { findBestVersion } from '../../src/utils/semver';
import semver from 'semver';
import { promises as fs, realpathSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

async function writeTestPackage(
  parentDir: string,
  name: string,
  packageJson: Record<string, unknown>,
): Promise<string> {
  const packagePath = join(parentDir, 'node_modules', name);
  await fs.mkdir(packagePath, { recursive: true });
  await fs.writeFile(
    join(packagePath, 'package.json'),
    JSON.stringify({ name, version: '1.0.0', ...packageJson }),
    'utf8',
  );
  return packagePath;
}

const roots: string[] = [];

async function makeRoot(): Promise<string> {
  const root = realpathSync(await fs.mkdtemp(join(tmpdir(), 'deps-physical-analysis-')));
  roots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const physicalOptions: ResolvedOptions = {
  dependencies: ['package-a'],
  projectRoot: '/test/project',
  autoInstall: false,
  offline: true,
  packageManager: 'npm',
  registry: 'https://registry.npmjs.org',
  debug: false,
  aliasPrefix: 'aliased-',
  excludeRedirects: {},
  includeRedirects: {},
};

describe('DependencyAnalyzer', () => {
  it('returns the installed graph projection, including packages without peers', async () => {
    const projectRoot = await makeRoot();
    const manifest = { name: 'host', dependencies: { 'package-a': '^1' } };
    await writeTestPackage(projectRoot, 'package-a', { dependencies: { child: '^1' } });
    await writeTestPackage(projectRoot, 'child', {});
    const result = await new DependencyAnalyzer(
      { ...physicalOptions, projectRoot },
      manifest,
    ).analyze();
    expect(result.analyzedDependencies).toBeInstanceOf(Map);
    expect(result.analyzedDependencies.get('package-a')?.version).toBe('1.0.0');
    expect(result.analyzedDependencies.get('child')?.dependencyPath).toEqual(['package-a']);
    expect(result.peerConflicts).toEqual([]);
    expect(result.missingFirstLevelPeers).toEqual([]);
    expect(result.aliasMappings).toEqual([]);
  });

  it('reports an incompatible visible peer the host has never declared', async () => {
    const projectRoot = await makeRoot();
    const manifest = { name: 'host', dependencies: { 'package-a': '^1' } };
    await writeTestPackage(projectRoot, 'package-a', { peerDependencies: { 'peer-x': '^1.0.0' } });
    await writeTestPackage(projectRoot, 'peer-x', { version: '2.0.0' });
    const result = await new DependencyAnalyzer(
      { ...physicalOptions, projectRoot },
      manifest,
    ).analyze();

    expect(result.peerConflicts).toEqual([
      expect.objectContaining({ packageName: 'peer-x', needsAlias: false }),
    ]);
    expect(result.missingFirstLevelPeers).toEqual([
      { packageName: 'peer-x', requiredRange: '^1.0.0', requestedBy: 'package-a' },
    ]);
    expect(result.aliasMappings).toEqual([]);
  });
});

describe('DependencyAnalyzer workspace declared merging', () => {
  it('should treat dependencies declared in workspace root package.json as declared (no missing peers) when running in a workspace package', async () => {
    const rootDir = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-ws-'));

    try {
      // pnpm workspace 标识文件（workspace-detector 会以此判断 workspaceRoot）
      await fs.writeFile(
        join(rootDir, 'pnpm-workspace.yaml'),
        "packages:\n  - 'packages/*'\n",
        'utf-8',
      );

      // workspace root package.json：声明 peer-x
      await fs.writeFile(
        join(rootDir, 'package.json'),
        JSON.stringify(
          {
            name: 'root',
            version: '1.0.0',
            private: true,
            dependencies: {
              'peer-x': '^2.0.0',
            },
          },
          null,
          2,
        ),
        'utf-8',
      );

      const pkgDir = join(rootDir, 'packages', 'app');
      await fs.mkdir(pkgDir, { recursive: true });

      // 子包 package.json：只声明 package-a（不声明 peer-x）
      const pkgJson: PackageJson = {
        name: 'app',
        version: '1.0.0',
        dependencies: {
          'package-a': '^1.0.0',
        },
      };

      await fs.writeFile(join(pkgDir, 'package.json'), JSON.stringify(pkgJson, null, 2), 'utf-8');

      const options: ResolvedOptions = {
        dependencies: ['package-a'],
        projectRoot: pkgDir,
        autoInstall: true,
        packageManager: 'pnpm',
        registry: 'https://registry.npmjs.org',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };
      await writeTestPackage(rootDir, 'peer-x', { version: '2.0.0' });
      await writeTestPackage(rootDir, 'package-a', { peerDependencies: { 'peer-x': '^2.0.0' } });
      const analyzer = new DependencyAnalyzer(options, pkgJson);

      const result = await analyzer.analyze();

      // peer-x 虽然没在子包声明，但在 workspace root 声明：不应被标记为 missing
      expect(result.missingFirstLevelPeers).toHaveLength(0);

      const peerX = result.peerConflicts.find((c) => c.packageName === 'peer-x');
      expect(peerX).toBeDefined();
      expect(peerX?.needsAlias).toBe(false);
      expect(peerX?.mainProjectVersion).toBe('2.0.0');
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });
});

describe('DependencyAnalyzer optional peer dependencies', () => {
  it('does not remediate optional peers', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-optional-peer-'));
    const firstLevelPackage = 'optional-vue-peer-package';

    try {
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'optional-peer-host',
          version: '1.0.0',
          dependencies: {
            [firstLevelPackage]: '1.0.0',
            vue: '^3.0.0',
          },
        }),
        'utf8',
      );
      await fs.mkdir(join(projectRoot, 'node_modules', firstLevelPackage), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', firstLevelPackage, 'package.json'),
        JSON.stringify({
          name: firstLevelPackage,
          version: '1.0.0',
          peerDependencies: { vue: '^2.7.0' },
          peerDependenciesMeta: { vue: { optional: true } },
        }),
        'utf8',
      );
      await fs.mkdir(join(projectRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: vi.fn().mockResolvedValue({
            name: 'vue',
            versions: { '2.7.16': {} },
            'dist-tags': { latest: '2.7.16' },
          }),
        }),
      );

      const mainPackageJson: PackageJson = {
        name: 'optional-peer-host',
        version: '1.0.0',
        dependencies: {
          [firstLevelPackage]: '1.0.0',
          vue: '^3.0.0',
        },
      };
      const options: ResolvedOptions = {
        dependencies: [firstLevelPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'npm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(options, mainPackageJson).analyze();

      expect(result.aliasMappings).not.toContainEqual(
        expect.objectContaining({ originalName: 'vue' }),
      );
      expect(result.peerConflicts).not.toContainEqual(
        expect.objectContaining({ packageName: 'vue' }),
      );
      expect(result.missingFirstLevelPeers).not.toContainEqual(
        expect.objectContaining({ packageName: 'vue' }),
      );
    } finally {
      vi.unstubAllGlobals();
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });
});

describe('DependencyAnalyzer offline alias reuse', () => {
  it('rejects an undeclared host copy shadowing a workspace alias with the same name and version', async () => {
    const workspace = await makeRoot();
    const projectRoot = join(workspace, 'packages', 'app');
    const aliasPath = await writeTestPackage(workspace, 'vue2', { name: 'vue', version: '2.7.16' });
    const shadow = await writeTestPackage(projectRoot, 'vue2', { name: 'vue', version: '2.7.16' });
    await writeTestPackage(projectRoot, 'legacy', { peerDependencies: { vue: '^2' } });
    await writeTestPackage(projectRoot, 'vue', { version: '3.5.0' });
    await fs.writeFile(
      join(projectRoot, 'package.json'),
      JSON.stringify({ name: 'app', dependencies: { legacy: '1.0.0', vue: '3.5.0' } }),
    );
    await fs.writeFile(
      join(workspace, 'package.json'),
      JSON.stringify({ name: 'workspace', dependencies: { vue2: 'npm:vue@2.7.16' } }),
    );
    await fs.writeFile(join(workspace, 'pnpm-workspace.yaml'), 'packages: [packages/*]\n');
    const options = { projectRoot, dependencies: ['legacy'], offline: true, strict: true };

    await expect(createResolver(options)).rejects.toMatchObject({
      diagnostics: [expect.objectContaining({ code: 'AMBIGUOUS_ALIAS_SCOPE', aliases: ['vue2'] })],
    });

    await fs.rm(shadow, { recursive: true });
    await fs.symlink(aliasPath, shadow, 'junction');
    const resolver = await createResolver(options);
    expect(resolver.getAliasPathMappings()).toEqual([
      { aliasName: 'vue2', originalName: 'vue', path: aliasPath },
    ]);
    expect(resolver.getAnalysisResult()?.aliasMappings[0]?.resolvedVersion).toBe('2.7.16');
    expect(resolver.getTimings().counts).toMatchObject({
      registryRequests: 0,
      packageManagerRuns: 0,
    });
  });

  it('reuses an installed alias without registry access', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-offline-alias-'));
    const firstLevelPackage = 'legacy-vue-package';
    const registryClient = {
      fetchAllVersions: vi.fn().mockRejectedValue(new Error('registry must not be called')),
    };

    try {
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'offline-alias-host',
          version: '1.0.0',
          dependencies: {
            [firstLevelPackage]: '1.0.0',
            vue: '^3.0.0',
            vue2: 'npm:vue@2.7.16',
          },
        }),
        'utf8',
      );

      await fs.mkdir(join(projectRoot, 'node_modules', firstLevelPackage), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', firstLevelPackage, 'package.json'),
        JSON.stringify({
          name: firstLevelPackage,
          version: '1.0.0',
          peerDependencies: { vue: '^2.7.0' },
        }),
        'utf8',
      );

      await fs.mkdir(join(projectRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );

      await fs.mkdir(join(projectRoot, 'node_modules', 'vue2'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue2', 'package.json'),
        JSON.stringify({ name: 'vue', version: '2.7.16' }),
        'utf8',
      );

      // Keep the pre-seam implementation from reaching the network while the
      // test proves that an injected adapter is the only registry dependency.
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network must not be called')));

      const mainPackageJson: PackageJson = {
        name: 'offline-alias-host',
        version: '1.0.0',
        dependencies: {
          [firstLevelPackage]: '1.0.0',
          vue: '^3.0.0',
          vue2: 'npm:vue@2.7.16',
        },
      };
      const options: ResolvedOptions = {
        dependencies: [firstLevelPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'npm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const analyzer = new DependencyAnalyzer(options, mainPackageJson, registryClient);
      const result = await analyzer.analyze();

      expect(registryClient.fetchAllVersions).not.toHaveBeenCalled();
      expect(result.aliasMappings).toContainEqual(
        expect.objectContaining({
          originalName: 'vue',
          aliasName: 'vue2',
          installSpec: '',
          resolvedVersion: '2.7.16',
        }),
      );
    } finally {
      vi.unstubAllGlobals();
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('reuses an installed workspace alias without registry access', async () => {
    const workspaceRoot = await fs.mkdtemp(
      join(tmpdir(), 'deps-conflict-resolver-offline-workspace-alias-'),
    );
    const projectRoot = join(workspaceRoot, 'packages', 'app');
    const firstLevelPackage = 'legacy-vue-package';
    const registryClient = {
      fetchAllVersions: vi.fn().mockRejectedValue(new Error('registry must not be called')),
    };

    try {
      await fs.mkdir(projectRoot, { recursive: true });
      await fs.writeFile(join(workspaceRoot, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
      await fs.writeFile(
        join(workspaceRoot, 'package.json'),
        JSON.stringify({
          name: 'offline-workspace-host',
          version: '1.0.0',
          dependencies: { vue2: 'npm:vue@2.7.16' },
        }),
        'utf8',
      );
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'offline-workspace-app',
          version: '1.0.0',
          dependencies: { [firstLevelPackage]: '1.0.0', vue: '^3.0.0' },
        }),
        'utf8',
      );

      await fs.mkdir(join(workspaceRoot, 'node_modules', firstLevelPackage), { recursive: true });
      await fs.writeFile(
        join(workspaceRoot, 'node_modules', firstLevelPackage, 'package.json'),
        JSON.stringify({
          name: firstLevelPackage,
          version: '1.0.0',
          peerDependencies: { vue: '^2.7.0' },
        }),
        'utf8',
      );
      await fs.mkdir(join(workspaceRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(workspaceRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );
      await fs.mkdir(join(workspaceRoot, 'node_modules', 'vue2'), { recursive: true });
      await fs.writeFile(
        join(workspaceRoot, 'node_modules', 'vue2', 'package.json'),
        JSON.stringify({ name: 'vue', version: '2.7.16' }),
        'utf8',
      );

      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network must not be called')));

      const mainPackageJson: PackageJson = {
        name: 'offline-workspace-app',
        version: '1.0.0',
        dependencies: { [firstLevelPackage]: '1.0.0', vue: '^3.0.0' },
      };
      const options: ResolvedOptions = {
        dependencies: [firstLevelPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'pnpm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(
        options,
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(registryClient.fetchAllVersions).not.toHaveBeenCalled();
      expect(result.aliasMappings).toContainEqual(
        expect.objectContaining({
          originalName: 'vue',
          aliasName: 'vue2',
          installSpec: '',
          resolvedVersion: '2.7.16',
        }),
      );
    } finally {
      vi.unstubAllGlobals();
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  it('does not reuse a declared but uninstalled workspace alias', async () => {
    const workspaceRoot = await fs.mkdtemp(
      join(tmpdir(), 'deps-conflict-resolver-uninstalled-workspace-alias-'),
    );
    const projectRoot = join(workspaceRoot, 'packages', 'app');
    const firstLevelPackage = 'legacy-vue-package';
    const registryClient = {
      fetchAllVersions: vi.fn().mockResolvedValue(['2.7.16']),
    };

    try {
      await fs.mkdir(projectRoot, { recursive: true });
      await fs.writeFile(join(workspaceRoot, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
      await fs.writeFile(
        join(workspaceRoot, 'package.json'),
        JSON.stringify({
          name: 'uninstalled-workspace-host',
          version: '1.0.0',
          dependencies: { vue2: 'npm:vue@^2.7.0' },
        }),
        'utf8',
      );
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'uninstalled-workspace-app',
          version: '1.0.0',
          dependencies: { [firstLevelPackage]: '1.0.0', vue: '^3.0.0' },
        }),
        'utf8',
      );

      await fs.mkdir(join(workspaceRoot, 'node_modules', firstLevelPackage), { recursive: true });
      await fs.writeFile(
        join(workspaceRoot, 'node_modules', firstLevelPackage, 'package.json'),
        JSON.stringify({
          name: firstLevelPackage,
          version: '1.0.0',
          peerDependencies: { vue: '^2.7.0' },
        }),
        'utf8',
      );
      await fs.mkdir(join(workspaceRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(workspaceRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );

      const fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: vi.fn().mockResolvedValue({
          name: 'vue',
          versions: { '2.7.16': {} },
          'dist-tags': { latest: '2.7.16' },
        }),
      });
      vi.stubGlobal('fetch', fetch);

      const mainPackageJson: PackageJson = {
        name: 'uninstalled-workspace-app',
        version: '1.0.0',
        dependencies: { [firstLevelPackage]: '1.0.0', vue: '^3.0.0' },
      };
      const options: ResolvedOptions = {
        dependencies: [firstLevelPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'pnpm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(
        options,
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(registryClient.fetchAllVersions).toHaveBeenCalledTimes(1);
      expect(result.aliasMappings).toContainEqual(
        expect.objectContaining({
          originalName: 'vue',
          installSpec: 'aliased-vue2@npm:vue@2.7.16',
          resolvedVersion: '2.7.16',
        }),
      );
      expect(result.aliasMappings).not.toContainEqual(
        expect.objectContaining({ aliasName: 'vue2', installSpec: '' }),
      );
    } finally {
      vi.unstubAllGlobals();
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  it('keeps installed-alias mappings when registry lookup fails for unresolved requests', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-alias-failure-'));
    const installedRequestPackage = 'legacy-vue-package-installed';
    const unresolvedRequestPackage = 'legacy-vue-package-unresolved';
    const registryClient = {
      fetchAllVersions: vi.fn().mockRejectedValue(new Error('registry unavailable')),
    };

    try {
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'registry-failure-host',
          version: '1.0.0',
          dependencies: {
            [installedRequestPackage]: '1.0.0',
            [unresolvedRequestPackage]: '1.0.0',
            vue: '^3.0.0',
            vue2: 'npm:vue@2.7.16',
          },
        }),
        'utf8',
      );

      for (const [packageName, peerRange] of [
        [installedRequestPackage, '^2.7.0'],
        [unresolvedRequestPackage, '^1.0.0'],
      ] as const) {
        await fs.mkdir(join(projectRoot, 'node_modules', packageName), { recursive: true });
        await fs.writeFile(
          join(projectRoot, 'node_modules', packageName, 'package.json'),
          JSON.stringify({
            name: packageName,
            version: '1.0.0',
            peerDependencies: { vue: peerRange },
          }),
          'utf8',
        );
      }
      await fs.mkdir(join(projectRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );
      await fs.mkdir(join(projectRoot, 'node_modules', 'vue2'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue2', 'package.json'),
        JSON.stringify({ name: 'vue', version: '2.7.16' }),
        'utf8',
      );

      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network must not be called')));

      const mainPackageJson: PackageJson = {
        name: 'registry-failure-host',
        version: '1.0.0',
        dependencies: {
          [installedRequestPackage]: '1.0.0',
          [unresolvedRequestPackage]: '1.0.0',
          vue: '^3.0.0',
          vue2: 'npm:vue@2.7.16',
        },
      };
      const options: ResolvedOptions = {
        dependencies: [installedRequestPackage, unresolvedRequestPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'npm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(
        options,
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(registryClient.fetchAllVersions).toHaveBeenCalledTimes(1);
      expect(result.aliasMappings).toContainEqual(
        expect.objectContaining({
          aliasName: 'vue2',
          installSpec: '',
          resolvedVersion: '2.7.16',
          usedBy: [installedRequestPackage],
        }),
      );
      expect(result.aliasMappings).not.toContainEqual(
        expect.objectContaining({ usedBy: [unresolvedRequestPackage] }),
      );
      expect(
        result.aliasMappings.every((mapping) => !mapping.resolvedVersion.startsWith('^')),
      ).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('rejects same-named aliases when local and workspace paths differ', async () => {
    const workspaceRoot = await fs.mkdtemp(
      join(tmpdir(), 'deps-conflict-resolver-shadowed-alias-'),
    );
    const projectRoot = join(workspaceRoot, 'packages', 'app');
    const vueTwoConsumer = 'legacy-vue-two-consumer';
    const vueOneConsumer = 'legacy-vue-one-consumer';
    const localAliasPath = join(projectRoot, 'node_modules', 'vue2');
    const workspaceAliasPath = join(workspaceRoot, 'node_modules', 'vue2');
    const registryClient = {
      fetchAllVersions: vi.fn().mockRejectedValue(new Error('registry must not be called')),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await fs.mkdir(projectRoot, { recursive: true });
      await fs.writeFile(join(workspaceRoot, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
      await fs.writeFile(
        join(workspaceRoot, 'package.json'),
        JSON.stringify({
          name: 'shadowed-alias-workspace',
          version: '1.0.0',
          dependencies: { vue2: 'npm:vue@^1.0.0' },
        }),
        'utf8',
      );
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'shadowed-alias-app',
          version: '1.0.0',
          dependencies: {
            [vueTwoConsumer]: '1.0.0',
            [vueOneConsumer]: '1.0.0',
            vue: '^3.0.0',
            vue2: 'npm:vue@^2.7.0',
          },
        }),
        'utf8',
      );

      for (const [packageName, peerRange] of [
        [vueTwoConsumer, '^2.7.0'],
        [vueOneConsumer, '^1.0.0'],
      ] as const) {
        await fs.mkdir(join(projectRoot, 'node_modules', packageName), { recursive: true });
        await fs.writeFile(
          join(projectRoot, 'node_modules', packageName, 'package.json'),
          JSON.stringify({
            name: packageName,
            version: '1.0.0',
            peerDependencies: { vue: peerRange },
          }),
          'utf8',
        );
      }

      await fs.mkdir(join(projectRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );
      await fs.mkdir(localAliasPath, { recursive: true });
      await fs.writeFile(
        join(localAliasPath, 'package.json'),
        JSON.stringify({ name: 'vue', version: '2.7.16' }),
        'utf8',
      );
      await fs.mkdir(workspaceAliasPath, { recursive: true });
      await fs.writeFile(
        join(workspaceAliasPath, 'package.json'),
        JSON.stringify({ name: 'vue', version: '1.5.0' }),
        'utf8',
      );

      const mainPackageJson: PackageJson = {
        name: 'shadowed-alias-app',
        version: '1.0.0',
        dependencies: {
          [vueTwoConsumer]: '1.0.0',
          [vueOneConsumer]: '1.0.0',
          vue: '^3.0.0',
          vue2: 'npm:vue@^2.7.0',
        },
      };
      const options: ResolvedOptions = {
        dependencies: [vueTwoConsumer, vueOneConsumer],
        projectRoot,
        autoInstall: true,
        packageManager: 'pnpm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(
        options,
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(registryClient.fetchAllVersions).not.toHaveBeenCalled();
      expect(result.aliasMappings).toEqual([]);
      expect(
        warn.mock.calls
          .flat()
          .some((arg) => typeof arg === 'string' && arg.includes('AMBIGUOUS_ALIAS_SCOPE')),
      ).toBe(true);

      const aliasManager = new AliasManager(options);
      aliasManager.initFromMappings(result.aliasMappings);
      expect(
        aliasManager.resolveModule({
          request: 'vue',
          importer: join(projectRoot, 'node_modules', vueTwoConsumer, 'index.js'),
        }),
      ).toBeNull();
      expect(
        aliasManager.resolveModule({
          request: 'vue',
          importer: join(projectRoot, 'node_modules', vueOneConsumer, 'index.js'),
        }),
      ).toBeNull();
      expect(aliasManager.getAliasPathMappings()).toEqual([]);
    } finally {
      warn.mockRestore();
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  it('rejects same-named aliases when only one installed path satisfies the range', async () => {
    const workspaceRoot = await fs.mkdtemp(
      join(tmpdir(), 'deps-conflict-resolver-filtered-shadowed-alias-'),
    );
    const projectRoot = join(workspaceRoot, 'packages', 'app');
    const consumerPackage = 'legacy-vue-two-consumer';
    const localAliasPath = join(projectRoot, 'node_modules', 'vue2');
    const workspaceAliasPath = join(workspaceRoot, 'node_modules', 'vue2');
    const registryClient = {
      fetchAllVersions: vi.fn().mockRejectedValue(new Error('registry must not be called')),
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await fs.mkdir(projectRoot, { recursive: true });
      await fs.writeFile(join(workspaceRoot, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
      await fs.writeFile(
        join(workspaceRoot, 'package.json'),
        JSON.stringify({
          name: 'filtered-shadowed-alias-workspace',
          version: '1.0.0',
          dependencies: { vue2: 'npm:vue@^2.7.0' },
        }),
        'utf8',
      );
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'filtered-shadowed-alias-app',
          version: '1.0.0',
          dependencies: {
            [consumerPackage]: '1.0.0',
            vue: '^3.0.0',
            vue2: 'npm:vue@^1.0.0',
          },
        }),
        'utf8',
      );

      await fs.mkdir(join(projectRoot, 'node_modules', consumerPackage), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', consumerPackage, 'package.json'),
        JSON.stringify({
          name: consumerPackage,
          version: '1.0.0',
          peerDependencies: { vue: '^2.7.0' },
        }),
        'utf8',
      );
      await fs.mkdir(join(projectRoot, 'node_modules', 'vue'), { recursive: true });
      await fs.writeFile(
        join(projectRoot, 'node_modules', 'vue', 'package.json'),
        JSON.stringify({ name: 'vue', version: '3.5.0' }),
        'utf8',
      );
      await fs.mkdir(localAliasPath, { recursive: true });
      await fs.writeFile(
        join(localAliasPath, 'package.json'),
        JSON.stringify({ name: 'vue', version: '1.5.0' }),
        'utf8',
      );
      await fs.mkdir(workspaceAliasPath, { recursive: true });
      await fs.writeFile(
        join(workspaceAliasPath, 'package.json'),
        JSON.stringify({ name: 'vue', version: '2.7.16' }),
        'utf8',
      );

      const mainPackageJson: PackageJson = {
        name: 'filtered-shadowed-alias-app',
        version: '1.0.0',
        dependencies: {
          [consumerPackage]: '1.0.0',
          vue: '^3.0.0',
          vue2: 'npm:vue@^1.0.0',
        },
      };
      const options: ResolvedOptions = {
        dependencies: [consumerPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'pnpm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(
        options,
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(registryClient.fetchAllVersions).not.toHaveBeenCalled();
      expect(result.aliasMappings).toEqual([]);
      expect(
        warn.mock.calls
          .flat()
          .some((arg) => typeof arg === 'string' && arg.includes('AMBIGUOUS_ALIAS_SCOPE')),
      ).toBe(true);

      const aliasManager = new AliasManager(options);
      aliasManager.initFromMappings(result.aliasMappings);
      expect(
        aliasManager.resolveModule({
          request: 'vue',
          importer: join(projectRoot, 'node_modules', consumerPackage, 'index.js'),
        }),
      ).toBeNull();
      expect(aliasManager.getAliasPathMappings()).toEqual([]);
    } finally {
      warn.mockRestore();
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });
});

function rangeRequest(name: string, requiredRange: string): PhysicalPeerRequest {
  return {
    path: [name],
    packagePath: join('/test/project/node_modules', name),
    requiredRange,
  };
}

const groupRanges = (requests: PhysicalPeerRequest[], availableVersions: string[]) => {
  const analyzer = new DependencyAnalyzer(
    {
      dependencies: [],
      projectRoot: '/test/project',
      autoInstall: true,
      packageManager: 'npm',
      registry: 'https://registry.example.test',
      debug: false,
      aliasPrefix: 'aliased-',
      excludeRedirects: {},
      includeRedirects: {},
    },
    { name: 'semver-grouping-host', version: '1.0.0' },
  );

  return (
    analyzer as unknown as {
      groupRangesByCompatibility: (
        requests: PhysicalPeerRequest[],
        availableVersions: string[],
      ) => PhysicalPeerRequest[][];
    }
  ).groupRangesByCompatibility(requests, availableVersions);
};

function reference(requests: PhysicalPeerRequest[], versions: string[]): PhysicalPeerRequest[][] {
  const groups: PhysicalPeerRequest[][] = [];
  const ordered = requests
    .map((request, index) => ({
      request,
      index,
      count: versions.filter((version) =>
        semver.satisfies(version, request.requiredRange, { includePrerelease: false }),
      ).length,
    }))
    .sort((a, b) => a.count - b.count || a.index - b.index);
  for (const { request } of ordered) {
    const target = groups.find(
      (group) =>
        findBestVersion(
          versions,
          [...group, request].map((entry) => entry.requiredRange),
        ) !== null,
    );
    if (target) target.push(request);
    else if (findBestVersion(versions, [request.requiredRange]) !== null) groups.push([request]);
  }
  return groups;
}

describe('DependencyAnalyzer semver grouping', () => {
  it('evaluates a repeated range only once for the current version set', () => {
    const requests = Array.from({ length: 20 }, (_, index) =>
      rangeRequest('consumer-' + index, '^2'),
    );
    const versions = Array.from({ length: 60 }, (_, index) => '2.0.' + index);
    const matches = vi.spyOn(semver, 'satisfies');
    try {
      expect(groupRanges(requests, versions)).toEqual([requests]);
      expect(matches).toHaveBeenCalledTimes(versions.length);
    } finally {
      matches.mockRestore();
    }
  });

  it('preserves reference grouping order across duplicate, invalid and prerelease inputs', () => {
    const ranges = [
      '',
      '*',
      '^1',
      '^2',
      '^3',
      '>=1 <3',
      '>=2 <=3.1.0',
      '1.0.0 || 2.0.0',
      '2.0.0 || 3.0.0',
      '1.0.0 || 3.0.0',
      '^9',
      'invalid',
      '^2.0.0-beta.1',
      '=2.0.0-beta.1',
      '1 - 2',
      '2.x',
    ];
    const versions = [
      '1.0.0',
      '1.0.0',
      '1.1.0',
      '2.0.0',
      '2.1.0',
      '2.0.0-beta.1',
      '2.0.0-beta.2',
      '3.0.0',
      '3.1.0',
      '4.0.0',
      'invalid',
    ];
    let state = 251114;
    const rand = (max: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state % max;
    };
    for (let index = 0; index < 500; index++) {
      const available = versions.filter(() => rand(3) > 0);
      const requests = Array.from({ length: rand(12) }, (_, i) =>
        rangeRequest('consumer-' + i, ranges[rand(ranges.length)]!),
      );
      expect(groupRanges(requests, available)).toEqual(reference(requests, available));
    }
  });

  it('does not create a group for a range with no available version', () => {
    const requests = [rangeRequest('consumer', '^2.0.0')];

    expect(groupRanges(requests, ['1.0.0'])).toEqual([]);
  });

  it('does not create a group for an invalid range', () => {
    const requests = [rangeRequest('consumer', 'invalid-range')];

    expect(groupRanges(requests, ['1.0.0'])).toEqual([]);
  });

  it('does not create groups when there are no available versions', () => {
    const requests = [rangeRequest('consumer', '^1.0.0')];

    expect(groupRanges(requests, [])).toEqual([]);
  });

  it('excludes prereleases unless the range explicitly includes prereleases', () => {
    const requests = [
      rangeRequest('stable-range', '^2.0.0'),
      rangeRequest('prerelease-range', '^2.0.0-0'),
    ];

    expect(groupRanges(requests, ['2.0.0-beta.1'])).toEqual([[requests[1]]]);
  });

  it('partitions pairwise-only semver intersections into satisfiable mappings', async () => {
    const availableVersions = ['1.5.0', '2.5.0', '3.5.0'];
    const requests = [
      { name: 'consumer-one', range: '1.x || 2.x' },
      { name: 'consumer-two', range: '2.x || 3.x' },
      { name: 'consumer-three', range: '1.x || 3.x' },
    ] as const;
    const rangesByRequester = new Map<string, string>(
      requests.map(({ name, range }) => [name, range]),
    );
    const registryClient = {
      fetchAllVersions: vi.fn().mockResolvedValue(availableVersions),
    };
    const projectRoot = await makeRoot();
    const options: ResolvedOptions = {
      ...physicalOptions,
      dependencies: requests.map(({ name }) => name),
      projectRoot,
      offline: false,
      autoInstall: true,
    };
    const analyzer = new DependencyAnalyzer(
      options,
      {
        name: 'semver-grouping-host',
        version: '1.0.0',
        dependencies: { vue: '^4.0.0' },
      },
      registryClient,
    );
    await writeTestPackage(projectRoot, 'vue', { version: '4.0.0' });
    for (const { name, range } of requests) {
      await writeTestPackage(projectRoot, name, { peerDependencies: { vue: range } });
    }

    const result = await analyzer.analyze();

    expect(result.aliasMappings.length).toBeGreaterThanOrEqual(2);
    const usedBy = result.aliasMappings.flatMap((mapping) => mapping.usedBy);
    expect(usedBy).toHaveLength(requests.length);
    expect(new Set(usedBy).size).toBe(requests.length);
    expect([...usedBy].sort()).toEqual(requests.map(({ name }) => name).sort());

    for (const mapping of result.aliasMappings) {
      const ranges = mapping.usedBy.map((requester) => rangesByRequester.get(requester)!);
      const bestVersion = findBestVersion(availableVersions, ranges);
      expect(bestVersion).not.toBeNull();
      expect(mapping.resolvedVersion).toBe(bestVersion);
    }
  });
});

describe('DependencyAnalyzer Edge Cases', () => {
  it('should handle empty dependencies list', async () => {
    const mockOptions: ResolvedOptions = {
      dependencies: [],
      projectRoot: '/test/project',
      autoInstall: true,
      packageManager: 'npm',
      registry: 'https://registry.npmjs.org',
      debug: false,
      aliasPrefix: 'aliased-',
      excludeRedirects: {},
      includeRedirects: {},
    };

    const analyzer = new DependencyAnalyzer(mockOptions, { name: 'test', version: '1.0.0' });

    const result = await analyzer.analyze();

    expect(result.analyzedDependencies.size).toBe(0);
    expect(result.peerConflicts).toHaveLength(0);
    expect(result.aliasMappings).toHaveLength(0);
  });
});

describe('DependencyAnalyzer path-aware redirect scopes', () => {
  it('uses the root-visible instance for name-keyed analyzedDependencies', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-root-visible-'));

    try {
      const rootConsumerPath = await writeTestPackage(projectRoot, 'root-consumer', {
        dependencies: { shared: '1.0.0' },
      });
      await writeTestPackage(rootConsumerPath, 'shared', { version: '1.1.0' });
      const rootSharedPath = await writeTestPackage(projectRoot, 'shared', { version: '2.1.0' });
      const mainPackageJson: PackageJson = {
        name: 'root-visible-host',
        version: '1.0.0',
        dependencies: {
          'root-consumer': '1.0.0',
          shared: '2.1.0',
        },
      };
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify(mainPackageJson),
        'utf8',
      );

      const result = await new DependencyAnalyzer(
        {
          dependencies: ['root-consumer', 'shared'],
          projectRoot,
          autoInstall: true,
          packageManager: 'npm',
          registry: 'https://registry.example.test',
          debug: false,
          aliasPrefix: 'aliased-',
          excludeRedirects: {},
          includeRedirects: {},
        },
        mainPackageJson,
        { fetchAllVersions: vi.fn() },
      ).analyze();

      expect(result.analyzedDependencies.get('shared')).toMatchObject({
        version: '2.1.0',
        dependencyPath: [],
      });
      expect(result.analyzedDependencies.get('shared')).toBeDefined();
      expect(realpathSync(rootSharedPath)).not.toBe(
        realpathSync(join(rootConsumerPath, 'node_modules', 'shared')),
      );
    } finally {
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('does not treat a nested-only configured package as a first-level peer requester', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-nested-only-'));
    const registryClient = { fetchAllVersions: vi.fn().mockResolvedValue(['2.7.16']) };

    try {
      const hostPath = await writeTestPackage(projectRoot, 'host-consumer', {
        dependencies: { 'nested-only': '1.0.0' },
      });
      await writeTestPackage(hostPath, 'nested-only', {
        version: '1.0.0',
        peerDependencies: { vue: '^2.0.0' },
      });
      await writeTestPackage(projectRoot, 'vue', { version: '3.5.0' });

      const mainPackageJson: PackageJson = {
        name: 'nested-only-host',
        version: '1.0.0',
        dependencies: {
          'host-consumer': '1.0.0',
          vue: '^3.0.0',
        },
      };
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify(mainPackageJson),
        'utf8',
      );

      const result = await new DependencyAnalyzer(
        {
          dependencies: ['host-consumer', 'nested-only'],
          projectRoot,
          autoInstall: true,
          packageManager: 'npm',
          registry: 'https://registry.example.test',
          debug: false,
          aliasPrefix: 'aliased-',
          excludeRedirects: {},
          includeRedirects: {},
        },
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(result.peerConflicts).toEqual([]);
      expect(result.aliasMappings).toEqual([]);
      expect(registryClient.fetchAllVersions).not.toHaveBeenCalled();
    } finally {
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('keeps same-named nested packages in their own alias scopes', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-path-scope-'));
    const registryClient = {
      fetchAllVersions: vi.fn().mockResolvedValue(['2.7.16', '3.5.0']),
    };

    try {
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'path-scope-host',
          version: '1.0.0',
          dependencies: {
            'legacy-widget': '1.0.0',
            'modern-widget': '1.0.0',
            vue: '^4.0.0',
          },
        }),
        'utf8',
      );
      const legacyPath = await writeTestPackage(projectRoot, 'legacy-widget', {
        peerDependencies: { vue: '^2.0.0' },
        dependencies: { 'shared-core': '1.0.0' },
      });
      const modernPath = await writeTestPackage(projectRoot, 'modern-widget', {
        peerDependencies: { vue: '^3.0.0' },
        dependencies: { 'shared-core': '2.0.0' },
      });
      const legacyCorePath = await writeTestPackage(legacyPath, 'shared-core', {
        version: '1.0.0',
        dependencies: { 'legacy-leaf': '1.0.0' },
      });
      const modernCorePath = await writeTestPackage(modernPath, 'shared-core', {
        version: '2.0.0',
        dependencies: { 'modern-leaf': '1.0.0' },
      });
      const legacyLeafPath = await writeTestPackage(legacyCorePath, 'legacy-leaf', {
        version: '1.0.0',
      });
      const modernLeafPath = await writeTestPackage(modernCorePath, 'modern-leaf', {
        version: '1.0.0',
      });
      await writeTestPackage(projectRoot, 'vue', { version: '4.0.0' });

      const options: ResolvedOptions = {
        dependencies: ['legacy-widget', 'modern-widget'],
        projectRoot,
        autoInstall: true,
        packageManager: 'npm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };
      const result = await new DependencyAnalyzer(
        options,
        {
          name: 'path-scope-host',
          version: '1.0.0',
          dependencies: {
            'legacy-widget': '1.0.0',
            'modern-widget': '1.0.0',
            vue: '^4.0.0',
          },
        },
        registryClient,
      ).analyze();

      expect(result.aliasMappings).toHaveLength(2);
      const pathsByVersion = new Map(
        result.aliasMappings.map(({ resolvedVersion, importerPaths }) => [
          resolvedVersion,
          new Set(importerPaths),
        ]),
      );
      expect(pathsByVersion).toEqual(
        new Map([
          [
            '2.7.16',
            new Set([legacyPath, legacyCorePath, legacyLeafPath].map((path) => realpathSync(path))),
          ],
          [
            '3.5.0',
            new Set([modernPath, modernCorePath, modernLeafPath].map((path) => realpathSync(path))),
          ],
        ]),
      );
    } finally {
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });

  it('closes peer links between generated aliases without redirecting host imports', async () => {
    const projectRoot = await fs.mkdtemp(join(tmpdir(), 'deps-conflict-resolver-alias-closure-'));
    const registryClient = {
      fetchAllVersions: vi
        .fn()
        .mockImplementation((packageName: string) =>
          Promise.resolve(packageName === 'vue' ? ['2.7.16'] : ['3.6.0']),
        ),
      fetchPackageManifest: vi.fn(
        async (packageName: string, version: string): Promise<PackageJson> => ({
          name: packageName,
          version,
          peerDependencies: packageName === 'vue' ? { 'vue-router': '^3.0.0' } : { vue: '^2.0.0' },
        }),
      ),
    };

    try {
      await writeTestPackage(projectRoot, 'legacy-consumer', {
        peerDependencies: { vue: '^2.0.0', 'vue-router': '^3.0.0' },
      });
      await writeTestPackage(projectRoot, 'vue', {
        version: '4.0.0',
        peerDependencies: { 'vue-router': '^3.0.0' },
      });
      await writeTestPackage(projectRoot, 'vue-router', {
        version: '5.0.0',
        peerDependencies: { vue: '^2.0.0' },
      });
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify({
          name: 'alias-closure-host',
          version: '1.0.0',
          dependencies: {
            'legacy-consumer': '1.0.0',
            vue: '^4.0.0',
            'vue-router': '^5.0.0',
          },
        }),
        'utf8',
      );

      const options: ResolvedOptions = {
        dependencies: ['legacy-consumer'],
        projectRoot,
        autoInstall: true,
        packageManager: 'npm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };
      const result = await new DependencyAnalyzer(
        options,
        {
          name: 'alias-closure-host',
          version: '1.0.0',
          dependencies: {
            'legacy-consumer': '1.0.0',
            vue: '^4.0.0',
            'vue-router': '^5.0.0',
          },
        },
        registryClient,
      ).analyze();

      const vueMapping = result.aliasMappings.find((mapping) => mapping.originalName === 'vue');
      const routerMapping = result.aliasMappings.find(
        (mapping) => mapping.originalName === 'vue-router',
      );
      const normalizedProjectRoot = realpathSync(projectRoot);
      expect(vueMapping?.importerPaths).toContain(
        join(normalizedProjectRoot, 'node_modules', routerMapping?.aliasName ?? ''),
      );
      expect(routerMapping?.importerPaths).toContain(
        join(normalizedProjectRoot, 'node_modules', vueMapping?.aliasName ?? ''),
      );

      const manager = new AliasManager(options);
      manager.initFromMappings(result.aliasMappings);
      expect(
        manager.resolveModule({
          request: 'vue',
          importer: join(projectRoot, 'node_modules', routerMapping?.aliasName ?? '', 'index.js'),
        }),
      ).toBe(vueMapping?.aliasName);
      expect(
        manager.resolveModule({
          request: 'vue',
          importer: join(projectRoot, 'src', 'index.js'),
        }),
      ).toBeNull();
    } finally {
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  });
});

describe('DependencyAnalyzer alias ownership', () => {
  it.each([
    ['vue', 'v2.6.14', 'aliased-vue2'],
    ['vue', '2.6.13', 'aliased-vue-2-6-14'],
    ['other-package', '2.6.14', 'aliased-vue-2-6-14'],
  ])('plans an alias when the generated name contains %s@%s', async (name, version, aliasName) => {
    const projectRoot = await makeRoot();
    const manifest = { name: 'app', dependencies: { legacy: '1.0.0', vue: '3.0.0' } };
    await writeTestPackage(projectRoot, 'vue', { version: '3.0.0' });
    await writeTestPackage(projectRoot, 'legacy', { peerDependencies: { vue: '^2.6.0' } });
    await writeTestPackage(projectRoot, 'aliased-vue2', { name, version });
    await fs.writeFile(join(projectRoot, 'package.json'), JSON.stringify(manifest));

    const result = await new DependencyAnalyzer(
      { ...physicalOptions, dependencies: ['legacy'], projectRoot, offline: false },
      manifest,
      { fetchAllVersions: async () => ['2.6.14'] },
    ).analyze();

    expect(result.aliasMappings).toEqual([
      expect.objectContaining({
        aliasName,
        installSpec: `${aliasName}@npm:vue@2.6.14`,
      }),
    ]);
  });

  it('skips occupied host and workspace slots and a reserved catalog alias', async () => {
    const workspaceRoot = await makeRoot();
    const projectRoot = join(workspaceRoot, 'packages', 'app');
    const manifest = { name: 'app', dependencies: { legacy: '1.0.0', vue: '3.0.0' } };
    await writeTestPackage(projectRoot, 'vue', { version: '3.0.0' });
    await writeTestPackage(projectRoot, 'legacy', { peerDependencies: { vue: '^2.6.0' } });
    await fs.writeFile(join(projectRoot, 'package.json'), JSON.stringify(manifest));
    await fs.writeFile(join(workspaceRoot, 'package.json'), JSON.stringify({ name: 'workspace' }));
    await fs.writeFile(
      join(workspaceRoot, 'pnpm-workspace.yaml'),
      'packages: [packages/*]\ncatalogs:\n  renderer:\n    aliased-vue2-2: npm:other@1.0.0\n',
    );
    const occupied = join(projectRoot, 'node_modules', 'aliased-vue2');
    const dangling = join(workspaceRoot, 'node_modules', 'aliased-vue-2-6-14');
    const absent = join(workspaceRoot, 'missing-runtime');
    await fs.mkdir(occupied);
    await fs.mkdir(join(workspaceRoot, 'node_modules'));
    await fs.symlink(absent, dangling, 'junction');

    const result = await new DependencyAnalyzer(
      { ...physicalOptions, dependencies: ['legacy'], projectRoot, offline: false },
      manifest,
      { fetchAllVersions: async () => ['2.6.14'] },
    ).analyze();

    expect(result.aliasMappings).toEqual([
      expect.objectContaining({
        aliasName: 'aliased-vue2-3',
        installSpec: 'aliased-vue2-3@npm:vue@2.6.14',
      }),
    ]);
    expect(await fs.readdir(occupied)).toEqual([]);
    expect(await fs.readlink(dangling)).toBe(absent);
  });

  it('reserves project and workspace dependency keys before generating aliases', async () => {
    const workspaceRoot = await fs.mkdtemp(
      join(tmpdir(), 'deps-conflict-resolver-alias-ownership-'),
    );
    const projectRoot = join(workspaceRoot, 'packages', 'app');
    const consumerPackage = 'legacy-vue-consumer';
    const registryClient = {
      fetchAllVersions: vi.fn().mockResolvedValue(['2.7.16']),
    };

    try {
      await fs.mkdir(projectRoot, { recursive: true });
      await fs.writeFile(join(workspaceRoot, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
      await fs.writeFile(
        join(workspaceRoot, 'package.json'),
        JSON.stringify({
          name: 'alias-ownership-workspace',
          version: '1.0.0',
          dependencies: { 'aliased-vue2': '1.0.0' },
          devDependencies: { 'aliased-vue-2-7-16': '1.0.0' },
        }),
        'utf8',
      );
      const mainPackageJson: PackageJson = {
        name: 'alias-ownership-app',
        version: '1.0.0',
        dependencies: {
          [consumerPackage]: '1.0.0',
          vue: '^3.0.0',
        },
      };
      await fs.writeFile(
        join(projectRoot, 'package.json'),
        JSON.stringify(mainPackageJson),
        'utf8',
      );

      await writeTestPackage(workspaceRoot, 'aliased-vue2', { version: '1.0.0' });
      await writeTestPackage(workspaceRoot, consumerPackage, {
        peerDependencies: { vue: '^2.7.0' },
      });
      await writeTestPackage(workspaceRoot, 'vue', { version: '3.5.0' });

      const options: ResolvedOptions = {
        dependencies: [consumerPackage],
        projectRoot,
        autoInstall: true,
        packageManager: 'pnpm',
        registry: 'https://registry.example.test',
        debug: false,
        aliasPrefix: 'aliased-',
        excludeRedirects: {},
        includeRedirects: {},
      };

      const result = await new DependencyAnalyzer(
        options,
        mainPackageJson,
        registryClient,
      ).analyze();

      expect(result.aliasMappings).toContainEqual(
        expect.objectContaining({
          originalName: 'vue',
          aliasName: 'aliased-vue2-2',
          installSpec: 'aliased-vue2-2@npm:vue@2.7.16',
        }),
      );
      expect(result.aliasMappings).not.toContainEqual(
        expect.objectContaining({ aliasName: 'aliased-vue2' }),
      );
      expect(result.aliasMappings).not.toContainEqual(
        expect.objectContaining({ aliasName: 'aliased-vue-2-7-16' }),
      );
      expect(
        JSON.parse(
          await fs.readFile(join(workspaceRoot, 'node_modules/aliased-vue2/package.json'), 'utf8'),
        ),
      ).toEqual(expect.objectContaining({ name: 'aliased-vue2', version: '1.0.0' }));
    } finally {
      await fs.rm(workspaceRoot, { recursive: true, force: true });
    }
  });
});

describe('DependencyAnalyzer installed alias selection', () => {
  it.each([
    ['host', 'vue', 'vue2'],
    ['host', 'vue', 'aliased-vue2'],
    ['host', '@scope/runtime', 'aliased-scope-runtime2'],
    ['workspace', 'vue', 'workspace-vue2'],
    ['default catalog', 'vue', 'catalog-vue2'],
    ['named catalog', 'vue', 'catalog-vue2'],
  ] as const)(
    'verifies the %s declaration of %s as %s in analysis and offline preparation',
    async (source, packageName, aliasName) => {
      const root = await makeRoot();
      const projectRoot = source === 'host' ? root : join(root, 'packages', 'app');
      const aliasSpec = 'npm:' + packageName + '@2.6.14';
      const hostAlias =
        source === 'host' ? aliasSpec : source === 'default catalog' ? 'catalog:' : undefined;
      const workspaceAlias = source === 'workspace' ? aliasSpec : 'catalog:legacy';
      const manifest = {
        name: 'app',
        dependencies: {
          legacy: '1.0.0',
          [packageName]: '3.5.0',
          ...(hostAlias && { [aliasName]: hostAlias }),
        },
      };
      const importer = await writeTestPackage(projectRoot, 'legacy', {
        peerDependencies: { [packageName]: '^2.6.0' },
      });
      await writeTestPackage(projectRoot, packageName, { version: '3.5.0' });
      await fs.writeFile(join(projectRoot, 'package.json'), JSON.stringify(manifest));

      if (source !== 'host') {
        await fs.writeFile(
          join(root, 'package.json'),
          JSON.stringify({
            name: 'workspace',
            ...(!hostAlias && { optionalDependencies: { [aliasName]: workspaceAlias } }),
          }),
        );
        const catalog =
          source === 'default catalog'
            ? 'catalog:\n  ' + aliasName + ': ' + aliasSpec + '\n'
            : source === 'named catalog'
              ? 'catalogs:\n  legacy:\n    ' + aliasName + ': ' + aliasSpec + '\n'
              : '';
        await fs.writeFile(join(root, 'pnpm-workspace.yaml'), 'packages: [packages/*]\n' + catalog);
      }
      const provider = hostAlias ? projectRoot : root;
      const aliasPath = await writeTestPackage(provider, aliasName, {
        name: packageName,
        version: '2.6.14',
      });
      const options = { ...physicalOptions, dependencies: ['legacy'], projectRoot };
      const result = await new DependencyAnalyzer(options, manifest).analyze();

      expect(result.aliasMappings).toEqual([
        expect.objectContaining({
          originalName: packageName,
          aliasName,
          installSpec: '',
          resolvedVersion: '2.6.14',
          importerPaths: [importer],
        }),
      ]);
      const resolver = await createResolver({ ...options, strict: true, autoInstall: true });
      expect(resolver.getAliasPathMappings()).toEqual([
        { aliasName, originalName: packageName, path: aliasPath },
      ]);
      expect(resolver.getTimings().counts).toMatchObject({
        registryRequests: 0,
        packageManagerRuns: 0,
      });

      await writeTestPackage(provider, aliasName, { name: 'unrelated', version: '2.6.14' });
      await expect(createResolver({ ...options, strict: true })).rejects.toMatchObject({
        diagnostics: [expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING', packageName })],
      });
    },
  );

  it.each([
    ['missing alias', undefined, false],
    ['undeclared alias', '2.6.14', false],
    ['incompatible alias', '3.0.0', true],
  ] as const)('reports a %s through offline analysis', async (_label, version, declared) => {
    const projectRoot = await makeRoot();
    const manifest = {
      name: 'app',
      dependencies: {
        legacy: '1.0.0',
        vue: '3.5.0',
        ...(declared && { 'aliased-vue2': 'npm:vue@3.0.0' }),
      },
    };
    await writeTestPackage(projectRoot, 'legacy', { peerDependencies: { vue: '^2.6.0' } });
    await writeTestPackage(projectRoot, 'vue', { version: '3.5.0' });
    if (version) await writeTestPackage(projectRoot, 'aliased-vue2', { name: 'vue', version });
    await fs.writeFile(join(projectRoot, 'package.json'), JSON.stringify(manifest));

    const result = await new DependencyAnalyzer(
      { ...physicalOptions, projectRoot, dependencies: ['legacy'] },
      manifest,
    ).analyze();
    expect(result.aliasMappings).toEqual([]);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING', packageName: 'vue' }),
    );
  });

  it.each(['2.6.14', '2.6.5'] as const)(
    'checks the installed version %s against every range for one physical importer',
    async (version) => {
      const projectRoot = await makeRoot();
      const manifest = {
        name: 'app',
        dependencies: {
          'legacy-a': 'npm:legacy@1.0.0',
          'legacy-b': 'npm:legacy@1.0.0',
          vue: '3.5.0',
          vue2: 'npm:vue@' + version,
        },
      };
      const importer = await writeTestPackage(projectRoot, 'legacy', {
        peerDependencies: { vue: '^2.6.0' },
      });
      for (const alias of ['legacy-a', 'legacy-b']) {
        await fs.symlink(importer, join(projectRoot, 'node_modules', alias), 'junction');
      }
      await writeTestPackage(projectRoot, 'vue', { version: '3.5.0' });
      await writeTestPackage(projectRoot, 'vue2', { name: 'vue', version });
      await fs.writeFile(join(projectRoot, 'package.json'), JSON.stringify(manifest));

      const result = await new DependencyAnalyzer(
        {
          ...physicalOptions,
          projectRoot,
          dependencies: ['legacy-a', 'legacy-b'],
          peerOverrides: { 'legacy-b': { vue: '>=2.6.10' } },
        },
        manifest,
      ).analyze();
      if (version === '2.6.14') {
        expect(result.aliasMappings).toEqual([
          expect.objectContaining({
            aliasName: 'vue2',
            installSpec: '',
            resolvedVersion: '2.6.14',
            importerPaths: [importer],
            usedBy: ['legacy-a', 'legacy-b'],
          }),
        ]);
      } else {
        expect(result.aliasMappings).toEqual([]);
        expect(result.diagnostics).toContainEqual(
          expect.objectContaining({
            code: 'OFFLINE_ALIAS_MISSING',
            packageName: 'vue',
            requestedBy: ['legacy-a', 'legacy-b'],
            importerPaths: [importer],
          }),
        );
      }
    },
  );

  it('reuses an alias for the conflicting importer and reports every peer request', async () => {
    const projectRoot = await makeRoot();
    const manifest = {
      name: 'host',
      dependencies: { legacy: '1.0.0', modern: '1.0.0', vue: '^3', vue2: 'npm:vue@2.7.16' },
    };
    const legacy = await writeTestPackage(projectRoot, 'legacy', {
      peerDependencies: { vue: '^2.5.0' },
    });
    const modern = await writeTestPackage(projectRoot, 'modern', {
      peerDependencies: { vue: '^3.0.0' },
    });
    await writeTestPackage(projectRoot, 'vue', { version: '3.2.0' });
    await writeTestPackage(projectRoot, 'vue2', { name: 'vue', version: '2.7.16' });

    const result = await new DependencyAnalyzer(
      { ...physicalOptions, dependencies: ['legacy', 'modern'], projectRoot },
      manifest,
    ).analyze();

    const legacyRequest = { path: ['legacy'], requiredRange: '^2.5.0', packagePath: legacy };
    expect(result.peerConflicts).toEqual([
      {
        packageName: 'vue',
        mainProjectVersion: '3.2.0',
        requiredRange: '^2.5.0 || ^3.0.0',
        requestedBy: [
          legacyRequest,
          { path: ['modern'], requiredRange: '^3.0.0', packagePath: modern },
        ],
        conflictingRanges: [legacyRequest],
        hasConflict: true,
        needsAlias: true,
      },
    ]);
    expect(result.aliasMappings).toEqual([
      expect.objectContaining({
        aliasName: 'vue2',
        installSpec: '',
        usedBy: ['legacy'],
        allDependents: ['legacy'],
        importerPaths: [legacy],
      }),
    ]);
  });
});

describe('Alias scope projections', () => {
  it('excludes conflicting providers and their descendants while preserving ordinary dependencies', async () => {
    const projectRoot = await makeRoot();
    const manifest = {
      name: 'host',
      dependencies: {
        'package-a': '1.0.0',
        vue: '^3',
        vue2: 'npm:vue@2.7.16',
        'vue-router': '^5',
        router3: 'npm:vue-router@3.0.0',
      },
    };
    await writeTestPackage(projectRoot, 'package-a', {
      dependencies: { 'sub-a': '^1' },
      peerDependencies: { vue: '^2', 'vue-router': '^3' },
    });
    await writeTestPackage(projectRoot, 'sub-a', { dependencies: { 'sub-b': '^1' } });
    await writeTestPackage(projectRoot, 'sub-b', {});
    await writeTestPackage(projectRoot, 'vue', { version: '3.4.0' });
    await writeTestPackage(projectRoot, 'vue2', { name: 'vue', version: '2.7.16' });
    await writeTestPackage(projectRoot, 'vue-router', {
      version: '5.0.4',
      dependencies: { pinia: '^3' },
    });
    await writeTestPackage(projectRoot, 'router3', { name: 'vue-router', version: '3.0.0' });
    await writeTestPackage(projectRoot, 'pinia', { version: '3.0.1' });

    const result = await new DependencyAnalyzer(
      { ...physicalOptions, projectRoot },
      manifest,
    ).analyze();
    const mapping = result.aliasMappings.find(({ originalName }) => originalName === 'vue');
    expect(new Set(mapping?.allDependents)).toEqual(new Set(['package-a', 'sub-a', 'sub-b']));
    expect(mapping?.importerPaths).toHaveLength(3);
    expect(result.analyzedDependencies.has('pinia')).toBe(true);
  });
});
