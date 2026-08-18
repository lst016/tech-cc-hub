import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  parseKnowledgeCitations,
  splitKnowledgeCitations,
} from "../../src/ui/render/knowledge-citation.js";

test("parseKnowledgeCitations extracts baseId and itemId from citation tokens", () => {
  const text =
    "参考了【知识库来源:base-1:item-42】和【知识库来源:base-2:item-7】两个来源";
  const matches = parseKnowledgeCitations(text);
  assert.equal(matches.length, 2);
  assert.deepEqual(matches[0].token, {
    baseId: "base-1",
    itemId: "item-42",
    text: "【知识库来源:base-1:item-42】",
  });
  assert.deepEqual(matches[1].token, {
    baseId: "base-2",
    itemId: "item-7",
    text: "【知识库来源:base-2:item-7】",
  });
});

test("parseKnowledgeCitations returns empty when no token present", () => {
  assert.deepEqual(parseKnowledgeCitations("普通文本，没有引用"), []);
});

test("splitKnowledgeCitations interleaves text and citation parts", () => {
  const parts = splitKnowledgeCitations("前文【知识库来源:b1:i1】后文");
  assert.deepEqual(parts, [
    { kind: "text", value: "前文" },
    {
      kind: "citation",
      token: { baseId: "b1", itemId: "i1", text: "【知识库来源:b1:i1】" },
    },
    { kind: "text", value: "后文" },
  ]);
});

test("splitKnowledgeCitations returns a single text part without citations", () => {
  assert.deepEqual(splitKnowledgeCitations("没有引用"), [
    { kind: "text", value: "没有引用" },
  ]);
});

test("splitKnowledgeCitations handles citation at start and end", () => {
  const parts = splitKnowledgeCitations("【知识库来源:b1:i1】结尾文字");
  assert.equal(parts[0].kind, "citation");
  assert.equal(parts[1].kind, "text");
  assert.equal(parts[1].value, "结尾文字");

  const parts2 = splitKnowledgeCitations("开头文字【知识库来源:b2:i2】");
  assert.equal(parts2[0].kind, "text");
  assert.equal(parts2[1].kind, "citation");
});

test("markdown renderer wires citation chips into paragraphs", () => {
  const source = readFileSync("src/ui/render/markdown.tsx", "utf8");
  assert.match(
    source,
    /function applyKnowledgeCitations/,
    "citation-aware walker must exist",
  );
  assert.match(
    source,
    /<KnowledgeCitationChip/,
    "chip component must be rendered from the walker",
  );
  assert.match(
    source,
    /onKnowledgeCitationClick/,
    "MDContent must accept a citation click callback",
  );
});

test("markdown citation chip is interactive and stops propagation", () => {
  const source = readFileSync("src/ui/render/markdown.tsx", "utf8");
  assert.match(
    source,
    /title="查看知识库来源详情"/,
    "chip should be interactive",
  );
  assert.match(
    source,
    /stopPropagation\(\)/,
    "chip click must stop propagation to avoid triggering row/card handlers",
  );
  assert.doesNotMatch(
    source,
    /event\.defaultPrevented \|\| event\.button/,
    "a normal button click must not be swallowed by link-style mouse guards",
  );
});

test("chat citation click forwards the exact source ids to the knowledge modal", () => {
  const eventCard = readFileSync("src/ui/components/EventCard.tsx", "utf8");
  const app = readFileSync("src/ui/App.tsx", "utf8");
  const modal = readFileSync("src/ui/components/KnowledgeBaseModal.tsx", "utf8");

  assert.match(eventCard, /const handleKnowledgeCitationClick = useCallback/);
  assert.match(eventCard, /onKnowledgeCitationClick=\{handleKnowledgeCitationClick\}/);
  assert.match(eventCard, /new CustomEvent\(OPEN_KNOWLEDGE_CITATION_EVENT/);
  assert.match(eventCard, /detail: \{ baseId, itemId \}/);
  assert.match(app, /setKnowledgeCitationTarget\(\{ baseId: detail\.baseId, itemId: detail\.itemId \}\)/);
  assert.match(app, /initialBaseId=\{knowledgeCitationTarget\?\.baseId\}/);
  assert.match(app, /initialItemId=\{knowledgeCitationTarget\?\.itemId\}/);
  assert.match(modal, /setActiveId\(initialBaseId\)/);
  assert.doesNotMatch(
    modal,
    /activeId !== initialBaseId/,
    "opening a citation must not wait for stale modal selection state",
  );
});
