import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  promises,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from 'node:fs';
import { directPathMatches } from './dependency-input-paths';

type Value = string | boolean | undefined;
type Probe = (path: string) => Value;

export interface PackageLookups {
  paths: Map<string, string>;
  missing: Map<string, 'directory' | 'manifest'>;
  /** Recheck package lookups that could affect the prepared resolution. */
  scopeChecks?: Array<() => string | undefined>;
}

export interface PackageLookupChange {
  path: string;
  kind: 'moved' | 'lookup';
}

const recording = new AsyncLocalStorage<DependencyInputs>();
const WATCH_INPUT_LIMIT = 65_536;

export class DependencyInputs {
  private values = new Map<Probe, Map<string, Value>>();
  private size = 0;
  private invalidated = false;

  record<T>(task: () => T): T {
    return recording.run(this, task);
  }

  add(probe: Probe, path: string, value: Value): void {
    if (!this.reusable) return;
    let values = this.values.get(probe);
    if (!values) this.values.set(probe, (values = new Map()));
    if (values.has(path)) {
      if (values.get(path) !== value) this.invalidate();
      return;
    }
    if (++this.size > WATCH_INPUT_LIMIT) this.invalidate();
    else values.set(path, value);
  }

  invalidate(): void {
    this.invalidated = true;
    this.values.clear();
  }

  get reusable(): boolean {
    return !this.invalidated;
  }

  includes(path: string): boolean {
    for (const values of this.values.values()) {
      if (values.has(path)) return true;
    }
    return false;
  }

  matches(): boolean {
    if (!this.reusable) return false;
    for (const [probe, values] of this.values) {
      const directories = new Map<string, boolean>();
      for (const [path, expected] of values) {
        try {
          if (probe === realPath && directPathMatches(path, expected, directories)) continue;
          if (probe(path) !== expected) return false;
        } catch (error) {
          if (expected !== undefined || !isMissing(error)) return false;
        }
      }
    }
    return true;
  }
}

export function changedPackageLookup(lookups?: PackageLookups): PackageLookupChange | undefined {
  if (!lookups) return undefined;
  const verified = new Map<string, boolean>();
  for (const [slot, path] of lookups.paths) {
    if (directPathMatches(slot, path, verified)) continue;
    try {
      if (realPath(slot) === path) continue;
    } catch {
      // A removed or inaccessible slot cannot confirm the prepared path.
    }
    return { path: slot, kind: 'moved' };
  }
  for (const [path, kind] of lookups.missing) {
    try {
      if (!(kind === 'directory' ? isLookupDirectory(path) : isLookupManifest(path))) continue;
    } catch {
      // An unreadable lookup no longer verifies its prepared absence.
    }
    return { path, kind: 'lookup' };
  }
  for (const check of lookups.scopeChecks ?? []) {
    const path = check();
    if (path !== undefined) return { path, kind: 'lookup' };
  }
  return undefined;
}

export function currentDependencyInputs(): DependencyInputs | undefined {
  return recording.getStore();
}

export function withoutDependencyInputs<T>(task: () => T): T {
  return recording.getStore() ? recording.exit(task) : task();
}

function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function observe<T extends Value>(
  path: string,
  read: (path: string) => T,
  probe: Probe = read,
  value: (result: T) => Value = identity,
): T {
  const inputs = currentDependencyInputs();
  if (!inputs) return read(path);
  try {
    const result = read(path);
    inputs.add(probe, path, value(result));
    return result;
  } catch (error) {
    if (isMissing(error)) inputs.add(probe, path, undefined);
    else inputs.invalidate();
    throw error;
  }
}

function identity(value: Value): Value {
  return value;
}

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function readText(path: string): string {
  return readFileSync(path, 'utf-8');
}

function hashFile(path: string): string {
  return hash(readText(path));
}

function hashRegularFile(path: string): string | undefined {
  return isFile(path) ? hashFile(path) : undefined;
}

export function observedExists(path: string): boolean {
  return observe(path, existsSync);
}

function hasDirectoryEntry(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
}

/** A dangling link still occupies its installation slot. */
export function observedDirectoryEntry(path: string): boolean {
  return observe(path, hasDirectoryEntry);
}

function linkTarget(path: string): string | undefined {
  try {
    return readlinkSync(path);
  } catch (error) {
    if (isMissing(error) || (error as NodeJS.ErrnoException).code === 'EINVAL') return undefined;
    throw error;
  }
}

export function observedLinkTarget(path: string): string | undefined {
  return observe(path, linkTarget);
}

function lookupStat(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
}

function isLookupDirectory(path: string): boolean {
  return lookupStat(path)?.isDirectory() === true;
}

function isLookupManifest(path: string): boolean {
  return lookupStat(path)?.isFile() === true;
}

export function observedIsDirectory(path: string): boolean {
  return observe(path, isLookupDirectory);
}

export function observedLookupDirectory(path: string): boolean {
  try {
    return observedIsDirectory(path);
  } catch {
    // Still try the manifest when directory metadata could not be read.
    return true;
  }
}

export function observedLookupManifest(
  path: string,
  remember?: (exists: boolean) => void,
): boolean {
  try {
    const exists = observe(path, isLookupManifest);
    remember?.(exists);
    return exists;
  } catch {
    // Preserve a known nearest manifest even if following its link fails.
    // If an ancestor is inaccessible, lstat cannot confirm the entry either.
    try {
      const entry = lstatSync(path, { throwIfNoEntry: false });
      return entry?.isSymbolicLink() === true || entry?.isFile() === true;
    } catch {
      return false;
    }
  }
}

function realPath(path: string): string {
  return realpathSync(path);
}

export function observedRealpath(path: string, verifiedPath?: string): string {
  // Replay the full path identity, including any intermediate link changes.
  if (verifiedPath !== undefined) {
    currentDependencyInputs()?.add(realPath, path, verifiedPath);
    return verifiedPath;
  }
  return observe(path, realPath);
}

export function observedReadText(path: string): string {
  return observe(path, readText, hashFile, hash);
}

export async function observedReadTextAsync(path: string): Promise<string> {
  const inputs = currentDependencyInputs();
  try {
    const text = await promises.readFile(path, 'utf-8');
    if (inputs) inputs.add(hashRegularFile, path, hash(text));
    return text;
  } catch (error) {
    if (inputs) {
      if (isMissing(error)) inputs.add(hashRegularFile, path, undefined);
      else inputs.invalidate();
    }
    throw error;
  }
}

function isFile(path: string): boolean {
  return statSync(path).isFile();
}

function isRegularFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

export function observedIsFile(path: string): boolean {
  return observe(path, isFile);
}

export function observedIsRegularFile(path: string): boolean {
  return observe(path, isRegularFile);
}

function fileMetadata(path: string): string | undefined {
  const stat = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stat && [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
}

export function observeLockfile(path: string): boolean {
  try {
    return observe(path, fileMetadata) !== undefined;
  } catch {
    return false;
  }
}
