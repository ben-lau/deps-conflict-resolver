# 构建器与工作区

## Vite 的客户端、Worker 和 SSR

客户端预构建会加入有效别名。Vite 4–7 对接 esbuild，Vite 8 对接 Rolldown。入口在 Worker 内被再次打包时，给 Worker 创建独立插件实例。下面的例子使用 Vite 5+，并假设已经[准备好别名](./workflow.md)。

<!--@include: @/.vitepress/shared/worker.md-->

Vite 4 的 Worker 配置改用 `worker: { plugins: [resolver()] }`。

- 默认 `ssr: 'manual'`，由工程选择哪些包留在构建器中解析。`'auto'` 会合并 `ssr.noExternal`，并在开发期为受影响的依赖配置 SSR 预构建，处理 ESM 导入和 CommonJS 请求。
- 显式外置或排除优化的包仍遵循 Vite 的配置优先级。若服务端才出错，检查 `ssr.external`、SSR 的 `optimizeDeps.exclude` 以及 `environments.ssr`。交给 Node 加载的外置包可能绕过重定向。
- Vite 4.0 在 SSR 预构建中混合使用 Vue 2 的 ESM 与 CommonJS 入口时可能产生两个实例。此场景优先用 Vite 5+。Vite 4–5 若无法追溯预构建 peer 的来源，严格模式会报告错误。

## Webpack 5

插件在 `NormalModuleFactory` 的 `beforeResolve` 阶段处理请求，保留构建器对条件导出、路径和加载器的处理。默认初始化失败会记录错误并继续编译。希望阻止错误产物时开启 `strict: true`。多个 Compiler 各自维护解析状态。

## 工作区与软链

把 `projectRoot` 指到真实的宿主目录。省略时使用 Vite 最终的 `root`、Webpack 的 `context` 或 CLI 的启动目录。从这个存在的目录向上找最近的 `package.json`。

工作区根声明的别名可以复用，前提是宿主实际可见的安装满足包名与版本。子工程里的同名目录会遮蔽上层副本。根和宿主声明同一别名却指向不同安装时，检查 `AMBIGUOUS_ALIAS_SCOPE`。`workspace:*` 还要验证成员身份。支持 npm、pnpm 和 Yarn 的 `node_modules` 布局。

## Watch 如何更新

<!--@include: ../docs/usage.md#watch-->

[查看 Watch 的历史修复](./history.md) · [排查具体诊断](./diagnostics.md)
