import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DepsConflictResolver, createResolver } from '../../src/core/resolver';
import { findProjectRoot } from '../../src/utils/fs';
import type { PlannedAliasMapping, PlannedAnalysisResult } from '../../src/core/planning-types';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function analysisWithAliases(aliasMappings: PlannedAliasMapping[] = []): PlannedAnalysisResult {
  return {
    analyzedDependencies: new Map(),
    peerConflicts: [],
    aliasMappings,
    missingFirstLevelPeers: [],
  };
}

// Mock 依赖模块
vi.mock('../../src/utils/fs', async () => {
  const actual = await vi.importActual<typeof import('../../src/utils/fs')>('../../src/utils/fs');
  return {
    ...actual,
    findProjectRoot: vi.fn(),
  };
});

// Project locking and cross-instance refresh are exercised against real files
// in preparation.test.ts; these tests isolate this resolver's lifecycle.
vi.mock('../../src/core/project-preparation', () => ({
  waitForProjectPreparation: async () => {},
  getProjectPreparation: () => ({ revision: 0, writing: false, observers: new Set() }),
  withProjectPreparation: async (
    _state: unknown,
    task: (markChanged: () => void) => Promise<unknown>,
  ) => task(() => {}),
}));

// 创建 mock EnvironmentDetector 实例
const mockEnvironmentDetector = {
  getDetectionResult: vi.fn(),
  getRegistryForPackageManager: vi.fn(),
};

vi.mock('../../src/core/environment-detector', () => ({
  createEnvironmentDetector: vi.fn(() => mockEnvironmentDetector),
}));

vi.mock('../../src/core/dependency-analyzer', () => ({
  createDependencyAnalyzer: vi.fn(() => ({
    analyze: vi.fn().mockResolvedValue(analysisWithAliases()),
  })),
}));

vi.mock('../../src/core/alias-manager', () => ({
  createAliasManager: vi.fn(() => ({
    initFromMappings: vi.fn(),
    clear: vi.fn(),
    resolveModule: vi.fn(),
    getAliasPathMappings: vi.fn().mockReturnValue([]),
  })),
}));

vi.mock('../../src/core/package-installer', () => ({
  createPackageInstaller: vi.fn(() => ({
    installAliases: vi.fn().mockResolvedValue({
      success: true,
      installed: [],
      reused: [],
      failed: [],
      errors: [],
    }),
  })),
}));

describe('DepsConflictResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findProjectRoot).mockReturnValue('/test/project');
    mockEnvironmentDetector.getDetectionResult.mockResolvedValue({
      packageManager: 'npm',
      detectedFrom: 'lockfile',
      rootDir: '/test/project',
    });
    mockEnvironmentDetector.getRegistryForPackageManager.mockResolvedValue(
      'https://registry.npmjs.org',
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('should create uninitialized instance with options', () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        projectRoot: '/test/project',
      });

      expect(resolver).toBeInstanceOf(DepsConflictResolver);
      expect(resolver.getAnalysisResult()).toBeNull();
    });
  });

  describe('initialize', () => {
    it('shares concurrent initialization work', async () => {
      const analysisResult = analysisWithAliases();
      let releaseAnalysis!: () => void;
      const analysisGate = new Promise<void>((resolve) => {
        releaseAnalysis = resolve;
      });
      let analysisStarted!: () => void;
      const analysisStartedGate = new Promise<void>((resolve) => {
        analysisStarted = resolve;
      });
      const analyze = vi.fn(() => {
        analysisStarted();
        return analysisGate.then(() => analysisResult);
      });
      const initFromMappings = vi.fn();
      const installAliases = vi.fn().mockResolvedValue({
        success: true,
        installed: [],
        reused: [],
        failed: [],
        errors: [],
      });
      const onAnalysisComplete = vi.fn();

      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createAliasManager } = await import('../../src/core/alias-manager');
      const { createPackageInstaller } = await import('../../src/core/package-installer');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({ analyze } as never);
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings,
        resolveModule: vi.fn(),
        getAliasPathMappings: vi.fn().mockReturnValue([]),
      } as never);
      vi.mocked(createPackageInstaller).mockReturnValue({ installAliases } as never);

      const resolver = new DepsConflictResolver(
        { dependencies: ['lodash'] },
        { onAnalysisComplete },
      );

      const first = resolver.initialize();
      const second = resolver.initialize();
      await analysisStartedGate;
      expect(analyze).toHaveBeenCalledTimes(1);
      releaseAnalysis();

      await Promise.all([first, second]);

      expect(createDependencyAnalyzer).toHaveBeenCalledTimes(1);
      expect(analyze).toHaveBeenCalledTimes(1);
      expect(initFromMappings).toHaveBeenCalledTimes(1);
      expect(onAnalysisComplete).toHaveBeenCalledTimes(1);
      expect(installAliases).toHaveBeenCalledTimes(1);
    });

    it('retries a failed generation on a later initialize call', async () => {
      const error = new Error('analysis failed');
      const analysisResult = analysisWithAliases();
      const analyze = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce(analysisResult);
      const initFromMappings = vi.fn();
      const installAliases = vi.fn().mockResolvedValue({
        success: true,
        installed: [],
        reused: [],
        failed: [],
        errors: [],
      });

      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createAliasManager } = await import('../../src/core/alias-manager');
      const { createPackageInstaller } = await import('../../src/core/package-installer');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({ analyze } as never);
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings,
        resolveModule: vi.fn(),
        getAliasPathMappings: vi.fn().mockReturnValue([]),
      } as never);
      vi.mocked(createPackageInstaller).mockReturnValue({ installAliases } as never);

      const resolver = new DepsConflictResolver({ dependencies: ['lodash'] });
      const first = resolver.initialize();
      const second = resolver.initialize();

      await expect(first).rejects.toBe(error);
      await expect(second).rejects.toBe(error);
      await resolver.initialize();

      expect(analyze).toHaveBeenCalledTimes(2);
      expect(resolver.getAnalysisResult()).toEqual(analysisResult);
    });

    it('refreshes redirect rules after invalidation', async () => {
      const legacy: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue2',
        installSpec: '',
        resolvedVersion: '2.7.0',
        usedBy: ['legacy-package'],
        allDependents: ['legacy-package'],
        importerPaths: ['/test/project/node_modules/legacy-package'],
      };
      const analyze = vi
        .fn()
        .mockResolvedValueOnce(analysisWithAliases([legacy]))
        .mockResolvedValueOnce(
          analysisWithAliases([{ ...legacy, aliasName: 'aliased-vue3', resolvedVersion: '3.4.0' }]),
        );
      const { createAliasManager } = await import('../../src/core/alias-manager');
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createAliasManager: createRealAliasManager } = await vi.importActual<
        typeof import('../../src/core/alias-manager')
      >('../../src/core/alias-manager');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({ analyze } as never);
      vi.mocked(createAliasManager).mockImplementation(createRealAliasManager);

      const resolver = new DepsConflictResolver({ dependencies: ['vue'], autoInstall: false });
      const importer = '/test/project/node_modules/legacy-package/index.js';
      await resolver.initialize();
      expect(resolver.resolveModule('vue', importer)).toBe('aliased-vue2');

      resolver.invalidate();
      expect(resolver.getAnalysisResult()).toBeNull();
      expect(resolver.resolveModule('vue', importer)).toBeNull();
      await resolver.initialize();

      expect(analyze).toHaveBeenCalledTimes(2);
      expect(resolver.resolveModule('vue', importer)).toBe('aliased-vue3');
    });

    it('rejects invalidation while initialization is running', async () => {
      let releaseAnalysis!: () => void;
      const analysisGate = new Promise<void>((resolve) => {
        releaseAnalysis = resolve;
      });
      const analyze = vi.fn(() => analysisGate.then(() => analysisWithAliases()));
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({ analyze } as never);

      const resolver = new DepsConflictResolver({ dependencies: ['lodash'] });
      const initialization = resolver.initialize();

      expect(() => resolver.invalidate()).toThrow('initialization is in progress');

      releaseAnalysis();
      await initialization;
    });

    it('rolls back analysis and redirect rules when the analysis hook fails', async () => {
      const error = new Error('analysis hook failed');
      const analysisResult = analysisWithAliases([
        {
          originalName: 'vue',
          aliasName: 'aliased-vue2',
          installSpec: 'aliased-vue2@npm:vue@2.7.0',
          resolvedVersion: '2.7.0',
          usedBy: ['legacy-package'],
          allDependents: ['legacy-package'],
          importerPaths: ['/test/project/node_modules/legacy-package'],
        },
      ]);
      const resolveModule = vi.fn().mockReturnValue('aliased-vue2');
      const clear = vi.fn(() => resolveModule.mockReturnValue(null));
      const analyze = vi.fn().mockResolvedValue(analysisResult);
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createAliasManager } = await import('../../src/core/alias-manager');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({ analyze } as never);
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings: vi.fn(),
        clear,
        resolveModule,
        getAliasPathMappings: vi.fn().mockReturnValue([]),
      } as never);

      const resolver = new DepsConflictResolver(
        { dependencies: ['vue'], autoInstall: false },
        { onAnalysisComplete: vi.fn().mockRejectedValue(error) },
      );

      await expect(resolver.initialize()).rejects.toBe(error);

      expect(resolver.getAnalysisResult()).toBeNull();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(
        resolver.resolveModule('vue', '/test/project/node_modules/legacy-package/index.js'),
      ).toBeNull();
    });

    it('rolls back analysis and redirect rules when installation fails', async () => {
      const error = new Error('installation failed');
      const analysisResult = analysisWithAliases([
        {
          originalName: 'vue',
          aliasName: 'aliased-vue2',
          installSpec: 'aliased-vue2@npm:vue@2.7.0',
          resolvedVersion: '2.7.0',
          usedBy: ['legacy-package'],
          allDependents: ['legacy-package'],
          importerPaths: ['/test/project/node_modules/legacy-package'],
        },
      ]);
      const resolveModule = vi.fn().mockReturnValue('aliased-vue2');
      const clear = vi.fn(() => resolveModule.mockReturnValue(null));
      const analyze = vi
        .fn()
        .mockResolvedValueOnce(analysisResult)
        .mockResolvedValue(analysisWithAliases());
      const installAliases = vi.fn().mockRejectedValueOnce(error).mockResolvedValue({
        success: true,
        installed: [],
        reused: [],
        failed: [],
        errors: [],
      });
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createAliasManager } = await import('../../src/core/alias-manager');
      const { createPackageInstaller } = await import('../../src/core/package-installer');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({ analyze } as never);
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings: vi.fn(),
        clear,
        resolveModule,
        getAliasPathMappings: vi.fn().mockReturnValue([]),
      } as never);
      vi.mocked(createPackageInstaller).mockReturnValue({ installAliases } as never);

      const resolver = new DepsConflictResolver({ dependencies: ['vue'] });

      await expect(resolver.initialize()).rejects.toBe(error);

      expect(resolver.getAnalysisResult()).toBeNull();
      expect(clear).toHaveBeenCalledTimes(1);
      expect(
        resolver.resolveModule('vue', '/test/project/node_modules/legacy-package/index.js'),
      ).toBeNull();
    });

    it('should initialize resolver successfully', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        projectRoot: '/test/project',
      });

      await resolver.initialize();

      expect(resolver.getAnalysisResult()).not.toBeNull();
    });

    it('should not reinitialize if already initialized', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        projectRoot: '/test/project',
      });

      await resolver.initialize();
      await resolver.initialize();

      expect(vi.mocked(findProjectRoot)).toHaveBeenCalledTimes(1);
    });

    it('should throw error when project root not found', async () => {
      vi.mocked(findProjectRoot).mockReturnValue(null);

      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        projectRoot: '/invalid/path',
      });

      await expect(resolver.initialize()).rejects.toThrow('Could not find package.json');
      expect(resolver.getAliasPathMappings()).toEqual([]);
    });

    it('should use process.cwd when projectRoot not specified', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
      });

      await resolver.initialize();

      expect(vi.mocked(findProjectRoot)).toHaveBeenCalledWith(process.cwd());
    });

    it('should auto-detect package manager when set to auto', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        packageManager: 'auto',
      });

      await resolver.initialize();

      expect(mockEnvironmentDetector.getDetectionResult).toHaveBeenCalled();
    });

    it('should use specified package manager', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        packageManager: 'pnpm',
      });

      await resolver.initialize();

      const options = resolver.getOptions();
      expect(options.packageManager).toBe('pnpm');
    });

    it('should use specified registry', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        registry: 'https://custom.registry.com',
      });

      await resolver.initialize();

      const options = resolver.getOptions();
      expect(options.registry).toBe('https://custom.registry.com');
    });

    it('should call onAnalysisComplete hook', async () => {
      const onAnalysisComplete = vi.fn();

      const resolver = new DepsConflictResolver(
        { dependencies: ['lodash'] },
        { onAnalysisComplete },
      );

      await resolver.initialize();

      expect(onAnalysisComplete).toHaveBeenCalled();
    });

    it('should skip auto-install when autoInstall is false', async () => {
      const { createPackageInstaller } = await import('../../src/core/package-installer');

      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        autoInstall: false,
      });

      await resolver.initialize();

      const mockInstaller = vi.mocked(createPackageInstaller).mock.results[0]?.value;
      expect(mockInstaller?.installAliases).not.toHaveBeenCalled();
    });
  });

  describe('resolveModule', () => {
    it('should delegate to alias manager', async () => {
      const { createAliasManager } = await import('../../src/core/alias-manager');
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings: vi.fn(),
        resolveModule: vi.fn().mockReturnValue('aliased-vue'),
        getAliasPathMappings: vi.fn().mockReturnValue([]),
      } as never);

      const resolver = new DepsConflictResolver({
        dependencies: ['vue'],
      });

      await resolver.initialize();

      const result = resolver.resolveModule('vue', '/some/importer.js');

      expect(result).toBe('aliased-vue');
    });

    it('should call beforeResolve hook', async () => {
      const beforeResolve = vi.fn().mockReturnValue('hooked-module');

      const resolver = new DepsConflictResolver({ dependencies: ['lodash'] }, { beforeResolve });

      await resolver.initialize();

      const result = resolver.resolveModule('lodash', '/importer.js');

      expect(beforeResolve).toHaveBeenCalledWith('lodash', '/importer.js');
      expect(result).toBe('hooked-module');
    });

    it('should continue normal resolution when hook returns undefined', async () => {
      const { createAliasManager } = await import('../../src/core/alias-manager');
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings: vi.fn(),
        resolveModule: vi.fn().mockReturnValue('aliased-vue'),
        getAliasPathMappings: vi.fn().mockReturnValue([]),
      } as never);

      const beforeResolve = vi.fn().mockReturnValue(undefined);

      const resolver = new DepsConflictResolver({ dependencies: ['vue'] }, { beforeResolve });

      await resolver.initialize();

      const result = resolver.resolveModule('vue', '/importer.js');

      expect(result).toBe('aliased-vue');
    });
  });

  describe('getAliasPathMappings', () => {
    it('should return alias path mappings', async () => {
      const mappings = [{ aliasName: 'aliased-vue', path: '/path/to/vue' }];
      const { createAliasManager } = await import('../../src/core/alias-manager');
      vi.mocked(createAliasManager).mockReturnValue({
        initFromMappings: vi.fn(),
        resolveModule: vi.fn(),
        getAliasPathMappings: vi.fn().mockReturnValue(mappings),
      } as never);

      const resolver = new DepsConflictResolver({
        dependencies: ['vue'],
      });

      await resolver.initialize();

      expect(resolver.getAliasPathMappings()).toEqual(mappings);
    });
  });

  describe('getAnalysisResult', () => {
    it('should return analysis result after initialization', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
      });

      await resolver.initialize();

      const result = resolver.getAnalysisResult();
      expect(result).toBeDefined();
      expect(result?.aliasMappings).toEqual([]);
    });
  });

  describe('getOptions', () => {
    it('should return a copy of options', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
        aliasPrefix: 'custom-',
      });

      await resolver.initialize();

      const options = resolver.getOptions();
      expect(options.aliasPrefix).toBe('custom-');
    });

    it('should include empty includeRedirects by default', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
      });

      await resolver.initialize();

      const options = resolver.getOptions();
      expect(options.includeRedirects).toEqual({});
    });

    it('should pass through user-provided includeRedirects', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['vue'],
        includeRedirects: { vue: ['@kmt/meeting-setting', '@rili/ui'] },
      });

      await resolver.initialize();

      const options = resolver.getOptions();
      expect(options.includeRedirects).toEqual({
        vue: ['@kmt/meeting-setting', '@rili/ui'],
      });
    });

    it('should include empty excludeRedirects by default', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
      });

      await resolver.initialize();

      const options = resolver.getOptions();
      expect(options.excludeRedirects).toEqual({});
    });
  });

  describe('installDependencies', () => {
    it('should throw error if not initialized', async () => {
      const resolver = new DepsConflictResolver({
        dependencies: ['lodash'],
      });

      await expect(resolver.installDependencies()).rejects.toThrow('Resolver not initialized');
    });

    it('should call onInstallComplete hook', async () => {
      const onInstallComplete = vi.fn();

      const resolver = new DepsConflictResolver(
        { dependencies: ['lodash'], autoInstall: false },
        { onInstallComplete },
      );

      await resolver.initialize();
      await resolver.installDependencies();

      expect(onInstallComplete).toHaveBeenCalled();
    });

    it('should pass only reused or installed mappings to onInstallComplete', async () => {
      const successfulMapping: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue2',
        installSpec: '',
        resolvedVersion: '2.7.16',
        usedBy: ['legacy-package'],
        allDependents: ['legacy-package'],
        importerPaths: ['/test/project/node_modules/legacy-package'],
      };
      const failedMapping: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue1',
        installSpec: 'aliased-vue1@npm:vue@1.7.0',
        resolvedVersion: '1.7.0',
        usedBy: ['very-legacy-package'],
        allDependents: ['very-legacy-package'],
        importerPaths: ['/test/project/node_modules/very-legacy-package'],
      };
      const analysisResult = analysisWithAliases([successfulMapping, failedMapping]);
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createPackageInstaller } = await import('../../src/core/package-installer');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({
        analyze: vi.fn().mockResolvedValue(analysisResult),
      } as never);
      vi.mocked(createPackageInstaller).mockReturnValue({
        installAliases: vi.fn().mockResolvedValue({
          success: false,
          installed: [],
          reused: ['aliased-vue2'],
          failed: ['aliased-vue1'],
          errors: ['install failed'],
        }),
      } as never);
      const onInstallComplete = vi.fn();
      const resolver = new DepsConflictResolver(
        { dependencies: ['vue'], autoInstall: true },
        { onInstallComplete },
      );

      await expect(resolver.initialize()).resolves.toBeUndefined();

      expect(onInstallComplete).toHaveBeenCalledWith([successfulMapping]);
    });

    it('should not infer unknown mappings as successful from an incomplete failed result', async () => {
      const knownMapping: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue2',
        installSpec: 'aliased-vue2@npm:vue@2.7.16',
        resolvedVersion: '2.7.16',
        usedBy: ['legacy-package'],
        allDependents: ['legacy-package'],
        importerPaths: ['/test/project/node_modules/legacy-package'],
      };
      const failedMapping: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue1',
        installSpec: 'aliased-vue1@npm:vue@1.7.0',
        resolvedVersion: '1.7.0',
        usedBy: ['very-legacy-package'],
        allDependents: ['very-legacy-package'],
        importerPaths: ['/test/project/node_modules/very-legacy-package'],
      };
      const analysisResult = analysisWithAliases([knownMapping, failedMapping]);
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createPackageInstaller } = await import('../../src/core/package-installer');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({
        analyze: vi.fn().mockResolvedValue(analysisResult),
      } as never);
      vi.mocked(createPackageInstaller).mockReturnValue({
        installAliases: vi.fn().mockResolvedValue({
          success: false,
          installed: [],
          reused: [],
          failed: ['aliased-vue1'],
          errors: ['install failed'],
        }),
      } as never);
      const onInstallComplete = vi.fn();
      const resolver = new DepsConflictResolver(
        { dependencies: ['vue'], autoInstall: true },
        { onInstallComplete },
      );

      await expect(resolver.initialize()).resolves.toBeUndefined();

      expect(onInstallComplete).toHaveBeenCalledWith([]);
    });

    it('should keep failed mappings out of active alias rules while retaining diagnostics', async () => {
      const successfulMapping: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue2',
        installSpec: 'aliased-vue2@npm:vue@2.7.16',
        resolvedVersion: '2.7.16',
        usedBy: ['legacy-package'],
        allDependents: ['legacy-package'],
        importerPaths: ['/test/project/node_modules/legacy-package'],
      };
      const failedMapping: PlannedAliasMapping = {
        originalName: 'vue',
        aliasName: 'aliased-vue1',
        installSpec: 'aliased-vue1@npm:vue@1.7.0',
        resolvedVersion: '1.7.0',
        usedBy: ['very-legacy-package'],
        allDependents: ['very-legacy-package'],
        importerPaths: ['/test/project/node_modules/very-legacy-package'],
      };
      const analysisResult = analysisWithAliases([successfulMapping, failedMapping]);
      const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
      const { createAliasManager } = await import('../../src/core/alias-manager');
      const { createPackageInstaller } = await import('../../src/core/package-installer');
      const { createAliasManager: createRealAliasManager } = await vi.importActual<
        typeof import('../../src/core/alias-manager')
      >('../../src/core/alias-manager');
      vi.mocked(createDependencyAnalyzer).mockReturnValue({
        analyze: vi
          .fn()
          .mockResolvedValueOnce(analysisResult)
          .mockResolvedValue({
            ...analysisResult,
            aliasMappings: [{ ...successfulMapping, installSpec: '' }, failedMapping],
          }),
      } as never);
      vi.mocked(createAliasManager).mockImplementation(createRealAliasManager);
      vi.mocked(createPackageInstaller).mockReturnValue({
        installAliases: vi.fn().mockResolvedValue({
          success: false,
          installed: ['aliased-vue2'],
          reused: [],
          failed: ['aliased-vue1'],
          errors: ['Alias collision'],
        }),
      } as never);

      const resolver = new DepsConflictResolver({ dependencies: ['vue'] });

      await expect(resolver.initialize()).resolves.toBeUndefined();

      expect(
        resolver.resolveModule('vue', '/test/project/node_modules/legacy-package/index.js'),
      ).toBe('aliased-vue2');
      expect(
        resolver.resolveModule('vue', '/test/project/node_modules/very-legacy-package/index.js'),
      ).toBeNull();
      expect(resolver.getDiagnostics()).toContainEqual(
        expect.objectContaining({ code: 'ALIAS_INSTALL_FAILED', aliases: ['aliased-vue1'] }),
      );
      expect(resolver.getAnalysisResult()?.aliasMappings).toEqual([
        { ...successfulMapping, installSpec: '' },
        failedMapping,
      ]);
    });

    it('should remove failed alias paths from successful importer scopes', async () => {
      const projectRoot = await fs.mkdtemp(
        join(tmpdir(), 'deps-conflict-resolver-cross-alias-collision-'),
      );
      const successfulAliasPath = join(projectRoot, 'node_modules', 'aliased-vue');
      const failedAliasPath = join(projectRoot, 'node_modules', 'aliased-vue-router');
      const consumerPath = join(projectRoot, 'node_modules', 'legacy-consumer');

      try {
        await fs.writeFile(
          join(projectRoot, 'package.json'),
          JSON.stringify({ name: 'cross-alias-host', version: '1.0.0' }),
          'utf8',
        );
        await fs.mkdir(successfulAliasPath, { recursive: true });
        await fs.writeFile(
          join(successfulAliasPath, 'package.json'),
          JSON.stringify({ name: 'vue', version: '2.7.16' }),
          'utf8',
        );
        await fs.mkdir(failedAliasPath, { recursive: true });
        await fs.writeFile(
          join(failedAliasPath, 'package.json'),
          JSON.stringify({ name: 'unrelated-package', version: '1.0.0' }),
          'utf8',
        );

        const successfulMapping: PlannedAliasMapping = {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          installSpec: 'aliased-vue@npm:vue@2.7.16',
          resolvedVersion: '2.7.16',
          usedBy: ['legacy-consumer'],
          allDependents: ['legacy-consumer'],
          importerPaths: [consumerPath, failedAliasPath],
        };
        const failedMapping: PlannedAliasMapping = {
          originalName: 'vue-router',
          aliasName: 'aliased-vue-router',
          installSpec: 'aliased-vue-router@npm:vue-router@3.6.0',
          resolvedVersion: '3.6.0',
          usedBy: ['legacy-consumer'],
          allDependents: ['legacy-consumer'],
          importerPaths: [consumerPath],
        };
        const analysisResult = analysisWithAliases([successfulMapping, failedMapping]);
        const { createDependencyAnalyzer } = await import('../../src/core/dependency-analyzer');
        const { createAliasManager } = await import('../../src/core/alias-manager');
        const { createPackageInstaller } = await import('../../src/core/package-installer');
        const { createAliasManager: createRealAliasManager } = await vi.importActual<
          typeof import('../../src/core/alias-manager')
        >('../../src/core/alias-manager');

        vi.mocked(createDependencyAnalyzer).mockReturnValue({
          analyze: vi
            .fn()
            .mockResolvedValueOnce(analysisResult)
            .mockResolvedValue({
              ...analysisResult,
              aliasMappings: [{ ...successfulMapping, installSpec: '' }, failedMapping],
            }),
        } as never);
        vi.mocked(createPackageInstaller).mockReturnValue({
          installAliases: vi.fn().mockResolvedValue({
            success: false,
            installed: ['aliased-vue'],
            reused: [],
            failed: ['aliased-vue-router'],
            errors: ['Alias collision'],
          }),
        } as never);
        vi.mocked(createAliasManager).mockImplementation(createRealAliasManager);
        vi.mocked(findProjectRoot).mockReturnValue(projectRoot);

        const resolver = new DepsConflictResolver({
          dependencies: ['legacy-consumer'],
          projectRoot,
        });
        await resolver.initialize();

        expect(resolver.resolveModule('vue', join(consumerPath, 'index.js'))).toBe('aliased-vue');
        expect(resolver.getAnalysisResult()?.aliasMappings[0]?.importerPaths).toEqual([
          consumerPath,
          failedAliasPath,
        ]);
        expect(resolver.resolveModule('vue', join(failedAliasPath, 'index.js'))).toBeNull();
      } finally {
        await fs.rm(projectRoot, { recursive: true, force: true });
      }
    });
  });
});

describe('createResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(findProjectRoot).mockReturnValue('/test/project');
    mockEnvironmentDetector.getDetectionResult.mockResolvedValue({
      packageManager: 'npm',
      detectedFrom: 'lockfile',
      rootDir: '/test/project',
    });
    mockEnvironmentDetector.getRegistryForPackageManager.mockResolvedValue(
      'https://registry.npmjs.org',
    );
  });

  it('should create initialized resolver and call hooks', async () => {
    const hooks = { onAnalysisComplete: vi.fn() };

    const resolver = await createResolver({ dependencies: ['lodash'] }, hooks);

    expect(resolver).toBeInstanceOf(DepsConflictResolver);
    expect(resolver.getAnalysisResult()).not.toBeNull();
    expect(hooks.onAnalysisComplete).toHaveBeenCalled();
  });
});
