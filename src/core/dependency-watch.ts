import { dirname, isAbsolute, join } from 'node:path';
import { LOCK_FILE_MAP } from '../constants';
import type { AliasMapping } from '../types';
import {
  observeLockfile,
  observedLookupDirectory,
  type DependencyInputs,
} from '../utils/dependency-inputs';
import {
  canonicalPath,
  fileExists,
  findPackagePath,
  iterateParentDirs,
  readPackageJsonCached,
  type PackageLookupTrace,
} from '../utils/fs';
import { declaredDependencies, parseNpmAlias } from '../utils/version-spec';
import { getProjectPreparation } from './project-preparation';
import type { AliasScopeRequests, PlannedAnalysisResult } from './planning-types';

export interface WatchChanges {
  modifiedFiles?: ReadonlySet<string>;
  removedFiles?: ReadonlySet<string>;
}

export interface WatchedFiles {
  existing: Set<string>;
  missing: Set<string>;
  providerFiles: Set<string>;
  missingProviderDirectories: Map<string, string>;
  installedPaths: Map<string, string>;
}

function observeProjectLockfiles(projectRoot: string, owner: string) {
  const existing = new Set<string>();
  const missing = new Set<string>();
  let inPreparationOwner = true;
  for (const directory of iterateParentDirs(projectRoot)) {
    for (const name of Object.keys(LOCK_FILE_MAP)) {
      const file = join(directory, name);
      if (observeLockfile(file)) existing.add(file);
      else if (inPreparationOwner) missing.add(file);
    }
    if (directory === owner) inPreparationOwner = false;
  }
  return { existing, missing };
}

function watchFiles(
  lockfiles = { existing: new Set<string>(), missing: new Set<string>() },
  installedPaths?: ReadonlyMap<string, string>,
): WatchedFiles {
  return {
    ...lockfiles,
    providerFiles: new Set(),
    missingProviderDirectories: new Map(),
    installedPaths: new Map(installedPaths),
  };
}

export interface WatchSnapshot {
  key: string;
  inputs: DependencyInputs;
}

export function canReuseWatchSnapshot(
  snapshot: WatchSnapshot,
  key: string | undefined,
  { modifiedFiles, removedFiles }: WatchChanges,
): boolean {
  return (
    snapshot.inputs.reusable &&
    snapshot.key === key &&
    [...(modifiedFiles ?? []), ...(removedFiles ?? [])].every(
      (file) => isAbsolute(file) && !snapshot.inputs.includes(file),
    )
  );
}

export function collectWatchFiles(
  projectRoot: string,
  owner: string,
  {
    analysis,
    entries,
    activeAliases,
    scopeRequests,
    failed,
    installedPaths,
    previous,
  }: {
    analysis: PlannedAnalysisResult | null;
    entries: readonly string[];
    activeAliases: readonly Pick<AliasMapping, 'aliasName'>[];
    scopeRequests?: AliasScopeRequests;
    failed: boolean;
    installedPaths?: ReadonlyMap<string, string>;
    previous?: WatchedFiles;
  },
): WatchedFiles {
  const watched = watchFiles(observeProjectLockfiles(projectRoot, owner), installedPaths);
  const manifestFiles = analysis?.watchFiles ?? [];
  if (failed) {
    addRecoveryWatchFiles(watched, previous, manifestFiles);
  } else {
    for (const file of manifestFiles) watched.existing.add(file);
  }
  const hostDirectories = new Set([...iterateParentDirs(projectRoot), owner]);
  const observed = new Set<string>();
  const watchProvider = (base: string, name: string, selected = true) => {
    const key = base + '\0' + name;
    if (observed.has(key)) return;
    observed.add(key);
    const trace: PackageLookupTrace = { missing: new Map() };
    const path = findPackagePath(name, base, undefined, trace);
    if (trace.manifest && path) {
      watched.providerFiles.add(trace.manifest);
      watched.existing.add(trace.manifest);
      watched.existing.add(join(path, 'package.json'));
      const installed = dirname(trace.manifest);
      if (selected && !watched.installedPaths.has(installed))
        watched.installedPaths.set(installed, path);
      if (installed !== path) watched.existing.add(installed);
    }
    for (const [file, directory] of trace.missing) {
      watched.providerFiles.add(file);
      watched.missing.add(file);
      let parent = dirname(file);
      const boundary = dirname(directory);
      while (parent !== boundary && !observedLookupDirectory(parent)) parent = dirname(parent);
      // Watch a consumer's missing node_modules directly. Watching the
      // consumer itself also wakes the build for unrelated source files.
      const linkedConsumer =
        parent === base && directory === join(base, 'node_modules') && !hostDirectories.has(base);
      if (
        (linkedConsumer || /[/\\]node_modules(?:[/\\]|$)/.test(parent)) &&
        observedLookupDirectory(parent)
      ) {
        watched.missingProviderDirectories.set(file, linkedConsumer ? directory : parent);
      }
    }
  };
  for (const name of entries) watchProvider(projectRoot, name);
  for (const { aliasName } of activeAliases) {
    watchProvider(projectRoot, aliasName);
    const requests = scopeRequests?.get(aliasName);
    if (!requests) continue;
    for (const request of [...requests.hostEntries, ...requests.hostDependencies]) {
      watchProvider(projectRoot, request);
    }
  }
  const peers = new Set<string>();
  for (const conflict of analysis?.peerConflicts ?? []) {
    peers.add(conflict.packageName);
    watchProvider(projectRoot, conflict.packageName);
    for (const request of conflict.requestedBy) {
      watchProvider(request.packagePath, conflict.packageName);
    }
  }
  // Rollup builds its Chokidar ignore patterns once. Include relevant
  // declared alias slots even when the first analysis needs no redirect.
  if (peers.size > 0) {
    for (const base of new Set([projectRoot, owner])) {
      const declarations = declaredDependencies(readPackageJsonCached(base));
      for (const [name, spec] of Object.entries(declarations)) {
        const alias = parseNpmAlias(spec);
        if (alias && peers.has(alias[0])) watchProvider(projectRoot, name, false);
      }
    }
  }
  return watched;
}

export function recoverWatchFiles(
  requestedRoot: string,
  recoveryRoot: string | undefined,
  previous: WatchedFiles | undefined,
  partial: readonly string[] = [],
): WatchedFiles {
  const files = [join(requestedRoot, 'package.json'), ...partial];
  let lockfiles: ReturnType<typeof observeProjectLockfiles> | undefined;
  if (recoveryRoot) {
    const projectRoot = canonicalPath(recoveryRoot);
    const owner = getProjectPreparation(projectRoot).owner;
    lockfiles = observeProjectLockfiles(projectRoot, owner);
    files.push(join(projectRoot, 'package.json'), join(owner, 'package.json'));
  } else {
    // The directory can reappear before it contains a manifest.
    files.push(requestedRoot);
  }
  const watched = watchFiles(lockfiles);
  // These paths only wake up a later compilation. The failed generation
  // cannot supply a reusable analysis snapshot.
  addRecoveryWatchFiles(watched, previous, files);
  return watched;
}

function addRecoveryWatchFiles(
  watched: WatchedFiles,
  previous: WatchedFiles | undefined,
  files: readonly string[],
): void {
  for (const file of new Set([
    ...(previous?.existing ?? []),
    ...(previous?.missing ?? []),
    ...files,
  ])) {
    if (watched.existing.has(file) || watched.missing.has(file)) continue;
    (fileExists(file) ? watched.existing : watched.missing).add(file);
  }
  for (const [file, parent] of previous?.missingProviderDirectories ?? []) {
    if (watched.missing.has(file)) watched.missingProviderDirectories.set(file, parent);
  }
}
