/*
 * Adapted from Cherry Studio TopicMessageFlowCanvas and TopicMessageFlowLegend.
 * Upstream commit: a934bb0efe040488dc24d77bce664feca1355ab9
 * Adaptation: dependency-free DOM/SVG canvas over the active Session's message stream.
 * License: GNU AGPL-3.0-or-later.
 */
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import {
  CONVERSATION_FLOW_NODE_HEIGHT,
  CONVERSATION_FLOW_NODE_WIDTH,
} from "../layout";
import type { ConversationMessageFlowLayout } from "../types";
import { ConversationMessageFlowNode } from "./ConversationMessageFlowNode";
import { ConversationMessageFlowToolbar } from "./ConversationMessageFlowToolbar";

type Viewport = { x: number; y: number; zoom: number };

const MIN_ZOOM = 0.18;
const MAX_ZOOM = 1.4;
const ZOOM_STEP = 0.12;

function clampZoom(zoom: number) {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function ConversationMessageFlowCanvas({
  layout,
  focusKey,
  onSelectMessage,
}: {
  layout: ConversationMessageFlowLayout;
  focusKey: string;
  onSelectMessage: (originalIndex: number) => void;
}) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ pointerId: number; x: number; y: number; originX: number; originY: number } | null>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 0.88 });
  const [panning, setPanning] = useState(false);
  const activeMarkerId = `${useId().replaceAll(":", "")}-active-arrow`;
  const mutedMarkerId = `${useId().replaceAll(":", "")}-muted-arrow`;
  const nodeById = useMemo(() => new Map(layout.nodes.map((node) => [node.id, node])), [layout.nodes]);
  const layoutRef = useRef(layout);
  const nodeByIdRef = useRef(nodeById);
  layoutRef.current = layout;
  nodeByIdRef.current = nodeById;
  const rootNodeId = layout.nodes[0]?.id;

  const locateNode = useCallback((nodeId: string | undefined, targetZoom?: number) => {
    const container = canvasRef.current;
    const node = (nodeId ? nodeByIdRef.current.get(nodeId) : undefined) ?? layoutRef.current.nodes[0];
    if (!container || !node) return;
    const centerX = node.x + CONVERSATION_FLOW_NODE_WIDTH / 2;
    setViewport((current) => {
      const zoom = targetZoom ?? current.zoom;
      return {
        x: container.clientWidth / 2 - centerX * zoom,
        y: 62 - node.y * zoom,
        zoom,
      };
    });
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => locateNode(rootNodeId, 0.88));
    return () => window.cancelAnimationFrame(frame);
  }, [focusKey, locateNode, rootNodeId]);

  const setZoomAroundCenter = (nextZoom: number) => {
    const container = canvasRef.current;
    if (!container) return;
    const zoom = clampZoom(nextZoom);
    const centerX = container.clientWidth / 2;
    const centerY = container.clientHeight / 2;
    setViewport((current) => ({
      x: centerX - ((centerX - current.x) / current.zoom) * zoom,
      y: centerY - ((centerY - current.y) / current.zoom) * zoom,
      zoom,
    }));
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    const factor = event.deltaY < 0 ? 1.08 : 0.92;
    setViewport((current) => {
      const zoom = clampZoom(current.zoom * factor);
      return {
        x: cursorX - ((cursorX - current.x) / current.zoom) * zoom,
        y: cursorY - ((cursorY - current.y) / current.zoom) * zoom,
        zoom,
      };
    });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("[data-conversation-message-node]")) return;
    panRef.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      originX: viewport.x,
      originY: viewport.y,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setPanning(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = panRef.current;
    if (!start || start.pointerId !== event.pointerId) return;
    setViewport((current) => ({
      ...current,
      x: start.originX + event.clientX - start.x,
      y: start.originY + event.clientY - start.y,
    }));
  };

  const stopPanning = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panRef.current?.pointerId !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const currentNode = layout.nodes.at(-1);
  const miniMapScale = Math.min(0.42, 156 / Math.max(layout.width, 1), 92 / Math.max(layout.height, 1));

  return (
    <div
      ref={canvasRef}
      className="conversation-message-flow-canvas"
      data-panning={panning ? "true" : "false"}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={stopPanning}
      onPointerCancel={stopPanning}
    >
      <div className="conversation-message-flow-legend" aria-label="消息流图例">
        <span><i className="is-user" />用户</span>
        <span><i className="is-assistant" />助手</span>
        <span><b className="is-current" />当前</span>
        <span><b className="is-disabled" />已禁用</span>
      </div>

      <div
        className="conversation-message-flow-stage"
        style={{
          width: layout.width,
          height: layout.height,
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
        }}
      >
        <svg className="conversation-message-flow-edges" width={layout.width} height={layout.height} aria-hidden="true">
          <defs>
            <marker id={activeMarkerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,0 L8,4 L0,8 Z" fill="#43b85a" />
            </marker>
            <marker id={mutedMarkerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
              <path d="M0,0 L8,4 L0,8 Z" fill="#adb5c0" />
            </marker>
          </defs>
          {layout.edges.map((edge) => {
            const source = nodeById.get(edge.sourceId);
            const target = nodeById.get(edge.targetId);
            if (!source || !target) return null;
            const sourceX = source.x + CONVERSATION_FLOW_NODE_WIDTH / 2;
            const sourceY = source.y + CONVERSATION_FLOW_NODE_HEIGHT;
            const targetX = target.x + CONVERSATION_FLOW_NODE_WIDTH / 2;
            const targetY = target.y;
            const middleY = sourceY + (targetY - sourceY) / 2;
            return (
              <path
                key={edge.id}
                className={edge.active ? "is-active" : "is-muted"}
                d={`M ${sourceX} ${sourceY} V ${middleY} H ${targetX} V ${targetY - 8}`}
                markerEnd={`url(#${edge.active ? activeMarkerId : mutedMarkerId})`}
              />
            );
          })}
        </svg>

        {layout.nodes.map((node) => (
          <ConversationMessageFlowNode key={node.id} node={node} onSelect={onSelectMessage} />
        ))}
      </div>

      <ConversationMessageFlowToolbar
        onZoomIn={() => setZoomAroundCenter(viewport.zoom + ZOOM_STEP)}
        onZoomOut={() => setZoomAroundCenter(viewport.zoom - ZOOM_STEP)}
        onLocateCurrent={() => locateNode(currentNode?.id)}
      />

      <div className="conversation-message-flow-minimap" aria-hidden="true">
        <svg width="172" height="108" viewBox="0 0 172 108">
          {layout.edges.map((edge) => {
            const source = nodeById.get(edge.sourceId);
            const target = nodeById.get(edge.targetId);
            if (!source || !target) return null;
            return (
              <line
                key={edge.id}
                x1={8 + (source.x + CONVERSATION_FLOW_NODE_WIDTH / 2) * miniMapScale}
                y1={8 + (source.y + CONVERSATION_FLOW_NODE_HEIGHT / 2) * miniMapScale}
                x2={8 + (target.x + CONVERSATION_FLOW_NODE_WIDTH / 2) * miniMapScale}
                y2={8 + (target.y + CONVERSATION_FLOW_NODE_HEIGHT / 2) * miniMapScale}
                stroke={edge.active ? "#43b85a" : "#adb5c0"}
                strokeWidth="1"
              />
            );
          })}
          {layout.nodes.map((node) => (
            <rect
              key={node.id}
              x={8 + node.x * miniMapScale}
              y={8 + node.y * miniMapScale}
              width={Math.max(6, CONVERSATION_FLOW_NODE_WIDTH * miniMapScale)}
              height={Math.max(3, CONVERSATION_FLOW_NODE_HEIGHT * miniMapScale)}
              rx="1.5"
              fill={node.role === "user" ? "#55bd67" : "#5b86e5"}
              opacity={node.onActivePath ? 0.95 : 0.55}
            />
          ))}
        </svg>
      </div>
    </div>
  );
}
