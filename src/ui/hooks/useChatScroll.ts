/*
 * 聊天滚动交互约定
 * 1. 用户停留在底部时，新的正式消息和流式 partial 文本可以自动跟随到底部。
 * 2. 用户向上阅读历史后，不得因后续消息或流式输出强制改变当前位置；改为显示“有新消息”入口。
 * 3. 顶部哨兵触发加载更早历史时，先记录旧 scrollHeight；内容插入后补回高度差，
 *    防止视口因 prepend 消息而跳动。
 * 4. 跳转到未渲染的消息时，先扩大可见消息窗口，再在布局完成后执行定位。
 * 5. 会话切换和“回到底部”都会恢复自动滚动，并重置局部历史窗口到最新消息。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { StreamMessage } from "../types";
import type { IndexedMessage } from "./useMessageWindow";

const SCROLL_THRESHOLD = 50;

type UseChatScrollOptions = {
  activeSessionId: string | null;
  messages: StreamMessage[];
  partialMessage: string;
  visibleMessages: IndexedMessage[];
  hasMoreHistory: boolean;
  isLoadingHistory: boolean;
  loadMoreMessages: () => void;
  revealMessage: (originalIndex: number) => void;
  resetToLatest: () => void;
};

export function useChatScroll({
  activeSessionId,
  messages,
  partialMessage,
  visibleMessages,
  hasMoreHistory,
  isLoadingHistory,
  loadMoreMessages,
  revealMessage,
  resetToLatest,
}: UseChatScrollOptions) {
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const chatContentRef = useRef<HTMLDivElement>(null);
  const topSentinelRef = useRef<HTMLDivElement>(null);
  const pendingMessageScrollIndexRef = useRef<number | null>(null);
  const prevMessagesLengthRef = useRef(0);
  const scrollHeightBeforeLoadRef = useRef(0);
  const shouldRestoreScrollRef = useRef(false);
  const shouldAutoScrollRef = useRef(true);
  const [shouldAutoScroll, setShouldAutoScroll] = useState(true);
  const [hasNewMessages, setHasNewMessages] = useState(false);

  const setAutoScrollMode = useCallback((next: boolean) => {
    shouldAutoScrollRef.current = next;
    setShouldAutoScroll(next);
  }, []);

  const scrollChatToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTo({ top: container.scrollHeight, behavior });
      return;
    }
    messagesEndRef.current?.scrollIntoView({ behavior, block: "end" });
  }, []);

  const scrollChatToTop = useCallback((behavior: ScrollBehavior = "auto") => {
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTo({ top: 0, behavior });
      return;
    }
    topSentinelRef.current?.scrollIntoView({ behavior, block: "start" });
  }, []);

  const handleScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const { scrollTop, scrollHeight, clientHeight } = container;
    const isAtBottom = scrollTop + clientHeight >= scrollHeight - SCROLL_THRESHOLD;
    if (isAtBottom !== shouldAutoScrollRef.current) {
      setAutoScrollMode(isAtBottom);
      if (isAtBottom) setHasNewMessages(false);
    }
  }, [setAutoScrollMode]);

  useEffect(() => {
    const sentinel = topSentinelRef.current;
    const container = scrollContainerRef.current;
    if (!sentinel || !container) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && hasMoreHistory && !isLoadingHistory) {
        scrollHeightBeforeLoadRef.current = container.scrollHeight;
        shouldRestoreScrollRef.current = true;
        loadMoreMessages();
      }
    }, { root: container, rootMargin: "100px 0px 0px 0px", threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreHistory, isLoadingHistory, loadMoreMessages]);

  useEffect(() => {
    if (!shouldRestoreScrollRef.current || isLoadingHistory) return;
    const container = scrollContainerRef.current;
    if (container) {
      container.scrollTop += container.scrollHeight - scrollHeightBeforeLoadRef.current;
    }
    shouldRestoreScrollRef.current = false;
  }, [visibleMessages, isLoadingHistory]);

  useEffect(() => {
    if (shouldAutoScrollRef.current) {
      scrollChatToBottom("auto");
    } else if (messages.length > prevMessagesLengthRef.current && prevMessagesLengthRef.current > 0) {
      setHasNewMessages(true);
    }
    prevMessagesLengthRef.current = messages.length;
  }, [messages, partialMessage, scrollChatToBottom]);

  useEffect(() => {
    setAutoScrollMode(true);
    setHasNewMessages(false);
    prevMessagesLengthRef.current = 0;
    const timeoutId = window.setTimeout(() => scrollChatToBottom("auto"), 100);
    return () => window.clearTimeout(timeoutId);
  }, [activeSessionId, scrollChatToBottom, setAutoScrollMode]);

  const scrollMessageElementIntoView = useCallback((index: number): boolean => {
    const element = document.getElementById(`chat-message-${index}`);
    if (!element) return false;
    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "center" });
    return true;
  }, []);

  const scrollToMessageIndex = useCallback((index: number | null) => {
    if (index === null) return;
    if (scrollMessageElementIntoView(index)) return;
    pendingMessageScrollIndexRef.current = index;
    revealMessage(index);
  }, [revealMessage, scrollMessageElementIntoView]);

  useLayoutEffect(() => {
    const pendingIndex = pendingMessageScrollIndexRef.current;
    if (pendingIndex !== null && scrollMessageElementIntoView(pendingIndex)) {
      pendingMessageScrollIndexRef.current = null;
    }
  }, [scrollMessageElementIntoView, visibleMessages]);

  const scrollToBottom = useCallback(() => {
    setAutoScrollMode(true);
    setHasNewMessages(false);
    resetToLatest();
    scrollChatToBottom("smooth");
  }, [resetToLatest, scrollChatToBottom, setAutoScrollMode]);

  const scrollToTop = useCallback(() => {
    setAutoScrollMode(false);
    scrollChatToTop("smooth");
  }, [scrollChatToTop, setAutoScrollMode]);

  return {
    messagesEndRef,
    scrollContainerRef,
    chatContentRef,
    topSentinelRef,
    shouldAutoScroll,
    shouldAutoScrollRef,
    hasNewMessages,
    setHasNewMessages,
    setAutoScrollMode,
    scrollChatToBottom,
    handleScroll,
    scrollToBottom,
    scrollToTop,
    scrollToMessageIndex,
  };
}
