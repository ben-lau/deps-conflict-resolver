::: code-group

```ts [vite.config.ts]
import { defineConfig } from 'vite';
import { depsConflictResolverVitePlugin } from 'deps-conflict-resolver/vite';

export default defineConfig({
  plugins: [depsConflictResolverVitePlugin({ dependencies: ['shipping-kit'] })],
});
```

```js [webpack.config.cjs]
const { DepsConflictResolverWebpackPlugin } = require('deps-conflict-resolver/webpack');

module.exports = {
  plugins: [new DepsConflictResolverWebpackPlugin({ dependencies: ['shipping-kit'] })],
};
```

:::
