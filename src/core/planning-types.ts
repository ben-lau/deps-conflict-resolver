import type { AliasMapping, DependencyPath, PeerConflict } from '../types';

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
