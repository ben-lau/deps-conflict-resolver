# 版本记录

文档跟随 `main` 构建。首页版本号来自仓库的 `package.json`。以下按[变更日志](https://github.com/ben-lau/deps-conflict-resolver/blob/main/CHANGELOG.md)中的顺序列出版本，点击版本可查看对应提交。重要的设计变动和迁移说明见[迭代与取舍](./history.md)。

<script setup>
import Releases from './.vitepress/theme/Releases.vue'
</script>

<Releases />

## 验证尚未发版的改动

通过 CI 后，PR 评论和工作流摘要里可以找到预览包安装命令。复现问题时使用对应提交的 SHA。`@main` 可能仍指向前一次成功的预览，测试完毕后恢复正式版本和锁文件。

[预览包列表](https://pkg.pr.new/~/ben-lau/deps-conflict-resolver) · [npm 正式版本](https://www.npmjs.com/package/deps-conflict-resolver)
