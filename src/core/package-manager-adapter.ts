import { spawn } from 'child_process';
import type { PackageManagerType, ResolvedOptions } from '../types';
import { createLogger } from '../utils/logger';
import { readPackageJsonCached } from '../utils/fs';
import { createWorkspaceDetector } from './workspace-detector';
import { parseNpmAlias } from '../utils/version-spec';

import {
  resolvePackageManagerInvocation,
  type PackageManagerInvocation,
} from './package-manager-invocation';
import {
  checkYarnInstallRegistry,
  exactYarnScope,
  getInstalledYarnMajor,
  getPinnedYarnMajor,
} from './yarn-command';

const logger = createLogger('package-manager-adapter');

export interface PackageManagerRunResult {
  success: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  timeoutMs?: number;
}

export interface PackageManagerAdapter {
  install(specs: string[]): Promise<PackageManagerRunResult>;
}

interface PackageManagerTiming {
  timeoutMs: number;
  terminateGraceMs: number;
}

const DEFAULT_TIMING: PackageManagerTiming = {
  timeoutMs: 120_000,
  terminateGraceMs: 5_000,
};

export function installTimeoutMessage(timeoutMs = DEFAULT_TIMING.timeoutMs): string {
  return 'Install timeout after ' + timeoutMs / 1000 + 's';
}

export function createPackageManagerAdapter(
  options: Pick<ResolvedOptions, 'packageManager' | 'projectRoot'> & { registry?: string },
  timing: PackageManagerTiming = DEFAULT_TIMING,
): PackageManagerAdapter {
  return {
    install: async (specs: string[]): Promise<PackageManagerRunResult> => {
      if (specs.length === 0) {
        return {
          success: true,
          exitCode: 0,
          stdout: '',
          stderr: '',
          timedOut: false,
        };
      }
      const { packageManager, registry } = options;
      const scopes = new Set<string>();
      if (registry) {
        for (const spec of specs) {
          const alias = spec.indexOf('@npm:');
          const name = alias < 0 ? undefined : parseNpmAlias(spec.slice(alias + 1))?.[0];
          if (name?.startsWith('@')) scopes.add(name.split('/', 1)[0]!);
        }
      }
      const env = registryEnvironment(packageManager, registry, scopes);
      // npm and pnpm translate underscores in npm_config_* names to dashes.
      // Their CLI options preserve the exact scope, including underscores.
      const registryFlags =
        registry && packageManager !== 'yarn'
          ? [...scopes].map(
              (scope) =>
                (packageManager === 'pnpm' ? '--config.' : '--') + scope + ':registry=' + registry,
            )
          : [];

      const invocation = resolvePackageManagerInvocation(
        options.packageManager,
        process.platform,
        env,
      );
      let rootFlag: '-w' | '-W' | undefined;
      if (options.packageManager !== 'npm') {
        const workspace = createWorkspaceDetector(options.projectRoot).detect();
        const atWorkspaceRoot = workspace.workspaceRoot === options.projectRoot;
        if (
          options.packageManager === 'pnpm' &&
          atWorkspaceRoot &&
          workspace.workspaceType === 'pnpm'
        ) {
          rootFlag = '-w';
        } else if (options.packageManager === 'yarn') {
          const manifest = readPackageJsonCached(options.projectRoot);
          if ((registry && scopes.size > 0) || (atWorkspaceRoot && manifest?.workspaces)) {
            const major =
              getPinnedYarnMajor(options.projectRoot) ??
              (await getInstalledYarnMajor(options.projectRoot, env, invocation));
            const classic = major === 1;
            if (classic && atWorkspaceRoot && manifest?.workspaces) rootFlag = '-W';
            if (registry && scopes.size > 0) {
              const problem = await checkYarnInstallRegistry(
                major,
                invocation,
                options.projectRoot,
                env,
                scopes,
                registry,
              );
              if (problem)
                return {
                  success: false,
                  exitCode: null,
                  stdout: '',
                  stderr: problem,
                  timedOut: false,
                };
            }
          }
        }
      }
      const { command, args } = buildCommand(options.packageManager, specs, invocation, rootFlag);

      logger.info(`Running: ${command} ${args.map((arg) => JSON.stringify(arg)).join(' ')}`);

      const child = spawn(command, [...args, ...registryFlags], {
        cwd: options.projectRoot,
        env,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        ...(process.platform === 'win32' ? {} : { detached: true }),
      });

      return new Promise<PackageManagerRunResult>((resolve) => {
        let stdout = '';
        let stderr = '';
        let terminalError: Error | undefined;
        let timedOut = false;
        let settled = false;
        let closeSeen = false;
        let timeoutId: ReturnType<typeof setTimeout> | undefined;
        let graceId: ReturnType<typeof setTimeout> | undefined;

        const clearTimers = (): void => {
          if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
          }
          if (graceId !== undefined) {
            clearTimeout(graceId);
          }
        };

        const finish = (exitCode: number | null): void => {
          if (settled) {
            return;
          }

          settled = true;
          clearTimers();
          resolve({
            success: !timedOut && !terminalError && exitCode === 0,
            exitCode,
            stdout,
            stderr: stderr || (terminalError?.message ?? ''),
            timedOut,
            ...(timedOut && { timeoutMs: timing.timeoutMs }),
          });
        };

        child.stdout?.on('data', (data: Buffer | string) => {
          stdout += data.toString();
        });
        child.stderr?.on('data', (data: Buffer | string) => {
          stderr += data.toString();
        });

        child.on('error', (error) => {
          terminalError = error;
        });

        child.on('close', (exitCode) => {
          closeSeen = true;
          finish(exitCode);
        });

        timeoutId = setTimeout(() => {
          if (settled || closeSeen) {
            return;
          }

          timedOut = true;
          logger.error(installTimeoutMessage(timing.timeoutMs));
          sendTerminationSignal(child, 'SIGTERM');

          graceId = setTimeout(() => {
            if (!settled && !closeSeen) {
              terminateProcessTree(child);
            }
          }, timing.terminateGraceMs);
        }, timing.timeoutMs);
      });
    },
  };
}

function buildCommand(
  packageManager: PackageManagerType,
  specs: string[],
  invocation: PackageManagerInvocation,
  rootFlag?: '-w' | '-W',
): { command: string; args: string[] } {
  const { command, argsPrefix } = invocation;
  const rootArgs = rootFlag ? [rootFlag] : [];
  switch (packageManager) {
    case 'pnpm':
      return { command, args: [...argsPrefix, 'add', '--save-exact', ...rootArgs, ...specs] };
    case 'yarn':
      return { command, args: [...argsPrefix, 'add', '--exact', ...rootArgs, ...specs] };
    case 'npm':
      return {
        command,
        args: [...argsPrefix, 'install', '--legacy-peer-deps', '--save-exact', ...specs],
      };
  }
  throw new Error(`Unsupported package manager: ${String(packageManager)}`);
}

function registryEnvironment(
  packageManager: PackageManagerType,
  registry: string | undefined,
  scopes: ReadonlySet<string>,
): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  if (!registry) return environment;
  const overrides = {
    npm_config_registry: registry,
    // Classic Yarn reads npm's registry setting; modern Yarn uses this key.
    ...(packageManager === 'yarn' && {
      YARN_NPM_REGISTRY_SERVER: registry,
      ...Object.fromEntries(
        [...scopes]
          .filter(exactYarnScope)
          .map((scope) => ['npm_config_' + scope + ':registry', registry]),
      ),
    }),
  };
  const overridden = new Set(Object.keys(overrides).map((key) => key.toLowerCase()));
  for (const key of Object.keys(environment)) {
    if (overridden.has(key.toLowerCase())) delete environment[key];
  }
  return Object.assign(environment, overrides);
}

function sendTerminationSignal(child: ReturnType<typeof spawn>, signal: NodeJS.Signals): void {
  if (process.platform !== 'win32' && child.pid) {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch (error) {
      logger.debug(`Failed to signal package-manager process group: ${String(error)}`);
    }
  }

  try {
    child.kill(signal);
  } catch (error) {
    logger.debug(`Failed to signal package-manager process: ${String(error)}`);
  }
}

function terminateProcessTree(child: ReturnType<typeof spawn>): void {
  if (process.platform === 'win32') {
    if (!child.pid) {
      try {
        child.kill('SIGKILL');
      } catch (error) {
        logger.debug(`Failed to terminate package-manager process: ${String(error)}`);
      }
      return;
    }

    const taskkill = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
      shell: false,
      stdio: 'ignore',
    });
    taskkill.on('error', (error) => {
      logger.debug(`Failed to terminate package-manager process tree: ${error.message}`);
    });
    return;
  }

  if (child.pid) {
    try {
      process.kill(-child.pid, 'SIGKILL');
      return;
    } catch (error) {
      logger.debug(`Failed to terminate package-manager process group: ${String(error)}`);
    }
  }

  try {
    child.kill('SIGKILL');
  } catch (error) {
    logger.debug(`Failed to terminate package-manager process: ${String(error)}`);
  }
}
