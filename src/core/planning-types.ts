import type { AliasMapping, AnalysisResult, DependencyPath, PeerConflict } from '../types';

/** An entry peer request resolved to a package directory in the installed graph. */
export interface PhysicalPeerRequest extends DependencyPath {
  packagePath: string;
}

export interface PhysicalPeerConflict extends PeerConflict {
  requestedBy: PhysicalPeerRequest[];
  conflictingRanges: PhysicalPeerRequest[];
}

export interface PlannedAliasMapping extends AliasMapping {
  importerPaths: string[];
}

export interface ScopeRequestNames {
  readonly hostEntries: readonly string[];
  readonly hostDependencies: readonly string[];
  readonly transitive: readonly string[];
}

export type AliasScopeRequests = ReadonlyMap<string, ScopeRequestNames>;

/** A selected provider and the entry requests whose scope it should cover. */
export interface AliasGroup {
  aliasName: string;
  version: string;
  installSpec: string;
  requests: readonly PhysicalPeerRequest[];
}

export interface PlannedAlias {
  mapping: PlannedAliasMapping;
  consumers: readonly PhysicalPeerRequest[];
  inheritedMismatches: readonly string[];
}

export interface PlannedAnalysisResult extends AnalysisResult {
  peerConflicts: PhysicalPeerConflict[];
  aliasMappings: PlannedAliasMapping[];
}
