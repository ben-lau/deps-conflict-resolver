# 性能实测

这些是仓库记录的历史对照，均在 macOS arm64 上完成。下图可切换三组工作负载。比较同一行的两次测量，不能将这些数字当成所有项目的提速承诺。

<script setup>
import Measurements from './.vitepress/theme/Measurements.vue'
</script>

<Measurements />

## 优化省掉了什么

目录复用在独立安装槽位中收益明显。该样本的 `counts.realpaths` 从 2,404 次降到 0。这里只统计 `canonicalPath` 调用完整 `realpathSync` 的次数，快速校验仍会执行文件检查。

Watch 的收益主要来自少做一次全图分析。Webpack 宿主首次准备从两轮降到一轮，之后只改源码可以复用结果。同一组实验中，单独测量核心初始化反而略慢。应根据实际工作流选指标。

## 一个被放弃的快路径

在一个含 20,000 个文件的目录中，全目录扫描把密集冷解析从 551.45 ms 降到了 23.26 ms。但只导入其中两个文件时，耗时却从 0.11 ms 升到 10.66 ms。最终方案在多个导入方访问同一目录后，逐个验证真正被请求的文件。两种布局的冷耗时分别为 85.98 ms 和 0.11 ms。以上为 Node 22.14.0 上三轮中位数。

## 如何在自己的机器上测

在本仓库根目录安装开发依赖后执行以下命令。

```bash
pnpm bench:prepare
pnpm bench:prepare --check
pnpm bench:scale
pnpm bench:resolve
```

`--check` 验证解析结果、零联网和零安装、源码变化时的复用以及更近提供方出现时的重新分析。CI 不限制具体毫秒数。实际宿主可运行 `doctor --offline --timings`。建图和查询处于分析阶段内，各项不能简单相加。

[原始数据与测试条件](https://github.com/ben-lau/deps-conflict-resolver/blob/main/docs/experience.md) · [目录优化提交](https://github.com/ben-lau/deps-conflict-resolver/commit/0cce0a8) · [基准脚本](https://github.com/ben-lau/deps-conflict-resolver/tree/main/benchmarks)
