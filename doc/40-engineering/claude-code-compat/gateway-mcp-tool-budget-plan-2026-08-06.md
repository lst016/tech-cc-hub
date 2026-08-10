---
title: Gateway MCP Tool Budget
status: in-progress
date: 2026-08-06
owners:
  - tech-cc-hub Core
---

# Gateway MCP Tool Budget

## Problem

The application connects external MCP servers through the Claude Agent SDK. Each
server's tools are expanded into the Anthropic-compatible `tools` request array.
The Boke SOL gateway rejects a request once that array exceeds 128 entries. A
Codex profile can accept the same workload because it uses a separate upstream
route; a shared model name does not make the two gateway contracts equivalent.

The local compatibility proxy currently normalizes the entire array and forwards
it unchanged. The rejection therefore happens before the model can make a
ToolSearch call.

## Goals

- Hide a known, recoverable `tools`-array limit from the user.
- Preserve core tools, tools already used in the session, explicit tool/server
  references, and task-relevant MCP tools.
- Never use a positional `slice(0, 128)` as a tool-selection policy.
- Keep the change provider-neutral: learn a limit only when an upstream gateway
  explicitly reports one.
- Do not treat request-time selection as an authorization boundary; existing
  permission checks continue to decide whether a tool can execute.

## Phase 1: transparent gateway recovery

```text
Agent SDK -> full tool array -> compatibility proxy -> gateway
                                     | 400 + maximum length N
                                     v
                         rank tools locally and retain <= N
                                     |
                                     v
                         retry once; cache N for this profile/process
```

The selector prioritizes, in order:

1. Provider-defined tools with no client-side name.
2. Tools used earlier in the conversation.
3. `ToolSearch`.
4. Claude Code core tools (non-`mcp__...` names).
5. A tool or MCP server explicitly named in the latest user message.
6. Terms from the latest user request that match a tool name, server name, or
   description.

The selected items retain their original request order to minimise behavioural
and cache churn. The proxy logs only counts and the number of affected MCP
servers, never prompt or schema content.

The first over-limit request is safe to retry because the upstream returned 400
before any model turn or tool execution. The learned maximum is held in memory
for the API profile so subsequent requests are constrained before they reach the
gateway. Restarting the application clears this cache, allowing a changed
gateway contract to be detected again.

## Phase 2: MCP catalog and explicit routing

Phase 1 unblocks the gateway but cannot make an omitted tool discoverable by a
provider that does not support native deferred tools. The next implementation
adds a local MCP catalog and a single discovery tool:

```text
all MCP tools -> local metadata catalog -> discover_tools(query)
                                      -> session allowlist update
                                      -> next request receives the new tool set
```

The catalog contains names, descriptions, input summaries, source MCP server,
and required permission class. It must not return credentials or raw server
configuration. `discover_tools` is a local control-plane operation; actual MCP
calls still pass through the existing permission policy.

For MCP servers with very large individual tool sets, introduce a local MCP
facade whose `tools/list` response is session-allowlisted and whose `tools/call`
forwards only allowed calls to the source MCP server. This is necessary because
server-level enablement alone cannot cap a single large server.

## Observability and rollout

- Emit a structured `tool-budget` warning with `profileId`, provider, model,
  source (`discovered-limit` or `learned-limit`), original count, retained count,
  ceiling, and affected-MCP-server count.
- Compare the final outgoing `tools.length` in the Codex and gateway routes
  before inferring that Codex is using ToolSearch.
- Add a settings-facing diagnostic in Phase 2 showing the learned limit and the
  last selected/dropped MCP groups.
- If the retry also fails, return the gateway's second response unchanged; do
  not repeat requests or silently execute an alternate model.

## Verification

- Unit tests cover gateway-limit parsing, no-op requests, priority selection,
  and order stability.
- Electron typecheck verifies the proxy and new pure selector compile together.
- A manual run with more than 128 MCP tools must show one transparent retry,
  then a successful gateway request containing at most the reported maximum.

## Non-goals

- Replacing the Claude Agent SDK or the existing MCP permission model.
- Assuming Claude native Tool Search solves a third-party gateway's request
  validation limit. Native deferred tools are still included in the top-level
  `tools` array in Anthropic's API contract.
- Persisting an inferred upstream limitation until the setting and reset UX are
  available.
