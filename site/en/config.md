---
pageClass: config-guide
---

# Plugin options

Vite and Webpack share the base options. Start with `dependencies` and add the rest as needed. The table also applies to `createResolver(options)`. Plugins accept callbacks in `hooks`. The core API takes a separate second argument.

## Common options

<!--@include: ../../docs/usage.en.md#options-->

## Configuration examples

- [Minimal setup](./start.md)
- [Share configuration between the CLI and bundler](./workflow.md)
- [Adjust declarations by consumer version](./overrides.md)
- [Workers, SSR and watch](./integration.md)
- [Hook results and caching](./api.md#hooks)
