# 诊断与排错

## 读取诊断报告 {#report}

在构建目录运行以下命令，把 `shipping-kit` 换成你的入口包名。打开报告后，点击诊断码就能跳到对应的修复说明。也可以先用示例查看缺少入口和离线别名时的结果。

```bash
pnpm exec deps-conflict-resolver doctor shipping-kit --offline --json > doctor.json
```

<script setup>
import DoctorReport from './.vitepress/theme/DoctorReport.vue'
</script>

<DoctorReport />

## 入口与提供方

### `DEPENDENCY_NOT_FOUND` {#DEPENDENCY_NOT_FOUND}

找不到配置入口。先安装宿主依赖，检查包名、工作目录和 `--root`。

### `PEER_NOT_DECLARED` {#PEER_NOT_DECLARED}

宿主未声明必要 peer。看 `peerRequests` 里的路径、范围和实际版本。若只是提升后恰好可见，在宿主或归属工作区显式声明。

### `PEER_NOT_INSTALLED` {#PEER_NOT_INSTALLED}

已有声明但没有安装对应的 peer。用宿主的包管理器恢复依赖。

### `PEER_PROVIDER_MISSING` {#PEER_PROVIDER_MISSING}

从链接包的真实目录找不到提供方。让该目录能访问兼容版本，或确认构建器提供的版本。

### `PEER_PROVIDER_MISMATCH` {#PEER_PROVIDER_MISMATCH}

就近的嵌套副本可能遮蔽宿主。对照实际目录、真实包名和消费方要求的版本。

### `WORKSPACE_PEER_UNVERIFIED` {#WORKSPACE_PEER_UNVERIFIED}

无法确认工作区成员或注入副本的来源。检查工作区声明和锁文件，必要时改用明确的 peer 范围。

### `TRANSITIVE_PEER_CONFLICT` {#TRANSITIVE_PEER_CONFLICT}

入口的直接子依赖需要另一个版本。若它从宿主可见，可将它单独列为入口，或修正遗漏的声明。

### `OPTIONAL_PEER_MISMATCH` {#OPTIONAL_PEER_MISMATCH}

可见的可选 peer 版本不匹配。只有使用这项集成时才需要对齐版本。

## 别名与版本选择

### `OFFLINE_ALIAS_MISSING` {#OFFLINE_ALIAS_MISSING}

离线模式找不到可用别名。在联网环境用相同入口执行 `prepare --strict`，提交清单与锁文件后重新冻结安装。

### `ALIAS_NOT_INSTALLED` {#ALIAS_NOT_INSTALLED}

已有候选但缺少生效安装。用相同配置执行 `prepare --strict`，核对宿主可见目录。

### `ALIAS_INSTALL_FAILED` {#ALIAS_INSTALL_FAILED}

查看 `installation.errors` 和包管理器报错。核实同名目录归属后再重试，保留被占用的目录。

### `REGISTRY_ERROR` {#REGISTRY_ERROR}

检查对应 scope 的源、访问权限和认证变量。确认查询源和实际安装源一致。

### `NO_MATCHING_VERSION` {#NO_MATCHING_VERSION}

没有找到满足约束的版本。逐项检查冲突范围和源里可见的版本，修正不准确的声明。

### `ALIAS_SEARCH_LIMIT` {#ALIAS_SEARCH_LIMIT}

候选版本或查询达到限制。缩小已验证的范围，或预装精确版本的兼容别名。

### `ALIAS_PEER_UNSATISFIED` {#ALIAS_PEER_UNSATISFIED}

别名自己也有 peer。核对它与消费方最终使用的提供方能否同时满足双方要求。

### `ALIAS_PEER_CANDIDATES_UNCHECKED` {#ALIAS_PEER_CANDIDATES_UNCHECKED}

部分候选尚未验证。关闭共享配置的 `offline`，在线重新执行严格准备。

### `ALIAS_METADATA_UNAVAILABLE` {#ALIAS_METADATA_UNAVAILABLE}

检查是否能读取别名清单和目标源，然后在线重试。

## 作用域与失效

### `AMBIGUOUS_ALIAS_SCOPE` {#AMBIGUOUS_ALIAS_SCOPE}

宿主和工作区根对同一别名解析到不同安装。统一声明，让宿主只看到一个有效目标。

### `AMBIGUOUS_IMPORTER` {#AMBIGUOUS_IMPORTER}

一个物理文件命中多个别名。对照 `importerPaths` 和 `aliases`，收窄显式纳入范围，或拆分安装实例。

### `SHARED_PEER_CONTEXT` {#SHARED_PEER_CONTEXT}

共享物理实例跨越不同版本环境。检查两侧是否实际使用该 peer。仅在原生版本已兼容时排除重定向。

### `PROJECT_STATE_CHANGED` {#PROJECT_STATE_CHANGED}

准备或构建时安装树发生变化。等安装结束后重启构建，或对实例调用 `invalidate()` 再重新初始化。

诊断通过后仍然拿错版本，可以[追踪实际导入文件](./api.md)，再检查构建产物中的运行时身份。
