# 编程接口

## 追踪一条请求

`createResolver(options, hooks?)` 返回已经初始化的 `Promise<DepsConflictResolver>`。请把入口、请求和绝对文件名换成实际构建中的值。`skipHook: true` 只检查静态规则，省略它会执行已配置的 `beforeResolve`。

<!--@include: @/.vitepress/shared/trace.md-->

`resolved` 是替换后的请求字符串。`null` 表示解析器没有提供替换，构建器还会继续解析。`aliases` 和 `matchedPaths` 可以帮助区分候选别名与具体命中的目录。

| `reason`                  | 含义                                             |
| ------------------------- | ------------------------------------------------ |
| `redirected`              | 选中了唯一别名                                   |
| `excluded`                | 命中排除规则                                     |
| `unmatched`               | 有对应规则，但当前导入方在范围之外               |
| `no-rule` / `no-importer` | 没有该包的规则，或缺少导入方                     |
| `ambiguous`               | 同一文件匹配多个目标，严格模式会拒绝有歧义的请求 |
| `inactive`                | 实例尚未准备好或当前规则已失效                   |
| `hook`                    | 用户回调决定了结果，包括显式返回 `null`          |

## 实例方法

- `resolveModule(request, importer?)` 返回替换请求或 `null`。要了解原因用 `explainResolution`。
- `getAnalysisResult()` 返回分析结果。`hasConflict` 表示入口约束尚未满足，`needsAlias` 还要求宿主已声明并安装了这个 peer。可复用别名也算需要选版。
- `getAliasPathMappings()` 返回生效别名的实际目录。`getInstallResult()` 区分安装、复用和失败。`getDiagnostics()` 返回结构化问题。
- `getTimings()` 返回累计计时和计数。`getResolutionFingerprint()` 可对比同一布局下的规则与提供方身份。
- 手动管理 `new DepsConflictResolver(options, hooks)` 时先 `await resolver.initialize()`。等待正在执行的 `installDependencies()` 完成后再调用 `invalidate()`，然后重新初始化。严格准备失败时可捕获 `ResolutionError`。

## 钩子 {#hooks}

<!--@include: ../docs/usage.md#hooks-->

`onAnalysisComplete` 看到的是候选分析。请在初始化完成后读取最终映射。

## 工作区检测

`createWorkspaceDetector(projectRoot)` 创建检测器。`detect()`、`resolveCatalogVersion()`、`resolveVersionSpec()`、`findWorkspaceAliases()` 和 `getWorkspaceRoot()` 在当前 1.x 同步返回。已有 `await` 调用仍然可用。
