import { createHash } from 'node:crypto';
import type {
  AliasPathMapping,
  InstallReport,
  ResolvedOptions,
  ResolverDiagnostic,
} from '../types';
import { getCachedRealPath, readPackageJsonCached, type FileSystemCache } from '../utils/fs';
import { observedRealpath, type PackageLookups } from '../utils/dependency-inputs';
import { createAliasManager, type AliasManager } from './alias-manager';
import type { WatchedFiles, WatchSnapshot } from './dependency-watch';
import {
  createAliasProviderVerifier,
  createPeerProviderVerifier,
  type RequiredPeerProviderCheck,
} from './installed-peer-providers';
import type {
  AliasScopeRequests,
  PlannedAliasMapping,
  PlannedAnalysisResult,
} from './planning-types';
import { ResolutionError } from './resolution-error';

export interface AnalyzedProject {
  result: PlannedAnalysisResult;
  scopeRequests?: AliasScopeRequests;
  packageLookups?: PackageLookups;
  peerProviderChecks?: readonly RequiredPeerProviderCheck[];
}

export interface ResolutionDraft {
  analysis: PlannedAnalysisResult | null;
  scopeRequests?: AliasScopeRequests;
  packageLookups?: PackageLookups;
  peerProviderChecks?: readonly RequiredPeerProviderCheck[];
  matcher: AliasManager | null;
  activeMappings: PlannedAliasMapping[];
  installation: InstallReport | null;
  installDiagnostics: ResolverDiagnostic[];
}

export interface PublishedGeneration {
  readonly rules: Readonly<ResolutionDraft>;
  readonly revision: number;
  readonly signature: string;
  readonly providers: ReadonlyMap<string, string>;
  readonly aliasPaths: readonly Readonly<AliasPathMapping>[];
  readonly aliasVerifier?: ReturnType<typeof createAliasProviderVerifier>;
  readonly peerVerifier?: ReturnType<typeof createPeerProviderVerifier>;
  readonly error: ResolutionError | null;
  readonly invalidated: boolean;
  readonly watch?: { files: WatchedFiles; snapshot?: WatchSnapshot };
}

export function emptyDraft(installation: InstallReport | null = null): ResolutionDraft {
  return {
    analysis: null,
    matcher: null,
    activeMappings: [],
    installation,
    installDiagnostics: [],
  };
}

export function setDraftAnalysis(
  draft: ResolutionDraft,
  { result, scopeRequests, packageLookups, peerProviderChecks }: AnalyzedProject,
): void {
  draft.analysis = result;
  draft.scopeRequests = scopeRequests;
  draft.packageLookups = packageLookups;
  draft.peerProviderChecks = peerProviderChecks;
}

/** Compile active rules while keeping the complete analysis available for diagnostics. */
export function compileActiveMappings(
  draft: ResolutionDraft,
  mappings: readonly PlannedAliasMapping[],
  options: ResolvedOptions,
  fileSystemCache: FileSystemCache,
  blockedAliasNames: ReadonlySet<string> = new Set(),
): void {
  const activeAliasNames = new Set(mappings.map((mapping) => mapping.aliasName));
  const inactiveAliasNames = new Set(blockedAliasNames);
  for (const mapping of draft.analysis?.aliasMappings ?? []) {
    if (!activeAliasNames.has(mapping.aliasName)) {
      inactiveAliasNames.add(mapping.aliasName);
    }
  }

  const inactiveAliases = [...inactiveAliasNames];
  const activeMappings = mappings.map((mapping) => {
    if (inactiveAliasNames.size === 0) {
      return mapping;
    }

    const blockedPaths = new Set(
      Object.entries(mapping.peerImporterPaths ?? {})
        .filter(([aliasName]) => inactiveAliasNames.has(aliasName))
        .flatMap(([, paths]) => paths),
    );
    return {
      ...mapping,
      peerImporterPaths: Object.fromEntries(
        Object.entries(mapping.peerImporterPaths ?? {}).filter(
          ([aliasName]) => !inactiveAliasNames.has(aliasName),
        ),
      ),
      importerPaths: mapping.importerPaths.filter(
        (importerPath) =>
          !blockedPaths.has(importerPath) &&
          !inactiveAliases.some((aliasName) => isAliasPackagePath(importerPath, aliasName)),
      ),
    };
  });

  draft.activeMappings = activeMappings;
  draft.matcher ??= createAliasManager(options, fileSystemCache);
  draft.matcher.initFromMappings(activeMappings);
}

/**
 * Check whether an importer path belongs to an alias package directory.
 * Package paths can be nested under pnpm's virtual store, so matching the
 * `node_modules/<alias>` segment is more reliable than checking a basename.
 */
function isAliasPackagePath(importerPath: string, aliasName: string): boolean {
  const normalizedPath = importerPath.replace(/\\/g, '/').replace(/\/+$/, '');
  const marker = `node_modules/${aliasName}`;
  return (
    normalizedPath === marker ||
    normalizedPath.startsWith(`${marker}/`) ||
    normalizedPath.endsWith(`/${marker}`) ||
    normalizedPath.includes(`/${marker}/`)
  );
}

export function inspectGeneration(
  draft: Readonly<ResolutionDraft>,
  options: Pick<ResolvedOptions, 'includeRedirects' | 'excludeRedirects'>,
) {
  const aliasPaths = draft.matcher?.getAliasPathMappings() ?? [];
  const providers = describeProviders(aliasPaths);
  const mappings = draft.activeMappings
    .map((mapping) => {
      const requests = draft.scopeRequests?.get(mapping.aliasName);
      return [
        mapping.originalName,
        mapping.aliasName,
        mapping.resolvedVersion,
        [...mapping.usedBy].sort(),
        mapping.workspaceEntryNames ? [...mapping.workspaceEntryNames].sort() : null,
        [...mapping.allDependents].sort(),
        [...mapping.importerPaths].sort(),
        mapping.excludedImporterPaths ? [...mapping.excludedImporterPaths].sort() : null,
        [...new Set(options.includeRedirects[mapping.originalName])].sort(),
        [...new Set(options.excludeRedirects[mapping.originalName])].sort(),
        ...(requests
          ? [
              [...requests.hostEntries].sort(),
              [...requests.hostDependencies].sort(),
              [...requests.transitive].sort(),
            ]
          : []),
        ...(mapping.targetPackageName ? [mapping.targetPackageName] : []),
      ];
    })
    .sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  const signature = createHash('sha256')
    .update(JSON.stringify([mappings, providers, draft.peerProviderChecks]))
    .digest('hex');
  return { providers, signature, aliasPaths };
}

function describeProviders(aliasPaths: readonly AliasPathMapping[]) {
  return aliasPaths
    .map((mapping) => {
      const cachedPath = getCachedRealPath(mapping.path);
      let path = cachedPath ?? mapping.path;
      if (cachedPath === undefined) {
        try {
          path = observedRealpath(path);
        } catch {
          /* Missing providers are diagnosed by analysis. */
        }
      }
      return [mapping.aliasName, path, readPackageJsonCached(path)] as const;
    })
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

export type GenerationEvidence = ReturnType<typeof inspectGeneration>;

export function publishGeneration(
  draft: Readonly<ResolutionDraft>,
  { providers, signature, aliasPaths }: GenerationEvidence,
  revision: number,
  strict: boolean,
  fileSystemCache: FileSystemCache,
  invalidated: boolean,
): PublishedGeneration {
  const versions = new Map(
    providers.map(([name, path, manifest]) => [
      name,
      createHash('sha256')
        .update(JSON.stringify([path, manifest]))
        .digest('hex'),
    ]),
  );
  const errors = generationDiagnostics(draft).filter(
    (diagnostic) => diagnostic.severity === 'error',
  );
  const { matcher, peerProviderChecks } = draft;
  return {
    rules: { ...draft, installDiagnostics: [...draft.installDiagnostics] },
    revision,
    signature,
    providers: versions,
    aliasPaths,
    aliasVerifier:
      strict && matcher && providers.length
        ? createAliasProviderVerifier(
            providers,
            (path) => matcher.moduleRealPath(path),
            (directory) => readPackageJsonCached(directory, fileSystemCache),
          )
        : undefined,
    peerVerifier:
      matcher && peerProviderChecks
        ? createPeerProviderVerifier(
            peerProviderChecks,
            (path) => matcher.modulePaths(path),
            (directory) => readPackageJsonCached(directory, fileSystemCache),
          )
        : undefined,
    error: errors.length ? new ResolutionError(structuredClone(errors)) : null,
    invalidated,
  };
}

function importerAmbiguityKey({ packageName, aliases, importerPaths }: ResolverDiagnostic): string {
  return JSON.stringify([
    packageName,
    aliases,
    importerPaths?.map((path) => path.replace(/\\/g, '/')),
  ]);
}

export function generationDiagnostics(rules: Readonly<ResolutionDraft>): ResolverDiagnostic[] {
  const analysis = rules.analysis?.diagnostics ?? [];
  const runtime = rules.matcher?.getDiagnostics?.() ?? [];
  if (runtime.length === 0) return [...analysis, ...rules.installDiagnostics];

  // Keep the initialization diagnostic with its configured requesters when
  // an actual import encounters the same set of rules at the same path.
  const knownAmbiguities = new Set(
    analysis.filter(({ code }) => code === 'AMBIGUOUS_IMPORTER').map(importerAmbiguityKey),
  );
  return [
    ...analysis,
    ...rules.installDiagnostics,
    ...runtime.filter(
      (entry) =>
        entry.code !== 'AMBIGUOUS_IMPORTER' || !knownAmbiguities.has(importerAmbiguityKey(entry)),
    ),
  ];
}
