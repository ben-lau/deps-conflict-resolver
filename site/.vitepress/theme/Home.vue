<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { withBase } from 'vitepress';
import Coast from './Coast.vue';
import Dispatch from './Dispatch.vue';
import { useLocale } from './locale';

const { t, link, version } = useLocale();
const panel = ref<HTMLDialogElement>();
const command = 'pnpm add -D deps-conflict-resolver';
const copied = ref(false);
const manual = ref(false);
const commandText = ref<HTMLElement>();
const playing = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(command);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {
    if (commandText.value) window.getSelection()?.selectAllChildren(commandText.value);
    manual.value = true;
  }
}
async function run() {
  playing.value = true;
  await nextTick();
  panel.value?.showModal();
}
const links = [
  [
    'intro',
    '适用场景',
    'When to use it',
    '微前端、组件迁移和全局别名怎么选',
    'Compare micro-frontends, migrations and global aliases',
  ],
  [
    'lab',
    '解析实验室',
    'Resolution lab',
    '切换导入文件，查看真实解析结果',
    'Inspect the resolution of each import',
  ],
  [
    'embedding',
    '跨版本嵌入',
    'Live embedding',
    '在新版订单页里试用旧版运费组件',
    'Try a legacy shipping widget in a modern order page',
  ],
  [
    'workflow',
    '离线构建与 CI',
    'Offline builds & CI',
    '准备别名后，在 CI 里禁止插件联网安装',
    'Prepare aliases once, then build offline',
  ],
  [
    'diagnostics',
    '诊断与排错',
    'Diagnostics',
    '在浏览器里读取报告，按诊断码找到修复方法',
    'Open a local doctor report and find fixes by code',
  ],
  [
    'benchmarks',
    '性能实测',
    'Benchmarks',
    '对照不同安装布局的准备耗时',
    'Compare preparation times across installation layouts',
  ],
];
</script>

<template>
  <main>
    <section class="arrival">
      <Coast />
      <div class="welcome">
        <a :href="link('releases')" class="release">
          <span class="light"></span>
          v{{ version }}
          <span>{{ t('更新日志', 'Release notes') }}</span>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="m4 2 4 4-4 4" stroke="currentColor" stroke-width="1.6" />
          </svg>
        </a>
        <h1>{{ t('让多版本依赖共存', 'Multiple versions, one build') }}</h1>
        <p class="summary">
          {{
            t(
              '在同一个 Vite 或 Webpack 项目里，按导入来源解决 peer 依赖冲突。',
              'Resolve peer dependency conflicts by importer in Vite and Webpack.',
            )
          }}
          <br />{{
            t(
              '旧组件用兼容版本，主应用照常升级。',
              'Upgrade the host and keep older components working.',
            )
          }}
        </p>
        <div class="actions">
          <a class="key primary" :href="link('start')"
            >{{ t('快速开始', 'Get started') }}
            <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
              <path
                d="M9 2h2v2H9zM11 4h2v2h-2zM13 6h2v2h-2zM1 8h16v2H1zM13 10h2v2h-2zM11 12h2v2h-2zM9 14h2v2H9z"
              />
            </svg>
          </a>
          <button type="button" class="key" @click="run" aria-haspopup="dialog">
            <svg
              width="24"
              height="20"
              viewBox="0 0 24 20"
              shape-rendering="crispEdges"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M4 3h16v2h2v4h2v8h-2v2h-4v-2h-2v-2H8v2H6v2H2v-2H0V9h2V5h2z" />
              <path fill="#fffdfa" d="M4 5h16v5h2v7h-3v-2h-2v-2H7v2H5v2H2v-7h2z" />
              <path d="M6 6h2v2h2v2H8v2H6v-2H4V8h2z" />
              <path fill="#fa6337" d="M17 7h2v2h-2zM14 10h2v2h-2z" />
            </svg>
            {{ t('交互演示', 'Try demo') }}
          </button>
        </div>
        <button
          class="install"
          type="button"
          @click="copy"
          :aria-label="t('复制安装命令', 'Copy install command')"
        >
          <span aria-hidden="true">$</span> <code ref="commandText">{{ command }}</code>
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            aria-hidden="true"
          >
            <path v-if="copied" d="M1 8l5 5 9-10" />
            <path v-else d="M6 6h8v8H6zM3 11H2V2h9v1" />
          </svg>
          <span class="copy-tip" role="status">{{
            copied ? t('已复制', 'Copied') : manual ? t('请手动复制', 'Copy manually') : ''
          }}</span>
        </button>
      </div>
    </section>
    <section class="directory">
      <div class="intro">
        <img :src="withBase('/train.svg')" alt="" width="44" height="44" />
        <h2>{{ t('文档导航', 'Documentation') }}</h2>
        <p>
          {{
            t(
              '从一次冲突出发，了解如何选定入口、验证解析结果，再把配置带到 CI。',
              'Identify a conflicting package, check where its imports go and take the configuration to CI.',
            )
          }}
        </p>
        <a class="text-link" :href="link('start')"
          >{{ t('阅读接入指南', 'Read the quick start') }} →</a
        >
      </div>
      <div class="stops">
        <a v-for="[slug, zh, en, cnDesc, enDesc] in links" :key="slug" :href="link(slug)">
          <strong>{{ t(zh, en) }}</strong>
          <span>{{ t(cnDesc, enDesc) }}</span>
          <svg
            width="18"
            height="18"
            viewBox="0 0 18 18"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
            aria-hidden="true"
          >
            <path d="M2 9h14m-6-6 6 6-6 6" />
          </svg>
        </a>
      </div>
    </section>
    <dialog
      ref="panel"
      @close="playing = false"
      @click.self="panel?.close()"
      aria-labelledby="demo-title"
    >
      <Dispatch v-if="playing" @exit="panel?.close()" />
    </dialog>
  </main>
  <footer class="home-footer">
    <span>deps-conflict-resolver</span>
    <a href="https://www.npmjs.com/package/deps-conflict-resolver">npm</a>
    <a href="https://github.com/ben-lau/deps-conflict-resolver">GitHub</a>
    <a href="https://github.com/ben-lau/deps-conflict-resolver/blob/main/LICENSE">MIT License</a>
  </footer>
</template>

<style scoped>
.arrival {
  position: relative;
  isolation: isolate;
  min-height: max(100svh, 680px);
  color: #102c4b;
}
.welcome {
  position: relative;
  margin: auto;
  width: fit-content;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: clamp(125px, 19svh, 245px) 20px 0;
  text-align: center;
  animation: morning 0.6s ease-out;
}
@keyframes morning {
  from {
    opacity: 0.25;
    transform: translateY(-9px);
  }
}
.release {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 9px;
  background: #ffffff85;
  border: 1px solid #37638442;
  border-radius: 6px;
  box-shadow: 0 2px #38688521;
  padding: 6px 11px;
  font: 600 14px/1.3 var(--vp-font-family-base);
  transition: background-color 0.2s;
}
.release::after {
  content: '';
  position: absolute;
  inset: -6px 0;
}
.release:hover {
  background: white;
}
.release span:nth-child(2) {
  border-left: 1px solid #3a709648;
  padding-left: 10px;
  font-size: 13px;
}
.light {
  width: 9px;
  height: 9px;
  background: #16b77b;
  box-shadow: inset 0 -2px #047854;
  clip-path: polygon(
    25% 0,
    75% 0,
    75% 20%,
    100% 20%,
    100% 80%,
    75% 80%,
    75% 100%,
    25% 100%,
    25% 80%,
    0 80%,
    0 20%,
    25% 20%
  );
}
.welcome h1 {
  margin: clamp(20px, 3svh, 34px) 0 0;
  font-size: clamp(52px, 5.55vw, 94px);
  font-weight: 800;
  line-height: 1.18;
  letter-spacing: -0.04em;
  text-shadow: 0 4px #ffffff7a;
  text-wrap: balance;
}
:lang(en).welcome h1 {
  font-size: clamp(46px, 5vw, 84px);
  letter-spacing: -0.058em;
}
.summary {
  margin-top: clamp(18px, 2.7svh, 32px);
  font-size: clamp(17px, 1.38vw, 22px);
  letter-spacing: 0.01em;
  line-height: 1.78;
  font-weight: 500;
}
.actions {
  display: flex;
  gap: 18px;
  margin-top: clamp(24px, 4.3svh, 48px);
}
.actions .key {
  min-width: 156px;
  min-height: 52px;
  font-size: 17px;
}
.install {
  position: relative;
  margin-top: clamp(24px, 3.4svh, 40px);
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  line-height: 1.2;
  font-size: 15px;
  letter-spacing: -0.02em;
  color: #204965;
}
.install span:first-child {
  opacity: 0.75;
}
.install svg {
  margin-left: 5px;
  transition: transform 0.2s;
}
.install:hover svg {
  transform: translate(2px, -2px);
}
.install code {
  font-family: var(--vp-font-family-mono);
  user-select: all;
}
.copy-tip {
  position: absolute;
  top: 100%;
  font-size: 13px;
}
.dark .arrival {
  color: #eff8ff;
}
.dark .release {
  background: #062150c7;
  border-color: #98d4ff75;
}
.dark .release:hover {
  background: #164876;
}
.dark .welcome h1 {
  text-shadow: 0 4px #0a4774;
}
.dark .summary,
.dark .install {
  color: #cee8ff;
}
.directory,
.home-footer {
  max-width: 1280px;
  width: calc(100% - clamp(48px, 11.12vw, 160px));
  margin-inline: auto;
}
.directory {
  display: grid;
  grid-template-columns: 1fr 1.15fr;
  gap: 8%;
  align-items: start;
  padding: 114px 0;
}
.intro h2 {
  font-size: 38px;
  font-weight: 700;
  line-height: 1.3;
  margin: 24px 0 16px;
  letter-spacing: -0.035em;
}
.intro p {
  font-size: 17px;
  line-height: 1.8;
  color: var(--vp-c-text-2);
  max-width: 20em;
}
.text-link {
  display: inline-block;
  font-weight: 600;
  color: var(--vp-c-brand-1);
  margin-top: 24px;
  padding: 10px 0;
}
.text-link:hover,
.home-footer a:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
.stops a {
  display: grid;
  grid-template-columns: 1fr 24px;
  row-gap: 5px;
  padding: 20px 0;
  border-bottom: 1px solid var(--vp-c-divider);
  transition: color 0.18s;
}
.stops a:first-child {
  border-top: 1px solid var(--vp-c-divider);
}
.stops strong {
  font-size: 20px;
}
.stops span {
  color: var(--vp-c-text-2);
  font-size: 15px;
  line-height: 1.5;
}
.stops svg {
  grid-column: 2;
  grid-row: 1/3;
  align-self: center;
  transition: transform 0.2s;
}
.stops a:hover {
  color: var(--vp-c-brand-1);
}
.stops a:hover svg {
  transform: translateX(5px);
}
.home-footer {
  display: flex;
  gap: 24px;
  align-items: center;
  font-size: 14px;
  font-weight: 600;
  padding: 28px 0;
  border-top: 1px solid var(--vp-c-divider);
}
.home-footer span {
  margin-right: auto;
}
dialog {
  position: fixed;
  inset: 0;
  margin: auto;
  background: transparent;
  padding: 0;
  border: 0;
  border-radius: 16px;
  max-height: 94svh;
  width: min(610px, 94vw);
  max-width: 100%;
  color: inherit;
  overscroll-behavior: contain;
}
dialog[open] {
  animation: morning 0.22s ease-out;
}
dialog::backdrop {
  background: #031c3a82;
  backdrop-filter: blur(5px);
}
@media (max-height: 780px) and (min-width: 761px) {
  .welcome {
    padding-top: 112px;
  }
  .welcome h1 {
    font-size: clamp(50px, 5.2vw, 72px);
  }
  .actions {
    margin-top: 26px;
  }
  .install {
    margin-top: 21px;
  }
}
@media (max-width: 760px) {
  .arrival {
    min-height: max(100svh, 700px);
  }
  .welcome {
    padding: clamp(105px, 15svh, 180px) 18px 0;
  }
  .welcome h1 {
    font-size: clamp(33px, 10vw, 60px);
    margin-top: 22px;
  }
  :lang(en).welcome h1 {
    font-size: clamp(36px, 9.4vw, 55px);
    line-height: 1.05;
  }
  .summary {
    font-size: 16px;
    line-height: 1.68;
    max-width: 28em;
    margin-top: 20px;
    text-wrap: balance;
  }
  .actions {
    gap: 12px;
    margin-top: 28px;
  }
  .actions .key {
    font-size: 16px;
    min-width: 134px;
    min-height: 46px;
    padding-inline: 14px;
  }
  .install {
    font-size: clamp(12px, 3.5vw, 15px);
    gap: 6px;
    margin-top: 21px;
  }
  .directory,
  .home-footer {
    width: calc(100% - 48px);
  }
  .directory {
    display: flex;
    flex-direction: column;
    gap: 36px;
    padding: 64px 0;
  }
  .stops {
    width: 100%;
  }
  .intro h2 {
    font-size: 30px;
  }
  .home-footer {
    flex-wrap: wrap;
    gap: 16px;
  }
  .home-footer span {
    width: 100%;
  }
  .home-footer a {
    padding: 10px 0;
  }
}
@media (max-width: 380px) {
  .summary {
    font-size: 15px;
  }
  .welcome {
    padding-top: 94px;
  }
  .actions .key {
    gap: 8px;
    min-width: 126px;
    padding-inline: 10px;
    font-size: 14px;
    white-space: nowrap;
  }
  .actions {
    margin-top: 20px;
  }
  .install {
    margin-top: 15px;
  }
}
</style>
