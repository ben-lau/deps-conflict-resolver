import { join, sep } from 'node:path';
import type { PackageJson } from '../types';
import type { PhysicalPeerRequest } from './planning-types';
import {
  canonicalPath,
  findMatchingPackagePaths,
  findPackagePath,
  readPackageJsonCached,
  relativeWithinDirectory,
} from '../utils/fs';
import { getEffectivePeerDependencies, type EffectivePeerEntry } from '../utils/peer-overrides';
import {
  getDependencyRequirement,
  type DependencyRequirement,
  type VersionSpecResolver,
} from '../utils/version-spec';

export interface InstalledPackageNode {
  id: string;
  name: string;
  version: string;
  packagePath: string;
  parentId: string | null;
  manifest: PackageJson;
  peerDependenciesByName: Map<string, Map<string, EffectivePeerEntry>>;
  requirementsByDependency: Map<string, readonly DependencyRequirement[]>;
  /** Resolved dependency and peer edges, including edges to shared nodes. */
  resolvedChildren: Map<string, string>;
}

export interface InstalledDependencyGraph {
  nodes: Map<string, InstalledPackageNode>;
  roots: string[];
  /** Configured name -> physical package directory -> requests from reachable owners. */
  rootRequests: Map<string, Map<string, RootRequest[]>>;
  workspaceParents: Map<string, WorkspaceLink[]>;
}

interface RootRequest {
  path: string[];
  ownerPath: string;
}

interface WorkspaceLink {
  from: string;
  name: string;
}

interface PackageRequest {
  name: string;
  baseDir: string;
  parentId: string | null;
  rootPath?: string[];
}

function findRootRequests(
  packageNames: string[],
  projectRoot: string,
  workspaceRoot: string | null,
  watchFiles?: Set<string>,
): { requests: PackageRequest[]; workspaceParents: Map<string, WorkspaceLink[]> } {
  const names = new Set(packageNames.filter(Boolean));
  const workspaceParents = new Map<string, WorkspaceLink[]>();
  const requests: PackageRequest[] = [...names].map((name) => ({
    name,
    baseDir: projectRoot,
    parentId: null,
    rootPath: [name],
  }));
  if (!workspaceRoot || names.size === 0) return { requests, workspaceParents };

  const workspace = canonicalPath(workspaceRoot);
  const host = canonicalPath(projectRoot);
  const pending: Array<{ directory: string; path: string[] }> = [{ directory: host, path: [] }];
  const visited = new Set<string>();
  for (let index = 0; index < pending.length; index++) {
    const { directory, path } = pending[index]!;
    if (visited.has(directory)) continue;
    visited.add(directory);
    watchFiles?.add(join(directory, 'package.json'));
    const manifest = readPackageJsonCached(directory);
    if (!manifest) continue;

    const dependencies = { ...manifest.dependencies, ...manifest.optionalDependencies };
    const isNestedEntry = (name: string) => path.length > 0 && names.has(name);
    const isWorkspaceLink = (name: string, dependency: string) => {
      if (dependency === host) return false;
      const location = relativeWithinDirectory(workspace, dependency);
      if (location === undefined) return false;
      // Explicit workspace dependencies can be injected copies under node_modules.
      const spec = dependencies[name];
      return (
        !location.split(sep).includes('node_modules') ||
        (typeof spec === 'string' && spec.startsWith('workspace:'))
      );
    };
    const resolved = findMatchingPackagePaths(
      Object.keys(dependencies),
      directory,
      (name, dependency) => isNestedEntry(name) || isWorkspaceLink(name, dependency),
    );
    for (const [name, dependency] of resolved) {
      const requestPath = [...path, name];
      if (isNestedEntry(name)) {
        requests.push({ name, baseDir: directory, parentId: null, rootPath: requestPath });
        if (!isWorkspaceLink(name, dependency)) continue;
      }
      const parents = workspaceParents.get(dependency) ?? [];
      parents.push({ from: directory, name });
      workspaceParents.set(dependency, parents);
      pending.push({ directory: dependency, path: requestPath });
    }
  }

  return { requests, workspaceParents };
}

/** Find all workspace imports that can reach one of the selected entry owners. */
export function collectWorkspaceEntryNames(
  graph: InstalledDependencyGraph,
  requests: readonly PhysicalPeerRequest[],
): string[] {
  if (graph.workspaceParents.size === 0) return [];

  const pending: string[] = [];
  const seenRequests = new Set<RootRequest[]>();
  for (const { packagePath, path } of requests) {
    const name = path.at(-1);
    if (!name) continue;
    const owners = graph.rootRequests.get(name)?.get(packagePath);
    if (!owners || seenRequests.has(owners)) continue;
    seenRequests.add(owners);
    for (const { ownerPath } of owners) {
      pending.push(ownerPath);
    }
  }

  // A physical package can have many incoming routes. Keep their edge names
  // without enumerating paths or replacing the representative paths in usedBy.
  const names = new Set<string>();
  const visited = new Set<string>();
  while (pending.length > 0) {
    const directory = pending.pop()!;
    if (visited.has(directory)) continue;
    visited.add(directory);
    for (const { from, name } of graph.workspaceParents.get(directory) ?? []) {
      names.add(name);
      pending.push(from);
    }
  }
  return [...names];
}

export function getInstalledDependency(
  graph: InstalledDependencyGraph,
  parent: InstalledPackageNode | undefined,
  name: string,
): InstalledPackageNode | undefined {
  const id = parent?.resolvedChildren.get(name);
  return id ? graph.nodes.get(id) : undefined;
}

export function getInstalledDependencyRequirements(
  node: InstalledPackageNode,
  name: string,
  workspace: VersionSpecResolver,
): readonly DependencyRequirement[] {
  const cached = node.requirementsByDependency.get(name);
  if (cached) return cached;
  const requirements: DependencyRequirement[] = [];
  for (const peers of node.peerDependenciesByName.values()) {
    const requirement = getDependencyRequirement(
      node.manifest,
      name,
      peers.get(name),
      workspace,
      node.packagePath,
    );
    if (requirement) requirements.push(requirement);
  }
  node.requirementsByDependency.set(name, requirements);
  return requirements;
}

/**
 * Traverse installed packages while preserving each package directory as the
 * identity of a node. Package resolution for a child starts at its parent's
 * directory, so nested duplicate package names remain distinct nodes.
 */
export function buildInstalledDependencyGraph(
  packageNames: string[],
  projectRoot: string,
  workspaceRoot: string | null = null,
  watchFiles?: Set<string>,
  peerOverrides?: Record<string, Record<string, string>>,
): InstalledDependencyGraph {
  const nodes = new Map<string, InstalledPackageNode>();
  const roots = new Set<string>();
  const rootRequests = new Map<string, Map<string, RootRequest[]>>();
  const { requests, workspaceParents } = findRootRequests(
    packageNames,
    projectRoot,
    workspaceRoot,
    watchFiles,
  );
  const stack: PackageRequest[] = [];
  for (let index = requests.length - 1; index >= 0; index--) stack.push(requests[index]!);

  while (stack.length > 0) {
    const item = stack.pop();
    if (!item) continue;

    const packagePath = findPackagePath(item.name, item.baseDir);
    if (!packagePath) continue;

    const normalizedPath = canonicalPath(packagePath);
    const existingNode = nodes.get(normalizedPath);
    if (!existingNode) watchFiles?.add(join(normalizedPath, 'package.json'));
    const manifest = existingNode?.manifest ?? readPackageJsonCached(normalizedPath);
    if (!manifest) continue;
    if (item.parentId) nodes.get(item.parentId)?.resolvedChildren.set(item.name, normalizedPath);
    if (item.rootPath) {
      const instances = rootRequests.get(item.name) ?? new Map<string, RootRequest[]>();
      const owners = instances.get(normalizedPath) ?? [];
      owners.push({ path: item.rootPath, ownerPath: item.baseDir });
      instances.set(normalizedPath, owners);
      rootRequests.set(item.name, instances);
      roots.add(normalizedPath);
      if (existingNode) existingNode.parentId = null;
    }

    const node: InstalledPackageNode = existingNode ?? {
      id: normalizedPath,
      name: item.name,
      version: manifest.version ?? 'unknown',
      packagePath: normalizedPath,
      parentId: item.parentId,
      manifest,
      peerDependenciesByName: new Map(),
      requirementsByDependency: new Map(),
      resolvedChildren: new Map(),
    };
    if (node.peerDependenciesByName.has(item.name)) continue;
    const peers = getEffectivePeerDependencies(manifest, item.name, peerOverrides);
    node.peerDependenciesByName.set(item.name, peers);
    if (!existingNode) nodes.set(normalizedPath, node);

    // Peer overrides can introduce edges under a new request name even when
    // an earlier request has already visited this physical package.
    const dependencies = existingNode
      ? []
      : Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies });
    const childNames = [...new Set([...dependencies, ...peers.keys()])];
    for (let index = childNames.length - 1; index >= 0; index--) {
      const childName = childNames[index];
      if (childName && !node.resolvedChildren.has(childName)) {
        stack.push({
          name: childName,
          baseDir: normalizedPath,
          parentId: normalizedPath,
        });
      }
    }
  }

  if (workspaceParents.size > 0) {
    const host = readPackageJsonCached(projectRoot);
    const declared = {
      ...host?.dependencies,
      ...host?.optionalDependencies,
      ...host?.devDependencies,
      ...host?.peerDependencies,
    };
    for (const [name, instances] of rootRequests) {
      if (Object.hasOwn(declared, name)) continue;
      for (const [id, owners] of instances) {
        // A hoisted lookup is a fallback for configured entries with no known
        // owner. Once the same instance has a workspace declaration, keep the
        // real request without treating host visibility as another declaration.
        if (owners.some(({ ownerPath }) => ownerPath !== projectRoot)) {
          instances.set(
            id,
            owners.filter(({ ownerPath }) => ownerPath !== projectRoot),
          );
        }
      }
    }
  }

  return { nodes, roots: [...roots], rootRequests, workspaceParents };
}
