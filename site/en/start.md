# Quick start

Work in your host project root. A Vue 3 order page uses Element Plus. Its older shipping kit still relies on a rate form built with Element UI. **Replace `shipping-kit` with your installed consumer package.** The demo package is local to this site. [Try the live form](./embedding.md)

## 1. Install the plugin

Use Node.js 18 or later and meet your bundler’s own Node requirements. The integration targets Vite 4–8 and Webpack 5 with a standard `node_modules` layout.

<!--@include: @/.vitepress/shared/install.md-->

## 2. Identify the entry

The host declares and installs Vue 3. The shipping kit requires Vue 2 as a peer and depends on the rate form. That direct peer requirement identifies the entry.

```json
{
  "name": "shipping-kit",
  "dependencies": { "rate-form": "1.0.0" },
  "peerDependencies": { "vue": "^2.7.0" }
}
```

Start with a read-only check. If you are unsure which entry to pass, omit the package name or preview suggestions with `init`.

```bash
pnpm exec deps-conflict-resolver doctor shipping-kit --offline
```

`OFFLINE_ALIAS_MISSING` at this point means no compatible alias is available locally. Online preparation can supply it. Check the [diagnostics index](./diagnostics.md) for other findings.

## 3. Register the plugin

Append the appropriate plugin to the existing `plugins` array and keep your other settings.

<!--@include: @/.vitepress/shared/plugins.md-->

::: warning The first build may write files
The resolver first looks for a local alias. If a compatible version is missing, the default setup can query the registry and invoke your package manager, changing `package.json` and the lockfile. To review changes before building, use [explicit preparation and offline builds](./workflow.md).
:::

## 4. Verify the result

Run your usual dev or build command, review the manifest and lockfile diff, then check the installation.

```bash
pnpm run build
pnpm exec deps-conflict-resolver doctor shipping-kit --offline --strict
```

- An existing alias might look like `"vue2": "npm:vue@2.7.16"`. Generated names may differ.
- `doctor` should show the usable mapping as `active`. It inspects the installed tree. Use [explainResolution](./api.md) to trace a particular file.
- Change the order quantity and check whether the old form recalculates shipping. Switch delivery methods and check the total in the host. A successful build alone can miss runtime problems.

[Inspect these requests in the browser](./lab.md) · [Take the setup to CI](./workflow.md)
