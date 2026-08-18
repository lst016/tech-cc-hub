/** 知识库上游模块与宿主模型系统之间的唯一适配边界。 */
export type KnowledgeAiPort = {
  embedMany(input: { modelId: string; values: string[]; signal?: AbortSignal }): Promise<number[][]>
  rerank(input: { modelId: string; query: string; documents: string[]; topN: number }): Promise<Array<{ originalIndex: number; score: number }>>
}

let activePort: KnowledgeAiPort | null = null

export const setKnowledgeAiPort = (port: KnowledgeAiPort): void => { activePort = port }

export const getKnowledgeAiPort = (): KnowledgeAiPort => {
  if (!activePort) throw new Error('知识库模型适配器尚未初始化')
  return activePort
}
