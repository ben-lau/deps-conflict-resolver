# Architecture

In the [order example](./lab.md), five files request `vue`. The importer determines which package the bundler receives.

```text
app.js                           → vue  → 3.x
node_modules/element-plus/…      → vue  → 3.x
node_modules/shipping-kit/…      → vue2 → 2.x
node_modules/rate-form/…         → vue2 → 2.x
node_modules/element-ui/…        → vue2 → 2.x
```

## 1. Build an installed graph

Starting from the host, the resolver also follows reachable workspace runtime dependencies to find other instances of configured entries. Each package resolves children from its own directory. A normalized physical directory identifies a node, so two copies of a package can have different edges.

**Conflict detection** checks direct peer requirements on configured entries. **Redirect scope** follows the installed runtime graph. A child like `rate-form` can inherit the redirect, but its own peer cannot independently trigger installation. Missing optional dependencies are skipped.

[Graph builder](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/dependency-graph.ts) · [Entry analysis](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/dependency-analyzer.ts)

## 2. Establish who provides the peer

An alternate version is planned when the host declares and installs a peer that conflicts with an entry. An undeclared required peer is never automatically installed. A private consumer directory, an isolated pnpm instance or a verified workspace owner may already supply it. Visibility through an ancestor’s hoisted directory alone cannot establish ownership.

Only conflicting ranges participate in alternate version selection. Installed npm aliases are checked for actual package name and version before registry lookup. If a chosen alias has peers of its own, the resolver verifies the providers it would receive. Only verified mappings become active rules.

[Version planning](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/alias-version-planner.ts) · [Installed providers](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/installed-peer-providers.ts)

## 3. Determine each importer’s scope

The scope follows physical dependency paths and skips the conflicting target itself and branches compatible only with the host. A closer exclusion boundary stops a nested package from inheriting an ancestor’s rule. Explicit exclusion wins over inclusion. If a physical file still matches multiple distinct targets, the resolver reports `AMBIGUOUS_IMPORTER`.

Automatic redirection handles bare requests, including package subpaths. It skips relative paths, absolute paths and virtual modules. A generated alias resolves from the host, leaving `exports` and `import` / `require` conditions to the bundler. A custom hook’s replacement resolves from the original importer.

[Scope projection](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/scope-projection.ts) · [Matching](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/scope-matcher.ts)

## 4. Keep builds consistent

Preparation that can install packages holds an exclusive workspace lock. Read-only preparation can share a read lock. After installation, the resolver rechecks entries, aliases and peer relationships. It allows at most one corrective install. The analysis, providers, observed inputs and revision are published together under the lock.

On a source edit, watch mode verifies observed manifests, lockfiles, link targets and missing locations. Unchanged dependency inputs allow rule reuse. If a closer installation appears where one was previously missing, the old result needs to be checked again. See [watch behavior by bundler](./integration.md).

[Preparation coordination](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/project-preparation.ts) · [Snapshot publication](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/resolution-generation.ts)
