import { join } from 'node:path';
import type { AliasMapping, AnalysisResult, DependencyInfo, PackageJson } from '../types';
import type { PlannedAliasMapping, PlannedAnalysisResult } from './planning-types';
import {
  canonicalPath,
  findPackagePath,
  readPackageJsonCached,
  withoutPackageLookups,
} from '../utils/fs';
import type { InstalledDependencyGraph } from './dependency-graph';

type ProjectionNode = Pick<DependencyInfo, 'name' | 'version'> &
  Pick<
    PackageJson,
    'dependencies' | 'optionalDependencies' | 'peerDependencies' | 'peerDependenciesMeta'
  > & { parentId: string | null };

export function projectAliasMapping({ selection, ...mapping }: PlannedAliasMapping): AliasMapping {
  return { ...mapping, installSpec: selection.kind === 'install' ? selection.spec : '' };
}

export function projectAnalysis(analysis: PlannedAnalysisResult): AnalysisResult {
  return {
    ...analysis,
    aliasMappings: analysis.aliasMappings.map(projectAliasMapping),
    peerConflicts: analysis.peerConflicts.map((conflict) => ({
      ...conflict,
      conflictingRanges: conflict.conflictingRanges.map(({ path, packagePath, requiredRange }) => ({
        path,
        packagePath,
        requiredRange,
      })),
    })),
  };
}

function dependencyPath(
  nodes: ReadonlyMap<string, ProjectionNode>,
  id: string,
  node: ProjectionNode,
): string[] {
  const names: string[] = [];
  const visited = new Set([id]);
  let parentId = node.parentId;
  while (parentId && !visited.has(parentId)) {
    const parent = nodes.get(parentId);
    if (!parent) break;
    visited.add(parentId);
    names.unshift(parent.name);
    parentId = parent.parentId;
  }
  return names;
}

function projectDependency(node: ProjectionNode, name: string, path: string[]): DependencyInfo {
  return {
    name,
    version: node.version,
    dependencyPath: path,
    dependencies: { ...node.dependencies, ...node.optionalDependencies },
    peerDependencies: node.peerDependencies ?? {},
    peerDependenciesMeta: node.peerDependenciesMeta,
  };
}

function projectNames(
  nodes: ReadonlyMap<string, ProjectionNode>,
  rootVisibleNodeIds: readonly string[],
  renamedRoots: ReadonlyMap<string, string>,
): Map<string, DependencyInfo> {
  const dependencies = new Map<string, DependencyInfo>();
  const add = (id: string, node: ProjectionNode) => {
    if (!dependencies.has(node.name))
      dependencies.set(
        node.name,
        projectDependency(node, node.name, dependencyPath(nodes, id, node)),
      );
  };
  for (const id of rootVisibleNodeIds) add(id, nodes.get(id)!);
  for (const [id, node] of nodes) add(id, node);
  for (const [name, id] of renamedRoots)
    dependencies.set(name, projectDependency(nodes.get(id)!, name, []));
  return dependencies;
}

/** Record host visibility during preparation so later report reads need no filesystem access. */
export function captureNameProjection(
  graph: InstalledDependencyGraph,
  projectRoot: string,
): () => Map<string, DependencyInfo> {
  const nodes = new Map<string, ProjectionNode>();
  const rootVisibleNodeIds = withoutPackageLookups(() => {
    const hostName = readPackageJsonCached(projectRoot)?.name;
    const names = new Set<string>();
    const visible: string[] = [];
    for (const { id, name, version, parentId, manifest } of graph.nodes.values()) {
      // Retain only the fields and parent links needed by the report.
      const { dependencies, optionalDependencies, peerDependencies, peerDependenciesMeta } =
        manifest;
      nodes.set(id, {
        name,
        version,
        parentId,
        dependencies,
        optionalDependencies,
        peerDependencies,
        peerDependenciesMeta,
      });
      if (names.has(name)) continue;
      names.add(name);
      const direct = join(projectRoot, 'node_modules', name);
      // The graph already proved directly installed physical paths. Self
      // references and alternative layouts still use Node's lookup order.
      if (!process.versions.pnp && name !== hostName && graph.nodes.has(direct)) {
        visible.push(direct);
        continue;
      }
      const path = findPackagePath(name, projectRoot);
      const physical = path && canonicalPath(path);
      if (physical && graph.nodes.has(physical)) visible.push(physical);
    }
    return visible;
  });
  const renamedRoots = new Map<string, string>();
  for (const [name, instances] of graph.rootRequests) {
    const id = instances.keys().next().value;
    const node = id ? nodes.get(id) : undefined;
    if (id && node && node.name !== name) renamedRoots.set(name, id);
  }

  return () => projectNames(nodes, rootVisibleNodeIds, renamedRoots);
}
