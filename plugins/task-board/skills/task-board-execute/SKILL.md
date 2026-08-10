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

## Output

Report workspace confirmation, feature list, impact assessment, then wait for confirmation before code changes unless the user already approved.
