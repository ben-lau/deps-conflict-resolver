<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useLocale } from './locale';

const { t } = useLocale();
const paused = ref(false);
const phase = ref<'arriving' | 'waiting' | 'ready' | 'leaving'>('arriving');
const override = ref<'auto' | 'hold' | 'go'>('auto');
const blue = ref(false);
const reduced = ref(false);
const green = computed(
  () => phase.value === 'leaving' || phase.value === 'ready' || override.value === 'go',
);
const passing = computed(() => phase.value === 'leaving');
const action = computed(() => {
  if (passing.value) return t('通过中', 'Passing');
  if (green.value) return t('停车', 'Stop');
  return t('放行', 'Go');
});
let preference: MediaQueryList;
function updateMotion() {
  reduced.value = preference.matches;
  phase.value = reduced.value ? 'waiting' : 'arriving';
  paused.value = false;
  override.value = 'auto';
}

onMounted(() => {
  preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  updateMotion();
  preference.addEventListener('change', updateMotion);
});
onUnmounted(() => preference.removeEventListener('change', updateMotion));

function toggleSignal() {
  if (passing.value) return;
  paused.value = false;
  if (reduced.value) {
    if (!green.value) blue.value = !blue.value;
    override.value = green.value ? 'hold' : 'go';
    return;
  }
  override.value = green.value ? 'hold' : 'go';
  if (phase.value !== 'arriving') phase.value = override.value === 'go' ? 'ready' : 'waiting';
}
// All transitions run on the same CSS animation clock, including the signal timer.
function trainArrivedOrDeparted() {
  if (reduced.value) return;
  if (phase.value === 'arriving') {
    phase.value = override.value === 'go' ? 'ready' : 'waiting';
  } else if (passing.value) {
    blue.value = !blue.value;
    override.value = 'auto';
    phase.value = 'arriving';
  }
}
function advanceSignal() {
  if (reduced.value || override.value === 'hold') return;
  if (phase.value === 'waiting') phase.value = 'ready';
  else if (phase.value === 'ready') phase.value = 'leaving';
}
</script>

<template>
  <div class="coast" :class="[{ paused, green }, phase, override]">
    <div class="seascape"></div>
    <svg
      v-for="i in 4"
      :key="i"
      class="gull"
      :class="'gull-' + i"
      aria-hidden="true"
      viewBox="0 0 18 7"
      shape-rendering="crispEdges"
    >
      <path
        fill="currentColor"
        d="M0 0h5v1h2v1h2v1h1V2h1V1h2V0h5v1h-3v1h-2v1h-2v2H8V4H7V3H6V2H4V1H0z"
      />
      <path fill="#fff" d="M0 0h4v1H0zM13 0h5v1h-5z" />
    </svg>
    <div class="crossing">
      <svg
        class="bridge"
        aria-hidden="true"
        height="100%"
        width="100%"
        shape-rendering="crispEdges"
      >
        <defs>
          <pattern id="waves" width="204" height="52" patternUnits="userSpaceOnUse">
            <path
              fill="#0e385a"
              opacity=".2"
              d="M0 14h59v3H0zM81 19h115v4H81zM0 34h92v5H0zM110 30h55v3h-55zM20 46h60v3H20z"
            />
            <path
              fill="#afffeb"
              opacity=".6"
              d="M12 27h17v2H12zM108 42h51v3h-51zM90 35h23v2H90zM168 29h22v3h-22z"
            />
          </pattern>
          <pattern id="pier" width="270" height="240" patternUnits="userSpaceOnUse">
            <path fill="#17384a" d="M34 0h76v45h-6v9h-7v186H47V54h-7v-9h-6z" />
            <path fill="#4e7381" d="M51 49h30v191H51zM83 49h9v191h-9z" />
            <path fill="#95a7a2" d="M51 59h6v181h-6zM44 42h44v7H44z" />
            <path fill="#2c505e" d="M57 53h36v7H57zM59 75h20v4H59zM51 102h31v4H51zM64 82h9v3h-9z" />
          </pattern>
          <pattern id="rail" width="80" height="42" patternUnits="userSpaceOnUse">
            <path
              fill="#122d43"
              d="M0 0h80v4H0zM0 8h80v6H0zM0 31h80v9H0zM1 4h12v4H1zM21 4h12v4H21zM41 4h12v4H41zM61 4h12v4H61z"
            />
            <path fill="#adb6aa" d="M0 1h80v1H0zM0 8h80v2H0z" />
            <path
              fill="#16394d"
              d="M0 14h8l12 14 14-14h12l14 14 12-14h8L63 32h-6L40 16 23 32h-6z"
            />
            <path
              fill="#759394"
              d="M4 14h4l12 13-2 2zM44 14h4l12 13-2 2zM0 31h80v3H0zM0 14h80v1H0z"
            />
            <path fill="#426675" d="M0 14h4v20H0zM39 14h4v20h-4zM0 34h80v3H0z" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#waves)" />
        <g class="steel">
          <rect width="100%" height="100%" fill="url(#pier)" />
          <rect width="100%" height="42" fill="url(#rail)" />
        </g>
      </svg>

      <button
        class="train"
        :class="{ blue }"
        type="button"
        @animationend.self="trainArrivedOrDeparted"
        @click="toggleSignal"
        :disabled="passing"
        :aria-label="action"
      >
        <svg viewBox="0 0 336 39" shape-rendering="crispEdges" aria-hidden="true">
          <defs>
            <g id="window">
              <path fill="#294865" d="M0 0h11v10H0z" />
              <path fill="var(--window)" d="M1 1h9v7H1z" />
              <path fill="#fff" opacity=".62" d="M1 1h4v1H3v2H1zM8 1h2v1H8z" />
              <path fill="#354f62" d="M1 7h2V5h2v2h2v1H1zM9 5h1v3H9z" />
              <path fill="#3a6174" d="M0 3h11v1H0z" />
            </g>
            <g id="door">
              <path fill="#ad5e45" d="M0 0h12v19H0z" />
              <path fill="var(--enamel)" d="M1 0h10v18H1z" />
              <path fill="#fff4d6" d="M1 1h10v10H1zM2 14h8v1H2z" />
              <path fill="#31445b" d="M2 2h3v8H2zM7 2h3v8H7z" />
              <path fill="var(--window)" d="M2 3h2v5H2zM7 3h2v5H7z" />
              <path fill="#a89074" d="M5 1h1v17H5zM0 18h12v1H0z" />
            </g>
            <g id="wheels">
              <path fill="#112638" d="M0 0h19v4h-2v2h-5V4H7v2H2V4H0z" />
              <path fill="#586674" d="M2 2h4v2H2zM13 2h4v2h-4zM7 1h5v2H7z" />
            </g>
            <g id="coach">
              <path
                fill="#1a2d44"
                d="M4 11h103v1h2v2h1v18h-2v2h-4v1H7v-1H3v-2H1V15h1v-2h2zM15 9h20v2H15zM74 9h22v2H74zM47 10h16v1H47zM31 34h46v3H31z"
              />
              <path
                fill="#7a8f97"
                d="M16 9h18v1H16zM75 9h20v1H75zM6 12h100v2H6zM35 35h9v2h-9zM49 35h20v1H49z"
              />
              <path fill="#f5e4c1" d="M8 12h94v1H8z" />
              <path fill="var(--enamel)" d="M5 14h101v1h2v16h-2v2H4v-1H3V16h2z" />
              <path fill="#fff2d2" d="M3 16h105v11H3zM3 29h105v1H3z" />
              <path fill="#233043" opacity=".3" d="M4 32h102v1H4zM4 15h102v1H4z" />
              <use href="#window" x="5" y="17" />
              <use href="#door" x="18" y="15" />
              <use v-for="x in [32, 44, 56, 68]" :key="x" href="#window" :x="x" y="17" />
              <use href="#door" x="81" y="15" />
              <use href="#window" x="95" y="17" />
              <use href="#wheels" x="10" y="33" />
              <use href="#wheels" x="80" y="33" />
              <path fill="#fffbd1" d="M3 28h2v3H3zM106 28h2v3h-2zM50 28h9v3h-9z" />
              <path fill="#b33b25" d="M51 29h7v1h-7z" />
            </g>
          </defs>
          <path
            fill="#243d52"
            d="M95 17h148v15H95zM140 11V9h19l-9-6h-3V2h18v1h-11l10 6v2zM180 10V8h12v2z"
          />
          <use href="#coach" />
          <use href="#coach" x="112" />
          <use href="#coach" x="224" />
          <path fill="#203d57" d="M328 16h5v10h-5zM2 17h3v9H2z" />
          <path fill="#fff8bd" d="M329 28h4v3h-4z" />
        </svg>
      </button>
      <button
        type="button"
        class="signal"
        @click="toggleSignal"
        :aria-label="t('信号灯，', 'Signal, ') + action"
        :title="
          t(
            '列车默认自动通行。绿灯时点一下停车，红灯时点一下放行。',
            'Trains run automatically. Click on green to hold, or on red to release.',
          )
        "
        :disabled="passing"
      >
        <span class="bubble">
          <svg v-if="!passing" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path v-if="green" d="M1 1h10v10H1z" fill="#ff7469" />
            <path v-else d="M2 0v12l10-6z" fill="#54efab" />
          </svg>
          {{ action }}
          <span
            v-if="!reduced && override !== 'hold' && (phase === 'waiting' || phase === 'ready')"
            :key="phase"
            aria-hidden="true"
            class="timer"
            @animationend.self="advanceSignal"
          ></span>
        </span>
        <svg class="mast steel" viewBox="0 0 26 78" aria-hidden="true" shape-rendering="crispEdges">
          <path
            fill="#152f46"
            d="M11 16h5v58h4v4H6v-4h5zM5 30h2v44H5zM2 29h21v3H2zM6 36h6v2H6zM6 44h6v2H6zM6 52h6v2H6zM6 60h6v2H6zM6 68h6v2H6z"
          />
          <path fill="#97b1b1" d="M12 32h2v41h-2z" />
          <path fill="#0f2337" d="M9 1h9v2h3v3h1v19h-2v3H7v-3H5V6h1V3h3z" />
          <path fill="#476074" d="M9 2h9v2h2v3h-2V5H9v2H7V4h2zM6 8h1v16H6z" />
          <path class="red-light" d="M9 6h9v9H9z" />
          <path class="green-light" d="M9 17h9v9H9z" />
          <path fill="#fff6de" :d="green ? 'M10 18h3v2h-3z' : 'M10 7h3v2h-3z'" />
          <path fill="#f7c968" d="M11 49h5v5h-5zM11 59h5v5h-5z" />
        </svg>
      </button>
    </div>
    <button
      class="pause"
      type="button"
      @click="paused = !paused"
      :aria-label="paused ? t('播放场景动画', 'Play scenery') : t('暂停场景动画', 'Pause scenery')"
    >
      <svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">
        <path v-if="paused" d="M4 2v12l10-6z" />
        <path v-else d="M3 2h4v12H3zM9 2h4v12H9z" />
      </svg>
    </button>
  </div>
</template>

<style scoped>
.coast {
  --signal-x: 84vw;
  --train-width: clamp(490px, 55vw, 1000px);
  --stop: min(calc(50vw + var(--train-width) / 2), calc(var(--signal-x) - 50px));
  --deck: clamp(55px, 8svh, 92px);
  --water: #049ab5;
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--water);
}
.seascape {
  position: absolute;
  inset: 0 0 var(--deck);
  background: #82cfff url('/day.webp') center bottom/100% 100% no-repeat;
}
.dark .coast {
  --water: #062437;
}
.dark .seascape {
  background-color: #06163a;
  background-image: url('/night.webp');
}
.crossing {
  position: absolute;
  width: 100%;
  bottom: 0;
  height: var(--deck);
}
.bridge {
  display: block;
}
.train {
  --enamel: #ff642e;
  --window: #81cbdd;
  position: absolute;
  bottom: calc(100% - 1px);
  left: 0;
  width: var(--train-width);
  transform: translateX(calc(var(--stop) - 100%));
}
.arriving .train {
  animation: pull-in 3.8s cubic-bezier(0.28, 0.54, 0.48, 1) both;
}
.train.blue {
  --enamel: #18a7c2;
}
.leaving .train {
  animation: leave 3.6s cubic-bezier(0.55, 0, 0.8, 0.6) forwards;
}
.train svg {
  width: 100%;
  display: block;
}
.signal {
  position: absolute;
  bottom: calc(100% - 1px);
  left: var(--signal-x);
  transform: translateX(-50%);
  width: max(46px, clamp(31px, 3.6vw, 64px));
  display: grid;
  justify-items: center;
}
.mast {
  display: block;
  width: clamp(31px, 3.6vw, 64px);
  overflow: visible;
}
.bubble {
  position: absolute;
  bottom: calc(100% + 7px);
  display: flex;
  align-items: center;
  gap: 6px;
  background: #102c48;
  color: #fff;
  padding: 6px 10px;
  border: 2px solid #fff8e7;
  border-radius: 7px;
  box-shadow: 0 2px 0 #102c48;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.35;
  transition: transform 0.18s;
}
.bubble::after {
  content: '';
  position: absolute;
  left: calc(50% - 5px);
  bottom: -7px;
  border: 5px solid transparent;
  border-top-color: #102c48;
  border-bottom: 0;
}
.signal:hover:not(:disabled) .bubble,
.train:hover:not(:disabled) + .signal .bubble {
  transform: translateY(-4px);
}
.timer {
  position: absolute;
  bottom: 0;
  height: 3px;
  left: 4px;
  right: 4px;
  transform-origin: left;
  background: #fc766e;
  animation: countdown 3.4s linear both;
}
.ready .timer {
  animation-duration: 2.2s;
  background: #67ffbc;
}
.ready.go .timer {
  animation-duration: 1.5s;
}
.steel {
  color: #203c50;
}
.dark .steel {
  filter: brightness(0.78);
}
.dark .train {
  --window: #ffe394;
}
.green .red-light,
.green-light {
  fill: #30485c;
}
.red-light {
  fill: #ff4e42;
  filter: drop-shadow(0 0 2.2px #ff322b);
}
.green .red-light {
  filter: none;
}
.green .green-light {
  fill: #51ffc0;
  filter: drop-shadow(0 0 2.2px #00ffb3);
}
.gull {
  position: absolute;
  color: #386087;
  animation: float 6s ease-in-out infinite alternate;
}
.dark .gull {
  display: none;
}
.gull-1 {
  width: 29px;
  top: 28%;
  left: 18%;
}
.gull-2 {
  width: 17px;
  top: 25%;
  left: 21%;
  animation-delay: -4s;
}
.gull-3 {
  width: 19px;
  top: 54%;
  right: 22%;
  animation-delay: -3s;
}
.gull-4 {
  width: 24px;
  top: 50%;
  right: 19%;
  animation-delay: -1.5s;
}
.pause {
  position: absolute;
  right: max(24px, calc((100vw - 1280px) / 2));
  bottom: clamp(6px, calc((var(--deck) - 44px) / 2), 24px);
  width: 44px;
  height: 44px;
  border: 1px solid #fff7;
  display: grid;
  place-items: center;
  color: white;
  border-radius: 100%;
  background: #102d46ed;
}
.pause:hover {
  background: #102d46;
}
.coast.paused * {
  animation-play-state: paused;
}
@keyframes countdown {
  to {
    transform: scaleX(0);
  }
}
@keyframes pull-in {
  from {
    transform: translateX(-101%);
  }
}
@keyframes leave {
  to {
    transform: translateX(101vw);
  }
}
@keyframes float {
  to {
    transform: translate(32px, -12px) scaleY(0.8);
  }
}
@media (max-aspect-ratio: 6/5) {
  .seascape {
    background-size: 125% 78%;
    background-position: 70% bottom;
  }
  .coast {
    --train-width: 76vw;
    --signal-x: min(90vw, calc(100vw - 44px));
    --stop: min(calc(50vw + var(--train-width) / 2), calc(var(--signal-x) - 38px));
  }
}
@media (max-width: 1250px) {
  .gull-1 {
    left: 9%;
  }
  .gull-2 {
    left: 12%;
  }
}
@media (max-width: 920px) {
  .gull-1 {
    top: 16%;
    left: 6%;
  }
  .gull-2 {
    top: 14%;
    left: 10%;
  }
  .gull-3 {
    right: 10%;
  }
  .gull-4 {
    right: 7%;
  }
}
@media (max-aspect-ratio: 4/5) {
  .seascape {
    background-size: 169% 51%;
    background-position: 91% bottom;
  }
  .coast {
    --train-width: clamp(440px, 87vw, 640px);
  }
  .bubble {
    padding: 5px 8px;
    font-size: 13px;
  }
  .pause {
    right: 18px;
  }
  .gull-1 {
    top: 14%;
    left: 9%;
  }
  .gull-2 {
    top: 12%;
    left: 15%;
  }
  .gull-3 {
    top: 66%;
    right: 79%;
  }
  .gull-4 {
    top: 64%;
    right: 73%;
  }
}
@media (max-width: 440px) {
  .gull-1 {
    top: 11%;
    left: 5%;
  }
  .gull-2 {
    display: none;
  }
  .seascape {
    background-size: 169% 45%;
  }
}
@media (prefers-reduced-motion: reduce) {
  .pause {
    display: none;
  }
  .coast .train,
  .gull {
    animation: none;
  }
}
</style>
