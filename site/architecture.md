# 解析原理

以[订单案例](./lab.md)为例，五个文件都请求 `vue`，导入方决定了构建器实际收到的包名。

```text
app.js                           → vue  → 3.x
node_modules/element-plus/…      → vue  → 3.x
node_modules/shipping-kit/…      → vue2 → 2.x
node_modules/rate-form/…         → vue2 → 2.x
node_modules/element-ui/…        → vue2 → 2.x
```

## 1. 从入口建立安装图

解析器从宿主出发，也沿可达的工作区运行时依赖查找配置入口的其他实例。每个包从自己的目录解析子依赖。规范化的物理目录是节点身份，因此两份同名包可以拥有不同的边。

**冲突检测**只检查配置入口的直接 peer 约束。**重定向范围**沿已安装的运行时依赖图展开。`rate-form` 能跟随入口重定向，它自己的 peer 不会单独触发安装任务。未安装的可选依赖不会展开。

[建图代码](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/dependency-graph.ts) · [入口分析](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/dependency-analyzer.ts)

## 2. 判断谁实际提供了 peer

宿主已声明、已安装的 peer 与入口要求冲突时，才会规划另一版本。未声明的必要 peer 不会被自动安装。消费方自己的私有目录、pnpm 隔离实例或已验证的工作区提供方也可能满足要求。仅仅从祖先的提升目录找到包，不能证明这个包归当前消费方所有。

选版时只合并需要解决的冲突范围。解析器先校验已安装 npm 别名的真实包名和版本，再考虑查询 registry。被选中的别名如果自己也有 peer，还要核对它实际能拿到的提供方。检查失败的映射不会进入生效规则。

[版本规划](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/alias-version-planner.ts) · [已安装提供方](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/installed-peer-providers.ts)

## 3. 为导入方确定范围

规则沿物理依赖路径生成，会跳过冲突目标自身，以及只兼容宿主版本的分支。更近的排除边界能阻止嵌套包继承祖先规则。显式排除优先于纳入。同一物理文件仍然命中多个不同目标时，解析器报告 `AMBIGUOUS_IMPORTER`。

自动重定向处理裸模块请求，包括包子路径。相对路径、绝对路径和虚拟模块跳过。插件将生成的别名从宿主解析，让构建器处理 `exports` 和 `import` / `require` 条件。用户钩子提供的替换请求从原导入方解析。

[范围生成](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/scope-projection.ts) · [匹配逻辑](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/scope-matcher.ts)

## 4. 保持构建期间的一致性

可能安装依赖的准备持有工作区独占锁，只读准备可共享读锁。安装结束后再检查入口、别名和 peer 之间的关系，必要时最多做一次修正安装。分析结果、提供方、观察输入和修订号在锁内一起发布。

源码变化时，Watch 先核对已观察的清单、锁文件、链接目标及缺失位置。依赖输入没变就可复用规则。如果之前不存在的更近安装突然出现，旧结果需要重新验证。不同构建器的恢复方式见 [Watch 行为表](./integration.md)。

[准备协调](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/project-preparation.ts) · [发布快照](https://github.com/ben-lau/deps-conflict-resolver/blob/main/src/core/resolution-generation.ts)
