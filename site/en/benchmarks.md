# Benchmarks

These historical comparisons were recorded on macOS arm64. Switch workloads and compare the two runs in the same row. They describe particular installations and do not predict a universal speedup.

<script setup>
import Measurements from '../.vitepress/theme/Measurements.vue'
</script>

<Measurements />

## What did the optimization save?

Reusing verified directories helped the isolated layout most. In that sample `counts.realpaths` fell from 2,404 to 0. This counts only full `realpathSync` calls by `canonicalPath`. Fast verification still performs filesystem checks.

Watch mode saved work by avoiding repeated full analysis. Webpack’s initial preparation went from two passes to one. A later source edit could reuse the result. In the same experiment, core initialization measured on its own was slightly slower. Choose a measurement that reflects your workflow.

## A fast path that was dropped

In a directory of 20,000 files, scanning the entire directory reduced dense cold resolution from 551.45 ms to 23.26 ms. Importing just two files became much slower, rising from 0.11 ms to 10.66 ms. The final implementation waits for several importers to access a directory and verifies only requested files. The resulting cold times were 85.98 ms and 0.11 ms, respectively. These are medians of three runs on Node 22.14.0.

## Reproduce the workloads

After installing development dependencies, run these commands at the repository root.

```bash
pnpm bench:prepare
pnpm bench:prepare --check
pnpm bench:scale
pnpm bench:resolve
```

`--check` verifies resolution, zero registry requests and installs, reuse after source edits and renewed analysis when a closer provider appears. CI sets no millisecond threshold. Use `doctor --offline --timings` on your host. Analysis includes graph building and can include registry work, so the durations overlap.

[Source data and conditions](https://github.com/ben-lau/deps-conflict-resolver/blob/main/docs/experience.md) · [Directory optimization](https://github.com/ben-lau/deps-conflict-resolver/commit/0cce0a8) · [Benchmark scripts](https://github.com/ben-lau/deps-conflict-resolver/tree/main/benchmarks)
