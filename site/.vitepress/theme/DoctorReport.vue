<script setup lang="ts">
import { ref } from 'vue';
import sample from '../generated/report.json';
import { useLocale } from './locale';

type Group = {
  code: string;
  linked: boolean;
  errors: number;
  warnings: number;
  packages: Set<string>;
};

const { t } = useLocale();
const picker = ref<HTMLInputElement>();
const dragging = ref(false);
const notice = ref('');
const groups = ref<Group[]>();
let revision = 0;

function clear() {
  revision++;
  groups.value = undefined;
  notice.value = '';
}

function valid(item: (typeof sample.diagnostics)[number]) {
  return (
    item &&
    typeof item.code === 'string' &&
    /^[A-Z][A-Z_0-9]{0,99}$/.test(item.code) &&
    (item.severity === 'error' || item.severity === 'warning') &&
    typeof item.packageName === 'string'
  );
}

function show(report: typeof sample & { error?: string }) {
  clear();
  if (typeof report?.error === 'string') {
    notice.value = t(
      '命令在生成报告前失败了。请检查 JSON 顶层的 error 字段、工作目录和参数。',
      'The command failed before creating a report. Check the top-level error field, working directory and arguments.',
    );
    return;
  }
  if (
    report?.command !== 'doctor' ||
    report.schemaVersion !== 1 ||
    !Array.isArray(report.diagnostics) ||
    !report.diagnostics.every(valid)
  ) {
    notice.value = t(
      '请使用 doctor --json 生成的报告（schemaVersion 1）。',
      'Choose a doctor --json report with schemaVersion 1.',
    );
    return;
  }
  const byCode = new Map<string, Group>();
  for (const { code, severity, packageName } of report.diagnostics) {
    let group = byCode.get(code);
    if (!group) {
      group = {
        code,
        linked: Boolean(document.getElementById(code)),
        errors: 0,
        warnings: 0,
        packages: new Set(),
      };
      byCode.set(code, group);
    }
    if (severity === 'error') group.errors++;
    else group.warnings++;
    group.packages.add(packageName);
  }
  groups.value = [...byCode.values()].sort(
    (a, b) => b.errors - a.errors || b.warnings - a.warnings,
  );
}

async function read(file?: File) {
  dragging.value = false;
  if (!file) return;
  clear();
  const current = revision;
  if (file.size > 5 * 1024 * 1024) {
    notice.value = t(
      '文件超过 5 MiB。请缩小要检查的入口范围后重新生成。',
      'This file exceeds 5 MiB. Run doctor on fewer entries and try again.',
    );
    return;
  }
  try {
    const text = await file.text();
    if (current === revision) show(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    if (current === revision)
      notice.value = t(
        '无法读取 JSON。请检查文件中是否混入了构建日志。',
        'Could not read JSON. Check for build logs mixed into the file.',
      );
  }
}

function choose() {
  if (!picker.value) return;
  read(picker.value.files?.[0]);
  picker.value.value = '';
}
</script>

<template>
  <div class="report">
    <div
      class="drop"
      :class="{ dragging }"
      @dragover.prevent="dragging = true"
      @dragleave.self="dragging = false"
      @drop.prevent="read($event.dataTransfer?.files[0])"
    >
      <input ref="picker" type="file" hidden accept=".json,application/json" @change="choose" />
      <svg
        aria-hidden="true"
        width="34"
        height="34"
        viewBox="0 0 17 17"
        fill="currentColor"
        shape-rendering="crispEdges"
      >
        <path d="M1 3h6v1h2v1h7v10H1z" fill="#ff9c5d" />
        <path d="M1 3h6v1H2v10h13V6H8V5h8v10H1zM7 4h1v1H7z" />
        <path d="M5 8h7v1H5zm0 3h4v1H5z" fill="#112d47" />
      </svg>
      <strong>{{ t('把 doctor.json 拖到这里', 'Drop doctor.json here') }}</strong>
      <small>{{
        t(
          '仅在本页读取，不上传、不保存。最大 5 MiB。',
          'Read locally in this tab. Never uploaded or saved. Up to 5 MiB.',
        )
      }}</small>
      <div class="buttons">
        <button type="button" class="key" @click="picker?.click()">
          {{ t('选择文件', 'Choose file') }}
        </button>
        <button type="button" @click="show(sample)">{{ t('试用示例报告', 'Try a sample') }}</button>
      </div>
    </div>
    <div aria-live="polite">
      <div v-if="notice || groups" class="outcome">
        <strong v-if="notice" class="error">{{ notice }}</strong>
        <strong v-else-if="!groups?.length" class="ok">{{
          t('这份报告没有诊断项。', 'This report contains no diagnostics.')
        }}</strong>
        <strong v-else>{{ t('诊断码', 'Diagnostic codes') }} · {{ groups.length }}</strong>
        <button type="button" @click="clear">{{ t('清除', 'Clear') }}</button>
      </div>
      <div v-for="group in groups?.slice(0, 100)" :key="group.code" class="finding">
        <a v-if="group.linked" :href="'#' + group.code">{{ group.code }} ↓</a>
        <span v-else>{{ group.code }}</span>
        <div>
          <span v-if="group.errors" class="error"
            >{{ t('错误', 'Errors') }} × {{ group.errors }}</span
          >
          <span v-if="group.warnings">{{ t('警告', 'Warnings') }} × {{ group.warnings }}</span>
          <span
            >{{ [...group.packages].slice(0, 5).join(', ')
            }}{{ group.packages.size > 5 ? ' …' : '' }}</span
          >
        </div>
      </div>
      <small v-if="groups && groups.length > 100">{{
        t('仅显示前 100 个诊断码。', 'Showing the first 100 codes.')
      }}</small>
    </div>
  </div>
</template>

<style scoped>
.report {
  margin: 24px 0;
}
.drop {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 22px 14px;
  text-align: center;
  border: 2px dashed var(--vp-c-divider);
  background: var(--vp-c-bg-alt);
  border-radius: 10px;
  transition: border-color 0.15s;
}
.drop.dragging {
  border-color: var(--vp-c-brand-1);
}
.dragging > * {
  pointer-events: none;
}
small,
.finding div {
  font-size: 14px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.buttons,
.outcome,
.finding div {
  display: flex;
  align-items: center;
  gap: 6px 16px;
  flex-wrap: wrap;
}
.buttons {
  justify-content: center;
  margin: 8px 0 2px;
}
button {
  min-height: 44px;
  font-size: 15px;
  font-weight: 600;
}
button:not(.key) {
  color: var(--vp-c-brand-1);
}
button:not(.key):hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
.outcome {
  margin-top: 14px;
  justify-content: space-between;
  flex-wrap: nowrap;
}
.outcome button {
  flex: none;
}
.finding {
  padding: 12px 0;
  border-top: 1px solid var(--vp-c-divider);
  overflow-wrap: anywhere;
}
.finding > a,
.finding > span {
  font: 600 14px/1.65 var(--vp-font-family-mono);
}
.finding div {
  margin-top: 6px;
}
.error {
  color: var(--bad);
}
.ok {
  color: var(--good);
}
</style>
