import { execFile } from 'child_process';
import { iterateParentDirs, readPackageJsonCached } from '../utils/fs';
import {
  resolvePackageManagerInvocation,
  type PackageManagerInvocation,
} from './package-manager-invocation';

export function getPinnedYarnMajor(projectRoot: string): number | undefined {
  for (const directory of iterateParentDirs(projectRoot)) {
    const manager = readPackageJsonCached(directory)?.packageManager;
    if (typeof manager !== 'string' || !manager) continue;
    const major = /^yarn@(\d+)(?:\.|$)/.exec(manager)?.[1];
    return major === undefined ? undefined : Number(major);
  }
  return undefined;
}

export async function getInstalledYarnMajor(
  cwd: string,
  environment: NodeJS.ProcessEnv = process.env,
  invocation?: PackageManagerInvocation,
): Promise<number | undefined> {
  try {
    const command =
      invocation ?? resolvePackageManagerInvocation('yarn', process.platform, environment);
    const output = await readYarnOutput(
      command,
      cwd,
      {
        ...environment,
        COREPACK_ENABLE_NETWORK: '0',
        COREPACK_DEFAULT_TO_LATEST: '0',
        COREPACK_ENABLE_AUTO_PIN: '0',
        YARN_ENABLE_NETWORK: '0',
        YARN_ENABLE_TELEMETRY: '0',
      },
      ['--version'],
    );
    const major = /^(\d+)\.\d+\.\d+(?:[-+][\w.+-]+)?$/.exec(output ?? '')?.[1];
    return major === undefined ? undefined : Number(major);
  } catch {
    // The Yarn executable may be unavailable for read-only metadata queries.
    return undefined;
  }
}

function readYarnOutput(
  invocation: PackageManagerInvocation,
  cwd: string,
  env: NodeJS.ProcessEnv,
  args: string[],
): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      invocation.command,
      [...invocation.argsPrefix, ...args],
      { cwd, env, timeout: 5_000, windowsHide: true },
      (error, stdout) => resolve(error ? undefined : stdout.trim()),
    );
  });
}

function sameRegistry(value: unknown, registry: string): boolean {
  return (
    typeof value === 'string' &&
    new URL(value).href.replace(/\/+$/, '') === new URL(registry).href.replace(/\/+$/, '')
  );
}

export function exactYarnScope(scope: string): boolean {
  // Classic lowercases configuration keys, rewrites underscores, and treats
  // dots as object paths when reading environment variables.
  return scope === scope.toLowerCase() && !/[_.]/.test(scope);
}

async function checkClassicYarnRegistry(
  invocation: PackageManagerInvocation,
  cwd: string,
  env: NodeJS.ProcessEnv,
  scopes: ReadonlySet<string>,
  registry: string,
): Promise<string | undefined> {
  const unverified = [...scopes].filter((scope) => !exactYarnScope(scope));
  if (unverified.length === 0) return undefined;
  const output = await readYarnOutput(invocation, cwd, env, ['config', 'list', '--json']);
  try {
    // Classic prints the Yarn and npm dictionaries in that order. Requests
    // prefer the npm scoped entry, unlike `yarn config get`.
    const configs = output?.split(/\r?\n/).flatMap((line) => {
      const record = JSON.parse(line) as { type: string; data: Record<string, unknown> };
      return record.type === 'inspect' ? [record.data] : [];
    });
    if (configs?.length === 2) {
      const [yarn, npm] = configs;
      if (yarn && npm && typeof yarn === 'object' && typeof npm === 'object') {
        for (const scope of unverified) {
          const key = scope + ':registry';
          const effective = [npm[key], yarn[key], npm.registry, yarn.registry].find(Boolean);
          if (sameRegistry(effective, registry)) continue;
          return (
            'The explicit registry conflicts with the Yarn Classic registry for ' +
            scope +
            '. Set the exact scope registry in .npmrc to the requested registry before installing.'
          );
        }
        return undefined;
      }
    }
  } catch {
    // Configuration output may contain credentials. Only report the scope.
  }
  return (
    'Could not verify the Yarn Classic registry for ' +
    unverified.join(', ') +
    '. Check the exact scope registry in .npmrc before installing.'
  );
}

async function checkYarnRegistry(
  invocation: PackageManagerInvocation,
  cwd: string,
  env: NodeJS.ProcessEnv,
  scopes: ReadonlySet<string>,
  registry: string,
): Promise<string | undefined> {
  // Modern Yarn accepts a global registry via the environment, while a scope
  // configured in npmScopes takes precedence and cannot be overridden that way.
  for (const scope of scopes) {
    const key = 'npmScopes[' + JSON.stringify(scope.slice(1)) + '].npmRegistryServer';
    const output = await readYarnOutput(invocation, cwd, env, ['config', 'get', key, '--json']);
    if (output === 'undefined' || output === 'null') continue;
    try {
      if (output !== undefined) {
        const scoped: unknown = JSON.parse(output);
        if (sameRegistry(scoped, registry)) continue;
        if (typeof scoped === 'string')
          return (
            'The explicit registry conflicts with Yarn npmScopes for ' +
            scope +
            '. Align npmRegistryServer with the requested registry before installing.'
          );
      }
    } catch {
      // Report the setting by name. Neither command output nor credentials are needed.
    }
    return (
      'Could not verify Yarn npmScopes registry for ' +
      scope +
      '. Check yarn config before installing.'
    );
  }
  return undefined;
}

export async function checkYarnInstallRegistry(
  major: number | undefined,
  invocation: PackageManagerInvocation,
  cwd: string,
  environment: NodeJS.ProcessEnv,
  scopes: ReadonlySet<string>,
  registry: string,
): Promise<string | undefined> {
  return major === 1
    ? checkClassicYarnRegistry(invocation, cwd, environment, scopes, registry)
    : checkYarnRegistry(invocation, cwd, environment, scopes, registry);
}
