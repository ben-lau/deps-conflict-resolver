<script setup lang="ts">
import { data } from './releases.data';
import { useLocale } from './locale';

const { t } = useLocale();
</script>

<template>
  <div class="releases">
    <a v-for="row of data" :href="row.url" :key="row.version">
      <b>v{{ row.version }}</b>
      <span>{{ row.changes }} {{ t('条变更', row.changes === 1 ? 'change' : 'changes') }}</span>
      <span>{{ t('查看提交', 'View changes') }} ↗</span>
    </a>
  </div>
</template>

<style scoped>
.releases a {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 12px;
  align-items: center;
  text-decoration: none;
  font-size: 14px;
  padding: 14px 0;
  border-top: 1px solid var(--vp-c-divider);
}
.releases a:hover b {
  text-decoration: underline;
}
.releases b {
  font: 15px var(--vp-font-family-mono);
}
.releases span:first-of-type {
  color: var(--vp-c-text-2);
}
</style>
