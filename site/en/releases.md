# Releases

The site follows `main`. The version on the home page comes from the repository’s `package.json`. Versions below follow the [changelog](https://github.com/ben-lau/deps-conflict-resolver/blob/main/CHANGELOG.md) order. Select a version for commit details or read [design decisions](./history.md) for migration notes.

<script setup>
import Releases from '../.vitepress/theme/Releases.vue'
</script>

<Releases />

## Try an unreleased change

After CI succeeds, find preview installation commands in the PR comment or workflow summary. For reproduction, use a commit SHA. `@main` may still point to the previous successful preview. Restore the stable dependency and lockfile after testing.

[Preview packages](https://pkg.pr.new/~/ben-lau/deps-conflict-resolver) · [Stable npm releases](https://www.npmjs.com/package/deps-conflict-resolver)
