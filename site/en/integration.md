# Bundlers and workspaces

## Vite client, workers and SSR

Client pre-bundling includes active aliases. Vite 4–7 use the esbuild adapter and Vite 8 uses Rolldown. Create a separate plugin instance when a worker bundles the same entries. This example targets Vite 5+ with [aliases already prepared](./workflow.md).

<!--@include: @/.vitepress/shared/worker.md-->

For Vite 4 change the worker option to `worker: { plugins: [resolver()] }`.

- The default `ssr: 'manual'` leaves bundling choices to the project. `'auto'` merges `ssr.noExternal` and configures SSR pre-bundling in development for affected ESM imports and CommonJS requests.
- Explicit externalization and optimizer exclusions retain Vite’s precedence. For server-only issues, check `ssr.external`, SSR `optimizeDeps.exclude` and `environments.ssr`. External packages loaded by Node can bypass redirection.
- Vite 4.0 can create separate instances for the ESM and CommonJS entries of Vue 2 during SSR pre-bundling. Prefer Vite 5+ for that case. Strict mode reports an error if Vite 4–5 cannot trace the source of a pre-bundled peer that needs verification.

## Webpack 5

The plugin handles requests in `NormalModuleFactory` at `beforeResolve`, preserving native handling of conditional exports, paths and loaders. By default, an initialization failure is logged and compilation continues. Enable `strict: true` to surface failures to the compiler. Each compiler maintains its own resolution state.

## Workspaces and symlinks

Point `projectRoot` to the actual host directory. The default is Vite’s final `root`, Webpack’s `context` or the CLI’s working directory. The resolver walks upward from that existing directory to the nearest `package.json`.

A workspace root alias is reusable if the installation the host can see has the right identity and version. A local package with the same name shadows the root copy. If the root and host declare the same alias but resolve to different installations, check `AMBIGUOUS_ALIAS_SCOPE`. `workspace:*` also needs verified membership. npm, pnpm and Yarn with a `node_modules` linker are supported.

## What changes during watch

<!--@include: ../../docs/usage.en.md#watch-->

[Read about watch regressions](./history.md) · [Look up a diagnostic](./diagnostics.md)
