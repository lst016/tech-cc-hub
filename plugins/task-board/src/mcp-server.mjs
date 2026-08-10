import readline from "node:readline";
import {
  executeTask,
  getBoardSummary,
  listBindings,
  upsertWorkspaceMap,
} from "./board-service.mjs";

function respond(id, result) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`);
}

function respondError(id, error) {
  process.stdout.write(`${JSON.stringify({
    jsonrpc: "2.0",
    id,
    error: {
      code: -32000,
      message: error instanceof Error ? error.message : String(error),
    },
  })}\n`);
}

const tools = [
  {
    name: "task_board_get_summary",
    description: "Fetch Teambition or Feishu Project task board summary for the current user.",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["tb", "feishu-project"] },
      },
    },
  },
  {
    name: "task_board_list_bindings",
    description: "List project → local workspace mappings managed by the task-board plugin.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "task_board_upsert_binding",
    description: "Create or update a project workspace mapping.",
    inputSchema: {
      type: "object",
      required: ["projectId", "workspaceCwd"],
      properties: {
        provider: { type: "string", enum: ["tb", "feishu-project"] },
        projectId: { type: "string" },
        projectName: { type: "string" },
        workspaceCwd: { type: "string" },
        label: { type: "string" },
        isDefault: { type: "boolean" },
      },
    },
  },
  {
    name: "task_board_execute",
    description: "Start a Hub session to execute a selected board task with the v2 local/Bug subset prompt.",
    inputSchema: {
      type: "object",
      required: ["task"],
      properties: {
        provider: { type: "string", enum: ["tb", "feishu-project"] },
        scope: { type: "string", enum: ["executing", "defects", "bug-remarks", "task-types", "deadline-reasons", "web-page-types"] },
        task: { type: "object" },
        workspace: { type: "object" },
        cwd: { type: "string" },
      },
    },
  },
];

async function handle(method, params = {}) {
  if (method === "initialize") {
    return {
      protocolVersion: params.protocolVersion || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "task-board", version: "1.0.0" },
    };
  }
  if (method === "tools/list") return { tools };
  if (method === "tools/call") {
    const name = params.name;
    const args = params.arguments || {};
    let result;
    if (name === "task_board_get_summary") {
      result = await getBoardSummary(args.provider || "tb");
    } else if (name === "task_board_list_bindings") {
      result = { bindings: await listBindings() };
    } else if (name === "task_board_upsert_binding") {
      result = { bindings: await upsertWorkspaceMap(args) };
    } else if (name === "task_board_execute") {
      result = await executeTask(args);
    } else {
      throw new Error(`Unknown tool: ${name}`);
    }
    return {
      content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
    };
  }
  if (method === "notifications/initialized") return {};
  throw new Error(`Unsupported method: ${method}`);
}

export async function runMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    if (message.method?.startsWith("notifications/")) continue;
    try {
      const result = await handle(message.method, message.params || {});
      if (message.id !== undefined) respond(message.id, result);
    } catch (error) {
      if (message.id !== undefined) respondError(message.id, error);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("mcp-server.mjs")) {
  runMcpServer().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
