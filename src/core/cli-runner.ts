import { extname, resolve } from 'node:path';
import { stat, writeFile } from 'node:fs/promises';
import { createPreparationResolver, getResolverBuild } from './resolver';
import { findPackagePath, findProjectRoot, readPackageJsonCached } from '../utils/fs';
import { LogLevel, withLogLevel } from '../utils/logger';
import { ResolutionError } from './resolution-error';
import { loadCliConfig } from './cli-config';
import { diagnoseNextSteps, suggestEntryPackages } from './cli-advice';
import { projectAliasMapping } from './analysis-projection';
import type { DepsConflictResolverOptions } from '../types';

interface CliOutput {
  stdout(text: string): void;
  stderr(text: string): void;
}

const HELP = [
  'Usage: deps-conflict-resolver <doctor|init|prepare> [packages...] [options]',
  '',
  'doctor   Analyze without installing. Omit the entry list to scan runtime dependencies.',
  'init     Preview resolver options offline. Omit the entry list to discover entries.',
  'prepare  Analyze and install verified aliases for the listed packages.',
  '',
  'Options:',
  '  --config <file>                Import resolver options from JSON or a Node module',
  '  --root <directory>             Project directory (defaults to cwd)',
  '  --package-manager <manager>    auto, npm, pnpm, or yarn',
  '  --registry <url>               Registry used for metadata and installation',
  '  --offline                     Never query a registry or run installation',
  '  --strict                      Return exit code 1 for unresolved conditions',
  '  --json                        Emit a machine-readable report',
  '  --timings                     Include preparation durations and filesystem counts',
  '  --write-config <file.json>    Write the proposed JSON configuration (init only)',
  '  --help                        Show this help',
  '',
].join('\n');

export async function runCli(
  argv: string[],
  output: CliOutput = {
    stdout: (text) => {
      process.stdout.write(text);
    },
    stderr: (text) => {
      process.stderr.write(text);
    },
  },
): Promise<number> {
  const json = argv.includes('--json');
  const timings = argv.includes('--timings');
  try {
    if (argv.length === 0 || argv.includes('--help')) {
      output.stdout(HELP);
      return 0;
    }
    const [command, ...args] = argv;
    if (command !== 'doctor' && command !== 'init' && command !== 'prepare') {
      throw new Error('Unknown command: ' + command + '\n' + HELP);
    }
    const overrides: Partial<DepsConflictResolverOptions> = {};
    let configFile: string | undefined;
    let outputConfig: string | undefined;
    const packages: string[] = [];
    for (let index = 0; index < args.length; index++) {
      const arg = args[index]!;
      if (arg === '--json' || arg === '--timings') continue;
      if (arg === '--offline') {
        overrides.offline = true;
        continue;
      }
      if (arg === '--strict') {
        overrides.strict = true;
        continue;
      }
      if (
        arg === '--config' ||
        arg === '--root' ||
        arg === '--registry' ||
        arg === '--package-manager' ||
        arg === '--write-config'
      ) {
        const value = args[++index];
        if (!value || value.startsWith('--')) throw new Error('Missing value for ' + arg);
        if (arg === '--config') configFile = value;
        else if (arg === '--root') overrides.projectRoot = value;
        else if (arg === '--registry') overrides.registry = value;
        else if (arg === '--write-config') {
          if (command !== 'init' || extname(value) !== '.json')
            throw new Error('--write-config requires init and a .json output path');
          outputConfig = resolve(value);
        } else {
          if (!['auto', 'npm', 'pnpm', 'yarn'].includes(value))
            throw new Error('Unsupported package manager: ' + value);
          overrides.packageManager = value as DepsConflictResolverOptions['packageManager'];
        }
        continue;
      }
      if (arg.startsWith('-')) throw new Error('Unknown option: ' + arg);
      packages.push(arg);
    }
    const options = { ...(configFile ? await loadCliConfig(configFile) : {}), ...overrides };
    const directory = resolve(options.projectRoot ?? process.cwd());
    if (options.projectRoot !== undefined) {
      const metadata = await stat(directory).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        return undefined;
      });
      if (!metadata?.isDirectory())
        throw new Error('Project directory does not exist or is not a directory: ' + directory);
    }
    const projectRoot = findProjectRoot(directory);
    if (!projectRoot) throw new Error('Could not find package.json from ' + directory);
    const manifest = readPackageJsonCached(projectRoot);
    if (!manifest) throw new Error('Could not read package.json at ' + projectRoot);
    const selectedPackages = packages.length > 0 ? packages : options.dependencies;
    if (command === 'prepare' && !selectedPackages?.length) {
      throw new Error(
        'prepare requires at least one dependency name or a dependencies list from --config',
      );
    }
    const strictMode = options.strict ?? false;
    const runtimeDependencies = { ...manifest.dependencies, ...manifest.optionalDependencies };
    const dependencies = [
      ...new Set(
        selectedPackages ??
          Object.keys(runtimeDependencies)
            .filter((name) => !runtimeDependencies[name]?.startsWith('npm:'))
            .filter(
              (name) =>
                !Object.hasOwn(manifest.optionalDependencies ?? {}, name) ||
                findPackagePath(name, projectRoot) !== null,
            )
            .sort(),
      ),
    ];

    const offline = command === 'init' || options.offline === true;
    const resolver = createPreparationResolver(
      {
        ...options,
        projectRoot,
        dependencies,
        debug: false,
        offline,
        strict: command === 'prepare' && strictMode,
        autoInstall: command === 'prepare',
      },
      { includeNameProjection: false },
    );
    const build = getResolverBuild(resolver);
    let failure: ResolutionError['preparation'];
    try {
      // Keep CLI output machine-readable without silencing other resolvers.
      await withLogLevel(LogLevel.SILENT, () => resolver.initialize());
    } catch (error) {
      if (!(error instanceof ResolutionError) || !error.preparation) throw error;
      failure = error.preparation;
    }
    const diagnostics = failure?.diagnostics ?? resolver.getDiagnostics();
    const analysis = build.snapshot().analysis;
    const suggestedDependencies =
      command === 'init'
        ? selectedPackages
          ? dependencies
          : suggestEntryPackages(analysis!, dependencies)
        : [];
    const hasMissingSuggestedEntry =
      suggestedDependencies.length > 0 &&
      diagnostics.some(
        ({ code, packageName }) =>
          code === 'DEPENDENCY_NOT_FOUND' && suggestedDependencies.includes(packageName),
      );
    const suggestedConfig =
      suggestedDependencies.length > 0 && !hasMissingSuggestedEntry
        ? {
            dependencies: suggestedDependencies,
            ...(options.aliasPrefix !== undefined && { aliasPrefix: options.aliasPrefix }),
            ...(options.peerOverrides && { peerOverrides: options.peerOverrides }),
            ...(options.includeRedirects && { includeRedirects: options.includeRedirects }),
            ...(options.excludeRedirects && { excludeRedirects: options.excludeRedirects }),
          }
        : undefined;
    const writtenConfig = suggestedConfig ? outputConfig : undefined;
    if (writtenConfig) {
      await writeFile(writtenConfig, JSON.stringify(suggestedConfig, null, 2) + '\n', {
        flag: 'wx',
      });
    }
    const report = {
      schemaVersion: 1,
      command,
      projectRoot,
      packageManager: resolver.getOptions().packageManager,
      dependencies,
      aliases: failure?.aliases ?? analysis!.aliasMappings.map(projectAliasMapping),
      activeAliases: failure ? [] : resolver.getAliasPathMappings(),
      diagnostics,
      actions: diagnoseNextSteps(diagnostics),
      installation: failure ? failure.installation : resolver.getInstallResult(),
      ...(timings && { timings: resolver.getTimings() }),
      ...(suggestedConfig && { suggestedConfig }),
      ...(writtenConfig && { configFile: writtenConfig }),
    };
    if (json) {
      output.stdout(JSON.stringify(report, null, 2) + '\n');
    } else {
      output.stdout(
        'Analyzed ' +
          dependencies.length +
          ' dependencies; ' +
          report.activeAliases.length +
          ' active aliases; ' +
          diagnostics.length +
          ' diagnostics.\n',
      );
      for (const mapping of report.aliases) {
        const active = report.activeAliases.some((entry) => entry.aliasName === mapping.aliasName);
        output.stdout(
          '  ' +
            mapping.originalName +
            '@' +
            mapping.resolvedVersion +
            ' -> ' +
            mapping.aliasName +
            (active ? ' (active)' : ' (requires prepare)') +
            '\n',
        );
      }
      for (const diagnostic of diagnostics) {
        output.stdout('  [' + diagnostic.code + '] ' + diagnostic.message + '\n');
        for (const request of diagnostic.peerRequests ?? []) {
          const { requestedBy, importerPath, expectedName, requiredRange, installedProvider } =
            request;
          const consumer = importerPath ? `${requestedBy} (${importerPath})` : requestedBy;
          let observation = 'No installed provider could be verified';
          if (installedProvider) {
            const { name, version, path, compatible } = installedProvider;
            const status =
              compatible === undefined ? '' : compatible ? ' (compatible)' : ' (incompatible)';
            observation = `Installed provider ${name ?? '(unnamed package)'}@${version ?? '(unknown version)'} at ${path}${status}`;
          }
          output.stdout(
            `    ${consumer} requires ${expectedName}@${requiredRange}. ${observation}.\n`,
          );
        }
      }
      for (const { packageName, code, message } of report.actions) {
        output.stdout(`  ${packageName} [${code}] ${message}\n`);
      }
      if (suggestedConfig) {
        if (writtenConfig) output.stdout('Wrote resolver options to ' + writtenConfig + '\n');
        else
          output.stdout(
            'Suggested resolver options\n' + JSON.stringify(suggestedConfig, null, 2) + '\n',
          );
        output.stdout(
          'Review this config and pass it via --config to deps-conflict-resolver doctor --offline --strict for the same project.\n' +
            'Resolve any reported errors and verify a build with this config, using offline: true and strict: true.\n',
        );
      } else if (command === 'init') {
        if (!hasMissingSuggestedEntry) output.stdout('No entry packages were suggested.\n');
        if (outputConfig) output.stdout('No config file was written.\n');
      }
      if (report.timings) output.stdout(JSON.stringify(report.timings, null, 2) + '\n');
    }
    if (outputConfig !== undefined && hasMissingSuggestedEntry) return 1;
    return (strictMode || command === 'prepare') &&
      diagnostics.some((diagnostic) => diagnostic.severity === 'error')
      ? 1
      : 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (json) {
      output.stdout(
        JSON.stringify(
          {
            error: message,
            diagnostics: error instanceof ResolutionError ? error.diagnostics : [],
          },
          null,
          2,
        ) + '\n',
      );
    } else {
      output.stderr(message + '\n');
    }
    return 1;
  }
}
