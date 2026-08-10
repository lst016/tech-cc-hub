# task-board

tech-cc-hub 任务面板插件（Agent Plugins + legacy Surface）。

## 能力

- Activity Rail「任务」Surface：Teambition / 飞书项目双数据源
- 项目 → 本地仓库映射（插件 JSON 存储，首次可从宿主旧库导入）
- 执行选中任务：经 Hub bridge `session.start` 启动落地会话
- MCP tools：`task_board_get_summary` / `task_board_list_bindings` / `task_board_upsert_binding` / `task_board_execute`

## 包格式

- 根 `plugin.json`：Agent Plugins v1 规范入口
- `.codex-plugin/plugin.json`：当前宿主发现仍需要
- `tech-cc-hub.plugin.json`：legacy browser-view Surface 启动（`window.openai` 未落地前）
- `mcp.json` / `.mcp.json`：插件 MCP
- `skills/`：执行与 Bug 子集技能
- `io.tech-cc-hub/ui/`：Surface UI

## 使用方式

宿主发现 `plugins/task-board` 后，会为每个会话自动钉住 Activity Rail「任务」标签（legacy Surface）。

也可：

```bash
node ./bin/task-board.mjs start --port 43227
```

## 来源说明

从宿主内置 `TaskBoardPage` + `teambtion-task` 迁出。WOO 凭据与飞书 MCP 配置仍经宿主 bridge 注入（不落插件包内）。内置 ActivityRail `tasks` tab 与 `tech-cc-hub-task` MCP 开关已移除。
