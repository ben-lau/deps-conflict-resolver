import semver from 'semver';
import { DEFAULT_ALIAS_PREFIX } from '../constants';

/**
 * 检查版本是否满足版本范围
 */
export function satisfies(version: string, range: string): boolean {
  try {
    return semver.satisfies(version, range, { includePrerelease: false });
  } catch {
    return false;
  }
}

/**
 * 比较两个版本
 * @returns -1 if v1 < v2, 0 if v1 == v2, 1 if v1 > v2；无法解析时视为相等
 */
export function compare(v1: string, v2: string): -1 | 0 | 1 {
  try {
    return semver.compare(v1, v2);
  } catch {
    return 0;
  }
}

export function matchesExactVersion(installedVersion: string, expectedVersion: string): boolean {
  try {
    const installed = semver.clean(installedVersion);
    return installed !== null && installed === semver.clean(expectedVersion);
  } catch {
    return false;
  }
}

/**
 * 找出满足所有版本范围的版本（交集）
 * @param versions 可用版本列表
 * @param ranges 版本范围列表
 * @returns 满足所有范围的版本列表
 */
export function findIntersection(versions: string[], ranges: string[]): string[] {
  if (ranges.length === 0) return versions;

  return versions.filter((version) => {
    return ranges.every((range) => satisfies(version, range));
  });
}

/**
 * 从版本列表中找出满足所有范围的最新版本
 */
export function findBestVersion(versions: string[], ranges: string[]): string | null {
  const satisfyingVersions = findIntersection(versions, ranges);

  if (satisfyingVersions.length === 0) {
    return null;
  }

  let best = satisfyingVersions[0]!;
  for (let i = 1; i < satisfyingVersions.length; i++) {
    if (compare(satisfyingVersions[i]!, best) > 0) {
      best = satisfyingVersions[i]!;
    }
  }
  return best;
}

/**
 * 检查字符串是否为有效的精确 semver 版本号
 */
export function isValidVersion(version: string): boolean {
  try {
    return semver.valid(version) !== null;
  } catch {
    return false;
  }
}

export function isValidRange(range: string): boolean {
  try {
    return semver.validRange(range) !== null;
  } catch {
    return false;
  }
}

/**
 * 检查两个版本范围是否有交集
 */
export function rangesIntersect(range1: string, range2: string): boolean {
  try {
    const intersection = semver.intersects(range1, range2);
    return intersection;
  } catch {
    return false;
  }
}

/**
 * 生成 npm 别名安装字符串
 */
export function createAliasInstallSpec(
  alias: string,
  packageName: string,
  version: string,
): string {
  return `${alias}@npm:${packageName}@${version}`;
}

/**
 * 生成别名名称
 * 例如 vue + 2.6.14 -> vue2
 */
export function generateAliasName(packageName: string, version: string, prefix = ''): string {
  let major: number;
  try {
    major = semver.major(version);
  } catch {
    // 非标准版本号：取第一段数字，兜底为 0
    const m = version.match(/^(\d+)/);
    major = m ? Number(m[1]) : 0;
  }
  return `${aliasNameStem(packageName, prefix)}${major}`;
}

export function aliasNameStem(packageName: string, prefix: string): string {
  const stem = prefix + packageName.replace(/^@/, '').replace(/\//g, '-');
  // Unscoped names cannot start with '.' or '_'. Installers may read '-' as a flag.
  return /^[._-]/.test(stem) ? DEFAULT_ALIAS_PREFIX + stem : stem;
}
