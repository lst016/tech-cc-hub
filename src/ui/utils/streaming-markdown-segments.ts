export type StreamingMarkdownSegments = {
  completed: string[];
  pending: string;
};

/**
 * 将流式 Markdown 切为可冻结的已完成片段和仍会增长的尾部片段。
 *
 * 当前只冻结已闭合的 fenced code block，避免在空行处分割宽松列表、引用或嵌套结构。
 * 非代码 Markdown 保留在 pending 区，直到正式消息落库后再做完整解析。
 */
export function splitStreamingMarkdown(text: string): StreamingMarkdownSegments {
  const completed: string[] = [];
  let cursor = 0;
  let fenceMarker: "```" | "~~~" | null = null;
  let fenceStart = -1;

  for (const match of text.matchAll(/.*(?:\n|$)/g)) {
    const line = match[0];
    if (!line) continue;
    const lineStart = match.index ?? 0;
    const lineEnd = lineStart + line.length;
    const marker = /^(?:\s*)(```|~~~)/.exec(line)?.[1] as "```" | "~~~" | undefined;

    if (!fenceMarker) {
      if (!marker) continue;
      fenceMarker = marker;
      fenceStart = lineStart;
      continue;
    }

    if (marker === fenceMarker && lineStart !== fenceStart) {
      // 代码围栏前的 Markdown 必须与该代码块一起保留，防止拆断列表、引用等跨行结构。
      completed.push(text.slice(cursor, lineEnd));
      cursor = lineEnd;
      fenceMarker = null;
      fenceStart = -1;
    }
  }

  return {
    completed: completed.filter((segment) => segment.trim().length > 0),
    pending: text.slice(cursor),
  };
}
