/*
 * 流式消息渲染约定
 * 1. 收到的 SSE chunk 先按 sessionId 写入 ref，避免每个 token 都触发 React 渲染。
 * 2. 同一动画帧内只同步一次 state，并使用 transition 降低正文更新优先级，
 *    让输入、停止生成、切换会话等交互可以优先响应。
 * 3. partial 区只负责生成中的纯文本预览；正式 assistant 消息到达后由消息列表接管 Markdown 渲染。
 * 4. content_block_stop 必须取消待执行帧并立即刷新，保证末尾 token 不会被下一次渲染遗漏。
 * 5. 延迟 500ms 清理只在同一条流没有重新开始时执行，避免正式消息落库与 partial 卸载之间出现闪烁。
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import type { ServerEvent, StreamMessage } from "../types";

type StreamEventPayload = {
  type?: string;
  delta?: {
    type?: string;
    [key: string]: unknown;
  };
};

type StreamEventMessage = StreamMessage & {
  event?: StreamEventPayload;
};

type UseStreamingPartialMessagesOptions = {
  activeSessionId: string | null;
  onActiveSessionUpdated: () => void;
};

function getPartialMessageContent(eventMessage: StreamEventPayload): string {
  const realType = eventMessage.delta?.type?.split("_")[0];
  const value = realType ? eventMessage.delta?.[realType] : undefined;
  return typeof value === "string" ? value : "";
}

export function useStreamingPartialMessages({
  activeSessionId,
  onActiveSessionUpdated,
}: UseStreamingPartialMessagesOptions) {
  const partialMessagesRef = useRef<Record<string, string>>({});
  const partialVisibilityRef = useRef<Record<string, boolean>>({});
  const partialDirtySessionIdsRef = useRef<Set<string>>(new Set());
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  const partialFlushFrameRef = useRef<number | null>(null);
  const [partialMessagesBySessionId, setPartialMessagesBySessionId] = useState<Record<string, string>>({});
  const [partialVisibilityBySessionId, setPartialVisibilityBySessionId] = useState<Record<string, boolean>>({});
  const [, startPartialMessageTransition] = useTransition();

  activeSessionIdRef.current = activeSessionId;

  const flushPartialMessage = useCallback(() => {
    const dirtyActiveSession = activeSessionIdRef.current
      ? partialDirtySessionIdsRef.current.has(activeSessionIdRef.current)
      : false;
    partialFlushFrameRef.current = null;
    partialDirtySessionIdsRef.current.clear();
    startPartialMessageTransition(() => {
      setPartialMessagesBySessionId({ ...partialMessagesRef.current });
      setPartialVisibilityBySessionId({ ...partialVisibilityRef.current });
    });
    if (dirtyActiveSession) {
      onActiveSessionUpdated();
    }
  }, [onActiveSessionUpdated, startPartialMessageTransition]);

  const schedulePartialFlush = useCallback((sessionId: string) => {
    partialDirtySessionIdsRef.current.add(sessionId);
    if (partialFlushFrameRef.current !== null) return;
    partialFlushFrameRef.current = window.requestAnimationFrame(flushPartialMessage);
  }, [flushPartialMessage]);

  const handlePartialMessages = useCallback((partialEvent: ServerEvent) => {
    if (partialEvent.type !== "stream.message" || partialEvent.payload.message.type !== "stream_event") return;

    const { sessionId } = partialEvent.payload;
    const message = partialEvent.payload.message as StreamEventMessage;
    if (message.event?.type === "content_block_start") {
      partialMessagesRef.current[sessionId] = "";
      partialVisibilityRef.current[sessionId] = true;
      schedulePartialFlush(sessionId);
    }

    if (message.event?.type === "content_block_delta") {
      partialMessagesRef.current[sessionId] = `${partialMessagesRef.current[sessionId] ?? ""}${getPartialMessageContent(message.event)}`;
      schedulePartialFlush(sessionId);
    }

    if (message.event?.type === "content_block_stop") {
      if (partialFlushFrameRef.current !== null) {
        window.cancelAnimationFrame(partialFlushFrameRef.current);
        partialFlushFrameRef.current = null;
      }
      partialDirtySessionIdsRef.current.add(sessionId);
      partialVisibilityRef.current[sessionId] = false;
      const completedMessage = partialMessagesRef.current[sessionId] ?? "";
      flushPartialMessage();
      window.setTimeout(() => {
        if (partialVisibilityRef.current[sessionId] || partialMessagesRef.current[sessionId] !== completedMessage) {
          return;
        }
        delete partialMessagesRef.current[sessionId];
        delete partialVisibilityRef.current[sessionId];
        partialDirtySessionIdsRef.current.add(sessionId);
        flushPartialMessage();
      }, 500);
    }
  }, [flushPartialMessage, schedulePartialFlush]);

  useEffect(() => () => {
    if (partialFlushFrameRef.current !== null) {
      window.cancelAnimationFrame(partialFlushFrameRef.current);
    }
  }, []);

  return {
    partialMessage: activeSessionId ? (partialMessagesBySessionId[activeSessionId] ?? "") : "",
    showPartialMessage: activeSessionId ? (partialVisibilityBySessionId[activeSessionId] ?? false) : false,
    handlePartialMessages,
  };
}
