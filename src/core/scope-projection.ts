import type { PackageJson } from '../types';
import { canonicalPath, findMatchingPackagePaths, findPackagePath } from '../utils/fs';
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
  ResolvedPeerRequest,
  ScopeRequestNames,
} from './planning-types';
import { aliasTargetName } from './planning-types';
import type { ScopeOptions } from './scope-matcher';
import { createDirectoryScopeMatcher } from './scope-paths';

type PruneIncompatibleBranch = (
  path: string,
  requirements: readonly DependencyRequirement[],
) => boolean;

interface PeerScope {
  packageName: string;
  targetPackageName: string;
  version: string;
  rootPaths: readonly string[];
  excludedPackages: ReadonlySet<string>;
  sharedImporterRequests?: ReadonlyMap<string, readonly ResolvedPeerRequest[]>;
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
    targetPackageName,
    version,
    rootPaths,
    excludedPackages,
    sharedImporterRequests,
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
  for (const [path, requests] of sharedImporterRequests ?? []) {
    if (
      requests.some(
        (request) =>
          request.targetPackageName !== targetPackageName ||
          (isValidRange(request.requiredRange) && !satisfies(version, request.requiredRange)),
      )
    ) {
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
        requirements.some(({ name }) => name !== targetPackageName) ||
        (packageName === targetPackageName &&
          Boolean(natural?.name && natural.name !== targetPackageName));
      if (requirements.length > 0 && differentTarget) {
        excludedPaths.add(node.packagePath);
        continue;
      }
      if (
        requirements.some((requirement) => isIncompatible(requirement, targetPackageName, version))
      ) {
        const installed = natural?.version;
        const compatibleNative =
          installed &&
          requirements.every(
            ({ name, range }) =>
              natural.name === name && (!isValidRange(range) || satisfies(installed, range)),
          );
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
    sharedImporterRequests,
  }: {
    packageName: string;
    groups: readonly AliasGroup[];
    conflictPackages: readonly string[];
    sharedImporterRequests?: ReadonlyMap<string, readonly ResolvedPeerRequest[]>;
  },
): PlannedAlias[] {
  const project = (
    { aliasName, targetPackageName, version, selection, requests }: AliasGroup,
    pruneIncompatibleBranch?: PruneIncompatibleBranch,
  ): PlannedAlias => {
    const scope = projectPeerScope(graph, workspace, {
      packageName,
      targetPackageName,
      version,
      rootPaths: requests.map(({ packagePath }) => packagePath),
      excludedPackages: new Set([...conflictPackages, targetPackageName]),
      sharedImporterRequests,
      pruneIncompatibleBranch,
    });
    const workspaceEntryNames = collectWorkspaceEntryNames(graph, requests);
    return {
      consumers: requests,
      inheritedMismatches: scope.inheritedMismatches,
      mapping: {
        originalName: packageName,
        ...(targetPackageName !== packageName && { targetPackageName }),
        aliasName,
        selection,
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

  const verified = groups.filter(({ selection }) => selection.kind === 'verified');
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
    mappings.map((mapping) => [
      mapping.aliasName,
      {
        name: aliasTargetName(mapping),
        version: mapping.resolvedVersion,
        paths: new Set(mapping.importerPaths),
      },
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
        requirements.every((requirement) => !isIncompatible(requirement, scope.name, scope.version))
      );
    });
  };
}

/** Check whether a naturally installed provider already covers a consumer's scope. */
export function findClosedPeerProvider(
  graph: InstalledDependencyGraph,
  workspace: VersionSpecResolver,
  packageName: string,
  request: ResolvedPeerRequest,
  entryRequirements: readonly DependencyRequirement[],
): string | null {
  const { targetPackageName } = request;
  const entry = graph.nodes.get(request.packagePath);
  if (!entry) return null;
  const provider = getInstalledDependency(graph, entry, packageName);
  if (!provider || provider.manifest.name !== targetPackageName) return null;
  if (
    entryRequirements.some(
      ({ name, range }) => name !== targetPackageName || !satisfies(provider.version, range),
    )
  )
    return null;

  const scope = projectPeerScope(graph, workspace, {
    packageName,
    targetPackageName,
    version: provider.version,
    rootPaths: [entry.id],
    excludedPackages: new Set([packageName, targetPackageName]),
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

export function getRedirectedPeerRequests<Request extends PhysicalPeerRequest>(
  packageName: string,
  requests: Request[],
  options: ScopeOptions,
): Request[] {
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
    const candidates = Object.keys(declared).filter((request) => !conflicts.has(request));
    for (const [request, path] of findMatchingPackagePaths(candidates, projectRoot, (_, physical) =>
      affected.has(physical),
    )) {
      const requests = hostRequests.get(path) ?? [];
      requests.push(request);
      hostRequests.set(path, requests);
    }
  }

  const scopeRequests = new Map<string, ScopeRequestNames>();
  for (const { mapping, consumers } of plans) {
    const importers = new Set(mapping.importerPaths);
    const entries = new Set(consumers.map(({ packagePath }) => packagePath));
    const previous = scopeRequests.get(mapping.aliasName);
    const hostEntries = new Set(previous?.hostEntries);
    const hostDependencies = new Set(previous?.hostDependencies);
    const transitive = new Set(previous?.transitive);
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
