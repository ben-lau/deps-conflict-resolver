::: code-group

```bash [pnpm]
pnpm install --frozen-lockfile
pnpm exec deps-conflict-resolver doctor --config ./tools/peers.cjs --offline --strict
pnpm run build
```

```bash [npm]
npm ci --legacy-peer-deps
npm exec -- deps-conflict-resolver doctor --config ./tools/peers.cjs --offline --strict
npm run build
```

```bash [Yarn 2+]
yarn install --immutable
yarn deps-conflict-resolver doctor --config ./tools/peers.cjs --offline --strict
yarn build
```

```bash [Yarn Classic]
yarn install --frozen-lockfile
yarn deps-conflict-resolver doctor --config ./tools/peers.cjs --offline --strict
yarn build
```

:::
