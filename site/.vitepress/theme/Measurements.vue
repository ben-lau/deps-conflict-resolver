<script setup lang="ts">
import { computed, ref } from 'vue';
import { useLocale } from './locale';
const { t } = useLocale();
const sets = [
  {
    title: ['目录解析', 'Directories'],
    from: 'v1.8.3',
    to: '0cce0a8',
    rows: [
      ['无冲突', 'No conflict', 91.54, 78.43],
      ['已有别名', 'Existing alias', 95.46, 81.94],
      ['独立安装槽位', 'Isolated slots', 210.2, 133.06],
    ],
    note: [
      '约 800 个包。Node 22.23.5，每版 7 轮的准备耗时中位数。目录优化在 v1.8.3 之后合入。',
      'About 800 packages on Node 22.23.5. Median preparation time across 7 runs per revision. The directory change landed after v1.8.3.',
    ],
  },
  {
    title: ['Webpack 监听', 'Webpack watch'],
    from: 'v1.6.0',
    to: t('复核优化后', 'After reuse'),
    rows: [
      ['首次准备', 'First preparation', 549.5, 346],
      ['修改源码', 'Source edit', 214.6, 74.7],
      ['删除无关源码', 'Delete unrelated file', 210.2, 71.9],
      ['空失效', 'Empty invalidation', 218.4, 70],
    ],
    note: [
      'Webpack 5.100.2，Node 22.14.0，交替运行 7 轮取中位数。计时截至 watchRun 结束，不含后续编译。',
      'Webpack 5.100.2 on Node 22.14.0. Median of 7 alternating runs. Timing ends at watchRun, before compilation.',
    ],
  },
  {
    title: ['核心初始化', 'Core initialization'],
    from: 'v1.6.0',
    to: t('复核优化后', 'After reuse'),
    rows: [
      ['Vite 宿主', 'Vite host', 212.6, 220.8],
      ['Vite 带分析回调', 'Vite with observer', 392.8, 318.2],
      ['Webpack 宿主', 'Webpack host', 242.6, 251.3],
    ],
    note: [
      'Node 22.14.0，固定安装树交替运行 7 轮取中位数。单次分析略慢，观测回调从两次分析减少到一次。',
      'Node 22.14.0. Median of 7 alternating runs on fixed trees. Single analyses were slightly slower. An observer now needs one pass instead of two.',
    ],
  },
] as const;
const active = ref(0);
const current = computed(() => sets[active.value]);
const max = computed(() => Math.max(...current.value.rows.flatMap((row) => [row[2], row[3]])));
</script>

<template>
  <div class="chart">
    <div class="tabs">
      <button
        type="button"
        v-for="(dataset, i) in sets"
        :key="i"
        :aria-pressed="i === active"
        @click="active = i"
      >
        {{ t(dataset.title[0], dataset.title[1]) }}
      </button>
    </div>
    <div class="values" aria-live="polite">
      <div class="legend">
        <span>{{ current.from }}</span
        ><span>{{ current.to }}</span>
      </div>
      <div class="measure" v-for="[zh, en, before, after] in current.rows" :key="en">
        <strong>{{ t(zh, en) }}</strong>
        <div v-for="(ms, i) of [before, after]" :key="i" class="meter">
          <div><i :style="{ width: (ms / max) * 100 + '%' }"></i></div>
          <span
            ><span class="visually-hidden">{{ i ? current.to : current.from }}</span
            >{{ ms.toFixed(2) }} ms</span
          >
        </div>
      </div>
      <p>{{ t(current.note[0], current.note[1]) }}</p>
    </div>
  </div>
</template>
<style scoped>
.chart {
  border-radius: 12px;
  border: 1px solid var(--vp-c-divider);
  overflow: hidden;
  margin: 24px 0;
}
.tabs {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  background: var(--vp-c-bg-soft);
  padding: 10px;
}
.tabs button {
  font-weight: 600;
  line-height: 1.5;
  font-size: 14px;
  padding: 9px;
  border-radius: 6px;
}
.tabs button[aria-pressed='true'] {
  background: #144462;
  color: white;
}
.tabs button[aria-pressed='false']:hover {
  color: var(--vp-c-brand-1);
}
.values {
  padding: 20px 24px;
  --old: #4a95b7;
  --new: #fb824f;
}
.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 18px;
  font-size: 14px;
}
.legend span::before {
  content: '';
  display: inline-block;
  margin-right: 7px;
  width: 10px;
  height: 10px;
  background: var(--old);
}
.legend span + span::before,
.meter + .meter i {
  background: var(--new);
}
.measure {
  margin: 20px 0;
}
.measure strong {
  font-size: 15px;
}
.meter {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 24px;
  font: 14px var(--vp-font-family-mono);
}
.meter > div {
  background: var(--vp-c-bg-soft);
  flex: 1;
}
.meter i {
  display: block;
  height: 10px;
  background: var(--old);
  animation: grow 0.32s ease-out;
  transform-origin: left;
}
.meter > span {
  min-width: 10ch;
  text-align: right;
}
@keyframes grow {
  from {
    transform: scaleX(0.1);
  }
}
.values p {
  font-size: 14px;
  line-height: 1.7;
  color: var(--vp-c-text-2);
  margin: 16px 0 0;
}
@media (max-width: 580px) {
  .values {
    padding: 16px;
  }
  .tabs button {
    font-size: 13px;
  }
}
</style>
