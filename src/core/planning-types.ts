import type { AliasMapping, AnalysisResult, DependencyPath, PeerConflict } from '../types';

/** An entry peer request resolved to a package directory in the installed graph. */
export interface PhysicalPeerRequest extends DependencyPath {
  packagePath: string;
}

export interface ResolvedPeerRequest extends PhysicalPeerRequest {
  targetPackageName: string;
}

export interface PhysicalPeerConflict extends PeerConflict {
  requestedBy: PhysicalPeerRequest[];
  conflictingRanges: ResolvedPeerRequest[];
}

export type AliasSelection = { kind: 'verified' } | { kind: 'install'; spec: string };

export interface PlannedAliasMapping extends Omit<AliasMapping, 'installSpec'> {
  importerPaths: string[];
  selection: AliasSelection;
}

export function aliasTargetName(
  mapping: Pick<AliasMapping, 'originalName' | 'targetPackageName'>,
): string {
  return mapping.targetPackageName ?? mapping.originalName;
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
  targetPackageName: string;
  version: string;
  selection: AliasSelection;
  requests: readonly ResolvedPeerRequest[];
}

export interface PlannedAlias {
  mapping: PlannedAliasMapping;
  consumers: readonly ResolvedPeerRequest[];
  inheritedMismatches: readonly string[];
}

export interface PlannedAnalysisResult extends Omit<AnalysisResult, 'aliasMappings'> {
  peerConflicts: PhysicalPeerConflict[];
  aliasMappings: PlannedAliasMapping[];
}
