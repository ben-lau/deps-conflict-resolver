import type { AnalysisResult, ResolverDiagnostic } from '../types';

const prepare =
  'Run deps-conflict-resolver prepare --strict with the same entry packages or configuration.';
const actions: Record<ResolverDiagnostic['code'], string> = {
  PROJECT_STATE_CHANGED: 'Wait for the current dependency preparation to finish, then retry.',
  DEPENDENCY_NOT_FOUND:
    'Install the project dependencies and check the entry package name and project root.',
  PEER_NOT_DECLARED:
    'Check the required range and the provider visible to the consumer. A compatible provider found only through hoisting needs an explicit declaration in the host or owning workspace.',
  PEER_NOT_INSTALLED:
    'Install the host dependencies with its package manager and repeat the check.',
  PEER_PROVIDER_MISSING:
    'Install a compatible peer where the linked consumer can resolve it, or configure the bundler to resolve it to that provider.',
  PEER_PROVIDER_MISMATCH:
    'Inspect the reported nested provider and align its installed name and version with the consumer’s peer declaration.',
  WORKSPACE_PEER_UNVERIFIED:
    'Install the workspace source so that it is visible to the consumer, or use an explicit peer range.',
  REGISTRY_ERROR:
    'Check the registry for this package, including its @scope:registry and registry-scoped token in .npmrc.',
  NO_MATCHING_VERSION:
    'Inspect the declared peer ranges and narrow inaccurate ranges with peerOverrides.',
  OFFLINE_ALIAS_MISSING: prepare,
  ALIAS_NOT_INSTALLED: prepare,
  ALIAS_INSTALL_FAILED:
    'Resolve the package manager error, then rerun prepare with the same options.',
  ALIAS_SEARCH_LIMIT:
    'Reduce the candidate versions with verified peerOverrides or preinstall compatible exact alias versions.',
  ALIAS_PEER_UNSATISFIED:
    'Inspect the peers of both the alias and its consumers. Install versions that satisfy both requirements.',
  ALIAS_PEER_CANDIDATES_UNCHECKED:
    'Run deps-conflict-resolver prepare --strict with the same entries in online mode. Omit --offline and set offline: false in any shared config.',
  ALIAS_METADATA_UNAVAILABLE: 'Check access to the alias manifest, then rerun prepare online.',
  TRANSITIVE_PEER_CONFLICT:
    'Verify the reported consumer’s peer range. Add it as an entry if visible from the host, or correct its declaration with peerOverrides.',
  OPTIONAL_PEER_MISMATCH:
    'If this consumer uses the optional integration, install a compatible visible peer or adjust its configuration.',
  SHARED_PEER_CONTEXT:
    'Inspect both consumers’ providers. Use excludeRedirects only where the original provider already satisfies the consumer.',
  AMBIGUOUS_ALIAS_SCOPE:
    'Keep a single host-visible declaration for this alias and align the workspace manifest.',
  AMBIGUOUS_IMPORTER:
    'Give each importer one compatible provider. Review overlapping includeRedirects and the reported physical paths.',
};

export function diagnoseNextSteps(diagnostics: readonly ResolverDiagnostic[]) {
  const seen = new Set<string>();
  return diagnostics.flatMap(({ code, packageName }) => {
    const key = code + '\0' + packageName;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ code, packageName, message: actions[code] }];
  });
}

export function suggestEntryPackages(analysis: AnalysisResult, entries: string[]): string[] {
  const names = new Set(entries);
  const suggested = new Set<string>();
  for (const { conflictingRanges, needsAlias } of analysis.peerConflicts) {
    if (!needsAlias) continue;
    for (const { path } of conflictingRanges) {
      if (path[0] && names.has(path[0])) suggested.add(path[0]);
    }
  }
  for (const { requestedBy } of analysis.missingFirstLevelPeers) {
    const name = requestedBy.split('>', 1)[0];
    if (name && names.has(name)) suggested.add(name);
  }
  for (const diagnostic of analysis.diagnostics ?? []) {
    if (
      diagnostic.code !== 'TRANSITIVE_PEER_CONFLICT' &&
      diagnostic.code !== 'PEER_PROVIDER_MISMATCH' &&
      diagnostic.code !== 'PEER_PROVIDER_MISSING' &&
      diagnostic.code !== 'WORKSPACE_PEER_UNVERIFIED'
    )
      continue;
    for (const requester of diagnostic.requestedBy ?? []) {
      const name = requester.split('>', 1)[0];
      if (name && names.has(name)) suggested.add(name);
    }
  }
  return [...suggested].sort();
}
