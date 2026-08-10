import { createServer } from "./server.mjs";
import { runMcpServer } from "./mcp-server.mjs";

function parseArgs(argv) {
  const args = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = argv[index + 1];
      if (!next || next.startsWith("--")) {
        args[key] = true;
      } else {
        args[key] = next;
        index += 1;
      }
    } else {
      args._.push(token);
    }
  }
  return args;
}

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const command = args._[0] || "start";

  if (command === "mcp") {
    await runMcpServer();
    return;
  }

  if (command !== "start") {
    const error = new Error(`Unknown command: ${command}`);
    error.cliUsage = true;
    throw error;
  }

  const host = typeof args.host === "string" ? args.host : "127.0.0.1";
  const port = Number.parseInt(String(args.port || "43227"), 10) || 43227;
  const { url } = await createServer({ host, port });
  console.log(`[task-board] listening on ${url}`);
}
