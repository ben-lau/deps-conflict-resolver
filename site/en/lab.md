# Resolution lab

The order page uses Vue 3 and Element Plus. The old `shipping-kit` depends on `rate-form`, which uses Element UI. The kit requires Vue `^2.7.0`. The host has installed `vue2@npm:vue@2.7.16` as an alias.

Six files request `vue`. Choose a rule and select a row to inspect the file, target package and reason.

<script setup>
import Lab from '../.vitepress/theme/Lab.vue'
</script>

<Lab />

## Three experiments

1. Compare **No entries** with **By entry**. Select `element-ui`. Configuring only `shipping-kit` reaches Element UI two dependencies away. The order page and Element Plus keep Vue 3.
2. Choose **Include**, then **Exclude**. The separate `label-print` tool normally falls outside the shipping widget’s dependency tree. Exclusion takes precedence when both rules match. Verify compatibility before adding a consumer in your own project.
3. Choose **Widen range**. Changing `^2.7.0` to `>=2` clears the declaration conflict. The widget still calls APIs specific to Vue 2. If upstream omitted an upper bound, [correct the range by package version](./overrides.md).

## Where the data comes from

Every docs build creates a temporary installation, runs the current `createResolver` offline for five configurations and calls `explainResolution` for all six importers. This page replays the results. When the resolver returns `null`, the bundler takes over and the table shows the version naturally visible in this installation.

[Try the live order page](./embedding.md) · [Trace your project](./api.md) · [Example generator](https://github.com/ben-lau/deps-conflict-resolver/blob/main/site/scripts/examples.mjs)
