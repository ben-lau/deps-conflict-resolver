# Overrides and redirect scope

Use `doctor` to inspect the entry declaration and `explainResolution` to identify the requesting file. A bad declaration and a missing redirect call for different settings.

## An upstream range is too broad

Suppose version 1.x of the shipping kit declares `vue >=2` and you have verified that it only works with Vue 2.7. Correct that generation without changing the next one.

<!--@include: @/.vitepress/shared/overrides.md-->

`peerOverrides` can correct a peer range, add a missing declaration or make an overridden optional peer participate in detection. Selectors merge per peer in increasing order of priority, from package name to range to exact version. Ranges include prereleases. Prefer a narrow selector when several versions coexist.

## A separate tool needs the older version

If the separate label printer needs Vue 2 and the order list should keep Vue 3, set the scope as follows.

<!--@include: @/.vitepress/shared/redirects.md-->

`includeRedirects` adds a consumer to an existing rule. It cannot trigger installation or recursively include that consumer’s children. `excludeRedirects` wins over an include and hands the request to the bundler. Both maps use **the imported package** as the key and consumer names as values.

## One physical copy serves both sides

When a helper has a single physical copy, the same request in that file cannot select two versions at once. For `SHARED_PEER_CONTEXT` first check whether the helper uses the peer. If the two sides have incompatible needs, give them separate installations. Verify the original provider before excluding a redirect.

[Compare five configurations in the lab](./lab.md)
