/**
 * A shortcut must agree with Node's JavaScript realpathSync. Both initial
 * resolution and snapshot checks fall back to it when identity is uncertain.
 * Directory checks are valid only within one preparation or verification pass.
 */
import { lstatSync, readlinkSync, statSync } from 'node:fs';
import { dirname, normalize, resolve } from 'node:path';

interface DirectoryChecks {
  get(path: string): boolean | undefined;
  set(path: string, result: boolean): void;
}

function isPhysicalDirectory(path: string, verified: DirectoryChecks): boolean {
  const cached = verified.get(path);
  if (cached !== undefined) return cached;
  const parent = dirname(path);
  const result =
    (parent === path || isPhysicalDirectory(parent, verified)) &&
    lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  verified.set(path, result);
  return result;
}

// Normalization must not remove a component that could itself be a link.
function directLinkTarget(path: string): string | undefined {
  const target = readlinkSync(path);
  return normalize(target) === target ? resolve(dirname(path), target) : undefined;
}

/** Only shortcut physical directories and a single link between physical directories. */
export function directDirectoryPath(path: string, verified: DirectoryChecks): string | undefined {
  if (process.platform === 'win32' || resolve(path) !== path) return undefined;
  try {
    if (!isPhysicalDirectory(dirname(path), verified)) return undefined;
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isDirectory()) {
      verified.set(path, true);
      return path;
    }
    if (stat?.isSymbolicLink()) {
      const target = directLinkTarget(path);
      // The resolved target can be reachable even when the original link
      // cannot be traversed. Check both before caching a directory identity.
      if (
        target &&
        isPhysicalDirectory(target, verified) &&
        statSync(path, { throwIfNoEntry: false })?.isDirectory()
      )
        return target;
    }
  } catch {
    // Let realpathSync determine the result and record any lookup failure.
  }
  return undefined;
}

export function directPathMatches(
  path: string,
  expected: string | boolean | undefined,
  verified: Map<string, boolean>,
): boolean {
  if (process.platform === 'win32' || resolve(path) !== path) return false;
  try {
    if (expected === undefined) {
      return (
        isPhysicalDirectory(dirname(path), verified) &&
        lstatSync(path, { throwIfNoEntry: false }) === undefined
      );
    }
    if (typeof expected !== 'string' || !isPhysicalDirectory(expected, verified)) return false;
    if (path === expected) return true;
    if (!isPhysicalDirectory(dirname(path), verified)) return false;

    // Verified directory paths have no intermediate symlinks. Other layouts
    // use Node's full realpath semantics in the caller.
    return directLinkTarget(path) === expected;
  } catch {
    return false;
  }
}
