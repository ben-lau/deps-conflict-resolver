# JavaScript API

## Trace a request

`createResolver(options, hooks?)` returns a `Promise<DepsConflictResolver>` that resolves after initialization. Use the entry, request and absolute importer from your actual build. With `skipHook: true` the trace inspects static rules only. Omit it to run the configured `beforeResolve` hook.

<!--@include: @/.vitepress/shared/trace.md-->

`resolved` is the replacement request string. A `null` result leaves resolution to the bundler. Inspect `aliases` and `matchedPaths` to distinguish candidate names from the matching directories.

| `reason`                  | Meaning                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `redirected`              | One alias was selected.                                                            |
| `excluded`                | An exclusion matched.                                                              |
| `unmatched`               | A rule exists, but this importer is outside its scope.                             |
| `no-rule` / `no-importer` | The package has no rule, or the request has no importer.                           |
| `ambiguous`               | Multiple targets matched one file. Strict resolution rejects an ambiguous request. |
| `inactive`                | The instance is not ready or its rules have been invalidated.                      |
| `hook`                    | A callback decided the result, including an explicit `null`.                       |

## Instance methods

- `resolveModule(request, importer?)` returns a replacement or `null`. Use `explainResolution` for the reasoning.
- `getAnalysisResult()` exposes the analysis. `hasConflict` flags an unmet entry constraint. `needsAlias` also requires the host to have declared and installed the peer. Selecting an existing alias counts.
- `getAliasPathMappings()` returns active alias directories. `getInstallResult()` distinguishes installation, reuse and failure. `getDiagnostics()` returns structured findings.
- `getTimings()` returns cumulative measurements. `getResolutionFingerprint()` lets you compare rule and provider identities within the same layout.
- When managing `new DepsConflictResolver(options, hooks)` yourself, call `await resolver.initialize()` first. Wait for any `installDependencies()` call before `invalidate()`, then initialize again. Catch `ResolutionError` for strict preparation failures.

## Hooks {#hooks}

<!--@include: ../../docs/usage.en.md#hooks-->

`onAnalysisComplete` observes a candidate analysis. Read final mappings after initialization.

## Workspace detection

`createWorkspaceDetector(projectRoot)` constructs a detector. In current 1.x, `detect()`, `resolveCatalogVersion()`, `resolveVersionSpec()`, `findWorkspaceAliases()` and `getWorkspaceRoot()` return synchronously. Existing `await` calls still work.
