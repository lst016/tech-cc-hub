import {
  getKnowledgeWorkspaceBinding,
  listAllKnowledgeItems,
  listKnowledgeItemChunks,
  searchKnowledge,
} from "./service.js";

const PROMPT_KNOWLEDGE_TOP_K = 4;
const PROMPT_KNOWLEDGE_TITLE_MATCH_MAX = 2;
const PROMPT_KNOWLEDGE_MAX_RESULT_TEXT_CHARS = 1_000;
const PROMPT_KNOWLEDGE_MAX_BLOCK_CHARS = 8_000;

/**
 * 自动知识库引用：把绑定到工作区的知识库按提示词检索，命中的片段追加到
 * prompt 末尾并携带 `【知识库来源:baseId:itemId】` 引用标记。渲染层会把该标记
 * 渲染成可点击的引用链接（见 EventCard.tsx 的 citation 匹配）。
 *
 * 这是「自动使用知识库」的确定性入口：用户发送消息时由主进程自动检索，不依赖
 * Agent 主动决定是否调用 kb_search。检索采用双路召回：
 *  1. 标题关键词匹配：按 prompt 关键词匹配知识库文档标题，命中即取 chunks
 *  2. 语义/BM25 检索：searchKnowledge 全库召回
 * 两路按分数去重合并，取 topK。
 *
 * 注入块以「知识库引用」开头并明确指示「直接基于这些片段回答」，避免模型忽略
 * 已注入的材料而凭一般知识作答。
 */
export async function mergePromptWithKnowledgeContext(
  prompt: string,
  workspaceCwd?: string,
): Promise<string> {
  if (!prompt?.trim() || !workspaceCwd?.trim()) {
    return prompt;
  }
  let baseIds: string[];
  try {
    baseIds = getKnowledgeWorkspaceBinding(workspaceCwd);
  } catch (error) {
    console.warn("[knowledge-base][prompt-merge] binding read failed, sending prompt unchanged", { workspaceCwd, error });
    return prompt;
  }
  if (baseIds.length === 0) {
    return prompt;
  }

  const results = await retrieveKnowledgeContext(prompt, baseIds);
  if (results.length === 0) {
    return prompt;
  }
  const block = buildKnowledgeContextBlock(results);
  if (!block) {
    return prompt;
  }
  return `${prompt}\n\n${block}`;
}

type KnowledgeContextResult = {
  baseId: string;
  itemId: string;
  name: string;
  text: string;
  score: number;
};

/**
 * 双路召回：标题关键词匹配 + 语义/BM25 检索，去重合并后按分数取 topK。
 */
async function retrieveKnowledgeContext(
  prompt: string,
  baseIds: readonly string[],
): Promise<KnowledgeContextResult[]> {
  const keywords = extractTitleKeywords(prompt);
  const results: KnowledgeContextResult[] = [];

  // 路 1：标题关键词匹配 —— 模型必须能看到「知识库里有哪些相关材料」。
  // 同名文档只取一个（多个目录下的同名文件），避免结果同质化；标题命中最多贡献一半。
  const titleResults: KnowledgeContextResult[] = [];
  if (keywords.length > 0) {
    const seenItemKeys = new Set<string>();
    const seenTitles = new Set<string>();
    for (const baseId of baseIds) {
      if (titleResults.length >= PROMPT_KNOWLEDGE_TOP_K / 2) break;
      const items = listAllKnowledgeItems(baseId);
      // 遍历时去重：filter 链式执行时 seenTitles 尚未被填充，同名文档会在
      // filter 阶段全部通过、slice 截断后依然全是同名。因此改用显式循环，
      // 每 push 一个文档就把其标题记入 seenTitles，后续同名文档被跳过。
      let accepted = 0;
      for (const item of items) {
        if (!keywords.some((keyword) => item.name.toLowerCase().includes(keyword))) continue;
        const normalizedTitle = item.name.toLowerCase();
        if (seenTitles.has(normalizedTitle)) continue;
        const key = `${baseId}:${item.id}`;
        if (seenItemKeys.has(key)) continue;
        seenItemKeys.add(key);
        seenTitles.add(normalizedTitle);
        try {
          const chunks = listKnowledgeItemChunks(baseId, item.id);
          const text = chunks.map((chunk) => chunk.content).join("\n");
          titleResults.push({
            baseId,
            itemId: item.id,
            name: item.name,
            text: truncateText(text, PROMPT_KNOWLEDGE_MAX_RESULT_TEXT_CHARS),
            score: 1_000 + (1 / (titleResults.length + 1)), // 标题命中排在最前
          });
          accepted += 1;
        } catch {
          // 单个 item 读取失败不影响其它命中
        }
        if (accepted >= PROMPT_KNOWLEDGE_TITLE_MATCH_MAX) break;
      }
    }
  }
  results.push(...titleResults);

  // 路 2：语义/BM25 检索。
  try {
    const searchResults = await searchKnowledge([...baseIds], prompt, PROMPT_KNOWLEDGE_TOP_K);
    // 同名文档允许保留至多 2 个（不同目录的同名文件内容可能不同），避免同质化又不至于过少。
    const titleCount = new Map<string, number>();
    for (const r of titleResults) {
      titleCount.set(r.name.toLowerCase(), (titleCount.get(r.name.toLowerCase()) ?? 0) + 1);
    }
    for (const result of searchResults) {
      const key = `${result.baseId}:${result.itemId}`;
      if (results.some((entry) => `${entry.baseId}:${entry.itemId}` === key)) continue;
      const normalizedTitle = result.name.toLowerCase();
      const currentCount = titleCount.get(normalizedTitle) ?? 0;
      if (currentCount >= 2) continue;
      titleCount.set(normalizedTitle, currentCount + 1);
      results.push({
        baseId: result.baseId,
        itemId: result.itemId,
        name: result.name,
        text: truncateText(result.text, PROMPT_KNOWLEDGE_MAX_RESULT_TEXT_CHARS),
        score: result.score,
      });
    }
  } catch (error) {
    // 检索失败时标题命中仍可用，不阻断发送。
    console.warn("[knowledge-base][prompt-merge] semantic search failed, title matches only", { error });
  }

  return results
    .sort((a, b) => b.score - a.score)
    .slice(0, PROMPT_KNOWLEDGE_TOP_K);
}

/**
 * 从 prompt 提取标题匹配关键词：去掉标点和停用词，保留有信息量的中英文词。
 */
function extractTitleKeywords(prompt: string): string[] {
  const normalized = prompt.toLowerCase();
  const tokens = normalized.match(/[a-z0-9]+|[一-鿿]{2,}/g) ?? [];
  const stopwords = new Set([
    "the", "a", "an", "is", "are", "of", "and", "or", "for", "to", "in", "on",
    "with", "what", "how", "why", "when", "where", "which", "who", "do", "does",
    "this", "that", "it", "at", "by", "from", "as", "be", "can", "will", "please",
    "请", "一下", "什么", "怎么", "为什么", "如何", "是", "的", "了", "吗", "呢",
    "帮我", "能否", "是否", "一个", "这个", "那个", "一下", "回答", "内容",
  ]);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of tokens) {
    if (stopwords.has(token) || seen.has(token)) continue;
    seen.add(token);
    result.push(token);
  }
  return result.slice(0, 6);
}

function buildKnowledgeContextBlock(results: ReadonlyArray<KnowledgeContextResult>): string {
  const lines = [
    "[知识库引用] 以下片段来自绑定到当前工作区的知识库。回答时优先直接基于这些片段；引用时保留对应标记，不要凭一般知识猜测知识库内已有明确答案的内容。",
    ...results.map((result) => {
      return `- 【知识库来源:${result.baseId}:${result.itemId}】《${result.name}》${result.text}`;
    }),
  ];
  return truncateText(lines.join("\n"), PROMPT_KNOWLEDGE_MAX_BLOCK_CHARS);
}

function truncateText(value: string, maxChars: number): string {
  if (value.length <= maxChars) {
    return value;
  }
  return `${value.slice(0, maxChars).trimEnd()}…`;
}
