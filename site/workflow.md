# 离线构建与 CI

把需要联网和改文件的步骤放在开发机上。CI 从已提交的清单和锁文件还原依赖，构建时只使用已验证的本地别名。

## 共用一份配置

宿主内新建 `tools/peers.cjs`。如需 `peerOverrides` 或重定向范围规则，也放在这个对象里。CLI 通过 `--config` 加载它。

```js
module.exports = {
  dependencies: ['shipping-kit'],
};
```

## 在本地准备别名

```bash
pnpm exec deps-conflict-resolver prepare --config ./tools/peers.cjs --strict
pnpm exec deps-conflict-resolver doctor --config ./tools/peers.cjs --offline --strict
git diff
```

`prepare` 可以查询 registry，调用包管理器安装精确版本，再次检查实际落点。检查新增的别名和锁文件变更，连同共享配置一起提交。保持共享文件允许在线准备，只在构建插件上开启离线模式。

## 在构建插件上开启严格检查

<!--@include: @/.vitepress/shared/ci.md-->

`offline` 禁止解析器查询 registry 和调用安装命令，即使 `autoInstall` 为真。单独设置 `autoInstall: false` 仍可能查版本。`strict` 把未解决的必要依赖、安装失败和实际解析歧义作为错误处理。

## 还原依赖并构建

以下命令假设项目已有 `build` 脚本，并安装了开发依赖。按准备时所用的包管理器选择一组。

<!--@include: @/.vitepress/shared/frozen.md-->

- npm 的冻结安装沿用准备别名时使用的 `--legacy-peer-deps`。现代 Yarn 需要 `nodeLinker: node-modules`。
- 冻结安装本身可能下载包。完全离线的 runner 还需要预先提供包管理器缓存。
- `doctor --strict` 检查安装树。若有意通过构建器配置提供 peer，CLI 可能无法验证它。此时把报告作为诊断资料，并用严格构建与运行时测试验证实际导入。

## 升级与回滚

升级宿主、入口或相关 peer 后重新运行 `prepare`。别名丢失时，先核对工作目录、锁文件与安装布局，避免在 CI 放开自动安装。回滚时同时恢复配置、清单和锁文件，重新执行冻结安装。移除插件前，确认每个入口都已能使用原生解析。
