import type { PackageJson } from '../types';
import { canonicalPath, findPackagePath, probePackageLookups } from '../utils/fs';
import { isValidRange, isValidVersion, rangesIntersect, satisfies } from '../utils/semver';
import {
  declaredDependencies,
  type DependencyRequirement,
  type VersionSpecResolver,
} from '../utils/version-spec';
import {
  collectWorkspaceEntryNames,
  getInstalledDependency,
  getInstalledDependencyRequirements,
  type InstalledDependencyGraph,
} from './dependency-graph';
import type {
  AliasGroup,
  AliasScopeRequests,
  PhysicalPeerRequest,
  PlannedAlias,
  ScopeRequestNames,
} from './planning-types';
import type { ScopeOptions } from './scope-matcher';
import { createDirectoryScopeMatcher } from './scope-paths';

type PruneIncompatibleBranch = (
  path: string,
  requirements: readonly DependencyRequirement[],
) => boolean;

interface PeerScope {
  packageName: string;
  version: string;
  rootPaths: readonly string[];
  excludedPackages: ReadonlySet<string>;
  sharedImporterRanges?: ReadonlyMap<string, readonly string[]>;
  pruneIncompatibleBranch?: PruneIncompatibleBranch;
}

function isIncompatible(
  { name, range }: DependencyRequirement,
  packageName: string,
  version: string,
): boolean {
  if (name !== packageName) return true;
  const compatible = isValidVersion(version)
    ? satisfies(version, range)
    : rangesIntersect(version, range);
  return !compatible && isValidRange(range);
}

function projectPeerScope(
  graph: InstalledDependencyGraph,
  workspace: VersionSpecResolver,
  {
    packageName,
    version,
    rootPaths,
    excludedPackages,
    sharedImporterRanges,
    pruneIncompatibleBranch,
  }: PeerScope,
) {
  const roots = new Set(rootPaths);
  const pending = [...roots];
  const visited = new Set<string>();
  const importerPaths = new Set<string>();
  const allDependents = new Set<string>();
  const inheritedMismatches: string[] = [];
  const excludedPaths = new Set<string>();
  // Nested importers can inherit a redirect by path without a graph edge.
  for (const [path, ranges] of sharedImporterRanges ?? []) {
    if (ranges.some((range) => isValidRange(range) && !satisfies(version, range))) {
      visited.add(path);
      excludedPaths.add(path);
    }
  }

  while (pending.length > 0) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = graph.nodes.get(id);
    if (!node) continue;

    if (!roots.has(id)) {
      const requirements = getInstalledDependencyRequirements(node, packageName, workspace);
      const natural = getInstalledDependency(graph, node, packageName)?.manifest;
      const differentTarget =
        Boolean(natural?.name && natural.name !== packageName) ||
        requirements.some(({ name }) => name !== packageName);
      if (requirements.length > 0 && differentTarget) {
        excludedPaths.add(node.packagePath);
        continue;
      }
      if (requirements.some((requirement) => isIncompatible(requirement, packageName, version))) {
        const installed = natural?.version;
        const compatibleNative =
          installed &&
          requirements.every(({ range }) => !isValidRange(range) || satisfies(installed, range));
        if (compatibleNative || pruneIncompatibleBranch?.(node.packagePath, requirements)) {
          excludedPaths.add(node.packagePath);
          continue;
        }
        // An unrelated alias cannot replace a descendant's inherited provider.
        inheritedMismatches.push(node.packagePath);
      }
    }

    if (excludedPackages.has(node.name)) continue;
    importerPaths.add(node.packagePath);
    allDependents.add(node.name);
    for (const child of node.resolvedChildren.values()) {
      if (!visited.has(child)) pending.push(child);
    }
  }

  return {
    importerPaths,
    allDependents: [...allDependents],
    excludedImporterPaths: [...excludedPaths].filter((path) => !importerPaths.has(path)),
    inheritedMismatches,
  };
}

/** Project the selected aliases onto their physical importers and prune incompatible subtrees. */
export function projectAliasScopes(
  graph: InstalledDependencyGraph,
  workspace: VersionSpecResolver,
  options: ScopeOptions,
  {
    packageName,
    groups,
    conflictPackages,
    sharedImporterRanges,
  }: {
    packageName: string;
    groups: readonly AliasGroup[];
    conflictPackages: readonly string[];
    sharedImporterRanges?: ReadonlyMap<string, readonly string[]>;
  },
): PlannedAlias[] {
  const excludedPackages = new Set(conflictPackages);
  const project = (
    { aliasName, version, installSpec, requests }: AliasGroup,
    pruneIncompatibleBranch?: PruneIncompatibleBranch,
  ): PlannedAlias => {
    const scope = projectPeerScope(graph, workspace, {
      packageName,
      version,
      rootPaths: requests.map(({ packagePath }) => packagePath),
      excludedPackages,
      sharedImporterRanges,
      pruneIncompatibleBranch,
    });
    const workspaceEntryNames = collectWorkspaceEntryNames(graph, requests);
    return {
      consumers: requests,
      inheritedMismatches: scope.inheritedMismatches,
      mapping: {
        originalName: packageName,
        aliasName,
        installSpec,
        resolvedVersion: version,
        usedBy: requests.map(({ path }) => path.join('>')),
        ...(workspaceEntryNames.length > 0 ? { workspaceEntryNames } : {}),
        allDependents: scope.allDependents,
        importerPaths: [...scope.importerPaths],
        ...(scope.excludedImporterPaths.length > 0 && {
          excludedImporterPaths: scope.excludedImporterPaths,
        }),
      },
    };
  };

  const verified = groups.filter(({ installSpec }) => !installSpec);
  let findProvider: PruneIncompatibleBranch | undefined;
  const pruneIncompatibleBranch: PruneIncompatibleBranch | undefined =
    groups.length > 1 && verified.length > 0
      ? (path, requirements) => {
          // A substitute must reach the path independently of inherited mismatches.
          findProvider ??= createScopedProviderLookup(
            packageName,
            verified.map((group) => project(group, () => true)),
            options,
          );
          return findProvider(path, requirements);
        }
      : undefined;
  return groups.map((group) => project(group, pruneIncompatibleBranch));
}

function createScopedProviderLookup(
  packageName: string,
  plans: readonly PlannedAlias[],
  options: ScopeOptions,
): PruneIncompatibleBranch {
  const mappings = plans.map(({ mapping }) => mapping);
  const scopes = new Map(
    mappings.map(({ aliasName, resolvedVersion, importerPaths }) => [
      aliasName,
      { version: resolvedVersion, paths: new Set(importerPaths) },
    ]),
  );
  const coveredPaths = new Set(mappings.flatMap(({ importerPaths }) => importerPaths));
  let matchDirectory: ReturnType<typeof createDirectoryScopeMatcher> | undefined;
  return (path, requirements) => {
    if (!coveredPaths.has(path)) return false;
    matchDirectory ??= createDirectoryScopeMatcher(mappings, options);
    const { reason, aliases } = matchDirectory(packageName, path);
    if (reason !== 'redirected' && reason !== 'ambiguous') return false;
    // A tie still shows which compatible aliases can reach this path.
    return aliases.some((alias) => {
      const scope = scopes.get(alias);
      return (
        scope?.paths.has(path) &&
        requirements.every(
          (requirement) => !isIncompatible(requirement, packageName, scope.version),
        )
      );
    });
  };
}

/** Check whether a naturally installed provider already covers a consumer's scope. */
export function findClosedPeerProvider(
  graph: InstalledDependencyGraph,
  workspace: VersionSpecResolver,
  packageName: string,
  request: PhysicalPeerRequest,
  ranges: Iterable<string> = [request.requiredRange],
): string | null {
  const entry = graph.nodes.get(request.packagePath);
  if (!entry) return null;
  const provider = getInstalledDependency(graph, entry, packageName);
  if (!provider || provider.manifest.name !== packageName) return null;
  for (const range of ranges) {
    if (!satisfies(provider.version, range)) return null;
  }

  const scope = projectPeerScope(graph, workspace, {
    packageName,
    version: provider.version,
    rootPaths: [entry.id],
    excludedPackages: new Set([packageName]),
  });
  if (scope.inheritedMismatches.length > 0) return null;
  for (const path of scope.importerPaths) {
    if (path === entry.id) continue;
    const node = graph.nodes.get(path)!;
    const requirements = getInstalledDependencyRequirements(node, packageName, workspace);
    if (requirements.length === 0) {
      // Descendants can import an inherited peer without declaring it.
      const visible = findPackagePath(packageName, node.packagePath);
      if (visible === null || canonicalPath(visible) !== provider.id) return null;
      continue;
    }
    const required = requirements.filter(({ optional, range }) => !optional && isValidRange(range));
    if (required.length === 0) continue;
    const local = getInstalledDependency(graph, node, packageName);
    if (
      !local ||
      required.some(
        ({ name, range }) => local.manifest.name !== name || !satisfies(local.version, range),
      )
    ) {
      return null;
    }
    const sharesPeer = [...node.peerDependenciesByName.values()].some((peers) => {
      const peer = peers.get(packageName);
      return peer && !peer.optional;
    });
    if (sharesPeer && local.id !== provider.id) return null;
  }
  return provider.id;
}

export function getRedirectedPeerRequests(
  packageName: string,
  requests: PhysicalPeerRequest[],
  options: ScopeOptions,
): PhysicalPeerRequest[] {
  if (!options.excludeRedirects[packageName]?.length) return requests;
  // Only explicit exclusions can rule out a root before version selection.
  const matchDirectory = createDirectoryScopeMatcher(
    [
      {
        originalName: packageName,
        aliasName: packageName,
        importerPaths: requests.map(({ packagePath }) => packagePath),
      },
    ],
    options,
  );
  return requests.filter(
    ({ packagePath }) => matchDirectory(packageName, packagePath).reason !== 'excluded',
  );
}

/** Record alternate incoming requests from the chosen graph scopes before alias peer links are added. */
export function collectScopeRequestNames(
  graph: InstalledDependencyGraph,
  plans: readonly PlannedAlias[],
  conflictPackages: readonly string[],
  projectRoot: string,
  manifest: PackageJson | null,
): AliasScopeRequests {
  const conflicts = new Set(conflictPackages);
  const hostRequests = new Map<string, string[]>();
  if (manifest && plans.some(({ mapping }) => mapping.importerPaths.length > 0)) {
    const affected = new Set(plans.flatMap(({ mapping }) => mapping.importerPaths));
    const declared = Object.assign(declaredDependencies(manifest), manifest.peerDependencies);
    // Host requests can enter the same physical scope under a name that was
    // never configured as an entry for peer conflict analysis.
    const candidates = probePackageLookups(() =>
      Object.keys(declared).filter((request) => {
        if (conflicts.has(request)) return false;
        const path = findPackagePath(request, projectRoot);
        return path !== null && affected.has(path);
      }),
    );
    for (const request of candidates) {
      const path = findPackagePath(request, projectRoot);
      if (path === null || !affected.has(path)) continue;
      const requests = hostRequests.get(path) ?? [];
      requests.push(request);
      hostRequests.set(path, requests);
    }
  }

  const scopeRequests = new Map<string, ScopeRequestNames>();
  for (const { mapping, consumers } of plans) {
    const importers = new Set(mapping.importerPaths);
    const entries = new Set(consumers.map(({ packagePath }) => packagePath));
    const hostEntries = new Set<string>();
    const hostDependencies = new Set<string>();
    const transitive = new Set<string>();
    // A request participates when both endpoints belong to the physical scope.
    for (const path of importers) {
      const requests = hostRequests.get(path);
      if (requests) {
        const incoming = entries.has(path) ? hostEntries : hostDependencies;
        for (const request of requests) incoming.add(request);
      }
      for (const [request, child] of graph.nodes.get(path)?.resolvedChildren ?? []) {
        if (importers.has(child) && !conflicts.has(request)) transitive.add(request);
      }
    }
    for (const name of mapping.allDependents) transitive.delete(name);
    if (hostEntries.size > 0 || hostDependencies.size > 0 || transitive.size > 0) {
      scopeRequests.set(mapping.aliasName, {
        hostEntries: [...hostEntries],
        hostDependencies: [...hostDependencies],
        transitive: [...transitive],
      });
    }
  }
  return scopeRequests;
}
