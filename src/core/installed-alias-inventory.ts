import { join } from 'node:path';
import type { AliasMapping, PackageJson, ResolvedOptions, ResolverDiagnostic } from '../types';
import { observedDirectoryEntry } from '../utils/dependency-inputs';
import { canonicalPath, fileExists, findPackagePath, readPackageJsonCached } from '../utils/fs';
import { createLogger } from '../utils/logger';
import { compare, createAliasInstallSpec, generateAliasName } from '../utils/semver';
import { parseNpmAlias } from '../utils/version-spec';
import type { WorkspaceDetector } from './workspace-detector';

const logger = createLogger('dependency-analyzer');

interface AliasSlot {
  path: string;
  accessError?: string;
}

function findLocalAliasSlot(aliasName: string, directory: string): AliasSlot | undefined {
  const path = join(directory, 'node_modules', aliasName);
  try {
    return observedDirectoryEntry(path) ? { path } : undefined;
  } catch (error) {
    return { path, accessError: String(error) };
  }
}

/** Locate the slot that must be checked before an installer can use this name. */
export function findAliasInstallLocation(
  aliasName: string,
  directory: string,
): AliasSlot | undefined {
  const local = findLocalAliasSlot(aliasName, directory);
  if (local) return local;
  const path = findPackagePath(aliasName, directory);
  return path ? { path } : undefined;
}

export interface InstalledAlias {
  name: string;
  version: string;
  installedPath: string;
  manifest: PackageJson;
  scope: 'local' | 'workspace';
}

interface AliasDiscovery {
  candidates: readonly InstalledAlias[];
  ambiguity?: ResolverDiagnostic;
}

function declaredDependencies(manifest: PackageJson | null): Record<string, string> {
  return {
    ...manifest?.dependencies,
    ...manifest?.devDependencies,
    ...manifest?.optionalDependencies,
  };
}

/** The declarations and installed identities for one analysis. */
export class InstalledAliasInventory {
  readonly workspaceRoot: string | null;
  private readonly hostDeclarations: Record<string, string>;
  private readonly declaredNames: ReadonlySet<string>;
  private readonly reservedNames: ReadonlySet<string>;
  private readonly hostAliases = new Map<string, string[]>();
  private readonly discovered = new Map<string, AliasDiscovery>();
  private readonly occupiedNames = new Map<string, boolean>();

  constructor(
    private readonly options: Pick<ResolvedOptions, 'projectRoot' | 'aliasPrefix'>,
    hostManifest: PackageJson,
    private readonly workspace: WorkspaceDetector,
    private readonly watchFiles: Set<string>,
    preparedAliases: readonly AliasMapping[],
  ) {
    const { projectRoot } = options;
    watchFiles.add(join(projectRoot, 'package.json'));
    const workspaceInfo = workspace.detect();
    const { workspaceRoot } = workspaceInfo;
    this.workspaceRoot = workspaceRoot;
    if (workspaceRoot) {
      watchFiles.add(join(workspaceRoot, 'package.json'));
      const workspaceFile = join(workspaceRoot, 'pnpm-workspace.yaml');
      if (fileExists(workspaceFile)) watchFiles.add(workspaceFile);
    }

    const declared = declaredDependencies(hostManifest);
    // An installer can be configured to skip saving. Fresh analysis can
    // verify its aliases using the completed plan and the current tree.
    const installedWithoutDeclaration = Object.fromEntries(
      preparedAliases
        .filter(({ aliasName }) => !Object.hasOwn(declared, aliasName))
        .map(({ aliasName, originalName, resolvedVersion }) => [
          aliasName,
          'npm:' + originalName + '@' + resolvedVersion,
        ]),
    );
    this.hostDeclarations = { ...installedWithoutDeclaration, ...declared };
    const workspaceDeclarations =
      workspaceRoot && workspaceRoot !== projectRoot
        ? declaredDependencies(readPackageJsonCached(workspaceRoot))
        : {};
    this.declaredNames = new Set([
      ...Object.keys(this.hostDeclarations),
      ...Object.keys(workspaceDeclarations),
    ]);
    this.reservedNames = new Set([
      ...this.declaredNames,
      ...Object.keys(workspaceInfo.catalog ?? {}),
      ...Object.values(workspaceInfo.catalogs ?? {}).flatMap((catalog) =>
        Object.keys(catalog ?? {}),
      ),
    ]);

    for (const [aliasName, spec] of Object.entries(this.hostDeclarations)) {
      const parsed = typeof spec === 'string' ? parseNpmAlias(spec) : null;
      if (!parsed) continue;
      const [packageName, version] = parsed;
      const aliases = this.hostAliases.get(packageName) ?? [];
      aliases.push(aliasName);
      this.hostAliases.set(packageName, aliases);
      logger.debug(`Found npm alias: ${aliasName} -> ${packageName}@${version}`);
    }
  }

  hasDeclaration(name: string): boolean {
    return this.declaredNames.has(name);
  }

  discover(packageName: string): AliasDiscovery {
    const cached = this.discovered.get(packageName);
    if (cached) return cached;
    const discovery = this.discoverInstalledAliases(packageName);
    this.discovered.set(packageName, discovery);
    return discovery;
  }

  planInstall(
    packageName: string,
    version: string,
    pendingNames: ReadonlySet<string>,
  ): { aliasName: string; installSpec: string } {
    const aliasName = this.uniqueAliasName(packageName, version, pendingNames);
    return { aliasName, installSpec: createAliasInstallSpec(aliasName, packageName, version) };
  }

  private discoverInstalledAliases(packageName: string): AliasDiscovery {
    const host = this.options.projectRoot;
    const candidates = new Map<string, InstalledAlias>();
    for (const name of this.hostAliases.get(packageName) ?? []) {
      const candidate = this.installedAlias(name, packageName, host, 'local');
      if (candidate) candidates.set(name, candidate);
    }

    if (this.workspaceRoot) {
      for (const { aliasName } of this.workspace.findWorkspaceAliases(packageName)) {
        const local = candidates.get(aliasName);
        const workspace = this.installedAlias(
          aliasName,
          packageName,
          this.workspaceRoot,
          'workspace',
        );
        const visible =
          local ??
          (this.workspaceRoot === host
            ? workspace
            : this.installedAlias(aliasName, packageName, host, 'workspace'));
        // A declared host override can own its visible provider. A second
        // npm alias declaration or an undeclared shadow leaves two identities.
        if (
          visible &&
          workspace &&
          visible.installedPath !== workspace.installedPath &&
          (local || !Object.hasOwn(this.hostDeclarations, aliasName))
        ) {
          const ambiguity: ResolverDiagnostic = {
            code: 'AMBIGUOUS_ALIAS_SCOPE',
            severity: 'error',
            packageName,
            aliases: [aliasName],
            message: 'Alias resolves to multiple installed identities: ' + aliasName,
          };
          logger.warn(
            `Alias reuse skipped: ${JSON.stringify({
              code: ambiguity.code,
              packageName,
              aliasName,
              candidates: [
                { installedPath: visible.installedPath, scope: 'local', version: visible.version },
                {
                  installedPath: workspace.installedPath,
                  scope: 'workspace',
                  version: workspace.version,
                },
              ],
            })}`,
          );
          return { candidates: [], ambiguity };
        }
        if (visible) candidates.set(aliasName, visible);
      }
    }

    return {
      candidates: [...candidates.values()].sort((a, b) =>
        a.scope === b.scope
          ? compare(b.version, a.version) || a.name.localeCompare(b.name)
          : a.scope.localeCompare(b.scope),
      ),
    };
  }

  private installedAlias(
    name: string,
    packageName: string,
    directory: string,
    scope: InstalledAlias['scope'],
  ): InstalledAlias | undefined {
    const directoryPath = findPackagePath(name, directory);
    if (!directoryPath) return undefined;
    const installedPath = canonicalPath(directoryPath);
    this.watchFiles.add(join(installedPath, 'package.json'));
    const manifest = readPackageJsonCached(installedPath);
    if (manifest?.name !== packageName || !manifest.version) return undefined;
    return { name, version: manifest.version, installedPath, manifest, scope };
  }

  private uniqueAliasName(
    packageName: string,
    version: string,
    pendingNames: ReadonlySet<string>,
  ): string {
    const prefix = this.options.aliasPrefix;
    const baseName = prefix + generateAliasName(packageName, version);
    const reserved = (name: string) => pendingNames.has(name) || this.isReserved(name);
    if (!reserved(baseName)) return baseName;

    const versionSuffix = version.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    const nameWithVersion = `${prefix}${packageName.replace(/^@/, '').replace(/\//g, '-')}-${versionSuffix}`;
    if (!reserved(nameWithVersion)) return nameWithVersion;

    let counter = 2;
    while (reserved(`${baseName}-${counter}`)) counter++;
    return `${baseName}-${counter}`;
  }

  private isReserved(name: string): boolean {
    if (this.reservedNames.has(name)) return true;
    const cached = this.occupiedNames.get(name);
    if (cached !== undefined) return cached;
    const host = this.options.projectRoot;
    const local = findAliasInstallLocation(name, host);
    const hasLocalSlot = local !== undefined && local.accessError === undefined;
    const workspace =
      !hasLocalSlot && this.workspaceRoot && this.workspaceRoot !== host
        ? findLocalAliasSlot(name, this.workspaceRoot)
        : undefined;
    // Inaccessible slots still fail installation preflight. Treating every
    // unreadable name as occupied here could make suffix selection unbounded.
    const occupied =
      hasLocalSlot || (workspace !== undefined && workspace.accessError === undefined);
    this.occupiedNames.set(name, occupied);
    return occupied;
  }
}
