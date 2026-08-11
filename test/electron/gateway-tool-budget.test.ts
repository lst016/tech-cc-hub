import assert from "node:assert/strict";
import test from "node:test";

import {
  applyAnthropicToolBudget,
  BROWSER_WORKING_SET_TOOL_NAMES,
  parseGatewayToolArrayMaximum,
} from "../../src/electron/libs/anthropic/gateway-tool-budget.js";

function mcpTool(server: string, name: string, description = ""): Record<string, unknown> {
  return {
    name: `mcp__${server}__${name}`,
    description,
    input_schema: { type: "object", properties: {} },
  };
}

function deferredMcpTool(toolName: string): Record<string, unknown> {
  return {
    name: toolName,
    description: `Deferred ${toolName}`,
    defer_loading: true,
    input_schema: { type: "object", properties: {} },
  };
}

test("keeps core, ToolSearch, explicitly requested, and previously used tools inside a gateway budget", () => {
  const tools = [
    { name: "Read", input_schema: { type: "object", properties: {} } },
    { name: "ToolSearch", input_schema: { type: "object", properties: {} } },
    mcpTool("github", "get_pull_request", "Read a GitHub pull request"),
    mcpTool("figma", "get_design", "Read a Figma design"),
    ...Array.from({ length: 10 }, (_, index) => mcpTool("noise", `tool_${index}`, "Unrelated integration")),
  ];
  const result = applyAnthropicToolBudget({
    tools,
    messages: [
      {
        role: "assistant",
        content: [{ type: "tool_use", name: "mcp__github__get_pull_request", input: {} }],
      },
      { role: "user", content: "Use the Figma MCP to review this design." },
    ],
  }, 4) as { payload: { tools: Array<{ name: string }> }; applied: boolean };

  assert.equal(result.applied, true);
  assert.deepEqual(result.payload.tools.map((tool) => tool.name), [
    "Read",
    "ToolSearch",
    "mcp__github__get_pull_request",
    "mcp__figma__get_design",
  ]);
});

test("preserves original tool order after relevance ranking", () => {
  const result = applyAnthropicToolBudget({
    tools: [
      mcpTool("zeta", "unrelated"),
      { name: "Read", input_schema: { type: "object", properties: {} } },
      mcpTool("github", "get_issue"),
      { name: "ToolSearch", input_schema: { type: "object", properties: {} } },
    ],
    messages: [{ role: "user", content: "Inspect mcp__github__get_issue" }],
  }, 3) as { payload: { tools: Array<{ name: string }> } };

  assert.deepEqual(result.payload.tools.map((tool) => tool.name), [
    "Read",
    "mcp__github__get_issue",
    "ToolSearch",
  ]);
});

test("does not change a request that is already within the gateway budget", () => {
  const payload = {
    tools: [mcpTool("github", "get_issue")],
    messages: [{ role: "user", content: "continue" }],
  };
  const result = applyAnthropicToolBudget(payload, 128);

  assert.equal(result.applied, false);
  assert.equal(result.payload, payload);
  assert.equal(result.originalToolCount, 1);
});

test("extracts the explicit tools array ceiling from gateway errors", () => {
  assert.equal(parseGatewayToolArrayMaximum({
    error: { message: "Invalid 'tools': array too long. Expected an array with maximum length 128, but got 166." },
  }), 128);
  assert.equal(parseGatewayToolArrayMaximum("validation failed"), null);
});

test("keeps a materialized browser and image-recognition working set after BrowserView is used", () => {
  const browserWorkingSet = BROWSER_WORKING_SET_TOOL_NAMES.map(deferredMcpTool);
  const result = applyAnthropicToolBudget({
    tools: [
      { name: "ToolSearch", input_schema: { type: "object", properties: {} } },
      ...browserWorkingSet,
      ...Array.from({ length: 20 }, (_, index) => mcpTool("noise", `tool_${index}`)),
    ],
    messages: [
      {
        role: "assistant",
        content: [{ type: "tool_use", name: "mcp__tech-cc-hub-browser__browser_get_state", input: {} }],
      },
      { role: "user", content: "continue" },
    ],
  }, BROWSER_WORKING_SET_TOOL_NAMES.length + 1) as {
    payload: { tools: Array<Record<string, unknown>> };
    applied: boolean;
    browserWorkingSetActive: boolean;
    materializedToolNames: string[];
  };

  assert.equal(result.applied, true);
  assert.equal(result.browserWorkingSetActive, true);
  assert.deepEqual(result.materializedToolNames, [...BROWSER_WORKING_SET_TOOL_NAMES]);
  assert.deepEqual(result.payload.tools.map((tool) => tool.name), [
    "ToolSearch",
    ...BROWSER_WORKING_SET_TOOL_NAMES,
  ]);
  for (const tool of result.payload.tools) {
    if (typeof tool.name === "string" && BROWSER_WORKING_SET_TOOL_NAMES.includes(tool.name as typeof BROWSER_WORKING_SET_TOOL_NAMES[number])) {
      assert.equal("defer_loading" in tool, false);
    }
  }
});
