import { resolveApiConfigForModel } from '../claude/claude-settings.js'

// 上游 embedding 服务通过 SDK 自动分批；当前 OpenAI-compatible 适配层显式保持同一语义。
// 取各家服务都接受的 10 条上限，避免单个大文件因 chunk 数量超过供应商限制而整项失败。
const EMBEDDING_REQUEST_BATCH_SIZE = 10

const parseModelRoute = (value: string): { profileId?: string; model: string } => {
  const separator = value.indexOf('::')
  return separator > 0
    ? { profileId: value.slice(0, separator), model: value.slice(separator + 2) }
    : { model: value }
}

const embeddingsEndpoint = (baseUrl: string): string => {
  const normalized = baseUrl.replace(/\/+$/, '').replace(/\/v1\/(messages|chat\/completions|responses)$/i, '/v1')
  return normalized.endsWith('/v1') ? `${normalized}/embeddings` : `${normalized}/v1/embeddings`
}

/** 将当前模型目录中的 embedding 模型桥接到 OpenAI-compatible embeddings API。 */
export async function embedWithConfiguredKnowledgeModel(modelId: string, values: string[], signal?: AbortSignal, traceId = 'untracked'): Promise<number[][]> {
  if (values.length === 0) {
    console.info('[knowledge-base][embedding:skip-empty]', { traceId })
    return []
  }
  const selected = parseModelRoute(modelId)
  const route = resolveApiConfigForModel(selected.model, selected.profileId)
  if (!route?.config) throw new Error(`找不到向量模型 ${modelId} 对应的已启用配置`)
  const apiKey = route.config.apiKey.trim()
  if (!apiKey || apiKey.startsWith('{')) {
    throw new Error('所选向量模型的配置不是可用于 Embeddings API 的密钥，请重新选择模型所属配置')
  }
  const endpoint = embeddingsEndpoint(route.config.baseURL)
  const batchCount = Math.ceil(values.length / EMBEDDING_REQUEST_BATCH_SIZE)
  const embeddings: number[][] = []
  for (let offset = 0; offset < values.length; offset += EMBEDDING_REQUEST_BATCH_SIZE) {
    const input = values.slice(offset, offset + EMBEDDING_REQUEST_BATCH_SIZE)
    const batchIndex = Math.floor(offset / EMBEDDING_REQUEST_BATCH_SIZE) + 1
    console.info('[knowledge-base][embedding:request]', { traceId, profileId: route.config.id, model: route.model, inputCount: input.length, totalInputCount: values.length, batchIndex, batchCount, endpointOrigin: new URL(endpoint).origin })
    const response = await fetch(endpoint, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: route.model, input }),
    })
    if (!response.ok) {
      const detail = (await response.text()).trim().slice(0, 500)
      throw new Error(`向量模型请求失败（第 ${batchIndex}/${batchCount} 批）：HTTP ${response.status}${detail ? ` · ${detail}` : ''}`)
    }
    const payload = await response.json() as { data?: Array<{ index?: number; embedding?: number[] }> }
    const data = [...(payload.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    if (data.length !== input.length || data.some((entry) => !Array.isArray(entry.embedding))) throw new Error(`向量模型第 ${batchIndex}/${batchCount} 批返回格式不正确`)
    embeddings.push(...data.map((entry) => entry.embedding as number[]))
  }
  console.info('[knowledge-base][embedding:response]', { traceId, outputCount: embeddings.length, dimensions: embeddings[0]?.length ?? 0, batchCount })
  return embeddings
}
