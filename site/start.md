# 快速开始

在宿主工程根目录操作。以 Vue 3 + Element Plus 的订单后台为例，旧运费组件库 `shipping-kit` 内部的报价表单仍使用 Element UI。**请把 `shipping-kit` 换成自己已安装的消费包名**。这是本站的示例包，无需下载。[先试试真实表单](./embedding.md)

## 1. 安装插件

插件要求 Node.js 18 或更高版本。还要满足所用构建器自己的 Node.js 要求。支持 Vite 4–8 与 Webpack 5 的标准 `node_modules` 安装。

<!--@include: @/.vitepress/shared/install.md-->

## 2. 确认入口

宿主声明并安装了 Vue 3。运费组件库在清单中声明了 Vue 2 的 peer 约束，内部依赖 `rate-form`。这条约束决定了入口。

```json
{
  "name": "shipping-kit",
  "dependencies": { "rate-form": "1.0.0" },
  "peerDependencies": { "vue": "^2.7.0" }
}
```

先运行只读检查。还没确定入口时可省略包名，或用 `init` 查看建议。

```bash
pnpm exec deps-conflict-resolver doctor shipping-kit --offline
```

若此时出现 `OFFLINE_ALIAS_MISSING`，说明本地还没有可复用的兼容别名。接下来的在线准备可以补齐它。其他诊断见[排错索引](./diagnostics.md)。

## 3. 注册构建插件

把对应插件追加到已有的 `plugins` 数组，保留工程原有配置。

<!--@include: @/.vitepress/shared/plugins.md-->

::: warning 首次构建可能写入文件
默认先复用本地别名。缺少兼容版本时，插件可以查询 registry 并调用包管理器，修改 `package.json` 和锁文件。希望在构建前审查变更时，使用[显式准备与离线构建](./workflow.md)。
:::

## 4. 检查结果

运行项目原来的开发或构建命令，查看清单与锁文件差异，再检查实际安装。

```bash
pnpm run build
pnpm exec deps-conflict-resolver doctor shipping-kit --offline --strict
```

- 清单中可能出现形如 `"vue2": "npm:vue@2.7.16"` 的别名。这里用已有别名举例，自动生成的名字可能不同。
- `doctor` 应将可用映射标为 `active`。它检查磁盘安装树。要定位具体文件，使用 [explainResolution](./api.md)。
- 在订单页改商品数量，检查旧表单能否重算运费，再切换配送方式，检查宿主能否更新合计。构建成功后仍要测试运行时行为。

[在浏览器里核对这组请求](./lab.md) · [把配置带到 CI](./workflow.md)
