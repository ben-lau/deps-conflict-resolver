import { basename, dirname, isAbsolute } from 'node:path';
import type {
  AliasMapping,
  PackageJson,
  PeerConflict,
  ResolvedOptions,
  ResolverDiagnostic,
} from '../types';
import { iterateParentDirs } from '../utils/fs';
import { isValidRange, isValidVersion, satisfies } from '../utils/semver';
import {
  matchesProvider,
  resolveDependencyRequirement,
  type VersionSpecResolver,
} from '../utils/version-spec';
import { createDirectoryScopeMatcher, normalizePath } from './scope-paths';
import type { InstalledDependencyGraph, InstalledPackageNode } from './dependency-graph';
import { ResolutionError } from './resolution-error';

type ResolveAlias = (
  peer: string,
  importerPath: string,
) => { mapping?: AliasMapping; excluded?: true } | undefined;

export interface RequiredPeerProviderCheck {
  packageName: string;
  importerPath: string;
  requester: string;
  expectedName: string;
  range: string;
}

export type VerifyPeerProvider = (resolvedPath?: string, external?: boolean) => void;

function providerDiagnostic(
  { packageName, importerPath, requester, expectedName, range }: RequiredPeerProviderCheck,
  manifest?: Pick<PackageJson, 'name' | 'version'>,
  providerPath?: string,
): ResolverDiagnostic {
  const expected = `${requester} requires ${expectedName}@${range}`;
  return {
    code: manifest ? 'PEER_PROVIDER_MISMATCH' : 'PEER_PROVIDER_MISSING',
    severity: 'error',
    packageName,
    requestedBy: [requester],
    importerPaths: [importerPath],
    message: manifest
      ? `${expected} but resolves to ${manifest.name ?? '(unnamed package)'}@${manifest.version ?? '(unknown version)'}${providerPath ? ` at ${providerPath}` : ''}`
      : `${expected} but no provider could be verified from ${importerPath}${providerPath ? ` (resolved to ${providerPath})` : ''}`,
  };
}

/** Defer uncertain native lookups until the bundler resolves an actual import. */
export function createPeerProviderVerifier(
  checks: readonly RequiredPeerProviderCheck[],
  modulePaths: (path: string) => string[],
  readManifest: (directory: string) => PackageJson | null,
) {
  const byRequest = new Map<string, RequiredPeerProviderCheck[]>();
  for (const check of checks) {
    const peers = byRequest.get(check.packageName) ?? [];
    peers.push({ ...check, importerPath: normalizePath(check.importerPath) });
    byRequest.set(check.packageName, peers);
  }

  return {
    requests: [...byRequest.keys()],
    forRequest(packageName: string, importer?: string): VerifyPeerProvider | undefined {
      const peers = byRequest.get(packageName);
      if (!peers || !importer || !isAbsolute(importer)) return undefined;
      const paths = modulePaths(importer);
      const relevant = peers.filter(({ importerPath }) => {
        const prefix = importerPath + '/';
        return paths.some(
          (path) =>
            path === importerPath ||
            (path.startsWith(prefix) && !/(^|\/)node_modules\//.test(path.slice(prefix.length))),
        );
      });
      if (relevant.length === 0) return undefined;

      return (resolvedPath, external) => {
        // Runtime externals with no file are resolved by the host environment.
        if (external && (!resolvedPath || !isAbsolute(resolvedPath))) return;
        let manifest: PackageJson | undefined;
        let providerPath = resolvedPath;
        if (resolvedPath && isAbsolute(resolvedPath)) {
          const physical = modulePaths(resolvedPath).at(-1) ?? resolvedPath;
          for (const directory of iterateParentDirs(dirname(physical))) {
            if (basename(directory) === 'node_modules') break;
            const candidate = readManifest(directory);
            if (candidate?.name || candidate?.version) {
              manifest = candidate;
              providerPath = directory;
              break;
            }
          }
        }
        const errors = relevant
          .filter(({ expectedName, range }) => !matchesProvider(manifest, expectedName, range))
          .map((check) => providerDiagnostic(check, manifest, providerPath));
        if (errors.length) throw new ResolutionError(errors);
      };
    },
  };
}

/** Check the installed peer requests whose providers can be determined from the graph. */
export function validateInstalledPeerProviders(
  graph: InstalledDependencyGraph,
  conflicts: readonly PeerConflict[],
  mappings: AliasMapping[],
  options: ResolvedOptions,
  detector: VersionSpecResolver,
  diagnostics: ResolverDiagnostic[],
  deferRequiredCheck?: (check: RequiredPeerProviderCheck) => void,
): void {
  const candidates = mappings.filter(({ installSpec }) => !installSpec || options.autoInstall);
  const originals = new Set(candidates.map(({ originalName }) => originalName));
  const byAlias = new Map(candidates.map((mapping) => [mapping.aliasName, mapping]));
  let matcher: ReturnType<typeof createDirectoryScopeMatcher> | undefined;
  const resolveAlias: ResolveAlias = (peer, importerPath) => {
    if (!originals.has(peer)) return undefined;
    matcher ??= createDirectoryScopeMatcher(candidates, options);
    const { reason, resolved: alias } = matcher(peer, importerPath);
    if (reason === 'excluded') return { excluded: true };
    return alias ? { mapping: byAlias.get(alias) } : undefined;
  };

  validateRequiredPeers(
    graph,
    conflicts,
    options,
    detector,
    diagnostics,
    resolveAlias,
    deferRequiredCheck,
  );
  validateDirectTransitivePeers(graph, detector, diagnostics, resolveAlias);
  validateOptionalPeers(graph, detector, diagnostics, resolveAlias);
}

function validateOptionalPeers(
  graph: InstalledDependencyGraph,
  detector: VersionSpecResolver,
  diagnostics: ResolverDiagnostic[],
  resolveAlias: ResolveAlias,
): void {
  const consumers = new Set(graph.roots);
  for (const id of graph.roots) {
    const root = graph.nodes.get(id);
    const runtime = { ...root?.manifest.dependencies, ...root?.manifest.optionalDependencies };
    for (const name of Object.keys(runtime)) {
      const child = root?.resolvedChildren.get(name);
      if (child) consumers.add(child);
    }
  }
  const reported = new Set<string>();
  for (const id of consumers) {
    const node = graph.nodes.get(id);
    if (!node) continue;
    for (const [requester, peers] of node.peerDependenciesByName) {
      for (const [peer, entry] of peers) {
        if (!entry.optional) continue;
        const expected = resolveDependencyRequirement(
          peer,
          entry.range,
          detector,
          node.packagePath,
        );
        if (!isValidRange(expected.range)) continue;
        const alias = resolveAlias(peer, node.packagePath)?.mapping;
        // Final analysis after installation checks the actual provider. Avoid
        // warning about the host during a preparation that plans to replace it.
        if (
          alias?.originalName === expected.name &&
          satisfies(alias.resolvedVersion, expected.range)
        )
          continue;
        const actual = installedProvider(graph, node, peer);
        const activeAlias = alias?.installSpec === '' ? alias : undefined;
        const version = activeAlias?.resolvedVersion ?? actual?.version;
        if (!version || !isValidVersion(version)) continue;
        const name = activeAlias?.originalName ?? actual?.manifest.name;
        if (name === expected.name && satisfies(version, expected.range)) continue;
        const key = JSON.stringify([node.id, peer, expected.name, expected.range]);
        if (reported.has(key)) continue;
        reported.add(key);
        diagnostics.push({
          code: 'OPTIONAL_PEER_MISMATCH',
          severity: 'warning',
          packageName: peer,
          requestedBy: [requester],
          importerPaths: [node.packagePath],
          message: `${requester} optionally requires ${expected.name}@${expected.range} but resolves to ${name ?? '(unnamed package)'}@${version}`,
        });
      }
    }
  }
}

function installedProvider(
  graph: InstalledDependencyGraph,
  importer: InstalledPackageNode | undefined,
  peer: string,
): InstalledPackageNode | undefined {
  const providerId = importer?.resolvedChildren.get(peer);
  return providerId ? graph.nodes.get(providerId) : undefined;
}

function validateRequiredPeers(
  graph: InstalledDependencyGraph,
  conflicts: readonly PeerConflict[],
  options: ResolvedOptions,
  detector: VersionSpecResolver,
  diagnostics: ResolverDiagnostic[],
  resolveAlias: ResolveAlias,
  defer?: (check: RequiredPeerProviderCheck) => void,
): void {
  for (const { packageName, mainProjectVersion, requestedBy } of conflicts) {
    for (const request of requestedBy) {
      if (!request.packagePath) continue;
      const { name, range } = resolveDependencyRequirement(
        packageName,
        request.requiredRange,
        detector,
        request.packagePath,
      );
      const importer = graph.nodes.get(request.packagePath);
      const native = installedProvider(graph, importer, packageName);
      if (matchesProvider(native?.manifest, name, range)) continue;
      const redirect = resolveAlias(packageName, request.packagePath);
      const alias = redirect?.mapping;
      const excluded = options.excludeRedirects[packageName];
      const delegates =
        redirect?.excluded ??
        excluded?.some(
          (excludedName) =>
            excludedName === request.path.at(-1) || excludedName === importer?.manifest.name,
        );
      if (delegates) {
        if (!native || !isValidRange(range)) continue;
      } else {
        // The planner handles absent host declarations and incompatible host
        // versions separately. A compatible host can still be invisible here.
        if (!mainProjectVersion || !satisfies(mainProjectVersion, range)) continue;
        if (alias?.originalName === name && satisfies(alias.resolvedVersion, range)) continue;
      }
      const check = {
        packageName,
        importerPath: request.packagePath,
        requester: request.path.join('>'),
        expectedName: name,
        range,
      };
      if (defer && !delegates) {
        defer(check);
        continue;
      }
      const diagnostic = providerDiagnostic(check, native?.manifest, native?.packagePath);
      if (delegates) {
        diagnostic.severity = 'warning';
        diagnostic.message += '. Check the bundler resolution for this excludeRedirects entry.';
      }
      diagnostics.push(diagnostic);
    }
  }
}

function validateDirectTransitivePeers(
  graph: InstalledDependencyGraph,
  detector: VersionSpecResolver,
  diagnostics: ResolverDiagnostic[],
  resolveAlias: ResolveAlias,
): void {
  const configured = new Set(graph.roots);
  const reported = new Set<string>();
  for (const [name, instances] of graph.rootRequests) {
    for (const [rootId, requests] of instances) {
      const root = graph.nodes.get(rootId);
      const request = requests[0];
      if (!root || !request) continue;
      const rootPeers = root.peerDependenciesByName.get(name);
      const dependencies = { ...root.manifest.dependencies, ...root.manifest.optionalDependencies };
      for (const dependency of Object.keys(dependencies)) {
        const child = installedProvider(graph, root, dependency);
        if (!child || configured.has(child.id)) continue;
        for (const [peer, entry] of child.peerDependenciesByName.get(dependency) ?? []) {
          if (entry.optional || rootPeers?.has(peer)) continue;
          const { name: expected, range } = resolveDependencyRequirement(
            peer,
            entry.range,
            detector,
            child.packagePath,
          );
          const actual = installedProvider(graph, child, peer);
          const alias = resolveAlias(peer, child.packagePath)?.mapping;
          const version = alias?.resolvedVersion ?? actual?.version;
          const providerName = alias?.originalName ?? actual?.manifest.name ?? peer;
          if (!version || !isValidVersion(version)) continue;
          if (providerName === expected && satisfies(version, range)) continue;
          const key = JSON.stringify([rootId, child.id, peer, range]);
          if (reported.has(key)) continue;
          reported.add(key);
          const requester = [...request.path, dependency].join('>');
          diagnostics.push({
            code: 'TRANSITIVE_PEER_CONFLICT',
            severity: 'warning',
            packageName: peer,
            requestedBy: [requester],
            importerPaths: [child.packagePath],
            message: `${requester} requires ${expected}@${range} but resolves to ${providerName}@${version}. Configure ${dependency} as an entry or declare its peer constraint with peerOverrides.`,
          });
        }
      }
    }
  }
}
