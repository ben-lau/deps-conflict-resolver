import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import webpack from 'webpack';
import { build, normalizePath, optimizeDeps, resolveConfig } from 'vite';
import { runCli } from '../../src/core/cli-runner';
import vitePlugin from '../../src/plugins/vite';
import { DepsConflictResolverWebpackPlugin } from '../../src/plugins/webpack';
import { clearPackageJsonCache } from '../../src/utils/fs';
import type { DepsConflictResolverOptions, PluginConfig } from '../../src/types';

const roots: string[] = [];
const require = createRequire(import.meta.url);

function json(directory: string, value: object): void {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'package.json'), JSON.stringify(value));
}

function fixture(commonjs: boolean, subpath: string) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'deps-linked-resolution-')));
  roots.push(root);
  const app = join(root, 'app');
  const linked = join(root, 'packages/legacy');
  json(app, {
    name: 'app',
    dependencies: { legacy: '1.0.0', vue: '3.0.0', vue2: 'npm:vue@2.7.16' },
  });
  for (const [alias, version] of [
    ['vue', '3.0.0'],
    ['vue2', '2.7.16'],
  ]) {
    const directory = join(app, 'node_modules', alias!);
    json(directory, {
      name: 'vue',
      version,
      exports: {
        '.': { import: './import.mjs', require: './require.cjs' },
        './feature': { import: './feature.mjs', require: './feature.cjs' },
      },
    });
    writeFileSync(join(directory, 'import.mjs'), `export const version = "${version}-import";`);
    writeFileSync(join(directory, 'require.cjs'), `exports.version = "${version}-require";`);
    writeFileSync(
      join(directory, 'feature.mjs'),
      `export const version = "${version}-feature-import";`,
    );
    writeFileSync(
      join(directory, 'feature.cjs'),
      `exports.version = "${version}-feature-require";`,
    );
    writeFileSync(join(directory, 'private.js'), 'throw new Error("exports was bypassed");');
  }
  json(linked, {
    name: 'legacy',
    version: '1.0.0',
    type: commonjs ? 'commonjs' : 'module',
    main: './index.js',
    peerDependencies: { vue: '^2' },
  });
  mkdirSync(join(linked, 'node_modules'), { recursive: true });
  symlinkSync(join(app, 'node_modules/vue'), join(linked, 'node_modules/vue'), 'junction');
  symlinkSync(linked, join(app, 'node_modules/legacy'), 'junction');
  writeFileSync(
    join(linked, 'index.js'),
    commonjs
      ? `exports.version = require("vue${subpath}").version;`
      : `export { version } from "vue${subpath}";`,
  );
  writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("legacy").version;');
  writeFileSync(join(app, 'entry.mjs'), 'export { version } from "legacy";');
  return app;
}

function workspaceFixture(): string {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'deps-workspace-resolution-')));
  roots.push(workspace);
  json(workspace, { name: 'workspace', private: true });
  writeFileSync(join(workspace, 'pnpm-workspace.yaml'), 'packages: [apps/*, packages/*]\n');
  const app = join(workspace, 'apps/host');
  json(app, {
    name: 'app',
    dependencies: {
      legacy: '1.0.0',
      'shared-ui': 'workspace:*',
      'modern-ui': 'workspace:*',
      vue: '3.5.0',
      vue2: 'npm:vue@2.7.16',
      'vue-router': '4.5.0',
      router3: 'npm:vue-router@3.6.5',
    },
  });

  function entry(directory: string, manifest: object, code: string): void {
    json(directory, { type: 'module', main: './index.js', ...manifest });
    writeFileSync(join(directory, 'index.js'), code);
  }

  const appModules = join(app, 'node_modules');
  for (const [key, name, version] of [
    ['vue', 'vue', '3.5.0'],
    ['vue2', 'vue', '2.7.16'],
    ['vue-router', 'vue-router', '4.5.0'],
    ['router3', 'vue-router', '3.6.5'],
  ]) {
    const manifest = { name, version };
    const versionExport = `export const version = '${version}';`;
    if (name === 'vue-router') {
      entry(
        join(appModules, key!),
        { ...manifest, peerDependencies: { vue: key === 'router3' ? '^2' : '^3' } },
        versionExport + ' export { version as linkedVue } from "vue";',
      );
    } else {
      entry(join(appModules, key!), manifest, versionExport);
    }
  }
  for (const owner of ['app', 'shared-ui', 'modern-ui']) {
    const modern = owner === 'modern-ui';
    const version = modern ? '2.0.0' : '1.0.0';
    const modules = join(
      workspace,
      'node_modules/.pnpm',
      `legacy@${version}_${owner}`,
      'node_modules',
    );
    entry(
      join(modules, 'legacy'),
      {
        name: 'legacy',
        version,
        dependencies: { 'legacy-core': '1.0.0' },
        peerDependencies: { vue: modern ? '^3' : '^2', 'vue-router': modern ? '^4' : '^3' },
      },
      'export { versions } from "legacy-core";',
    );
    // pnpm links dependencies into the virtual store, beside their consumer.
    const core = join(
      workspace,
      'node_modules/.pnpm',
      `legacy-core@1.0.0_${owner}`,
      'node_modules',
    );
    entry(
      join(core, 'legacy-core'),
      { name: 'legacy-core', version: '1.0.0' },
      'import { version as vue } from "vue"; import { version as router, linkedVue } from "vue-router"; export const versions = [vue, router, linkedVue];',
    );
    symlinkSync(join(core, 'legacy-core'), join(modules, 'legacy-core'), 'junction');
    for (const peer of ['vue', 'vue-router']) {
      symlinkSync(join(appModules, peer), join(modules, peer), 'junction');
      symlinkSync(join(appModules, peer), join(core, peer), 'junction');
    }

    let ownerModules = appModules;
    if (owner !== 'app') {
      const ownerPath = join(workspace, 'packages', owner);
      entry(
        ownerPath,
        { name: owner, dependencies: { legacy: version } },
        'export { versions } from "legacy";',
      );
      ownerModules = join(ownerPath, 'node_modules');
      mkdirSync(ownerModules);
      symlinkSync(ownerPath, join(appModules, owner), 'junction');
    }
    symlinkSync(join(modules, 'legacy'), join(ownerModules, 'legacy'), 'junction');
  }
  writeFileSync(
    join(app, 'entry.mjs'),
    [
      'import { versions as direct } from "legacy";',
      'import { versions as shared } from "shared-ui";',
      'import { versions as modern } from "modern-ui";',
      'import { version as host } from "vue";',
      'export const version = { direct, shared, modern, host };',
    ].join('\n'),
  );
  writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');
  return app;
}

async function bundle(
  app: string,
  tool: 'webpack' | 'vite',
  extraOptions: Partial<PluginConfig> = {},
  aliases?: Record<string, string>,
  preserveSymlinks = false,
): Promise<unknown> {
  const options = {
    projectRoot: app,
    dependencies: ['legacy'],
    offline: true,
    strict: true,
    ...extraOptions,
  };
  const outDir = join(app, 'dist');
  if (tool === 'vite') {
    await build({
      root: app,
      configFile: false,
      logLevel: 'silent',
      resolve: { alias: aliases, preserveSymlinks },
      plugins: [vitePlugin(options)],
      build: {
        lib: { entry: join(app, 'entry.mjs'), formats: ['cjs'], fileName: () => 'entry.cjs' },
        commonjsOptions: { include: [/node_modules/, /packages/] },
        outDir,
      },
    });
    return require(join(outDir, 'entry.cjs')).version;
  }
  return webpackBundle(app, options, { resolve: { alias: aliases, symlinks: !preserveSymlinks } });
}

async function webpackBundle(
  app: string,
  options: PluginConfig,
  config: Pick<webpack.Configuration, 'context' | 'entry' | 'resolve' | 'externals' | 'plugins'>,
): Promise<unknown> {
  const outDir = join(app, 'dist');
  const compiler = webpack({
    context: app,
    mode: 'development',
    target: 'node',
    entry: { entry: './entry.cjs' },
    ...config,
    output: { path: outDir, filename: '[name].cjs', library: { type: 'commonjs2' } },
    plugins: [new DepsConflictResolverWebpackPlugin(options), ...(config.plugins ?? [])],
  });
  try {
    const stats = await new Promise<webpack.Stats>((resolve, reject) => {
      compiler.run((error, result) =>
        error
          ? reject(error)
          : result
            ? resolve(result)
            : reject(new Error('Missing compilation stats')),
      );
    });
    if (stats.hasErrors()) throw new Error(stats.toString({ all: false, errors: true }));
    return require(join(outDir, 'entry.cjs'));
  } finally {
    await new Promise<void>((resolve, reject) =>
      compiler.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

afterEach(() => {
  roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true }));
  clearPackageJsonCache();
});

it.each(['vite', 'webpack'] as const)(
  'builds an aliased peer from its target package while preserving the host provider in %s',
  async (tool) => {
    const app = realpathSync(mkdtempSync(join(tmpdir(), 'deps-aliased-peer-')));
    roots.push(app);
    json(app, {
      name: 'host',
      dependencies: {
        legacy: '1.0.0',
        api: '3.0.0',
        'api-compat': 'npm:api@2.1.0',
        'engine-compat': 'npm:engine@2.1.0',
      },
    });
    for (const [slot, name, version, value] of [
      ['api', 'api', '3.0.0', 'host api'],
      ['api-compat', 'api', '2.1.0', 'wrong provider'],
      ['engine-compat', 'engine', '2.1.0', 'legacy engine'],
    ] as const) {
      const path = join(app, 'node_modules', slot);
      json(path, {
        name,
        version,
        type: 'module',
        exports: { '.': './index.js', './feature': './index.js' },
      });
      writeFileSync(join(path, 'index.js'), 'export default ' + JSON.stringify(value) + ';');
    }
    const consumer = join(app, 'node_modules/legacy');
    json(consumer, {
      name: 'legacy',
      version: '1.0.0',
      type: 'module',
      main: 'index.js',
      peerDependencies: { api: 'npm:engine@^2' },
    });
    writeFileSync(join(consumer, 'index.js'), 'export { default } from "api/feature";');
    writeFileSync(
      join(app, 'entry.mjs'),
      'import host from "api"; import legacy from "legacy"; export const version = [host, legacy];',
    );
    writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

    expect(await bundle(app, tool)).toEqual(['host api', 'legacy engine']);
  },
);

it('rejects a manifestless directory shadowing a verified workspace alias in webpack', async () => {
  const app = fixture(true, '');
  const workspace = dirname(app);
  json(workspace, {
    name: 'workspace',
    private: true,
    dependencies: { vue2: 'npm:vue@2.7.16' },
  });
  writeFileSync(join(workspace, 'pnpm-workspace.yaml'), 'packages: [app, packages/*]\n');
  json(app, { name: 'app', dependencies: { legacy: '1.0.0', vue: '3.0.0' } });

  const provider = join(workspace, 'node_modules/vue2');
  const shadow = join(app, 'node_modules/vue2');
  mkdirSync(dirname(provider));
  renameSync(shadow, provider);
  mkdirSync(shadow);
  const wrongEntry = join(shadow, 'index.js');
  writeFileSync(wrongEntry, 'exports.version = "stale";');

  const compilation = bundle(app, 'webpack');
  await expect(compilation).rejects.toThrow(/PEER_PROVIDER_MISMATCH.*"vue".*vue@2\.7\.16/s);
  await expect(compilation).rejects.toThrow(join(workspace, 'packages/legacy/index.js'));
  await expect(compilation).rejects.toThrow(provider);
  await expect(compilation).rejects.toThrow(wrongEntry);
  expect(existsSync(join(app, 'dist/entry.cjs'))).toBe(false);
});

describe('webpack ignored aliases', () => {
  const options = { dependencies: ['legacy'], offline: true, strict: true };
  const resolve = { alias: { vue2: false as const } };

  it('rejects a strict automatic redirect that webpack ignores before emitting', async () => {
    const app = fixture(true, '');
    const compilation = webpackBundle(app, options, { resolve });
    await expect(compilation).rejects.toThrow(
      /PEER_PROVIDER_MISMATCH.*"vue".*vue@2\.7\.16.*ignored/s,
    );
    await expect(compilation).rejects.toThrow(join(app, '../packages/legacy/index.js'));
    expect(existsSync(join(app, 'dist/entry.cjs'))).toBe(false);
  });

  it.each(['ignored by a plugin', 'missing an optional export'])(
    'allows a fallback when an automatic redirect is %s',
    async (scenario) => {
      const ignored = scenario === 'ignored by a plugin';
      const app = fixture(true, '');
      const request = ignored ? 'vue' : 'vue/absent';
      writeFileSync(
        join(app, '../packages/legacy/index.js'),
        `try { exports.version = require('${request}').version; } catch { exports.version = 'fallback'; }`,
      );

      await expect(
        webpackBundle(app, options, {
          plugins: ignored ? [new webpack.IgnorePlugin({ resourceRegExp: /^vue2$/ })] : [],
        }),
      ).resolves.toBe('fallback');
    },
  );

  it('reports only the webpack error for a missing required export', async () => {
    const app = fixture(true, '/absent');
    const compilation = webpackBundle(app, options, {});

    await expect(compilation).rejects.toThrow(/Module not found:.*absent/s);
    await expect(compilation).rejects.not.toThrow(/PEER_PROVIDER_MISMATCH/);
    expect(existsSync(join(app, 'dist/entry.cjs'))).toBe(true);
  });

  it('allows multiple redirected entries explicitly ignored by webpack', async () => {
    const app = fixture(true, '');

    await expect(
      webpackBundle(
        app,
        { ...options, projectRoot: app },
        {
          context: join(app, '../packages/legacy'),
          entry: { entry: 'vue', feature: 'vue/feature' },
          plugins: [new webpack.IgnorePlugin({ resourceRegExp: /^vue2(?:\/feature)?$/ })],
        },
      ),
    ).resolves.toEqual({});
    expect(existsSync(join(app, 'dist/feature.cjs'))).toBe(true);
  });

  it('allows an explicit hook to redirect to an ignored module', async () => {
    const app = fixture(true, '');
    expect(
      await webpackBundle(
        app,
        {
          ...options,
          hooks: { beforeResolve: (request) => (request === 'vue' ? 'vue2' : undefined) },
        },
        { resolve },
      ),
    ).toBeUndefined();
  });

  it('allows an automatic redirect with an explicit webpack external', async () => {
    const app = fixture(true, '');
    expect(
      await webpackBundle(app, options, { resolve, externals: { vue: 'commonjs vue2' } }),
    ).toBe('2.7.16-require');
  });
});

describe.each(['webpack', 'vite'] as const)('%s alias overrides', (tool) => {
  const remapAlias = (app: string, slot = 'other-vue'): string => {
    const other = join(app, 'node_modules', slot);
    json(other, { name: 'vue', version: '2.7.16' });
    const entry = join(other, 'index.cjs');
    writeFileSync(entry, 'exports.version = "other instance";');
    return entry;
  };

  it('rejects a resolve.alias override to another copy of the same package and version', async () => {
    const app = fixture(true, '');
    const wrongEntry = remapAlias(app);
    const compilation = bundle(app, tool, {}, { vue2: wrongEntry });

    await expect(compilation).rejects.toThrow(
      /PEER_PROVIDER_MISMATCH.*"vue".*Expected vue@2\.7\.16.*resolved to vue@2\.7\.16/s,
    );
    const importer = join(app, '../packages/legacy/index.js');
    await expect(compilation).rejects.toThrow(tool === 'vite' ? normalizePath(importer) : importer);
    await expect(compilation).rejects.toThrow(join(app, 'node_modules/vue2'));
    await expect(compilation).rejects.toThrow(wrongEntry);
    expect(existsSync(join(app, 'dist/entry.cjs'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'does not treat a literal backslash in a POSIX package directory as a separator',
    async () => {
      const app = fixture(true, '');
      const wrongEntry = remapAlias(app, 'vue2\\other');

      await expect(bundle(app, tool, {}, { vue2: wrongEntry })).rejects.toThrow(
        /PEER_PROVIDER_MISMATCH.*"vue".*vue@2\.7\.16/s,
      );
      expect(existsSync(join(app, 'dist/entry.cjs'))).toBe(false);
    },
  );

  it.each([
    ['permissive build', { strict: false }, 'other instance'],
    ['excluded redirect', { excludeRedirects: { vue: ['legacy'] } }, '3.0.0-require'],
    [
      'explicit alias',
      { hooks: { beforeResolve: (request) => (request === 'vue' ? 'vue2' : undefined) } },
      'other instance',
    ],
    [
      'delegated request',
      { hooks: { beforeResolve: (request) => (request === 'vue' ? null : undefined) } },
      '3.0.0-require',
    ],
  ] satisfies [string, Partial<PluginConfig>, string][])(
    'preserves a %s',
    async (_label, options, version) => {
      const app = fixture(true, '');
      expect(await bundle(app, tool, options, { vue2: remapAlias(app) })).toBe(version);
    },
  );
});

it('keeps a Vite alias for the host while linking the legacy importer to its own runtime', async () => {
  const app = fixture(false, '');
  const entry = join(app, 'entry.mjs');
  const hostAlias = join(app, 'host-vue.mjs');
  const outDir = join(app, 'dist');
  writeFileSync(hostAlias, 'export const version = "host-specific-entry";');
  writeFileSync(
    entry,
    'import { version as host } from "vue"; import { version as legacy } from "legacy"; export const version = { host, legacy };',
  );
  await build({
    root: app,
    configFile: false,
    logLevel: 'silent',
    plugins: [vitePlugin({ dependencies: ['legacy'], offline: true, strict: true })],
    resolve: { alias: { vue: hostAlias } },
    build: {
      lib: { entry, formats: ['cjs'], fileName: () => 'entry.cjs' },
      outDir,
    },
  });
  expect(require(join(outDir, 'entry.cjs')).version).toEqual({
    host: 'host-specific-entry',
    legacy: '2.7.16-import',
  });
});

it('rebuilds the Vite optimizer cache when only the redirect scope changes', async () => {
  const app = fixture(false, '');
  const optimize = async (exclude: boolean) =>
    optimizeDeps(
      await resolveConfig(
        {
          root: app,
          configFile: false,
          logLevel: 'silent',
          plugins: [
            vitePlugin({
              dependencies: ['legacy'],
              offline: true,
              strict: true,
              excludeRedirects: exclude ? { vue: ['legacy'] } : {},
            }),
          ],
          optimizeDeps: { include: ['legacy'], noDiscovery: true },
        },
        'serve',
      ),
      false,
    );
  const first = await optimize(false);
  const initial = await import(pathToFileURL(first.optimized.legacy!.file).href);
  expect(initial.version).toBe('2.7.16-import');
  expect((await optimize(false)).configHash).toBe(first.configHash);

  const next = await optimize(true);
  const changed = await import(pathToFileURL(next.optimized.legacy!.file).href + '?changed');
  expect(changed.version).toBe('3.0.0-import');
});

it('registers linked manifests outside the Vite root as configuration dependencies', async () => {
  const app = fixture(false, '');
  const config = await resolveConfig(
    {
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [vitePlugin({ dependencies: ['legacy'], offline: true, strict: true })],
    },
    'serve',
  );
  expect(config.configFileDependencies).toContain(
    join(app, '../packages/legacy/package.json').replace(/\\/g, '/'),
  );
});

describe.each(['webpack', 'vite'] as const)('linked aliases in %s', (tool) => {
  it.each([false, true])(
    'checks private pnpm peers in builds preserving symlinks=%s',
    async (preserveSymlinks) => {
      const app = fixture(false, '');
      const store = join(app, 'node_modules/.pnpm');
      const context = join(store, 'legacy@1.0.0_vue@3.0.0/node_modules');
      const legacy = join(context, 'legacy');
      const addonContext = join(store, '@sample+addon@1.0.0_vue@3.0.0/node_modules');
      const addon = join(addonContext, '@sample/addon');
      json(legacy, {
        name: 'legacy',
        version: '1.0.0',
        type: 'module',
        peerDependencies: { vue: '^2', '@sample/addon': '^1' },
      });
      json(addon, {
        name: '@sample/addon',
        version: '1.0.0',
        type: 'commonjs',
        peerDependencies: { vue: '^2' },
      });
      mkdirSync(join(context, '@sample'));
      symlinkSync(addon, join(context, '@sample/addon'), 'junction');
      for (const directory of [context, addonContext]) {
        symlinkSync(join(app, 'node_modules/vue'), join(directory, 'vue'), 'junction');
      }
      const entrySlot = join(app, 'node_modules/legacy');
      rmSync(entrySlot);
      symlinkSync(legacy, entrySlot, 'junction');
      writeFileSync(
        join(legacy, 'index.js'),
        'import addon from "@sample/addon"; export const version = addon.version;',
      );
      writeFileSync(join(addon, 'index.js'), 'exports.version = require("vue").version;');
      writeFileSync(
        join(app, 'entry.mjs'),
        'import { version as host } from "vue"; import { version as addon } from "legacy"; export const version = { host, addon };',
      );
      writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

      const hoisted = join(app, 'node_modules/@sample/addon');
      json(hoisted, { name: '@sample/addon', version: '1.0.0', type: 'module' });
      writeFileSync(join(hoisted, 'index.js'), 'export default { version: "host copy" };');
      const compiled = bundle(app, tool, {}, undefined, preserveSymlinks);
      if (preserveSymlinks) {
        await expect(compiled).rejects.toThrow(/PEER_PROVIDER_MISMATCH.*@sample\/addon/s);
      } else {
        await expect(compiled).resolves.toEqual({ host: '3.0.0-import', addon: '2.7.16-require' });
      }
    },
  );

  it.each([
    ['missing', 'index.js'],
    ['compatible', 'index.js'],
    ['wrong version', 'index.js'],
    ['wrong name', 'index.js'],
    ['wrong name', 'generated_node_modules/index.js'],
    ['unused', 'index.js'],
  ])('validates linked peer requests: %s from %s', async (variant, entry) => {
    const app = fixture(false, '');
    const linked = join(app, '../packages/legacy');
    json(linked, {
      name: 'legacy',
      version: '1.0.0',
      type: 'module',
      main: './' + entry,
      peerDependencies: { vue: '^3' },
    });
    rmSync(join(linked, 'node_modules/vue'));
    const importer = join(linked, entry);
    mkdirSync(dirname(importer), { recursive: true });
    if (variant === 'unused') {
      writeFileSync(importer, 'export const version = "peer not imported";');
      expect(await bundle(app, tool)).toBe('peer not imported');
      return;
    }
    writeFileSync(importer, 'export { version } from "vue";');
    if (variant === 'missing') {
      await expect(bundle(app, tool)).rejects.toThrow(/vue/);
      return;
    }

    const provider = join(app, '../custom-provider');
    const name = variant === 'wrong name' ? 'vue-fork' : 'vue';
    const version = variant === 'wrong version' ? '2.7.16' : '3.1.0';
    json(provider, { name, version, type: 'module' });
    const target = join(provider, 'entry.js');
    writeFileSync(target, `export const version = '${version}';`);
    const building = bundle(app, tool, {}, { vue: target });
    if (variant === 'compatible') {
      expect(await building).toBe('3.1.0');
    } else {
      await expect(building).rejects.toThrow(
        new RegExp(`PEER_PROVIDER_MISMATCH.*legacy requires vue@\\^3.*${name}@${version}`, 's'),
      );
    }
  });

  it('resolves aliases with the same module of options imported by the CLI', async () => {
    const app = fixture(false, '');
    const file = join(app, 'my-resolver-options.cjs');
    json(join(app, '../packages/legacy'), {
      name: 'legacy',
      version: '1.0.0',
      type: 'module',
      main: './index.js',
      peerDependencies: { vue: '>=2' },
    });
    writeFileSync(
      file,
      'module.exports = { dependencies: ["legacy"], peerOverrides: { legacy: { vue: "^2" } } };',
    );
    let report = '';
    const code = await runCli(
      ['doctor', '--config', file, '--root', app, '--offline', '--strict', '--json'],
      {
        stdout: (text) => {
          report += text;
        },
        stderr: (text) => {
          throw new Error(text);
        },
      },
    );
    expect(code).toBe(0);
    expect(JSON.parse(report).activeAliases).toEqual([
      expect.objectContaining({ aliasName: 'vue2' }),
    ]);
    const options = require(file) as DepsConflictResolverOptions;
    expect(await bundle(app, tool, options)).toBe('2.7.16-import');
  });

  it.each([false, true])(
    'resolves root and exported subpaths from the host: commonjs=%s',
    async (commonjs) => {
      for (const subpath of ['', '/feature']) {
        expect(await bundle(fixture(commonjs, subpath), tool)).toBe(
          `2.7.16-${subpath ? 'feature-' : ''}${commonjs ? 'require' : 'import'}`,
        );
      }
    },
  );

  it('continues to reject unexported subpaths', async () => {
    await expect(bundle(fixture(false, '/private.js'), tool)).rejects.toThrow();
  });

  it('isolates linked workspace instances and redirects the installed router alias to its peer', async () => {
    expect(await bundle(workspaceFixture(), tool)).toEqual({
      direct: ['2.7.16', '3.6.5', '2.7.16'],
      shared: ['2.7.16', '3.6.5', '2.7.16'],
      modern: ['3.5.0', '4.5.0', '3.5.0'],
      host: '3.5.0',
    });
  });

  it('uses one version for both requests to the same physical importer', async () => {
    const app = fixture(false, '');
    const modules = join(app, 'node_modules');
    symlinkSync(realpathSync(join(modules, 'legacy')), join(modules, 'legacy-alt'), 'junction');
    json(app, {
      name: 'app',
      dependencies: {
        legacy: '1.0.0',
        'legacy-alt': 'npm:legacy@1.0.0',
        vue: '3.0.0',
        vue2: 'npm:vue@2.7.16',
        'vue-newer': 'npm:vue@2.7.17',
      },
    });
    const newer = join(modules, 'vue-newer');
    json(newer, { name: 'vue', version: '2.7.17', type: 'module', main: './index.js' });
    writeFileSync(join(newer, 'index.js'), 'export const version = "2.7.17";');
    writeFileSync(
      join(app, 'entry.mjs'),
      [
        'import { version as first } from "legacy";',
        'import { version as second } from "legacy-alt";',
        'export const version = [first, second];',
      ].join('\n'),
    );
    writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

    expect(
      await bundle(app, tool, {
        dependencies: ['legacy', 'legacy-alt'],
        peerOverrides: { 'legacy-alt': { vue: '2.7.16 || ^3' } },
      }),
    ).toEqual(['2.7.16-import', '2.7.16-import']);
  });

  it('applies explicit include and exclude names outside the physical scope', async () => {
    const app = fixture(false, '');
    for (const name of ['manual-entry', '@sample/blocked']) {
      const directory = join(app, 'node_modules', name);
      json(directory, { name, version: '1.0.0', type: 'module', main: './index.js' });
      writeFileSync(join(directory, 'index.js'), 'export { version } from "vue/feature";');
    }
    writeFileSync(
      join(app, 'entry.mjs'),
      [
        'import { version as legacy } from "legacy";',
        'import { version as manual } from "manual-entry";',
        'import { version as blocked } from "@sample/blocked";',
        'import { version as host } from "vue";',
        'export const version = { legacy, manual, blocked, host };',
      ].join('\n'),
    );
    writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

    expect(
      await bundle(app, tool, {
        includeRedirects: { vue: ['manual-entry', '@sample/blocked'] },
        excludeRedirects: { vue: ['@sample/blocked'] },
      }),
    ).toEqual({
      legacy: '2.7.16-import',
      manual: '2.7.16-feature-import',
      blocked: '3.0.0-feature-import',
      host: '3.0.0-import',
    });
  });

  it.each(['peerDependencies', 'optionalDependencies'] as const)(
    'prunes nested descendants with host-compatible %s and isolates same-named importers',
    async (declaration) => {
      const app = realpathSync(mkdtempSync(join(tmpdir(), 'deps-host-descendant-')));
      roots.push(app);
      json(app, {
        name: 'app',
        dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.6.14' },
      });
      const modules = join(app, 'node_modules');
      const legacy = join(modules, 'legacy');
      const legacyModules = join(legacy, 'node_modules');
      const icons = join(legacyModules, 'modern-icons');
      const writePkg = (directory: string, manifest: object, code: string) => {
        json(directory, { type: 'module', main: './index.js', ...manifest });
        writeFileSync(join(directory, 'index.js'), code);
      };
      writePkg(
        join(modules, 'vue'),
        { name: 'vue', version: '3.5.0' },
        'export const v = "3.5.0";',
      );
      writePkg(
        join(modules, 'vue2'),
        { name: 'vue', version: '2.6.14' },
        'export const v = "2.6.14";',
      );
      for (const directory of [legacyModules, join(icons, 'node_modules')]) {
        writePkg(
          join(directory, 'shared-helper'),
          { name: 'shared-helper', version: '1.0.0' },
          'export { v as helper } from "vue";',
        );
      }
      writePkg(
        icons,
        {
          name: 'modern-icons',
          version: '1.0.0',
          dependencies: { 'shared-helper': '1.0.0' },
          [declaration]: { vue: '3.x' },
        },
        'import { v } from "vue"; import { helper } from "shared-helper"; export const icons = [v, helper];',
      );
      writePkg(
        legacy,
        {
          name: 'legacy',
          version: '1.0.0',
          dependencies: { 'modern-icons': '1.0.0', 'shared-helper': '1.0.0' },
          peerDependencies: { vue: '^2.0.0' },
        },
        'import { v } from "vue"; import { icons } from "modern-icons"; import { helper } from "shared-helper"; export const result = { legacy: v, icons, helper };',
      );
      writeFileSync(
        join(app, 'entry.mjs'),
        'import { result } from "legacy"; import { v as host } from "vue"; export const version = { ...result, host };',
      );
      writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

      expect(await bundle(app, tool)).toEqual({
        legacy: '2.6.14',
        icons: ['3.5.0', '3.5.0'],
        helper: '2.6.14',
        host: '3.5.0',
      });
    },
  );

  it('selects the compatible provider for a shared nested importer and keeps runtime self references', async () => {
    const app = realpathSync(mkdtempSync(join(tmpdir(), 'deps-shared-nested-importer-')));
    roots.push(app);
    json(app, {
      name: 'app',
      dependencies: {
        legacy: '1.0.0',
        recent: '1.0.0',
        vue: '3.5.0',
        vue26: 'npm:vue@2.6.14',
        vue27: 'npm:vue@2.7.16',
      },
    });
    const modules = join(app, 'node_modules');
    for (const [name, version] of [
      ['vue', '3.5.0'],
      ['vue26', '2.6.14'],
      ['vue27', '2.7.16'],
    ] as const) {
      const directory = join(modules, name);
      json(directory, {
        name: 'vue',
        version,
        type: 'module',
        exports: { '.': './index.js', './identity': './identity.js' },
      });
      writeFileSync(join(directory, 'index.js'), 'export { token } from "vue/identity";');
      writeFileSync(
        join(directory, 'identity.js'),
        `export const token = { version: '${version}' };`,
      );
    }
    for (const [name, range] of [
      ['legacy', '~2.6.0'],
      ['recent', '~2.7.0'],
    ] as const) {
      const directory = join(modules, name);
      json(directory, {
        name,
        version: '1.0.0',
        type: 'module',
        dependencies: { child: '1.0.0' },
        peerDependencies: { vue: range },
      });
      writeFileSync(
        join(directory, 'index.js'),
        'export { token } from "vue"; export { token as childToken } from "child";',
      );
    }
    const child = join(modules, 'legacy/node_modules/child');
    json(child, {
      name: 'child',
      version: '1.0.0',
      type: 'module',
      peerDependencies: { vue: '~2.7.0' },
    });
    writeFileSync(join(child, 'index.js'), 'export { token } from "vue/identity";');
    symlinkSync(child, join(modules, 'child'), 'junction');
    writeFileSync(
      join(app, 'entry.mjs'),
      [
        'import { token as host } from "vue";',
        'import { token as alias26 } from "vue26/identity";',
        'import { token as alias27 } from "vue27/identity";',
        'import { token as legacy, childToken } from "legacy";',
        'import { token as recent, childToken as secondChildToken } from "recent";',
        'export const version = {',
        '  versions: [host.version, legacy.version, recent.version, childToken.version],',
        '  isolated: host !== legacy && host !== recent && legacy !== recent,',
        '  sameInstances: legacy === alias26 && recent === alias27 && childToken === alias27 && secondChildToken === childToken,',
        '};',
      ].join('\n'),
    );
    writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

    expect(await bundle(app, tool, { dependencies: ['legacy', 'recent'] })).toEqual({
      versions: ['3.5.0', '2.6.14', '2.7.16', '2.7.16'],
      isolated: true,
      sameInstances: true,
    });
  });

  it('bundles a broad-peer package and its full physical subtree via peerOverrides', async () => {
    const app = realpathSync(mkdtempSync(join(tmpdir(), 'deps-peer-override-')));
    roots.push(app);
    json(app, {
      name: 'app',
      dependencies: { legacy: '1.0.0', vue: '3.5.0', vue2: 'npm:vue@2.6.14' },
    });
    const modules = join(app, 'node_modules');
    const writePkg = (directory: string, manifest: object, code: string) => {
      json(directory, { type: 'module', main: './index.js', ...manifest });
      writeFileSync(join(directory, 'index.js'), code);
    };
    writePkg(join(modules, 'vue'), { name: 'vue', version: '3.5.0' }, 'export const v = "3.5.0";');
    writePkg(
      join(modules, 'vue2'),
      { name: 'vue', version: '2.6.14' },
      'export const v = "2.6.14";',
    );
    writePkg(
      join(modules, 'broad-child'),
      { name: 'broad-child', version: '1.0.0', peerDependencies: { vue: '>=2.5.0' } },
      'import { v } from "vue"; export const child = v;',
    );
    writePkg(
      join(modules, 'legacy'),
      {
        name: 'legacy',
        version: '1.0.0',
        dependencies: { 'broad-child': '1.0.0' },
        peerDependencies: { vue: '>=2.5.17' },
      },
      'import { v } from "vue"; import { child } from "broad-child"; export const result = { root: v, child };',
    );
    writeFileSync(
      join(app, 'entry.mjs'),
      'import { result } from "legacy"; import { v as host } from "vue"; export const version = { ...result, host };',
    );
    writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

    expect(await bundle(app, tool, { peerOverrides: { legacy: { vue: '>=2.5.17 <3' } } })).toEqual({
      root: '2.6.14',
      child: '2.6.14',
      host: '3.5.0',
    });
  });

  it('bundles only the version matched by name@range peerOverrides when multiple majors coexist', async () => {
    const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'deps-versioned-peer-override-')));
    roots.push(workspace);
    json(workspace, { name: 'ws', private: true, workspaces: ['packages/*'] });
    const app = join(workspace, 'packages', 'app');
    const legacyShell = join(workspace, 'packages', 'legacy-shell');
    json(app, {
      name: 'app',
      dependencies: {
        legacy: '2.0.0',
        'legacy-shell': 'workspace:*',
        vue: '3.5.0',
        vue2: 'npm:vue@2.6.14',
      },
    });
    json(legacyShell, {
      name: 'legacy-shell',
      version: '1.0.0',
      type: 'module',
      main: './index.js',
      dependencies: { legacy: '1.2.0-beta.1' },
    });
    writeFileSync(
      join(legacyShell, 'index.js'),
      'import { version as v1 } from "legacy"; export const shellLegacy = v1;',
    );
    mkdirSync(join(app, 'node_modules'), { recursive: true });
    symlinkSync(legacyShell, join(app, 'node_modules', 'legacy-shell'), 'dir');

    const writePkg = (directory: string, manifest: object, code: string) => {
      json(directory, { type: 'module', main: './index.js', ...manifest });
      writeFileSync(join(directory, 'index.js'), code);
    };
    writePkg(
      join(app, 'node_modules', 'vue'),
      { name: 'vue', version: '3.5.0' },
      'export const v = "3.5.0";',
    );
    writePkg(
      join(app, 'node_modules', 'vue2'),
      { name: 'vue', version: '2.6.14' },
      'export const v = "2.6.14";',
    );
    writePkg(
      join(app, 'node_modules', 'legacy'),
      { name: 'legacy', version: '2.0.0', peerDependencies: { vue: '>=2.5.17' } },
      'import { v } from "vue"; export const version = v;',
    );
    writePkg(
      join(legacyShell, 'node_modules', 'legacy'),
      { name: 'legacy', version: '1.2.0-beta.1', peerDependencies: { vue: '>=2.5.17' } },
      'import { v } from "vue"; export const version = v;',
    );
    writeFileSync(
      join(app, 'entry.mjs'),
      'import { version as modern } from "legacy"; import { shellLegacy as old } from "legacy-shell"; import { v as host } from "vue"; export const version = { modern, old, host };',
    );
    writeFileSync(join(app, 'entry.cjs'), 'module.exports = require("./entry.mjs").version;');

    expect(
      await bundle(app, tool, {
        peerOverrides: { 'legacy@1.x': { vue: '>=2.5.17 <3' } },
      }),
    ).toEqual({
      modern: '3.5.0',
      old: '2.6.14',
      host: '3.5.0',
    });
  });
});

it('prebundles separate workspace instances with their matching peer providers', async () => {
  const app = workspaceFixture();
  const config = await resolveConfig(
    {
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [vitePlugin({ dependencies: ['legacy'], offline: true, strict: true })],
      optimizeDeps: {
        noDiscovery: true,
        include: ['legacy', 'shared-ui > legacy', 'modern-ui > legacy', 'vue'],
      },
    },
    'serve',
  );
  const { optimized } = await optimizeDeps(config, true);
  for (const [name, expected] of [
    ['legacy', ['2.7.16', '3.6.5', '2.7.16']],
    ['shared-ui > legacy', ['2.7.16', '3.6.5', '2.7.16']],
    ['modern-ui > legacy', ['3.5.0', '4.5.0', '3.5.0']],
  ] as const) {
    const module = await import(pathToFileURL(optimized[name]!.file).href);
    expect(module.versions).toEqual(expected);
  }
  const host = await import(pathToFileURL(optimized.vue!.file).href);
  expect(host.version).toBe('3.5.0');
});

it('formats workspace entry paths cleanly for Vite SSR auto configuration', async () => {
  const app = workspaceFixture();
  const config = await resolveConfig(
    {
      root: app,
      configFile: false,
      logLevel: 'silent',
      plugins: [vitePlugin({ dependencies: ['legacy'], ssr: 'auto', offline: true, strict: true })],
    },
    'serve',
  );
  expect(config.ssr.noExternal).toEqual(expect.arrayContaining(['legacy', 'shared-ui']));
  expect(config.ssr.optimizeDeps?.include).toEqual(
    expect.arrayContaining(['legacy', 'shared-ui > legacy']),
  );
  expect(config.ssr.optimizeDeps?.include).not.toContain('shared-ui');
});

it('bundles every SSR entry through an injected shared workspace package', async () => {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), 'deps-ssr-workspace-')));
  roots.push(workspace);
  writeFileSync(join(workspace, 'pnpm-workspace.yaml'), 'packages: [apps/*, packages/*]\n');
  const app = join(workspace, 'apps/host');
  const packages = new Map<string, string>();
  const entries = [
    ['left', { shared: 'workspace:*' }, 'export { default } from "shared";'],
    ['right', { shared: 'workspace:*' }, 'export { default } from "shared";'],
    ['shared', { legacy: '1.0.0' }, 'export { default } from "legacy";'],
  ] as const;
  for (const [name, dependencies, code] of entries) {
    const directory = join(workspace, 'node_modules/.pnpm', name, 'node_modules', name);
    json(directory, { name, version: '1.0.0', type: 'module', main: 'index.js', dependencies });
    writeFileSync(join(directory, 'index.js'), code);
    packages.set(name, directory);
  }
  const legacy = join(workspace, 'node_modules/.pnpm/legacy/node_modules/legacy');
  json(legacy, {
    name: 'legacy',
    version: '1.0.0',
    type: 'module',
    main: 'index.js',
    peerDependencies: { vue: '^2' },
  });
  writeFileSync(join(legacy, 'index.js'), 'export { version as default } from "vue";');
  packages.set('legacy', legacy);
  function link(owner: string, name: string): void {
    const modules = join(owner, 'node_modules');
    mkdirSync(modules, { recursive: true });
    symlinkSync(packages.get(name)!, join(modules, name), 'junction');
  }
  link(app, 'left');
  link(app, 'right');
  link(packages.get('left')!, 'shared');
  link(packages.get('right')!, 'shared');
  link(packages.get('shared')!, 'legacy');
  json(app, {
    name: 'host',
    dependencies: {
      left: 'workspace:*',
      right: 'workspace:*',
      vue: '3.5.0',
      vue2: 'npm:vue@2.7.16',
    },
  });
  for (const [name, version] of [
    ['vue', '3.5.0'],
    ['vue2', '2.7.16'],
  ] as const) {
    const directory = join(workspace, 'node_modules', name);
    json(directory, { name: 'vue', version, type: 'module', main: 'index.js' });
    writeFileSync(
      join(directory, 'index.js'),
      `export const version = ${JSON.stringify(version)};`,
    );
  }
  const entry = join(app, 'entry.mjs');
  writeFileSync(
    entry,
    'import left from "left"; import right from "right"; export const versions = [left, right];',
  );

  await build({
    root: app,
    configFile: false,
    logLevel: 'silent',
    plugins: [vitePlugin({ dependencies: ['legacy'], ssr: 'auto', offline: true, strict: true })],
    build: { ssr: entry, rollupOptions: { output: { entryFileNames: 'entry.mjs' } } },
  });
  const result = await import(pathToFileURL(join(app, 'dist/entry.mjs')).href);
  expect(result.versions).toEqual(['2.7.16', '2.7.16']);
});
