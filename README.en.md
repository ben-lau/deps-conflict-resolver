# deps-conflict-resolver

[![npm version](https://img.shields.io/npm/v/deps-conflict-resolver.svg)](https://www.npmjs.com/package/deps-conflict-resolver)
[![CI](https://github.com/ben-lau/deps-conflict-resolver/actions/workflows/ci.yml/badge.svg)](https://github.com/ben-lau/deps-conflict-resolver/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/ben-lau/deps-conflict-resolver/branch/main/graph/badge.svg)](https://codecov.io/gh/ben-lau/deps-conflict-resolver)

> [Documentation](https://ben-lau.github.io/deps-conflict-resolver/en/) · [Resolution lab](https://ben-lau.github.io/deps-conflict-resolver/en/lab.html) · [中文说明](./README.md)

Run dependencies with incompatible peer versions in the same Vite or Webpack project. The plugin redirects imports according to the importing package so a legacy component and its dependencies can use a compatible version while the host keeps its original version.

## Local setup

```bash
pnpm add -D deps-conflict-resolver
```

You can also use `npm install -D deps-conflict-resolver` or `yarn add -D deps-conflict-resolver`. Replace the example package with the entry you want to isolate. The plugin first looks for a compatible installed alias. **If it needs to install a new alias, the package manager can update your `package.json` and lockfile.**

### Vite

```ts
import { defineConfig } from 'vite';
import { depsConflictResolverVitePlugin } from 'deps-conflict-resolver/vite';

export default defineConfig({
  plugins: [depsConflictResolverVitePlugin({ dependencies: ['legacy-lib'] })],
});
```

### Webpack

```js
const { DepsConflictResolverWebpackPlugin } = require('deps-conflict-resolver/webpack');

module.exports = {
  plugins: [new DepsConflictResolverWebpackPlugin({ dependencies: ['legacy-lib'] })],
};
```

## CI and offline builds

Prepare the aliases in the host project on your development machine.

```bash
pnpm exec deps-conflict-resolver prepare legacy-lib --strict
```

Commit the resulting manifest and lockfile. Run a frozen install in CI, then add `offline: true, strict: true` to the plugin options above. The build reuses verified local aliases and fails when a required dependency remains unresolved. If npm prepared the aliases, use `npm ci --legacy-peer-deps` for the frozen install. [Shared configuration and CLI options](./docs/usage.en.md#diagnose-prepare-and-build-offline)

## Diagnose resolution

```bash
pnpm exec deps-conflict-resolver doctor legacy-lib --offline --strict
```

`doctor` inspects the local installation and suggests repairs. Use `--json` to read individual diagnostics. For a specific request and importer, `explainResolution()` shows the matching rule and target. [Explain a resolution](./docs/usage.en.md#explain-a-resolution)

## Usage guide

- [Configuration, Workers, SSR, and redirect rules](./docs/usage.en.md)
- [Workspace, package manager, and bundler compatibility](./docs/usage.en.md#compatibility-and-verification)
- [Programmatic API and hooks](./docs/usage.en.md#api-reference)
- [Development, testing, and releases](./CONTRIBUTING.md)

## License

[MIT](./LICENSE)
