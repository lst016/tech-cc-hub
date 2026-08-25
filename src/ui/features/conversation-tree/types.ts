export type ConversationMessageRole = "user" | "assistant";

export type ConversationMessageStatus = "pending" | "success" | "error" | "paused";

export type ConversationMessageNode = {
  id: string;
  parentId?: string;
  role: ConversationMessageRole;
  text: string;
  model?: string;
  status: ConversationMessageStatus;
  capturedAt?: number;
  originalIndex: number;
  awaitingInput?: boolean;
  live?: boolean;
};

export type PositionedConversationMessageNode = ConversationMessageNode & {
  x: number;
  y: number;
  active: boolean;
  onActivePath: boolean;
};

export type ConversationMessageFlowEdge = {
  id: string;
  sourceId: string;
  targetId: string;
  active: boolean;
};

export type ConversationMessageFlowLayout = {
  nodes: PositionedConversationMessageNode[];
  edges: ConversationMessageFlowEdge[];
  width: number;
  height: number;
  branchCount: number;
};
