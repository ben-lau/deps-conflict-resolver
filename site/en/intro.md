# When to use it

`deps-conflict-resolver` is a build plugin for Vite and Webpack. When two packages import the same peer but need incompatible versions, the plugin chooses a version based on **the file making the import**.

## Keeping the shipping form after an upgrade

The order page now runs Vue 3 with Element Plus. An older shipping kit still loads a rate form built on Vue 2 and Element UI. Both UI libraries request `vue`. A single global alias would break one side.

Configure `shipping-kit` as an entry. Its form and Element UI can use a verified Vue 2 alias while the host stays on Vue 3. [Try changing an order](./embedding.md) or [inspect the module routes](./lab.md).

The same pattern applies to other packages, such as an older report that needs Chart.js 2 alongside a chart using Chart.js 4. The resolver follows peer declarations and importer paths independently of the UI framework.

## Where does the conflict occur?

| Situation                                                           | First choice                                                                         |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Every consumer accepts one version                                  | Align the versions and reinstall. Use a package manager override if needed.          |
| Each consumer already sees a compatible private copy                | Keep the existing layout and protect it with an integration test.                    |
| Every import must use one implementation                            | Set a global `resolve.alias` in the bundler.                                         |
| A subset of packages and their children require a different version | Select those packages as resolver entries and verify the final requests.             |
| The library is already bundled inside a vendor file                 | Obtain a build that preserves bare imports or ask upstream to rebuild.               |
| Teams need independent releases, routing and lifecycle management   | Evaluate micro-frontends. Each application can still address its own peer conflicts. |

## How it fits with micro-frontends

If keeping one older editor alive is your reason for splitting an app, try resolving its peers inside the existing build first. You keep one deployment but may ship more than one runtime. Measure bundle size and startup time before committing to the trade-off.

If both versions write to the same global, singleton or plugin registry, separate module paths cannot isolate that state. Cross-runtime embedding also needs a contract for mounting, updating and disposal. The host or child application owns CSS isolation, SFC compiler support and independent deployment. [Try a real mount](./embedding.md).

## If installation fails first

The plugin expects the host and its entry packages to be installed and accessible through `node_modules`. If your package manager rejects the tree before the build, resolve the installation policy first, then run [doctor](./cli.md). Skipping a peer check can unblock installation. You still need to verify which version each importer receives.

[Set up Vite or Webpack](./start.md)
