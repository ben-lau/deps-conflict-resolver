# Design decisions

## Why early builds looked faster

In one pnpm workspace, version `1.0.0` took just 23.4 ms to analyze the tree. It saw only 4 of the 672 installed packages. Pre-bundling pulled in an unnecessary old runtime and the full config could fail to build. Treating that timing as a target would reward skipped work.

Since `1.1.2`, physical directories identify graph nodes and each importer resolves from its own position. Comparisons now check resolution fingerprints, sampled requests and build outputs before measuring time. [See comparable runs](./benchmarks.md).

## Why detection and redirection differ

After a router upgrade, traversal followed a newly added peer into a host state library. Unrelated code ended up with the older runtime. Stopping traversal at the conflicting target kept that branch out of scope. Entry packages drive version selection, while the physical graph determines which children need a redirect.

The reverse problem appeared in `1.5.x`. Older packages declared a lower bound without an upper bound. New versions matched on paper and broke at runtime. Version-specific [peerOverrides](./overrides.md) let the host correct one generation while leaving another alone.

## Why a source edit still checks the lockfile

An early watch implementation could pair the inputs observed in one run with the rules from another. Even restoring the old manifest could let stale rules pass validation. From `1.6.x` the resolver published inputs and results under one lock. Later checks also covered link targets, missing locations and provider changes.

## Why the disk plan was withdrawn

A preview cached plans on disk. In one synthetic tree of roughly 3,000 packages, ordinary offline analysis took 129.0 ms and a plan hit took 105.6 ms. Even a hit required checking manifests, missing paths and package locations. A different tree of about 5,000 packages generated 80,129 observations, exceeding an earlier format limit.

The `1.7.0` release kept the simpler workflow. Run `prepare --strict`, review the manifest and lockfile, perform a frozen install in CI, then analyze offline. If you used a preview, remove `preparedPlan` and follow the [offline build guide](./workflow.md).

## How private installations became verifiable

Version `1.8.0` added verification of peers provided by a consumer’s private installation. `1.8.2` aligned workspace exclusion rules. `1.8.3` validated the initial directory in the core so a bad path could no longer select an ancestor as the install target.

See the original [milestones](https://github.com/ben-lau/deps-conflict-resolver/blob/main/docs/iteration-milestones.md) and [engineering notes](https://github.com/ben-lau/deps-conflict-resolver/blob/main/docs/experience.md) in Chinese. Follow release order because some commit dates run backwards.
