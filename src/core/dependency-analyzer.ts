import { join } from 'node:path';
import type {
  DependencyInfo,
  PackageJson,
  ResolvedOptions,
  AnalysisResult,
  ResolverDiagnostic,
} from '../types/index';
import { createLogger } from '../utils/logger';
import {
  canonicalPath,
  readPackageJsonCached,
  findPackagePath,
  clearPackageJsonCache,
} from '../utils/fs';
import type { PreparationMetrics } from '../utils/preparation-metrics';
import { captureNameProjection } from './analysis-projection';
import { createWorkspaceDetector, WorkspaceDetector } from './workspace-detector';
import { InstalledAliasInventory, type InstalledAlias } from './installed-alias-inventory';
import {
  compare,
  satisfies,
  isValidRange,
  isValidVersion,
  rangesIntersect,
  findIntersection,
  findBestVersion,
} from '../utils/semver';
import {
  getRuntimeDependencySpec,
  matchesProvider,
  parseNpmAlias,
  resolveDependencyRequirement,
} from '../utils/version-spec';
import {
  findInvalidPeerOverrideKeys,
  getEffectivePeerDependencies,
  type EffectivePeerEntry,
} from '../utils/peer-overrides';
import { NpmRegistryClient, type RegistryClient } from './registry-client';
import {
  buildInstalledDependencyGraph,
  getInstalledDependency,
  type InstalledDependencyGraph,
  type InstalledPackageNode,
} from './dependency-graph';

import {
  createConsumerPeerLookup,
  planAliasPeerLinks,
  type AliasPeerLinks,
  type ConsumerPeerLookup,
} from './alias-peer-resolver';
import { validateSharedPeerContexts } from './shared-peer-contexts';
import {
  delegatesPeerProvider,
  hasPrivatePeerProvider,
  validateInstalledPeerProviders,
  type RequiredPeerProviderCheck,
} from './installed-peer-providers';
import {
  findClosedPeerProvider,
  getRedirectedPeerRequests,
  projectAliasScopes,
  recordScopeRequestNames,
} from './scope-projection';
import type {
  AliasGroup,
  PhysicalPeerConflict,
  PhysicalPeerRequest,
  PlannedAlias,
  PlannedAliasMapping,
  PlannedAnalysisResult,
} from './planning-types';

const logger = createLogger('dependency-analyzer');
const MAX_PEER_PLAN_ATTEMPTS = 64;
const MAX_PEER_REGISTRY_LOOKUPS = 8;

function peerPlanKey(plans: PlannedAlias[]): string {
  return JSON.stringify(plans.map(({ mapping }) => [mapping.aliasName, mapping.resolvedVersion]));
}

function groupRequestsByImporter(
  requests: readonly PhysicalPeerRequest[],
): Map<string, PhysicalPeerRequest[]> {
  const byImporter = new Map<string, PhysicalPeerRequest[]>();
  for (const request of requests) {
    const group = byImporter.get(request.packagePath);
    if (group) group.push(request);
    else byImporter.set(request.packagePath, [request]);
  }
  return byImporter;
}

function commonVersionIndices(left: Set<number>, right: Set<number>): Set<number> {
  return left === right ? left : new Set([...left].filter((index) => right.has(index)));
}

type PeerRedirects = (peerName: string) => readonly PlannedAliasMapping[];

type PeerCompatibility = 'compatible' | 'unresolved' | 'consumer-mismatch';

interface PlannedPeerRequests {
  all: readonly PhysicalPeerRequest[];
  redirected: readonly PhysicalPeerRequest[];
  sharedImporterRanges: ReadonlyMap<string, readonly string[]>;
}

interface EntryPeerRequest {
  request: PhysicalPeerRequest;
  ownerPath: string;
}

export class DependencyAnalyzer {
  private aliasInventory: InstalledAliasInventory | null = null;
  private readonly workspaceDetector: WorkspaceDetector;
  /** 当前 analyze 使用的按安装路径区分的依赖图 */
  private dependencyGraph: InstalledDependencyGraph | null = null;
  private readonly peerAliasRequests = new Map<string, PlannedPeerRequests>();
  /** 注册表访问适配器（可注入以支持离线分析和确定性测试） */
  private registryClient: RegistryClient;
  private diagnostics: ResolverDiagnostic[] = [];
  private watchFiles = new Set<string>();

  constructor(
    private readonly options: ResolvedOptions,
    private readonly mainPackageJson: PackageJson,
    /** 可选：注册表访问适配器（主要用于离线分析和测试） */
    registryClient: RegistryClient = new NpmRegistryClient(undefined, options),
    private readonly preparedAliases: readonly PlannedAliasMapping[] = [],
  ) {
    this.registryClient = registryClient;
    this.workspaceDetector = createWorkspaceDetector(options.projectRoot, this.watchFiles);
  }

  private readVisibleManifest(packageName: string, baseDir: string): PackageJson | null {
    const packagePath = findPackagePath(packageName, baseDir);
    if (!packagePath) return null;
    this.watchFiles.add(join(canonicalPath(packagePath), 'package.json'));
    return readPackageJsonCached(packagePath);
  }

  /**
   * 分析依赖并找出冲突
   */
  async analyze(options?: {
    clearCache?: boolean;
    includeNameProjection?: boolean;
    metrics?: PreparationMetrics;
    warnedPeerOverrideSelectors?: Set<string>;
    deferRequiredPeerCheck?: (check: RequiredPeerProviderCheck) => void;
  }): Promise<PlannedAnalysisResult> {
    logger.debug('Starting dependency analysis...');
    this.watchFiles.clear();
    this.diagnostics = [];
    this.workspaceDetector.reset();

    const warnedSelectors = options?.warnedPeerOverrideSelectors;
    for (const invalidKey of findInvalidPeerOverrideKeys(this.options.peerOverrides)) {
      if (warnedSelectors?.has(invalidKey)) continue;
      warnedSelectors?.add(invalidKey);
      logger.warn(
        `Ignoring invalid peerOverrides selector "${invalidKey}": expected "<packageName>" or "<packageName>@<validSemverRange>"`,
      );
    }

    try {
      const inventory = new InstalledAliasInventory(
        this.options,
        this.mainPackageJson,
        this.workspaceDetector,
        this.watchFiles,
        this.preparedAliases,
      );
      this.aliasInventory = inventory;
      const { workspaceRoot } = inventory;

      // 先建立按真实安装路径标识的完整图。后续所有关系判断都从该图读取。
      const buildGraph = () =>
        buildInstalledDependencyGraph(
          this.options.dependencies,
          this.options.projectRoot,
          workspaceRoot,
          this.watchFiles,
          this.options.peerOverrides,
        );
      this.dependencyGraph = options?.metrics
        ? options.metrics.measure('graph', buildGraph)
        : buildGraph();
      for (const depName of this.options.dependencies) {
        if (!this.dependencyGraph.rootRequests.has(depName)) {
          this.diagnostics.push({
            code: 'DEPENDENCY_NOT_FOUND',
            severity: 'error',
            packageName: depName,
            message: 'Configured dependency not found: ' + depName,
          });
        }
      }

      // 2. 只收集第一层依赖的 peer 依赖（用于冲突检测）
      //    不分析子依赖的 peerDeps，只有第一层的冲突才需要别名安装
      const peerDepsMap = this.collectFirstLevelPeerDependencies();

      // 3. 分析冲突（只检测与主工程已声明依赖的版本冲突），同时记录缺失的 peer 依赖
      const missingFirstLevelPeers: AnalysisResult['missingFirstLevelPeers'] = [];
      const peerConflicts = this.analyzePeerConflicts(
        peerDepsMap,
        missingFirstLevelPeers,
        options?.deferRequiredPeerCheck,
      );

      // 4. 生成别名映射（只为需要安装别名的冲突生成）
      //    会收集完整依赖树用于重定向判断
      const aliasPlans = await this.generateAliasPlans(peerConflicts);
      const aliasMappings = aliasPlans.map(({ mapping }) => mapping);
      validateInstalledPeerProviders(
        this.dependencyGraph,
        peerConflicts,
        aliasMappings,
        this.options,
        this.workspaceDetector,
        this.diagnostics,
        options?.deferRequiredPeerCheck,
      );
      validateSharedPeerContexts(
        this.dependencyGraph,
        aliasPlans,
        this.options,
        this.diagnostics,
        this.watchFiles,
        this.workspaceDetector,
      );

      const conflictsNeedingAlias = peerConflicts.filter((c) => c.needsAlias).length;
      logger.debug(
        `Analysis complete. Found ${conflictsNeedingAlias} first-level peer conflicts needing alias, ` +
          `${missingFirstLevelPeers.length} undeclared peer requests. ` +
          `Visited ${this.dependencyGraph.nodes.size} installed packages.`,
      );

      let projectNames =
        options?.includeNameProjection === false
          ? undefined
          : captureNameProjection(this.dependencyGraph, this.options.projectRoot);
      let analyzedDependencies: Map<string, DependencyInfo> | undefined;
      return {
        watchFiles: [...this.watchFiles],
        diagnostics: this.diagnostics,
        get analyzedDependencies() {
          analyzedDependencies ??= projectNames?.() ?? new Map();
          projectNames = undefined;
          return analyzedDependencies;
        },
        set analyzedDependencies(dependencies) {
          analyzedDependencies = dependencies;
          projectNames = undefined;
        },
        peerConflicts,
        aliasMappings,
        missingFirstLevelPeers,
      };
    } finally {
      // The caller may reuse filesystem lookups while publishing alias rules.
      if (options?.clearCache !== false) clearPackageJsonCache();

      // 清理仅在分析期间使用的内部状态，允许 GC 回收
      this.aliasInventory = null;
      this.peerAliasRequests.clear();
      this.dependencyGraph = null;
    }
  }

  /**
   * 收集第一层依赖的 peer 依赖
   * 只分析用户指定的 dependencies 的直接 peerDependencies，不分析子依赖的 peerDependencies
   *
   * 注意：虽然只收集第一层的 peer 依赖用于冲突检测和别名安装，
   * 但依赖树仍然会被完整构建，用于后续的重定向判断
   */
  private collectFirstLevelPeerDependencies(): Map<string, EntryPeerRequest[]> {
    const peerDepsMap = new Map<string, EntryPeerRequest[]>();
    const collectPeers = (
      effectivePeers: ReadonlyMap<string, EffectivePeerEntry>,
      { path, ownerPath }: { path: string[]; ownerPath: string },
      packagePath: string,
    ) => {
      for (const [peerName, { range: peerRange, optional }] of effectivePeers) {
        if (optional) continue;

        const existing = peerDepsMap.get(peerName) ?? [];
        existing.push({
          request: { path, requiredRange: peerRange, packagePath },
          ownerPath,
        });
        peerDepsMap.set(peerName, existing);
        logger.debug(
          `Found first-level peer dependency: ${peerName}@${peerRange} required by ${path.join('>')}`,
        );
      }
    };

    for (const [name, instances] of this.dependencyGraph!.rootRequests) {
      for (const [packagePath, requests] of instances) {
        const peers =
          this.dependencyGraph!.nodes.get(packagePath)?.peerDependenciesByName.get(name);
        if (!peers) continue;
        for (const request of requests) collectPeers(peers, request, packagePath);
      }
    }

    return peerDepsMap;
  }

  /** A compatible provider can be owned by a declaring workspace or the consumer's installation. */
  private getPeerProviderOwnership(
    packageName: string,
    importerPath: string,
    ownerPath: string,
    provider: InstalledPackageNode,
  ): 'workspace' | 'private' | undefined {
    const graph = this.dependencyGraph!;
    const host = canonicalPath(this.options.projectRoot);

    // The displayed path represents one route to this owner. Check every
    // installed ownership edge, including shared ancestors reached by cycles.
    const pending = [canonicalPath(ownerPath)];
    const visited = new Set([host]);
    while (pending.length > 0) {
      const directory = pending.pop()!;
      if (visited.has(directory)) continue;
      visited.add(directory);
      const declared = getRuntimeDependencySpec(readPackageJsonCached(directory), packageName);
      if (typeof declared === 'string') {
        const alias = parseNpmAlias(declared);
        if ((alias?.[0] ?? packageName) === provider.manifest.name) {
          const resolved = findPackagePath(packageName, directory);
          if (resolved && canonicalPath(resolved) === provider.id) return 'workspace';
        }
      }
      for (const { from } of graph.workspaceParents.get(directory) ?? []) pending.push(from);
    }
    return hasPrivatePeerProvider(packageName, importerPath, provider.id) ? 'private' : undefined;
  }

  /**
   * 分析 peer 依赖冲突
   * 只有当主工程已安装某个依赖，且 peerDeps 要求的版本不兼容时，才需要别名
   */
  private analyzePeerConflicts(
    peerDepsMap: Map<string, EntryPeerRequest[]>,
    missingFirstLevelPeers?: AnalysisResult['missingFirstLevelPeers'],
    deferRequiredPeerCheck?: (check: RequiredPeerProviderCheck) => void,
  ): PhysicalPeerConflict[] {
    const conflicts: PhysicalPeerConflict[] = [];

    for (const [packageName, entries] of peerDepsMap) {
      const requestedBy = entries.map(({ request }) => request);
      // 只有宿主声明的 peer 才参与宿主版本冲突和自动安装别名。
      const isDeclared = this.aliasInventory!.hasDeclaration(packageName);

      // 获取主工程已安装的版本（从 node_modules 读取实际版本）
      // 只有声明过的包才会参与冲突判定
      const mainVersion = isDeclared ? this.getMainProjectVersion(packageName) : null;
      const isInstalled = mainVersion !== null;

      let conflictingRanges: PhysicalPeerRequest[] = [];
      const undeclaredRequests: NonNullable<ResolverDiagnostic['peerRequests']> = [];
      const rangesByImporter = new Map<string, Set<string>>();

      for (const entry of entries) {
        const { request } = entry;
        const { name: expectedName, range: resolvedRange } = resolveDependencyRequirement(
          packageName,
          request.requiredRange,
          this.workspaceDetector,
          request.packagePath,
        );
        if (mainVersion) {
          const ranges = rangesByImporter.get(request.packagePath) ?? new Set<string>();
          ranges.add(resolvedRange);
          rangesByImporter.set(request.packagePath, ranges);
        }

        if (resolvedRange.startsWith('workspace:')) {
          const requester = request.path.join('>');
          this.diagnostics.push({
            code: 'WORKSPACE_PEER_UNVERIFIED',
            severity: 'error',
            packageName,
            requestedBy: [requester],
            importerPaths: [request.packagePath],
            message: `${requester} requires ${packageName}@${resolvedRange} but no verified local workspace source is visible`,
          });
          continue;
        }

        if (mainVersion && satisfies(mainVersion, resolvedRange)) continue;
        if (!isDeclared) {
          const { packagePath: importerPath } = request;
          const requester = request.path.join('>');
          const graph = this.dependencyGraph!;
          const importer = graph.nodes.get(importerPath);
          const provider = getInstalledDependency(graph, importer, packageName);
          const compatible =
            provider?.manifest.name &&
            isValidVersion(provider.version) &&
            isValidRange(resolvedRange)
              ? matchesProvider(provider.manifest, expectedName, resolvedRange)
              : undefined;
          if (provider && compatible) {
            const ownership = this.getPeerProviderOwnership(
              packageName,
              importerPath,
              entry.ownerPath,
              provider,
            );
            if (ownership) {
              if (
                ownership === 'private' &&
                deferRequiredPeerCheck &&
                !delegatesPeerProvider(
                  this.options.excludeRedirects[packageName],
                  request.path.at(-1),
                  importer?.manifest.name,
                )
              ) {
                deferRequiredPeerCheck({
                  packageName,
                  importerPath,
                  requester,
                  expectedName,
                  range: resolvedRange,
                  expectedProviderPath: provider.id,
                });
              }
              continue;
            }
          }
          const installedProvider = provider
            ? {
                path: provider.packagePath,
                name: provider.manifest.name,
                version: provider.manifest.version,
                ...(compatible !== undefined && { compatible }),
              }
            : undefined;
          undeclaredRequests.push({
            requestedBy: requester,
            importerPath,
            expectedName,
            requiredRange: resolvedRange,
            ...(installedProvider && { installedProvider }),
          });
          if (requester) {
            missingFirstLevelPeers?.push({
              packageName,
              requiredRange: request.requiredRange,
              requestedBy: requester,
            });
          }
        }
        conflictingRanges.push({ ...request, requiredRange: resolvedRange });
      }
      if (mainVersion && conflictingRanges.length > 0) {
        conflictingRanges = this.excludeClosedPeerContexts(
          packageName,
          conflictingRanges,
          rangesByImporter,
        );
      }

      if (undeclaredRequests.length > 0) {
        this.diagnostics.push({
          code: 'PEER_NOT_DECLARED',
          severity: 'error',
          packageName,
          requestedBy: undeclaredRequests.map((request) => request.requestedBy),
          peerRequests: undeclaredRequests,
          message: packageName + ' is not declared by the host',
        });
      } else if (isDeclared && !isInstalled) {
        this.diagnostics.push({
          code: 'PEER_NOT_INSTALLED',
          severity: 'error',
          packageName,
          requestedBy: requestedBy.map((request) => request.path.join('>')),
          message: packageName + ' is declared but not installed',
        });
      }

      // hasConflict 也涵盖因宿主未声明或未安装而未满足的范围。
      const hasConflict = conflictingRanges.length > 0;
      // 宿主已声明且安装该 peer 时，才为冲突选择另一个版本。
      const needsAlias = hasConflict && isDeclared && isInstalled;

      if (needsAlias) {
        logger.debug(
          `Peer conflict: ${packageName}@${mainVersion} - ${conflictingRanges.length} incompatible ranges`,
        );
      }

      conflicts.push({
        packageName,
        mainProjectVersion: mainVersion,
        requiredRange: this.mergeRequiredRanges(requestedBy),
        requestedBy,
        conflictingRanges,
        hasConflict,
        needsAlias,
      });
    }

    return conflicts;
  }

  private excludeClosedPeerContexts(
    packageName: string,
    conflicts: PhysicalPeerRequest[],
    rangesByImporter: ReadonlyMap<string, ReadonlySet<string>>,
  ): PhysicalPeerRequest[] {
    const graph = this.dependencyGraph;
    // Explicit scopes still need an alias. They can include consumers outside
    // the entry's installed subtree or override the natural provider.
    if (
      !graph ||
      this.options.includeRedirects[packageName]?.length ||
      this.options.excludeRedirects[packageName]?.length
    )
      return conflicts;

    const providersByRange = new Map<string, string | null>();
    for (const request of conflicts) {
      const { requiredRange } = request;
      const ranges = rangesByImporter.get(request.packagePath);
      const provider = findClosedPeerProvider(
        graph,
        this.workspaceDetector,
        packageName,
        request,
        ranges,
      );
      const previous = providersByRange.get(requiredRange);
      providersByRange.set(
        requiredRange,
        previous === undefined || previous === provider ? provider : null,
      );
    }

    // Consumers that could share an alias can keep their native resolution
    // only when they already share the same physical provider.
    const closed = new Set<string>();
    const contexts = [...providersByRange];
    for (const [range, provider] of contexts) {
      if (
        provider &&
        contexts.every(
          ([otherRange, otherProvider]) =>
            provider === otherProvider || !rangesIntersect(range, otherRange),
        )
      )
        closed.add(range);
    }
    return conflicts.filter(({ requiredRange }) => !closed.has(requiredRange));
  }

  /**
   * 获取已安装的包版本（从 node_modules 读取实际版本）
   * 返回 null 表示包未安装
   */
  private getMainProjectVersion(packageName: string): string | null {
    const manifest = this.readVisibleManifest(packageName, this.options.projectRoot);
    return manifest?.version?.length ? manifest.version : null;
  }

  /**
   * 合并多个版本范围为描述字符串
   */
  private mergeRequiredRanges(requests: PhysicalPeerRequest[]): string {
    const ranges = [...new Set(requests.map((r) => r.requiredRange))];
    return ranges.join(' || ');
  }

  /**
   * 生成别名映射
   */
  private async generateAliasPlans(conflicts: PhysicalPeerConflict[]): Promise<PlannedAlias[]> {
    const plans: PlannedAlias[] = [];
    const usedAliasNames = new Set<string>();
    const versionsByPackage = new Map<string, string[]>();

    // 按包名分组需要别名的冲突
    const aliasNeeded = conflicts
      .filter((c) => c.needsAlias)
      .map((conflict) => ({
        packageName: conflict.packageName,
        requests: this.aliasRequestsForConflict(conflict),
      }));

    // 收集所有冲突包的名称
    const allConflictPackageNames = aliasNeeded.map((c) => c.packageName);
    for (const { packageName, requests } of aliasNeeded) {
      const sharedImporterRanges = new Map<string, string[]>();
      for (const [importer, group] of groupRequestsByImporter(requests)) {
        if (group.length < 2) continue;
        const ranges = [...new Set(group.map(({ requiredRange }) => requiredRange))];
        sharedImporterRanges.set(importer, ranges);
      }
      this.peerAliasRequests.set(packageName, {
        all: requests,
        redirected: getRedirectedPeerRequests(packageName, requests, this.options),
        sharedImporterRanges,
      });
    }

    // 对于每个需要别名的包
    for (const { packageName, requests } of aliasNeeded) {
      const mappings = await this.createAliasMappingsForConflict(
        packageName,
        requests,
        allConflictPackageNames,
        usedAliasNames,
        versionsByPackage,
      );
      plans.push(...mappings);
    }
    if (plans.length === 0) return [];

    const link = (candidate: PlannedAlias[]) =>
      planAliasPeerLinks(
        candidate,
        this.options,
        this.registryClient,
        createConsumerPeerLookup(candidate, this.options, conflicts),
        this.workspaceDetector,
        this.watchFiles,
      );
    let links = await link(plans);
    let resolved = await this.reselectAliasPlans(
      plans,
      links.consumerMismatches,
      createConsumerPeerLookup(plans, this.options, conflicts),
      versionsByPackage,
      allConflictPackageNames,
      usedAliasNames,
    );
    if (resolved !== plans) links = await link(resolved);
    if (links.conflictingAliases.size > 0) {
      const replacement = await this.searchPeerPlans(
        resolved,
        links,
        versionsByPackage,
        allConflictPackageNames,
        link,
      );
      if (replacement) ({ plans: resolved, links } = replacement);
    }
    recordScopeRequestNames(this.dependencyGraph!, resolved, allConflictPackageNames);
    links.publish();
    this.diagnostics.push(...links.diagnostics);
    return resolved;
  }

  private aliasRequestsForConflict({
    packageName,
    requestedBy,
    conflictingRanges,
  }: PhysicalPeerConflict): PhysicalPeerRequest[] {
    const redirected = new Map(conflictingRanges.map((request) => [request.path, request]));
    const importers = new Set(conflictingRanges.map(({ packagePath }) => packagePath));
    return requestedBy.flatMap((request) => {
      const conflict = redirected.get(request.path);
      if (conflict) return [conflict];
      if (!importers.has(request.packagePath)) return [];
      // A redirect changes the physical importer's provider for every entry
      // that shares it, including entries satisfied by the host today.
      const { range } = resolveDependencyRequirement(
        packageName,
        request.requiredRange,
        this.workspaceDetector,
        request.packagePath,
      );
      return [{ ...request, requiredRange: range }];
    });
  }

  private async reselectAliasPlans(
    plans: PlannedAlias[],
    mismatches: ReadonlySet<PlannedAlias>,
    lookupConsumers: ConsumerPeerLookup,
    versionsByPackage: Map<string, string[]>,
    allConflictPackageNames: string[],
    usedAliasNames: Set<string>,
  ): Promise<PlannedAlias[]> {
    if (mismatches.size === 0) return plans;
    const replacements = new Map<PlannedAlias, AliasGroup>();

    // Reconsider only the aliases rejected by the consumer's selected provider.
    // Keep that provider fixed during selection, then verify the complete plan.
    for (const plan of mismatches) {
      const { originalName, aliasName } = plan.mapping;
      const ranges = [...new Set(plan.consumers.map(({ requiredRange }) => requiredRange))];
      const peerRedirects = (peer: string) =>
        lookupConsumers(plan, peer).flatMap(({ redirects }) => redirects);
      const availableNames = new Set(usedAliasNames);
      availableNames.delete(aliasName);
      const select = (versions: string[]) =>
        this.planAliasMappingForGroup(
          originalName,
          plan.consumers,
          ranges,
          versions,
          availableNames,
          peerRedirects,
        );
      let replacement = select(versionsByPackage.get(originalName) ?? []);
      if (
        !replacement &&
        this.options.autoInstall &&
        !this.options.offline &&
        !versionsByPackage.has(originalName)
      ) {
        let versions: string[] = [];
        try {
          versions = await this.registryClient.fetchAllVersions(
            originalName,
            this.options.registry,
          );
        } catch {
          // Preserve the original mismatch when replacement metadata is unavailable.
        }
        versionsByPackage.set(originalName, versions);
        replacement = select(versions);
      }
      if (!replacement) continue;
      usedAliasNames.add(replacement.aliasName);
      replacements.set(plan, replacement);
    }

    return this.rebuildAliasPlans(plans, replacements, allConflictPackageNames);
  }

  private rebuildAliasPlans(
    plans: PlannedAlias[],
    replacements: ReadonlyMap<PlannedAlias, AliasGroup>,
    allConflictPackageNames: string[],
  ): PlannedAlias[] {
    if (replacements.size === 0) return plans;
    const rebuiltPlans = new Map<PlannedAlias, PlannedAlias>();
    const affectedPackages = new Set(
      [...replacements.keys()].map(({ mapping }) => mapping.originalName),
    );
    for (const packageName of affectedPackages) {
      const packagePlans = plans.filter(({ mapping }) => mapping.originalName === packageName);
      const groups = packagePlans.map((plan) => {
        const { aliasName, resolvedVersion, installSpec } = plan.mapping;
        return (
          replacements.get(plan) ?? {
            aliasName,
            version: resolvedVersion,
            installSpec,
            requests: plan.consumers,
          }
        );
      });
      const rebuilt = this.buildAliasPlans(packageName, groups, allConflictPackageNames);
      for (const [index, plan] of packagePlans.entries()) rebuiltPlans.set(plan, rebuilt[index]!);
    }
    return plans.map((plan) => rebuiltPlans.get(plan) ?? plan);
  }

  /** Revisit the consumer and its selected provider when changing just the consumer failed. */
  private async searchPeerPlans(
    start: PlannedAlias[],
    initialLinks: AliasPeerLinks,
    versionsByPackage: Map<string, string[]>,
    allConflictPackageNames: string[],
    link: (plans: PlannedAlias[]) => Promise<AliasPeerLinks>,
  ): Promise<{ plans: PlannedAlias[]; links: AliasPeerLinks } | undefined> {
    const seen = new Set([peerPlanKey(start)]);
    const originalErrors = new Set(
      initialLinks.diagnostics
        .filter(({ severity }) => severity === 'error')
        .map(({ message }) => message),
    );
    type SearchState = { plans: PlannedAlias[]; links: AliasPeerLinks };
    const pending: SearchState[] = [{ plans: start, links: initialLinks }];
    const needsVersions = new Map<string, Set<SearchState>>();
    const unavailableVersions = new Set<string>();
    const uncheckedVersions = new Set<string>();
    const canFetch = this.options.autoInstall && !this.options.offline;
    let registryLookups = 0;
    while (pending.length > 0 || needsVersions.size > 0) {
      const state = pending.shift();
      if (!state) {
        // Exhaust installed and already-fetched candidates before asking for
        // additional versions. Revisit only the states waiting on this peer.
        const [name, waiting] = needsVersions.entries().next().value!;
        needsVersions.delete(name);
        if (registryLookups >= MAX_PEER_REGISTRY_LOOKUPS) {
          this.reportPeerSearchLimit(name, 'registry lookup');
          return undefined;
        }
        registryLookups++;
        let versions: string[] = [];
        try {
          versions = await this.registryClient.fetchAllVersions(name, this.options.registry);
        } catch {
          unavailableVersions.add(name);
        }
        versionsByPackage.set(name, versions);
        if (versions.length > 0) pending.push(...waiting);
        continue;
      }
      const { plans, links } = state;
      const conflicts = plans.filter(({ mapping }) =>
        links.conflictingAliases.has(mapping.aliasName),
      );
      for (const plan of conflicts) {
        const name = plan.mapping.originalName;
        if (!versionsByPackage.has(name)) {
          if (canFetch) {
            const waiting = needsVersions.get(name) ?? new Set<SearchState>();
            waiting.add(state);
            needsVersions.set(name, waiting);
          } else {
            uncheckedVersions.add(name);
          }
        }
        for (const alternative of this.peerPlanAlternatives(plan, plans, versionsByPackage)) {
          const next = this.rebuildAliasPlans(
            plans,
            new Map([[plan, alternative]]),
            allConflictPackageNames,
          );
          const key = peerPlanKey(next);
          if (seen.has(key)) continue;
          if (seen.size > MAX_PEER_PLAN_ATTEMPTS) {
            this.reportPeerSearchLimit(name, 'candidate');
            return undefined;
          }
          seen.add(key);
          const linked = await link(next);
          if (linked.conflictingAliases.size === 0) {
            if (
              !linked.diagnostics.some(
                ({ severity, message }) => severity === 'error' && !originalErrors.has(message),
              )
            ) {
              return { plans: next, links: linked };
            }
          } else {
            pending.push({ plans: next, links: linked });
          }
        }
      }
    }
    for (const packageName of unavailableVersions) {
      this.diagnostics.push({
        code: 'ALIAS_METADATA_UNAVAILABLE',
        severity: 'warning',
        packageName,
        message: 'Could not retrieve alternative peer alias versions for ' + packageName,
      });
    }
    if (uncheckedVersions.size > 0) {
      const packageName = [...uncheckedVersions].sort().join(', ');
      this.diagnostics.push({
        code: 'ALIAS_PEER_CANDIDATES_UNCHECKED',
        severity: 'warning',
        packageName,
        message: 'Alternative registry versions remain unchecked for ' + packageName,
      });
    }
    return undefined;
  }

  private reportPeerSearchLimit(packageName: string, limit: 'candidate' | 'registry lookup'): void {
    this.diagnostics.push({
      code: 'ALIAS_SEARCH_LIMIT',
      severity: 'warning',
      packageName,
      message:
        'Peer alias search reached its ' +
        limit +
        ' limit; narrow the peer ranges with peerOverrides or prepare an explicit provider.',
    });
  }

  private *peerPlanAlternatives(
    plan: PlannedAlias,
    plans: PlannedAlias[],
    versionsByPackage: ReadonlyMap<string, string[]>,
  ): Iterable<AliasGroup> {
    const { originalName, aliasName, resolvedVersion } = plan.mapping;
    const requests = plan.consumers;
    const ranges = [...new Set(requests.map(({ requiredRange }) => requiredRange))];
    const used = new Set(plans.map(({ mapping }) => mapping.aliasName));
    for (const { name, version } of this.aliasInventory!.discover(originalName).candidates) {
      if (!used.has(name) && ranges.every((range) => satisfies(version, range))) {
        yield { aliasName: name, version, installSpec: '', requests };
      }
    }
    const versions = versionsByPackage.get(originalName);
    if (!versions || this.options.offline) return;
    if (plan.mapping.installSpec) used.delete(aliasName);
    for (const version of findIntersection(versions, ranges).sort((a, b) => compare(b, a))) {
      if (version === resolvedVersion) continue;
      // An absent manifest would require a new request for each speculative version.
      if (!this.registryClient.getCachedManifest?.(originalName, version, this.options.registry))
        continue;
      yield {
        ...this.aliasInventory!.planInstall(originalName, version, used),
        version,
        requests,
      };
    }
  }

  /**
   * 为单个冲突创建别名映射
   */
  private async createAliasMappingsForConflict(
    packageName: string,
    aliasRequests: PhysicalPeerRequest[],
    allConflictPackageNames: string[],
    usedAliasNames: Set<string>,
    versionsByPackage: Map<string, string[]>,
  ): Promise<PlannedAlias[]> {
    logger.debug(`Creating alias for "${packageName}"`);

    const { ambiguity } = this.aliasInventory!.discover(packageName);
    if (ambiguity) {
      this.diagnostics.push(ambiguity);
      return [];
    }

    // An existing alias must satisfy every request from the physical importer.
    const reusedAliasGroups = new Map<InstalledAlias, PhysicalPeerRequest[]>();
    const unresolvedGroups: PhysicalPeerRequest[][] = [];
    for (const [importer, requests] of groupRequestsByImporter(aliasRequests)) {
      const ranges = [...new Set(requests.map(({ requiredRange }) => requiredRange))];
      const existingAlias = this.findExistingAliasForRanges(
        packageName,
        ranges,
        new Set(),
        requests,
      );

      if (!existingAlias) {
        if (
          ranges.every(isValidRange) &&
          ranges.some((range, index) =>
            ranges.slice(index + 1).some((other) => !rangesIntersect(range, other)),
          )
        ) {
          this.diagnostics.push({
            code: 'AMBIGUOUS_IMPORTER',
            severity: 'error',
            packageName,
            requestedBy: requests.map(({ path }) => path.join('>')),
            importerPaths: [importer],
            message: `One physical importer requires incompatible ${packageName} ranges (${ranges.join(' and ')})`,
          });
          continue;
        }
        unresolvedGroups.push(requests);
        continue;
      }

      usedAliasNames.add(existingAlias.name);
      const group = reusedAliasGroups.get(existingAlias);
      if (group) group.push(...requests);
      else reusedAliasGroups.set(existingAlias, [...requests]);
    }

    const plannedGroups: AliasGroup[] = [];

    for (const [alias, requests] of reusedAliasGroups) {
      logger.debug(`    Reusing ${alias.scope} alias: ${alias.name}@${alias.version}`);
      plannedGroups.push({
        aliasName: alias.name,
        version: alias.version,
        installSpec: '', // 不需要安装
        requests,
      });
    }

    const finalizeMappings = () =>
      this.buildAliasPlans(packageName, plannedGroups, allConflictPackageNames);

    // 没有未匹配的请求时，不访问 registry。
    if (unresolvedGroups.length === 0) {
      return finalizeMappings();
    }

    const unresolvedRequests = unresolvedGroups.flat();
    if (this.options.offline) {
      const jointRanges = unresolvedGroups
        .map((requests) => [...new Set(requests.map(({ requiredRange }) => requiredRange))])
        .filter((ranges) => ranges.length > 1)
        .map((ranges) => ranges.join(' and '));
      this.diagnostics.push({
        code: 'OFFLINE_ALIAS_MISSING',
        severity: 'error',
        packageName,
        requestedBy: unresolvedRequests.map((request) => request.path.join('>')),
        ...(jointRanges.length > 0 && {
          importerPaths: [...new Set(unresolvedRequests.map(({ packagePath }) => packagePath))],
        }),
        message:
          'No installed alias satisfies ' +
          packageName +
          ' in offline mode' +
          (jointRanges.length
            ? '. Each shared importer needs one version for ' + jointRanges.join(', ')
            : ''),
      });
      return finalizeMappings();
    }

    // 只为未匹配请求获取远程版本；registry 失败时保留前面已经生成的复用映射。
    let versions: string[];
    try {
      versions = await this.registryClient.fetchAllVersions(packageName, this.options.registry);
      versionsByPackage.set(packageName, versions);
    } catch (error) {
      versionsByPackage.set(packageName, []);
      this.diagnostics.push({
        code: 'REGISTRY_ERROR',
        severity: 'error',
        packageName,
        message: 'Failed to fetch versions for ' + packageName + ': ' + String(error),
      });
      logger.warn(`Failed to fetch versions for ${packageName}: ${String(error)}`);
      return finalizeMappings();
    }

    if (versions.length === 0) {
      this.diagnostics.push({
        code: 'NO_MATCHING_VERSION',
        severity: 'error',
        packageName,
        message: 'No versions available for ' + packageName,
      });
      logger.warn(`No versions found for ${packageName}`);
      return finalizeMappings();
    }

    // 仅对未匹配请求按范围兼容性分组
    const rangeGroups = this.groupRangesByCompatibility(unresolvedRequests, versions);
    const grouped = new Set(rangeGroups.flat());
    for (const requests of unresolvedGroups) {
      const first = requests[0]!;
      if (grouped.has(first)) continue;
      const ranges = [...new Set(requests.map(({ requiredRange }) => requiredRange))];
      this.diagnostics.push({
        code: 'NO_MATCHING_VERSION',
        severity: 'error',
        packageName,
        requestedBy:
          requests.length === 1 ? first.path : requests.map(({ path }) => path.join('>')),
        message: 'No available version satisfies ' + packageName + '@' + ranges.join(' and '),
      });
    }
    logger.debug(`Creating alias for "${packageName}": ${rangeGroups.length} version groups`);

    // 为每组规划别名映射，待所有版本确定后再统一构建作用域（以便跨版本别名剪枝）
    for (let i = 0; i < rangeGroups.length; i++) {
      const group = rangeGroups[i];
      if (!group || group.length === 0) continue;

      const groupRanges = [...new Set(group.map((r) => r.requiredRange))];

      logger.debug(`  Group ${i + 1}: ${groupRanges.join(', ')}`);

      const planned = this.planAliasMappingForGroup(
        packageName,
        group,
        groupRanges,
        versions,
        usedAliasNames,
      );

      if (planned) {
        plannedGroups.push(planned);
        // 记录已使用的别名名称
        usedAliasNames.add(planned.aliasName);
      }
    }

    return finalizeMappings();
  }

  private buildAliasPlans(
    packageName: string,
    groups: AliasGroup[],
    allConflictPackageNames: string[],
  ): PlannedAlias[] {
    return projectAliasScopes(this.dependencyGraph!, this.workspaceDetector, this.options, {
      packageName,
      groups,
      conflictPackages: allConflictPackageNames,
      sharedImporterRanges: this.peerAliasRequests.get(packageName)?.sharedImporterRanges,
    });
  }

  /**
   * 按范围兼容性分组
   * 有交集的范围放在一组，互斥的分开
   */
  private groupRangesByCompatibility(
    requests: PhysicalPeerRequest[],
    availableVersions: string[],
  ): PhysicalPeerRequest[][] {
    // One semver scan per distinct range, scoped to this version universe.
    // Indices preserve duplicate-version counts and the original tie order.
    const candidates = new Map<string, Set<number>>();
    for (const request of requests) {
      if (candidates.has(request.requiredRange)) continue;
      const matching = new Set<number>();
      availableVersions.forEach((version, index) => {
        if (satisfies(version, request.requiredRange)) matching.add(index);
      });
      candidates.set(request.requiredRange, matching);
    }
    // Intersect each importer's requests before combining independent importers.
    const ordered = [...groupRequestsByImporter(requests).values()]
      .map((unit, index) => ({
        requests: unit,
        index,
        matching: unit
          .slice(1)
          .reduce(
            (matching, request) =>
              commonVersionIndices(matching, candidates.get(request.requiredRange)!),
            candidates.get(unit[0]!.requiredRange)!,
          ),
      }))
      .sort((a, b) => a.matching.size - b.matching.size || a.index - b.index);
    const groups: Array<{ requests: PhysicalPeerRequest[]; matching: Set<number> }> = [];
    for (const { requests: unit, matching } of ordered) {
      if (matching.size === 0) continue;
      let added = false;
      for (const group of groups) {
        const common = commonVersionIndices(group.matching, matching);
        if (common.size > 0) {
          group.matching = common;
          group.requests.push(...unit);
          added = true;
          break;
        }
      }
      if (!added) groups.push({ requests: unit, matching });
    }
    return groups.map((group) => group.requests);
  }

  /**
   * 为一个兼容组规划别名名称与目标版本
   */
  private planAliasMappingForGroup(
    packageName: string,
    group: readonly PhysicalPeerRequest[],
    groupRanges: string[],
    versions: string[],
    usedAliasNames: Set<string>,
    peerRedirects?: PeerRedirects,
  ): AliasGroup | null {
    // 1. 先检查是否有现有别名可复用（包括 workspace 级别）
    const existingAlias = this.findExistingAliasForRanges(
      packageName,
      groupRanges,
      usedAliasNames,
      group,
      peerRedirects,
    );

    if (existingAlias) {
      logger.debug(
        `    Reusing ${existingAlias.scope} alias: ${existingAlias.name}@${existingAlias.version}`,
      );

      return {
        aliasName: existingAlias.name,
        version: existingAlias.version,
        installSpec: '', // 不需要安装
        requests: group,
      };
    }

    // 2. 找到满足该组所有范围的最佳版本
    if (versions.length === 0) return null;
    const matchingVersions = findIntersection(versions, groupRanges);
    let bestVersion = findBestVersion(matchingVersions, []);

    if (!bestVersion) {
      logger.warn(
        `    No version satisfies all ranges [${groupRanges.join(', ')}] for ${packageName}`,
      );
      return null;
    }

    // 3. 生成新的别名名称
    const cachedManifest = (version: string) =>
      this.registryClient.getCachedManifest?.(packageName, version, this.options.registry);
    const compatiblePeers = (version: string, manifest: PackageJson) =>
      this.checkPeerCompatibility(
        manifest,
        this.aliasInventory!.planInstall(packageName, version, usedAliasNames).aliasName,
        this.options.projectRoot,
        group,
        peerRedirects,
      ) === 'compatible';
    const preferred = cachedManifest(bestVersion);
    if (peerRedirects || (preferred && !compatiblePeers(bestVersion, preferred))) {
      const compatible = matchingVersions.filter((version) => {
        const manifest = cachedManifest(version);
        return manifest && compatiblePeers(version, manifest);
      });
      const alternative = findBestVersion(compatible, []);
      if (peerRedirects && !alternative) return null;
      bestVersion = alternative ?? bestVersion;
    }
    const { aliasName, installSpec } = this.aliasInventory!.planInstall(
      packageName,
      bestVersion,
      usedAliasNames,
    );

    logger.debug(`    New alias: ${aliasName}@${bestVersion}`);

    return {
      aliasName,
      version: bestVersion,
      installSpec,
      requests: group,
    };
  }

  private findExistingAliasForRanges(
    packageName: string,
    ranges: string[],
    excludeAliases: Set<string>,
    consumers: readonly PhysicalPeerRequest[],
    peerRedirects?: PeerRedirects,
  ): InstalledAlias | null {
    let fallback: InstalledAlias | null = null;
    const canPrepareReplacement = this.options.autoInstall && !this.options.offline;
    for (const candidate of this.aliasInventory!.discover(packageName).candidates) {
      if (
        excludeAliases.has(candidate.name) ||
        !ranges.every((range) => satisfies(candidate.version, range))
      )
        continue;
      const compatibility = this.checkPeerCompatibility(
        candidate.manifest,
        candidate.name,
        candidate.installedPath,
        consumers,
        peerRedirects,
      );
      if (compatibility === 'compatible') return candidate;
      // Keep installed matches for diagnostics unless preparation can look
      // for a replacement for a known consumer mismatch.
      if (!peerRedirects && (compatibility !== 'consumer-mismatch' || !canPrepareReplacement)) {
        fallback ??= candidate;
      }
    }
    return fallback;
  }

  private checkPeerCompatibility(
    manifest: PackageJson,
    requestName: string,
    baseDir: string,
    consumers: readonly PhysicalPeerRequest[],
    peerRedirects?: PeerRedirects,
  ): PeerCompatibility {
    let compatibility: PeerCompatibility = 'compatible';
    const ownPlan = manifest.name ? this.peerAliasRequests.get(manifest.name) : undefined;
    const redirectedConsumers =
      ownPlan && ownPlan.all !== ownPlan.redirected
        ? consumers.filter((consumer) =>
            ownPlan.redirected.some((request) => request.packagePath === consumer.packagePath),
          )
        : consumers;
    const peers = getEffectivePeerDependencies(manifest, requestName, this.options.peerOverrides);
    for (const [peerName, peer] of peers) {
      if (peer.optional) continue;
      const { name, range } = resolveDependencyRequirement(
        peerName,
        peer.range,
        this.workspaceDetector,
        baseDir,
      );
      const planned = this.peerAliasRequests.get(peerName);
      const redirectAllowed = !this.options.excludeRedirects[peerName]?.includes(requestName);
      const selected = redirectAllowed ? peerRedirects?.(peerName) : undefined;
      if (selected?.length) {
        if (
          selected.some(
            (provider) =>
              provider.originalName !== name || !satisfies(provider.resolvedVersion, range),
          )
        ) {
          return 'consumer-mismatch';
        }
        continue;
      }
      const shared =
        redirectAllowed && !peerRedirects
          ? (planned?.redirected.filter((request) =>
              redirectedConsumers.some((consumer) => consumer.packagePath === request.packagePath),
            ) ?? [])
          : [];
      if (shared.length === 0) {
        const provider = this.readVisibleManifest(peerName, baseDir);
        if (matchesProvider(provider, name, range)) continue;
      } else if (
        name !== peerName ||
        shared.some(({ requiredRange }) => !rangesIntersect(requiredRange, range))
      ) {
        return 'consumer-mismatch';
      }
      if (!redirectAllowed || !planned || name !== peerName) {
        compatibility = 'unresolved';
        continue;
      }
      const installed = this.aliasInventory!.discover(peerName).candidates.filter(({ version }) =>
        shared.length > 0
          ? shared.every(({ requiredRange }) => satisfies(version, requiredRange))
          : planned.all.some(({ requiredRange }) => satisfies(version, requiredRange)),
      );
      if (installed.some(({ version }) => satisfies(version, range))) continue;
      if (
        this.options.offline ||
        (shared.length > 0 && installed.length > 0) ||
        !planned.all.some(({ requiredRange }) => rangesIntersect(requiredRange, range))
      )
        compatibility = 'unresolved';
    }
    return compatibility;
  }
}

/**
 * 创建依赖分析器实例
 */
export function createDependencyAnalyzer(
  options: ResolvedOptions,
  preparedAliases: readonly PlannedAliasMapping[] = [],
  registryClient?: RegistryClient,
): DependencyAnalyzer {
  const mainPackageJson = readPackageJsonCached(options.projectRoot);
  if (!mainPackageJson) {
    throw new Error(`Could not read package.json at ${options.projectRoot}`);
  }

  return new DependencyAnalyzer(options, mainPackageJson, registryClient, preparedAliases);
}
