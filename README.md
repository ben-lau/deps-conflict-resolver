# deps-conflict-resolver

[![npm version](https://img.shields.io/npm/v/deps-conflict-resolver.svg)](https://www.npmjs.com/package/deps-conflict-resolver)
[![CI](https://github.com/ben-lau/deps-conflict-resolver/actions/workflows/ci.yml/badge.svg)](https://github.com/ben-lau/deps-conflict-resolver/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/ben-lau/deps-conflict-resolver/branch/main/graph/badge.svg)](https://codecov.io/gh/ben-lau/deps-conflict-resolver)

> [中文文档](https://ben-lau.github.io/deps-conflict-resolver/) · [解析实验室](https://ben-lau.github.io/deps-conflict-resolver/lab.html) · [English README](./README.en.md)

在同一个 Vite 或 Webpack 项目中使用需要不同 peer 版本的依赖。插件按导入方重定向请求，让旧组件及其子依赖使用兼容版本，同时让宿主继续使用原来的版本。

## 本地接入

```bash
pnpm add -D deps-conflict-resolver
```

也可以用 `npm install -D deps-conflict-resolver` 或 `yarn add -D deps-conflict-resolver`。将下面的包名换成要隔离的入口。默认优先复用已安装的兼容别名。**首次需要安装别名时，包管理器可能更新项目的 `package.json` 和锁文件。**

### Vite

```ts
import { defineConfig } from 'vite';
import { depsConflictResolverVitePlugin } from 'deps-conflict-resolver/vite';

export default defineConfig({
  plugins: [depsConflictResolverVitePlugin({ dependencies: ['legacy-lib'] })],
});
```

### Webpack

```js
const { DepsConflictResolverWebpackPlugin } = require('deps-conflict-resolver/webpack');

module.exports = {
  plugins: [new DepsConflictResolverWebpackPlugin({ dependencies: ['legacy-lib'] })],
};
```

## CI 和离线构建

在开发机的宿主工程目录准备别名。

```bash
pnpm exec deps-conflict-resolver prepare legacy-lib --strict
```

提交生成的清单和锁文件。CI 先执行冻结安装，再在上面的插件配置中加入 `offline: true, strict: true`。构建会复用已验证的本地别名，遇到未解决的必需依赖会报错。通过 npm 准备别名的工程应使用 `npm ci --legacy-peer-deps` 执行冻结安装。[共享配置和 CLI 选项](./docs/usage.md#诊断准备与离线构建)

## 定位解析问题

```bash
pnpm exec deps-conflict-resolver doctor legacy-lib --offline --strict
```

`doctor` 显示本地安装树中的冲突和修复建议。加上 `--json` 可以读取逐条诊断。需要追踪某个请求和 importer 时，用 `explainResolution()` 查看命中的规则和目标。[查看解析原因](./docs/usage.md#查看某次解析的原因)

## 使用指南

- [配置选项、Worker 与 SSR、重定向范围](./docs/usage.md)
- [工作区、包管理器和构建器兼容性](./docs/usage.md#兼容性与验证)
- [编程接口与钩子](./docs/usage.md#api-参考)
- [开发、测试和发布](./CONTRIBUTING.md)

## 许可证

[MIT](./LICENSE)
