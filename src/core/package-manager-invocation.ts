import { existsSync, readFileSync } from 'fs';
import { win32 } from 'path';
import type { PackageManagerType } from '../types';
import { createLogger } from '../utils/logger';

const logger = createLogger('package-manager-adapter');

export interface PackageManagerInvocation {
  command: string;
  argsPrefix: string[];
}

interface PackageManagerEntrypointRule {
  cliVariables: readonly string[];
  cliBasenames: readonly string[];
}

const PACKAGE_MANAGER_ENTRYPOINT_RULES: Record<PackageManagerType, PackageManagerEntrypointRule> = {
  npm: {
    cliVariables: ['NPM_CLI_JS'],
    cliBasenames: ['npm-cli.js', 'npm.js'],
  },
  pnpm: {
    cliVariables: ['PNPM_CLI_JS'],
    cliBasenames: ['pnpm.cjs', 'pnpm.js'],
  },
  yarn: {
    cliVariables: ['YARN_CLI_JS'],
    cliBasenames: ['yarn.js', 'yarn.cjs'],
  },
};

export function resolvePackageManagerInvocation(
  packageManager: PackageManagerType,
  platform: NodeJS.Platform = process.platform,
  environment: NodeJS.ProcessEnv = process.env,
): PackageManagerInvocation {
  if (platform !== 'win32') {
    return {
      command: packageManager,
      argsPrefix: [],
    };
  }

  const windowsInvocation = resolveWindowsPackageManagerInvocation(packageManager, environment);
  if (!windowsInvocation) {
    throw new Error(`Could not resolve a Node entrypoint for ${packageManager}`);
  }

  return windowsInvocation;
}

function resolveWindowsPackageManagerInvocation(
  packageManager: PackageManagerType,
  environment: NodeJS.ProcessEnv,
): PackageManagerInvocation | undefined {
  const npmExecPath = getEnvironmentValue(environment, 'npm_execpath');
  if (npmExecPath && matchesPackageManagerPath(packageManager, npmExecPath)) {
    const invocation = invocationFromPackageManagerPath(packageManager, npmExecPath);
    if (invocation) {
      return invocation;
    }
  }

  const pathValue = getEnvironmentValue(environment, 'PATH');
  if (!pathValue) {
    return undefined;
  }

  for (const directory of pathValue.split(';')) {
    if (!directory) {
      continue;
    }

    const shimPath = win32.join(directory, `${packageManager}.cmd`);
    if (existsSync(shimPath)) {
      const invocation = invocationFromPackageManagerPath(packageManager, shimPath);
      if (invocation) {
        return invocation;
      }
    }

    const executablePath = win32.join(directory, `${packageManager}.exe`);
    if (existsSync(executablePath)) {
      return { command: executablePath, argsPrefix: [] };
    }
  }

  return undefined;
}

function invocationFromPackageManagerPath(
  packageManager: PackageManagerType,
  packageManagerPath: string,
): PackageManagerInvocation | undefined {
  const lowerPath = packageManagerPath.toLowerCase();
  if (lowerPath.endsWith('.exe')) {
    return { command: packageManagerPath, argsPrefix: [] };
  }

  if (lowerPath.endsWith('.cmd') || lowerPath.endsWith('.bat')) {
    const entrypoint = parseWindowsShimEntrypoint(packageManager, packageManagerPath);
    if (!entrypoint) {
      return undefined;
    }
    return { command: process.execPath, argsPrefix: [entrypoint] };
  }

  if (isJavaScriptEntrypoint(packageManagerPath)) {
    return { command: process.execPath, argsPrefix: [packageManagerPath] };
  }

  return undefined;
}

function parseWindowsShimEntrypoint(
  packageManager: PackageManagerType,
  shimPath: string,
): string | undefined {
  let shimContents: string;
  try {
    shimContents = readFileSync(shimPath, 'utf8');
  } catch (error) {
    logger.debug(`Failed to read ${packageManager} shim: ${String(error)}`);
    return undefined;
  }

  const assignments = parseWindowsShimAssignments(shimContents);
  const rule = PACKAGE_MANAGER_ENTRYPOINT_RULES[packageManager];
  const allowedVariables = new Set(rule.cliVariables);

  for (const variable of rule.cliVariables) {
    const values = assignments.get(variable);
    if (!values) {
      continue;
    }

    for (const value of values) {
      const entrypoint = resolveShimTarget(value, assignments, shimPath, allowedVariables);
      if (entrypoint && isKnownPackageManagerEntrypoint(packageManager, entrypoint)) {
        return entrypoint;
      }
    }
  }

  const directTargetPattern = /"((?:%~dp0|%dp0%)[\\/][^"\r\n]+\.(?:js|cjs|mjs))"/gi;
  for (const match of shimContents.matchAll(directTargetPattern)) {
    const target = match[1];
    if (target) {
      const entrypoint = resolveShimTarget(target, assignments, shimPath, allowedVariables);
      if (entrypoint && isKnownPackageManagerEntrypoint(packageManager, entrypoint)) {
        return entrypoint;
      }
    }
  }

  const absoluteTargetPattern = /"([A-Za-z]:[\\/][^"\r\n]+\.(?:js|cjs|mjs))"/gi;
  for (const match of shimContents.matchAll(absoluteTargetPattern)) {
    const target = match[1];
    if (target) {
      const entrypoint = resolveShimTarget(target, assignments, shimPath, allowedVariables);
      if (entrypoint && isKnownPackageManagerEntrypoint(packageManager, entrypoint)) {
        return entrypoint;
      }
    }
  }

  return undefined;
}

function parseWindowsShimAssignments(contents: string): Map<string, string[]> {
  const assignments = new Map<string, string[]>();
  const assignmentPattern =
    /^\s*@?set\s+(?:"([A-Za-z_][A-Za-z0-9_]*)=([^"\r\n]*)"|([A-Za-z_][A-Za-z0-9_]*)=([^\r\n]*))\s*$/gim;

  for (const match of contents.matchAll(assignmentPattern)) {
    const name = (match[1] ?? match[3])?.toUpperCase();
    const value = (match[2] ?? match[4])?.trim();
    if (name && value !== undefined) {
      const values = assignments.get(name) ?? [];
      values.push(value);
      assignments.set(name, values);
    }
  }

  return assignments;
}

function resolveShimTarget(
  rawTarget: string,
  assignments: Map<string, string[]>,
  shimPath: string,
  allowedVariables: ReadonlySet<string>,
  seenVariables: Set<string> = new Set(),
): string | undefined {
  const target = rawTarget.trim().replace(/^"|"$/g, '');
  const markerMatch = target.match(/^%(?:~dp0|dp0%)([\\/].*)$/i);
  if (markerMatch?.[1]) {
    const relativeTarget = markerMatch[1].replace(/^[\\/]/, '');
    const resolvedTarget = win32.resolve(win32.dirname(shimPath), relativeTarget);
    return isJavaScriptEntrypoint(resolvedTarget) ? resolvedTarget : undefined;
  }

  const variableMatch = target.match(/^%([A-Za-z_][A-Za-z0-9_]*)%([\\/].*)?$/);
  if (variableMatch?.[1]) {
    const variable = variableMatch[1].toUpperCase();
    if (!allowedVariables.has(variable)) {
      return undefined;
    }

    if (seenVariables.has(variable)) {
      return undefined;
    }

    const assignedValues = assignments.get(variable);
    if (!assignedValues) {
      return undefined;
    }

    const nextSeenVariables = new Set(seenVariables);
    nextSeenVariables.add(variable);
    for (const assignedValue of assignedValues) {
      const resolved = resolveShimTarget(
        `${assignedValue}${variableMatch[2] ?? ''}`,
        assignments,
        shimPath,
        allowedVariables,
        nextSeenVariables,
      );
      if (resolved) {
        return resolved;
      }
    }
    return undefined;
  }

  return isJavaScriptEntrypoint(target) ? target : undefined;
}

function isKnownPackageManagerEntrypoint(
  packageManager: PackageManagerType,
  filePath: string,
): boolean {
  const fileName = win32.basename(filePath).toLowerCase();
  return PACKAGE_MANAGER_ENTRYPOINT_RULES[packageManager].cliBasenames.includes(fileName);
}

function matchesPackageManagerPath(
  packageManager: PackageManagerType,
  packageManagerPath: string,
): boolean {
  const fileName = win32.basename(packageManagerPath).toLowerCase();
  return (
    fileName === `${packageManager}.cmd` ||
    fileName === `${packageManager}.exe` ||
    isKnownPackageManagerEntrypoint(packageManager, packageManagerPath)
  );
}

function isJavaScriptEntrypoint(filePath: string): boolean {
  return /\.(?:js|cjs|mjs)$/i.test(filePath);
}

function getEnvironmentValue(environment: NodeJS.ProcessEnv, name: string): string | undefined {
  const exactValue = environment[name];
  if (exactValue !== undefined) {
    return exactValue;
  }

  const lowerName = name.toLowerCase();
  const key = Object.keys(environment).find((candidate) => candidate.toLowerCase() === lowerName);
  return key ? environment[key] : undefined;
}
