```js
import { createResolver, ResolutionError } from 'deps-conflict-resolver';
import { resolve } from 'node:path';

try {
  const resolver = await createResolver({
    dependencies: ['shipping-kit'],
    projectRoot: process.cwd(),
    offline: true,
    strict: true,
  });
  const importer = resolve('node_modules/shipping-kit/index.js');
  const info = resolver.explainResolution('vue', importer, { skipHook: true });
  console.log(info.reason, info.resolved, info.matchedPaths);
  console.log(resolver.getDiagnostics());
} catch (error) {
  if (error instanceof ResolutionError) console.error(error.diagnostics);
  throw error;
}
```
