import type {
  Compilation,
  Compiler,
  NormalModule,
  WebpackPluginInstance,
  ResolveData,
} from 'webpack';
import type { PluginConfig, AnalysisResult } from '../../types/index';
import {
  assertSupportedOptions,
  createPreparationResolver,
  getResolverBuild,
  type DepsConflictResolver,
} from '../../core/resolver';
import { projectAnalysis } from '../../core/analysis-projection';
import type { PlannedAnalysisResult } from '../../core/planning-types';
import type { VerifyPeerProvider } from '../../core/installed-peer-providers';
import { createLogger, type Logger } from '../../utils/logger';
import {
  isPathLikeRequest,
  isWebpackInternalRequest,
  requestPackageName,
} from '../../utils/module-request';
import { join } from 'node:path';

/**
 * Webpack 插件名称
 */
const PLUGIN_NAME = 'DepsConflictResolverWebpackPlugin';

/**
 * NormalModuleFactory 的类型
 * webpack 没有直接导出这个类型，通过 Compiler hooks 推断
 */
type NormalModuleFactory = Parameters<
  Parameters<Compiler['hooks']['normalModuleFactory']['tap']>[1]
>[0];

type RedirectBuildInfo = NonNullable<NormalModule['buildInfo']> & {
  depsConflictResolver?: string;
  depsConflictResolverRequests?: string[];
};
type ResolveOptions = NonNullable<ResolveData['resolveOptions']>;
type ResolveCallback = (error?: Error | null) => void;
type ProviderChecks = { alias?: VerifyPeerProvider; peer?: VerifyPeerProvider };

const emptyResolveOptions: ResolveOptions = {};

function eligible(request: string): boolean {
  return Boolean(request) && !isPathLikeRequest(request) && !isWebpackInternalRequest(request);
}

function moduleRequests(module: NormalModule): string[] {
  const requests = new Set<string>();
  const blocks: Array<Pick<NormalModule, 'blocks' | 'dependencies'>> = [module];
  while (blocks.length) {
    const block = blocks.pop()!;
    blocks.push(...block.blocks);
    for (const dependency of block.dependencies) {
      if (
        'request' in dependency &&
        typeof dependency.request === 'string' &&
        eligible(dependency.request)
      ) {
        requests.add(dependency.request);
      }
    }
  }
  return [...requests];
}

/**
 * 单个 Webpack 编译器的解析和 watch 状态
 *
 * 使用 compiler.hooks.normalModuleFactory 实现模块请求拦截
 * 相比 resolve 插件，这种方式更加直接和高效：
 * 1. 在模块工厂创建阶段就能拦截请求，时机更早
 * 2. 可以直接修改 request，不需要复杂的 resolve 链处理
 * 3. 更好的 TypeScript 类型支持
 * 4. 代码更简洁，易于维护
 */
class CompilerResolution {
  private readonly logger: Logger;
  private resolver: DepsConflictResolver | null = null;
  private analysisResult: PlannedAnalysisResult | null = null;
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private generation = 0;
  private aliasVersions: ReadonlyMap<string, string> = new Map();
  private targets: ReadonlySet<string> = new Set();
  private redirectOptions = new WeakMap<ResolveOptions, Map<string, ResolveOptions>>();

  constructor(private readonly config: PluginConfig & { projectRoot: string }) {
    this.logger = createLogger('webpack-plugin', config.debug === true);
  }

  /**
   * 初始化解析器
   */
  private initialize(compiler: Compiler): Promise<void> {
    if (this.initialized) {
      return Promise.resolve();
    }

    if (this.initPromise) {
      return this.initPromise;
    }

    return this.startInitialization(compiler);
  }

  /**
   * 开始新一轮初始化，并只在该 generation 成功后公开解析器状态。
   */
  private startInitialization(compiler: Compiler, watch = false): Promise<void> {
    const generation = ++this.generation;

    try {
      if (!this.resolver) {
        this.logger.debug('Initializing dependencies resolver...');

        const { hooks, ...resolverOptions } = this.config;
        this.resolver = createPreparationResolver(
          resolverOptions,
          { deferPeerProviderChecks: true },
          hooks,
        );
      }
    } catch (error) {
      this.analysisResult = null;
      this.initialized = false;
      this.logger.error('Error initializing dependencies resolver:', error);
      if (this.config.strict) return Promise.reject(error);
      return Promise.resolve();
    }

    const resolver = this.resolver;
    const build = getResolverBuild(resolver);
    this.initialized = false;
    const initialization = Promise.resolve()
      .then(async () => (watch ? build.refreshForWatch(compiler) : resolver.initialize()))
      .then((reused) => {
        if (generation !== this.generation || this.resolver !== resolver) {
          return;
        }
        if (reused) {
          this.initialized = true;
          return;
        }

        const { analysis, providers: aliasVersions } = build.snapshot();
        this.analysisResult = analysis;
        if (
          generation > 1 &&
          (aliasVersions.size !== this.aliasVersions.size ||
            [...aliasVersions].some(([name, version]) => this.aliasVersions.get(name) !== version))
        ) {
          // The compiler can cache every link in a provider's lookup path.
          // Purge filesystem reads when the provider changes, keeping module caches.
          compiler.inputFileSystem?.purge?.();
          this.redirectOptions = new WeakMap();
        }
        this.aliasVersions = aliasVersions;
        this.targets = new Set([
          ...resolver.getAliasPathMappings().map(({ originalName }) => originalName),
          ...build.peerProviderRequests(),
        ]);

        if (this.analysisResult && this.analysisResult.aliasMappings.length > 0) {
          this.logger.debug(`Planned ${this.analysisResult.aliasMappings.length} alias mappings`);

          if (this.config.debug) {
            this.logger.debug(
              'Alias mappings:',
              this.analysisResult.aliasMappings.map((m) => ({
                original: m.originalName,
                alias: m.aliasName,
                usedBy: m.usedBy,
                allDependents: m.allDependents,
              })),
            );
          }
        } else {
          this.logger.debug('No alias mappings planned');
        }

        this.initialized = true;
      })
      .catch((error: unknown) => {
        if (generation !== this.generation || this.resolver !== resolver) {
          return;
        }

        this.analysisResult = null;
        this.initialized = false;
        this.aliasVersions = new Map();
        this.targets = new Set();
        this.logger.error('Error initializing dependencies resolver:', error);
        if (this.config.strict) throw error;
      })
      .finally(() => {
        if (generation === this.generation && this.initPromise === initialization) {
          this.initPromise = null;
        }
      });

    this.initPromise = initialization;
    return initialization;
  }

  /**
   * 处理模块解析请求
   * 直接修改 resolveData.request 来实现重定向
   *
   * 注意：这里直接使用别名包名作为新的请求，而不是转换为文件系统路径
   * 因为 webpack 5 的 ESM 模式需要模块请求而不是目录路径
   */
  private handleResolve(resolveData: ResolveData): VerifyPeerProvider | undefined {
    const { request, contextInfo } = resolveData;

    // 跳过非模块请求（相对路径、绝对路径）
    if (!eligible(request)) return undefined;

    if (!this.resolver || !this.initialized) {
      return undefined;
    }

    const importer = contextInfo.issuer || resolveData.context;

    // 检查是否需要重定向
    if (!importer) {
      return undefined;
    }

    const redirect = getResolverBuild(this.resolver).redirect(request, importer);
    const resolvedModule = redirect?.target;

    if (!resolvedModule) {
      return undefined;
    }

    if (this.config.debug) {
      this.logger.debug(`Redirecting ${request} -> ${resolvedModule} (importer: ${importer})`);
    }

    // 直接使用解析后的模块名（别名包名），而不是转换为文件系统路径
    resolveData.request = resolvedModule;
    if (redirect.source === 'hook') return undefined;
    // Resolve the verified alias from the host, preserving Webpack's exports
    // and dependency-type conditions even for linked packages outside it.
    resolveData.context = this.resolver.getOptions().projectRoot;
    const alias = requestPackageName(resolvedModule);
    const version = alias && this.aliasVersions.get(alias);
    if (version) {
      const original = resolveData.resolveOptions ?? emptyResolveOptions;
      let versions = this.redirectOptions.get(original);
      if (!versions) this.redirectOptions.set(original, (versions = new Map()));
      let options = versions.get(version);
      if (!options) {
        // Webpack keys its native resolver cache by the request and these options.
        // Keep exports and dependency-type conditions, with a key for the verified provider.
        const updated = { ...original, unsafeCache: false, depsConflictResolverProvider: version };
        versions.set(version, (options = updated));
      }
      resolveData.resolveOptions = options;
    }
    return redirect.verify;
  }

  private moduleResolutionVersion(module: NormalModule, requests?: string[]): string {
    if (!this.initialized || !module.resource || !this.resolver || this.targets.size === 0)
      return '';
    // Webpack uses nameForCondition() as the issuer when resolving dependencies.
    let importer: string | undefined;
    let versions: string[] | undefined;
    const build = getResolverBuild(this.resolver);
    for (const request of requests ?? moduleRequests(module)) {
      if (!this.targets.has(requestPackageName(request))) continue;
      importer ??= module.nameForCondition?.() ?? module.resource;
      if (build.peerProviderCheck(request, importer)) {
        (versions ??= []).push(JSON.stringify([request, this.resolver.getResolutionFingerprint()]));
      }
      const decision = this.resolver.explainResolution(request, importer, { skipHook: true });
      if (!decision.resolved && decision.reason !== 'ambiguous') continue;
      (versions ??= []).push(
        JSON.stringify([
          request,
          decision.resolved,
          decision.aliases.map((alias) => this.aliasVersions.get(alias)),
        ]),
      );
    }
    return versions ? JSON.stringify(versions.sort()) : '';
  }

  apply(compiler: Compiler): void {
    this.logger.debug('Applying DepsConflictResolverWebpackPlugin...');

    let runPrepared = false;
    // Webpack creates a factory for each compilation, including child compilers.
    // The factory also identifies direct compile() calls that prepare lazily.
    const verifyBuild = new WeakMap<NormalModuleFactory, () => void>();
    const aliasFailures = new WeakMap<NormalModuleFactory, Error[]>();
    const pendingChecks = new WeakMap<NormalModuleFactory, Map<ResolveData, ProviderChecks>>();
    const guarded = Boolean(this.config.strict && compiler.hooks.afterCompile);
    const guardBuild = (factory: NormalModuleFactory) => {
      if (guarded && this.initialized && this.resolver && !verifyBuild.has(factory))
        verifyBuild.set(factory, getResolverBuild(this.resolver).guardGeneration());
    };
    const verifyAlias = (
      factory: NormalModuleFactory,
      verify: VerifyPeerProvider,
      resource?: string,
    ): boolean => {
      try {
        verify(resource);
        return true;
      } catch (error) {
        let failures = aliasFailures.get(factory);
        if (!failures) aliasFailures.set(factory, (failures = []));
        failures.push(error as Error);
        return false;
      }
    };
    compiler.hooks.afterCompile?.tap(PLUGIN_NAME, (compilation) => {
      const factory = compilation.params.normalModuleFactory;
      verifyBuild.get(factory)?.();
      const pending = pendingChecks.get(factory);
      if (pending?.size) {
        // Webpack can return a module directly (e.g. a resolve.alias=false
        // stub) and skip afterResolve. Check only redirects still outstanding.
        const ExternalModule = compiler.webpack?.ExternalModule;
        for (const [{ dependencies, ignoredModule }, { alias }] of pending) {
          if (!alias) continue;
          const dependency = dependencies[0];
          const module = dependency && compilation.moduleGraph.getModule(dependency);
          // IgnorePlugin marks ignored entries. Webpack may share their module.
          if (!module || ignoredModule?.identifier() === module.identifier()) continue;
          // Explicit externals delegate loading to the runtime.
          if (ExternalModule && module instanceof ExternalModule) continue;
          verifyAlias(factory, alias, (module as NormalModule).resource ?? module.identifier());
        }
      }
      pendingChecks.delete(factory);
      const failures = aliasFailures.get(factory);
      if (failures) compilation.errors.push(...failures);
    });
    if (this.config.strict) {
      const hasAliasFailures = (compilation: Compilation): boolean =>
        aliasFailures.has(compilation.params.normalModuleFactory) ||
        compilation.children.some(hasAliasFailures);
      // Webpack can emit on compilation errors in development and watch mode.
      compiler.hooks.shouldEmit?.tap({ name: PLUGIN_NAME, stage: -Infinity }, (compilation) => {
        return hasAliasFailures(compilation) ? false : undefined;
      });
    }
    compiler.hooks.beforeRun.tapPromise(PLUGIN_NAME, async () => {
      runPrepared = false;
      await this.initialize(compiler);
      runPrepared = true;
    });

    // 对于 watch 模式
    compiler.hooks.watchRun.tapPromise(PLUGIN_NAME, async () => {
      if (this.initPromise) {
        getResolverBuild(this.resolver!).assertWatchCanWait();
        await this.initPromise;
      }
      await this.startInitialization(compiler, true);
    });
    compiler.hooks.watchClose?.tap(PLUGIN_NAME, () => {
      if (this.resolver) getResolverBuild(this.resolver).closeWatch();
    });

    let legacyCacheHookInstalled = false;
    compiler.hooks.compilation.tap(PLUGIN_NAME, (compilation, params) => {
      if (guarded) guardBuild(params.normalModuleFactory);
      const watched = this.resolver && getResolverBuild(this.resolver).snapshot().watchFiles;
      for (const file of watched?.existing ?? this.analysisResult?.watchFiles ?? [])
        compilation.fileDependencies.add(file);
      for (const file of watched?.missing ?? []) compilation.missingDependencies?.add(file);
      const manifest = join(this.config.projectRoot, 'package.json');
      if (!watched?.missing.has(manifest)) compilation.fileDependencies.add(manifest);
      compilation.hooks.succeedModule.tap(PLUGIN_NAME, (module) => {
        if ('resource' in module && module.buildInfo) {
          const info = module.buildInfo as RedirectBuildInfo;
          const requests = this.targets.size ? moduleRequests(module as NormalModule) : undefined;
          info.depsConflictResolverRequests = requests;
          info.depsConflictResolver = this.moduleResolutionVersion(
            module as NormalModule,
            requests,
          );
        }
      });
      const hooks = compiler.webpack?.NormalModule?.getCompilationHooks?.(compilation);
      if (hooks?.needBuild) {
        hooks.needBuild.tapAsync(PLUGIN_NAME, (module, _context, callback) => {
          const info = module.buildInfo as RedirectBuildInfo | undefined;
          const previous = info?.depsConflictResolver ?? '';
          if (previous !== this.moduleResolutionVersion(module, info?.depsConflictResolverRequests))
            return callback(null, true);
          callback();
        });
      } else if (!legacyCacheHookInstalled && compiler.cache?.hooks?.get?.tap) {
        // Early Webpack 5 has no needBuild hook. Observe cache restoration
        // before its native build check; unchanged modules remain cached.
        compiler.cache.hooks.get.tap(
          { name: PLUGIN_NAME, stage: Number.NEGATIVE_INFINITY },
          (identifier, _etag, gotHandlers) => {
            if (!identifier.includes('Compilation/modules|')) return;
            gotHandlers.push((cached: NormalModule | undefined, callback) => {
              if (cached?.resource && typeof cached.invalidateBuild === 'function') {
                const info = cached.buildInfo as RedirectBuildInfo | undefined;
                if (
                  (info?.depsConflictResolver ?? '') !==
                  this.moduleResolutionVersion(cached, info?.depsConflictResolverRequests)
                )
                  cached.invalidateBuild();
              }
              callback();
            });
          },
        );
        legacyCacheHookInstalled = true;
      }
    });

    // 使用 normalModuleFactory 钩子拦截模块请求
    compiler.hooks.normalModuleFactory.tap(PLUGIN_NAME, (nmf: NormalModuleFactory) => {
      // Direct compile() calls do not run beforeRun. Share their preparation
      // within this factory and retry at the start of the next compilation.
      let preparation: Promise<void> | undefined;
      let ready = compiler.watchMode || (compiler.running && runPrepared);
      const checks = this.config.strict ? new Map<ResolveData, ProviderChecks>() : undefined;
      if (checks) {
        pendingChecks.set(nmf, checks);
        nmf.hooks.afterResolve?.tap({ name: PLUGIN_NAME, stage: Infinity }, (data) => {
          const check = checks.get(data);
          if (!check) return undefined;
          checks.delete(data);
          const resource = data.createData.resource;
          if (check.alias && !verifyAlias(nmf, check.alias, resource)) return false;
          check.peer?.(resource);
          return undefined;
        });
      }
      const fail = (error: unknown, callback: ResolveCallback) => {
        this.logger.error('Error during module resolution:', error);
        callback(this.config.strict ? (error as Error) : undefined);
      };
      const finish = (resolveData: ResolveData, callback: ResolveCallback) => {
        try {
          if (!ready) {
            guardBuild(nmf);
            ready = true;
          }
          if (
            (!guarded && this.config.strict) ||
            this.config.hooks?.beforeResolve ||
            (this.targets.size > 0 && this.targets.has(requestPackageName(resolveData.request)))
          ) {
            const peer =
              checks && this.resolver
                ? getResolverBuild(this.resolver).peerProviderCheck(
                    resolveData.request,
                    resolveData.contextInfo.issuer || resolveData.context,
                  )
                : undefined;
            const alias = this.handleResolve(resolveData);
            if (checks && (alias || peer)) {
              resolveData.cacheable = false;
              checks.set(resolveData, { alias, peer });
            }
          }
        } catch (error) {
          return fail(error, callback);
        }
        callback();
      };
      nmf.hooks.beforeResolve.tapAsync(PLUGIN_NAME, (resolveData, callback) => {
        if (ready || this.initialized) return finish(resolveData, callback);
        void (preparation ??= this.initialize(compiler)).then(
          () => finish(resolveData, callback),
          (error: unknown) => fail(error, callback),
        );
      });
    });

    // 在编译完成后输出信息
    compiler.hooks.done.tap(PLUGIN_NAME, (stats) => {
      if (!this.initialized || stats.hasErrors()) {
        return;
      }

      const activeCount = this.resolver?.getAliasPathMappings().length ?? 0;
      if (activeCount > 0) {
        this.logger.info(`Activated ${activeCount} alias mappings`);
      }
    });
  }

  getResolver(): DepsConflictResolver | null {
    return this.resolver;
  }

  getAnalysisResult(): AnalysisResult | null {
    return this.analysisResult && structuredClone(projectAnalysis(this.analysisResult));
  }

  getAliasConfig(): Record<string, string | false | string[]> {
    if (!this.resolver || !this.initialized) {
      return {};
    }

    try {
      // 将核心的 AliasPathMapping[] 转换为 Webpack 的别名格式
      const mappings = this.resolver.getAliasPathMappings();
      const aliases: Record<string, string | false | string[]> = {};
      for (const mapping of mappings) {
        aliases[mapping.aliasName] = mapping.path;
      }
      return aliases;
    } catch (error) {
      this.logger.error('Error reading alias configuration:', error);
      return {};
    }
  }

  isInitialized(): boolean {
    return this.initialized;
  }
}

export class DepsConflictResolverWebpackPlugin implements WebpackPluginInstance {
  private readonly compilers = new WeakSet<Compiler>();
  // Existing getters follow the first compiler this instance was applied to.
  private firstResolution?: CompilerResolution;

  constructor(private readonly config: PluginConfig) {
    assertSupportedOptions(config);
  }

  apply(compiler: Compiler): void {
    if (this.compilers.has(compiler)) return;
    const resolution = new CompilerResolution({
      ...this.config,
      projectRoot: this.config.projectRoot ?? compiler.context,
    });
    this.compilers.add(compiler);
    this.firstResolution ??= resolution;
    resolution.apply(compiler);
  }

  /**
   * 获取解析器实例
   */
  getResolver(): DepsConflictResolver | null {
    return this.firstResolution?.getResolver() ?? null;
  }

  /**
   * 获取分析结果
   */
  getAnalysisResult(): AnalysisResult | null {
    return this.firstResolution?.getAnalysisResult() ?? null;
  }

  /**
   * 获取别名配置
   * 返回 webpack 格式的别名映射
   */
  getAliasConfig(): Record<string, string | false | string[]> {
    return this.firstResolution?.getAliasConfig() ?? {};
  }

  /**
   * 检查是否已初始化
   */
  isInitialized(): boolean {
    return this.firstResolution?.isInitialized() ?? false;
  }
}

/**
 * 创建 Webpack 插件
 */
export function createWebpackPlugin(config: PluginConfig): DepsConflictResolverWebpackPlugin {
  return new DepsConflictResolverWebpackPlugin(config);
}

// 默认导出
export default DepsConflictResolverWebpackPlugin;
