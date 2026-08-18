import { app } from 'electron'

const modelId = process.argv[2]
if (!modelId) throw new Error('缺少向量模型 ID')

app.whenReady().then(async () => {
  try {
    const { embedWithConfiguredKnowledgeModel } = await import('../../dist-electron/electron/libs/knowledge-base/ai-host.js')
    const values = Array.from({ length: 11 }, (_, index) => `knowledge-embedding-batch-smoke-${index + 1}`)
    const embeddings = await embedWithConfiguredKnowledgeModel(modelId, values, undefined, 'embedding-batch-smoke')
    if (embeddings.length !== values.length || embeddings.some((vector) => vector.length === 0)) {
      throw new Error(`向量结果数量或维度不正确：${embeddings.length}`)
    }
    console.log(`KNOWLEDGE_EMBEDDING_BATCH_SMOKE_OK count=${embeddings.length} dimensions=${embeddings[0].length}`)
    app.quit()
  } catch (error) {
    console.error('KNOWLEDGE_EMBEDDING_BATCH_SMOKE_FAILED', error)
    app.exit(1)
  }
})
