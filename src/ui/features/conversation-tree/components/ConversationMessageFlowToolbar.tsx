import { Focus, Minus, Plus } from "lucide-react";

export function ConversationMessageFlowToolbar({
  onZoomIn,
  onZoomOut,
  onLocateCurrent,
}: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onLocateCurrent: () => void;
}) {
  return (
    <div className="conversation-message-flow-toolbar" aria-label="消息流画布控制">
      <button type="button" onClick={onZoomIn} title="放大" aria-label="放大"><Plus /></button>
      <button type="button" onClick={onZoomOut} title="缩小" aria-label="缩小"><Minus /></button>
      <button type="button" onClick={onLocateCurrent} title="定位当前消息" aria-label="定位当前消息"><Focus /></button>
    </div>
  );
}
