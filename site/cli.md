# 命令行

在宿主项目里运行 `pnpm exec deps-conflict-resolver <命令> [包名...] [选项]`。也可以使用 `npm exec -- deps-conflict-resolver` 或 `yarn deps-conflict-resolver`。

## 选择命令

| 命令      | 用途                                                       | 省略入口时的行为                                |
| --------- | ---------------------------------------------------------- | ----------------------------------------------- |
| `init`    | 离线预览建议，只在指定 `--write-config` 时写入新 JSON 文件 | 从已安装包的清单和覆盖规则推荐入口              |
| `doctor`  | 诊断安装树，不调用安装器，默认可查询 registry              | 扫描运行时依赖和已安装的可选依赖，跳过 npm 别名 |
| `prepare` | 选版、安装和复核别名，可改清单与锁文件                     | 需要显式包名或配置里非空的 `dependencies`       |

<!--@include: @/.vitepress/shared/commands.md-->

按顺序检查每条命令的输出。没有候选入口或候选包缺失时，`init` 可能不生成文件。已经有配置时，直接从 `doctor` 开始。

## 参数

| 参数                         | 作用                                                          |
| ---------------------------- | ------------------------------------------------------------- |
| `--config <file>`            | 读取 JSON、ESM 默认导出或 CommonJS 对象，仅使用可信的配置模块 |
| `--root <directory>`         | 从已存在的目录开始查找最近的工程清单                          |
| `--package-manager <name>`   | `auto`、`npm`、`pnpm` 或 `yarn`                               |
| `--registry <url>`           | 指定查询和安装使用的 registry                                 |
| `--offline`                  | 禁止解析器查询和安装，只检查已验证的本地别名                  |
| `--strict`                   | 诊断中存在错误时返回退出码 1                                  |
| `--json`                     | 输出适合自动化读取的 JSON                                     |
| `--timings`                  | 输出准备阶段耗时和文件系统计数                                |
| `--write-config <file.json>` | 仅供 `init` 使用，拒绝覆盖已有文件                            |
| `--help`                     | 显示命令帮助                                                  |

显式传入的包名优先于配置的 `dependencies`，其他命令行参数也覆盖对应配置值。相对的 `--config`、`--root` 和 `projectRoot` 都从启动目录计算。`init` 会保留显式空列表，不再自动发现。

## 在 CI 里读报告

正常的 `--json` 报告使用 `schemaVersion: 1`。`aliases` 展示候选别名，`activeAliases` 是已验证可用的映射。`installation` 记录安装结果。`actions` 按诊断码和包名去重，`diagnostics` 保留所有细节。发生参数或加载错误时，先处理顶层 `error` 字段。

`prepare` 有错误诊断会返回 1。其他命令配合 `--strict` 可将错误变成非零退出码。警告本身不会让严格检查失败。请求写配置时如候选入口缺失，`init` 也返回 1。[在浏览器里读取 doctor 报告](./diagnostics.md#report)
