import type {
  DepsConflictResolverOptions,
  ResolvedOptions,
  AnalysisResult,
  PluginHooks,
  AliasPathMapping,
  ResolverDiagnostic,
  ResolutionExplanation,
  InstallReport,
} from '../types/index';
import { DEFAULT_ALIAS_PREFIX, DEFAULT_NPM_REGISTRY } from '../constants';
import { bindLogScope, createLogger, withResolverLogging } from '../utils/logger';
import {
  assertProjectDirectory,
  clearPackageJsonCache,
  createFileSystemCache,
  findProjectRoot,
  withFileSystemCache,
} from '../utils/fs';
import {
  DependencyInputs,
  observedRealpath,
  withoutDependencyInputs,
  type PackageLookups,
} from '../utils/dependency-inputs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { createEnvironmentDetector, type EnvironmentDetector } from './environment-detector';
import { createDependencyAnalyzer } from './dependency-analyzer';
import { createPackageInstaller, PackageInstaller } from './package-installer';
import { NpmRegistryClient, type RegistryClient } from './registry-client';
import type {
  AliasScopeRequests,
  PlannedAliasMapping,
  PlannedAnalysisResult,
} from './planning-types';
import { ResolutionError } from './resolution-error';
import {
  getProjectPreparation,
  withProjectPreparation,
  waitForProjectPreparation,
  type ProjectPreparation,
  type PreparationObserver,
} from './project-preparation';
import { resolve as resolvePath } from 'node:path';
import { PreparationMetrics, type PreparationTimings } from '../utils/preparation-metrics';
import { requestPackageName } from '../utils/module-request';
import {
  type RequiredPeerProviderCheck,
  type VerifyPeerProvider,
} from './installed-peer-providers';
import {
  canReuseWatchSnapshot,
  collectWatchFiles,
  recoverWatchFiles,
  type WatchChanges,
  type WatchedFiles,
  type WatchSnapshot,
} from './dependency-watch';

import {
  compileActiveMappings,
  emptyDraft,
  generationDiagnostics,
  inspectGeneration,
  publishGeneration,
  setDraftAnalysis,
  type AnalyzedProject,
  type GenerationEvidence,
  type PublishedGeneration,
  type ResolutionDraft,
} from './resolution-generation';
import { completedMappings, prepareAliases } from './alias-preparation';
import { projectAliasMapping, projectAnalysis } from './analysis-projection';

const logger = createLogger('resolver');
const peerOverrideWarningScope = new AsyncLocalStorage<Set<string> | undefined>();

/**
 * 默认配置（不包含需要自动检测的字段）
 */
const DEFAULT_OPTIONS = {
  autoInstall: true,
  debug: false,
  aliasPrefix: DEFAULT_ALIAS_PREFIX,
} as const;

interface AnalysisCandidate extends AnalyzedProject {
  revision: number;
  key: string;
  inputs: DependencyInputs;
}

interface WatchCapture {
  key?: string;
  inputs?: DependencyInputs;
  recoveryRoot?: string;
  recoveryFiles?: readonly string[];
}

export interface ModuleRedirect {
  target: string;
  source: 'alias' | 'hook';
  /** Checks a strict automatic redirect against its published provider. */
  verify?: VerifyPeerProvider;
}

interface ResolverBuild {
  redirect(request: string, importer?: string): ModuleRedirect | null;
  peerProviderRequests(): readonly string[];
  peerProviderCheck(request: string, importer?: string): VerifyPeerProvider | undefined;
  guardGeneration(): () => void;
  assertWatchCanWait(): void;
  refreshForWatch(changes: WatchChanges): Promise<boolean>;
  closeWatch(): void;
  snapshot(): {
    analysis: PlannedAnalysisResult | null;
    scopeRequests?: AliasScopeRequests;
    providers: ReadonlyMap<string, string>;
    packageLookups?: PackageLookups;
    /** Physical lookup paths confirmed during analysis, before adding watch-only paths. */
    observedPackagePaths?: ReadonlyMap<string, string>;
    watchFiles: WatchedFiles | undefined;
  };
}

const buildAccess = Symbol();

interface PreparationProfile {
  includeNameProjection?: boolean;
  trackPackageLookups?: boolean;
  scopeRequests?: 'graph' | 'host';
  deferPeerProviderChecks?: boolean;
}

const preparationProfiles = new WeakMap<DepsConflictResolver, Readonly<PreparationProfile>>();

/** Capture the evidence needed by an adapter when creating its resolver. */
export function createPreparationResolver(
  options: DepsConflictResolverOptions,
  profile: PreparationProfile,
  hooks?: PluginHooks,
): DepsConflictResolver {
  const resolver = new DepsConflictResolver(options, hooks);
  preparationProfiles.set(resolver, { ...profile });
  return resolver;
}

/** Internal interface for bundler adapters. */
export function getResolverBuild(resolver: DepsConflictResolver): ResolverBuild {
  return resolver[buildAccess];
}

export function assertSupportedOptions(options: DepsConflictResolverOptions): void {
  if ('preparedPlan' in options) {
    throw new Error('preparedPlan has been removed. Use offline: true for read-only preparation.');
  }
}

function inputKey(options: DepsConflictResolverOptions): string | undefined {
  if (process.versions.pnp) return undefined;
  const {
    HOME,
    USERPROFILE,
    NODE_PATH,
    NPM_CONFIG_REGISTRY,
    npm_config_registry,
    YARN_NPM_REGISTRY_SERVER,
    YARN_RC_FILENAME,
  } = process.env;
  try {
    const data = JSON.stringify([
      options,
      process.cwd(),
      HOME,
      USERPROFILE,
      NODE_PATH,
      NPM_CONFIG_REGISTRY,
      npm_config_registry,
      YARN_NPM_REGISTRY_SERVER,
      YARN_RC_FILENAME,
    ]);
    return createHash('sha256').update(data).digest('hex');
  } catch {
    return undefined;
  }
}

/**
 * 依赖解析器
 * 整合所有核心模块，提供统一的 API
 */
export class DepsConflictResolver {
  private options!: ResolvedOptions;
  private userOptions: DepsConflictResolverOptions;
  private hooks: PluginHooks;

  private readonly metrics = new PreparationMetrics();
  private readonly fileSystemCache = createFileSystemCache(this.metrics);
  private readonly trackLockWait = (milliseconds: number) => {
    this.metrics.milliseconds.lockWait += milliseconds;
  };
  private installer: PackageInstaller | null = null;

  private startingDirectory?: string;
  private analysisCandidate: PlannedAnalysisResult | null = null;
  private published: PublishedGeneration | null = null;
  private initialized = false;
  private initializationPromise: Promise<void> | null = null;
  private installationPromise: Promise<void> | null = null;
  private preparing = false;
  private preparation: ProjectPreparation | null = null;
  private notificationScope?: AsyncLocalStorage<{ running: boolean }>;
  private snapshotGeneration = 0;
  private initialReplanNeeded = false;
  private recoveryWatchFiles?: WatchedFiles;
  private snapshotObserver: WeakRef<PreparationObserver> | null = null;
  private observedPeerOverrideWarnings?: Set<string>;
  private readonly refreshObservedSnapshot = () =>
    this.withPreparationContext(() =>
      peerOverrideWarningScope.run(this.observedPeerOverrideWarnings, () => this.refreshSnapshot()),
    );
  private readonly observer: PreparationObserver = {
    refresh: this.refreshObservedSnapshot,
  };

  readonly [buildAccess]: ResolverBuild = {
    redirect: (request, importer) => {
      const generation = this.published;
      const redirect = this.redirect(request, importer);
      if (redirect?.source === 'alias' && generation?.aliasVerifier) {
        redirect.verify = generation.aliasVerifier(request, importer, redirect.target);
      }
      return redirect;
    },
    peerProviderRequests: () => this.published?.peerVerifier?.requests ?? [],
    peerProviderCheck: (request, importer) =>
      this.published?.peerVerifier?.forRequest(requestPackageName(request), importer),
    guardGeneration: () => this.guardGeneration(),
    assertWatchCanWait: () => this.assertWatchCanWait(),
    refreshForWatch: (changes) => this.refreshForWatch(changes),
    closeWatch: () => this.closeWatch(),
    snapshot: () => {
      const generation = this.published;
      const packageLookups = generation?.rules.packageLookups;
      return {
        analysis: generation ? generation.rules.analysis : this.analysisCandidate,
        scopeRequests: generation?.rules.scopeRequests,
        providers: generation?.providers ?? new Map(),
        packageLookups: packageLookups && {
          ...packageLookups,
          paths: generation?.watch?.files.installedPaths ?? packageLookups.paths,
        },
        observedPackagePaths: packageLookups?.paths,
        watchFiles: this.watchedFiles(),
      };
    },
  };

  constructor(userOptions: DepsConflictResolverOptions, hooks: PluginHooks = {}) {
    assertSupportedOptions(userOptions);
    this.userOptions = userOptions;
    this.hooks = hooks;
  }

  /**
   * 解析配置，填充默认值（异步，支持自动检测）
   */
  private async resolveOptions(
    userOptions: DepsConflictResolverOptions,
    projectRoot: string,
    environment: EnvironmentDetector,
  ): Promise<ResolvedOptions> {
    const {
      packageManager: configuredManager,
      registry: configuredRegistry,
      peerOverrides,
    } = userOptions;
    const offline = userOptions.offline === true;
    let packageManager: 'npm' | 'yarn' | 'pnpm';
    if (!configuredManager || configuredManager === 'auto') {
      const detected = environment.getDetectionResult();
      packageManager = detected.packageManager;
      logger.debug(
        `Auto-detected package manager: ${packageManager} (from ${detected.detectedFrom})`,
      );
    } else {
      packageManager = configuredManager;
    }

    // 检测 registry
    let registry: string;
    if (!configuredRegistry) {
      registry = await environment.getRegistryForPackageManager(packageManager);
      if (registry !== DEFAULT_NPM_REGISTRY) {
        logger.debug('Detected a custom registry for package metadata');
      }
    } else {
      registry = configuredRegistry;
    }

    return {
      ...DEFAULT_OPTIONS,
      dependencies: userOptions.dependencies,
      projectRoot,
      packageManager,
      registry,
      ...(configuredRegistry && { registryOverride: configuredRegistry }),
      autoInstall: offline ? false : (userOptions.autoInstall ?? DEFAULT_OPTIONS.autoInstall),
      offline,
      strict: userOptions.strict ?? false,
      debug: userOptions.debug ?? DEFAULT_OPTIONS.debug,
      aliasPrefix: userOptions.aliasPrefix ?? DEFAULT_OPTIONS.aliasPrefix,
      excludeRedirects: userOptions.excludeRedirects ?? {},
      includeRedirects: userOptions.includeRedirects ?? {},
      peerOverrides: peerOverrides ? { ...peerOverrides } : {},
    };
  }

  /**
   * 初始化解析器
   */
  initialize(): Promise<void> {
    return this.initializePreparation();
  }

  private async initializePreparation(watch?: WatchCapture): Promise<void> {
    if (this.initialized) {
      if (this.preparation) await waitForProjectPreparation(this.preparation);
      this.snapshotCurrent();
      return;
    }

    const inputs = watch?.inputs;
    const initialize = () => this.initializeGeneration(watch);
    const initialization = (this.initializationPromise ??= this.runPreparation(() =>
      inputs ? inputs.record(initialize) : initialize(),
    ));
    try {
      await initialization;
    } catch (error) {
      // Only clear the promise that failed. A caller may have started a retry
      // after another concurrent caller observed the rejection.
      if (this.initializationPromise === initialization) {
        if (watch) {
          watch.recoveryFiles =
            this.published?.rules.analysis?.watchFiles ??
            watch.recoveryFiles ??
            this.analysisCandidate?.watchFiles;
        }
        this.initializationPromise = null;
        this.rollbackGeneration();
      }
      throw error;
    }
  }

  private watchKey(): string | undefined {
    if (this.hooks.onAnalysisComplete || this.hooks.onInstallComplete) return undefined;
    return inputKey(this.userOptions);
  }

  private assertWatchCanWait(): void {
    if (this.notificationScope?.getStore()?.running) {
      throw new Error(
        'Cannot refresh watch rules from an active preparation hook on the same resolver',
      );
    }
  }

  private async refreshForWatch(changes: WatchChanges): Promise<boolean> {
    const generation = this.published;
    const snapshot = generation?.watch?.snapshot;
    if (generation && snapshot && canReuseWatchSnapshot(snapshot, this.watchKey(), changes)) {
      try {
        if (await this.reuseWatchSnapshot(generation, snapshot)) return true;
      } catch {
        // A fresh preparation handles errors with the normal resolver policy.
      }
    }

    // Let an earlier caller finish its preparation, including notifications.
    // That caller receives its own error; this watch cycle gets a fresh attempt.
    while (true) {
      const pending =
        (this.initialized ? null : this.initializationPromise) ?? this.installationPromise;
      if (!pending) break;
      this.assertWatchCanWait();
      await pending.catch(() => undefined);
    }
    const previousFiles = this.watchedFiles();
    const key = this.watchKey();
    const capture: WatchCapture = {
      key,
      inputs: key === undefined ? undefined : new DependencyInputs(),
    };
    try {
      if (this.initialized) this.invalidate();
      await this.initializePreparation(capture);
    } catch (error) {
      const requestedRoot = resolvePath(this.userOptions.projectRoot ?? process.cwd());
      this.recoveryWatchFiles = this.withPreparationContext(() =>
        recoverWatchFiles(
          requestedRoot,
          capture.recoveryRoot,
          previousFiles,
          capture.recoveryFiles,
        ),
      );
      throw error;
    }
    return false;
  }

  private async reuseWatchSnapshot(
    generation: PublishedGeneration,
    snapshot: WatchSnapshot,
  ): Promise<boolean> {
    const preparation = this.preparation;
    if (!preparation || !this.initialized) return false;
    const isCurrent = () =>
      this.initialized &&
      !this.installationPromise &&
      this.published === generation &&
      snapshot.key === this.watchKey() &&
      !generation.invalidated &&
      this.snapshotCurrent();
    const reused = await withProjectPreparation(
      preparation,
      async () => {
        if (!isCurrent() || !this.metrics.measure('verify', () => snapshot.inputs.matches()))
          return false;
        // Build inputs can change an importer's path or owning manifest even
        // when the dependency analysis and its rules are still current.
        clearPackageJsonCache(this.fileSystemCache);
        generation.rules.matcher?.clearImporterCache();
        return true;
      },
      undefined,
      'read',
      this.trackLockWait,
    );
    if (!reused) return false;
    await waitForProjectPreparation(preparation);
    return isCurrent();
  }

  /**
   * 清理已完成的初始化状态，使下一次 initialize 创建新的分析 generation。
   *
   * 初始化尚未完成时不能失效当前 generation，否则并发调用者会观察到
   * 不一致的部分状态。
   */
  invalidate(): void {
    if (this.initializationPromise && !this.initialized) {
      throw new Error('Cannot invalidate while initialization is in progress');
    }
    if (this.installationPromise) {
      throw new Error('Cannot invalidate while installation is in progress');
    }

    this.initialized = false;
    this.initializationPromise = null;
    this.rollbackGeneration();
  }

  /**
   * 回滚未完成或已失效的 generation，确保外部不会观察到半成品规则。
   */
  private rollbackGeneration(): void {
    this.initialized = false;
    if (this.snapshotObserver) this.preparation?.observers.delete(this.snapshotObserver);
    this.snapshotObserver = null;
    this.recoveryWatchFiles = this.watchedFiles();
    const published = this.published;
    this.published = null;
    this.initialReplanNeeded = false;
    clearPackageJsonCache(this.fileSystemCache);
    this.snapshotGeneration++;
    published?.rules.matcher?.clear?.();
    this.startingDirectory = undefined;
    this.analysisCandidate = null;
    this.installer = null;
  }

  private withPreparationContext<T>(task: () => T): T {
    return withResolverLogging(this.userOptions.debug, () =>
      withoutDependencyInputs(() => withFileSystemCache(this.fileSystemCache, task)),
    );
  }

  private runPreparation(task: () => Promise<void>): Promise<void> {
    const warnedSelectors = new Set<string>();
    return this.withPreparationContext(() =>
      peerOverrideWarningScope.run(warnedSelectors, task),
    ).finally(() => {
      if (this.observedPeerOverrideWarnings === warnedSelectors) {
        this.observedPeerOverrideWarnings = undefined;
      }
    });
  }

  private async initializeGeneration(watch?: WatchCapture): Promise<void> {
    // A previous generation may repopulate IO caches during peer linkage or
    // adapter setup. Refresh before environment detection and the first read.
    clearPackageJsonCache();
    logger.debug('Initializing dependencies resolver...');

    // 验证项目根目录
    const projectRoot = resolvePath(this.userOptions.projectRoot ?? process.cwd());
    const validRoot = findProjectRoot(projectRoot);
    if (watch) watch.recoveryRoot = validRoot ?? projectRoot;
    if (!validRoot) {
      throw new Error(`Could not find package.json in ${projectRoot} or parent directories`);
    }

    if (validRoot !== projectRoot) {
      logger.debug(`Adjusted project root to: ${validRoot}`);
    }

    // 解析配置（包含自动检测）
    let physicalRoot = validRoot;
    try {
      physicalRoot = observedRealpath(validRoot);
    } catch {
      /* Retain the validated root. */
    }
    const environment = createEnvironmentDetector(physicalRoot, this.userOptions.offline);
    this.options = await this.metrics.measureAsync('environment', () =>
      this.resolveOptions(this.userOptions, physicalRoot, environment),
    );
    this.startingDirectory = projectRoot;

    // 初始化子模块
    this.installer = createPackageInstaller(this.options, () => {
      this.metrics.counts.packageManagerRuns++;
    });

    this.preparation = getProjectPreparation(this.options.projectRoot);

    const onAnalysisComplete = this.hooks.onAnalysisComplete;
    const candidate = onAnalysisComplete
      ? await this.notifyAnalysisComplete(this.preparation, onAnalysisComplete, environment)
      : undefined;

    const preparation = this.preparation;
    const prepare = async (
      analysis?: AnalysisCandidate,
      initialEnvironment?: EnvironmentDetector,
    ) => {
      // Keep the lock through installation and publication.
      const prepared = await withProjectPreparation(
        preparation,
        (markChanged) =>
          this.prepareInitialSnapshot(markChanged, initialEnvironment, analysis, watch),
        this.observer,
        this.options.autoInstall ? 'write' : 'read',
        this.trackLockWait,
      );
      await waitForProjectPreparation(preparation);
      return prepared;
    };
    // A user hook runs outside the lock and can change registry configuration.
    let prepared = await prepare(candidate, onAnalysisComplete ? undefined : environment);
    // A writer can introduce an alias that the observer cannot install under
    // the writer's lock. Give the initial preparation one chance to catch up.
    const replanned = this.initialReplanNeeded;
    if (replanned) prepared = await prepare();
    await this.notifyInstallComplete(prepared.rules);
    if (!replanned && this.initialReplanNeeded) await prepare();
    this.assertResolved(this.published?.rules);

    this.logDiagnostics();

    this.initialized = true;
    logger.debug('Preparation timings:', this.getTimings());
    logger.debug('Dependencies resolver initialized');
  }

  private async notifyAnalysisComplete(
    preparation: ProjectPreparation,
    hook: NonNullable<PluginHooks['onAnalysisComplete']>,
    environment: EnvironmentDetector,
  ): Promise<AnalysisCandidate | undefined> {
    const registryClient = new NpmRegistryClient(this.metrics, this.options, environment);
    const analyze = () => this.analyzeCurrent({ registryClient, includeNameProjection: true });
    const { result, candidate } = await withProjectPreparation(
      preparation,
      async () => {
        const key = inputKey(this.options);
        if (key === undefined) return { result: (await analyze()).result };
        const inputs = new DependencyInputs();
        const analysis = await inputs.record(analyze);
        const { result: analysisResult } = analysis;
        const reusable =
          inputs.reusable &&
          analysisResult.aliasMappings.every(({ selection }) => selection.kind === 'verified');
        return {
          result: analysisResult,
          candidate: reusable
            ? { ...analysis, inputs, key, revision: preparation.revision }
            : undefined,
        };
      },
      undefined,
      'read',
      this.trackLockWait,
    );
    // Keep the reusable candidate separate from user code. Hooks can also
    // prepare the same workspace, so the notification runs outside the lock.
    const observed = structuredClone(result);
    this.analysisCandidate = observed;
    await this.runPreparationHook(() => hook.call(this.hooks, projectAnalysis(observed)));
    return candidate;
  }

  private async prepareInitialSnapshot(
    markChanged: () => void,
    initialEnvironment: EnvironmentDetector | undefined,
    candidate?: AnalysisCandidate,
    watch?: WatchCapture,
  ): Promise<PublishedGeneration> {
    const draft = emptyDraft(this.published?.rules.installation);
    try {
      const environment =
        initialEnvironment ??
        createEnvironmentDetector(this.options.projectRoot, this.options.offline);
      if (
        !initialEnvironment &&
        this.options.packageManager === 'yarn' &&
        !this.options.registryOverride
      ) {
        clearPackageJsonCache();
        this.options.registry = await environment.getRegistryForPackageManager('yarn');
      }
      const registryClient = new NpmRegistryClient(this.metrics, this.options, environment);
      setDraftAnalysis(
        draft,
        candidate &&
          candidate.revision === this.preparation?.revision &&
          candidate.key === inputKey(this.options) &&
          candidate.inputs.matches()
          ? candidate
          : await this.analyzeCurrent({ clearCache: false, registryClient }),
      );
      this.assertResolved(draft, null);
      if (!this.options.autoInstall) {
        this.prepareWithoutInstallation(draft);
      } else {
        const installing = this.installGeneration(draft, markChanged, registryClient);
        this.installationPromise = installing;
        try {
          await installing;
        } finally {
          this.installationPromise = null;
        }
      }
      return this.observeSnapshot(draft, watch);
    } finally {
      if (watch && draft.analysis) watch.recoveryFiles = draft.analysis.watchFiles;
      clearPackageJsonCache();
    }
  }

  private watchedFiles(): WatchedFiles | undefined {
    return this.published?.watch?.files ?? this.recoveryWatchFiles;
  }

  private closeWatch(): void {
    this.recoveryWatchFiles = undefined;
    if (this.published?.watch) this.published = { ...this.published, watch: undefined };
  }

  /**
   * 安装所需依赖
   *
   * 安装策略（按用户需求）：
   * 1. 只自动安装「主工程已声明的依赖 & peerDeps 要求版本与主工程版本冲突」的别名版本
   * 2. 缺失的 peer 依赖（主工程未声明）：不自动安装，只警告
   * 3. 内部依赖冲突（子依赖之间的版本冲突）：不自动安装，只做编译时重定向
   *
   * 这样可以避免"什么依赖都自动安装"的问题，用户可以根据警告自行决定是否安装缺失的依赖
   */
  installDependencies(): Promise<void> {
    return (this.installationPromise ??= this.runPreparation(() =>
      this.prepareInstallation(),
    ).finally(() => {
      this.installationPromise = null;
    }));
  }

  private async prepareInstallation(): Promise<void> {
    if (
      (!this.initialized && !this.analysisCandidate && !this.published?.rules.analysis) ||
      !this.installer ||
      !this.preparation
    ) {
      throw new Error('Resolver not initialized. Call initialize() first.');
    }
    this.preparing = true;
    let prepared: PublishedGeneration;
    try {
      prepared = await withProjectPreparation(
        this.preparation,
        async (markChanged) => {
          const draft = emptyDraft(this.published?.rules.installation);
          try {
            const registryClient = new NpmRegistryClient(this.metrics, this.options);
            setDraftAnalysis(
              draft,
              await this.analyzeCurrent({ clearCache: false, registryClient }),
            );
            this.assertResolved(draft, null);
            if (!this.options.offline) {
              await this.installGeneration(draft, markChanged, registryClient);
            } else {
              this.prepareWithoutInstallation(draft);
            }
            return this.observeSnapshot(draft, undefined, true);
          } catch (error) {
            draft.activeMappings = [];
            draft.matcher = null;
            if (!(error instanceof ResolutionError && error.preparation)) {
              draft.installDiagnostics.push({
                code: 'PROJECT_STATE_CHANGED',
                severity: 'error',
                packageName: this.options.dependencies.join(', '),
                message: 'Could not prepare dependency rules: ' + String(error),
              });
            }
            this.captureSnapshot(draft, { invalidated: true });
            throw error;
          } finally {
            clearPackageJsonCache();
          }
        },
        this.observer,
        this.options.offline ? 'read' : 'write',
        this.trackLockWait,
      );
    } finally {
      this.preparing = false;
    }
    await waitForProjectPreparation(this.preparation);
    await this.notifyInstallComplete(prepared.rules);
    this.assertResolved(this.published?.rules);
    if (this.initialized) this.logDiagnostics();
  }

  private async analyzeCurrent({
    offline = this.options.offline,
    preparedAliases = [],
    clearCache = true,
    includeNameProjection,
    registryClient,
  }: {
    offline?: boolean;
    preparedAliases?: readonly PlannedAliasMapping[];
    clearCache?: boolean;
    includeNameProjection?: boolean;
    registryClient?: RegistryClient;
  } = {}): Promise<AnalyzedProject> {
    const profile = preparationProfiles.get(this);
    this.metrics.counts.analysisPasses++;
    clearPackageJsonCache();
    const analyzer = createDependencyAnalyzer(
      { ...this.options, offline },
      preparedAliases,
      registryClient ?? new NpmRegistryClient(this.metrics, this.options),
    );
    const checks: RequiredPeerProviderCheck[] = [];
    let scopeRequests: AliasScopeRequests | undefined;
    const analyze = () =>
      this.metrics.measureAsync('analysis', () =>
        analyzer.analyze({
          clearCache,
          includeNameProjection: includeNameProjection ?? profile?.includeNameProjection,
          includeHostScopeRequests: profile?.scopeRequests === 'host',
          captureScopeRequests: profile?.scopeRequests
            ? (requests) => {
                scopeRequests = requests;
              }
            : undefined,
          metrics: this.metrics,
          warnedPeerOverrideSelectors: peerOverrideWarningScope.getStore(),
          deferRequiredPeerCheck:
            this.options.strict && profile?.deferPeerProviderChecks
              ? (check) => checks.push(check)
              : undefined,
        }),
      );
    const packageLookups: PackageLookups | undefined = profile?.trackPackageLookups
      ? { paths: new Map(), missing: new Map() }
      : undefined;
    const result = await (packageLookups
      ? withFileSystemCache(this.fileSystemCache, analyze, packageLookups)
      : analyze());
    return {
      result,
      scopeRequests,
      packageLookups,
      peerProviderChecks: checks.length ? checks : undefined,
    };
  }

  private prepareWithoutInstallation(draft: ResolutionDraft): void {
    const mappings = draft.analysis!.aliasMappings;
    compileActiveMappings(
      draft,
      mappings.filter(({ selection }) => selection.kind === 'verified'),
      this.options,
      this.fileSystemCache,
    );
    for (const mapping of mappings) {
      if (mapping.selection.kind === 'install')
        draft.installDiagnostics.push({
          code: 'ALIAS_NOT_INSTALLED',
          severity: 'error',
          packageName: mapping.originalName,
          aliases: [mapping.aliasName],
          message: 'Alias is not active because installation is disabled: ' + mapping.aliasName,
        });
    }
  }

  private async installGeneration(
    draft: ResolutionDraft,
    markChanged: () => void,
    registryClient: RegistryClient,
  ): Promise<void> {
    const { active, blocked } = await prepareAliases(draft, {
      dependencies: this.options.dependencies,
      markChanged,
      install: (planned) =>
        this.metrics.measureAsync('install', () => this.installer!.installAliases(planned)),
      analyze: (success, preparedAliases) =>
        this.analyzeCurrent({
          offline: !success || this.options.offline,
          preparedAliases,
          clearCache: false,
          registryClient,
        }),
    });
    compileActiveMappings(draft, active, this.options, this.fileSystemCache, blocked);
  }

  private observeSnapshot(
    draft: ResolutionDraft,
    watch?: WatchCapture,
    refreshWatch = false,
  ): PublishedGeneration {
    // A refresh during preparation shares the warnings of the run that published this snapshot.
    this.observedPeerOverrideWarnings = peerOverrideWarningScope.getStore();
    this.initialReplanNeeded = false;
    if (!this.snapshotObserver) {
      // A writer can refresh this resolver from another entry point's scope.
      this.observer.refresh = bindLogScope(this.refreshObservedSnapshot);
      this.snapshotObserver = new WeakRef(this.observer);
      this.preparation!.observers.add(this.snapshotObserver);
    }
    return this.captureSnapshot(draft, { watch, refreshWatch });
  }

  private async refreshSnapshot(): Promise<void> {
    const current = this.published;
    if (!current) return;
    if (current.invalidated) {
      this.published = { ...current, revision: this.preparation!.revision };
      return;
    }
    const generation = this.snapshotGeneration;
    let invalidated = false;
    let draft = emptyDraft(current.rules.installation);
    let evidence: GenerationEvidence | undefined;
    try {
      try {
        const analysis = await this.analyzeCurrent({
          offline: true,
          preparedAliases: current.rules.activeMappings,
          clearCache: false,
        });
        if (generation !== this.snapshotGeneration) return;
        this.initialReplanNeeded = false;
        if (!this.options.offline) {
          for (const diagnostic of analysis.result.diagnostics ?? []) {
            if (diagnostic.code !== 'OFFLINE_ALIAS_MISSING') continue;
            this.initialReplanNeeded = !this.initialized && this.options.autoInstall;
            diagnostic.code = 'PROJECT_STATE_CHANGED';
            diagnostic.message =
              'Another preparation changed the project and no verified alias for ' +
              diagnostic.packageName +
              ' is installed';
          }
        }
        setDraftAnalysis(draft, analysis);
        compileActiveMappings(
          draft,
          analysis.result.aliasMappings.filter(({ selection }) => selection.kind === 'verified'),
          this.options,
          this.fileSystemCache,
        );
        evidence = this.inspectDraft(draft);
        if (this.initialized && current.signature !== evidence.signature) {
          invalidated = true;
          evidence = undefined;
          compileActiveMappings(draft, [], this.options, this.fileSystemCache);
          draft.installDiagnostics.push({
            code: 'PROJECT_STATE_CHANGED',
            severity: 'error',
            packageName: this.options.dependencies.join(', '),
            message:
              'Another preparation changed active dependency rules. Call invalidate() and initialize() before building again.',
          });
        }
      } catch (error) {
        if (generation !== this.snapshotGeneration) return;
        this.initialReplanNeeded = false;
        invalidated = true;
        evidence = undefined;
        draft = emptyDraft(current.rules.installation);
        draft.installDiagnostics.push({
          code: 'PROJECT_STATE_CHANGED',
          severity: 'error',
          packageName: this.options.dependencies.join(', '),
          message: 'Cannot refresh dependency rules after another installation: ' + String(error),
        });
      }
      this.captureSnapshot(draft, { invalidated, evidence, refreshWatch: true });
    } finally {
      clearPackageJsonCache();
    }
  }

  private inspectDraft(draft: ResolutionDraft): GenerationEvidence {
    return this.metrics.measure('verify', () => inspectGeneration(draft, this.options));
  }

  private captureSnapshot(
    draft: ResolutionDraft,
    {
      watch,
      refreshWatch = false,
      invalidated = false,
      evidence = this.inspectDraft(draft),
    }: {
      watch?: WatchCapture;
      refreshWatch?: boolean;
      invalidated?: boolean;
      evidence?: GenerationEvidence;
    },
  ): PublishedGeneration {
    const generation = publishGeneration(
      draft,
      evidence,
      this.preparation!.revision,
      this.options.strict ?? false,
      this.fileSystemCache,
      invalidated,
    );
    const previous = this.watchedFiles();
    const files =
      watch || (refreshWatch && previous)
        ? collectWatchFiles(this.options.projectRoot, this.preparation!.owner, {
            analysis: generation.rules.analysis,
            entries: this.options.dependencies,
            activeAliases: generation.rules.activeMappings,
            scopeRequests: generation.rules.scopeRequests,
            failed: !!generation.error,
            installedPaths: generation.rules.packageLookups?.paths,
            previous,
          })
        : undefined;
    const snapshot =
      watch?.inputs?.reusable && watch.key !== undefined && watch.key === this.watchKey()
        ? { key: watch.key, inputs: watch.inputs }
        : undefined;
    // Publish the observations together with the analysis and matcher that used them.
    this.analysisCandidate = null;
    this.recoveryWatchFiles = files ? undefined : previous;
    return (this.published = { ...generation, watch: files && { files, snapshot } });
  }

  private async notifyInstallComplete({
    analysis,
    installation,
  }: Readonly<ResolutionDraft>): Promise<void> {
    const hook = this.hooks.onInstallComplete;
    if (!installation || !analysis || !hook) return;
    const completed = completedMappings(analysis.aliasMappings, installation);
    await this.runPreparationHook(() =>
      hook.call(this.hooks, structuredClone(completed.map(projectAliasMapping))),
    );
    // A hook can queue more preparation work while the lock is released.
    await waitForProjectPreparation(this.preparation!);
  }

  private async runPreparationHook(hook: () => void | Promise<void>): Promise<void> {
    const scope = (this.notificationScope ??= new AsyncLocalStorage());
    const notification = { running: true };
    try {
      await scope.run(notification, hook);
    } finally {
      notification.running = false;
    }
  }

  private snapshotCurrent(): boolean {
    if (!this.preparation) return true;
    if (
      this.preparation.writing ||
      this.preparing ||
      this.published?.revision !== this.preparation.revision
    ) {
      if (this.options.strict) {
        throw this.projectChanged(
          'Dependency preparation is changing this project; wait for preparation to finish before resolving modules',
        );
      }
      return false;
    }
    if (this.options.strict && this.published?.error) throw this.published.error;
    return true;
  }

  private guardGeneration(): () => void {
    this.snapshotCurrent();
    const revision = this.preparation?.revision;
    const generation = this.snapshotGeneration;
    const fingerprint = this.published?.signature;
    const directory = this.startingDirectory;
    return () => {
      if (
        revision !== this.preparation?.revision ||
        generation !== this.snapshotGeneration ||
        fingerprint !== this.published?.signature
      ) {
        throw this.projectChanged('Dependencies changed during compilation. Run the build again.');
      }
      this.snapshotCurrent();
      if (directory) assertProjectDirectory(directory);
    };
  }

  private projectChanged(message: string): ResolutionError {
    return new ResolutionError([
      {
        code: 'PROJECT_STATE_CHANGED',
        severity: 'error',
        packageName: this.options.dependencies.join(', '),
        message,
      },
    ]);
  }

  private logDiagnostics(): void {
    const diagnostics = this.visibleDiagnostics();
    const unresolved = diagnostics.filter(({ severity }) => severity === 'error');
    if (unresolved.length > 0) {
      logger.debug('Unresolved dependency diagnostics:', unresolved);
      const conditions = unresolved.length === 1 ? 'condition' : 'conditions';
      const codes = [...new Set(unresolved.map(({ code }) => code))].join(', ');
      logger.warn(
        `Dependency preparation found ${unresolved.length} unresolved ${conditions} (${codes}). Inspect getDiagnostics() or run doctor for details.`,
      );
    }

    const warnings = new Map<string, Set<string>>();
    for (const diagnostic of diagnostics) {
      if (
        diagnostic.severity === 'warning' &&
        (diagnostic.code === 'SHARED_PEER_CONTEXT' ||
          diagnostic.code === 'PEER_PROVIDER_MISMATCH' ||
          diagnostic.code === 'ALIAS_PEER_UNSATISFIED' ||
          diagnostic.code === 'TRANSITIVE_PEER_CONFLICT')
      ) {
        const key = diagnostic.code + '\0' + diagnostic.packageName;
        const messages = warnings.get(key) ?? new Set<string>();
        messages.add(`[${diagnostic.code}] ${diagnostic.message}`);
        warnings.set(key, messages);
      }
    }
    for (const messages of warnings.values()) {
      const [first] = messages;
      if (messages.size > 1) {
        logger.warn(`${first} (${messages.size} observations. Run doctor for details.)`);
      } else {
        logger.warn(first);
      }
    }
  }

  /**
   * 解析模块请求
   * @returns 解析后的模块名，如果不需要重定向则返回 null
   */
  resolveModule(request: string, importer?: string): string | null {
    return this.redirect(request, importer)?.target ?? null;
  }

  private redirect(request: string, importer?: string): ModuleRedirect | null {
    const matcher = this.published?.rules.matcher;
    if (!this.initialized || !this.snapshotCurrent() || !matcher) {
      return null;
    }

    // 检查钩子
    if (this.hooks.beforeResolve) {
      const hookResult = this.hooks.beforeResolve(request, importer);
      if (hookResult !== undefined) {
        return hookResult === null ? null : { target: hookResult, source: 'hook' };
      }
    }

    const target = matcher.resolveModule({ request, importer });
    return target === null ? null : { target, source: 'alias' };
  }

  /**
   * 获取别名路径映射
   * 返回当前准备快照记录的别名安装目录，供调用方转换为构建工具的配置格式。
   */
  getAliasPathMappings(): AliasPathMapping[] {
    if (!this.initialized || !this.snapshotCurrent()) {
      return [];
    }

    return this.published?.aliasPaths.map((mapping) => ({ ...mapping })) ?? [];
  }

  /** Stable identity of the active rules and their installed providers. */
  getResolutionFingerprint(): string {
    return this.initialized && this.snapshotCurrent() ? (this.published?.signature ?? '') : '';
  }

  /**
   * 获取分析结果
   */
  getAnalysisResult(): AnalysisResult | null {
    const analysis = this.published ? this.published.rules.analysis : this.analysisCandidate;
    return analysis && structuredClone(projectAnalysis(analysis));
  }

  private visibleDiagnostics(): ResolverDiagnostic[] {
    return this.published
      ? generationDiagnostics(this.published.rules)
      : (this.analysisCandidate?.diagnostics ?? []);
  }

  /** Inspect unresolved conditions without parsing logs. */
  getDiagnostics(): ResolverDiagnostic[] {
    return structuredClone([
      ...(this.initialized && this.preparation && (this.preparation.writing || this.preparing)
        ? [
            {
              code: 'PROJECT_STATE_CHANGED' as const,
              severity: 'error' as const,
              packageName: this.options.dependencies.join(', '),
              message: 'Dependency preparation is in progress; wait before resolving modules',
            },
          ]
        : []),
      ...this.visibleDiagnostics(),
    ]);
  }

  private assertResolved(
    draft: Readonly<ResolutionDraft> | undefined,
    installation: InstallReport | null = draft?.installation ?? null,
  ): void {
    if (!this.options.strict || !draft) return;
    const diagnostics = generationDiagnostics(draft);
    if (!diagnostics.some(({ severity }) => severity === 'error')) return;
    const preparation = structuredClone({
      aliases: draft.analysis?.aliasMappings.map(projectAliasMapping) ?? [],
      diagnostics,
      installation,
    });
    throw new ResolutionError(
      preparation.diagnostics.filter(({ severity }) => severity === 'error'),
      preparation,
    );
  }

  /** Explain a request; skipHook permits side-effect-free cache validation. */
  explainResolution(
    request: string,
    importer?: string,
    options: { skipHook?: boolean } = {},
  ): ResolutionExplanation {
    const matcher = this.published?.rules.matcher;
    if (!this.initialized || !this.snapshotCurrent() || !matcher) {
      return {
        request,
        importer,
        resolved: null,
        reason: 'inactive',
        aliases: [],
        matchedPaths: [],
      };
    }
    if (!options.skipHook && this.hooks.beforeResolve) {
      const resolved = this.hooks.beforeResolve(request, importer);
      if (resolved !== undefined) {
        return { request, importer, resolved, reason: 'hook', aliases: [], matchedPaths: [] };
      }
    }
    return matcher.explainResolution(request, importer);
  }

  getInstallResult(): InstallReport | null {
    const installation = this.published?.rules.installation ?? null;
    return (
      installation && {
        ...installation,
        installed: [...installation.installed],
        reused: [...installation.reused],
        failed: [...installation.failed],
        errors: [...installation.errors],
      }
    );
  }

  /**
   * 获取配置
   */
  getOptions(): ResolvedOptions {
    return { ...this.options };
  }

  /** Cumulative preparation statistics, including repeated analysis during watch. */
  getTimings(): PreparationTimings {
    return this.metrics.snapshot();
  }
}

/**
 * 创建依赖解析器实例
 */
export async function createResolver(
  options: DepsConflictResolverOptions,
  hooks?: PluginHooks,
): Promise<DepsConflictResolver> {
  const resolver = new DepsConflictResolver(options, hooks);
  await resolver.initialize();
  return resolver;
}
