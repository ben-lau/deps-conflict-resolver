# 解析实验室

订单后台用 Vue 3 和 Element Plus。旧运费组件库 `shipping-kit` 内部通过 `rate-form` 使用 Element UI，要求 Vue `^2.7.0`。宿主已安装别名 `vue2@npm:vue@2.7.16`。

六个文件都请求 `vue`。切换解析规则，再点一行查看实际文件、最终包名和匹配原因。

<script setup>
import Lab from './.vitepress/theme/Lab.vue'
</script>

<Lab />

## 三个值得试的操作

1. 比较「未配置」与「按入口分流」。选中 `element-ui`。只配置了 `shipping-kit`，两层依赖之外的 Element UI 也能拿到 Vue 2，订单页与 Element Plus 仍然拿到 Vue 3。
2. 依次点「额外纳入」「同时排除」。独立打印工具 `label-print` 默认在运费组件的依赖树外。工具同时命中两条规则时，排除优先。这里用它展示优先级，实际纳入前应确认版本兼容。
3. 点「放宽声明」。把 `^2.7.0` 放宽为 `>=2`，声明不再冲突，旧组件调用的 Vue 2 API 仍然无法在 Vue 3 上运行。上游漏写版本上限时可[按包版本修正范围](./overrides.md)。

## 数据怎么来的

每次站点构建都会搭建临时安装目录，用当前 `createResolver` 离线运行五组配置，对六个导入方逐一调用 `explainResolution`。页面回放这些结果。返回 `null` 时请求交给构建器，表中显示示例目录中原本可见的版本。

[操作真实订单组件](./embedding.md) · [追踪自己工程的请求](./api.md) · [示例生成脚本](https://github.com/ben-lau/deps-conflict-resolver/blob/main/site/scripts/examples.mjs)
