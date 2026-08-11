import assert from "node:assert/strict";
import test from "node:test";

import {
  BUILTIN_MCP_SERVERS,
  DEFAULT_ENABLED_BUILTIN_MCP_SERVER_NAMES,
  buildNextBuiltinMcpServerEnabledConfig,
  buildBuiltinMcpPromptHints,
  filterEnabledBuiltinMcpServerNames,
  listBuiltinMcpCapabilities,
  listConfigurableBuiltinMcpServerInfos,
  listBuiltinMcpServerInfos,
  listBuiltinMcpToolNames,
  resolveEnabledBuiltinMcpServerNames,
} from "../../src/shared/builtin-mcp-registry.js";

test("built-in MCP registry drives the settings list", () => {
  const serverInfos = listBuiltinMcpServerInfos();
  const registryNames = BUILTIN_MCP_SERVERS.map((server) => server.name);

  assert.deepEqual(serverInfos.map((server) => server.name), registryNames);
  assert.equal(registryNames.includes("tech-cc-hub-idea"), true);
  assert.equal(serverInfos.every((server) => server.type === "builtin" && server.command === "builtin"), true);
});

test("internally managed login MCP stays enabled but is hidden from settings", () => {
  const configurableServerNames = listConfigurableBuiltinMcpServerInfos().map((server) => server.name);
  const enabledNames = resolveEnabledBuiltinMcpServerNames({
    mcp: {
      builtin: {
        schemaVersion: 3,
        enabledServers: ["tech-cc-hub-browser"],
      },
    },
  });
  const nextConfig = buildNextBuiltinMcpServerEnabledConfig(
    {},
    "tech-cc-hub-login",
    false,
  );

  assert.equal(configurableServerNames.includes("tech-cc-hub-login"), false);
  assert.equal(enabledNames.includes("tech-cc-hub-login"), true);
  assert.equal(resolveEnabledBuiltinMcpServerNames(nextConfig).includes("tech-cc-hub-login"), true);
});

test("capability catalog is registry-derived and distinguishes disabled from on-demand tools", () => {
  const config = {
    mcp: {
      builtin: {
        schemaVersion: 3,
        enabledServers: ["tech-cc-hub-browser"],
      },
    },
  };
  const catalog = listBuiltinMcpCapabilities(config, { platform: "win32" });
  const browser = catalog.find((capability) => capability.name === "tech-cc-hub-browser");
  const figma = catalog.find((capability) => capability.name === "tech-cc-hub-figma");
  const login = catalog.find((capability) => capability.name === "tech-cc-hub-login");

  assert.equal(catalog.some((capability) => capability.name === "tech-cc-hub-capability-catalog"), false);
  assert.equal(browser?.enabled, true);
  assert.equal(browser?.availability, "available_on_demand");
  assert.ok((browser?.toolCount ?? 0) > 0);
  assert.equal(browser?.toolNames, undefined);
  assert.equal(figma?.enabled, false);
  assert.equal(figma?.availability, "disabled");
  assert.equal(login?.enabled, true);
  assert.equal(login?.alwaysEnabled, true);
  assert.equal(login?.authentication.kind, "browser_session");

  const selected = listBuiltinMcpCapabilities(config, {
    platform: "win32",
    serverNames: ["tech-cc-hub-browser"],
    includeToolNames: true,
  });
  assert.deepEqual(selected.map((capability) => capability.name), ["tech-cc-hub-browser"]);
  assert.equal(selected[0]?.toolNames?.includes("browser_open_page"), true);
});

test("built-in MCP defaults keep heavy optional servers opt-in", () => {
  const serverInfos = listBuiltinMcpServerInfos();
  const enabledNames = serverInfos.filter((server) => server.enabled).map((server) => server.name);

  assert.deepEqual(enabledNames, [...DEFAULT_ENABLED_BUILTIN_MCP_SERVER_NAMES]);
  assert.equal(enabledNames.includes("tech-cc-hub-browser"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-admin"), false);
  assert.equal(enabledNames.includes("tech-cc-hub-woo"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-design"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-cron"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-plan"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-knowledge"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-image"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-figma"), false);
  assert.equal(enabledNames.includes("tech-cc-hub-idea"), false);
  assert.equal(enabledNames.includes("tech-cc-hub-dbmanage"), false);
});

test("built-in MCP enabled list can be persisted and used to filter runtime servers", () => {
  const nextConfig = buildNextBuiltinMcpServerEnabledConfig({}, "tech-cc-hub-figma", true);
  const enabledNames = resolveEnabledBuiltinMcpServerNames(nextConfig);

  assert.equal(enabledNames.includes("tech-cc-hub-figma"), true);
  assert.equal(enabledNames.includes("tech-cc-hub-idea"), false);
  assert.deepEqual(
    filterEnabledBuiltinMcpServerNames([
      "tech-cc-hub-browser",
      "tech-cc-hub-figma",
      "tech-cc-hub-idea",
    ], nextConfig),
    ["tech-cc-hub-browser", "tech-cc-hub-figma"],
  );
});

test("built-in MCP migration applies the current defaults to an unversioned legacy config", () => {
  const enabledNames = resolveEnabledBuiltinMcpServerNames({
    mcp: {
      builtin: {
        enabledServers: [
          "tech-cc-hub-browser",
          "tech-cc-hub-admin",
          "tech-cc-hub-design",
          "tech-cc-hub-cron",
          "tech-cc-hub-plan",
          "tech-cc-hub-knowledge",
        ],
      },
    },
  });

  assert.deepEqual(enabledNames, [
    "tech-cc-hub-capability-catalog",
    ...DEFAULT_ENABLED_BUILTIN_MCP_SERVER_NAMES,
  ]);
  assert.equal(enabledNames.includes("tech-cc-hub-admin"), false);
});

test("built-in MCP migration adds Woo to the previous version default", () => {
  const enabledNames = resolveEnabledBuiltinMcpServerNames({
    mcp: {
      builtin: {
        schemaVersion: 2,
        enabledServers: [
          "tech-cc-hub-browser",
          "tech-cc-hub-admin",
          "tech-cc-hub-design",
          "tech-cc-hub-cron",
          "tech-cc-hub-plan",
          "tech-cc-hub-knowledge",
          "tech-cc-hub-image",
        ],
      },
    },
  });

  assert.deepEqual(enabledNames, [
    "tech-cc-hub-capability-catalog",
    ...DEFAULT_ENABLED_BUILTIN_MCP_SERVER_NAMES,
  ]);
});

test("versioned built-in MCP config preserves an explicit image tool disable", () => {
  const enabledNames = resolveEnabledBuiltinMcpServerNames({
    mcp: {
      builtin: {
        schemaVersion: 2,
        enabledServers: [
          "tech-cc-hub-browser",
          "tech-cc-hub-admin",
          "tech-cc-hub-design",
          "tech-cc-hub-cron",
          "tech-cc-hub-plan",
          "tech-cc-hub-knowledge",
        ],
      },
    },
  });

  assert.equal(enabledNames.includes("tech-cc-hub-image"), false);
  assert.equal(enabledNames.includes("tech-cc-hub-woo"), false);
});

test("built-in MCP registry contains displayable tool metadata", () => {
  for (const server of BUILTIN_MCP_SERVERS) {
    assert.ok(server.description.trim(), `${server.name} needs a description`);
    assert.ok(server.highlights.length > 0, `${server.name} needs highlights`);
    assert.ok(server.toolGroups.length > 0, `${server.name} needs at least one tool group`);
    assert.ok(server.toolGroups.some((group) => group.tools.length > 0), `${server.name} needs listed tools`);
  }
});

test("built-in MCP registry assigns every server to a settings category", () => {
  const categories = new Set(BUILTIN_MCP_SERVERS.map((server) => server.category));
  const adminServer = BUILTIN_MCP_SERVERS.find((server) => server.name === "tech-cc-hub-admin");

  assert.deepEqual([...categories].sort(), ["general", "planning", "programming"]);
  assert.equal(BUILTIN_MCP_SERVERS.every((server) => Boolean(server.category)), true);
  assert.equal(adminServer?.category, "planning");
});

test("built-in MCP registry tool names stay unique", () => {
  const toolNames = listBuiltinMcpToolNames({ platform: "win32" });
  const uniqueToolNames = new Set(toolNames);

  assert.equal(uniqueToolNames.size, toolNames.length);
  assert.equal(toolNames.includes("idea_status"), true);
  assert.equal(toolNames.includes("idea_open"), true);
  assert.equal(toolNames.includes("idea_run"), true);
  assert.equal(toolNames.includes("idea_restart"), true);
  assert.equal(toolNames.includes("idea_read_logs"), true);
  assert.equal(toolNames.includes("idea_focus"), true);
  assert.equal(toolNames.includes("idea_wait_ready"), true);
  assert.equal(toolNames.includes("figma_get_design_playbook"), true);
  assert.equal(toolNames.includes("figma_audit_design"), true);
  assert.equal(toolNames.includes("figma_match_ui_nodes"), true);
  assert.equal(toolNames.includes("browser_fetch_logs"), true);
  assert.equal(toolNames.includes("browser_http_request"), true);
  assert.equal(toolNames.includes("browser_extract_canvas"), true);
  assert.equal(toolNames.includes("browser_wait_canvas"), true);
  assert.equal(toolNames.includes("browser_extract_terminal"), false);
  assert.equal(toolNames.includes("design_lint_visual_parity"), false);
  assert.equal(toolNames.includes("update_scheduled_task"), true);
  assert.equal(toolNames.includes("image_generate"), true);
  assert.equal(toolNames.includes("woo_get_current_user"), true);
  assert.equal(toolNames.includes("woo_search_metadata"), true);
  assert.equal(toolNames.includes("login_get_session"), true);
  assert.equal(toolNames.includes("login_pull"), true);
});

test("built-in MCP registry hides Windows-only IDEA tools on macOS", () => {
  const toolNames = listBuiltinMcpToolNames({ platform: "darwin" });

  assert.equal(toolNames.includes("idea_status"), true);
  assert.equal(toolNames.includes("idea_open"), true);
  assert.equal(toolNames.includes("idea_run"), true);
  assert.equal(toolNames.includes("idea_restart"), false);
  assert.equal(toolNames.includes("idea_read_logs"), false);
  assert.equal(toolNames.includes("idea_focus"), true);
  assert.equal(toolNames.includes("idea_wait_ready"), true);
});

test("built-in MCP prompt hints are sourced from the registry", () => {
  const hints = buildBuiltinMcpPromptHints(undefined, { platform: "win32" });

  assert.match(hints, /mcp__tech-cc-hub-idea__idea_status/);
  assert.match(hints, /mcp__tech-cc-hub-idea__idea_wait_ready/);
  assert.match(hints, /mcp__tech-cc-hub-idea__idea_restart/);
  assert.match(hints, /mcp__tech-cc-hub-idea__idea_read_logs/);
  assert.match(hints, /Run Configuration/);
  assert.match(hints, /正在运行的日志/);
  assert.match(hints, /Only use mcp__tech-cc-hub-idea__idea_run when the user explicitly asks/);
  assert.match(hints, /java -jar/);
});

test("built-in MCP prompt hints avoid Windows-only IDEA routing on macOS", () => {
  const hints = buildBuiltinMcpPromptHints(undefined, { platform: "darwin" });

  assert.match(hints, /mcp__tech-cc-hub-idea__idea_status/);
  assert.match(hints, /mcp__tech-cc-hub-idea__idea_wait_ready/);
  assert.doesNotMatch(hints, /mcp__tech-cc-hub-idea__idea_restart/);
  assert.doesNotMatch(hints, /mcp__tech-cc-hub-idea__idea_read_logs/);
});

test("built-in Figma MCP hints include the child component development workflow", () => {
  const hints = buildBuiltinMcpPromptHints(["tech-cc-hub-figma"]);

  assert.match(hints, /Figma component workflow rule/);
  assert.match(hints, /Figma genericity rule/);
  assert.match(hints, /component backlog/);
  assert.match(hints, /exactly one component in_progress/);
  assert.match(hints, /reference tuple/);
  assert.match(hints, /design_compare_element_to_reference/);
});

test("built-in Woo MCP hints preserve the metadata and credential boundaries", () => {
  const hints = buildBuiltinMcpPromptHints(["tech-cc-hub-woo"]);

  assert.match(hints, /woo_search_metadata/);
  assert.match(hints, /WOO_LOGIN_REQUIRED/);
  assert.match(hints, /do not return business table rows/i);
  assert.doesNotMatch(hints, /accessToken|refreshToken/);
});

test("built-in login MCP hints route agents to the one-step Chrome session tool", () => {
  const hints = buildBuiltinMcpPromptHints(["tech-cc-hub-login"]);

  assert.match(hints, /mcp__tech-cc-hub-login__login_get_session/);
  assert.match(hints, /already logged[- ]in Chrome|Chrome 已登录/i);
  assert.match(hints, /cookie.*must not.*(?:print|回显)/i);
});

test("knowledge MCP hints prioritize retrieval over reindexing", () => {  const knowledgeServer = BUILTIN_MCP_SERVERS.find((server) => server.name === "tech-cc-hub-knowledge");
  assert.ok(knowledgeServer);

  const toolNames = knowledgeServer.toolGroups.flatMap((group) => group.tools.map((tool) => tool.name));
  assert.equal(toolNames.includes("knowledge_search"), false);
  assert.equal(toolNames.includes("knowledge_index"), false);
  assert.ok(toolNames.indexOf("codegraph_status") < toolNames.indexOf("memory_update"));
  assert.ok(toolNames.includes("codegraph_sync"));
  assert.ok(toolNames.includes("codegraph_search"));
  assert.ok(toolNames.includes("codegraph_context"));
  assert.ok(toolNames.includes("codegraph_impact"));
  assert.ok(toolNames.includes("memory_update"));

  const hints = (knowledgeServer.promptHints ?? []).join("\n");
  assert.match(hints, /codegraph_search.*codegraph_context/s);
  assert.match(hints, /\.tech\/codegraph/);
  assert.match(hints, /fast-path only/);
  assert.match(hints, /do not auto-initialize.*incremental sync/s);
  assert.match(hints, /before broad `Read`\/`Grep`\/`Glob`\/`Task`/);
  assert.match(hints, /codegraph_sync mode=index only for explicit refresh\/indexing requests/);
});
