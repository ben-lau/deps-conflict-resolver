<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import routes from '../generated/routes.json';
import { useLocale } from './locale';
const { t } = useLocale();
const mode = ref<keyof typeof routes>('scoped');
const selected = ref(routes.scoped.findIndex((row) => row.name === 'element-ui'));
const result = computed(() => routes[mode.value][selected.value]);
const modes = {
  native: ['未配置', 'No entries', 'dependencies: []'],
  scoped: ['按入口分流', 'By entry', "dependencies: ['shipping-kit']"],
  include: ['额外纳入', 'Include', "includeRedirects: { vue: ['label-print'] }"],
  exclude: ['同时排除', 'Exclude', "excludeRedirects: { vue: ['label-print'] }"],
  override: ['放宽声明', 'Widen range', "peerOverrides: { 'shipping-kit@1.x': { vue: '>=2' } }"],
};
const config = computed(() => {
  if (mode.value === 'native') return modes.native[2];
  const lines = [modes.scoped[2]];
  if (mode.value === 'exclude') lines.push(modes.include[2]);
  if (mode.value !== 'scoped') lines.push(modes[mode.value][2]);
  return lines.join(',\n');
});
function selectMode(key: keyof typeof modes) {
  mode.value = key;
  const name = key === 'include' || key === 'exclude' ? 'label-print' : 'element-ui';
  selected.value = routes.scoped.findIndex((row) => row.name === name);
}
onMounted(() => {
  const params = new URLSearchParams(location.search);
  const key = (Object.keys(modes) as (keyof typeof modes)[]).find((k) => k === params.get('mode'));
  if (key) selectMode(key);
  const index = routes[mode.value].findIndex((row) => row.name === params.get('from'));
  if (index !== -1) selected.value = index;
});

const shareInput = ref<HTMLInputElement>();
const manualLink = ref('');
const copied = ref(false);
let timer: ReturnType<typeof setTimeout>;
function resetLink() {
  clearTimeout(timer);
  copied.value = false;
  manualLink.value = '';
}
watch([mode, selected], resetLink);
onUnmounted(resetLink);
async function share() {
  resetLink();
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('mode', mode.value);
  url.searchParams.set('from', result.value.name);
  try {
    await navigator.clipboard.writeText(url.href);
    copied.value = true;
    timer = setTimeout(resetLink, 2400);
  } catch {
    manualLink.value = url.href;
    await nextTick();
    shareInput.value?.select();
  }
}
const explanation = computed(() => {
  const { name, reason } = result.value;
  if (reason === 'excluded')
    return t(
      '同时命中纳入和排除，排除优先。构建器照常解析。',
      'Both rules match. Exclusion wins and the bundler resolves the original request.',
    );
  if (reason === 'no-rule')
    return mode.value === 'override'
      ? t(
          '放宽后的范围包含 Vue 3。声明通过了，旧代码仍需要 Vue 2。',
          'The wider range accepts Vue 3. The old code still needs Vue 2.',
        )
      : t(
          '没有选定入口，解析器没有创建规则。',
          'There is no entry to analyze, so no rules were created.',
        );
  if (reason === 'unmatched')
    return t(
      '该导入文件在重定向范围外，继续使用宿主提供的版本。',
      'This file is outside the redirect scope. It keeps the host version.',
    );
  if (name === 'element-ui')
    return t(
      "shipping-kit → rate-form → Element UI。即使是工具函数里的 require('vue')，也会沿用入口的 Vue 2 别名。",
      "shipping-kit → rate-form → Element UI. Even require('vue') in its DOM helper uses the entry’s Vue 2 alias.",
    );
  if (name === 'rate-form')
    return t(
      '报价表单继承了运费组件库的别名，无需再安装一份 Vue 2。',
      'The form inherits the shipping kit’s alias and reuses the same Vue 2 installation.',
    );
  if (name === 'label-print')
    return t(
      '显式纳入让这个工具使用已有别名。',
      'The explicit include makes this tool use the existing alias.',
    );
  return t(
    '运费组件库要求 Vue ^2.7.0。已验证的别名 vue2 满足这个范围。',
    'The shipping kit requires Vue ^2.7.0. The verified vue2 alias satisfies this range.',
  );
});
</script>

<template>
  <div class="lab">
    <div class="modes">
      <button
        v-for="([zh, en], key) in modes"
        :key="key"
        type="button"
        :aria-pressed="key === mode"
        @click="selectMode(key)"
      >
        {{ t(zh, en) }}
      </button>
    </div>
    <div class="recipe">{{ config }}</div>
    <div class="grid">
      <button
        v-for="(row, index) in routes[mode]"
        :key="row.name"
        :aria-pressed="selected === index"
        type="button"
        @click="selected = index"
      >
        <span>{{ row.name }}</span>
        <span class="stripe" :class="{ detour: row.resolved }"></span>
        <span>Vue {{ row.version }}</span>
      </button>
    </div>
    <div aria-live="polite" class="report">
      <div>{{ result.importer }}</div>
      <div>
        {{ result.request }} →
        {{ result.resolved ?? 'vue' }}
      </div>
      <strong>{{ result.reason }}</strong>
      {{ explanation }}
    </div>
    <div class="share">
      <input
        v-if="manualLink"
        ref="shareInput"
        readonly
        :value="manualLink"
        :aria-label="t('手动复制链接', 'Copy link manually')"
        @focus="shareInput?.select()"
      />
      <button type="button" aria-live="polite" @click="share">
        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
        >
          <path v-if="copied" d="M2 8l4 4 8-9" />
          <path
            v-else
            d="M5.5 6L3 8.5A3.2 3.2 0 0 0 7.5 13l2.5-2.5M10.5 10L13 7.5A3.2 3.2 0 0 0 8.5 3L6 5.5M6 10l4-4"
          />
        </svg>
        {{
          copied
            ? t('链接已复制', 'Link copied')
            : t('复制本次解析链接', 'Copy a link to this trace')
        }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.lab {
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  overflow: hidden;
  margin: 26px 0;
}
.modes {
  display: flex;
  gap: 4px;
  padding: 10px;
  flex-wrap: wrap;
}
.modes button {
  padding: 9px 12px;
  font-size: 14px;
  font-weight: 600;
  border-radius: 6px;
  line-height: 1.5;
}
.modes button[aria-pressed='true'] {
  color: white;
  background: #144462;
}
.modes button:hover:not([aria-pressed='true']),
.grid button:hover {
  background-color: var(--vp-c-bg-alt);
}
.recipe {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 14px/1.7 var(--vp-font-family-mono);
  background: #112d47;
  color: #dcf6ff;
  padding: 18px 20px;
}
.grid {
  padding: 14px 12px;
}
.grid button {
  width: 100%;
  padding: 11px 14px;
  font: 15px/1.6 var(--vp-font-family-mono);
  display: flex;
  align-items: center;
  gap: 14px;
  border-radius: 6px;
}
.grid button[aria-pressed='true'] {
  font-weight: 600;
  background: var(--vp-c-brand-soft);
  color: var(--vp-c-brand-1);
}
.stripe {
  height: 4px;
  position: relative;
  background: #319bbb;
  flex: 1;
}
.stripe.detour {
  background: var(--orange);
}
.stripe::after {
  content: '';
  background: inherit;
  width: 10px;
  height: 10px;
  position: absolute;
  right: 0;
  top: -3px;
}
.grid button[aria-pressed='true'] .stripe::after {
  animation: route 0.5s ease-out;
}
@keyframes route {
  from {
    right: calc(100% - 10px);
  }
}
.report {
  font-size: 15px;
  line-height: 1.8;
  background: var(--vp-c-bg-alt);
  padding: 18px 20px;
  overflow-wrap: anywhere;
}
.report div,
.report strong {
  font: 14px/1.8 var(--vp-font-family-mono);
  color: var(--vp-c-brand-1);
}
.report strong {
  display: inline-block;
  padding: 1px 7px;
  background: var(--vp-c-brand-soft);
  border-radius: 4px;
  margin: 10px 6px 0 0;
}
.share {
  background: var(--vp-c-bg-alt);
  display: flex;
  padding: 0 20px 6px;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.share input {
  flex: 1;
  padding: 6px;
  min-width: 160px;
  color: var(--vp-c-text-1);
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
}
.share button {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  color: var(--vp-c-brand-1);
  font-weight: 600;
  font-size: 14px;
}
.share button:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
@media (max-width: 520px) {
  .modes button {
    padding: 8px 10px;
  }
  .recipe,
  .report {
    padding: 14px;
    font-size: 13px;
  }
  .grid button {
    font-size: 13px;
    padding-inline: 8px;
  }
}
</style>
