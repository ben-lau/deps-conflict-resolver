import type { PackageJson, ResolvedOptions, ResolverDiagnostic } from '../types';
import { readVisiblePackageJson } from '../utils/fs';
import { createLogger } from '../utils/logger';
import { getEffectivePeerDependencies } from '../utils/peer-overrides';
import {
  compare,
  findBestVersion,
  findIntersection,
  isValidRange,
  rangesIntersect,
  satisfies,
} from '../utils/semver';
import { matchesProvider, resolveDependencyRequirement } from '../utils/version-spec';
import {
  createConsumerPeerLookup,
  planAliasPeerLinks,
  type AliasPeerLinks,
  type ConsumerPeerLookup,
} from './alias-peer-resolver';
import type { InstalledDependencyGraph } from './dependency-graph';
import type { InstalledAlias, InstalledAliasInventory } from './installed-alias-inventory';
import type {
  AliasScopeRequests,
  AliasGroup,
  PhysicalPeerConflict,
  PhysicalPeerRequest,
  PlannedAlias,
  PlannedAliasMapping,
  ResolvedPeerRequest,
} from './planning-types';
import { aliasTargetName } from './planning-types';
import type { RegistryClient } from './registry-client';
import {
  collectScopeRequestNames,
  getRedirectedPeerRequests,
  projectAliasScopes,
} from './scope-projection';
import type { WorkspaceDetector } from './workspace-detector';

const logger = createLogger('dependency-analyzer');
const MAX_PEER_PLAN_ATTEMPTS = 64;
const MAX_PEER_REGISTRY_LOOKUPS = 8;

function peerPlanKey(plans: PlannedAlias[]): string {
  return JSON.stringify(plans.map(({ mapping }) => [mapping.aliasName, mapping.resolvedVersion]));
}

function groupRequestsByImporter<Request extends PhysicalPeerRequest>(
  requests: readonly Request[],
): Map<string, Request[]> {
  const byImporter = new Map<string, Request[]>();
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
  all: readonly ResolvedPeerRequest[];
  redirected: readonly ResolvedPeerRequest[];
  sharedImporterRequests: ReadonlyMap<string, readonly ResolvedPeerRequest[]>;
}

/** Group physical importers whose peer requests have an available version in common. */
export function groupRangesByCompatibility<Request extends PhysicalPeerRequest>(
  requests: readonly Request[],
  availableVersions: readonly string[],
): Request[][] {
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
  const groups: Array<{ requests: Request[]; matching: Set<number> }> = [];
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

interface AliasPlanningContext {
  graph: InstalledDependencyGraph;
  inventory: InstalledAliasInventory;
  options: ResolvedOptions;
  registry: RegistryClient;
  workspace: WorkspaceDetector;
  watchFiles: Set<string>;
  /** A null manifest collects only requests already in the graph. */
  scopeRequestHost?: PackageJson | null;
}

/** Select aliases and link their peers for one installed graph. */
export async function planAliasVersions(
  conflicts: readonly PhysicalPeerConflict[],
  {
    graph,
    inventory,
    options,
    registry,
    workspace,
    watchFiles,
    scopeRequestHost,
  }: AliasPlanningContext,
): Promise<{
  plans: PlannedAlias[];
  scopeRequests?: AliasScopeRequests;
  diagnostics: ResolverDiagnostic[];
}> {
  const planner = new AliasVersionPlanner(
    graph,
    inventory,
    options,
    registry,
    workspace,
    watchFiles,
    scopeRequestHost,
  );
  const result = await planner.plan(conflicts);
  return { ...result, diagnostics: planner.diagnostics };
}

class AliasVersionPlanner {
  readonly diagnostics: ResolverDiagnostic[] = [];
  private readonly peerAliasRequests = new Map<string, PlannedPeerRequests>();

  constructor(
    private readonly graph: InstalledDependencyGraph,
    private readonly inventory: InstalledAliasInventory,
    private readonly options: ResolvedOptions,
    private readonly registry: RegistryClient,
    private readonly workspace: WorkspaceDetector,
    private readonly watchFiles: Set<string>,
    private readonly scopeRequestHost?: PackageJson | null,
  ) {}

  async plan(
    conflicts: readonly PhysicalPeerConflict[],
  ): Promise<{ plans: PlannedAlias[]; scopeRequests?: AliasScopeRequests }> {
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
      const sharedImporterRequests = new Map<string, ResolvedPeerRequest[]>();
      for (const [importer, group] of groupRequestsByImporter(requests)) {
        if (group.length > 1) sharedImporterRequests.set(importer, group);
      }
      this.peerAliasRequests.set(packageName, {
        all: requests,
        redirected: getRedirectedPeerRequests(packageName, requests, this.options),
        sharedImporterRequests,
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
    if (plans.length === 0) return { plans };

    const link = (candidate: PlannedAlias[]) =>
      planAliasPeerLinks(
        candidate,
        this.options,
        this.registry,
        createConsumerPeerLookup(candidate, this.options, conflicts),
        this.workspace,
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
    const scopeRequests =
      this.scopeRequestHost === undefined
        ? undefined
        : collectScopeRequestNames(
            this.graph,
            resolved,
            allConflictPackageNames,
            this.options.projectRoot,
            this.scopeRequestHost,
          );
    links.publish();
    this.diagnostics.push(...links.diagnostics);
    return { plans: resolved, scopeRequests };
  }

  private aliasRequestsForConflict({
    packageName,
    requestedBy,
    conflictingRanges,
  }: PhysicalPeerConflict): ResolvedPeerRequest[] {
    const redirected = new Map(conflictingRanges.map((request) => [request.path, request]));
    const importers = new Set(conflictingRanges.map(({ packagePath }) => packagePath));
    return requestedBy.flatMap((request) => {
      const conflict = redirected.get(request.path);
      if (conflict) return [conflict];
      if (!importers.has(request.packagePath)) return [];
      // A redirect changes the physical importer's provider for every entry
      // that shares it, including entries satisfied by the host today.
      const { name, range } = resolveDependencyRequirement(
        packageName,
        request.requiredRange,
        this.workspace,
        request.packagePath,
      );
      return [{ ...request, requiredRange: range, targetPackageName: name }];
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
      const targetPackageName = aliasTargetName(plan.mapping);
      const ranges = [...new Set(plan.consumers.map(({ requiredRange }) => requiredRange))];
      const peerRedirects = (peer: string) =>
        lookupConsumers(plan, peer).flatMap(({ redirects }) => redirects);
      const availableNames = new Set(usedAliasNames);
      availableNames.delete(aliasName);
      const select = (versions: string[]) =>
        this.planAliasMappingForGroup(
          originalName,
          targetPackageName,
          plan.consumers,
          ranges,
          versions,
          availableNames,
          peerRedirects,
        );
      let replacement = select(versionsByPackage.get(targetPackageName) ?? []);
      if (
        !replacement &&
        this.options.autoInstall &&
        !this.options.offline &&
        !versionsByPackage.has(targetPackageName)
      ) {
        let versions: string[] = [];
        try {
          versions = await this.registry.fetchAllVersions(targetPackageName, this.options.registry);
        } catch {
          // Preserve the original mismatch when replacement metadata is unavailable.
        }
        versionsByPackage.set(targetPackageName, versions);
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
        const { aliasName, resolvedVersion, selection } = plan.mapping;
        return (
          replacements.get(plan) ?? {
            aliasName,
            targetPackageName: aliasTargetName(plan.mapping),
            version: resolvedVersion,
            selection,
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
          versions = await this.registry.fetchAllVersions(name, this.options.registry);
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
        const name = aliasTargetName(plan.mapping);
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
    const { aliasName, resolvedVersion } = plan.mapping;
    const targetPackageName = aliasTargetName(plan.mapping);
    const requests = plan.consumers;
    const ranges = [...new Set(requests.map(({ requiredRange }) => requiredRange))];
    const used = new Set(plans.map(({ mapping }) => mapping.aliasName));
    for (const { name, version } of this.inventory.discover(targetPackageName).candidates) {
      if (!used.has(name) && ranges.every((range) => satisfies(version, range))) {
        yield {
          aliasName: name,
          targetPackageName,
          version,
          selection: { kind: 'verified' },
          requests,
        };
      }
    }
    const versions = versionsByPackage.get(targetPackageName);
    if (!versions || this.options.offline) return;
    if (plan.mapping.selection.kind === 'install') used.delete(aliasName);
    for (const version of findIntersection(versions, ranges).sort((a, b) => compare(b, a))) {
      if (version === resolvedVersion) continue;
      // An absent manifest would require a new request for each speculative version.
      if (!this.registry.getCachedManifest?.(targetPackageName, version, this.options.registry))
        continue;
      yield {
        ...this.inventory.planInstall(targetPackageName, version, used),
        targetPackageName,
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
    aliasRequests: ResolvedPeerRequest[],
    allConflictPackageNames: string[],
    usedAliasNames: Set<string>,
    versionsByPackage: Map<string, string[]>,
  ): Promise<PlannedAlias[]> {
    const requestsByTarget = new Map<string, ResolvedPeerRequest[]>();
    for (const [importerPath, requests] of groupRequestsByImporter(aliasRequests)) {
      const targets = new Set(requests.map(({ targetPackageName }) => targetPackageName));
      if (targets.size > 1) {
        this.diagnostics.push({
          code: 'AMBIGUOUS_IMPORTER',
          severity: 'error',
          packageName,
          requestedBy: requests.map(({ path }) => path.join('>')),
          importerPaths: [importerPath],
          message: `One physical importer requires different packages for ${packageName} (${[...targets].join(' and ')})`,
        });
        continue;
      }
      const target = requests[0]!.targetPackageName;
      const targetRequests = requestsByTarget.get(target);
      if (targetRequests) targetRequests.push(...requests);
      else requestsByTarget.set(target, requests);
    }

    const groups: AliasGroup[] = [];
    for (const [target, requests] of requestsByTarget) {
      groups.push(
        ...(await this.planTargetAliases(
          packageName,
          target,
          requests,
          usedAliasNames,
          versionsByPackage,
        )),
      );
    }
    return this.buildAliasPlans(packageName, groups, allConflictPackageNames);
  }

  private async planTargetAliases(
    packageName: string,
    targetPackageName: string,
    aliasRequests: ResolvedPeerRequest[],
    usedAliasNames: Set<string>,
    versionsByPackage: Map<string, string[]>,
  ): Promise<AliasGroup[]> {
    const { ambiguity } = this.inventory.discover(targetPackageName);
    if (ambiguity) {
      this.diagnostics.push({ ...ambiguity, packageName });
      return [];
    }

    // An existing alias must satisfy every request from the physical importer.
    const reusedAliasGroups = new Map<InstalledAlias, ResolvedPeerRequest[]>();
    const unresolvedGroups: ResolvedPeerRequest[][] = [];
    for (const [importer, requests] of groupRequestsByImporter(aliasRequests)) {
      const ranges = [...new Set(requests.map(({ requiredRange }) => requiredRange))];
      const existingAlias = this.findExistingAliasForRanges(
        packageName,
        targetPackageName,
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
        targetPackageName,
        version: alias.version,
        selection: { kind: 'verified' },
        requests,
      });
    }

    // 没有未匹配的请求时，不访问 registry。
    if (unresolvedGroups.length === 0) {
      return plannedGroups;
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
          targetPackageName +
          ' in offline mode' +
          (jointRanges.length
            ? '. Each shared importer needs one version for ' + jointRanges.join(', ')
            : ''),
      });
      return plannedGroups;
    }

    // 只为未匹配请求获取远程版本；registry 失败时保留前面已经生成的复用映射。
    let versions: string[];
    try {
      versions =
        versionsByPackage.get(targetPackageName) ??
        (await this.registry.fetchAllVersions(targetPackageName, this.options.registry));
      versionsByPackage.set(targetPackageName, versions);
    } catch (error) {
      versionsByPackage.set(targetPackageName, []);
      this.diagnostics.push({
        code: 'REGISTRY_ERROR',
        severity: 'error',
        packageName,
        message: 'Failed to fetch versions for ' + targetPackageName + ': ' + String(error),
      });
      logger.warn(`Failed to fetch versions for ${packageName}: ${String(error)}`);
      return plannedGroups;
    }

    if (versions.length === 0) {
      this.diagnostics.push({
        code: 'NO_MATCHING_VERSION',
        severity: 'error',
        packageName,
        message: 'No versions available for ' + targetPackageName,
      });
      logger.warn(`No versions found for ${packageName}`);
      return plannedGroups;
    }

    // 仅对未匹配请求按范围兼容性分组
    const rangeGroups = groupRangesByCompatibility(unresolvedRequests, versions);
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
        message: 'No available version satisfies ' + targetPackageName + '@' + ranges.join(' and '),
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
        targetPackageName,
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

    return plannedGroups;
  }

  private buildAliasPlans(
    packageName: string,
    groups: AliasGroup[],
    allConflictPackageNames: string[],
  ): PlannedAlias[] {
    return projectAliasScopes(this.graph, this.workspace, this.options, {
      packageName,
      groups,
      conflictPackages: allConflictPackageNames,
      sharedImporterRequests: this.peerAliasRequests.get(packageName)?.sharedImporterRequests,
    });
  }

  /**
   * 为一个兼容组规划别名名称与目标版本
   */
  private planAliasMappingForGroup(
    packageName: string,
    targetPackageName: string,
    group: readonly ResolvedPeerRequest[],
    groupRanges: string[],
    versions: string[],
    usedAliasNames: Set<string>,
    peerRedirects?: PeerRedirects,
  ): AliasGroup | null {
    // 1. 先检查是否有现有别名可复用（包括 workspace 级别）
    const existingAlias = this.findExistingAliasForRanges(
      packageName,
      targetPackageName,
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
        targetPackageName,
        version: existingAlias.version,
        selection: { kind: 'verified' },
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
      this.registry.getCachedManifest?.(targetPackageName, version, this.options.registry);
    const compatiblePeers = (version: string, manifest: PackageJson) =>
      this.checkPeerCompatibility(
        manifest,
        packageName,
        this.inventory.planInstall(targetPackageName, version, usedAliasNames).aliasName,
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
    const { aliasName, selection } = this.inventory.planInstall(
      targetPackageName,
      bestVersion,
      usedAliasNames,
    );

    logger.debug(`    New alias: ${aliasName}@${bestVersion}`);

    return {
      aliasName,
      targetPackageName,
      version: bestVersion,
      selection,
      requests: group,
    };
  }

  private findExistingAliasForRanges(
    packageName: string,
    targetPackageName: string,
    ranges: string[],
    excludeAliases: Set<string>,
    consumers: readonly ResolvedPeerRequest[],
    peerRedirects?: PeerRedirects,
  ): InstalledAlias | null {
    let fallback: InstalledAlias | null = null;
    const canPrepareReplacement = this.options.autoInstall && !this.options.offline;
    for (const candidate of this.inventory.discover(targetPackageName).candidates) {
      if (
        excludeAliases.has(candidate.name) ||
        !ranges.every((range) => satisfies(candidate.version, range))
      )
        continue;
      const compatibility = this.checkPeerCompatibility(
        candidate.manifest,
        packageName,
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
    peerRequestName: string,
    requestName: string,
    baseDir: string,
    consumers: readonly ResolvedPeerRequest[],
    peerRedirects?: PeerRedirects,
  ): PeerCompatibility {
    let compatibility: PeerCompatibility = 'compatible';
    const ownPlan = this.peerAliasRequests.get(peerRequestName);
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
        this.workspace,
        baseDir,
      );
      const planned = this.peerAliasRequests.get(peerName);
      const redirectAllowed = !this.options.excludeRedirects[peerName]?.includes(requestName);
      const selected = redirectAllowed ? peerRedirects?.(peerName) : undefined;
      if (selected?.length) {
        if (
          selected.some(
            (provider) =>
              aliasTargetName(provider) !== name || !satisfies(provider.resolvedVersion, range),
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
        const provider = readVisiblePackageJson(peerName, baseDir, this.watchFiles);
        if (matchesProvider(provider, name, range)) continue;
      } else if (
        shared.some(
          ({ targetPackageName, requiredRange }) =>
            targetPackageName !== name || !rangesIntersect(requiredRange, range),
        )
      ) {
        return 'consumer-mismatch';
      }
      const alternatives = planned?.all.filter(
        ({ targetPackageName }) => targetPackageName === name,
      );
      if (!redirectAllowed || !alternatives?.length) {
        compatibility = 'unresolved';
        continue;
      }
      const installed = this.inventory
        .discover(name)
        .candidates.filter(({ version }) =>
          shared.length > 0
            ? shared.every(({ requiredRange }) => satisfies(version, requiredRange))
            : alternatives.some(({ requiredRange }) => satisfies(version, requiredRange)),
        );
      if (installed.some(({ version }) => satisfies(version, range))) continue;
      if (
        this.options.offline ||
        (shared.length > 0 && installed.length > 0) ||
        !alternatives.some(({ requiredRange }) => rangesIntersect(requiredRange, range))
      )
        compatibility = 'unresolved';
    }
    return compatibility;
  }
}
