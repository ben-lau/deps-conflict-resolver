# CLI

Run `pnpm exec deps-conflict-resolver <command> [packages...] [options]` from the host project. Other launchers include `npm exec -- deps-conflict-resolver` and `yarn deps-conflict-resolver`.

## Choose a command

| Command   | Purpose                                                                         | Without explicit entries                                                 |
| --------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `init`    | Preview options offline. Only writes a new JSON file with `--write-config`.     | Suggests entries from installed manifests and overrides.                 |
| `doctor`  | Inspect the installation without installing. May query the registry by default. | Scans runtime and installed optional dependencies, skipping npm aliases. |
| `prepare` | Select, install and verify aliases. May change the manifest and lockfile.       | Requires package names or a nonempty `dependencies` list in the config.  |

<!--@include: @/.vitepress/shared/commands.md-->

Inspect each command’s output before continuing. If no entries are suggested or a candidate is missing, `init` may produce no file. Start with `doctor` if you already have a config.

## Options

| Flag                         | Effect                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `--config <file>`            | Load JSON, an ESM default export or a CommonJS object. Use trusted modules only.    |
| `--root <directory>`         | Search from an existing directory for the nearest project manifest.                 |
| `--package-manager <name>`   | Choose `auto`, `npm`, `pnpm` or `yarn`.                                             |
| `--registry <url>`           | Set the registry for metadata and installation.                                     |
| `--offline`                  | Disable registry queries and installation. Only verified local aliases can be used. |
| `--strict`                   | Return exit code 1 on error diagnostics.                                            |
| `--json`                     | Emit a machine-readable report.                                                     |
| `--timings`                  | Include preparation durations and filesystem counts.                                |
| `--write-config <file.json>` | For `init` only. Refuses to overwrite an existing file.                             |
| `--help`                     | Print usage.                                                                        |

Explicit package names replace the configured `dependencies`. Other CLI options override their matching config fields. Relative `--config`, `--root` and `projectRoot` paths start at the working directory. An explicit empty list suppresses automatic discovery in `init`.

## Reading the report in CI

A normal `--json` report uses `schemaVersion: 1`. `aliases` lists candidates, `activeAliases` lists verified mappings and `installation` describes the installation outcome. `actions` deduplicates advice by code and package name. `diagnostics` retains every finding. For argument or loading failures, handle the top-level `error` field first.

`prepare` returns 1 on error diagnostics. With other commands use `--strict` for a nonzero exit on errors. Warnings alone do not fail strict checks. `init` also returns 1 when a requested config cannot be written because an entry is missing. [Open a doctor report locally](./diagnostics.md#report).
