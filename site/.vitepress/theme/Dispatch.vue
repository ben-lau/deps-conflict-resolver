<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { withBase } from 'vitepress';
import routes from '../generated/routes.json';
import { useLocale } from './locale';

defineEmits<{ exit: [] }>();
const { t, link } = useLocale();
const mode = ref<'native' | 'scoped' | 'play' | 'finish'>('native');
const playing = computed(() => mode.value === 'play');
const game = computed(() => playing.value || mode.value === 'finish');
const paused = ref(false);
const deck = ref<number[]>([]);
const round = ref(0);
const score = ref(0);
const progress = ref(0);
const chosen = ref<number>();
const request = computed(() => routes.scoped[deck.value[round.value] ?? 0]);
const upper = computed(() => request.value.resolved === null);
const right = computed(() => chosen.value === (upper.value ? 3 : 2));
const incoming = computed(() => chosen.value === undefined);
const feedback = computed(() => (incoming.value ? '' : right.value ? 'correct' : 'incorrect'));
const host = routes.scoped.find((row) => row.name === 'element-plus')!;
const legacy = routes.scoped.find((row) => row.name === 'element-ui')!;
const history = ref<boolean[]>([]);
// Follow the two segments in the track's 240 × 92 coordinate system.
const coach = computed(() => {
  const x = 20 + progress.value * (152 - 20);
  const turn = Math.max(0, Math.min(1, (x - 152) / (180 - 152)));
  return {
    left: (x / 240) * 100 + '%',
    top: 50 + turn * (chosen.value === 3 ? -25 : 25) + '%',
  };
});
const reduced = ref(false);
let frame = 0;
let last = 0;
let feedbackTime = 0;

function start() {
  history.value = [];
  // Every importer appears at least once. Repeat both UI libraries.
  deck.value = routes.scoped.map((_, index) => index);
  deck.value.push(routes.scoped.indexOf(host), routes.scoped.indexOf(legacy));
  for (let i = deck.value.length - 1; i > 0; i--) {
    const other = Math.floor(Math.random() * (i + 1));
    [deck.value[i], deck.value[other]] = [deck.value[other], deck.value[i]];
  }
  round.value = score.value = progress.value = 0;
  chosen.value = undefined;
  mode.value = 'play';
  paused.value = false;
  last = performance.now();
  frame = requestAnimationFrame(tick);
}
function route(version: number) {
  if (!playing.value || paused.value || !incoming.value) return;
  chosen.value = version;
  if (right.value) score.value++;
  history.value.push(right.value);
  feedbackTime = 0;
}
function tick(now: number) {
  const dt = Math.min(100, now - last);
  last = now;
  if (!playing.value) return;
  if (!paused.value) {
    if (incoming.value && !reduced.value) {
      progress.value = Math.min(1, progress.value + dt / (6000 - round.value * 470));
      if (progress.value === 1) route(0);
    } else if (!incoming.value) {
      feedbackTime += dt;
      if (chosen.value)
        progress.value = reduced.value ? 1.5 : Math.min(1.5, progress.value + dt / 320);
      if (feedbackTime > (right.value ? 1500 : 2150)) {
        if (round.value === deck.value.length - 1) {
          mode.value = 'finish';
          return;
        }
        round.value++;
        chosen.value = undefined;
        progress.value = 0;
      }
    }
  }
  frame = requestAnimationFrame(tick);
}
function onKey(e: KeyboardEvent) {
  if (!playing.value || e.repeat || e.altKey || e.metaKey || e.ctrlKey) return;
  if (e.key === 'ArrowUp' || e.key === '3') {
    e.preventDefault();
    route(3);
  }
  if (e.key === 'ArrowDown' || e.key === '2') {
    e.preventDefault();
    route(2);
  }
  if (e.key.toLowerCase() === 'p') paused.value = !paused.value;
}
function onHide() {
  if (document.hidden && playing.value) paused.value = true;
}
onMounted(() => {
  reduced.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onHide);
});
onUnmounted(() => {
  cancelAnimationFrame(frame);
  window.removeEventListener('keydown', onKey);
  document.removeEventListener('visibilitychange', onHide);
});
</script>

<template>
  <div class="machine">
    <div class="bar">
      <img :src="withBase('/train.svg')" alt="" width="28" height="28" />
      <h2 id="demo-title">
        {{
          game
            ? t('手动调度', 'Manual dispatch')
            : t('新订单页，旧运费组件', 'New orders, legacy shipping')
        }}
      </h2>
      <button class="close" type="button" @click="$emit('exit')" :aria-label="t('关闭', 'Close')">
        ×
      </button>
    </div>
    <template v-if="!game">
      <p>
        {{
          t(
            '订单后台用 Vue 3 和 Element Plus。旧运费组件库里的报价表单仍依赖 Vue 2 和 Element UI。两边都要导入 vue。',
            'The order page uses Vue 3 and Element Plus. A form inside its shipping kit still needs Vue 2 and Element UI.',
          )
        }}
      </p>
      <div class="console">
        <code>import 'vue'</code>
        <div class="lines">
          <div class="sources">
            <span>Element Plus</span>
            <span>Element UI</span>
          </div>
          <svg viewBox="0 0 170 92" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 23H170M0 69H170" stroke="#416383" stroke-width="5" />
            <path d="M0 23H170" stroke="#6ae1fa" stroke-width="4" />
            <path
              :key="mode"
              :d="mode === 'native' ? 'M0 69 H47 L108 23 H170' : 'M0 69 H170'"
              :stroke="mode === 'native' ? '#ff8b6b' : '#ffd279'"
              stroke-width="4"
              fill="none"
              class="trace"
            />
          </svg>
          <div class="destinations">
            <span>Vue {{ host.version }}</span
            ><span :class="{ dim: mode === 'native' }">Vue {{ legacy.version }}</span>
          </div>
        </div>
      </div>
      <p class="status" aria-live="polite" :class="{ success: mode === 'scoped' }">
        {{
          mode === 'native'
            ? t(
                '冲突 · Element UI 也拿到了 Vue 3，旧表单无法运行。',
                'Conflict · Element UI also gets Vue 3. The old form cannot run.',
              )
            : t(
                '已分流 · 只给运费组件库及其子依赖使用 vue2，订单页继续使用 Vue 3。',
                'Resolved · The shipping widget and its dependencies use vue2. The order page keeps Vue 3.',
              )
        }}
      </p>
      <div class="controls">
        <button
          type="button"
          class="key primary"
          @click="mode = mode === 'native' ? 'scoped' : 'native'"
        >
          {{
            mode === 'native' ? t('接入解析器', 'Enable resolver') : t('还原冲突', 'Reset conflict')
          }}
        </button>
        <button v-if="mode === 'scoped'" class="key" type="button" @click="start">
          {{ t('手动调度', 'Play dispatcher') }}
        </button>
      </div>
    </template>
    <template v-else-if="playing">
      <div class="score">
        <strong>{{ round + 1 }} / {{ deck.length }}</strong>
        <span>{{ t('正确', 'Correct') }} {{ score }}</span>
        <button type="button" @click="paused = !paused">
          {{ paused ? t('继续', 'Resume') : t('暂停', 'Pause') }} (P)
        </button>
      </div>
      <div class="meters" aria-hidden="true">
        <span
          v-for="(_, i) in deck"
          :key="i"
          :class="history[i] === undefined ? { current: i === round } : history[i] ? 'hit' : 'miss'"
        ></span>
      </div>
      <div class="console" :class="feedback">
        <code>{{ request.name }} → vue</code>
        <div class="lines track">
          <div class="rails">
            <svg viewBox="0 0 240 92" preserveAspectRatio="none" aria-hidden="true">
              <path
                d="M0 46H152L180 23H240M152 46L180 69H240"
                stroke="#83a9c6"
                stroke-width="5"
                fill="none"
              />
              <path
                d="M0 46H152L180 23H240M152 46L180 69H240"
                stroke="#132943"
                stroke-width="3"
                stroke-dasharray="4 4"
                fill="none"
              />
              <path
                v-if="!incoming"
                :d="
                  chosen === 3
                    ? 'M0 46H152L180 23H240'
                    : chosen === 2
                      ? 'M0 46H152L180 69H240'
                      : 'M0 46H152'
                "
                stroke="currentColor"
                stroke-width="5"
                fill="none"
              />
            </svg>
            <img :src="withBase('/train.svg')" width="32" height="32" alt="" :style="coach" />
          </div>
          <div class="destinations"><span>Vue 3</span><span>Vue 2</span></div>
        </div>
      </div>
      <p aria-live="polite" aria-atomic="true" class="hint" :class="paused ? '' : feedback">
        <template v-if="paused">{{ t('已暂停', 'Paused') }}</template>
        <template v-else-if="incoming">{{
          upper
            ? t(
                '订单页、Element Plus 和独立打印工具走宿主版本。',
                'The order page, Element Plus and label printer use the host version.',
              )
            : t(
                '运费组件库、报价表单和 Element UI 走旧版本。',
                'The shipping kit, rate form and Element UI need the older version.',
              )
        }}</template>
        <template v-else>
          <strong
            ><svg
              width="23"
              height="23"
              viewBox="0 0 24 24"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              stroke-width="3.5"
            >
              <path :d="right ? 'M3 12l6 6L21 5' : 'M5 5l14 14M5 19 19 5'" /></svg
            >{{
              right
                ? t('正确 +1', 'Correct +1')
                : chosen === 0
                  ? t('超时', 'Too late')
                  : t('错误', 'Incorrect')
            }}</strong
          >
          <span
            >{{ right ? request.name + ' → ' : t('应选 ', 'Use ') }}Vue {{ request.version }}</span
          >
        </template>
      </p>
      <div class="controls">
        <button
          type="button"
          class="key"
          :class="chosen === 3 ? feedback : ''"
          :aria-disabled="paused || !incoming"
          @click="route(3)"
        >
          ↑ Vue 3
        </button>
        <button
          type="button"
          class="key primary"
          :class="chosen === 2 ? feedback : ''"
          :aria-disabled="paused || !incoming"
          @click="route(2)"
        >
          ↓ Vue 2
        </button>
      </div>
      <small
        >{{ t('点击轨道按钮，或按 ↑ / ↓ 选择版本。', 'Tap a track or press ↑ / ↓.') }}
        {{ reduced ? '' : t('在列车抵达岔道前完成选择。', 'Decide before the fork.') }}</small
      >
    </template>
    <template v-else>
      <div class="result">{{ score }} / {{ deck.length }}</div>
      <p>
        {{
          t(
            '解析器按导入方的实际路径自动完成这些选择。你可以在实验室逐条查看命中的规则。',
            'The resolver makes these choices using physical importer paths. Inspect each rule in the lab.',
          )
        }}
      </p>
      <div class="controls">
        <button type="button" class="key primary" @click="start">
          {{ t('再来一轮', 'Play again') }}
        </button>
        <button type="button" class="key" @click="mode = 'native'">
          {{ t('返回演示', 'Back to demo') }}
        </button>
      </div>
    </template>
    <a v-if="!playing" class="more" :href="link('embedding')" @click="$emit('exit')"
      >{{ t('在订单页试算运费', 'Try the live order page') }} →</a
    >
    <a v-if="!playing" class="more" :href="link('lab')" @click="$emit('exit')"
      >{{ t('查看解析路径和配置', 'Inspect paths and configuration') }} →</a
    >
  </div>
</template>

<style scoped>
.machine {
  background: var(--vp-c-bg);
  padding: 24px 32px 28px;
  border: 3px solid var(--ink);
  border-radius: 16px;
  box-shadow: inset 0 -6px #778f9e44;
}
.bar,
.score,
.controls {
  display: flex;
  align-items: center;
  gap: 12px;
}
.bar h2 {
  font-size: 22px;
  letter-spacing: -0.03em;
  font-weight: 700;
  line-height: 1.25;
}
.close,
.score button {
  margin-left: auto;
  height: 44px;
}
.close {
  width: 44px;
  font-size: 32px;
  margin-right: -8px;
}
.score {
  font-size: 15px;
  margin: 6px 0;
}
.meters {
  display: flex;
  gap: 5px;
  margin-bottom: 16px;
}
.meters span {
  flex: 1;
  height: 7px;
  background: var(--vp-c-divider);
  border-radius: 2px;
}
.meters .current {
  background: var(--orange);
}
.meters .hit {
  background: #0aac67;
}
.meters .miss {
  background: #f44348;
}
.console.correct {
  background: #093c31;
  border-color: #19cf82;
  color: #61ffad;
}
.console.incorrect {
  background: #4c1724;
  border-color: #ff525b;
  color: #ff6c72;
}
.score button,
.more {
  font-weight: 600;
  color: var(--vp-c-brand-1);
}
.close:hover,
.score button:hover,
.more:hover {
  color: var(--vp-c-brand-2);
}
p {
  font-size: 16px;
  line-height: 1.7;
  margin: 14px 0 20px;
}
.console {
  color: white;
  background: #102c48;
  border: 4px solid #203d58;
  box-shadow: inset 0 4px #061c33;
  border-radius: 10px;
  padding: 20px;
}
.console code {
  font: 15px var(--vp-font-family-mono);
  display: block;
  text-align: center;
  color: #cef6e8;
}
.lines {
  margin-top: 18px;
  display: flex;
  align-items: center;
  position: relative;
  gap: 8px;
  height: 100px;
}
.lines svg {
  flex: 1;
  min-width: 0;
  height: 100%;
}
.trace {
  animation: dispatch 0.5s ease-in-out;
}
@keyframes dispatch {
  from {
    stroke-dasharray: 0 300;
  }
  to {
    stroke-dasharray: 300 0;
  }
}
.sources,
.destinations {
  display: grid;
  grid-template-rows: 1fr 1fr;
  height: 100%;
  align-items: center;
  font-weight: 600;
  font-size: 16px;
}
.destinations {
  font: 15px var(--vp-font-family-mono);
  color: #6ae1fa;
}
.destinations span + span {
  color: #ffd279;
}
.destinations .dim {
  opacity: 0.55;
}
.status {
  color: var(--bad);
  font-size: 15px;
}
.status.success {
  color: var(--good);
}
.controls {
  gap: 14px;
  justify-content: center;
  margin: 22px 0 8px;
}
.controls .key {
  min-width: 128px;
}
.more,
small {
  display: block;
  margin: 24px 0 0;
  text-align: center;
  font-size: 14px;
  line-height: 1.55;
}
.more + .more {
  margin-top: 10px;
}
.key[aria-disabled='true'] {
  pointer-events: none;
}
.key.correct {
  background: #68f4ae;
}
.key.incorrect {
  background: #ff8781;
}
.track {
  height: 134px;
}
.rails {
  flex: 1;
  min-width: 0;
  height: 100%;
  position: relative;
}
.rails svg {
  width: 100%;
}
.track img {
  position: absolute;
  transform: translate(-50%, -50%);
}
.hint {
  text-align: center;
  margin: 14px 0 18px;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-content: center;
  align-items: center;
  gap: 4px 16px;
  padding: 10px 12px;
  border-radius: 8px;
  min-height: 76px;
  line-height: 1.5;
  font-size: 15px;
  background: var(--vp-c-bg-alt);
}
.hint.correct,
.hint.incorrect {
  color: white;
  animation: stamp 0.22s ease-out;
}
.hint.correct {
  background: #047543;
}
.hint.incorrect {
  background: #c01f38;
}
.hint strong {
  font-size: 20px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.hint span {
  font: 14px/1.5 var(--vp-font-family-mono);
}
@keyframes stamp {
  from {
    transform: scale(0.955);
  }
}
.result {
  text-align: center;
  font-size: 52px;
  font-weight: 700;
  line-height: 1.2;
  padding: 28px;
  background: var(--vp-c-bg-alt);
  margin: 18px 0;
  border-radius: 8px;
}
@media (max-width: 570px) {
  .machine {
    padding: 14px 16px 24px;
  }
  .bar {
    gap: 8px;
  }
  .bar h2 {
    font-size: 18px;
  }
  .controls .key {
    min-width: 0;
    padding: 10px 14px;
    font-size: 15px;
  }
  .console {
    padding: 14px 10px;
  }
  .console code {
    font-size: 13px;
  }
  .more {
    margin-top: 16px;
  }
  .status {
    min-height: 3.4em;
  }
  .hint {
    min-height: 86px;
  }
  .track {
    height: 100px;
  }
  .destinations {
    font-size: 12px;
  }
  .sources {
    font-size: 13px;
  }
  .lines {
    gap: 5px;
  }
  .bar h2 {
    flex: 1;
  }
  .close {
    flex-shrink: 0;
  }
}
@media (max-width: 360px) {
  .machine {
    padding-bottom: 16px;
  }
  p {
    font-size: 15px;
    line-height: 1.55;
  }
  .controls {
    gap: 10px;
  }
  .controls .key {
    font-size: 14px;
    padding: 8px 10px;
  }
  .console {
    padding-inline: 6px;
  }
  .sources,
  .destinations {
    font-size: 11px;
  }
  .hint span {
    font-size: 12px;
  }
}
</style>
