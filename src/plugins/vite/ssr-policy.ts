import { createFilter, mergeConfig } from 'vite';
import type { ResolvedConfig, SSROptions } from 'vite';
import type { AliasScopeRequests } from '../../core/planning-types';
import type { AliasMapping, ResolvedOptions } from '../../types';

interface SsrSettings extends Pick<SSROptions, 'external' | 'noExternal'> {
  optimizerExclude: string[];
}

export interface SsrPolicy {
  noExternal: true | string[];
  optimizeDeps?: {
    include: string[];
    exclude: string[];
    isExternal?: (packageName: string) => boolean;
  };
}

export function readSsrSettings(config: ResolvedConfig): SsrSettings {
  const environment = config.environments?.ssr;
  const { external, noExternal } = mergeConfig(
    { resolve: { external: config.ssr?.external, noExternal: config.ssr?.noExternal } },
    {
      resolve: {
        external: environment?.resolve?.external,
        noExternal: environment?.resolve?.noExternal,
      },
    },
  ).resolve;
  return {
    external,
    noExternal,
    optimizerExclude: [
      ...(config.ssr?.optimizeDeps?.exclude ?? []),
      ...(environment?.optimizeDeps?.exclude ?? []),
    ],
  };
}

export function planSsrPolicy(
  { external, noExternal, optimizerExclude }: SsrSettings,
  {
    aliasPackages,
    mappings,
    scopeRequests,
  }: {
    aliasPackages: readonly string[];
    mappings: readonly Pick<
      AliasMapping,
      'aliasName' | 'originalName' | 'usedBy' | 'allDependents' | 'workspaceEntryNames'
    >[];
    scopeRequests?: AliasScopeRequests;
  },
  {
    includeRedirects,
    excludeRedirects,
  }: Pick<ResolvedOptions, 'includeRedirects' | 'excludeRedirects'>,
  command: ResolvedConfig['command'],
): SsrPolicy {
  if (command === 'build' && noExternal === true) return { noExternal };

  const active = new Set(aliasPackages);
  const productionPackages = new Set(aliasPackages);
  // Pre-bundle roots and follow their actual imports. Including all transitive
  // dependencies eagerly could load unused native addons or optional packages.
  const optimizerPackages = command === 'serve' ? new Set(aliasPackages) : undefined;
  for (const mapping of mappings) {
    if (!active.has(mapping.aliasName)) continue;
    const excluded = new Set(excludeRedirects?.[mapping.originalName]);
    const included = includeRedirects?.[mapping.originalName] ?? [];
    const requesterPaths = mapping.usedBy.map((path) => path.split('>'));
    const requests = scopeRequests?.get(mapping.aliasName);
    const hostEntries = requests?.hostEntries ?? [];
    for (const name of [
      ...mapping.allDependents,
      ...requesterPaths.flat(),
      ...(mapping.workspaceEntryNames ?? []),
      ...included,
      ...hostEntries,
      ...(requests?.hostDependencies ?? []),
      ...(requests?.transitive ?? []),
    ]) {
      if (!excluded.has(name)) productionPackages.add(name);
    }
    if (optimizerPackages) {
      for (const path of requesterPaths) {
        if (!path.some((name) => excluded.has(name))) optimizerPackages.add(path.join(' > '));
      }
      for (const name of [...included, ...hostEntries]) {
        if (!excluded.has(name)) optimizerPackages.add(name);
      }
    }
  }

  const externalNames = Array.isArray(external) ? external : [];
  // SSR optimizer exclusions also suppress the automatic production noExternal
  // additions. Explicit noExternal still merges through Vite's normal rules.
  const excludedNames = [...externalNames, ...optimizerExclude];
  const keepsInternal =
    noExternal === true
      ? () => true
      : noExternal && (!Array.isArray(noExternal) || noExternal.length > 0)
        ? createFilter(noExternal, undefined, { resolve: false })
        : () => false;
  const allowsInclusion = (name: string) => {
    const segments = name.split(' > ');
    return (
      (external !== true || keepsInternal(segments.at(-1) ?? name)) &&
      !segments.some((segment) =>
        excludedNames.some(
          (excluded) => segment === excluded || segment.startsWith(excluded + '/'),
        ),
      )
    );
  };

  return {
    noExternal: noExternal === true ? true : [...productionPackages].filter(allowsInclusion),
    optimizeDeps: optimizerPackages && {
      include: [...optimizerPackages].filter(allowsInclusion),
      // Vite's SSR optimizer also needs explicit externals for nested imports.
      exclude: externalNames,
      isExternal:
        external === true && noExternal !== true ? (name) => !keepsInternal(name) : undefined,
    },
  };
}
