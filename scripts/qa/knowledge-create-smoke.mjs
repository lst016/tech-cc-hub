import { app } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const modelHint = process.env.KNOWLEDGE_SMOKE_MODEL?.trim().toLowerCase() || 'qwen3-embedding-8b'

app.whenReady().then(async () => {
  const { loadApiConfigSettings } = await import('../../dist-electron/electron/libs/config-store.js')
  const { addKnowledgeDirectory, createKnowledgeBase, deleteKnowledgeBase, listKnowledgeBases, listKnowledgeItems, searchKnowledge } = await import(
    '../../dist-electron/electron/libs/knowledge-base/service.js'
  )
  const settings = loadApiConfigSettings()
  const selected = settings.profiles
    .filter((profile) => profile.enabled)
    .flatMap((profile) => (profile.models ?? []).map((model) => ({ profile, model })))
    .find((candidate) => candidate.model.name.toLowerCase() === modelHint && !candidate.profile.apiKey.trim().startsWith('{'))

  if (!selected) throw new Error(`当前启用配置中找不到可调用的冒烟测试模型：${modelHint}`)

  const name = `knowledge-smoke-${Date.now()}`
  let created
  const sourceDir = mkdtempSync(join(tmpdir(), 'knowledge-directory-smoke-'))
  try {
    created = await createKnowledgeBase({ name, embeddingModelId: `${selected.profile.id}::${selected.model.name}` })
    const persisted = listKnowledgeBases().find((base) => base.id === created.id)
    if (!persisted) throw new Error('创建后未能从知识库注册表读回记录')
    if (!persisted.dimensions || persisted.dimensions <= 0) throw new Error('创建后未记录有效向量维度')
    const marker = `directory smoke marker ${Date.now()}`
    writeFileSync(join(sourceDir, 'knowledge-smoke.md'), `# 目录导入测试\n\n${marker}`, 'utf8')
    writeFileSync(join(sourceDir, 'empty.txt'), '', 'utf8')
    writeFileSync(join(sourceDir, 'ignored.bin'), 'ignored', 'utf8')
    const added = await addKnowledgeDirectory(created.id, sourceDir)
    if (added.length !== 1 || added[0].type !== 'directory') throw new Error('目录没有作为单条数据源入队')
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline && listKnowledgeItems(created.id)[0]?.status === 'processing') await new Promise((resolve) => setTimeout(resolve, 100))
    if (listKnowledgeItems(created.id)[0]?.status !== 'completed') throw new Error('目录后台导入未完成')
    const hits = await searchKnowledge([created.id], marker, 3)
    if (!hits.some((hit) => hit.name === 'knowledge-smoke.md')) throw new Error('目录导入后未能召回文档')
    console.log(`KNOWLEDGE_CREATE_SMOKE_OK model=${selected.model.name} dimensions=${persisted.dimensions} directorySources=${added.length} recallHits=${hits.length}`)
  } finally {
    if (created) deleteKnowledgeBase(created.id)
    rmSync(sourceDir, { recursive: true, force: true })
    app.quit()
  }
}).catch((error) => {
  console.error('KNOWLEDGE_CREATE_SMOKE_FAILED', error)
  app.exit(1)
})
