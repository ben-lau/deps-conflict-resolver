import type {
  AnalysisResult,
  DependencyInfo,
  PackageJson,
  ResolvedOptions,
  ResolverDiagnostic,
} from '../types';
import {
  canonicalPath,
  clearPackageJsonCache,
  findPackagePath,
  readPackageJsonCached,
  readVisiblePackageJson,
} from '../utils/fs';
import { createLogger } from '../utils/logger';
import { findInvalidPeerOverrideKeys, type EffectivePeerEntry } from '../utils/peer-overrides';
import type { PreparationMetrics } from '../utils/preparation-metrics';
import { isValidRange, isValidVersion, rangesIntersect } from '../utils/semver';
import {
  getRuntimeDependencySpec,
  matchesProvider,
  parseNpmAlias,
  resolveDependencyRequirement,
  type DependencyRequirement,
} from '../utils/version-spec';
import { planAliasVersions } from './alias-version-planner';
import { captureNameProjection } from './analysis-projection';
import {
  buildInstalledDependencyGraph,
  getInstalledDependency,
  type InstalledDependencyGraph,
  type InstalledPackageNode,
} from './dependency-graph';
import { InstalledAliasInventory } from './installed-alias-inventory';
import {
  delegatesPeerProvider,
  hasPrivatePeerProvider,
  validateInstalledPeerProviders,
  type RequiredPeerProviderCheck,
} from './installed-peer-providers';
import type {
  AliasScopeRequests,
  PhysicalPeerConflict,
  PhysicalPeerRequest,
  PlannedAliasMapping,
  PlannedAnalysisResult,
  ResolvedPeerRequest,
} from './planning-types';
import { NpmRegistryClient, type RegistryClient } from './registry-client';
import { findClosedPeerProvider } from './scope-projection';
import { validateSharedPeerContexts } from './shared-peer-contexts';
import { createWorkspaceDetector, type WorkspaceDetector } from './workspace-detector';

const logger = createLogger('dependency-analyzer');

export class DependencyAnalyzer {
  constructor(
    private readonly options: ResolvedOptions,
    private readonly mainPackageJson: PackageJson,
    private readonly registryClient: RegistryClient = new NpmRegistryClient(undefined, options),
    private readonly preparedAliases: readonly PlannedAliasMapping[] = [],
  ) {}

  /**
   * 分析依赖并找出冲突
   */
  async analyze(options?: {
    clearCache?: boolean;
    includeNameProjection?: boolean;
    includeHostScopeRequests?: boolean;
    captureScopeRequests?: (requests: AliasScopeRequests) => void;
    metrics?: PreparationMetrics;
    warnedPeerOverrideSelectors?: Set<string>;
    deferRequiredPeerCheck?: (check: RequiredPeerProviderCheck) => void;
  }): Promise<PlannedAnalysisResult> {
    logger.debug('Starting dependency analysis...');
    const watchFiles = new Set<string>();
    const diagnostics: ResolverDiagnostic[] = [];
    const workspace = createWorkspaceDetector(this.options.projectRoot, watchFiles);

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
        workspace,
        watchFiles,
        this.preparedAliases,
      );
      const { workspaceRoot } = inventory;

      // 先建立按真实安装路径标识的完整图。后续所有关系判断都从该图读取。
      const buildGraph = () =>
        buildInstalledDependencyGraph(
          this.options.dependencies,
          this.options.projectRoot,
          workspaceRoot,
          watchFiles,
          this.options.peerOverrides,
        );
      const graph = options?.metrics ? options.metrics.measure('graph', buildGraph) : buildGraph();
      for (const depName of this.options.dependencies) {
        if (!graph.rootRequests.has(depName)) {
          diagnostics.push({
            code: 'DEPENDENCY_NOT_FOUND',
            severity: 'error',
            packageName: depName,
            message: 'Configured dependency not found: ' + depName,
          });
        }
      }

      const { peerConflicts, missingFirstLevelPeers } = analyzeEntryPeerConflicts({
        graph,
        inventory,
        options: this.options,
        workspace,
        watchFiles,
        diagnostics,
        deferRequiredPeerCheck: options?.deferRequiredPeerCheck,
      });
      const {
        plans: aliasPlans,
        diagnostics: planningDiagnostics,
        scopeRequests,
      } = await planAliasVersions(peerConflicts, {
        graph,
        inventory,
        options: this.options,
        registry: this.registryClient,
        workspace,
        watchFiles,
        scopeRequestHost: options?.captureScopeRequests
          ? options.includeHostScopeRequests
            ? this.mainPackageJson
            : null
          : undefined,
      });
      if (scopeRequests) options?.captureScopeRequests?.(scopeRequests);
      diagnostics.push(...planningDiagnostics);
      const aliasMappings = aliasPlans.map(({ mapping }) => mapping);
      validateInstalledPeerProviders(
        graph,
        peerConflicts,
        aliasMappings,
        this.options,
        workspace,
        diagnostics,
        options?.deferRequiredPeerCheck,
      );
      validateSharedPeerContexts(
        graph,
        aliasPlans,
        this.options,
        diagnostics,
        watchFiles,
        workspace,
      );

      const conflictsNeedingAlias = peerConflicts.filter((c) => c.needsAlias).length;
      logger.debug(
        `Analysis complete. Found ${conflictsNeedingAlias} first-level peer conflicts needing alias, ` +
          `${missingFirstLevelPeers.length} undeclared peer requests. ` +
          `Visited ${graph.nodes.size} installed packages.`,
      );

      let projectNames =
        options?.includeNameProjection === false
          ? undefined
          : captureNameProjection(graph, this.options.projectRoot);
      let analyzedDependencies: Map<string, DependencyInfo> | undefined;
      return {
        watchFiles: [...watchFiles],
        diagnostics,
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
    }
  }
}

interface EntryPeerRequest {
  request: PhysicalPeerRequest;
  ownerPath: string;
}

/**
 * 收集第一层依赖的 peer 依赖
 * 只分析用户指定的 dependencies 的直接 peerDependencies，不分析子依赖的 peerDependencies
 *
 * 注意：虽然只收集第一层的 peer 依赖用于冲突检测和别名安装，
 * 但依赖树仍然会被完整构建，用于后续的重定向判断
 */
function collectFirstLevelPeerDependencies(
  graph: InstalledDependencyGraph,
): Map<string, EntryPeerRequest[]> {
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

  for (const [name, instances] of graph.rootRequests) {
    for (const [packagePath, requests] of instances) {
      const peers = graph.nodes.get(packagePath)?.peerDependenciesByName.get(name);
      if (!peers) continue;
      for (const request of requests) collectPeers(peers, request, packagePath);
    }
  }

  return peerDepsMap;
}

/** A compatible provider can be owned by a declaring workspace or the consumer's installation. */
function getPeerProviderOwnership(
  graph: InstalledDependencyGraph,
  projectRoot: string,
  packageName: string,
  importerPath: string,
  ownerPath: string,
  provider: InstalledPackageNode,
): 'workspace' | 'private' | undefined {
  const host = canonicalPath(projectRoot);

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
function analyzeEntryPeerConflicts({
  graph,
  inventory,
  options,
  workspace,
  watchFiles,
  diagnostics,
  deferRequiredPeerCheck,
}: {
  graph: InstalledDependencyGraph;
  inventory: InstalledAliasInventory;
  options: ResolvedOptions;
  workspace: WorkspaceDetector;
  watchFiles: Set<string>;
  diagnostics: ResolverDiagnostic[];
  deferRequiredPeerCheck?: (check: RequiredPeerProviderCheck) => void;
}): {
  peerConflicts: PhysicalPeerConflict[];
  missingFirstLevelPeers: AnalysisResult['missingFirstLevelPeers'];
} {
  const peerConflicts: PhysicalPeerConflict[] = [];
  const missingFirstLevelPeers: AnalysisResult['missingFirstLevelPeers'] = [];

  for (const [packageName, entries] of collectFirstLevelPeerDependencies(graph)) {
    const requestedBy = entries.map(({ request }) => request);
    // 只有宿主声明的 peer 才参与宿主版本冲突和自动安装别名。
    const isDeclared = inventory.hasDeclaration(packageName);

    // 获取主工程已安装的版本（从 node_modules 读取实际版本）
    // 只有声明过的包才会参与冲突判定
    const hostPeer = isDeclared
      ? readVisiblePackageJson(packageName, options.projectRoot, watchFiles)
      : null;
    const mainVersion = hostPeer?.version?.length ? hostPeer.version : null;
    const isInstalled = mainVersion !== null;

    let conflictingRanges: ResolvedPeerRequest[] = [];
    const undeclaredRequests: NonNullable<ResolverDiagnostic['peerRequests']> = [];
    const requirementsByImporter = new Map<string, DependencyRequirement[]>();

    for (const entry of entries) {
      const { request } = entry;
      const requirement = resolveDependencyRequirement(
        packageName,
        request.requiredRange,
        workspace,
        request.packagePath,
      );
      const { name: expectedName, range: resolvedRange } = requirement;
      if (mainVersion) {
        const requirements = requirementsByImporter.get(request.packagePath) ?? [];
        requirements.push(requirement);
        requirementsByImporter.set(request.packagePath, requirements);
      }

      if (resolvedRange.startsWith('workspace:')) {
        const requester = request.path.join('>');
        diagnostics.push({
          code: 'WORKSPACE_PEER_UNVERIFIED',
          severity: 'error',
          packageName,
          requestedBy: [requester],
          importerPaths: [request.packagePath],
          message: `${requester} requires ${packageName}@${resolvedRange} but no verified local workspace source is visible`,
        });
        continue;
      }

      if (matchesProvider(hostPeer, expectedName, resolvedRange)) continue;
      if (!isDeclared) {
        const { packagePath: importerPath } = request;
        const requester = request.path.join('>');
        const importer = graph.nodes.get(importerPath);
        const provider = getInstalledDependency(graph, importer, packageName);
        const compatible =
          provider?.manifest.name && isValidVersion(provider.version) && isValidRange(resolvedRange)
            ? matchesProvider(provider.manifest, expectedName, resolvedRange)
            : undefined;
        if (provider && compatible) {
          const ownership = getPeerProviderOwnership(
            graph,
            options.projectRoot,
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
                options.excludeRedirects[packageName],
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
          missingFirstLevelPeers.push({
            packageName,
            requiredRange: request.requiredRange,
            requestedBy: requester,
          });
        }
      }
      conflictingRanges.push({
        ...request,
        requiredRange: resolvedRange,
        targetPackageName: expectedName,
      });
    }
    if (mainVersion && conflictingRanges.length > 0) {
      conflictingRanges = excludeClosedPeerContexts(
        graph,
        workspace,
        options,
        packageName,
        conflictingRanges,
        requirementsByImporter,
      );
    }

    if (undeclaredRequests.length > 0) {
      diagnostics.push({
        code: 'PEER_NOT_DECLARED',
        severity: 'error',
        packageName,
        requestedBy: undeclaredRequests.map((request) => request.requestedBy),
        peerRequests: undeclaredRequests,
        message: packageName + ' is not declared by the host',
      });
    } else if (isDeclared && !isInstalled) {
      diagnostics.push({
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

    peerConflicts.push({
      packageName,
      mainProjectVersion: mainVersion,
      requiredRange: [...new Set(requestedBy.map(({ requiredRange }) => requiredRange))].join(
        ' || ',
      ),
      requestedBy,
      conflictingRanges,
      hasConflict,
      needsAlias,
    });
  }

  return { peerConflicts, missingFirstLevelPeers };
}

function excludeClosedPeerContexts(
  graph: InstalledDependencyGraph,
  workspace: WorkspaceDetector,
  options: ResolvedOptions,
  packageName: string,
  conflicts: ResolvedPeerRequest[],
  requirementsByImporter: ReadonlyMap<string, readonly DependencyRequirement[]>,
): ResolvedPeerRequest[] {
  // Explicit scopes still need an alias. They can include consumers outside
  // the entry's installed subtree or override the natural provider.
  if (
    options.includeRedirects[packageName]?.length ||
    options.excludeRedirects[packageName]?.length
  )
    return conflicts;

  const providersByTarget = new Map<string, Map<string, string | null>>();
  for (const request of conflicts) {
    const { requiredRange, targetPackageName } = request;
    let providersByRange = providersByTarget.get(targetPackageName);
    if (!providersByRange) providersByTarget.set(targetPackageName, (providersByRange = new Map()));
    const provider = findClosedPeerProvider(
      graph,
      workspace,
      packageName,
      request,
      requirementsByImporter.get(request.packagePath) ?? [],
    );
    const previous = providersByRange.get(requiredRange);
    providersByRange.set(
      requiredRange,
      previous === undefined || previous === provider ? provider : null,
    );
  }

  // Consumers that could share an alias can keep their native resolution
  // only when they already share the same physical provider.
  const closed = new Map<string, Set<string>>();
  for (const [target, providers] of providersByTarget) {
    const contexts = [...providers];
    const ranges = new Set<string>();
    for (const [range, provider] of contexts) {
      if (
        provider &&
        contexts.every(
          ([otherRange, otherProvider]) =>
            provider === otherProvider || !rangesIntersect(range, otherRange),
        )
      )
        ranges.add(range);
    }
    closed.set(target, ranges);
  }
  return conflicts.filter(
    ({ requiredRange, targetPackageName }) => !closed.get(targetPackageName)?.has(requiredRange),
  );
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
