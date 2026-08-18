import { app } from "electron";
import { existsSync } from "fs";
import { resolveKnowledgeWorkspacePaths } from "./knowledge-paths.js";
import { MemoryRepository } from "../memory/memory-repository.js";
import type { MemoryOverviewEntry, MemoryScope } from "../memory/memory-types.js";
import { getKnowledgeWorkspaceBinding, listKnowledgeBases } from "../knowledge-base/service.js";

type KnowledgeBaseOverviewEntry = {
  id: string;
  name: string;
  itemCount: number;
};

function groupByCategory<T extends { category: string }>(entries: T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const entry of entries) {
    const list = grouped.get(entry.category) ?? [];
    list.push(entry);
    grouped.set(entry.category, list);
  }
  return grouped;
}

function codeGraphUsageLines(indent = ""): string[] {
  return [
    `${indent}For each new user turn that needs source-code evidence, try CodeGraph as the primary code map when an index is already available: call mcp__tech-cc-hub-knowledge__codegraph_search or mcp__tech-cc-hub-knowledge__codegraph_context before broad Read/Grep/Glob/Task exploration.`,
    `${indent}Fall back to focused Read/Grep/Glob/Task immediately after CodeGraph finds no useful result, reports an unavailable/uninitialized index, or returns an error; do not retry a failed CodeGraph lookup in the same turn.`,
    `${indent}If CodeGraph is slow, times out, or says it is temporarily bypassed, stop using CodeGraph for that turn and switch to focused Read/Grep/Glob/Task; older or busy machines may make local graph retrieval slower than source search.`,
    `${indent}Do not re-read source code that codegraph_context already returned unless you need to verify a small changed range.`,
    `${indent}CodeGraph retrieval tools are fast-path only: they do not auto-initialize .tech/codegraph or run incremental sync before retrieval. Use codegraph_sync mode=index only for explicit refresh/indexing requests.`,
  ];
}

function knowledgeBaseUsageLines(indent: string, baseCount: number): string[] {
  return [
    `${indent}KB auto-search rule: this workspace has ${baseCount} bound knowledge base(s). When the answer depends on this workspace's reference material, automatically call mcp__tech-cc-hub-knowledge__kb_search before answering or guessing; use kb_read when you need fuller source context. Do not wait to be asked.`,
    `${indent}KB citation rule: when using kb_search results, copy each result's citation token (【知识库来源:...】) exactly so the UI renders a clickable source link.`,
    `${indent}KB miss rule: if kb_search returns no results or reports no bound knowledge base, answer from other evidence and briefly note that no bound knowledge base matched.`,
  ];
}

function buildKnowledgeBasesSection(bases: readonly KnowledgeBaseOverviewEntry[]): string[] {
  if (bases.length === 0) {
    return [];
  }
  return [
    "  <knowledge_bases>",
    ...bases.map((base) =>
      `    <base id="${escapeXml(base.id)}" name="${escapeXml(base.name)}" itemCount="${base.itemCount}" />`),
    "  </knowledge_bases>",
  ];
}

export function buildKnowledgeOverviewPromptAppend(projectCwd?: string): string | undefined {
  if (!projectCwd || !existsSync(projectCwd)) {
    return undefined;
  }

  const appDataPath = app.getPath("userData");
  const paths = resolveKnowledgeWorkspacePaths(projectCwd, appDataPath);
  const memoryEntries: MemoryOverviewEntry[] = [];
  if (existsSync(paths.memoryDbPath)) {
    const memoryRepo = new MemoryRepository(paths.memoryDbPath);
    try {
      memoryEntries.push(...memoryRepo.buildOverview(paths.workspaceScope as MemoryScope, 18));
    } finally {
      memoryRepo.close();
    }
  }

  const boundBaseIds = getKnowledgeWorkspaceBinding(projectCwd);
  const boundBases: KnowledgeBaseOverviewEntry[] = listKnowledgeBases()
    .filter((base) => boundBaseIds.includes(base.id))
    .map((base) => ({ id: base.id, name: base.name, itemCount: base.itemCount }));

  const lines = [
    `<knowledge_overview enabled="true" scope="${paths.workspaceScope}" codegraph="auto" memory_count="${memoryEntries.length}">`,
    "  <usage>",
    ...codeGraphUsageLines("    "),
    ...(boundBases.length > 0 ? knowledgeBaseUsageLines("    ", boundBases.length) : []),
    memoryEntries.length === 0
      ? "    RepoWiki and legacy vector knowledge indexing are disabled; use CodeGraph for code retrieval and memory_update for durable notes."
      : "    RepoWiki and legacy vector knowledge indexing are disabled; use memory entries only as durable notes, not as source-code evidence.",
    "  </usage>",
  ];

  const groupedMemory = groupByCategory(memoryEntries);
  if (groupedMemory.size > 0) {
    lines.push("  <memory>");
    for (const [category, entries] of groupedMemory) {
      lines.push(`    <category name="${category}" count="${entries.length}">`);
      for (const entry of entries.slice(0, 18)) {
        const tags = entry.tags.slice(0, 5).join(",");
        lines.push(`      <entry title="${escapeXml(entry.title)}" scope="${escapeXml(entry.scope)}" tags="${escapeXml(tags)}" />`);
      }
      lines.push("    </category>");
    }
    lines.push("  </memory>");
  }

  lines.push(...buildKnowledgeBasesSection(boundBases));
  lines.push("</knowledge_overview>");
  return lines.join("\n");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
