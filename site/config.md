---
pageClass: config-guide
---

# 插件配置

Vite 与 Webpack 共用一组基础选项。先设置 `dependencies`，其余选项按需要添加。下表也适用于 `createResolver(options)`。插件回调通过 `hooks` 传入，核心接口接收独立的第二个参数。

## 通用选项

<!--@include: ../docs/usage.md#options-->

## 配置示例

- [最小接入](./start.md)
- [在 CLI 与构建插件间共享配置](./workflow.md)
- [按消费者版本调整声明](./overrides.md)
- [Worker、SSR 和 Watch](./integration.md)
- [钩子返回值和缓存](./api.md#hooks)
