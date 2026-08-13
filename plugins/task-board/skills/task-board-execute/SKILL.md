---
name: task-board-execute
description: Execute a Teambition or Feishu Project board task with the workflow-doc-to-code-v2 local subset. Use when the user asks to run a selected task-board item, start requirement落地, or follow the task panel execute flow.
---

# Task Board Execute

## When to use

- User clicks or asks to execute a selected task from the task-board plugin.
- Provider is Teambition (`tb`) or Feishu Project (`feishu-project`).
- Scope is normal requirement / story work, not defect-only Bug subset.

## Rules

1. Stay inside the mapped local workspace. Do not switch repositories.
2. Follow `workflow-doc-to-code-v2` **local subset**.
3. For Feishu Project: write back with official Feishu Project MCP tools when available.
4. Never call Teambition `_authed` writeback tools for Feishu Project tasks.
5. Skip unrelated mass work-item creation / IM reporting phases.
6. Phase 12 UI testing must use the tech-cc-hub built-in browser (`mcp__tech-cc-hub-browser__*`). The user's Chrome is only a login-state source through `login-state-assistant`.
7. Do not launch or connect external Chrome, Chrome DevTools, Playwright external browsers, or external browser MCPs for workflow testing. If the built-in browser or login bridge is unavailable, report `blocked`.

## Output

Report workspace confirmation, feature list, impact assessment, then wait for confirmation before code changes unless the user already approved.
