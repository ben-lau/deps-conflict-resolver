import { basename, join, dirname, isAbsolute, relative, resolve, sep } from 'path';
import { createRequire } from 'module';
import { pathToFileURL } from 'url';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { PackageJson } from '../types/index';
import { directDirectoryPath } from './dependency-input-paths';
import { LruCache } from './lru-cache';
import { requestPackageName } from './module-request';
import type { PreparationMetrics } from './preparation-metrics';
import {
  currentDependencyInputs,
  observedExists,
  observedIsDirectory,
  observedLookupDirectory,
  observedLookupManifest,
  observedReadText,
  observedRealpath,
  DependencyInputs,
  type PackageLookups,
} from './dependency-inputs';

/**
 * 从 startDir 开始向上遍历父目录（包含 startDir 与根目录）
 * 用于统一实现“向上查找”的逻辑，避免各处重复 while 循环。
 */
export function* iterateParentDirs(startDir: string): Generator<string> {
  let currentDir = startDir;

  while (true) {
    yield currentDir;

    const parentDir = dirname(currentDir);
    if (parentDir === currentDir) {
      break; // 到达根目录
    }

    currentDir = parentDir;
  }
}

export function relativeWithinDirectory(root: string, directory: string): string | undefined {
  const location = relative(root, directory);
  if (isAbsolute(location) || location === '..' || location.startsWith(`..${sep}`)) {
    return undefined;
  }
  return location;
}

export function createFileSystemCache(metrics?: PreparationMetrics) {
  return {
    metrics,
    packageJsonCache: new LruCache<string, PackageJson | null>({ maxEntries: 5000 }),
    lookupPaths: new LruCache<string, readonly string[]>({ maxEntries: 1000 }),
    packagePathCache: new LruCache<string, string | null>({ maxEntries: 20_000 }),
    lookupDirectories: new LruCache<string, boolean>({ maxEntries: 5000 }),
    lookupManifests: new LruCache<string, boolean>({ maxEntries: 20_000 }),
    // Same budget as lookupDirectories. Eviction only repeats ancestor checks.
    physicalDirectories: new LruCache<string, boolean>({ maxEntries: 5000 }),
    canonicalPathCache: new LruCache<string, { path: string; real: boolean }>({
      maxEntries: 20_000,
    }),
  };
}

export type FileSystemCache = ReturnType<typeof createFileSystemCache>;

const defaultCaches = createFileSystemCache();
const cacheScope = new AsyncLocalStorage<{
  cache: FileSystemCache;
  packageLookups?: PackageLookups;
}>();
const recordingCaches = new WeakMap<DependencyInputs, FileSystemCache>();

export function withFileSystemCache<T>(
  cache: FileSystemCache,
  task: () => T,
  packageLookups?: PackageLookups,
): T {
  return cacheScope.run({ cache, packageLookups }, task);
}

/** Keep report lookups separate from the package paths verified by the build. */
export function withoutPackageLookups<T>(task: () => T): T {
  const scope = cacheScope.getStore();
  return scope?.packageLookups ? withFileSystemCache(scope.cache, task) : task();
}

function getCaches(cache?: FileSystemCache): FileSystemCache {
  const inputs = currentDependencyInputs();
  if (!inputs) return cache ?? cacheScope.getStore()?.cache ?? defaultCaches;
  // A concurrent resolver must never supply a cached answer with no recorded inputs.
  let caches = recordingCaches.get(inputs);
  if (!caches)
    recordingCaches.set(
      inputs,
      (caches = createFileSystemCache(cache?.metrics ?? cacheScope.getStore()?.cache.metrics)),
    );
  return caches;
}

/**
 * 清理本库的 IO 缓存，不修改 Node 的内部模块缓存。
 */
export function clearPackageJsonCache(cache = getCaches()): void {
  const { metrics: _metrics, ...entries } = cache;
  for (const entry of Object.values(entries)) entry.clear();
}

/**
 * 读取已缓存的真实物理路径（仅返回已验证的路径）
 */
export function getCachedRealPath(targetPath: string, cache?: FileSystemCache): string | undefined {
  const cached = getCaches(cache).canonicalPathCache.get(targetPath);
  return cached?.real ? cached.path : undefined;
}

/**
 * 解析目标路径的规范化物理路径（带代际缓存，失败时回退到 resolve）
 */
export function canonicalPath(targetPath: string, cache?: FileSystemCache): string {
  const { canonicalPathCache, physicalDirectories, metrics } = getCaches(cache);
  const cached = canonicalPathCache.get(targetPath);
  if (cached !== undefined) {
    return cached.path;
  }

  let resolved: string;
  let real = true;
  try {
    const direct = directDirectoryPath(targetPath, physicalDirectories);
    if (direct === undefined && metrics) metrics.counts.realpaths++;
    resolved = observedRealpath(targetPath, direct);
  } catch {
    resolved = resolve(targetPath);
    real = false;
  }

  const entry = { path: resolved, real };
  canonicalPathCache.set(targetPath, entry);
  if (real && resolved !== targetPath) {
    canonicalPathCache.set(resolved, entry);
  }
  return resolved;
}

/**
 * 同步读取 JSON 文件（性能更好，减少事件循环开销）
 */
function readJsonFileSync<T = unknown>(filePath: string): T | null {
  try {
    const content = observedReadText(filePath);
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

/**
 * 检查文件是否存在
 */
export function fileExists(filePath: string): boolean {
  return observedExists(filePath);
}

/**
 * 读取 package.json（带缓存）
 * 使用同步读取以减少事件循环开销
 */
export function readPackageJsonCached(dir: string, cache?: FileSystemCache): PackageJson | null {
  const { packageJsonCache, metrics } = getCaches(cache);
  const pkgPath = join(dir, 'package.json');

  const cached = packageJsonCache.get(pkgPath);
  if (cached !== undefined) {
    return cached;
  }

  // 使用同步读取，性能更好
  if (metrics) metrics.counts.manifestReads++;
  const result = readJsonFileSync<PackageJson>(pkgPath);
  // 缓存结果（包含 null，避免重复 IO 探测）
  packageJsonCache.set(pkgPath, result);
  return result;
}

/** Read the manifest visible from an importer and track the physical file for watch. */
export function readVisiblePackageJson(
  packageName: string,
  baseDir: string,
  watchFiles: Set<string>,
): PackageJson | null {
  const packagePath = findPackagePath(packageName, baseDir);
  if (!packagePath) return null;
  watchFiles.add(join(canonicalPath(packagePath), 'package.json'));
  return readPackageJsonCached(packagePath);
}

export function assertProjectDirectory(directory: string): void {
  if (!observedIsDirectory(directory)) {
    throw new Error('Project directory does not exist or is not a directory: ' + directory);
  }
}

/** Find the nearest package.json from a valid starting directory. */
export function findProjectRoot(startDir: string): string | null {
  assertProjectDirectory(startDir);
  for (const dir of iterateParentDirs(startDir)) {
    if (fileExists(join(dir, 'package.json'))) {
      return dir;
    }
  }

  return null;
}

/** Lexical manifest locations consulted while finding one installed package. */
export interface PackageLookupTrace {
  manifest?: string;
  readonly missing: Map<string, string>;
}

/**
 * Locate an installed package directory for metadata inspection. Node supplies
 * lookup order; current filesystem links supply identity. Entry points and
 * exports remain the responsibility of the module/bundler resolver.
 */
export function findPackagePath(
  packageName: string,
  baseDir: string,
  cache?: FileSystemCache,
  trace?: Partial<PackageLookupTrace>,
): string | null {
  const caches = getCaches(cache);
  const { packagePathCache, lookupPaths } = caches;
  const cacheKey = `${baseDir}\0${packageName}`;
  const cached = packagePathCache.get(cacheKey);
  if (cached !== undefined && !trace) {
    return cached;
  }

  const metadataRequest = `${packageName}/package.json`;
  const scope = cacheScope.getStore();
  const lookups = scope?.packageLookups;
  // Directory-wide negative answers are valid for one preparation pass.
  const probes = (currentDependencyInputs() ?? scope) ? caches : undefined;
  const sharesLookupOrder =
    probes !== undefined &&
    !process.versions.pnp &&
    packageName &&
    !packageName.includes(':') &&
    requestPackageName(packageName) === packageName;

  // Node supplies the search order. Checking the current filesystem avoids
  // reusing the cached target of a removed or redirected install slot.
  let visible = findSelfPackagePath(packageName, baseDir, caches);
  if (trace && visible) trace.manifest = join(visible, 'package.json');
  if (!visible) {
    let directories = sharesLookupOrder ? lookupPaths.get(baseDir) : undefined;
    if (!directories) {
      const localRequire = createRequire(pathToFileURL(join(baseDir, 'package.json')));
      directories = localRequire.resolve.paths(metadataRequest) ?? [];
      if (sharesLookupOrder) lookupPaths.set(baseDir, directories);
    }
    for (const directory of directories) {
      visible = findPackageInLookupDirectory(
        directory,
        metadataRequest,
        probes,
        caches.metrics,
        trace,
        lookups?.missing,
      );
      if (visible) break;
    }
  }
  const resolved = visible ? canonicalPath(visible, caches) : null;
  if (lookups && visible && resolved && caches.canonicalPathCache.get(visible)?.real)
    lookups.paths.set(visible, resolved);
  packagePathCache.set(cacheKey, resolved);
  return resolved;
}

/** Resolve relevant package requests and monitor previously irrelevant lookups for changes. */
export function findMatchingPackagePaths(
  requests: readonly string[],
  baseDir: string,
  matches: (request: string, packagePath: string) => boolean,
): Map<string, string> {
  const paths = new Map<string, string>();
  if (requests.length === 0) return paths;

  const matchingPath = (request: string, trace?: Partial<PackageLookupTrace>) => {
    const path = findPackagePath(request, baseDir, undefined, trace);
    return path && matches(request, path) ? path : undefined;
  };
  const collect = () => {
    for (const request of requests) {
      const path = matchingPath(request);
      if (path) paths.set(request, path);
    }
  };
  const inputs = currentDependencyInputs();
  const lookups = cacheScope.getStore()?.packageLookups;
  if (!inputs && !lookups) {
    collect();
    return paths;
  }

  // Use a separate input cache for speculative lookups. Positive matches
  // still get the normal path and lookup-order checks from the caller.
  let observed = new DependencyInputs();
  withoutPackageLookups(() => observed.record(collect));
  recordingCaches.delete(observed);
  const outside: string[] = [];
  for (const request of requests) {
    if (paths.has(request)) {
      const confirmed = matchingPath(request);
      if (confirmed) {
        paths.set(request, confirmed);
        continue;
      }
      paths.delete(request);
      observed.invalidate();
    }
    outside.push(request);
  }
  if (outside.length) {
    const check = (): string | undefined => {
      // Replay Node's lookup order only when the observations have changed.
      if (observed.matches()) return undefined;
      const latest = new DependencyInputs();
      const entered = withoutPackageLookups(() =>
        latest.record(() => {
          const trace: Partial<PackageLookupTrace> = {};
          for (const request of outside) {
            if (matchingPath(request, trace)) return dirname(trace.manifest!);
          }
          return undefined;
        }),
      );
      recordingCaches.delete(latest);
      if (entered) return entered;
      observed = latest;
      return undefined;
    };
    inputs?.add(check, baseDir, undefined);
    if (lookups) (lookups.scopeChecks ??= []).push(check);
  }
  return paths;
}

function findSelfPackagePath(
  packageName: string,
  baseDir: string,
  cache: FileSystemCache,
): string | null {
  for (const directory of iterateParentDirs(resolve(baseDir))) {
    if (basename(directory) === 'node_modules') break;
    const manifest = readPackageJsonCached(directory, cache);
    if (!manifest) continue;
    return manifest.name === packageName && 'exports' in manifest && manifest.exports != null
      ? directory
      : null;
  }
  return null;
}

function findPackageInLookupDirectory(
  directory: string,
  request: string,
  probes: Pick<FileSystemCache, 'lookupDirectories' | 'lookupManifests'> | undefined,
  metrics: PreparationMetrics | undefined,
  trace: Partial<PackageLookupTrace> | undefined,
  missing: PackageLookups['missing'] | undefined,
): string | null {
  const { lookupDirectories, lookupManifests } = probes ?? {};
  if (lookupDirectories) {
    let exists = lookupDirectories.get(directory);
    if (exists === undefined) {
      // An absent lookup directory accounts for every missing manifest below it.
      // If the directory appears, the recorded input forces a fresh analysis.
      if (metrics) metrics.counts.lookupProbes++;
      exists = observedLookupDirectory(directory);
      lookupDirectories.set(directory, exists);
    }
    if (!exists) {
      trace?.missing?.set(join(directory, request), directory);
      missing?.set(directory, 'directory');
      return null;
    }
  }
  const manifest = join(directory, request);
  let exists = lookupManifests?.get(manifest);
  if (exists === undefined) {
    if (metrics) metrics.counts.lookupProbes++;
    exists = observedLookupManifest(
      manifest,
      lookupManifests && ((observed) => lookupManifests.set(manifest, observed)),
    );
  }
  if (!exists) {
    trace?.missing?.set(manifest, directory);
    missing?.set(manifest, 'manifest');
    return null;
  }
  if (trace) trace.manifest = manifest;
  return dirname(manifest);
}
