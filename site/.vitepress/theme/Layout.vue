<script setup lang="ts">
import DefaultTheme from 'vitepress/theme-without-fonts';
import { useData } from 'vitepress';
import { useLocale } from './locale';

const { t, link, version } = useLocale();
const { page } = useData();
</script>

<template>
  <DefaultTheme.Layout>
    <template #aside-top>
      <div class="route-window" aria-hidden="true"><span></span></div>
    </template>
    <template #doc-before>
      <a class="doc-version" :href="link('releases')">
        <span aria-hidden="true"></span> v{{ version }}
        <span v-if="!page.relativePath.endsWith('releases.md')"
          >{{ t('版本记录', 'Releases') }} ↗</span
        >
      </a>
    </template>
  </DefaultTheme.Layout>
</template>

<style scoped>
.route-window {
  position: relative;
  height: 98px;
  margin: 0 16px 24px 0;
  background: url('/day.webp') right bottom / 142% auto no-repeat;
  border-radius: 8px;
  border-bottom: 6px double #143553;
  background-clip: padding-box;
}
.dark .route-window {
  background-image: url('/night.webp');
}
.route-window span {
  position: absolute;
  bottom: 0;
  left: 0;
  width: 57px;
  height: 14px;
  background: url('/coach.svg') left bottom / contain no-repeat;
}
@supports (animation-timeline: scroll(root)) {
  @media (prefers-reduced-motion: no-preference) {
    .route-window span {
      animation: read-page 1s steps(120) both;
      animation-timeline: scroll(root);
    }
  }
}
@keyframes read-page {
  to {
    left: calc(100% - 57px);
  }
}
</style>
