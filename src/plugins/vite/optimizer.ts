import type { Environment, Plugin } from 'vite';
import type { Plugin as EsbuildPlugin } from 'esbuild';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import {
  getResolverBuild,
  type DepsConflictResolver,
  type ModuleRedirect,
} from '../../core/resolver';
import type { AliasPathMapping } from '../../types';
import type { VerifyPeerProvider } from '../../core/installed-peer-providers';
import {
  isPathLikeRequest,
  isVirtualModuleRequest,
  requestPackageName,
} from '../../utils/module-request';
import { escapeRegex } from '../../utils/regex';

// Bump when the optimizer's redirect policy changes.
const OPTIMIZER_CACHE_VERSION = 5;
const bareRequestFilter = /^[^./]/;

/** Use an optimized artifact's source as evidence only when Vite can identify it. */
export function peerProviderSource(id: string | undefined, environment?: Environment) {
  const optimizer = environment?.mode === 'dev' ? environment.depsOptimizer : undefined;
  if (!id || !optimizer?.isOptimizedDepFile(id)) return id;
  return optimizer.metadata.depInfoList.find(
    (dependency) => dependency.file === id || optimizer.getOptimizedDepId(dependency) === id,
  )?.src;
}

export function verifyResolvedAlias(
  verify: VerifyPeerProvider | undefined,
  id: string | undefined,
  external: boolean,
  environment?: Environment,
): void {
  // A bare external delegates file resolution to the runtime.
  if (verify && id && (!external || isAbsolute(id))) verify(peerProviderSource(id, environment));
}

export interface OptimizerOptions {
  include: string[];
  esbuildOptions?: { plugins: EsbuildPlugin[] };
  rolldownOptions?: { plugins: Plugin[] };
}

export interface SsrExternalPolicy {
  isExternal: (packageName: string) => boolean;
  resolve: (source: string, importer: string, isRequire: boolean) => Promise<string | undefined>;
}

interface OptimizerResolveOptions {
  filterRequests: boolean;
  hookKey?: string;
  ssrExternal?: SsrExternalPolicy;
  guardChanges?: boolean;
  reportRun?: (summary: OptimizerRunSummary) => void;
}

export interface OptimizerRunSummary {
  engine: 'esbuild' | 'rolldown';
  fingerprint: string;
  milliseconds: number;
  resolveCallbacks: number;
  redirects: number;
}

function startOptimizerRun() {
  return { started: performance.now(), resolveCallbacks: 0, redirects: 0 };
}

function finishOptimizerRun(
  engine: OptimizerRunSummary['engine'],
  fingerprint: string,
  { started, resolveCallbacks, redirects }: ReturnType<typeof startOptimizerRun>,
): OptimizerRunSummary {
  return {
    engine,
    fingerprint,
    milliseconds: performance.now() - started,
    resolveCallbacks,
    redirects,
  };
}

export function aliasRequestFilter(
  mappings: readonly AliasPathMapping[],
  peerRequests: readonly string[] = [],
): RegExp | undefined {
  const originals = [
    ...new Set([...mappings.map(({ originalName }) => originalName), ...peerRequests]),
  ];
  return originals.length
    ? new RegExp('^(' + originals.map(escapeRegex).join('|') + ')([/?#]|$)')
    : undefined;
}

function resolveExternalId(
  policy: SsrExternalPolicy,
  source: string,
  importer: string,
  isRequire: boolean,
): Promise<string | undefined> | undefined {
  // Leave paths, private imports, protocols and virtual IDs to their normal
  // resolvers. Only installed Node-compatible package entries are externalized.
  if (!/^[\w@]/.test(source) || source.includes(':')) return undefined;
  const packageName = requestPackageName(source);
  return policy.isExternal(packageName) ? policy.resolve(source, importer, isRequire) : undefined;
}

function esbuildExternalPlugin(policy: SsrExternalPolicy): EsbuildPlugin {
  return {
    name: 'deps-conflict-resolver-ssr-external',
    setup(build) {
      build.onResolve({ filter: /^[\w@]/ }, (args) => {
        if (!args.importer || args.kind === 'entry-point') return null;
        const resolution = resolveExternalId(
          policy,
          args.path,
          args.importer,
          args.kind.startsWith('require'),
        );
        return resolution?.then((id) => (id ? { path: id, external: true } : null)) ?? null;
      });
    },
  };
}

function rolldownExternalPlugin(policy: SsrExternalPolicy): Plugin {
  return {
    name: 'deps-conflict-resolver-ssr-external',
    resolveId(source, importer, options) {
      if (!importer || options.isEntry) return null;
      const kind = (options as typeof options & { kind?: string }).kind;
      const isRequire =
        kind?.startsWith('require') ?? options.custom?.['node-resolve']?.isRequire === true;
      return (
        resolveExternalId(policy, source, importer, isRequire)?.then((id) =>
          id ? { id, external: true } : null,
        ) ?? null
      );
    },
  };
}

function esbuildPlugin(
  resolver: DepsConflictResolver,
  projectRoot: string,
  fingerprint: string,
  filter: RegExp,
  { guardChanges, reportRun }: OptimizerResolveOptions,
): EsbuildPlugin {
  const resolvingRedirect = {};
  return {
    name: 'deps-conflict-resolver-esbuild-' + fingerprint,
    setup(build) {
      let timing: ReturnType<typeof startOptimizerRun> | undefined;
      if (guardChanges || reportRun) {
        let verify: (() => void) | undefined;
        build.onStart(() => {
          timing = reportRun && startOptimizerRun();
          verify = guardChanges ? getResolverBuild(resolver).guardGeneration() : undefined;
        });
        build.onEnd(() => {
          if (timing) reportRun?.(finishOptimizerRun('esbuild', fingerprint, timing));
          verify?.();
        });
      }
      build.onResolve({ filter }, (args) => {
        if (args.pluginData === resolvingRedirect) return null;
        if (timing) timing.resolveCallbacks++;
        const redirected = resolveOptimizerRequest(resolver, args.path, args.importer);
        if (timing && redirected?.target) timing.redirects++;
        const verifyPeer = getResolverBuild(resolver).peerProviderCheck(args.path, args.importer);
        const verifyAlias = redirected?.verify;
        if (!redirected?.target && !verifyPeer) return null;
        const target = redirected?.target ?? args.path;
        const resolveDir =
          redirected?.source === 'alias' ? projectRoot : args.resolveDir || dirname(args.importer);
        // Preserve external/namespace/sideEffects/suffix and diagnostics.
        const resolution = build.resolve(target, {
          kind: args.kind,
          resolveDir,
          importer: args.importer,
          pluginData: resolvingRedirect,
        });
        return verifyPeer || verifyAlias
          ? resolution.then((result) => {
              verifyResolvedAlias(verifyAlias, result.path, result.external);
              verifyPeer?.(result.path, result.external);
              return result;
            })
          : resolution;
      });
    },
  };
}

/** Vite 8's optimizer consumes native Rolldown hooks, not esbuild setup hooks. */
function rolldownPlugin(
  resolver: DepsConflictResolver,
  projectRoot: string,
  fingerprint: string,
  filter: RegExp,
  { guardChanges, reportRun }: OptimizerResolveOptions,
): Plugin {
  let verify: (() => void) | undefined;
  let timing: ReturnType<typeof startOptimizerRun> | undefined;
  return {
    name: 'deps-conflict-resolver-rolldown-' + fingerprint,
    ...((guardChanges === true || reportRun !== undefined) &&
      ({
        buildStart() {
          timing = reportRun && startOptimizerRun();
          verify = guardChanges ? getResolverBuild(resolver).guardGeneration() : undefined;
        },
        buildEnd(error) {
          if (timing) reportRun?.(finishOptimizerRun('rolldown', fingerprint, timing));
          if (!error) verify?.();
        },
        generateBundle() {
          verify?.();
        },
      } satisfies Partial<Plugin>)),
    resolveId: {
      filter: { id: filter },
      handler(source, importer, resolveOptions) {
        if (!filter.test(source)) return null;
        if (timing) timing.resolveCallbacks++;
        const redirected = resolveOptimizerRequest(resolver, source, importer);
        if (timing && redirected?.target) timing.redirects++;
        const verifyPeer = getResolverBuild(resolver).peerProviderCheck(source, importer);
        if (!redirected?.target && !verifyPeer) return null;
        const origin =
          redirected?.source === 'alias' ? join(projectRoot, 'package.json') : importer;
        return this.resolve(redirected?.target ?? source, origin, {
          ...resolveOptions,
          skipSelf: true,
        }).then((resolved) => {
          const external = Boolean(resolved?.external);
          verifyResolvedAlias(redirected?.verify, resolved?.id, external);
          verifyPeer?.(resolved?.id, external);
          if (!resolved && redirected)
            throw new Error('Cannot resolve active redirect: ' + redirected.target);
          return resolved;
        });
      },
    },
  };
}

function resolveOptimizerRequest(
  resolver: DepsConflictResolver,
  request: string,
  importer?: string,
): ModuleRedirect | null {
  if (!importer || isPathLikeRequest(request) || isVirtualModuleRequest(request)) return null;
  return getResolverBuild(resolver).redirect(request, importer);
}

export function createOptimizerOptions(
  resolver: DepsConflictResolver,
  projectRoot: string,
  viteVersion: string,
  options: OptimizerResolveOptions = { filterRequests: true },
): OptimizerOptions {
  const { filterRequests, hookKey, ssrExternal, guardChanges, reportRun } = options;
  const mappings = resolver.getAliasPathMappings();
  const include = [...new Set(mappings.map((mapping) => mapping.aliasName))];
  // Vite hashes optimizer plugin names across esbuild and Rolldown releases.
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        OPTIMIZER_CACHE_VERSION,
        resolver.getResolutionFingerprint(),
        resolver.getOptions().strict,
        hookKey,
      ]),
    )
    .digest('hex');
  const filter = filterRequests
    ? (aliasRequestFilter(mappings, getResolverBuild(resolver).peerProviderRequests()) ??
      (guardChanges || reportRun ? /^$/ : undefined))
    : bareRequestFilter;
  if (Number.parseInt(viteVersion, 10) >= 8) {
    return {
      include,
      rolldownOptions: {
        plugins: [
          ...(filter ? [rolldownPlugin(resolver, projectRoot, fingerprint, filter, options)] : []),
          ...(ssrExternal ? [rolldownExternalPlugin(ssrExternal)] : []),
        ],
      },
    };
  }
  return {
    include,
    esbuildOptions: {
      plugins: [
        ...(filter ? [esbuildPlugin(resolver, projectRoot, fingerprint, filter, options)] : []),
        ...(ssrExternal ? [esbuildExternalPlugin(ssrExternal)] : []),
      ],
    },
  };
}
