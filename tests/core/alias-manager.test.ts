import { describe, it, expect, beforeEach } from 'vitest';
import { AliasManager } from '../../src/core/alias-manager';
import type { PlannedAliasMapping } from '../../src/core/planning-types';
import type { ResolvedOptions } from '../../src/types';

const vueAlias: PlannedAliasMapping = {
  originalName: 'vue',
  aliasName: 'aliased-vue2',
  selection: { kind: 'verified' },
  resolvedVersion: '2.7.16',
  usedBy: ['package-a'],
  allDependents: ['package-a'],
  importerPaths: ['/project/node_modules/package-a'],
};

describe('AliasManager', () => {
  let aliasManager: AliasManager;
  let options: ResolvedOptions;

  beforeEach(() => {
    options = {
      dependencies: ['package-a'],
      projectRoot: '/project',
      autoInstall: true,
      packageManager: 'npm',
      registry: 'https://registry.npmjs.org',
      debug: false,
      aliasPrefix: 'aliased-',
      excludeRedirects: {},
      includeRedirects: {},
    };

    aliasManager = new AliasManager(options);
  });

  describe('resolveModule', () => {
    beforeEach(() => {
      aliasManager.initFromMappings([vueAlias]);
    });

    it.each([
      ['vue', 'aliased-vue2'],
      ['vue/compiler-sfc', 'aliased-vue2/compiler-sfc'],
    ])('redirects %s in the matching importer', (request, redirected) => {
      expect(
        aliasManager.resolveModule({
          request,
          importer: '/project/node_modules/package-a/index.js',
        }),
      ).toBe(redirected);
    });

    it('returns null when there is no importer', () => {
      expect(aliasManager.resolveModule({ request: 'vue' })).toBeNull();
    });

    it('returns null outside the importer scope', () => {
      expect(
        aliasManager.resolveModule({
          request: 'vue',
          importer: '/project/node_modules/unrelated-package/index.js',
        }),
      ).toBeNull();
    });
  });

  it('returns the alias path mapping', () => {
    aliasManager.initFromMappings([vueAlias]);

    expect(aliasManager.getAliasPathMappings()).toEqual([
      { aliasName: 'aliased-vue2', originalName: 'vue', path: expect.any(String) },
    ]);
  });

  it.each([
    ['Unix', '/project/node_modules/package-a', '/project/node_modules/package-a/index.js'],
    [
      'Windows',
      'C:/project/node_modules/package-a',
      'C:\\project\\node_modules\\package-a\\index.js',
    ],
    [
      'Unix scoped importer',
      '/project/node_modules/outer/node_modules/@scope/package',
      '/project/node_modules/outer/node_modules/@scope/package/index.js',
    ],
    [
      'Windows scoped importer',
      'C:/project/node_modules/outer/node_modules/@scope/package',
      'C:\\project\\node_modules\\outer\\node_modules\\@scope\\package\\index.js',
    ],
  ])('resolves scoped requests from a %s path', (_layout, scope, importer) => {
    aliasManager.initFromMappings([
      {
        originalName: '@kso/util',
        aliasName: 'aliased-kso-util',
        selection: { kind: 'verified' },
        resolvedVersion: '1.0.0',
        usedBy: ['package'],
        allDependents: ['package'],
        importerPaths: [scope],
      },
    ]);

    expect(aliasManager.resolveModule({ request: '@kso/util', importer })).toBe('aliased-kso-util');
    expect(aliasManager.resolveModule({ request: '@kso/util/helper', importer })).toBe(
      'aliased-kso-util/helper',
    );
  });

  describe('named overrides', () => {
    it('excludes named packages inside the physical scope and keeps other matches', () => {
      const manager = new AliasManager({
        ...options,
        excludeRedirects: { vue: ['pinia', 'vue-demi'] },
      });
      manager.initFromMappings([
        {
          ...vueAlias,
          usedBy: ['legacy-lib'],
          allDependents: ['legacy-lib', 'pinia', 'vue-demi'],
          importerPaths: [
            '/project/node_modules/legacy-lib',
            '/project/node_modules/pinia',
            '/project/node_modules/vue-demi',
          ],
        },
      ]);

      for (const name of ['pinia', 'vue-demi']) {
        expect(
          manager.explainResolution('vue', '/project/node_modules/' + name + '/index.js'),
        ).toMatchObject({
          reason: 'excluded',
          resolved: null,
        });
      }
      expect(
        manager.resolveModule({
          request: 'vue',
          importer: '/project/node_modules/legacy-lib/index.js',
        }),
      ).toBe('aliased-vue2');
    });

    it('redirects explicitly included packages outside the physical scope', () => {
      const manager = new AliasManager({
        ...options,
        includeRedirects: { vue: ['loose-semver-pkg', '@kmt/meeting-setting'] },
      });
      manager.initFromMappings([vueAlias]);

      for (const name of ['loose-semver-pkg', '@kmt/meeting-setting']) {
        expect(
          manager.resolveModule({
            request: 'vue',
            importer: '/project/node_modules/' + name + '/index.js',
          }),
        ).toBe('aliased-vue2');
      }
      expect(
        manager.resolveModule({
          request: 'vue',
          importer: '/project/node_modules/unrelated-pkg/index.js',
        }),
      ).toBeNull();
    });

    it('gives an explicit exclusion precedence over an inclusion', () => {
      const manager = new AliasManager({
        ...options,
        includeRedirects: { vue: ['shared-pkg'] },
        excludeRedirects: { vue: ['shared-pkg'] },
      });
      manager.initFromMappings([vueAlias]);

      expect(
        manager.explainResolution('vue', '/project/node_modules/shared-pkg/index.js'),
      ).toMatchObject({ reason: 'excluded', resolved: null });
    });
  });

  describe('nested scopes', () => {
    it('selects the mapping by importer instance regardless of mapping order', () => {
      const legacyRoot = '/project/node_modules/legacy-widget';
      const modernRoot = '/project/node_modules/modern-widget';
      const legacyCore = legacyRoot + '/node_modules/shared-core';
      const modernCore = modernRoot + '/node_modules/shared-core';
      const legacy = {
        ...vueAlias,
        usedBy: ['legacy-widget'],
        allDependents: ['legacy-widget', 'shared-core'],
        importerPaths: [legacyRoot, legacyCore],
      };
      const modern = {
        ...vueAlias,
        aliasName: 'aliased-vue3',
        resolvedVersion: '3.5.0',
        usedBy: ['modern-widget'],
        allDependents: ['modern-widget', 'shared-core'],
        importerPaths: [modernRoot, modernCore],
      };

      for (const mappings of [
        [legacy, modern],
        [modern, legacy],
      ]) {
        aliasManager.initFromMappings(mappings);

        expect(
          aliasManager.resolveModule({ request: 'vue', importer: legacyCore + '/index.js' }),
        ).toBe('aliased-vue2');
        expect(
          aliasManager.resolveModule({ request: 'vue', importer: modernCore + '/index.js' }),
        ).toBe('aliased-vue3');
      }
    });

    it('keeps an excluded nested package and its descendants out of the ancestor redirect', () => {
      const manager = new AliasManager({ ...options, excludeRedirects: { vue: ['pinia'] } });
      const legacy = '/project/node_modules/legacy-widget';
      const pinia = legacy + '/node_modules/pinia';
      const child = pinia + '/node_modules/pinia-child';
      manager.initFromMappings([
        {
          ...vueAlias,
          usedBy: ['legacy-widget'],
          allDependents: ['legacy-widget', 'pinia', 'pinia-child'],
          importerPaths: [legacy, pinia, child],
        },
      ]);

      for (const scope of [pinia, child]) {
        expect(manager.explainResolution('vue', scope + '/index.js')).toMatchObject({
          reason: 'excluded',
          resolved: null,
        });
      }
      expect(manager.resolveModule({ request: 'vue', importer: legacy + '/index.js' })).toBe(
        'aliased-vue2',
      );
    });

    it('leaves a same-named importer outside the recorded physical scope unmatched', () => {
      const legacy = '/project/node_modules/legacy-widget';
      const legacyCore = legacy + '/node_modules/shared-core';
      aliasManager.initFromMappings([
        {
          ...vueAlias,
          usedBy: ['legacy-widget'],
          allDependents: ['legacy-widget', 'shared-core'],
          importerPaths: [legacy, legacyCore],
        },
      ]);

      expect(
        aliasManager.resolveModule({ request: 'vue', importer: legacyCore + '/index.js' }),
      ).toBe('aliased-vue2');
      expect(
        aliasManager.explainResolution(
          'vue',
          '/project/node_modules/modern-widget/node_modules/shared-core/index.js',
        ),
      ).toMatchObject({ reason: 'unmatched', resolved: null });
    });
  });
});
