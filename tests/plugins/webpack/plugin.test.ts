import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DepsConflictResolverWebpackPlugin,
  createWebpackPlugin,
} from '../../../src/plugins/webpack';
import type { Compiler, Stats } from 'webpack';

// Mock resolver - 使用真正的 class 来模拟
const mockResolverInstance = {
  initialize: vi.fn(),
  invalidate: vi.fn(),
  getAnalysisResult: vi.fn(),
  getAliasPathMappings: vi.fn(),
  getOptions: vi.fn(),
  resolveModule: vi.fn(),
};

vi.mock('../../../src/core/resolver', () => ({
  assertSupportedOptions: vi.fn(),
  getResolverBuild: () => ({
    deferPeerProviderChecks: vi.fn(),
    peerProviderRequests: () => [],
    peerProviderCheck: () => undefined,
    redirect(request: string, importer?: string) {
      const target = mockResolverInstance.resolveModule(request, importer);
      return target ? { target, source: 'alias' } : null;
    },
    assertWatchCanWait: vi.fn(),
    async refreshForWatch() {
      if (mockResolverInstance.initialize.mock.calls.length > 0) mockResolverInstance.invalidate();
      await mockResolverInstance.initialize();
      return false;
    },
    snapshot: () => ({
      analysis: mockResolverInstance.getAnalysisResult(),
      providers: new Map(),
      watchFiles: undefined,
    }),
    closeWatch: vi.fn(),
  }),
  DepsConflictResolver: class MockDepsConflictResolver {
    constructor() {
      return mockResolverInstance;
    }
  },
}));

describe('Webpack Plugin', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('DepsConflictResolverWebpackPlugin', () => {
    const mockAnalysisResult = {
      aliasMappings: [
        {
          originalName: 'vue',
          aliasName: 'aliased-vue',
          resolvedVersion: '2.7.0',
          usedBy: ['some-package'],
          allDependents: ['some-package'],
          importerPaths: ['/test/node_modules/some-package'],
          installSpec: 'aliased-vue@npm:vue@2.7.0',
        },
      ],
      missingFirstLevelPeers: [],
      peerConflicts: [],
      analyzedDependencies: new Map(),
    };

    const mockAliasPathMappings = [
      { originalName: 'vue', aliasName: 'aliased-vue', path: '/test/node_modules/aliased-vue' },
    ];

    it('should create instance with config', () => {
      const plugin = new DepsConflictResolverWebpackPlugin({
        dependencies: ['vue'],
      });

      expect(plugin).toBeInstanceOf(DepsConflictResolverWebpackPlugin);
      expect(plugin.isInitialized()).toBe(false);
    });

    it('should return null resolver before initialization', () => {
      const plugin = new DepsConflictResolverWebpackPlugin({
        dependencies: ['vue'],
      });

      expect(plugin.getResolver()).toBeNull();
    });

    it('should return null analysis result before initialization', () => {
      const plugin = new DepsConflictResolverWebpackPlugin({
        dependencies: ['vue'],
      });

      expect(plugin.getAnalysisResult()).toBeNull();
    });

    it('should return empty alias config before initialization', () => {
      const plugin = new DepsConflictResolverWebpackPlugin({
        dependencies: ['vue'],
      });

      expect(plugin.getAliasConfig()).toEqual({});
    });

    describe('apply', () => {
      it('should register compiler hooks', () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });
        mockResolverInstance.resolveModule.mockReturnValue(null);

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        expect(mockCompiler.hooks.beforeRun.tapPromise).toHaveBeenCalled();
        expect(mockCompiler.hooks.watchRun.tapPromise).toHaveBeenCalled();
        expect(mockCompiler.hooks.normalModuleFactory.tap).toHaveBeenCalled();
        expect(mockCompiler.hooks.done.tap).toHaveBeenCalled();
      });

      it('accepts compilers without optional module cache hooks', () => {
        mockResolverInstance.getAliasPathMappings.mockReturnValue([]);
        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
          projectRoot: '/test',
        });
        const compiler = createMockCompiler();
        plugin.apply(compiler as unknown as Compiler);
        const setup = compiler.hooks.compilation.tap.mock.calls[0]![1];

        expect(() =>
          setup({ fileDependencies: new Set(), hooks: { succeedModule: { tap: vi.fn() } } }),
        ).not.toThrow();
      });

      it('should initialize on beforeRun', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        // 获取并执行 beforeRun callback
        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        const beforeRunCallback = beforeRunCall[1];
        await beforeRunCallback();

        expect(plugin.isInitialized()).toBe(true);
        expect(mockResolverInstance.initialize).toHaveBeenCalled();
      });

      it('should fail open when initialization rejects', async () => {
        const initializationError = new Error('resolver initialization failed');
        mockResolverInstance.initialize.mockRejectedValue(initializationError);
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;

        await expect(beforeRunCall[1]()).resolves.toBeUndefined();

        expect(errorSpy).toHaveBeenCalledTimes(1);
        expect(plugin.getAnalysisResult()).toBeNull();
        expect(plugin.isInitialized()).toBe(false);
        expect(plugin.getAliasConfig()).toEqual({});
      });

      it('initializes once on the first watch run', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        // 获取并执行 watchRun callback
        const watchRunCall = mockCompiler.hooks.watchRun.tapPromise.mock.calls[0]!;
        const watchRunCallback = watchRunCall[1];
        await watchRunCallback();

        expect(mockResolverInstance.initialize).toHaveBeenCalledTimes(1);
        expect(mockResolverInstance.invalidate).not.toHaveBeenCalled();
        expect(plugin.isInitialized()).toBe(true);
      });

      it('propagates initialization failures in strict mode', async () => {
        mockResolverInstance.initialize.mockRejectedValue(new Error('unresolved peer'));
        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['legacy'],
          strict: true,
        });
        const compiler = createMockCompiler();
        plugin.apply(compiler as unknown as Compiler);
        const beforeRun = compiler.hooks.beforeRun.tapPromise.mock.calls[0]![1];
        await expect(beforeRun()).rejects.toThrow('unresolved peer');
        expect(plugin.isInitialized()).toBe(false);
      });

      it('propagates unexpected failures while refreshing strict watch rules', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['legacy'],
          strict: true,
        });
        const compiler = createMockCompiler();
        plugin.apply(compiler as unknown as Compiler);
        await compiler.hooks.beforeRun.tapPromise.mock.calls[0]![1]();
        mockResolverInstance.invalidate.mockImplementationOnce(() => {
          throw new Error('Could not invalidate watch rules');
        });
        await expect(compiler.hooks.watchRun.tapPromise.mock.calls[0]![1]()).rejects.toThrow(
          'Could not invalidate watch rules',
        );
        expect(plugin.isInitialized()).toBe(false);
      });

      it('should refresh the resolver before each watch compilation', async () => {
        const events: string[] = [];
        mockResolverInstance.initialize.mockImplementation(async () => {
          events.push('initialize');
        });
        mockResolverInstance.invalidate = vi.fn(() => {
          events.push('invalidate');
        });
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        const watchRunCall = mockCompiler.hooks.watchRun.tapPromise.mock.calls[0]!;
        await watchRunCall[1]();

        expect(mockResolverInstance.invalidate).toHaveBeenCalledTimes(1);
        expect(mockResolverInstance.initialize).toHaveBeenCalledTimes(2);
        expect(events).toEqual(['initialize', 'invalidate', 'initialize']);
        expect(plugin.isInitialized()).toBe(true);
      });

      it('should get alias config after initialization', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        const aliasConfig = plugin.getAliasConfig();
        expect(aliasConfig['aliased-vue']).toBe('/test/node_modules/aliased-vue');
      });

      it('should handle beforeResolve for module requests', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });
        mockResolverInstance.resolveModule.mockReturnValue('aliased-vue');

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        // 初始化
        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        // 获取 normalModuleFactory 的 callback
        const nmfCall = mockCompiler.hooks.normalModuleFactory.tap.mock.calls[0]!;
        const nmfCallback = nmfCall[1];

        const mockNmf = {
          hooks: {
            beforeResolve: {
              tapAsync: vi.fn(),
            },
          },
        };

        nmfCallback(mockNmf);

        expect(mockNmf.hooks.beforeResolve.tapAsync).toHaveBeenCalled();

        const beforeResolveCall = mockNmf.hooks.beforeResolve.tapAsync.mock.calls[0]!;
        const beforeResolveCallback = beforeResolveCall[1];

        const resolveData = {
          request: 'vue',
          contextInfo: { issuer: '/some/file.js' },
          context: '/some',
        };

        const done = vi.fn();
        beforeResolveCallback(resolveData, done);

        expect(resolveData.request).toBe('aliased-vue');
        expect(done).toHaveBeenCalledOnce();
        mockResolverInstance.resolveModule.mockClear();
        beforeResolveCallback({ ...resolveData, request: 'vue-extras' }, done);
        expect(mockResolverInstance.resolveModule).not.toHaveBeenCalled();
      });

      it('should skip relative paths', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });
        mockResolverInstance.resolveModule.mockReturnValue(null);

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        const nmfCall = mockCompiler.hooks.normalModuleFactory.tap.mock.calls[0]!;
        const mockNmf = { hooks: { beforeResolve: { tapAsync: vi.fn() } } };
        nmfCall[1](mockNmf);

        const beforeResolveCallback = mockNmf.hooks.beforeResolve.tapAsync.mock.calls[0]![1];

        const resolveData = {
          request: './relative',
          contextInfo: { issuer: '/some/file.js' },
          context: '/some',
        };

        beforeResolveCallback(resolveData, vi.fn());

        expect(resolveData.request).toBe('./relative');
        expect(mockResolverInstance.resolveModule).not.toHaveBeenCalled();
      });

      it('should skip webpack internal requests', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });
        mockResolverInstance.resolveModule.mockReturnValue(null);

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        const nmfCall = mockCompiler.hooks.normalModuleFactory.tap.mock.calls[0]!;
        const mockNmf = { hooks: { beforeResolve: { tapAsync: vi.fn() } } };
        nmfCall[1](mockNmf);

        const beforeResolveCallback = mockNmf.hooks.beforeResolve.tapAsync.mock.calls[0]![1];

        const resolveData = {
          request: 'webpack/runtime',
          contextInfo: { issuer: '/some/file.js' },
          context: '/some',
        };

        beforeResolveCallback(resolveData, vi.fn());

        expect(mockResolverInstance.resolveModule).not.toHaveBeenCalled();
      });

      it('should handle done hook without errors', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        // 初始化
        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        // 获取 done hook callback
        const doneCall = mockCompiler.hooks.done.tap.mock.calls[0]!;
        const doneCallback = doneCall[1];

        const mockStats = {
          hasErrors: vi.fn().mockReturnValue(false),
        };

        // 应该不抛出错误
        expect(() => doneCallback(mockStats as unknown as Stats)).not.toThrow();
      });

      it('should skip done hook when has errors', async () => {
        mockResolverInstance.initialize.mockResolvedValue(undefined);
        mockResolverInstance.getAnalysisResult.mockReturnValue(mockAnalysisResult);
        mockResolverInstance.getAliasPathMappings.mockReturnValue(mockAliasPathMappings);
        mockResolverInstance.getOptions.mockReturnValue({
          projectRoot: '/test',
        });

        const plugin = new DepsConflictResolverWebpackPlugin({
          dependencies: ['vue'],
        });

        const mockCompiler = createMockCompiler();

        plugin.apply(mockCompiler as unknown as Compiler);

        const beforeRunCall = mockCompiler.hooks.beforeRun.tapPromise.mock.calls[0]!;
        await beforeRunCall[1]();

        const doneCall = mockCompiler.hooks.done.tap.mock.calls[0]!;
        const doneCallback = doneCall[1];

        const mockStats = {
          hasErrors: vi.fn().mockReturnValue(true),
        };

        expect(() => doneCallback(mockStats as unknown as Stats)).not.toThrow();
      });
    });
  });

  describe('createWebpackPlugin', () => {
    it('should create plugin instance', () => {
      const plugin = createWebpackPlugin({
        dependencies: ['vue'],
      });

      expect(plugin).toBeInstanceOf(DepsConflictResolverWebpackPlugin);
    });

    it('should create plugin with hooks', () => {
      const mockHook = vi.fn();
      const plugin = createWebpackPlugin({
        dependencies: ['vue'],
        hooks: {
          onAnalysisComplete: mockHook,
        },
      });

      expect(plugin).toBeInstanceOf(DepsConflictResolverWebpackPlugin);
    });
  });
});

// Helper function to create mock compiler
function createMockCompiler() {
  return {
    hooks: {
      compilation: { tap: vi.fn() },
      beforeRun: {
        tapPromise: vi.fn(),
      },
      watchRun: {
        tapPromise: vi.fn(),
      },
      normalModuleFactory: {
        tap: vi.fn(),
      },
      done: {
        tap: vi.fn(),
      },
    },
  };
}
