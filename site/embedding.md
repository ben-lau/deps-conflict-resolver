# 跨版本嵌入

试试这笔订单。新版订单后台使用 **Vue 3 + Element Plus**，里面的运费组件库又依赖一套用 **Vue 2 + Element UI** 写的报价表单。改商品数量、切换配送方式，看看两边如何更新同一笔订单。

<script setup>
import Embed from './.vitepress/theme/Embed.vue'
</script>

<Embed />

## 怎么确认两边都在工作

1. **从宿主传入件数。** 每件商品重 1 kg。把商品从 2 件改成 3 件，旧表单收到新的件数，标准运费从 ¥10 变到 ¥12。
2. **从旧组件传回报价。** 保持 3 件商品，点「加急配送」，再加 1 kg 包装。按首公斤 ¥15、续重 ¥4/kg 计算，运费变为 ¥27，订单合计为 ¥231。
3. **卸载后重新挂载。** 订单仍有 3 件商品，旧表单恢复标准配送、包装重量归零，按当前件数重新报价。

## 为什么这里能同时用两个版本

```text
订单后台  →  Element Plus                      → vue  (3.x)
         ↳  shipping-kit → rate-form → Element UI → vue2 (2.x)
```

`shipping-kit` 的直接 peer 要求 Vue `^2.7.0`。它内部的 `rate-form` 使用 Element UI 的按钮和计数器。即使是计数器深处的 DOM 工具调用 `require('vue')`，也必须取到兼容版本。配置入口只需写 `shipping-kit`。[检查这条依赖链](./lab.md?mode=scoped&from=element-ui)

这是一个可运行的示例订单。两个业务包由本站提供，Vue、Element Plus 和 Element UI 来自仓库安装的真实依赖。文档由 Vue 3 渲染，旧组件由项目自己的 Vite 插件离线构建并按需加载。

## 谁负责组件之间的通信

旧组件自行挂载到宿主留出的 DOM 节点。两边传递数字和回调，各自管理渲染与销毁。下面节选了它们之间的调用约定，`labels` 是表单文案，`updateShipping` 更新订单运费。

```ts
const form = mountShipping(container, { quantity: 2, labels, onQuote: updateShipping });
form.setQuantity(3);
form.unmount();
```

解析器只负责模块去向。请避免跨版本传递 VNode 或框架实例。两套 UI 库的样式前缀可能相同，本页把样式限定在示例容器内。遇到挂到页面根节点的弹层时还要检查弹层样式和销毁逻辑。

[业务组件入口](https://github.com/ben-lau/deps-conflict-resolver/blob/main/site/scripts/shipping/shipping-kit.cjs) · [报价表单源码](https://github.com/ben-lau/deps-conflict-resolver/blob/main/site/scripts/shipping/rate-form.cjs) · [仓库双向集成测试](https://github.com/ben-lau/deps-conflict-resolver/blob/main/tests/integration/element-ui-element-plus.test.ts)
