import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { runCli } from '../../src/core/cli-runner';
import { createResolver } from '../../src/index';
import { LogLevel, withLogLevel } from '../../src/utils/logger';
import { clearPackageJsonCache } from '../../src/utils/fs';
import { mockRegistry } from '../support/registry';
import * as packageManager from '../../src/core/package-manager-adapter';
import type { ResolverDiagnostic } from '../../src/types';

function writeManifest(directory: string, manifest: Record<string, unknown>): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
}

describe('doctor and prepare commands', () => {
  let root: string;
  let stdout: string;
  let stderr: string;
  const output = {
    stdout: (text: string) => {
      stdout += text;
    },
    stderr: (text: string) => {
      stderr += text;
    },
  };

  function writeAlias(): void {
    const directory = join(root, 'node_modules/vue2');
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, 'package.json'),
      JSON.stringify({ name: 'vue', version: '2.7.16' }),
    );
  }

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'deps-cli-'));
    stdout = '';
    stderr = '';
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'host',
        dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.7.16' },
      }),
    );
    for (const [name, manifest] of Object.entries({
      legacy: { name: 'legacy', version: '1.0.0', peerDependencies: { vue: '^2.0.0' } },
      vue: { name: 'vue', version: '3.5.0' },
    })) {
      const directory = join(root, 'node_modules', name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
    }
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    clearPackageJsonCache();
    vi.restoreAllMocks();
  });

  it.each(['missing', 'file', 'config'] as const)(
    'rejects an explicit %s project directory before preparing the parent',
    async (kind) => {
      const lockfile = join(root, 'package-lock.json');
      writeFileSync(lockfile, '{"lockfileVersion":3}');
      const fetch = mockRegistry({ name: 'vue', version: '2.7.16' });
      const install = vi.fn().mockResolvedValue({
        success: false,
        exitCode: 1,
        stdout: '',
        stderr: 'unexpected install',
      });
      vi.spyOn(packageManager, 'createPackageManagerAdapter').mockReturnValue({ install });
      const files = ['package.json', 'package-lock.json'].map((file) => join(root, file));
      const before = files.map((file) => readFileSync(file, 'utf8'));
      const invalidRoot = join(root, kind === 'file' ? 'package.json' : 'misspelled');
      const error = 'Project directory does not exist or is not a directory: ' + invalidRoot;
      const config = join(root, 'resolver.json');
      writeFileSync(config, JSON.stringify({ projectRoot: invalidRoot }));
      const location = kind === 'config' ? ['--config', config] : ['--root', invalidRoot];

      expect(await runCli(['prepare', 'legacy', '--strict', '--json', ...location], output)).toBe(
        1,
      );
      expect(JSON.parse(stdout)).toMatchObject({ error });
      await expect(
        createResolver({
          projectRoot: invalidRoot,
          dependencies: ['legacy'],
          autoInstall: true,
          registry: 'https://registry.example.test',
        }).then((resolver) => resolver.getOptions().projectRoot),
      ).rejects.toThrow(error);
      expect(fetch).not.toHaveBeenCalled();
      expect(install).not.toHaveBeenCalled();
      expect(files.map((file) => readFileSync(file, 'utf8'))).toEqual(before);
    },
  );

  it('finds the owning project from an existing subdirectory', async () => {
    writeAlias();
    const child = join(root, 'src');
    mkdirSync(child);

    expect(
      await runCli(
        ['doctor', 'legacy', '--root', child, '--offline', '--strict', '--json'],
        output,
      ),
    ).toBe(0);
    expect(JSON.parse(stdout).projectRoot).toBe(root);
    const resolver = await createResolver({
      projectRoot: child,
      dependencies: ['legacy'],
      offline: true,
      strict: true,
    });
    expect(resolver.getOptions().projectRoot).toBe(realpathSync(root));
  });

  it('emits clean JSON, discovers runtime dependencies, and leaves files unchanged', async () => {
    writeAlias();
    const fetch = vi.spyOn(globalThis, 'fetch');
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const before = readFileSync(join(root, 'package.json'), 'utf8');
    const code = await withLogLevel(LogLevel.ALL, () =>
      runCli(['doctor', '--root', root, '--offline', '--strict', '--json'], output),
    );
    const report = JSON.parse(stdout);
    expect(code).toBe(0);
    expect(stderr).toBe('');
    expect(report.dependencies).toEqual(['legacy', 'vue']);
    expect(report.activeAliases).toEqual([expect.objectContaining({ aliasName: 'vue2' })]);
    expect(report.diagnostics).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe(before);
    expect(debug).not.toHaveBeenCalled();
    await withLogLevel(LogLevel.ALL, () =>
      createResolver({ projectRoot: root, dependencies: ['legacy'], offline: true }),
    );
    expect(debug).toHaveBeenCalled();
  });

  it('returns a failing strict status with machine-readable unresolved diagnostics', async () => {
    const code = await runCli(
      ['doctor', 'legacy', '--root', root, '--offline', '--strict', '--json'],
      output,
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout).diagnostics).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING' })]),
    );
    expect(JSON.parse(stdout).actions).toContainEqual(
      expect.objectContaining({
        code: 'OFFLINE_ALIAS_MISSING',
        message: expect.stringContaining('prepare --strict'),
      }),
    );
  });

  it('reports identical repair suggestions once while keeping each consumer diagnostic', async () => {
    writeAlias();
    const fixtures = {
      legacy: {
        dependencies: { first: '1.0.0', second: '1.0.0' },
        peerDependencies: { vue: '^2' },
      },
      first: { peerDependencies: { runtime: '^1' } },
      second: { peerDependencies: { runtime: '^1' } },
      runtime: { version: '2.0.0' },
    };
    for (const [name, manifest] of Object.entries(fixtures)) {
      const directory = join(root, 'node_modules', name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, 'package.json'),
        JSON.stringify({ name, version: '1.0.0', ...manifest }),
      );
    }

    const args = ['doctor', 'legacy', '--root', root, '--offline'];
    expect(await runCli([...args, '--json'], output)).toBe(0);
    const report = JSON.parse(stdout);
    const code = 'TRANSITIVE_PEER_CONFLICT';
    expect(report.diagnostics).toMatchObject([
      { code, packageName: 'runtime', requestedBy: ['legacy>first'] },
      { code, packageName: 'runtime', requestedBy: ['legacy>second'] },
    ]);
    expect(report.actions).toMatchObject([{ code, packageName: 'runtime' }]);

    stdout = '';
    expect(await runCli(args, output)).toBe(0);
    expect(stdout).toContain(`[${code}] legacy>first requires runtime@^1`);
    expect(stdout).toContain(`[${code}] legacy>second requires runtime@^1`);
    expect(
      stdout.split('\n').filter((line) => line.startsWith(`  runtime [${code}]`)),
    ).toHaveLength(1);
  });

  it('shows the installed provider for each undeclared peer request and summarizes it once', async () => {
    const entries = { hoisted: '1.2.0', incompatible: '2.0.0', absent: undefined };
    const physicalRoot = realpathSync(root);
    const peerRequests = Object.entries(entries).map(([name, version]) => {
      const hoisted = name === 'hoisted';
      const owner = hoisted ? join(physicalRoot, 'parent-installation') : physicalRoot;
      const importerPath = join(owner, 'node_modules', name);
      mkdirSync(importerPath, { recursive: true });
      writeFileSync(
        join(importerPath, 'package.json'),
        JSON.stringify({ name, version: '1.0.0', peerDependencies: { runtime: '^1' } }),
      );
      if (hoisted) symlinkSync(importerPath, join(physicalRoot, 'node_modules', name), 'junction');
      const request: NonNullable<ResolverDiagnostic['peerRequests']>[number] = {
        requestedBy: name,
        importerPath,
        expectedName: 'runtime',
        requiredRange: '^1',
      };
      if (version) {
        const path = join(hoisted ? owner : importerPath, 'node_modules/runtime');
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, 'package.json'), JSON.stringify({ name: 'runtime', version }));
        request.installedProvider = {
          path,
          name: 'runtime',
          version,
          compatible: hoisted,
        };
      }
      return request;
    });

    const dependencies = Object.keys(entries);
    const args = ['doctor', ...dependencies, '--root', root, '--offline', '--strict'];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await runCli([...args, '--json'], output)).toBe(1);
    const diagnostic = {
      code: 'PEER_NOT_DECLARED',
      severity: 'error',
      packageName: 'runtime',
      requestedBy: dependencies,
      peerRequests,
    };
    expect(JSON.parse(stdout)).toMatchObject({ schemaVersion: 1, diagnostics: [diagnostic] });

    stdout = '';
    expect(await runCli(args, output)).toBe(1);
    expect(stdout).toContain('requires runtime@^1');
    expect(stdout).toContain('Installed provider runtime@1.2.0');
    expect(stdout).toContain('Installed provider runtime@2.0.0');
    expect(stdout).toContain('No installed provider could be verified');
    expect(stdout).toContain('A compatible provider found only through hoisting');
    expect(warn).not.toHaveBeenCalled();

    const resolver = await createResolver({ projectRoot: root, dependencies, offline: true });
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      expect.any(String),
      expect.stringContaining('1 unresolved condition'),
    );
    const published = resolver.getDiagnostics();
    expect(published).toMatchObject([diagnostic]);
    published[0]!.peerRequests![0]!.installedProvider!.version = 'changed by caller';
    expect(resolver.getDiagnostics()).toMatchObject([diagnostic]);
  });

  it.each([false, true])(
    'explains unchecked remote alias candidates in doctor (offline=%s)',
    async (offline) => {
      writeAlias();
      const config = join(root, 'resolver.json');
      writeFileSync(
        config,
        JSON.stringify({
          dependencies: ['legacy'],
          offline,
          registry: 'https://unused.invalid/',
          packageManager: 'npm',
        }),
      );
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
          name: 'host',
          dependencies: {
            legacy: '1.0.0',
            vue: '3.5.0',
            vue2: 'npm:vue@2.7.16',
            renderer: '2.0.0',
            renderer1: 'npm:renderer@1.0.0',
          },
        }),
      );
      for (const [name, manifest] of Object.entries({
        legacy: {
          name: 'legacy',
          version: '1.0.0',
          peerDependencies: { vue: '^2', renderer: '^1' },
        },
        renderer: { name: 'renderer', version: '2.0.0' },
        renderer1: { name: 'renderer', version: '1.0.0', peerDependencies: { vue: '~2.6' } },
      })) {
        const directory = join(root, 'node_modules', name);
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, 'package.json'), JSON.stringify(manifest));
      }
      const fetch = mockRegistry({ name: 'vue', version: '2.6.14' });
      const exit = await runCli(
        ['doctor', '--root', root, '--config', config, '--strict', '--json'],
        output,
      );
      const report = JSON.parse(stdout);
      expect(exit).toBe(1);
      expect(report.diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'ALIAS_PEER_UNSATISFIED', severity: 'error' }),
          expect.objectContaining({
            code: 'ALIAS_PEER_CANDIDATES_UNCHECKED',
            severity: 'warning',
            packageName: expect.stringContaining('vue'),
          }),
        ]),
      );
      expect(report.actions).toContainEqual(
        expect.objectContaining({
          code: 'ALIAS_PEER_CANDIDATES_UNCHECKED',
          message: expect.stringMatching(/prepare.*offline: false/),
        }),
      );
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('guides init with a minimal offline configuration and only writes a new file on request', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const config = join(root, 'legacy deps.json');
    const manifestPath = join(root, 'package.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    manifest.dependencies.uninstalled = '1.0.0';
    writeFileSync(manifestPath, JSON.stringify(manifest));

    expect(await runCli(['init', '--root', root, '--json'], output)).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      suggestedConfig: { dependencies: ['legacy'] },
      installation: null,
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ code: 'DEPENDENCY_NOT_FOUND', packageName: 'uninstalled' }),
        expect.objectContaining({ code: 'OFFLINE_ALIAS_MISSING', packageName: 'vue' }),
      ]),
    });
    stdout = '';
    expect(await runCli(['init', '--root', root, '--write-config', config], output)).toBe(0);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual({ dependencies: ['legacy'] });
    expect(stdout).toContain(`Wrote resolver options to ${config}`);
    expect(stdout).toContain('doctor --offline --strict');
    expect(stdout).toContain('offline: true and strict: true');
    expect(stdout).not.toContain('<options.json>');
    expect(await runCli(['init', '--root', root, '--write-config', config], output)).toBe(1);
    expect(stderr).toContain('EEXIST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    {
      dependencies: { legacy: '1.0.0', vue: '2.7.16' },
      code: 'PEER_NOT_INSTALLED',
      suggestedConfig: undefined,
    },
    {
      dependencies: { legacy: '1.0.0' },
      code: 'PEER_NOT_DECLARED',
      suggestedConfig: { dependencies: ['legacy'] },
    },
  ])('uses $code evidence when suggesting entry packages', async (scenario) => {
    const config = join(root, 'suggested.json');
    rmSync(join(root, 'node_modules/vue'), { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'host', dependencies: scenario.dependencies }),
    );

    expect(await runCli(['init', '--root', root, '--write-config', config, '--json'], output)).toBe(
      0,
    );
    const report = JSON.parse(stdout);
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({ code: scenario.code, packageName: 'vue' }),
    );
    expect(report.suggestedConfig).toEqual(scenario.suggestedConfig);
    expect(existsSync(config)).toBe(scenario.suggestedConfig !== undefined);
  });

  it('suggests sorted unique workspace entry names from undeclared peer requests', async () => {
    rmSync(join(root, 'node_modules/legacy'), { recursive: true });
    rmSync(join(root, 'node_modules/vue'), { recursive: true });
    const dependencies = ['legacy', 'workspace-shell', 'z-consumer'];
    writeManifest(root, {
      name: 'host',
      dependencies: { legacy: '1.0.0', 'z-consumer': '1.0.0', 'workspace-shell': 'workspace:*' },
    });
    writeFileSync(
      join(root, 'pnpm-workspace.yaml'),
      'packages: [packages/*]\ncatalog:\n  runtime: "^2"\n',
    );

    const shell = join(root, 'packages/shell');
    writeManifest(shell, {
      name: 'workspace-shell',
      version: '1.0.0',
      dependencies: { legacy: '1.0.0' },
    });
    symlinkSync(shell, join(root, 'node_modules/workspace-shell'), 'junction');
    writeManifest(join(shell, 'node_modules/legacy'), {
      name: 'legacy',
      version: '1.0.0',
      peerDependencies: { runtime: 'catalog:', companion: '^1' },
    });
    writeManifest(join(root, 'node_modules/z-consumer'), {
      name: 'z-consumer',
      version: '1.0.0',
      peerDependencies: { runtime: '^2' },
    });

    const config = join(root, 'suggested.json');
    expect(await runCli(['init', '--root', root, '--json', '--write-config', config], output)).toBe(
      0,
    );
    const suggested = { dependencies: ['workspace-shell', 'z-consumer'] };
    const report = JSON.parse(stdout);
    expect(report.suggestedConfig).toEqual(suggested);
    expect(JSON.parse(readFileSync(config, 'utf8'))).toEqual(suggested);
    expect(report.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'PEER_NOT_DECLARED',
        packageName: 'runtime',
        requestedBy: expect.arrayContaining(['workspace-shell>legacy', 'z-consumer']),
        peerRequests: expect.arrayContaining([
          expect.objectContaining({ requestedBy: 'workspace-shell>legacy', requiredRange: '^2' }),
          expect.objectContaining({ requestedBy: 'z-consumer', requiredRange: '^2' }),
        ]),
      }),
    );
    const resolver = await createResolver({ projectRoot: root, dependencies, offline: true });
    expect(resolver.getAnalysisResult()?.missingFirstLevelPeers).toContainEqual({
      packageName: 'runtime',
      requestedBy: 'workspace-shell>legacy',
      requiredRange: 'catalog:',
    });
  });

  it.each(['arguments', 'config'])(
    'withholds init suggestions when entries from %s cannot be found',
    async (source) => {
      const dependencies = ['legacy', 'missing-entry'];
      const input = join(root, 'resolver.json');
      writeFileSync(input, JSON.stringify({ dependencies }));
      const selection = source === 'config' ? ['--config', input] : dependencies;
      const destination = join(root, 'suggested.json');
      const cases = [
        { flags: [], exitCode: 0 },
        { flags: ['--strict'], exitCode: 1 },
        { flags: ['--write-config', destination], exitCode: 1 },
      ];

      for (const { flags, exitCode } of cases) {
        const args = ['init', ...selection, '--root', root, ...flags];

        stdout = '';
        expect(await runCli(args, output)).toBe(exitCode);
        expect(stdout).toContain(
          '[DEPENDENCY_NOT_FOUND] Configured dependency not found: missing-entry',
        );
        expect(stdout).not.toContain('Suggested resolver options');
        if (flags.includes('--write-config'))
          expect(stdout).toContain('No config file was written.');

        stdout = '';
        expect(await runCli([...args, '--json'], output)).toBe(exitCode);
        const report = JSON.parse(stdout);
        expect(report).toMatchObject({
          dependencies,
          diagnostics: expect.arrayContaining([
            expect.objectContaining({ code: 'DEPENDENCY_NOT_FOUND', packageName: 'missing-entry' }),
          ]),
        });
        expect(report).not.toHaveProperty('suggestedConfig');
        expect(report).not.toHaveProperty('configFile');
        expect(existsSync(destination)).toBe(false);
      }
    },
  );

  it('keeps configured entries and redirect rules while reporting unresolved errors in init', async () => {
    writeAlias();
    writeFileSync(
      join(root, 'node_modules/legacy/package.json'),
      JSON.stringify({
        name: 'legacy',
        version: '1.0.0',
        peerDependencies: { vue: '^2', runtime: '^1' },
      }),
    );
    const config = join(root, 'resolver.json');
    const suggested = join(root, 'suggested.json');
    const configured = {
      dependencies: ['legacy', 'vue'],
      aliasPrefix: 'local-',
      peerOverrides: { legacy: { vue: '^2' } },
      includeRedirects: { vue: ['legacy-widget'] },
      excludeRedirects: { vue: ['modern-widget'] },
    };
    writeFileSync(config, JSON.stringify(configured));
    expect(
      await runCli(
        ['init', '--root', root, '--config', config, '--write-config', suggested],
        output,
      ),
    ).toBe(0);
    expect(JSON.parse(readFileSync(suggested, 'utf8'))).toEqual(configured);
    expect(stdout).toContain('1 active aliases');
    expect(stdout).toContain('[PEER_NOT_DECLARED] runtime');
    expect(stdout).toContain('Resolve any reported errors');
  });

  it('reports no config write when init is given an explicit empty entry list', async () => {
    const config = join(root, 'resolver.json');
    const suggested = join(root, 'suggested.json');
    writeFileSync(config, JSON.stringify({ dependencies: [] }));

    expect(
      await runCli(
        ['init', '--root', root, '--config', config, '--write-config', suggested],
        output,
      ),
    ).toBe(0);
    expect(stdout).toContain('Analyzed 0 dependencies');
    expect(stdout).toContain('No config file was written.');
    expect(existsSync(suggested)).toBe(false);
  });

  it.each(['doctor', 'init'])(
    'bases %s on package declarations without reading entry code',
    async (command) => {
      const legacy = join(root, 'node_modules/legacy');
      const config = join(root, 'resolver-options.json');
      writeFileSync(
        join(legacy, 'package.json'),
        JSON.stringify({
          name: 'legacy',
          version: '1.0.0',
          peerDependencies: { vue: '>=2' },
          exports: { '.': './index.js' },
        }),
      );
      const args = command === 'init' ? ['--write-config', config] : ['legacy', '--strict'];
      const reports = [];
      for (const contents of ['export default "Vue.extend(";', 'export default 42;']) {
        stdout = '';
        writeFileSync(join(legacy, 'index.js'), contents);
        expect(
          await runCli([command, ...args, '--root', root, '--offline', '--json'], output),
        ).toBe(0);
        reports.push(JSON.parse(stdout));
      }

      expect(reports[0]).toEqual(reports[1]);
      expect(reports[0]).toMatchObject({ aliases: [], diagnostics: [] });
      expect(reports[0]).not.toHaveProperty('sourceHints');
      expect(reports[0]).not.toHaveProperty('suggestedConfig');
      expect(existsSync(config)).toBe(false);
    },
  );

  it('warns when a visible optional peer is incompatible and passes in strict mode', async () => {
    writeFileSync(
      join(root, 'node_modules/legacy/package.json'),
      JSON.stringify({
        name: 'legacy',
        version: '1.0.0',
        peerDependencies: { vue: '^2' },
        peerDependenciesMeta: { vue: { optional: true } },
      }),
    );
    expect(
      await runCli(['doctor', 'legacy', '--root', root, '--offline', '--strict', '--json'], output),
    ).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      aliases: [],
      diagnostics: [{ code: 'OPTIONAL_PEER_MISMATCH', severity: 'warning', packageName: 'vue' }],
    });
  });

  it('limits optional peer warnings to configured entries and direct dependencies', async () => {
    const optionalVue = {
      peerDependencies: { vue: '^2' },
      peerDependenciesMeta: { vue: { optional: true } },
    };
    for (const [name, deps] of [
      ['legacy', { direct: '1.0.0' }],
      ['direct', { deep: '1.0.0' }],
      ['deep', {}],
    ] as const) {
      const directory = join(root, 'node_modules', name);
      mkdirSync(directory, { recursive: true });
      writeFileSync(
        join(directory, 'package.json'),
        JSON.stringify({
          name,
          version: '1.0.0',
          dependencies: deps,
          ...optionalVue,
        }),
      );
    }
    expect(await runCli(['doctor', 'legacy', '--root', root, '--offline', '--json'], output)).toBe(
      0,
    );
    expect(JSON.parse(stdout).diagnostics).toMatchObject([
      { code: 'OPTIONAL_PEER_MISMATCH', requestedBy: ['legacy'] },
      { code: 'OPTIONAL_PEER_MISMATCH', requestedBy: ['direct'] },
    ]);
  });

  it('reports measured analysis and filesystem work without probing a registry offline', async () => {
    writeAlias();
    expect(
      await runCli(
        ['doctor', 'legacy', '--root', root, '--offline', '--json', '--timings'],
        output,
      ),
    ).toBe(0);
    expect(JSON.parse(stdout).timings).toMatchObject({
      counts: {
        analysisPasses: 1,
        registryRequests: 0,
        packageManagerRuns: 0,
        lookupProbes: expect.any(Number),
        realpaths: expect.any(Number),
        manifestReads: expect.any(Number),
      },
      milliseconds: {
        analysis: expect.any(Number),
        graph: expect.any(Number),
        lockWait: expect.any(Number),
        install: 0,
        registry: 0,
      },
    });
    expect(JSON.parse(stdout).timings.counts.lookupProbes).toBeGreaterThan(0);
    expect(JSON.parse(stdout).timings.counts.manifestReads).toBeGreaterThan(0);
  });

  it.each(['flat', 'nested'] as const)(
    'prepares strict offline aliases without report lookups in a %s installation',
    async (layout) => {
      writeAlias();
      const legacy = join(root, 'node_modules/legacy');
      const children = Object.fromEntries(
        Array.from({ length: 200 }, (_, index) => [`child-${index}`, '^1']),
      );
      writeFileSync(
        join(legacy, 'package.json'),
        JSON.stringify({
          name: 'legacy',
          version: '1.0.0',
          dependencies: children,
          peerDependencies: { vue: '^2' },
        }),
      );
      for (const name of Object.keys(children)) {
        const parent = layout === 'nested' ? legacy : root;
        const child = join(parent, 'node_modules', name);
        mkdirSync(child, { recursive: true });
        writeFileSync(join(child, 'package.json'), JSON.stringify({ name, version: '1.0.0' }));
      }
      const options = {
        dependencies: ['legacy'],
        projectRoot: root,
        packageManager: 'npm' as const,
        registry: 'https://unused.invalid',
        offline: true,
        strict: true,
      };
      const resolver = await createResolver(options);
      expect(
        await runCli(
          [
            'prepare',
            'legacy',
            '--root',
            root,
            '--package-manager',
            options.packageManager,
            '--registry',
            options.registry,
            '--offline',
            '--strict',
            '--json',
            '--timings',
          ],
          output,
        ),
      ).toBe(0);
      const report = JSON.parse(stdout) as {
        activeAliases: ReturnType<typeof resolver.getAliasPathMappings>;
        aliases: NonNullable<ReturnType<typeof resolver.getAnalysisResult>>['aliasMappings'];
        diagnostics: ResolverDiagnostic[];
        timings: ReturnType<typeof resolver.getTimings>;
      };
      expect(report.activeAliases).toEqual(resolver.getAliasPathMappings());
      expect(report.aliases).toEqual(resolver.getAnalysisResult()?.aliasMappings);
      expect(report.diagnostics).toEqual([]);
      expect(report.timings.counts).toMatchObject({
        analysisPasses: 1,
        registryRequests: 0,
        packageManagerRuns: 0,
      });
      const probes = resolver.getTimings().counts.lookupProbes;
      if (layout === 'flat') expect(report.timings.counts.lookupProbes).toBe(probes);
      else expect(probes - report.timings.counts.lookupProbes).toBeGreaterThanOrEqual(200);
    },
  );

  it('rejects a preview plan option before resolver or CLI preparation can install', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const adapter = vi.spyOn(packageManager, 'createPackageManagerAdapter');
    const options = { projectRoot: root, dependencies: ['legacy'], preparedPlan: true };
    await expect(createResolver(options)).rejects.toThrow(/preparedPlan.*offline: true/);

    const file = join(root, 'preview-options.json');
    writeFileSync(file, JSON.stringify(options));
    expect(await runCli(['prepare', '--config', file, '--json'], output)).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({
      error: expect.stringMatching(/preparedPlan.*offline: true/),
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(adapter).not.toHaveBeenCalled();
  });

  it.each([
    ['doctor', '--source-hints'],
    ['prepare', '--write-plan'],
  ])('rejects the withdrawn %s flag %s', async (command, option) => {
    expect(await runCli([command, 'legacy', option, '--root', root, '--json'], output)).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({ error: 'Unknown option: ' + option });
  });

  it.each([
    ['cjs', 'module.exports = '],
    ['mjs', 'export default '],
    ['json', ''],
  ])(
    'loads entry points and peer overrides from an explicit %s file',
    async (extension, prefix) => {
      writeAlias();
      const file = join(root, `my resolver options.${extension}`);
      writeFileSync(
        file,
        prefix +
          JSON.stringify({
            dependencies: ['legacy'],
            offline: true,
            strict: true,
            peerOverrides: { legacy: { vue: '^2' } },
          }),
      );
      writeFileSync(
        join(root, 'node_modules/legacy/package.json'),
        JSON.stringify({ name: 'legacy', version: '1.0.0', peerDependencies: { vue: '>=2' } }),
      );
      expect(
        await runCli(
          ['prepare', '--root', root, '--config', relative(process.cwd(), file), '--json'],
          output,
        ),
      ).toBe(0);
      expect(JSON.parse(stdout)).toMatchObject({
        dependencies: ['legacy'],
        activeAliases: [expect.objectContaining({ aliasName: 'vue2' })],
        diagnostics: [],
        installation: null,
      });
    },
  );

  it('gives CLI flags and positional package names priority over the imported options', async () => {
    const file = join(root, 'options.cjs');
    writeFileSync(
      file,
      'module.exports = ' +
        JSON.stringify({
          projectRoot: join(root, 'other'),
          packageManager: 'pnpm',
          dependencies: ['missing'],
          offline: false,
          strict: true,
        }),
    );
    const code = await runCli(
      [
        'doctor',
        'vue',
        '--config',
        file,
        '--root',
        root,
        '--package-manager',
        'npm',
        '--offline',
        '--json',
      ],
      output,
    );
    expect(code).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      projectRoot: root,
      packageManager: 'npm',
      dependencies: ['vue'],
    });
  });

  it('only loads an options file explicitly requested by the CLI', async () => {
    writeAlias();
    writeFileSync(join(root, 'deps-conflict-resolver.config.json'), '{broken JSON');
    expect(
      await runCli(['doctor', '--root', root, '--offline', '--strict', '--json'], output),
    ).toBe(0);
    expect(JSON.parse(stdout).dependencies).toEqual(['legacy', 'vue']);
    const importer = join(root, 'node_modules/legacy/index.js');
    writeFileSync(importer, 'import "vue";');
    const resolver = await createResolver({
      projectRoot: root,
      dependencies: ['legacy'],
      offline: true,
      strict: true,
    });
    expect(resolver.resolveModule('vue', importer)).toBe('vue2');
  });

  it('identifies invalid imported options before preparing the project', async () => {
    const manifest = join(root, 'package.json');
    const before = readFileSync(manifest, 'utf8');
    const file = join(root, 'options.cjs');
    writeFileSync(file, 'module.exports = { dependencies: ["legacy"], offline: "true" };');
    expect(await runCli(['prepare', '--root', root, '--config', file, '--json'], output)).toBe(1);
    expect(JSON.parse(stdout).error).toMatch(/options\.cjs.*offline/);
    expect(readFileSync(manifest, 'utf8')).toBe(before);
  });

  it('treats undefined settings in a frozen config as omitted', async () => {
    writeAlias();
    const file = join(root, 'options.cjs');
    writeFileSync(
      file,
      'module.exports = Object.freeze({ dependencies: undefined, registry: undefined, packageManager: undefined, strict: true, offline: true });',
    );
    expect(await runCli(['doctor', '--root', root, '--config', file, '--json'], output)).toBe(0);
    expect(JSON.parse(stdout)).toMatchObject({
      dependencies: ['legacy', 'vue'],
      activeAliases: [expect.objectContaining({ aliasName: 'vue2' })],
      diagnostics: [],
    });
  });

  it.each([false, true])(
    'only scans an optional dependency automatically when installed: %s',
    async (installed) => {
      writeAlias();
      const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      manifest.optionalDependencies = { 'platform-addon': '1.0.0' };
      writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
      if (installed) {
        const directory = join(root, 'node_modules/platform-addon');
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, 'package.json'),
          JSON.stringify({ name: 'platform-addon', version: '1.0.0' }),
        );
      }
      const code = await runCli(
        ['doctor', '--root', root, '--offline', '--strict', '--json'],
        output,
      );
      const report = JSON.parse(stdout);
      expect(code).toBe(0);
      expect(report.dependencies).toEqual(
        installed ? ['legacy', 'platform-addon', 'vue'] : ['legacy', 'vue'],
      );
      expect(report.diagnostics).toEqual([]);
    },
  );

  it.each(['optional', 'required'])(
    'still reports an explicitly requested missing %s dependency',
    async (kind) => {
      writeFileSync(
        join(root, 'package.json'),
        JSON.stringify({
          name: 'host',
          [kind === 'optional' ? 'optionalDependencies' : 'dependencies']: { missing: '1.0.0' },
        }),
      );
      const code = await runCli(
        ['doctor', 'missing', '--root', root, '--offline', '--strict', '--json'],
        output,
      );
      expect(code).toBe(1);
      expect(JSON.parse(stdout).diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: 'DEPENDENCY_NOT_FOUND', packageName: 'missing' }),
        ]),
      );
    },
  );

  it('allows a non-strict doctor to report issues without failing the command', async () => {
    const code = await runCli(['doctor', 'legacy', '--root', root, '--offline'], output);
    expect(code).toBe(0);
    expect(stdout).toContain('OFFLINE_ALIAS_MISSING');
  });

  it('still checks missing required dependencies during automatic scanning', async () => {
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: 'host', dependencies: { missing: '1.0.0' } }),
    );
    const code = await runCli(
      ['doctor', '--root', root, '--offline', '--strict', '--json'],
      output,
    );
    expect(code).toBe(1);
    expect(JSON.parse(stdout).diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'DEPENDENCY_NOT_FOUND', packageName: 'missing' }),
      ]),
    );
  });

  it('requires explicit package selection before prepare can write dependencies', async () => {
    expect(await runCli(['prepare', '--root', root], output)).toBe(1);
    expect(stderr).toContain('requires at least one dependency');
  });

  it('keeps prepare offline when requested', async () => {
    writeAlias();
    const code = await runCli(['prepare', 'legacy', '--root', root, '--offline', '--json'], output);
    expect(code).toBe(0);
    expect(JSON.parse(stdout).installation).toBeNull();
  });

  it('reports a strict preparation error before installing any planned aliases', async () => {
    writeFileSync(
      join(root, 'node_modules/legacy/package.json'),
      JSON.stringify({
        name: 'legacy',
        version: '1.0.0',
        peerDependencies: { vue: '^2', missing: '^1' },
      }),
    );
    mockRegistry({ name: 'vue', version: '2.7.16' });
    const install = vi.fn().mockResolvedValue({ success: false, errors: ['unexpected install'] });
    vi.spyOn(packageManager, 'createPackageManagerAdapter').mockReturnValue({ install });

    const code = await runCli(['prepare', 'legacy', '--root', root, '--strict', '--json'], output);
    expect(code).toBe(1);
    expect(JSON.parse(stdout)).toMatchObject({
      schemaVersion: 1,
      command: 'prepare',
      aliases: [expect.objectContaining({ aliasName: 'aliased-vue2' })],
      diagnostics: [expect.objectContaining({ code: 'PEER_NOT_DECLARED', packageName: 'missing' })],
      installation: null,
      activeAliases: [],
    });
    expect(install).not.toHaveBeenCalled();
  });

  it('inherits package-manager registry settings and keeps install errors printed to stdout', async () => {
    mockRegistry({ name: 'vue', version: '2.7.16' });
    const adapter = vi.spyOn(packageManager, 'createPackageManagerAdapter').mockReturnValue({
      install: vi.fn().mockResolvedValue({
        success: false,
        exitCode: 1,
        stdout: 'ERR_PNPM_ADDING_TO_ROOT',
        stderr: 'warning from package manager',
        timedOut: false,
      }),
    });

    expect(
      await runCli(
        ['prepare', 'legacy', '--root', root, '--package-manager', 'pnpm', '--json'],
        output,
      ),
    ).toBe(1);
    const report = JSON.parse(stdout);
    expect(report.installation.errors[0]).toContain('ERR_PNPM_ADDING_TO_ROOT');
    expect(adapter.mock.calls[0]?.[0].registry).toBeUndefined();
  });

  it.each([['--unknown'], ['--root'], ['--package-manager', 'unknown']])(
    'rejects invalid options %j',
    async (...args) => {
      expect(await runCli(['doctor', ...args, '--json'], output)).toBe(1);
      expect(JSON.parse(stdout).error).toBeTypeOf('string');
    },
  );

  it('prints help without analyzing the project', async () => {
    expect(await runCli(['--help'], output)).toBe(0);
    expect(stdout).toContain('doctor');
    expect(stdout).toContain('--offline');
  });
});
