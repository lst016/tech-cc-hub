import type {
  ConversationMessageFlowEdge,
  ConversationMessageFlowLayout,
  ConversationMessageNode,
  PositionedConversationMessageNode,
} from "./types.js";

export const CONVERSATION_FLOW_NODE_WIDTH = 220;
export const CONVERSATION_FLOW_NODE_HEIGHT = 112;
export const CONVERSATION_FLOW_ROW_GAP = 80;
export const CONVERSATION_FLOW_CANVAS_PADDING = 76;

export function buildConversationMessageFlowLayout(
  sourceNodes: readonly ConversationMessageNode[],
): ConversationMessageFlowLayout {
  const nodesById = new Map(sourceNodes.map((node) => [node.id, node]));
  const activeNodeId = sourceNodes.at(-1)?.id;
  const activePath = new Set<string>();
  let cursor = activeNodeId;
  while (cursor && !activePath.has(cursor)) {
    activePath.add(cursor);
    cursor = nodesById.get(cursor)?.parentId;
  }

  const positionedNodes: PositionedConversationMessageNode[] = sourceNodes.map((node, index) => ({
    ...node,
    x: CONVERSATION_FLOW_CANVAS_PADDING,
    y: CONVERSATION_FLOW_CANVAS_PADDING + index * (CONVERSATION_FLOW_NODE_HEIGHT + CONVERSATION_FLOW_ROW_GAP),
    active: node.id === activeNodeId,
    onActivePath: activePath.has(node.id),
  }));
  const positionedIds = new Set(positionedNodes.map((node) => node.id));
  const edges: ConversationMessageFlowEdge[] = positionedNodes.flatMap((node) => (
    node.parentId && positionedIds.has(node.parentId)
      ? [{
          id: `${node.parentId}->${node.id}`,
          sourceId: node.parentId,
          targetId: node.id,
          active: activePath.has(node.parentId) && activePath.has(node.id),
        }]
      : []
  ));

  return {
    nodes: positionedNodes,
    edges,
    width: CONVERSATION_FLOW_NODE_WIDTH + CONVERSATION_FLOW_CANVAS_PADDING * 2,
    height: positionedNodes.length > 0
      ? positionedNodes.at(-1)!.y + CONVERSATION_FLOW_NODE_HEIGHT + CONVERSATION_FLOW_CANVAS_PADDING
      : CONVERSATION_FLOW_NODE_HEIGHT + CONVERSATION_FLOW_CANVAS_PADDING * 2,
    branchCount: positionedNodes.length > 0 ? 1 : 0,
  };
}
