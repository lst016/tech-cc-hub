import assert from "node:assert/strict";
import test from "node:test";

import {
  applyAnthropicToolBudget,
  parseGatewayToolArrayMaximum,
} from "../../src/electron/libs/anthropic/gateway-tool-budget.js";

function mcpTool(server: string, name: string, description = ""): Record<string, unknown> {
  return {
    name: `mcp__${server}__${name}`,
    description,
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
