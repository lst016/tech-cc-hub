/**
 * 把执行前拉取/用户补充的需求正文写入 workflow prompt 的 Phase 1 段落。
 * 兼容「需求正文」与「Bug 描述」两种标题。
 */
export function injectRequirementBody(prompt: string, requirementBody: string): string {
  const body = requirementBody.trim();
  if (!body) return prompt;

  const requirementSection = `## 需求正文（当作 Phase 1 的 markdown_text）\n${body}`;
  const bugSection = `## Bug 描述（当作需求输入）\n${body}`;

  if (/## 需求正文[^\n]*/.test(prompt)) {
    return prompt.replace(
      /## 需求正文[^\n]*\n[\s\S]*?(?=\n## |\n```|$)/,
      `${requirementSection}\n`,
    ).trimEnd();
  }

  if (/## Bug 描述[^\n]*/.test(prompt)) {
    return prompt.replace(
      /## Bug 描述[^\n]*\n[\s\S]*?(?=\n## |\n```|$)/,
      `${bugSection}\n`,
    ).trimEnd();
  }

  return `${prompt.trimEnd()}\n\n${requirementSection}\n`;
}

export function mergeRequirementSupplement(baseBody: string, supplement: string): string {
  const base = baseBody.trim();
  const extra = supplement.trim();
  if (!extra) return base;
  if (!base) return extra;
  if (base.includes(extra)) return base;
  return `${base}\n\n## 用户补充\n${extra}`;
}
