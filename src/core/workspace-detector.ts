import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import picomatch from 'picomatch';
import { parse as parseYaml } from 'yaml';
import { createLogger } from '../utils/logger';
import {
  canonicalPath,
  fileExists,
  findPackagePath,
  iterateParentDirs,
  readPackageJsonCached,
  relativeWithinDirectory,
  type PackageLookupTrace,
} from '../utils/fs';
import { observedLinkTarget, observedReadText } from '../utils/dependency-inputs';
import { isValidRange, isValidVersion } from '../utils/semver';
import { parseNpmAlias } from '../utils/version-spec';
import type {
  PnpmWorkspaceConfig,
  WorkspaceDetectionResult,
  CatalogResolution,
  WorkspaceAliasInfo,
} from '../types/index';

const logger = createLogger('workspace-detector');

/** 版本协议类型 */
type VersionProtocol = 'catalog' | 'workspace' | 'npm' | 'file' | 'link' | 'portal' | 'normal';

/** 协议前缀到类型的映射 */
const PROTOCOL_PREFIXES: Record<string, VersionProtocol> = {
  'catalog:': 'catalog',
  'workspace:': 'workspace',
  'npm:': 'npm',
  'file:': 'file',
  'link:': 'link',
  'portal:': 'portal',
};

function isInsideWorkspace(root: string, directory: string): boolean {
  return relativeWithinDirectory(root, directory) !== undefined;
}

function isWorkspaceSource(root: string, directory: string): boolean {
  const location = relativeWithinDirectory(root, directory);
  return location !== undefined && !location.split(sep).includes('node_modules');
}

type WorkspaceMatch = (path: string) => boolean;

function compileWorkspacePatterns(patterns: unknown, npmExclusions: boolean): WorkspaceMatch {
  if (!Array.isArray(patterns) || !patterns.every((pattern) => typeof pattern === 'string')) {
    return () => false;
  }

  const included: { location: string; matches: WorkspaceMatch }[] = [];
  const excluded: typeof included = [];
  for (const pattern of patterns) {
    const bangs = npmExclusions
      ? (pattern.match(/^!+/)?.[0].length ?? 0)
      : Number(pattern.startsWith('!') && !pattern.startsWith('!('));
    const location = posix.normalize(pattern.slice(bangs).replace(/^\/+/, '')).replace(/\/$/, '');
    if (location === '.') continue;
    const matches = picomatch(location, { nonegate: true });
    if (bangs % 2 === 1) {
      excluded.push({ location, matches });
      continue;
    }
    if (npmExclusions) {
      // npm compares declarations and advances after removing a matching exclusion.
      for (let index = 0; index < excluded.length; index++) {
        if (excluded[index]!.matches(location)) excluded.splice(index, 1);
      }
    }
    included.push({ location, matches });
  }

  // npm removes excluded declarations before globbing, then applies ignores with dot matching.
  const active = npmExclusions
    ? included.filter(({ location }) => !excluded.some(({ matches }) => matches(location)))
    : included;
  const ignored = excluded.map(({ location, matches }) =>
    npmExclusions ? picomatch(location, { nonegate: true, dot: true }) : matches,
  );
  return (path) =>
    active.some(({ matches }) => matches(path)) && !ignored.some((match) => match(path));
}

interface InjectedSource {
  path: string;
  member: boolean;
}

/**
 * 从依赖对象中提取指定包的别名
 */
function extractAliasesFromDeps(
  deps: Record<string, string> | undefined,
  targetPackage: string,
  definedIn: string,
  existingAliases: Set<string>,
): WorkspaceAliasInfo[] {
  if (!deps) return [];

  const aliases: WorkspaceAliasInfo[] = [];

  for (const [aliasName, versionSpec] of Object.entries(deps)) {
    if (typeof versionSpec !== 'string') continue;
    if (existingAliases.has(aliasName)) continue;

    const parsed = parseNpmAlias(versionSpec);
    if (parsed?.[0] === targetPackage) {
      aliases.push({
        aliasName,
        targetPackage,
        versionSpec: parsed[1],
        definedIn,
        isWorkspaceRoot: true,
      });
      existingAliases.add(aliasName);

      logger.debug(`Found alias: ${aliasName} -> ${targetPackage}@${parsed[1]} (in ${definedIn})`);
    }
  }

  return aliases;
}

/**
 * Workspace 检测器
 * 负责检测 monorepo 结构、解析 catalog 协议、查找 workspace 级别别名
 */
export class WorkspaceDetector {
  private readonly workspaceByDirectory = new Map<string, WorkspaceDetectionResult>();
  private readonly injectedSourcesByRoot = new Map<string, Map<string, InjectedSource | null>>();
  private readonly workspaceMatches = new Map<string, WorkspaceMatch>();

  constructor(
    private readonly projectRoot: string,
    private readonly watchFiles?: Set<string>,
  ) {}

  /**
   * 获取 workspace 检测结果
   */
  detect(): WorkspaceDetectionResult {
    return this.detectWorkspace(this.projectRoot);
  }

  /**
   * 重置缓存
   */
  reset(): void {
    this.workspaceByDirectory.clear();
    this.injectedSourcesByRoot.clear();
    this.workspaceMatches.clear();
  }

  /**
   * 解析 catalog: 协议的版本
   * @param packageName 包名
   * @param versionSpec 版本规格（如 "catalog:" 或 "catalog:react17"）
   */
  resolveCatalogVersion(packageName: string, versionSpec: string): CatalogResolution {
    const result: CatalogResolution = {
      original: versionSpec,
      resolved: null,
      catalogName: 'default',
      success: false,
    };

    // 解析 catalog 名称
    if (versionSpec === 'catalog:' || versionSpec === 'catalog:default') {
      result.catalogName = 'default';
    } else if (versionSpec.startsWith('catalog:')) {
      result.catalogName = versionSpec.slice('catalog:'.length);
    } else {
      // 不是 catalog 协议
      return result;
    }

    const workspace = this.detect();
    if (!workspace.isMonorepo || !workspace.workspaceRoot) {
      logger.warn(`Cannot resolve catalog: protocol - not in a monorepo`);
      return result;
    }

    // 从 catalog 中查找版本
    if (result.catalogName === 'default') {
      // 默认 catalog
      const version = workspace.catalog?.[packageName];
      if (version) {
        result.resolved = version;
        result.success = true;
        logger.debug(`Resolved ${packageName} from default catalog: ${version}`);
      }
    } else {
      // 命名 catalog
      const namedCatalog = workspace.catalogs?.[result.catalogName];
      if (namedCatalog) {
        const version = namedCatalog[packageName];
        if (version) {
          result.resolved = version;
          result.success = true;
          logger.debug(`Resolved ${packageName} from catalog:${result.catalogName}: ${version}`);
        }
      }
    }

    if (!result.success) {
      logger.warn(`Package "${packageName}" not found in catalog:${result.catalogName}`);
    }

    return result;
  }

  /**
   * 解析版本规格（支持各种特殊协议）
   * @param packageName 包名
   * @param versionSpec 版本规格
   * @returns 解析后的普通版本范围，或 null（如无法解析）
   */
  resolveVersionSpec(
    packageName: string,
    versionSpec: string,
    importer = this.projectRoot,
  ): string | null {
    const protocol = this.getVersionProtocol(versionSpec);

    switch (protocol) {
      case 'catalog': {
        const resolution = this.resolveCatalogVersion(packageName, versionSpec);
        return resolution.resolved;
      }
      case 'workspace':
        return this.resolveWorkspaceVersion(
          packageName,
          versionSpec.slice('workspace:'.length),
          importer,
        );
      case 'file':
      case 'link':
      case 'portal':
        // 这些协议无法确定具体版本，返回 * 让其匹配任何版本
        return '*';
      case 'npm': {
        const parsed = parseNpmAlias(versionSpec);
        return parsed?.[1] ?? null;
      }
      default:
        // 普通版本号或范围
        return versionSpec;
    }
  }

  private resolveWorkspaceVersion(
    packageName: string,
    spec: string,
    importer: string,
  ): string | null {
    if (spec !== '' && spec !== '*' && isValidRange(spec)) return spec;
    const relativePath = /^\.{1,2}[/\\]/.test(spec);
    if (!relativePath && !['', '*', '^', '~'].includes(spec)) return null;

    const trace: Partial<PackageLookupTrace> = {};
    const installed = findPackagePath(packageName, importer, undefined, trace);
    if (!installed) return null;
    const owner = canonicalPath(importer);
    const workspace = this.detectWorkspace(owner);
    const provider = canonicalPath(installed);
    const source = this.findWorkspaceSource(
      provider,
      workspace,
      trace.manifest && dirname(trace.manifest),
    );
    if (!source) return null;
    if (relativePath) {
      const declaringSource = this.findWorkspaceSource(owner, workspace);
      if (!declaringSource || source !== canonicalPath(resolve(declaringSource, spec))) return null;
    }
    const manifest = readPackageJsonCached(provider);
    if (manifest?.name !== packageName || !manifest.version || !isValidVersion(manifest.version)) {
      return null;
    }
    const prefix = spec === '^' || spec === '~' ? spec : '';
    return prefix + manifest.version;
  }

  private findWorkspaceSource(
    directory: string,
    workspace: WorkspaceDetectionResult,
    slot?: string,
  ): string | null {
    const root = workspace.workspaceRoot;
    if (!root || !isInsideWorkspace(root, directory)) return null;
    if (isWorkspaceSource(root, directory)) {
      if (this.detectWorkspace(directory).workspaceRoot !== root) return null;
      if (this.isWorkspaceMember(root, workspace.workspaceType, directory)) return directory;
      if (!slot || slot === directory) return null;
      // A package manager can link to the declared member through a symbolic directory.
      let link: string | undefined;
      try {
        link = observedLinkTarget(slot);
      } catch {
        return null;
      }
      const declared = link ? resolve(dirname(slot), link) : slot;
      return this.isWorkspaceMember(root, workspace.workspaceType, declared) &&
        canonicalPath(declared) === directory
        ? directory
        : null;
    }
    if (workspace.workspaceType !== 'pnpm') return null;

    // A pnpm injection is a real directory inside node_modules. Verify its
    // installed slot against pnpm's source record and the source manifest.
    const source = this.injectedSources(root).get(directory);
    if (!source?.member || this.detectWorkspace(source.path).workspaceRoot !== root) return null;
    this.watchFiles?.add(join(source.path, 'package.json'));
    const local = readPackageJsonCached(source.path);
    const installed = readPackageJsonCached(directory);
    return local?.name &&
      local.version &&
      local.name === installed?.name &&
      local.version === installed.version
      ? source.path
      : null;
  }

  private isWorkspaceMember(
    root: string,
    type: WorkspaceDetectionResult['workspaceType'],
    directory: string,
  ): boolean {
    const location = relativeWithinDirectory(root, directory);
    if (location === undefined) return false;
    if (location === '') return true;
    const parts = location.split(sep);
    if (parts.includes('node_modules')) return false;
    let matches = this.workspaceMatches.get(root);
    if (!matches) {
      matches = compileWorkspacePatterns(this.workspacePatterns(root, type), type === 'npm');
      this.workspaceMatches.set(root, matches);
    }
    return matches(parts.join('/'));
  }

  private workspacePatterns(
    root: string,
    type: WorkspaceDetectionResult['workspaceType'],
  ): unknown {
    if (type === 'pnpm') {
      return this.parsePnpmWorkspaceYaml(join(root, 'pnpm-workspace.yaml')).packages;
    }
    if (type === 'lerna') {
      const file = join(root, 'lerna.json');
      this.watchFiles?.add(file);
      try {
        return (
          (JSON.parse(observedReadText(file)) as { packages?: unknown })?.packages ?? ['packages/*']
        );
      } catch {
        return undefined;
      }
    }
    const workspaces = readPackageJsonCached(root)?.workspaces;
    return Array.isArray(workspaces) ? workspaces : workspaces?.packages;
  }

  private injectedSources(root: string): ReadonlyMap<string, InjectedSource | null> {
    const cached = this.injectedSourcesByRoot.get(root);
    if (cached) return cached;

    const sources = new Map<string, InjectedSource | null>();
    this.injectedSourcesByRoot.set(root, sources);
    const file = join(root, 'node_modules', '.modules.yaml');
    this.watchFiles?.add(file);
    let metadata: { injectedDeps?: Record<string, unknown> } | null;
    try {
      metadata = parseYaml(observedReadText(file)) as typeof metadata;
    } catch {
      return sources;
    }
    for (const [local, slots] of Object.entries(metadata?.injectedDeps ?? {})) {
      if (!Array.isArray(slots)) continue;
      const directory = resolve(root, local);
      if (!isWorkspaceSource(root, directory)) continue;
      const source = canonicalPath(directory);
      if (!isWorkspaceSource(root, source)) continue;
      const member =
        this.isWorkspaceMember(root, 'pnpm', directory) ||
        this.isWorkspaceMember(root, 'pnpm', source);
      for (const slot of slots) {
        if (typeof slot !== 'string') continue;
        const path = resolve(root, slot);
        if (!isInsideWorkspace(root, path)) continue;
        const physicalSlot = canonicalPath(path);
        if (!isInsideWorkspace(root, physicalSlot) || isWorkspaceSource(root, physicalSlot))
          continue;
        const previous = sources.get(physicalSlot);
        sources.set(
          physicalSlot,
          previous === undefined || previous?.path === source
            ? { path: source, member: member || previous?.member === true }
            : null,
        );
      }
    }
    return sources;
  }

  /**
   * 判断版本规格的协议类型
   */
  getVersionProtocol(versionSpec: string): VersionProtocol {
    for (const [prefix, protocol] of Object.entries(PROTOCOL_PREFIXES)) {
      if (versionSpec.startsWith(prefix)) {
        return protocol;
      }
    }

    return 'normal';
  }

  /**
   * 从 workspace 根目录和 catalog 中查找已存在的别名
   */
  findWorkspaceAliases(targetPackage: string): WorkspaceAliasInfo[] {
    const workspace = this.detect();

    if (!workspace.isMonorepo || !workspace.workspaceRoot) {
      return [];
    }

    const existingAliases = new Set<string>();
    const aliases: WorkspaceAliasInfo[] = [];
    const catalogPath = join(workspace.workspaceRoot, 'pnpm-workspace.yaml');

    // 1. 从 catalog 中查找别名（pnpm workspace 特有）
    if (workspace.workspaceType === 'pnpm') {
      // 检查默认 catalog
      aliases.push(
        ...extractAliasesFromDeps(workspace.catalog, targetPackage, catalogPath, existingAliases),
      );

      // 检查命名 catalogs
      if (workspace.catalogs) {
        for (const catalog of Object.values(workspace.catalogs)) {
          aliases.push(
            ...extractAliasesFromDeps(catalog, targetPackage, catalogPath, existingAliases),
          );
        }
      }
    }

    // 2. 从 workspace 根目录的 package.json 查找别名
    const rootPkgPath = join(workspace.workspaceRoot, 'package.json');
    const rootPkgJson = readPackageJsonCached(workspace.workspaceRoot);
    if (rootPkgJson) {
      aliases.push(
        ...extractAliasesFromDeps(
          { ...rootPkgJson.dependencies, ...rootPkgJson.optionalDependencies },
          targetPackage,
          rootPkgPath,
          existingAliases,
        ),
        ...extractAliasesFromDeps(
          rootPkgJson.devDependencies,
          targetPackage,
          rootPkgPath,
          existingAliases,
        ),
      );
    }

    return aliases;
  }

  /**
   * 获取 workspace 根目录
   */
  getWorkspaceRoot(): string | null {
    const result = this.detect();
    return result.workspaceRoot;
  }

  /**
   * 检测 workspace
   */
  private detectWorkspace(directory: string): WorkspaceDetectionResult {
    const visited: string[] = [];
    let result: WorkspaceDetectionResult | null = null;
    for (const dir of iterateParentDirs(directory)) {
      const cached = this.workspaceByDirectory.get(dir);
      if (cached) {
        result = cached;
        break;
      }
      visited.push(dir);
      result = this.tryDetectWorkspaceAt(dir);
      if (result) break;
    }
    result ??= {
      isMonorepo: false,
      workspaceRoot: null,
      workspaceType: 'none',
    };
    for (const dir of visited) this.workspaceByDirectory.set(dir, result);
    return result;
  }

  /**
   * 尝试在指定目录检测 workspace
   */
  private tryDetectWorkspaceAt(dir: string): WorkspaceDetectionResult | null {
    // 1. 检查 pnpm-workspace.yaml（pnpm monorepo）
    const pnpmWorkspacePath = join(dir, 'pnpm-workspace.yaml');
    if (fileExists(pnpmWorkspacePath)) {
      this.watchFiles?.add(pnpmWorkspacePath);
      const config = this.parsePnpmWorkspaceYaml(pnpmWorkspacePath);
      logger.debug(`Detected pnpm workspace at: ${dir}`);

      return {
        isMonorepo: true,
        workspaceRoot: dir,
        currentProjectPath: relative(dir, this.projectRoot) || '.',
        workspaceType: 'pnpm',
        catalog: config.catalog,
        catalogs: config.catalogs,
      };
    }

    // 2. 检查 package.json 中的 workspaces 字段（yarn/npm workspaces）
    const pkgJson = readPackageJsonCached(dir);
    if (pkgJson?.workspaces) {
      const isYarn = fileExists(join(dir, 'yarn.lock'));
      const workspaceType = isYarn ? 'yarn' : 'npm';
      logger.debug(`Detected ${workspaceType} workspace at: ${dir}`);

      return {
        isMonorepo: true,
        workspaceRoot: dir,
        currentProjectPath: relative(dir, this.projectRoot) || '.',
        workspaceType,
      };
    }

    // 3. 检查 lerna.json
    if (fileExists(join(dir, 'lerna.json'))) {
      logger.debug(`Detected lerna workspace at: ${dir}`);

      return {
        isMonorepo: true,
        workspaceRoot: dir,
        currentProjectPath: relative(dir, this.projectRoot) || '.',
        workspaceType: 'lerna',
      };
    }

    return null;
  }

  /**
   * 解析 pnpm-workspace.yaml
   */
  private parsePnpmWorkspaceYaml(filePath: string): PnpmWorkspaceConfig {
    try {
      const content = observedReadText(filePath);
      const parsed = parseYaml(content) as PnpmWorkspaceConfig | null;
      return parsed ?? {};
    } catch (error) {
      logger.warn(`Failed to parse pnpm-workspace.yaml: ${String(error)}`);
      return {};
    }
  }
}

/**
 * 创建 Workspace 检测器实例
 */
export function createWorkspaceDetector(
  projectRoot: string,
  watchFiles?: Set<string>,
): WorkspaceDetector {
  return new WorkspaceDetector(projectRoot, watchFiles);
}
