::: code-group

```js [vite.config.mjs]
import { depsConflictResolverVitePlugin } from 'deps-conflict-resolver/vite';
import shared from './tools/peers.cjs';

export default {
  plugins: [depsConflictResolverVitePlugin({ ...shared, offline: true, strict: true })],
};
```

```js [webpack.config.cjs]
const { DepsConflictResolverWebpackPlugin } = require('deps-conflict-resolver/webpack');
const shared = require('./tools/peers.cjs');

module.exports = {
  plugins: [new DepsConflictResolverWebpackPlugin({ ...shared, offline: true, strict: true })],
};
```

:::
