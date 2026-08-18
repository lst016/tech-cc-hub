// 知识库引用标记解析：`【知识库来源:baseId:itemId】`。
// 纯函数模块，供 markdown.tsx 渲染层与单测共同使用（同 markdown-raw-html.ts 模式）。
export type KnowledgeCitationToken = { baseId: string; itemId: string; text: string };

const KNOWLEDGE_CITATION_PATTERN = /【知识库来源:([^:】]+):([^】]+)】/g;

export function parseKnowledgeCitations(text: string): Array<{
  token: KnowledgeCitationToken;
  start: number;
  end: number;
}> {
  const matches: Array<{ token: KnowledgeCitationToken; start: number; end: number }> = [];
  const pattern = new RegExp(KNOWLEDGE_CITATION_PATTERN.source, "g");
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    matches.push({
      token: { baseId: match[1], itemId: match[2], text: match[0] },
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return matches;
}

export function hasKnowledgeCitations(text: string): boolean {
  return parseKnowledgeCitations(text).length > 0;
}

export type KnowledgeCitationPart =
  | { kind: "text"; value: string }
  | { kind: "citation"; token: KnowledgeCitationToken };

/** 把文本按知识库引用标记切分，供渲染层逐个渲染为卡片。 */
export function splitKnowledgeCitations(text: string): KnowledgeCitationPart[] {
  const parts: KnowledgeCitationPart[] = [];
  const citations = parseKnowledgeCitations(text);
  if (citations.length === 0) return [{ kind: "text", value: text }];
  let cursor = 0;
  for (const { token, start, end } of citations) {
    if (start > cursor) parts.push({ kind: "text", value: text.slice(cursor, start) });
    parts.push({ kind: "citation", token });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ kind: "text", value: text.slice(cursor) });
  return parts;
}
