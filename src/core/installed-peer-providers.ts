import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import type { PackageJson, ResolvedOptions, ResolverDiagnostic } from '../types';
import {
  canonicalPath,
  findPackagePath,
  getCachedRealPath,
  iterateParentDirs,
  relativeWithinDirectory,
  type PackageLookupTrace,
} from '../utils/fs';
import { requestPackageName } from '../utils/module-request';
import { isValidRange, isValidVersion, satisfies } from '../utils/semver';
import {
  matchesProvider,
  resolveDependencyRequirement,
  type VersionSpecResolver,
} from '../utils/version-spec';
import { createDirectoryScopeMatcher, normalizePath } from './scope-paths';
import type { InstalledDependencyGraph, InstalledPackageNode } from './dependency-graph';
import {
  aliasTargetName,
  type PhysicalPeerConflict,
  type PlannedAliasMapping,
} from './planning-types';
import { ResolutionError } from './resolution-error';

type ResolveAlias = (
  peer: string,
  importerPath: string,
) => { mapping?: PlannedAliasMapping; excluded?: true } | undefined;

export interface RequiredPeerProviderCheck {
  packageName: string;
  importerPath: string;
  requester: string;
  expectedName: string;
  range: string;
  expectedProviderPath?: string;
}

export type VerifyPeerProvider = (resolvedPath?: string, external?: boolean) => void;

/** Verify the lookup slot as well as the physical provider reached through it. */
export function hasPrivatePeerProvider(
  packageName: string,
  importerPath: string,
  providerPath: string,
): boolean {
  const trace: PackageLookupTrace = { missing: new Map() };
  if (
    findPackagePath(packageName, importerPath, undefined, trace) !== providerPath ||
    !trace.manifest
  )
    return false;
  const slot = dirname(trace.manifest);
  if (getCachedRealPath(slot) !== providerPath) return false;

  let context = dirname(importerPath);
  if (basename(context).startsWith('@')) context = dirname(context);
  // A pnpm instance has its own node_modules beside the package. The shared
  // .pnpm/node_modules hoist directory is outside that instance.
  const virtualStore = dirname(dirname(context));
  const instancePeer =
    slot === join(context, packageName) &&
    basename(context) === 'node_modules' &&
    basename(virtualStore) === '.pnpm' &&
    basename(dirname(virtualStore)) === 'node_modules';
  if (slot !== join(importerPath, 'node_modules', packageName) && !instancePeer) return false;

  // The package slot itself may be a link. Its containing directory must
  // belong to the consumer rather than forwarding lookups to a shared tree.
  const parent = dirname(slot);
  canonicalPath(parent);
  return getCachedRealPath(parent) === parent;
}

function providerDiagnostic(
  {
    packageName,
    importerPath,
    requester,
    expectedName,
    range,
    expectedProviderPath,
  }: RequiredPeerProviderCheck,
  manifest?: Pick<PackageJson, 'name' | 'version'>,
  providerPath?: string,
): ResolverDiagnostic {
  const expected =
    `${requester} requires ${expectedName}@${range}` +
    (expectedProviderPath ? ` from its verified provider at ${expectedProviderPath}` : '');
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

export function delegatesPeerProvider(
  exclusions: readonly string[] | undefined,
  requester: string | undefined,
  manifestName: string | undefined,
): boolean {
  return exclusions?.some((name) => name === requester || name === manifestName) ?? false;
}

function isWithinPackage(path: string, directory: string): boolean {
  const prefix = directory + '/';
  return (
    path === directory ||
    (path.startsWith(prefix) && !/(^|\/)node_modules\//.test(path.slice(prefix.length)))
  );
}

function readResolvedProvider(
  physicalPath: string | undefined,
  resolvedPath: string | undefined,
  readManifest: (directory: string) => PackageJson | null,
) {
  if (physicalPath) {
    for (const directory of iterateParentDirs(dirname(physicalPath))) {
      if (basename(directory) === 'node_modules') break;
      const manifest = readManifest(directory);
      if (manifest?.name || manifest?.version) return { manifest, path: directory };
    }
  }
  return { manifest: undefined, path: resolvedPath };
}

type DescribedAliasProvider = readonly [alias: string, path: string, manifest: PackageJson | null];

export function createAliasProviderVerifier(
  providers: readonly DescribedAliasProvider[],
  moduleRealPath: (path: string) => string | undefined,
  readManifest: (directory: string) => PackageJson | null,
) {
  const byAlias = new Map(
    providers.map(([alias, path, manifest]) => [
      alias,
      { path, identity: describeIdentity(manifest) },
    ]),
  );

  return (
    request: string,
    importer: string | undefined,
    target: string,
  ): VerifyPeerProvider | undefined => {
    const alias = requestPackageName(target);
    const expected = byAlias.get(alias);
    if (!expected) return undefined;
    return (resolvedPath) => {
      const physicalPath =
        resolvedPath && isAbsolute(resolvedPath) ? moduleRealPath(resolvedPath) : undefined;
      if (physicalPath) {
        const relativePath = relativeWithinDirectory(expected.path, physicalPath);
        if (
          relativePath !== undefined &&
          !`${sep}${relativePath}`.includes(`${sep}node_modules${sep}`)
        )
          return;
      }

      const { manifest, path } = readResolvedProvider(physicalPath, resolvedPath, readManifest);
      const location = physicalPath ?? resolvedPath ?? '(unresolved)';
      const actual = manifest ? `${describeIdentity(manifest)} at ${path} (${location})` : location;
      const origin = importer ?? '(unknown importer)';
      throw new ResolutionError([
        {
          code: 'PEER_PROVIDER_MISMATCH',
          severity: 'error',
          packageName: requestPackageName(request),
          aliases: [alias],
          importerPaths: importer ? [importer] : undefined,
          message: `Request "${request}" from "${origin}" was redirected to "${target}". Expected ${expected.identity} at ${expected.path} but resolved to ${actual}.`,
        },
      ]);
    };
  };
}

function describeIdentity(manifest: Pick<PackageJson, 'name' | 'version'> | null | undefined) {
  return (manifest?.name ?? '(unnamed package)') + '@' + (manifest?.version ?? '(unknown version)');
}

/** Check pending peer requirements against the file resolved by the bundler. */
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
      const relevant = peers.filter(({ importerPath }) =>
        paths.some((path) => isWithinPackage(path, importerPath)),
      );
      if (relevant.length === 0) return undefined;

      return (resolvedPath, external) => {
        // Runtime externals with no file are resolved by the host environment.
        if (external && (!resolvedPath || !isAbsolute(resolvedPath))) return;
        const physicalPath =
          resolvedPath && isAbsolute(resolvedPath)
            ? (modulePaths(resolvedPath).at(-1) ?? normalizePath(resolvedPath))
            : undefined;
        let provider: ReturnType<typeof readResolvedProvider> | undefined;
        const errors: ResolverDiagnostic[] = [];
        for (const check of relevant) {
          const { expectedName, range, expectedProviderPath } = check;
          if (
            expectedProviderPath &&
            physicalPath &&
            isWithinPackage(physicalPath, normalizePath(expectedProviderPath)) &&
            matchesProvider(readManifest(expectedProviderPath), expectedName, range)
          )
            continue;
          provider ??= readResolvedProvider(physicalPath, resolvedPath, readManifest);
          if (!expectedProviderPath && matchesProvider(provider.manifest, expectedName, range))
            continue;
          errors.push(providerDiagnostic(check, provider.manifest, provider.path));
        }
        if (errors.length) throw new ResolutionError(errors);
      };
    },
  };
}

/** Check the installed peer requests whose providers can be determined from the graph. */
export function validateInstalledPeerProviders(
  graph: InstalledDependencyGraph,
  conflicts: readonly PhysicalPeerConflict[],
  mappings: readonly PlannedAliasMapping[],
  options: ResolvedOptions,
  detector: VersionSpecResolver,
  diagnostics: ResolverDiagnostic[],
  deferRequiredCheck?: (check: RequiredPeerProviderCheck) => void,
): void {
  const candidates = mappings.filter(
    ({ selection }) => selection.kind === 'verified' || options.autoInstall,
  );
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
          alias &&
          aliasTargetName(alias) === expected.name &&
          satisfies(alias.resolvedVersion, expected.range)
        )
          continue;
        const actual = installedProvider(graph, node, peer);
        const activeAlias = alias?.selection.kind === 'verified' ? alias : undefined;
        const version = activeAlias?.resolvedVersion ?? actual?.version;
        if (!version || !isValidVersion(version)) continue;
        const name = activeAlias ? aliasTargetName(activeAlias) : actual?.manifest.name;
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
  conflicts: readonly PhysicalPeerConflict[],
  options: ResolvedOptions,
  detector: VersionSpecResolver,
  diagnostics: ResolverDiagnostic[],
  resolveAlias: ResolveAlias,
  defer?: (check: RequiredPeerProviderCheck) => void,
): void {
  for (const { packageName, mainProjectVersion, requestedBy } of conflicts) {
    for (const request of requestedBy) {
      const { name, range } = resolveDependencyRequirement(
        packageName,
        request.requiredRange,
        detector,
        request.packagePath,
      );
      const importer = graph.nodes.get(request.packagePath);
      const native = installedProvider(graph, importer, packageName);
      const redirect = resolveAlias(packageName, request.packagePath);
      const alias = redirect?.mapping;
      const check = {
        packageName,
        importerPath: request.packagePath,
        requester: request.path.join('>'),
        expectedName: name,
        range,
      };
      if (alias) {
        const selected = { name: aliasTargetName(alias), version: alias.resolvedVersion };
        const explicitlyIncluded = delegatesPeerProvider(
          options.includeRedirects[packageName],
          request.path.at(-1),
          importer?.manifest.name,
        );
        if (
          selected.name !== name ||
          (!explicitlyIncluded && !satisfies(selected.version, range))
        ) {
          diagnostics.push(providerDiagnostic(check, selected));
        }
        continue;
      }
      if (matchesProvider(native?.manifest, name, range)) continue;
      const delegates =
        redirect?.excluded ??
        delegatesPeerProvider(
          options.excludeRedirects[packageName],
          request.path.at(-1),
          importer?.manifest.name,
        );
      if (delegates) {
        if (!native || !isValidRange(range)) continue;
      } else {
        // The planner handles absent host declarations and incompatible host
        // versions separately. A compatible host can still be invisible here.
        if (!mainProjectVersion || !satisfies(mainProjectVersion, range)) continue;
      }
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
          const providerName = alias ? aliasTargetName(alias) : (actual?.manifest.name ?? peer);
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
