# Offline builds and CI

Run the networked, file-changing step on a developer machine. CI restores dependencies from the committed manifests and lockfile. The build uses verified local aliases only.

## Share the configuration

Create `tools/peers.cjs` in the host. Put any `peerOverrides` and redirect rules in this object too. The CLI loads it explicitly via `--config`.

```js
module.exports = {
  dependencies: ['shipping-kit'],
};
```

## Prepare aliases locally

```bash
pnpm exec deps-conflict-resolver prepare --config ./tools/peers.cjs --strict
pnpm exec deps-conflict-resolver doctor --config ./tools/peers.cjs --offline --strict
git diff
```

`prepare` can query the registry, install exact versions through the package manager and verify where they landed. Review and commit the manifest and lockfile changes with the shared config. Keep the shared options usable online and set offline mode in the build plugin.

## Enable strict build checks

<!--@include: @/.vitepress/shared/ci.md-->

`offline` prevents registry queries and package manager invocations by the resolver, even with `autoInstall` enabled. Setting only `autoInstall: false` still permits version queries. `strict` treats unresolved required peers, installation failures and ambiguous requests as errors.

## Restore dependencies and build

These commands assume you install dev dependencies and have a `build` script. Choose the same package manager you used for preparation.

<!--@include: @/.vitepress/shared/frozen.md-->

- For npm, keep the `--legacy-peer-deps` setting used during alias preparation. Modern Yarn needs `nodeLinker: node-modules`.
- A frozen install can still download packages. An air-gapped runner also needs a prefilled package manager cache.
- `doctor --strict` inspects the installation. If you deliberately supply a peer via bundler settings, the CLI may be unable to verify it. In that setup, use the report for diagnosis and verify the import with a strict build and a runtime test.

## Upgrades and rollback

Rerun `prepare` after upgrading the host, entries or peers. For a missing alias, check the working directory, lockfile and layout before changing CI settings. Roll back the config, manifest and lockfile together and repeat the frozen install. Before dropping the plugin, confirm that every entry works with native resolution.
