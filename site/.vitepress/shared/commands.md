```bash
pnpm exec deps-conflict-resolver init --write-config ./peers.json
pnpm exec deps-conflict-resolver doctor --config ./peers.json --offline --json
pnpm exec deps-conflict-resolver prepare --config ./peers.json --strict
pnpm exec deps-conflict-resolver doctor --config ./peers.json --offline --strict --timings
```
