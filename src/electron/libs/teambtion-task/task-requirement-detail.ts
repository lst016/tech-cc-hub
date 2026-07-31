// 执行前补齐需求正文：格式化 Phase 1 markdown，并判断是否过瘦（方案 C 弹框）。
// 具体拉取由 tb-mcp-client / fp-mcp-client 完成。

import type { TaskBoardProvider } from "./task-board-types.js";

export type BoardTaskRequirementFields = {
  note?: string;
  remark?: string;
  risk?: string;
  taskReqPerson?: string;
  description?: string;
  commentsPreview?: string;
  relatedSummary?: string;
  viewUrl?: string;
  rawError?: string;
};

export type BoardTaskRequirementDetail = {
  provider: TaskBoardProvider;
  taskId: string;
  title: string;
  /** 注入 prompt 的 Phase 1 需求正文 */
  requirementBody: string;
  /** 正文过瘦：适合弹补充框 */
  thin: boolean;
  fetched: boolean;
  fields: BoardTaskRequirementFields;
};

const THIN_BODY_MIN_CHARS = 80;

function cleanText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function isRequirementBodyThin(body: string, title: string): boolean {
  const normalized = cleanText(body);
  if (!normalized) return true;
  const titleOnly = cleanText(title);
  if (titleOnly && (normalized === titleOnly || normalized === `# ${titleOnly}`)) return true;
  const withoutTitle = normalized
    .replace(new RegExp(`^#\\s*${escapeRegExp(titleOnly)}\\s*`, "i"), "")
    .trim();
  return withoutTitle.length < THIN_BODY_MIN_CHARS;
}

export function formatRequirementBody(input: {
  title: string;
  note?: string;
  remark?: string;
  risk?: string;
  taskReqPerson?: string;
  description?: string;
  commentsPreview?: string;
  relatedSummary?: string;
  viewUrl?: string;
  extraLines?: string[];
}): string {
  const title = cleanText(input.title) || "（无标题任务）";
  const sections: string[] = [`# ${title}`, ""];

  const description = cleanText(input.description) || cleanText(input.note);
  if (description) {
    sections.push("## 需求 / 任务描述", description, "");
  }

  const remark = cleanText(input.remark);
  const risk = cleanText(input.risk);
  const reqPerson = cleanText(input.taskReqPerson);
  if (remark || risk || reqPerson) {
    sections.push("## 备注与风险");
    if (reqPerson) sections.push(`- 需求人: ${reqPerson}`);
    if (remark) sections.push(`- 备注: ${remark}`);
    if (risk) sections.push(`- 风险: ${risk}`);
    sections.push("");
  }

  const comments = cleanText(input.commentsPreview);
  if (comments) {
    sections.push("## 近期评论", comments, "");
  }

  const related = cleanText(input.relatedSummary);
  if (related) {
    sections.push("## 关联工作项", related, "");
  }

  const viewUrl = cleanText(input.viewUrl);
  if (viewUrl) {
    sections.push("## 链接", viewUrl, "");
  }

  for (const line of input.extraLines ?? []) {
    const text = cleanText(line);
    if (text) sections.push(text);
  }

  if (sections.length <= 2) {
    return title;
  }
  return sections.join("\n").trim();
}

export function buildRequirementDetailResult(input: {
  provider: TaskBoardProvider;
  taskId: string;
  title: string;
  fetched: boolean;
  fields: BoardTaskRequirementFields;
  requirementBody?: string;
}): BoardTaskRequirementDetail {
  const title = cleanText(input.title) || "（无标题任务）";
  const body = cleanText(input.requirementBody)
    || formatRequirementBody({
      title,
      note: input.fields.note,
      remark: input.fields.remark,
      risk: input.fields.risk,
      taskReqPerson: input.fields.taskReqPerson,
      description: input.fields.description,
      commentsPreview: input.fields.commentsPreview,
      relatedSummary: input.fields.relatedSummary,
      viewUrl: input.fields.viewUrl,
    });
  return {
    provider: input.provider,
    taskId: input.taskId,
    title,
    requirementBody: body,
    thin: isRequirementBodyThin(body, title),
    fetched: input.fetched,
    fields: input.fields,
  };
}
