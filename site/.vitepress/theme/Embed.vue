<script setup lang="ts">
import { ElButton } from 'element-plus/es/components/button/index.mjs';
import { onBeforeUnmount, onMounted, ref, shallowRef, version } from 'vue';
import type { mountShipping } from '../generated/legacy.mjs';
import { useLocale } from './locale';

const { t } = useLocale();
const target = ref<HTMLElement>();
const quantity = ref(2);
const shipping = ref<number>();
const instance = shallowRef<ReturnType<typeof mountShipping>>();
const state = ref<'loading' | 'live' | 'disposed' | 'error'>('loading');
function dispose() {
  instance.value?.unmount();
  instance.value = undefined;
  shipping.value = undefined;
  state.value = 'disposed';
}
async function mount() {
  state.value = 'loading';
  try {
    const { mountShipping } = await import('../generated/legacy.mjs');
    if (!target.value) return;
    instance.value = mountShipping(target.value, {
      quantity: quantity.value,
      labels: {
        standard: t('标准配送', 'Standard'),
        express: t('加急配送', 'Express'),
        packaging: t('包装重量 (kg)', 'Packaging (kg)'),
        less: t('减轻包装', 'Less packaging'),
        more: t('增加包装', 'More packaging'),
      },
      onQuote: (fee) => (shipping.value = fee),
    });
    state.value = 'live';
  } catch {
    shipping.value = undefined;
    state.value = 'error';
  }
}
function change(delta: number) {
  quantity.value += delta;
  instance.value?.setQuantity(quantity.value);
}
onMounted(mount);
onBeforeUnmount(dispose);
</script>

<template>
  <div class="embed">
    <div class="heading">
      <strong>{{ t('订单详情', 'Order details') }}</strong>
      <span>Vue {{ version }} · Element Plus</span>
    </div>
    <div class="product">
      <svg
        viewBox="0 0 32 32"
        width="52"
        height="52"
        aria-hidden="true"
        shape-rendering="crispEdges"
      >
        <path fill="#90ddff" d="M0 0h32v32H0z" />
        <path fill="#effcff" d="M0 9h4V7h4v2h2v2H0zm23 6h4v-2h4v2h1v2h-9z" />
        <path fill="#208eae" d="M0 26h32v6H0z" />
        <path
          fill="#22516a"
          d="M4 28v-2h4v-2h4v-9h1v-4h-2V9h2V6h2V4h2v2h2v3h2v2h-2v4h1v9h4v2h4v2z"
        />
        <path fill="#fff8de" d="M14 11h4v4h-4zm-1 7h6v5h-6z" />
        <path fill="#ff6831" d="M13 15h6v3h-6zm0 8h6v2h-6zm0-16h6v2h-6z" />
        <path fill="#153758" d="M15 20h2v3h-2z" />
        <path fill="#fff2a6" d="M14 9h4v2h-4z" />
      </svg>
      <div class="item">
        <b>{{ t('灯塔模型', 'Lighthouse model') }}</b
        ><span>¥68 · 1 kg {{ t('/ 件', 'each') }}</span>
      </div>
      <div class="counter">
        <ElButton
          :disabled="quantity === 1"
          :aria-label="t('减少商品', 'Remove an item')"
          @click="change(-1)"
          >−</ElButton
        >
        <b data-testid="quantity">{{ quantity }}</b>
        <ElButton
          :disabled="quantity === 9"
          :aria-label="t('增加商品', 'Add an item')"
          @click="change(1)"
          >+</ElButton
        >
      </div>
    </div>
    <div class="child">
      <div class="heading">
        <strong>{{ t('运费试算', 'Shipping quote') }}</strong>
        <span v-if="instance">Vue {{ instance.formVersion }} · Element UI</span>
      </div>
      <div v-show="state === 'live'" ref="target" />
      <div v-if="state !== 'live'" class="empty" role="status">
        {{
          state === 'loading'
            ? t('正在挂载运费组件…', 'Loading shipping…')
            : state === 'error'
              ? t('加载失败，请重试。', 'Could not load the widget. Try again.')
              : t(
                  '运费组件已卸载。修改商品数量后可以重新挂载。',
                  'Shipping is unmounted. Change the quantity and mount it again.',
                )
        }}
      </div>
    </div>
    <div class="summary" aria-live="polite">
      <span
        >{{ t('商品', 'Items') }} ¥{{ 68 * quantity }} + {{ t('运费', 'Shipping') }}
        {{ shipping === undefined ? '—' : '¥' + shipping }}</span
      >
      <strong data-testid="total"
        >{{ t('合计', 'Total') }}
        {{ shipping === undefined ? '—' : '¥' + (68 * quantity + shipping) }}</strong
      >
    </div>
    <div class="lifecycle">
      <span v-if="instance">shipping-kit → Vue {{ instance.widgetVersion }}</span>
      <button :disabled="state === 'loading'" type="button" @click="instance ? dispose() : mount()">
        {{ instance ? t('卸载运费组件', 'Unmount shipping') : t('挂载运费组件', 'Mount shipping') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.embed {
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  padding: clamp(14px, 3vw, 26px);
  margin: 28px 0;
}
.heading,
.product,
.summary,
.lifecycle,
.child :deep(.packaging),
.child :deep(.estimate) {
  display: flex;
  gap: 6px 16px;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
}
.heading strong {
  font-size: 19px;
  letter-spacing: -0.025em;
}
.heading span,
.lifecycle span {
  font: 13px/1.6 var(--vp-font-family-mono);
  color: var(--vp-c-text-2);
}
.product {
  margin: 24px 0;
}
.product svg {
  border-radius: 6px;
}
.item {
  display: grid;
  gap: 4px;
  margin-right: auto;
}
.item span,
.summary span {
  font-size: 14px;
  color: var(--vp-c-text-2);
}
.embed :deep(.counter) {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  border-radius: 7px;
  overflow: hidden;
  font-variant-numeric: tabular-nums;
}
.embed :deep(.counter b),
.child :deep(.el-input-number) {
  display: block;
  width: 44px;
  text-align: center;
  font-weight: 600;
}
.child :deep(.el-input__inner) {
  display: block;
  width: 100%;
  text-align: center;
  height: 42px;
  color: inherit;
}
.embed :deep(.el-button) {
  background: var(--vp-c-bg);
  min-height: 42px;
  min-width: 42px;
  color: var(--vp-c-brand-1);
  font-weight: 600;
  font-size: 19px;
}
.embed :deep(.el-button:hover) {
  background: var(--vp-c-brand-soft);
}
.embed :deep(.el-button:disabled) {
  opacity: 0.4;
  cursor: not-allowed;
}
.embed :deep(.el-button:focus-visible),
.embed :deep(input:focus-visible) {
  outline: 2px solid var(--vp-c-brand-1);
  outline-offset: -3px;
}
.child {
  padding: clamp(12px, 2.5vw, 20px);
  background: var(--vp-c-bg-alt);
  border-radius: 8px;
  border-left: 4px solid var(--orange);
}
.child :deep(.service) {
  display: flex;
  gap: 10px;
  margin: 18px 0;
}
.child :deep(.service button) {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  font-size: 15px;
  border: 1px solid var(--vp-c-divider);
  border-radius: 6px;
}
.child :deep(.service button[aria-pressed='true']) {
  background: #143b57;
  border-color: #143b57;
  color: white;
  box-shadow: inset 0 -3px var(--orange);
}
.dark .child :deep(.service button[aria-pressed='true']) {
  background: #205778;
}
.child :deep(.estimate) {
  margin-top: 16px;
  font-size: 15px;
}
.child :deep(.estimate b) {
  font-size: 20px;
}
.summary {
  padding: 20px 0 14px;
}
.summary strong {
  font-size: 22px;
  color: var(--vp-c-brand-1);
}
.lifecycle {
  border-top: 1px dashed var(--vp-c-divider);
  padding-top: 10px;
}
.lifecycle button {
  margin-left: auto;
  min-height: 40px;
  font-size: 14px;
  font-weight: 600;
  color: var(--vp-c-brand-1);
}
.lifecycle button:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}
.empty {
  margin-top: 16px;
  font-size: 15px;
}
@media (max-width: 510px) {
  .product {
    gap: 14px;
  }
  .product > .counter {
    margin-left: auto;
  }
  .child :deep(.packaging) {
    font-size: 14px;
  }
  .child :deep(.counter) {
    margin-left: auto;
  }
  .heading strong {
    font-size: 17px;
  }
  .child :deep(.service button) {
    font-size: 14px;
  }
  .summary strong {
    margin-left: auto;
  }
}
</style>
