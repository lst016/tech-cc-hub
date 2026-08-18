import type { KnowledgeBase } from '../../../../../shared/knowledge-base/types.js'
import { isCompletedVectorKnowledgeBase } from '../../../../../shared/knowledge-base/types.js'
import { getKnowledgeAiPort } from '../../ai-port.js'

export async function embedKnowledgeQuery(base: KnowledgeBase, query: string): Promise<number[]> {
  const [embedding] = await embedKnowledgeTexts(base, [query])
  return embedding
}

/** Embed an array of texts in order, validating the model's output dimensions. Empty input → empty output. */
export async function embedKnowledgeTexts(
  base: KnowledgeBase,
  values: string[],
  signal?: AbortSignal
): Promise<number[][]> {
  if (values.length === 0) {
    return []
  }

  const uniqueModelId = parseEmbeddingModelId(base)
  const embeddings = await getKnowledgeAiPort().embedMany({ modelId: uniqueModelId, values, signal })

  return assertEmbeddingVectors(base, values.length, embeddings)
}

function parseEmbeddingModelId(base: KnowledgeBase) {
  const modelId = base.embeddingModelId?.trim()
  if (modelId) return modelId
  throw new Error(`Knowledge base '${base.id}' has invalid embedding model`)
}

function assertEmbeddingVectors(base: KnowledgeBase, expectedCount: number, embeddings: number[][]): number[][] {
  if (!isCompletedVectorKnowledgeBase(base)) {
    throw new Error(`Knowledge base '${base.id}' has no embedding dimensions configured`)
  }

  if (embeddings.length !== expectedCount) {
    throw new Error(`Embedding model returned ${embeddings.length} vectors for ${expectedCount} inputs in knowledge base '${base.id}'`)
  }

  for (const [index, embedding] of embeddings.entries()) {
    if (embedding.length === 0) {
      throw new Error(`Embedding model returned empty vector at index ${index} for knowledge base '${base.id}'`)
    }

    if (embedding.length !== base.dimensions) {
      throw new Error(`Embedding model returned vector width ${embedding.length}, expected ${base.dimensions}, at index ${index} for knowledge base '${base.id}'`)
    }
  }

  return embeddings
}
