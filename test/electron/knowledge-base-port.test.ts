import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('knowledge base uses isolated .tech metadata and keeps CodeGraph untouched', () => {
  const schema = readFileSync('src/electron/libs/knowledge-base/pipeline/vectorstore/indexStore/schema.ts', 'utf8')
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  assert.match(schema, /\.tech\/index\.sqlite/)
  assert.match(service, /path\.join\(baseDir\(id\), ["']\.tech["'], ["']index\.sqlite["']\)/)
  assert.doesNotMatch(service, /libs\/knowledge\//)
})

test('knowledge base binding is scoped to a workspace and retrieved in the main process', () => {
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  const handlers = readFileSync('src/electron/ipc-handlers.ts', 'utf8')
  const promptMerge = readFileSync('src/electron/libs/knowledge-base/prompt-merge.ts', 'utf8')
  const modal = readFileSync('src/ui/components/KnowledgeBaseModal.tsx', 'utf8')
  assert.match(service, /export const getKnowledgeWorkspaceBinding/)
  assert.match(service, /export const setKnowledgeWorkspaceBinding/)
  assert.match(promptMerge, /getKnowledgeWorkspaceBinding\(workspaceCwd\)/)
  assert.match(handlers, /mergePromptWithKnowledgeContext\(agentPromptInput, session\.cwd\)/)
  assert.match(handlers, /知识库引用/)
  assert.match(promptMerge, /【知识库来源:/)
  assert.match(modal, /knowledge-base:workspace-binding:set/)
  assert.match(modal, /关联到此工作区/)
})

test('knowledge overview injects bound bases and kb auto-search guidance for the agent', () => {
  const overview = readFileSync('src/electron/libs/knowledge/knowledge-overview.ts', 'utf8')
  const registry = readFileSync('src/shared/builtin-mcp-registry.ts', 'utf8')
  const mcp = readFileSync('src/electron/libs/mcp-tools/knowledge.ts', 'utf8')
  assert.match(overview, /getKnowledgeWorkspaceBinding/)
  assert.match(overview, /listKnowledgeBases/)
  assert.match(overview, /<knowledge_bases>/)
  assert.match(overview, /KB auto-search rule/)
  assert.match(overview, /mcp__tech-cc-hub-knowledge__kb_search before answering or guessing/)
  assert.match(overview, /KB citation rule/)
  assert.match(overview, /【知识库来源:/)
  assert.match(overview, /KB miss rule/)
  assert.match(registry, /Knowledge base auto-search rule/)
  assert.match(registry, /mcp__tech-cc-hub-knowledge__kb_search/)
  assert.match(registry, /Knowledge base citation rule/)
  assert.match(registry, /Knowledge base miss rule/)
  assert.match(mcp, /kb_search/)
  assert.match(mcp, /kb_read/)
  assert.match(mcp, /kb_list/)
  assert.doesNotMatch(overview, /<knowledge_documents>/)
})

test('knowledge prompt merge uses title matching plus semantic search and injects prominent guidance', () => {
  const promptMerge = readFileSync('src/electron/libs/knowledge-base/prompt-merge.ts', 'utf8')
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  assert.match(promptMerge, /extractTitleKeywords/)
  assert.match(promptMerge, /listAllKnowledgeItems/)
  assert.match(promptMerge, /listKnowledgeItemChunks/)
  assert.match(promptMerge, /searchKnowledge/)
  assert.match(promptMerge, /PROMPT_KNOWLEDGE_TOP_K = 4/)
  assert.match(promptMerge, /PROMPT_KNOWLEDGE_MAX_RESULT_TEXT_CHARS = 1_000/)
  assert.match(promptMerge, /\[知识库引用\]/)
  assert.match(promptMerge, /优先直接基于这些片段/)
  assert.match(service, /export const listAllKnowledgeItems/)
})

test('knowledge search keeps baseId and itemId paired so citation details open correctly', () => {
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  const modal = readFileSync('src/ui/components/KnowledgeBaseModal.tsx', 'utf8')
  // searchKnowledge 必须同时校验 entry.baseId === baseId，防止跨库 material 残留
  // 让引用 token 的 baseId/itemId 错配，导致点击详情页找不到数据源。
  assert.match(
    service,
    /registry\.items\.find\(\s*\(entry\) => entry\.baseId === baseId && entry\.id === match\.materialId/,
    'search result item must be filtered by the current base id',
  )
  // 详情页打开失败时回退到 chunk 预览，保证点击引用始终有反馈。
  assert.match(modal, /knowledge-base:item-chunks/)
  assert.match(modal, /setChunkPreview\(\{ name: ["']知识库来源["'], status: ["']ready["'], chunks \}\)/)
})

test('directory import returns a visible background job instead of blocking IPC for all files', () => {
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  const ui = readFileSync('src/ui/components/KnowledgeBaseModal.tsx', 'utf8')
  assert.match(service, /status: ["']processing["']/)
  assert.match(service, /void addKnowledgeFiles\([\s\S]*?directoryItem\.id/)
  assert.match(service, /return \[directoryItem\]/)
  assert.match(service, /entry\.name\.startsWith\(["']\.["']\)/)
  assert.match(ui, /item\.status === ["']processing["']/)
  assert.match(ui, /setInterval\(\(\) => \{\s*void refreshItems\(\)/)
})

test('knowledge base UI only allows adding directory sources', () => {
  const ui = readFileSync('src/ui/components/KnowledgeBaseModal.tsx', 'utf8')
  assert.match(ui, /function AddDirectoryButton/)
  assert.match(ui, /knowledge-base:add-directory/)
  assert.match(ui, /添加目录/)
  assert.doesNotMatch(ui, /AddSourceDialog/)
  assert.doesNotMatch(ui, /knowledge-base:add-(?:files|url|note)/)
})

test('knowledge Markdown previews resolve relative document links from their source directory', () => {
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  const preview = readFileSync('src/ui/components/knowledge-base/KnowledgeFilePreview.tsx', 'utf8')

  assert.match(service, /sourceRoot: item\.sourcePath && existsSync\(item\.sourcePath\)\s*\? path\.dirname\(item\.sourcePath\)\s*:\s*path\.dirname\(filePath\)/)
  assert.match(preview, /sourceRoot\?: string/)
  assert.match(preview, /<MDContent text=\{value\.content \?\? ""\} sourceRoot=\{value\.sourceRoot\} \/>/)
})

test('knowledge item actions expose source, chunks, reindex, directory rescan, and delete as real operations', () => {
  const service = readFileSync('src/electron/libs/knowledge-base/service.ts', 'utf8')
  const aiHost = readFileSync('src/electron/libs/knowledge-base/ai-host.ts', 'utf8')
  const main = readFileSync('src/electron/main.ts', 'utf8')
  const menu = readFileSync('src/ui/components/knowledge-base/KnowledgeRowActionsMenu.tsx', 'utf8')
  const modal = readFileSync('src/ui/components/KnowledgeBaseModal.tsx', 'utf8')
  assert.match(service, /export const listKnowledgeItemChunks/)
  assert.match(service, /export const reindexKnowledgeItem/)
  assert.match(service, /export const reindexKnowledgeDirectory/)
  assert.match(service, /collectDirectoryFiles\(directory\.sourcePath\)/)
  assert.match(service, /chokidar\.watch\(directory\.sourcePath/)
  assert.match(service, /DIRECTORY_SYNC_DEBOUNCE_MS = 750/)
  assert.match(service, /hashKnowledgeSource/)
  assert.match(service, /export const startKnowledgeDirectoryWatchers/)
  assert.match(service, /export const stopKnowledgeDirectoryWatchers/)
  assert.match(aiHost, /EMBEDDING_REQUEST_BATCH_SIZE = 10/)
  assert.match(aiHost, /values\.slice\(offset, offset \+ EMBEDDING_REQUEST_BATCH_SIZE\)/)
  assert.match(main, /knowledge-base:item-chunks/)
  assert.match(main, /knowledge-base:reindex-item/)
  assert.match(main, /knowledge-base:reindex-directory/)
  assert.match(menu, /预览原文/)
  assert.match(menu, /查看 Chunks/)
  assert.match(menu, /重新索引/)
  assert.match(menu, /重新扫描目录/)
  assert.match(menu, /删除/)
  assert.match(modal, /sync-directory/)
})
