import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildBrowserWorkbenchPromptAppend,
  buildBuiltinMcpCapabilityCatalogPromptAppend,
  buildClaudeCodeCompatFeaturePromptAppend,
  buildClaudeCode2139FeaturePromptAppend,
  buildConnectorPromptAppend,
  buildDesignParityPromptAppend,
  buildEChartsPromptAppend,
  buildFeishuDocumentFetchPromptAppend,
  buildGlobalRuntimeSystemPromptExtAppend,
  buildHumanInteractionPromptAppend,
  buildToolCallOptimizationPromptAppend,
  extractFeishuDocumentUrls,
} from "../../src/electron/libs/system-prompt-presets.js";

test("human interaction prompt routes every blocking user dependency through AskUserQuestion", () => {
  const prompt = buildHumanInteractionPromptAppend();

  assert.match(prompt, /AskUserQuestion/);
  assert.match(prompt, /choice, confirmation, missing information, or user action/);
  assert.match(prompt, /Do not merely say that you are waiting/);
  assert.match(prompt, /any UI, browser, IDE, terminal, or external system/);

  const runnerSource = readFileSync("src/electron/libs/runner/runner.ts", "utf8");
  assert.match(runnerSource, /buildHumanInteractionPromptAppend\(\)/);
});

test("ECharts prompt teaches the standalone directive and switch-friendly explicit data", () => {
  const prompt = buildEChartsPromptAppend();

  assert.match(prompt, /:::echarts/);
  assert.match(prompt, /严格 JSON/);
  assert.match(prompt, /series\.data/);
  assert.match(prompt, /xAxis\.data/);
  assert.match(prompt, /HTML formatter/);
  assert.doesNotMatch(prompt, /MCP|```echarts/);

  const runnerSource = readFileSync("src/electron/libs/runner/runner.ts", "utf8");
  assert.match(runnerSource, /buildEChartsPromptAppend\(\)/);
});

test("browser prompt encourages fetch log capture for API evidence", () => {
  const prompt = buildBrowserWorkbenchPromptAppend();

  assert.match(prompt, /fetch\/XHR capture/);
  assert.match(prompt, /browser_get_state/);
  assert.match(prompt, /Authenticated URL rule/);
  assert.match(prompt, /task\/doc systems/);
  assert.match(prompt, /Do not use WebFetch first/);
  assert.match(prompt, /WebFetch fallback rule/);
  assert.match(prompt, /redirect to another host/);
  assert.match(prompt, /Current BrowserView first/);
  assert.match(prompt, /Do not run npm run dev or open a new local page/);
  assert.match(prompt, /browser_fetch_logs/);
  assert.match(prompt, /browser_http_request/);
  assert.match(prompt, /API request\/response evidence/);
  assert.match(prompt, /Evidence hierarchy rule/);
  assert.match(prompt, /successful browser_click_element/);
  assert.match(prompt, /design_capture_current_view\/design_inspect_image/);
  assert.match(prompt, /BrowserView login rule/);
  assert.match(prompt, /do not share a login session by default/);
  assert.match(prompt, /Save\/display mismatch rule/);
  assert.match(prompt, /responseJsonFields/);
  assert.match(prompt, /browser_extract_canvas/);
  assert.match(prompt, /browser_wait_canvas/);
  assert.match(prompt, /Canvas\/WebGL\/SVG/);
  assert.doesNotMatch(prompt, /Terminal canvas rule/);
  assert.match(prompt, /before screenshot|before OCR/);
});

test("tool optimization prompt keeps tool calls sparse, batched, and bounded", () => {
  const prompt = buildToolCallOptimizationPromptAppend();

  assert.match(prompt, /use tools only when/i);
  assert.match(prompt, /2\+ read-only searches/);
  assert.match(prompt, /parallel\/batched/);
  assert.match(prompt, /one bounded rg\/find\/Grep\/Glob search/);
  assert.match(prompt, /under 200 lines/);
  assert.match(prompt, /Stop exploring once the collected evidence is sufficient/);
  assert.match(prompt, /taskkill \/\/PID 1234 \/\/F/);
  assert.match(prompt, /MCP calls are direct tool calls/);
  assert.match(prompt, /never.*MCP tool.*Bash/i);
  assert.match(prompt, /ToolSearch once/);
});

test("built-in MCP inventory prompt routes catalog questions to the authoritative tool", () => {
  const prompt = buildBuiltinMcpCapabilityCatalogPromptAppend();

  assert.match(prompt, /mcp__tech-cc-hub-capability-catalog__list_builtin_capabilities/);
  assert.match(prompt, /MUST call/);
  assert.match(prompt, /Do not use ToolSearch/i);
  assert.match(prompt, /claude mcp list/i);
  assert.match(prompt, /inventory question/i);

  const runnerSource = readFileSync("src/electron/libs/runner/runner.ts", "utf8");
  assert.match(runnerSource, /buildBuiltinMcpCapabilityCatalogPromptAppend\(\)/);

  const mcpRuntimeSource = readFileSync("src/electron/libs/runner/runner-mcp-runtime.ts", "utf8");
  assert.match(mcpRuntimeSource, /withAlwaysEnabledBuiltinMcpServers/);
});

test("connector prompt teaches the OpenConnector inventory, inspect, and action flow", () => {
  const prompt = buildConnectorPromptAppend();

  assert.match(prompt, /openconnector_list_apps/);
  assert.match(prompt, /openconnector_search_actions/);
  assert.match(prompt, /always call openconnector_inspect_actions/);
  assert.match(prompt, /before the first openconnector_call_action/);
  assert.match(prompt, /exact connectionName or alias/);
  assert.match(prompt, /authorization_required/);
  assert.match(prompt, /require the user's explicit confirmation/);
});

test("Claude Code compatibility prompt includes Agent Teams guidance", () => {
  const prompt = buildClaudeCodeCompatFeaturePromptAppend();

  assert.match(prompt, /CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1/);
  assert.match(prompt, /TeamCreate/);
  assert.match(prompt, /SendMessage/);
  assert.match(prompt, /TeamDelete/);
});

test("Claude Code compatibility prompt can omit Agent Teams guidance when disabled", () => {
  const prompt = buildClaudeCodeCompatFeaturePromptAppend({ includeAgentTeamsHint: false });

  assert.doesNotMatch(prompt, /CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1/);
  assert.doesNotMatch(prompt, /TeamCreate/);
  assert.doesNotMatch(prompt, /SendMessage/);
  assert.doesNotMatch(prompt, /TeamDelete/);
});

test("Claude Code compatibility prompt makes /code-review split oversized code", () => {
  const prompt = buildClaudeCodeCompatFeaturePromptAppend();

  assert.match(prompt, /\/code-review/);
  assert.match(prompt, /split/i);
  assert.match(prompt, /oversized|large|long/i);
  assert.match(prompt, /chunk/i);
  assert.match(prompt, /summar/i);
});

test("Claude Code compatibility prompt guards workflow scripts from template interpolation", () => {
  const prompt = buildClaudeCodeCompatFeaturePromptAppend();

  assert.match(prompt, /Dynamic workflow scripts/);
  assert.match(prompt, /String\.raw/);
  assert.match(prompt, /\$\{id\}/);
  assert.match(prompt, /\$\{agentId\}/);
});

test("legacy Claude Code 2139 preset name remains an alias", () => {
  assert.equal(
    buildClaudeCode2139FeaturePromptAppend(),
    buildClaudeCodeCompatFeaturePromptAppend(),
  );
});

test("design parity prompt requires a 90 percent visual acceptance loop", () => {
  const prompt = buildDesignParityPromptAppend();

  assert.match(prompt, /Figma 90% acceptance rule/);
  assert.match(prompt, /maxDifferenceRatio <= 0\.10/);
  assert.match(prompt, /design_compare_element_to_reference/);
});

test("design parity prompt accepts direct multimodal inspection while retaining reference evidence", () => {
  const prompt = buildDesignParityPromptAppend();

  assert.match(prompt, /Figma reference-lock rule/);
  assert.match(prompt, /Direct multimodal inspection is valid/);
  assert.match(prompt, /多模态主模型可以直接读取/);
  assert.match(prompt, /qualityGate\.confidence >= 0\.75/);
  assert.match(prompt, /Figma wrong-reference recovery rule/);
  assert.match(prompt, /figma_match_ui_nodes/);
});

test("design parity prompt decomposes large Figma files into child component loops", () => {
  const prompt = buildDesignParityPromptAppend();

  assert.match(prompt, /Figma component workflow rule/);
  assert.match(prompt, /Figma genericity rule/);
  assert.match(prompt, /never implement the whole screen in one patch/);
  assert.match(prompt, /Keep exactly one component in_progress/);
  assert.match(prompt, /reference tuple/);
  assert.match(prompt, /visual constraints/);
  assert.match(prompt, /browser_inspect_styles/);
  assert.doesNotMatch(prompt, /design_lint_visual_parity/);
  assert.match(prompt, /visual\/function split rule/);
  assert.match(prompt, /maxDifferenceRatio <= 0\.10/);
});

test("design parity prompt teaches the official Figma metadata-first context workflow", () => {
  const prompt = buildDesignParityPromptAppend();

  assert.match(prompt, /get_metadata/);
  assert.match(prompt, /get_design_context/);
  assert.match(prompt, /get_screenshot/);
  assert.match(prompt, /0:1/);
  assert.match(prompt, /omit `nodeId`/);
  assert.match(prompt, /clientFrameworks/);
  assert.match(prompt, /clientLanguages/);
  assert.match(prompt, /figma-design-to-code/);
  assert.match(prompt, /skillNames/);
  assert.match(prompt, /parallel\/batched/i);

  const metadataStep = prompt.indexOf("get_metadata");
  const designContextStep = prompt.indexOf("get_design_context");
  const screenshotStep = prompt.indexOf("get_screenshot");
  assert.ok(metadataStep >= 0 && metadataStep < designContextStep);
  assert.ok(designContextStep < screenshotStep);
});

test("global runtime systemPromptExt is appended when configured", () => {
  assert.equal(
    buildGlobalRuntimeSystemPromptExtAppend({
      systemPromptExt: ["  First rule  ", "", 42, "Second rule"],
    }),
    "全局 System Prompt 扩展：\nFirst rule\nSecond rule",
  );

  assert.equal(
    buildGlobalRuntimeSystemPromptExtAppend({ systemPromptExt: "  Single rule  " }),
    "全局 System Prompt 扩展：\nSingle rule",
  );

  assert.equal(buildGlobalRuntimeSystemPromptExtAppend({}), undefined);
});

test("feishu document prompt hint routes directly to lark-cli docs fetch", () => {
  const prompt = [
    "读下这个文档：https://boke.feishu.cn/wiki/V1IgwHb6ki1sETkjO4bcOqP3nFb",
    "还有 https://boke.feishu.cn/docx/DocToken123。",
  ].join("\n");

  assert.deepEqual(extractFeishuDocumentUrls(prompt), [
    "https://boke.feishu.cn/wiki/V1IgwHb6ki1sETkjO4bcOqP3nFb",
    "https://boke.feishu.cn/docx/DocToken123",
  ]);

  const hint = buildFeishuDocumentFetchPromptAppend(prompt);

  assert.ok(hint);
  assert.match(hint, /docs \+fetch --doc "https:\/\/boke\.feishu\.cn\/wiki\/V1IgwHb6ki1sETkjO4bcOqP3nFb" --format pretty/);
  assert.match(hint, /docs \+fetch --doc "https:\/\/boke\.feishu\.cn\/docx\/DocToken123" --format pretty/);
  assert.match(hint, /不要先试 `wiki get`/);
});

test("feishu document prompt hint uses the active lark-cli profile", () => {
  const hint = buildFeishuDocumentFetchPromptAppend(
    "https://boke.feishu.cn/wiki/V1IgwHb6ki1sETkjO4bcOqP3nFb",
  );
  assert.match(hint ?? "", /lark-cli docs \+fetch/);
  assert.doesNotMatch(hint ?? "", /LARK_CLI_PROFILE|--profile/);
  assert.deepEqual(
    extractFeishuDocumentUrls("普通链接 https://example.com/docs/abc"),
    [],
  );
});
