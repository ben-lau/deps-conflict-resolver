# Diagnostics

## Read a report {#report}

Run this command in your build directory, replacing `shipping-kit` with your entry package. Open the report and select a code to jump to its fix. The sample shows a missing entry and a missing offline alias.

```bash
pnpm exec deps-conflict-resolver doctor shipping-kit --offline --json > doctor.json
```

<script setup>
import DoctorReport from '../.vitepress/theme/DoctorReport.vue'
</script>

<DoctorReport />

## Entries and providers

### `DEPENDENCY_NOT_FOUND` {#DEPENDENCY_NOT_FOUND}

The configured entry is missing. Install host dependencies and check the name, working directory and `--root`.

### `PEER_NOT_DECLARED` {#PEER_NOT_DECLARED}

The host has no declaration for a required peer. Inspect `peerRequests` for paths, ranges and versions. Declare a merely hoisted provider in the host or owning workspace.

### `PEER_NOT_INSTALLED` {#PEER_NOT_INSTALLED}

The peer is declared but missing. Restore dependencies with the host package manager.

### `PEER_PROVIDER_MISSING` {#PEER_PROVIDER_MISSING}

The linked consumer cannot find a provider from its real directory. Make a compatible provider visible there or verify the bundler mapping.

### `PEER_PROVIDER_MISMATCH` {#PEER_PROVIDER_MISMATCH}

A nested copy can shadow the host. Compare the actual path, package identity and version against the consumer’s requirements.

### `WORKSPACE_PEER_UNVERIFIED` {#WORKSPACE_PEER_UNVERIFIED}

Workspace membership or the source of an injected copy is unverified. Check workspace declarations and lockfile or specify an explicit range.

### `TRANSITIVE_PEER_CONFLICT` {#TRANSITIVE_PEER_CONFLICT}

A direct child needs another version. Select the child as an entry if visible to the host, or correct the missing declaration.

### `OPTIONAL_PEER_MISMATCH` {#OPTIONAL_PEER_MISMATCH}

An installed optional peer has the wrong version. Align it if you use that integration.

## Aliases and versions

### `OFFLINE_ALIAS_MISSING` {#OFFLINE_ALIAS_MISSING}

Offline mode found no usable alias. Run `prepare --strict` online with the same entries, commit the manifest and lockfile, then repeat the frozen install.

### `ALIAS_NOT_INSTALLED` {#ALIAS_NOT_INSTALLED}

An alias is planned but unavailable. Run `prepare --strict` with the same config and check the host-visible directory.

### `ALIAS_INSTALL_FAILED` {#ALIAS_INSTALL_FAILED}

Read `installation.errors` and the package manager output. Verify ownership of colliding directories and leave existing files intact.

### `REGISTRY_ERROR` {#REGISTRY_ERROR}

Check the scope’s registry, access and authentication variables. Confirm the metadata lookup and install use the intended registry.

### `NO_MATCHING_VERSION` {#NO_MATCHING_VERSION}

No matching version was found. Compare conflicting ranges to the available releases and correct any inaccurate declaration.

### `ALIAS_SEARCH_LIMIT` {#ALIAS_SEARCH_LIMIT}

The candidate or lookup limit was reached. Narrow the verified ranges or preinstall exact compatible aliases.

### `ALIAS_PEER_UNSATISFIED` {#ALIAS_PEER_UNSATISFIED}

The alias itself has peers. Check whether its final providers satisfy both the alias and its consumers.

### `ALIAS_PEER_CANDIDATES_UNCHECKED` {#ALIAS_PEER_CANDIDATES_UNCHECKED}

Some candidates remain unchecked. Disable `offline` in the shared config and repeat strict preparation online.

### `ALIAS_METADATA_UNAVAILABLE` {#ALIAS_METADATA_UNAVAILABLE}

Check access to the alias manifest and its registry, then retry online.

## Scope and invalidation

### `AMBIGUOUS_ALIAS_SCOPE` {#AMBIGUOUS_ALIAS_SCOPE}

The host and workspace root resolve one alias to different installations. Align the declarations so the host sees a single target.

### `AMBIGUOUS_IMPORTER` {#AMBIGUOUS_IMPORTER}

One physical file matches several aliases. Inspect `importerPaths` and `aliases`, narrow explicit includes or separate the installations.

### `SHARED_PEER_CONTEXT` {#SHARED_PEER_CONTEXT}

One installed copy spans distinct peer contexts. Check whether both consumers use that peer. Exclude a redirect only when native resolution is compatible.

### `PROJECT_STATE_CHANGED` {#PROJECT_STATE_CHANGED}

The installation changed during preparation or build. Wait for installation to finish and restart, or call `invalidate()` before initializing again.

If diagnostics are clear but an import still looks wrong, [trace the importer](./api.md) and verify the runtime identity in the built application.
