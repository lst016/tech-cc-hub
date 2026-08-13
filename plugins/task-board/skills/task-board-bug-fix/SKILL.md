---
name: task-board-bug-fix
description: Fix a Teambition or Feishu Project defect using the workflow-doc-to-code-v2 Bug subset and local bug-logs archive. Use when executing task-board defects or bug-like tasks.
---

# Task Board Bug Fix

## When to use

- Task board defect section execution.
- Bug-like Teambition tasks.
- Feishu Project issue / 缺陷 items.

## Rules

1. Stay inside the mapped local workspace.
2. Follow Bug subset: mandatory Phase 8.5 historical bug-logs review and Phase 9.5 archive write.
3. Prefer `.tech/bug-logs/{taskId}.md`; if `.tech/` is absent, fall back to root `bug-logs/`.
4. Do not write back Teambition / Feishu library fields just to “fill forms”. Local bug-logs is the review source of truth for Feishu defects.
5. Optional Teambition bug remark writeback only when teambtion-task `_authed` tools are available and the user wants it.
6. Phase 12 UI testing must use the tech-cc-hub built-in browser (`mcp__tech-cc-hub-browser__*`); external Chrome, Chrome DevTools, and external browser MCPs are forbidden. If unavailable, report `blocked`.

## Output

Root cause, fix summary, verification notes, and the bug-logs file path.
