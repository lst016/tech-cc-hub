import test from "node:test";
import assert from "node:assert/strict";

import type { BuiltinMcpServerName } from "../../src/shared/builtin-mcp-registry.js";
import { resolveRuntimeEfficiencyProfile } from "../../src/electron/libs/runtime-efficiency.js";
import {
  applyStickyBuiltinMcpServersToProfile,
  mergeStickyBuiltinMcpServerNames,
} from "../../src/electron/libs/runner/sticky-mcp-servers.js";

const BASE_BUILTIN_MCP_SERVERS = [
  "tech-cc-hub-admin",
  "tech-cc-hub-plan",
  "tech-cc-hub-knowledge",
  "tech-cc-hub-woo",
  "tech-cc-hub-login",
] as const;

const FIGMA_VISUAL_BUILTIN_MCP_SERVERS = [
  ...BASE_BUILTIN_MCP_SERVERS,
  "tech-cc-hub-browser",
  "tech-cc-hub-design",
  "tech-cc-hub-figma",
] as const;

test("runner keeps stateful visual MCP servers available on later turns", () => {
  const leanProfile = resolveRuntimeEfficiencyProfile({
    prompt: "continue the implementation",
  });
  const activeVisualServers = new Set<BuiltinMcpServerName>([
    "tech-cc-hub-admin",
    "tech-cc-hub-plan",
    "tech-cc-hub-knowledge",
    "tech-cc-hub-woo",
    "tech-cc-hub-browser",
    "tech-cc-hub-design",
    "tech-cc-hub-figma",
  ]);

  const profile = applyStickyBuiltinMcpServersToProfile(leanProfile, [activeVisualServers]);

  assert.deepEqual(profile.builtinMcpServers, FIGMA_VISUAL_BUILTIN_MCP_SERVERS);
  assert.equal(profile.includeBrowserPrompt, true);
  assert.equal(profile.includeDesignPrompt, true);
  assert.equal(profile.includePartialMessages, true);
  assert.equal(profile.includeClaudeCompatPrompt, true);
});

test("runner keeps cron MCP available for follow-up turns but still drops unrelated utility servers", () => {
  const nextServerNames: BuiltinMcpServerName[] = [
    "tech-cc-hub-admin",
    "tech-cc-hub-plan",
    "tech-cc-hub-knowledge",
    "tech-cc-hub-woo",
  ];
  const activeUtilityServers = new Set<BuiltinMcpServerName>([
    "tech-cc-hub-cron",
    "tech-cc-hub-idea",
  ]);

  assert.deepEqual(mergeStickyBuiltinMcpServerNames(nextServerNames, [activeUtilityServers]), [
    ...nextServerNames,
    "tech-cc-hub-cron",
  ]);
});

test("runner keeps first-turn plain prompts on the base MCP surface", () => {
  const leanProfile = resolveRuntimeEfficiencyProfile({
    prompt: "explain this helper",
  });

  assert.deepEqual(applyStickyBuiltinMcpServersToProfile(leanProfile, []).builtinMcpServers, BASE_BUILTIN_MCP_SERVERS);
});
