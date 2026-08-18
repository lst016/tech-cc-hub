# 知识库上游源码来源

- 上游仓库：https://github.com/CherryHQ/cherry-studio.git
- 固定提交：`56821db891812fa29435a2b568e20680cde65676`
- 界面基线：`v1.7.0`（对应用户指定截图中的经典知识库布局）
- 上游许可证：AGPL-3.0-only
- 目标基线：`main@b2a23ee59eb1056bdb191953488265aca4c97161`
- 用户已确认接受 AGPL-3.0 要求并执行直接源码移植。

知识库领域逻辑、数据结构、索引、任务、检索和 Agent 工具直接来自固定提交。经典知识库页面的 23 个运行文件直接固定在 `vendor/knowledge-base/upstream-v1-7/`；项目侧只允许路径、Electron IPC、宿主生命周期、模型调用、路由、打包和 DESIGN.md token 适配。

唯一产品路径差异：上游知识库内部的 `.cherry/index.sqlite` 在本项目统一映射为 `.tech/index.sqlite`。这是常量级适配，索引 schema 和行为保持不变。

本知识库是全新线路，与 CodeGraph、MemoryRepository、RepoWiki 和 workspace `.tech` 的数据库、任务、服务、工具、权限及 UI 完全隔离。

所有本地目录名和文件名使用中性知识库命名，不携带上游品牌名称。品牌归属只保留在来源说明正文和 manifest 元数据中。
