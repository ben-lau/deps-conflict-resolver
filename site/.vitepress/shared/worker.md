```ts
import { defineConfig } from 'vite';
import { depsConflictResolverVitePlugin } from 'deps-conflict-resolver/vite';

const resolver = () =>
  depsConflictResolverVitePlugin({
    dependencies: ['shipping-kit'],
    offline: true,
    strict: true,
    ssr: 'auto',
  });

export default defineConfig({
  plugins: [resolver()],
  worker: { plugins: () => [resolver()] },
});
```
