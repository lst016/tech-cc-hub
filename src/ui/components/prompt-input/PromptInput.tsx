import { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import type { SetStateAction } from "react";
import { X } from "lucide-react";
import type {
  ApiConfigProfile,
  ClientEvent,
  PromptAttachment,
  RuntimeReasoningMode,
} from "../../types";
import {
  getCodeReferenceSessionKey,
  getPromptDraftSessionKey,
  useAppStore,
  type CodeReferenceDraft,
  type FileReferenceDraft,
  type MessageReferenceDraft,
  type PermissionRequest,
} from "../../store/useAppStore";
import { getPlainTextFromClipboardData } from "../../utils/clipboard-text";
import { resetBrowserWorkbenchAnnotationState } from "../../utils/browser-annotation-reset";
import { shouldShowCurrentSessionPlan } from "../../utils/session-plan-preview";
import { getSlashCommandContext, getSlashCommandQuery, isCompletedSlashCommandContext, isDismissedSlashCommandQuery } from "../../utils/slash-command-input";
import { buildSlashCommandDisplayParts, serializeSlashCommandDraft } from "../../utils/slash-command-display";
import { getPromptTextFromEditor, getSelectionOffsetInEditor, getSelectionRangeInEditor, preparePromptEditorForNativeComposition, renderPromptEditorContent, restoreEditorSelection } from "../../utils/prompt-editor-content";
import { getPromptParagraphInputAction, insertTextIntoPrompt, resolvePromptEditorInputCursor, shouldBlockPromptEnterAfterComposition, shouldInsertPromptNewline, shouldSubmitPromptOnEnter, shouldSuppressPromptAutoReplacement } from "../../utils/prompt-editor-keyboard";
import { usePromptActions, type SlashCommandOption } from "./usePromptActions";
import {
  collectFileMentionOptions,
  getFileMentionContext,
  normalizeMentionPath,
  scoreFileMentionOption,
  type FileMentionOption,
} from "./file-mention-options";
import {
  formatLarkMentionSearchError,
  getLarkMentionContext,
  searchLarkMentionOptions,
  serializeLarkMention,
  type LarkMentionOption,
} from "./lark-mention-options";
import {
  clipboardImagePayloadToFile,
  fileToAttachment,
  getClipboardFiles,
  hasDraggedFiles,
  PROMPT_ATTACHMENT_ACCEPT,
  shouldPreferClipboardImageFiles,
  shouldReadNativeClipboardImage,
  type ClipboardImagePayload,
} from "./prompt-attachments";
import {
  buildQueuedDisplayPrompt,
  buildQueuedPrompt,
  findLatestQueuedForkPoint,
  mergeQueuedAttachments,
  readQueuedMessagesFromStorage,
  writeQueuedMessagesToStorage,
  type QueuedMessageDraft,
} from "./prompt-queue";
import {
  mergePromptWithComposerContext,
} from "./prompt-context-blocks";
import {
  ADD_PROMPT_ATTACHMENT_EVENT,
  OPEN_BACKEND_DATASET_CONFIG_EVENT,
  PROMPT_APPEND_RESULT_EVENT,
  PROMPT_FORK_RESULT_EVENT,
  PROMPT_FOCUS_EVENT,
  PROMPT_SENT_EVENT,
  PROMPT_SUBMIT_EVENT,
  type AddPromptAttachmentDetail,
  type PromptAppendResultDetail,
  type PromptForkResultDetail,
} from "../../events";
import { parseDatasetConfigLaunch } from "../../../shared/backend-config";
import { DecisionPanel } from "../DecisionPanel";
import { CurrentSessionPlanDock } from "../CurrentSessionPlanDock";
import {
  AttachmentChips,
  BrowserAnnotationChips,
  CodeReferenceChips,
  MessageFileReferenceChips,
  QueuedMessagesPanel,
} from "./PromptComposerContextChips";
import { PromptComposerTerminalStrip } from "./PromptComposerTerminalStrip";
import { FileMentionPalette, LarkMentionPalette, SlashCommandPalette } from "./PromptComposerPalettes";
import { PromptComposerFooter } from "./PromptComposerFooter";
import {
  DEFAULT_IMAGE_GENERATION_CONFIG,
  ImageGenerationConfigDialog,
  ImageGenerationPluginMenu,
} from "./ImageGenerationPluginControls";
import {
  getImageGenerationDisplayPrompt,
  IMAGE_GENERATION_PLUGIN_TOKEN,
  mergePromptWithImageGenerationConfig,
  restoreImageGenerationPluginFromPrompt,
  type ImageGenerationConfig,
} from "./image-generation-plugin";
import { VISUALIZATION_PLUGIN_TOKEN } from "./visualization-plugin";
import { areModelNamesEquivalent } from "../../../shared/models/model-provider-routing";
import {
  getEnabledProfiles,
  getAutomaticRoutedModelOptionsForProfiles,
  getRoutedModelOptionsForProfiles,
  resolveAvailableModelName,
} from "../settings/settings-utils";
import { incrementModelUsage } from "./model-usage-count";

const MAX_ROWS = 12;
const LINE_HEIGHT = 21;
const MAX_HEIGHT = MAX_ROWS * LINE_HEIGHT;
// 放大态：输入框区域整体拉到视口高度的 70%，覆盖默认最大高度
const EXPANDED_MAX_HEIGHT = "70vh";
const IME_ENTER_GRACE_MS = 120;
const FILE_MENTION_PREVIEW_LIMIT = 10;
const COMPOSER_SURFACE_WIDTH_CLASS = "w-full min-w-[min(430px,_100%)] max-w-[clamp(820px,_calc(100vw-420px),_1120px)]";
const EMPTY_CODE_REFERENCES: CodeReferenceDraft[] = [];
const EMPTY_FILE_REFERENCES: FileReferenceDraft[] = [];
const EMPTY_MESSAGE_REFERENCES: MessageReferenceDraft[] = [];
const EMPTY_ATTACHMENTS: PromptAttachment[] = [];
type PluginCommandRequest = {
  pluginId: string;
  commandId: string;
  title: string;
};

type ComposerGoalStatus = NonNullable<ReturnType<typeof useAppStore.getState>["sessions"][string]["latestGoal"]>["status"];

function formatGoalAge(updatedAt?: number, now = Date.now()): string {
  if (!updatedAt || !Number.isFinite(updatedAt)) return "";
  const elapsedSeconds = Math.max(0, Math.floor((now - updatedAt) / 1000));
  if (elapsedSeconds < 60) return `${elapsedSeconds}s`;
  const elapsedMinutes = Math.floor(elapsedSeconds / 60);
  if (elapsedMinutes < 60) return `${elapsedMinutes}m`;
  const elapsedHours = Math.floor(elapsedMinutes / 60);
  return `${elapsedHours}h`;
}

function goalStatusLabel(status: ComposerGoalStatus) {
  return status === "blocked" ? "受阻的目标" : "进行中的目标";
}

function formatGoalModePrompt(promptValue: string): string {
  const trimmed = promptValue.trim();
  if (!trimmed || /^\/goal(?:\s|$)/i.test(trimmed)) return promptValue;
  return `/goal ${trimmed}`;
}

function formatWorkflowModePrompt(promptValue: string): string {
  const trimmed = promptValue.trim();
  if (!trimmed || /^ultracode\b\s*:?\s*/i.test(trimmed)) return promptValue;

  const goalPrefixMatch = /^\/goal(?:\s+|$)/i.exec(trimmed);
  if (goalPrefixMatch) {
    const goalPrompt = trimmed.slice(goalPrefixMatch[0].length).trim();
    if (!goalPrompt || /^ultracode\b\s*:?\s*/i.test(goalPrompt)) return promptValue;
    return `/goal ultracode: ${goalPrompt}`;
  }

  return `ultracode: ${trimmed}`;
}

function formatComposerModePrompt(
  promptValue: string,
  {
    goalModeEnabled,
    workflowForceEnabled,
  }: {
    goalModeEnabled: boolean;
    workflowForceEnabled: boolean;
  },
): string {
  const goalPrompt = goalModeEnabled ? formatGoalModePrompt(promptValue) : promptValue;
  return workflowForceEnabled ? formatWorkflowModePrompt(goalPrompt) : goalPrompt;
}

type PromptOptimizeResult = {
  success: boolean;
  optimizedPrompt?: string;
  model?: string;
  error?: string;
};

export type PromptInputController = {
  scope: "btw";
  activeSessionId: string;
  prompt: string;
  setPrompt: (value: string) => void;
  attachments: PromptAttachment[];
  setAttachments: (value: PromptAttachment[]) => void;
  cwd: string;
  model?: string;
  configProfileId?: string;
  reasoningMode?: RuntimeReasoningMode;
  isRunning: boolean;
  browserAnnotations: [];
  slashCommands: SlashCommandOption[];
  handleStop: () => void;
  setModel: (model: string, configProfileId?: string) => void;
  setReasoningMode: (mode: RuntimeReasoningMode) => void;
  setError: (message: string | null) => void;
  sendPromptDraft: (
    prompt: string,
    attachments?: PromptAttachment[],
    options?: {
      clearPrompt?: boolean;
      displayUserPrompt?: boolean;
      replaceHistoryId?: string;
      agentPrompt?: string;
    },
  ) => Promise<boolean>;
  forkPromptDraft?: (
    upToMessageId: string,
    requestId: string,
    prompt: string,
    attachments?: PromptAttachment[],
    options?: { agentPrompt?: string },
  ) => Promise<boolean>;
  validatePromptDraft: (prompt: string) => string | null;
};

interface PromptInputProps {
  sendEvent: (event: ClientEvent) => void;
  onSendMessage?: () => void;
  permissionRequest?: PermissionRequest;
  onPermissionResult?: (toolUseId: string, result: PermissionResult) => void;
  disabled?: boolean;
  leftOffset?: number;
  rightOffset?: number;
  embedded?: boolean;
  controller?: PromptInputController;
}

export function PromptInput({
  sendEvent,
  onSendMessage,
  permissionRequest,
  onPermissionResult,
  disabled = false,
  leftOffset = 320,
  rightOffset = 340,
  embedded = false,
  controller,
}: PromptInputProps) {
  const storeCwd = useAppStore((state) => state.cwd);
  const storeActiveSessionId = useAppStore((state) => state.activeSessionId);
  const storeActiveSessionCwd = useAppStore((state) => {
    if (!storeActiveSessionId) return "";
    return (state.sessions[storeActiveSessionId] ?? state.archivedSessions[storeActiveSessionId])?.cwd ?? "";
  });
  const storeActiveGoal = useAppStore((state) => {
    if (!storeActiveSessionId) return undefined;
    const session = state.sessions[storeActiveSessionId] ?? state.archivedSessions[storeActiveSessionId];
    if (session?.status !== "running") return undefined;
    const goal = session.latestGoal;
    return goal?.objective && goal.status !== "complete" ? goal : undefined;
  });
  const storeActiveSessionPlan = useAppStore((state) => {
    if (!storeActiveSessionId) return undefined;
    const session = state.sessions[storeActiveSessionId] ?? state.archivedSessions[storeActiveSessionId];
    if (!session?.latestPlan || !shouldShowCurrentSessionPlan(session.latestPlan, session.status)) return undefined;
    return session.latestPlan;
  });
  const storeActiveSessionPlanTitle = useAppStore((state) => {
    if (!storeActiveSessionId) return "";
    const session = state.sessions[storeActiveSessionId] ?? state.archivedSessions[storeActiveSessionId];
    return session?.title ?? "";
  });
  const storeQueuedForkPointMessageId = useAppStore((state) => {
    const sessionId = state.activeSessionId;
    if (!sessionId) return null;
    const session = state.sessions[sessionId] ?? state.archivedSessions[sessionId];
    return findLatestQueuedForkPoint(session?.messages ?? []);
  });
  const activeGoal = controller ? undefined : storeActiveGoal;
  const activeSessionPlan = controller ? undefined : storeActiveSessionPlan;
  const activeSessionPlanTitle = controller ? "" : storeActiveSessionPlanTitle;
  const selectedWorkspaceCwd = (storeCwd.trim() || storeActiveSessionCwd.trim());
  const sessionPromptActions = usePromptActions(
    sendEvent,
    { workspaceCwd: selectedWorkspaceCwd },
  );
  const promptActions = controller ?? sessionPromptActions;
  const { prompt, setPrompt, isRunning, handleStop, slashCommands, activeSessionId, browserAnnotations, sendPromptDraft, forkPromptDraft, validatePromptDraft } = promptActions;
  const queuedForkPointMessageId = controller ? null : storeQueuedForkPointMessageId;
  const appSetBrowserAnnotations = useAppStore((state) => state.setBrowserAnnotations);
  const appSetBrowserWorkbenchAnnotations = useAppStore((state) => state.setBrowserWorkbenchAnnotations);
  const appClearBrowserAnnotations = useAppStore((state) => state.clearBrowserAnnotations);
  const apiConfigSettings = useAppStore((state) => state.apiConfigSettings);
  const storeRuntimeModel = useAppStore((state) => state.runtimeModel);
  const storeRuntimeConfigProfileId = useAppStore((state) => state.runtimeConfigProfileId);
  const appSetRuntimeModel = useAppStore((state) => state.setRuntimeModel);
  const appSetSessionModel = useAppStore((state) => state.setSessionModel);
  const storeReasoningMode = useAppStore((state) => state.reasoningMode);
  const appSetReasoningMode = useAppStore((state) => state.setReasoningMode);
  const codeReferencesBySessionId = useAppStore((state) => state.codeReferencesBySessionId);
  const messageReferencesBySessionId = useAppStore((state) => state.messageReferencesBySessionId);
  const fileReferencesBySessionId = useAppStore((state) => state.fileReferencesBySessionId);
  const appRemoveCodeReference = useAppStore((state) => state.removeCodeReference);
  const appUpdateCodeReference = useAppStore((state) => state.updateCodeReference);
  const appClearCodeReferences = useAppStore((state) => state.clearCodeReferences);
  const appRemoveMessageReference = useAppStore((state) => state.removeMessageReference);
  const appClearMessageReferences = useAppStore((state) => state.clearMessageReferences);
  const appAddFileReference = useAppStore((state) => state.addFileReference);
  const appRemoveFileReference = useAppStore((state) => state.removeFileReference);
  const appClearFileReferences = useAppStore((state) => state.clearFileReferences);
  const referenceActions = useMemo(() => controller ? {
    removeCodeReference: (...args: Parameters<typeof appRemoveCodeReference>) => { void args; },
    updateCodeReference: (...args: Parameters<typeof appUpdateCodeReference>) => { void args; },
    clearCodeReferences: (...args: Parameters<typeof appClearCodeReferences>) => { void args; },
    removeMessageReference: (...args: Parameters<typeof appRemoveMessageReference>) => { void args; },
    clearMessageReferences: (...args: Parameters<typeof appClearMessageReferences>) => { void args; },
    addFileReference: (...args: Parameters<typeof appAddFileReference>) => { void args; },
    removeFileReference: (...args: Parameters<typeof appRemoveFileReference>) => { void args; },
    clearFileReferences: (...args: Parameters<typeof appClearFileReferences>) => { void args; },
  } : {
    removeCodeReference: appRemoveCodeReference,
    updateCodeReference: appUpdateCodeReference,
    clearCodeReferences: appClearCodeReferences,
    removeMessageReference: appRemoveMessageReference,
    clearMessageReferences: appClearMessageReferences,
    addFileReference: appAddFileReference,
    removeFileReference: appRemoveFileReference,
    clearFileReferences: appClearFileReferences,
  }, [appAddFileReference, appClearCodeReferences, appClearFileReferences, appClearMessageReferences, appRemoveCodeReference, appRemoveFileReference, appRemoveMessageReference, appUpdateCodeReference, controller]);
  const {
    removeCodeReference,
    updateCodeReference,
    clearCodeReferences,
    removeMessageReference,
    clearMessageReferences,
    addFileReference,
    removeFileReference,
    clearFileReferences,
  } = referenceActions;
  const promptRef = useRef<HTMLDivElement | null>(null);
  const promptDraftRef = useRef(prompt);
  const pendingCursorOffsetRef = useRef<number | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileMentionCacheRef = useRef<{ cwd: string; options: FileMentionOption[] } | null>(null);
  const isComposingRef = useRef(false);
  const compositionEndedAtRef = useRef(0);
  const compositionEnterPendingRef = useRef(false);
  const [attachmentsBySessionId, setAttachmentsBySessionId] = useState<Record<string, PromptAttachment[]>>({});
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [queuedMessagesBySession, setQueuedMessagesBySession] = useState<Record<string, QueuedMessageDraft[]>>(
    () => controller ? {} : readQueuedMessagesFromStorage(),
  );
  const [showSlashBrowser, setShowSlashBrowser] = useState(false);
  const [dismissedSlashQuery, setDismissedSlashQuery] = useState<string | null>(null);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [cursorIndex, setCursorIndex] = useState(0);
  const [fileMentionOptions, setFileMentionOptions] = useState<FileMentionOption[]>([]);
  const [fileMentionLoading, setFileMentionLoading] = useState(false);
  const [fileMentionActiveIndex, setFileMentionActiveIndex] = useState(0);
  const [larkMentionOptions, setLarkMentionOptions] = useState<LarkMentionOption[]>([]);
  const [larkMentionLoading, setLarkMentionLoading] = useState(false);
  const [larkMentionActiveIndex, setLarkMentionActiveIndex] = useState(0);
  const [larkMentionUnavailable, setLarkMentionUnavailable] = useState(false);
  const [editingCodeReferenceId, setEditingCodeReferenceId] = useState<string | null>(null);
  const [editingCodeReferenceComment, setEditingCodeReferenceComment] = useState("");
  const [optimizingPrompt, setOptimizingPrompt] = useState(false);
  const [promptFocused, setPromptFocused] = useState(false);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const autoDispatchRef = useRef<string | null>(null);
  const appendInFlightIdsRef = useRef<Set<string>>(new Set());
  const forkInFlightIdsRef = useRef<Set<string>>(new Set());
  const [forkInFlightIds, setForkInFlightIds] = useState<Set<string>>(() => new Set());
  const submitInFlightRef = useRef(false);
  const [submissionStatus, setSubmissionStatus] = useState<string | null>(null);
  const [goalNow, setGoalNow] = useState(() => Date.now());
  const [goalModeEnabled, setGoalModeEnabled] = useState(false);
  const [workflowForceEnabled, setWorkflowForceEnabled] = useState(false);
  const [imageGenerationConfigsBySession, setImageGenerationConfigsBySession] = useState<Record<string, ImageGenerationConfig>>({});
  const [imageGenerationConfigOpen, setImageGenerationConfigOpen] = useState(false);
  const [dismissedGoalKeyBySessionId, setDismissedGoalKeyBySessionId] = useState<Record<string, string>>({});
  const appSetGlobalError = useAppStore((state) => state.setGlobalError);
  const setGlobalError = controller?.setError ?? appSetGlobalError;
  const runtimeModel = controller?.model ?? storeRuntimeModel;
  const reasoningMode = controller?.reasoningMode ?? storeReasoningMode;
  const setReasoningMode = controller?.setReasoningMode ?? appSetReasoningMode;
  const browserAnnotationActions = useMemo(() => controller ? {
    setBrowserAnnotations: (...args: Parameters<typeof appSetBrowserAnnotations>) => { void args; },
    setBrowserWorkbenchAnnotations: (...args: Parameters<typeof appSetBrowserWorkbenchAnnotations>) => { void args; },
    clearBrowserAnnotations: (...args: Parameters<typeof appClearBrowserAnnotations>) => { void args; },
  } : {
    setBrowserAnnotations: appSetBrowserAnnotations,
    setBrowserWorkbenchAnnotations: appSetBrowserWorkbenchAnnotations,
    clearBrowserAnnotations: appClearBrowserAnnotations,
  }, [appClearBrowserAnnotations, appSetBrowserAnnotations, appSetBrowserWorkbenchAnnotations, controller]);
  const { setBrowserAnnotations, setBrowserWorkbenchAnnotations, clearBrowserAnnotations } = browserAnnotationActions;
  const composerDraftSessionKey = getPromptDraftSessionKey(activeSessionId);
  const imageGenerationConfig = imageGenerationConfigsBySession[composerDraftSessionKey] ?? DEFAULT_IMAGE_GENERATION_CONFIG;
  const setImageGenerationConfig = useCallback((nextConfig: ImageGenerationConfig) => {
    setImageGenerationConfigsBySession((current) => ({
      ...current,
      [composerDraftSessionKey]: nextConfig,
    }));
  }, [composerDraftSessionKey]);
  const clearImageGenerationConfig = useCallback(() => {
    setImageGenerationConfigsBySession((current) => {
      if (!current[composerDraftSessionKey]) return current;
      const next = { ...current };
      delete next[composerDraftSessionKey];
      return next;
    });
  }, [composerDraftSessionKey]);
  const codeReferenceSessionKey = getCodeReferenceSessionKey(activeSessionId);
  const storeSelectedSessionCwd = useAppStore((state) => {
    if (!activeSessionId) return "";
    return (state.sessions[activeSessionId] ?? state.archivedSessions[activeSessionId])?.cwd ?? "";
  });
  const storeSelectedSessionModel = useAppStore((state) => {
    if (!activeSessionId) return "";
    return (state.sessions[activeSessionId] ?? state.archivedSessions[activeSessionId])?.model?.trim() ?? "";
  });
  const storeSelectedSessionConfigProfileId = useAppStore((state) => {
    if (!activeSessionId) return "";
    return (state.sessions[activeSessionId] ?? state.archivedSessions[activeSessionId])?.configProfileId?.trim() ?? "";
  });
  const activeSessionCwd = controller?.cwd ?? storeSelectedSessionCwd;
  const activeSessionModel = controller?.model?.trim() ?? storeSelectedSessionModel;
  const activeSessionConfigProfileId = controller?.configProfileId?.trim() ?? storeSelectedSessionConfigProfileId;
  const activeGoalKey = activeGoal && activeSessionId
    ? `${activeSessionId}:${activeGoal.status}:${activeGoal.updatedAt}:${activeGoal.objective}`
    : "";
  const visibleGoal = activeGoal && activeGoalKey !== dismissedGoalKeyBySessionId[activeSessionId || ""]
    ? activeGoal
    : undefined;
  const dismissVisibleGoal = useCallback(() => {
    if (!activeSessionId || !activeGoalKey) return;
    setDismissedGoalKeyBySessionId((current) => ({
      ...current,
      [activeSessionId]: activeGoalKey,
    }));
  }, [activeGoalKey, activeSessionId]);
  const effectiveCwd = activeSessionCwd.trim() || selectedWorkspaceCwd;
  const localAttachments = attachmentsBySessionId[composerDraftSessionKey] ?? EMPTY_ATTACHMENTS;
  const attachments = controller?.attachments ?? localAttachments;
  const setAttachments = useCallback((nextAttachments: SetStateAction<PromptAttachment[]>) => {
    if (controller) {
      const resolvedAttachments = typeof nextAttachments === "function"
        ? nextAttachments(controller.attachments)
        : nextAttachments;
      controller.setAttachments(resolvedAttachments);
      return;
    }
    setAttachmentsBySessionId((current) => {
      const currentAttachments = current[composerDraftSessionKey] ?? EMPTY_ATTACHMENTS;
      const resolvedAttachments = typeof nextAttachments === "function"
        ? nextAttachments(currentAttachments)
        : nextAttachments;
      if (resolvedAttachments.length === 0) {
        if (!current[composerDraftSessionKey]) return current;
        const nextBySession = { ...current };
        delete nextBySession[composerDraftSessionKey];
        return nextBySession;
      }
      return {
        ...current,
        [composerDraftSessionKey]: resolvedAttachments,
      };
    });
  }, [composerDraftSessionKey, controller]);
  const codeReferences = controller ? EMPTY_CODE_REFERENCES : codeReferencesBySessionId[codeReferenceSessionKey] || EMPTY_CODE_REFERENCES;
  const messageReferences = controller ? EMPTY_MESSAGE_REFERENCES : messageReferencesBySessionId[codeReferenceSessionKey] || EMPTY_MESSAGE_REFERENCES;
  const fileReferences = controller ? EMPTY_FILE_REFERENCES : fileReferencesBySessionId[codeReferenceSessionKey] || EMPTY_FILE_REFERENCES;
  const slashDisplayParts = useMemo(() => buildSlashCommandDisplayParts(prompt, slashCommands), [prompt, slashCommands]);
  const slashCommandContext = useMemo(() => {
    const context = getSlashCommandContext(prompt, cursorIndex || prompt.length);
    return isCompletedSlashCommandContext(prompt, context) ? null : context;
  }, [cursorIndex, prompt]);
  const slashQuery = slashCommandContext?.query ?? getSlashCommandQuery(prompt, cursorIndex || prompt.length);
  const fileMentionContext = useMemo(
    () => getFileMentionContext(prompt, cursorIndex || prompt.length),
    [cursorIndex, prompt],
  );
  const larkMentionContext = useMemo(
    () => getLarkMentionContext(prompt, cursorIndex || prompt.length),
    [cursorIndex, prompt],
  );
  const hasLarkMentionContext = Boolean(larkMentionContext);
  const deferredFileMentionQuery = useDeferredValue(fileMentionContext?.query ?? "");
  const deferredLarkMentionQuery = useDeferredValue(larkMentionContext?.query ?? "");
  const currentSessionQueue = useMemo(() => {
    if (!activeSessionId) return [];
    return queuedMessagesBySession[activeSessionId] ?? [];
  }, [activeSessionId, queuedMessagesBySession]);
  const hasDraft = prompt.trim().length > 0
    || attachments.length > 0
    || browserAnnotations.length > 0
    || codeReferences.length > 0
    || messageReferences.length > 0
    || fileReferences.length > 0;
  const filteredSlashCommands = useMemo(() => {
    const activeSlashQuery = showSlashBrowser ? "" : slashQuery;
    if (activeSlashQuery === null) return [];

    const normalizedSlashQuery = activeSlashQuery.toLowerCase();
    const matchedCommands = !activeSlashQuery
      ? slashCommands
      : slashCommands.filter((command) => {
          const name = command.name.toLowerCase();
          const description = command.description?.toLowerCase() ?? "";
          return name.includes(normalizedSlashQuery) || description.includes(normalizedSlashQuery);
        });

    return matchedCommands;
  }, [showSlashBrowser, slashCommands, slashQuery]);
  const slashPaletteDismissed = isDismissedSlashCommandQuery(prompt, dismissedSlashQuery, showSlashBrowser, cursorIndex || prompt.length);
  const showSlashPalette = (slashQuery !== null || showSlashBrowser)
    && filteredSlashCommands.length > 0
    && !slashPaletteDismissed
    && !disabled;
  const filteredFileMentionOptions = useMemo(() => {
    if (!fileMentionContext) return [];
    const query = normalizeMentionPath(deferredFileMentionQuery.replace(/^["']|["']$/g, "")).toLowerCase();
    if (!query) {
      return fileMentionOptions.slice(0, FILE_MENTION_PREVIEW_LIMIT);
    }

    return fileMentionOptions
      .map((option) => {
        const score = scoreFileMentionOption(option, query);
        return score === null
          ? null
          : {
              option,
              score: score + (option.kind === "file" ? 0 : 0.2),
            };
      })
      .filter((item): item is { option: FileMentionOption; score: number } => Boolean(item))
      .sort((a, b) => a.score - b.score || a.option.label.localeCompare(b.option.label, "zh-CN"))
      .slice(0, FILE_MENTION_PREVIEW_LIMIT)
      .map((item) => item.option);
  }, [deferredFileMentionQuery, fileMentionContext, fileMentionOptions]);
  const useLarkMentionSearch = Boolean(
    larkMentionContext
    && /\p{Script=Han}/u.test(deferredLarkMentionQuery)
    && !larkMentionUnavailable
  );
  const showLarkMentionPalette = useLarkMentionSearch
    && !showSlashPalette
    && !disabled
    && (larkMentionLoading || larkMentionOptions.length > 0);
  const showFileMentionPalette = Boolean(fileMentionContext)
    && !useLarkMentionSearch
    && !showSlashPalette
    && !disabled
    && (fileMentionLoading || filteredFileMentionOptions.length > 0);
  const enabledProfiles = useMemo<ApiConfigProfile[]>(() => getEnabledProfiles(apiConfigSettings.profiles), [apiConfigSettings.profiles]);
  const deploymentOptions = useMemo(() => getRoutedModelOptionsForProfiles(enabledProfiles), [enabledProfiles]);
  const fallbackRoutedModelOptions = useMemo(() => getAutomaticRoutedModelOptionsForProfiles(enabledProfiles), [enabledProfiles]);
  const availableModels = useMemo(() => deploymentOptions.map((option) => option.value), [deploymentOptions]);
  const modelSelectOptions = useMemo(() => deploymentOptions.map((option) => ({
    value: option.deploymentKey,
    label: option.label,
    description: option.routeLabel,
    badge: option.routingWeight > 0 ? `W${option.routingWeight}` : option.providerLabel,
    title: `${option.value} -> ${option.routeLabel}`,
    contextWindow: option.contextWindow,
    ownedBy: option.ownedBy,
    supportedEndpointTypes: option.supportedEndpointTypes,
    enableGroups: option.enableGroups,
  })), [deploymentOptions]);
  const activeProfile = enabledProfiles[0];
  const explicitRuntimeModel = activeSessionModel || runtimeModel.trim();
  const explicitConfigProfileId = activeSessionConfigProfileId || storeRuntimeConfigProfileId.trim();
  const routedRuntimeModel = explicitConfigProfileId
    ? undefined
    : fallbackRoutedModelOptions.find((option) => areModelNamesEquivalent(option.value, explicitRuntimeModel))?.value;
  const selectedRuntimeModel = resolveAvailableModelName(
    routedRuntimeModel
      || (explicitConfigProfileId ? explicitRuntimeModel : undefined)
      || fallbackRoutedModelOptions[0]?.value
      || activeProfile?.model?.trim(),
    availableModels,
  );
  const fallbackProfileId = fallbackRoutedModelOptions.find((option) => option.value === selectedRuntimeModel)?.profileId;
  const selectedDeployment = deploymentOptions.find((option) => (
    option.value === selectedRuntimeModel && option.profileId === explicitConfigProfileId
  )) ?? deploymentOptions.find((option) => (
    option.value === selectedRuntimeModel && option.profileId === fallbackProfileId
  )) ?? deploymentOptions.find((option) => option.value === selectedRuntimeModel);
  const selectedRuntimeDeploymentKey = selectedDeployment?.deploymentKey ?? "";
  const selectedRuntimeConfigProfileId = selectedDeployment?.profileId;
  const handleRuntimeModelChange = useCallback((deploymentKey: string) => {
    const selectedOption = deploymentOptions.find((option) => option.deploymentKey === deploymentKey);
    if (!selectedOption) return;
    const nextModel = selectedOption.value;
    const nextConfigProfileId = selectedOption.profileId;
    if (controller) {
      controller.setModel(nextModel, nextConfigProfileId);
      return;
    }
    appSetRuntimeModel(nextModel, nextConfigProfileId);
    if (activeSessionId) {
      appSetSessionModel(activeSessionId, nextModel, nextConfigProfileId);
      sendEvent({
        type: "session.set_model",
        payload: {
          sessionId: activeSessionId,
          model: nextModel,
          configProfileId: nextConfigProfileId,
        },
      });
    }
  }, [activeSessionId, appSetRuntimeModel, appSetSessionModel, controller, deploymentOptions, sendEvent]);
  useEffect(() => {
    promptDraftRef.current = prompt;
  }, [prompt]);

  const focusPromptEditor = useCallback((offset?: number) => {
    if (typeof offset === "number") {
      pendingCursorOffsetRef.current = Math.max(0, offset);
    }
    window.setTimeout(() => {
      const editor = promptRef.current;
      if (!editor) return;
      editor.focus();
      if (pendingCursorOffsetRef.current !== null) {
        restoreEditorSelection(editor, pendingCursorOffsetRef.current);
        pendingCursorOffsetRef.current = null;
      }
    }, 0);
  }, []);

  const readCurrentPromptDraft = useCallback(() => (
    promptRef.current ? getPromptTextFromEditor(promptRef.current) : promptDraftRef.current
  ), []);

  const setPromptDraft = useCallback((
    nextPrompt: string,
    nextCursorIndex = nextPrompt.length,
    options: { preserveImageGenerationConfig?: boolean } = {},
  ) => {
    if (
      !options.preserveImageGenerationConfig
      && readCurrentPromptDraft().includes(IMAGE_GENERATION_PLUGIN_TOKEN)
      && !nextPrompt.includes(IMAGE_GENERATION_PLUGIN_TOKEN)
    ) {
      clearImageGenerationConfig();
    }
    promptDraftRef.current = nextPrompt;
    pendingCursorOffsetRef.current = nextCursorIndex;
    const editor = promptRef.current;
    if (editor && !isComposingRef.current) {
      renderPromptEditorContent(
        editor,
        buildSlashCommandDisplayParts(nextPrompt, slashCommands),
        () => setImageGenerationConfigOpen(true),
        () => setPromptDraft(readCurrentPromptDraft().replaceAll(IMAGE_GENERATION_PLUGIN_TOKEN, "")),
      );
      editor.dataset.renderedPrompt = nextPrompt;
      if (document.activeElement === editor) {
        restoreEditorSelection(editor, nextCursorIndex);
      }
      pendingCursorOffsetRef.current = null;
    }
    setPrompt(nextPrompt);
    setCursorIndex(nextCursorIndex);
  }, [clearImageGenerationConfig, readCurrentPromptDraft, setPrompt, slashCommands]);

  const isCompositionSettling = useCallback(() => (
    Date.now() - compositionEndedAtRef.current < IME_ENTER_GRACE_MS
  ), []);

  const clearCompositionEnterGuard = useCallback(() => {
    compositionEnterPendingRef.current = false;
    compositionEndedAtRef.current = 0;
  }, []);

  const handleCompositionStart = useCallback(() => {
    isComposingRef.current = true;
    const editor = promptRef.current;
    if (editor && preparePromptEditorForNativeComposition(editor)) {
      editor.dataset.renderedPrompt = "";
    }
  }, []);

  const handleCompositionEnd = useCallback(() => {
    isComposingRef.current = false;
    compositionEndedAtRef.current = Date.now();
  }, []);

  const getCurrentPromptDraft = useCallback(() => {
    const nextPrompt = readCurrentPromptDraft();
    promptDraftRef.current = nextPrompt;
    if (nextPrompt !== prompt) {
      setPrompt(nextPrompt);
    }
    return nextPrompt;
  }, [prompt, readCurrentPromptDraft, setPrompt]);

  const handleOptimizePrompt = useCallback(async () => {
    if (disabled || optimizingPrompt) return;

    const sourcePrompt = prompt.trim();
    if (!sourcePrompt) {
      setGlobalError("请先在输入框里写一段 prompt。");
      focusPromptEditor();
      return;
    }

    setOptimizingPrompt(true);
    setSubmissionStatus("正在优化 Prompt...");
    try {
      const result = await window.electron.invoke<PromptOptimizeResult>("prompt:optimize", {
        prompt: sourcePrompt,
        model: selectedRuntimeModel || undefined,
        configProfileId: selectedRuntimeConfigProfileId,
      });

      if (!result?.success || !result.optimizedPrompt?.trim()) {
        setGlobalError(result?.error || "Prompt 优化失败。");
        return;
      }

      const optimizedPrompt = result.optimizedPrompt.trim();
      setPromptDraft(optimizedPrompt, optimizedPrompt.length);
      setShowSlashBrowser(false);
      setDismissedSlashQuery(null);
      setGlobalError(null);
      focusPromptEditor(optimizedPrompt.length);
    } catch (error) {
      setGlobalError(error instanceof Error ? error.message : "Prompt 优化失败。");
    } finally {
      setSubmissionStatus(null);
      setOptimizingPrompt(false);
    }
  }, [disabled, focusPromptEditor, optimizingPrompt, prompt, selectedRuntimeConfigProfileId, selectedRuntimeModel, setGlobalError, setPromptDraft]);

  const clearComposer = useCallback(() => {
    setPromptDraft("", 0);
    clearImageGenerationConfig();
    setAttachments([]);
    setFileMentionActiveIndex(0);
    setSlashActiveIndex(0);
    clearCodeReferences(activeSessionId);
    clearMessageReferences(activeSessionId);
    clearFileReferences(activeSessionId);
    if (activeSessionId) {
      setBrowserWorkbenchAnnotations(activeSessionId, []);
    }
    clearBrowserAnnotations();
    void resetBrowserWorkbenchAnnotationState(window.electron, activeSessionId ?? undefined)
      .catch((error) => console.warn("Failed to reset browser annotation state:", error));
    setShowSlashBrowser(false);
    setDismissedSlashQuery(null);
  }, [activeSessionId, clearBrowserAnnotations, clearCodeReferences, clearFileReferences, clearImageGenerationConfig, clearMessageReferences, setAttachments, setBrowserWorkbenchAnnotations, setPromptDraft]);

  const clearPromptDraftText = useCallback(() => {
    setPromptDraft("", 0, { preserveImageGenerationConfig: true });
    setShowSlashBrowser(false);
    setDismissedSlashQuery(null);
  }, [setPromptDraft]);

  const removeBrowserAnnotationDraft = useCallback((annotationId: string) => {
    const nextAnnotations = browserAnnotations.filter((item) => item.id !== annotationId);
    if (activeSessionId) {
      setBrowserWorkbenchAnnotations(activeSessionId, nextAnnotations);
    } else {
      setBrowserAnnotations(nextAnnotations);
    }
    void window.electron.removeBrowserWorkbenchAnnotation?.(annotationId, activeSessionId ?? undefined)
      .catch((error) => console.warn("Failed to remove browser annotation marker:", error));
  }, [activeSessionId, browserAnnotations, setBrowserAnnotations, setBrowserWorkbenchAnnotations]);

  const clearBrowserAnnotationDrafts = useCallback(() => {
    if (activeSessionId) {
      setBrowserWorkbenchAnnotations(activeSessionId, []);
    } else {
      clearBrowserAnnotations();
    }
    void window.electron.clearBrowserWorkbenchAnnotations(activeSessionId ?? undefined)
      .catch((error) => console.warn("Failed to clear browser annotation markers:", error));
  }, [activeSessionId, clearBrowserAnnotations, setBrowserWorkbenchAnnotations]);

  const syncPromptEditorState = useCallback(() => {
    const editor = promptRef.current;
    if (!editor) {
      setCursorIndex(prompt.length);
      return;
    }
    const nextPrompt = getPromptTextFromEditor(editor);
    const nextCursor = getSelectionOffsetInEditor(editor);
    promptDraftRef.current = nextPrompt;
    setCursorIndex(nextCursor);
    if (nextPrompt !== prompt) {
      setPrompt(nextPrompt);
    }
  }, [prompt, setPrompt]);

  const setQueuedForkInFlight = useCallback((queueId: string, inFlight: boolean) => {
    if (inFlight) {
      forkInFlightIdsRef.current.add(queueId);
    } else {
      forkInFlightIdsRef.current.delete(queueId);
    }
    setForkInFlightIds(new Set(forkInFlightIdsRef.current));
  }, []);

  const removeQueuedDraft = useCallback((queueId: string, sessionId = activeSessionId) => {
    if (!sessionId) return;
    appendInFlightIdsRef.current.delete(queueId);
    setQueuedForkInFlight(queueId, false);
    setQueuedMessagesBySession((current) => {
      const nextQueue = (current[sessionId] ?? []).filter((item) => item.id !== queueId);
      if (nextQueue.length === 0) {
        const rest = { ...current };
        delete rest[sessionId];
        return rest;
      }
      return {
        ...current,
        [sessionId]: nextQueue,
      };
    });
  }, [activeSessionId, setQueuedForkInFlight]);

  const prepareQueuedAttachmentsForDispatch = useCallback(async (
    promptValue: string,
    draftAttachments: PromptAttachment[],
  ): Promise<PromptAttachment[] | null> => {
    void promptValue;
    return draftAttachments;
  }, []);

  const appendQueuedDraft = useCallback(async (queuedMessage: QueuedMessageDraft) => {
    if (!activeSessionId) return;
    if (appendInFlightIdsRef.current.has(queuedMessage.id)) return;
    const preparedAttachments = await prepareQueuedAttachmentsForDispatch(queuedMessage.prompt, queuedMessage.attachments);
    if (!preparedAttachments) return;

    appendInFlightIdsRef.current.add(queuedMessage.id);
    sendEvent({
      type: "session.append",
      payload: {
        sessionId: activeSessionId,
        requestId: queuedMessage.id,
        prompt: queuedMessage.prompt,
        agentPrompt: queuedMessage.agentPrompt,
        attachments: preparedAttachments,
      },
    });
  }, [activeSessionId, prepareQueuedAttachmentsForDispatch, sendEvent]);

  const forkQueuedDraft = useCallback(async (queuedMessage: QueuedMessageDraft) => {
    if (!activeSessionId || !forkPromptDraft) return;
    if (!queuedForkPointMessageId) {
      setGlobalError("当前会话还没有可 Fork 的已完成助手回复，消息仍保留在待发送队列中。");
      return;
    }
    if (forkInFlightIdsRef.current.has(queuedMessage.id)) return;

    const preparedAttachments = await prepareQueuedAttachmentsForDispatch(queuedMessage.prompt, queuedMessage.attachments);
    if (!preparedAttachments) return;

    setQueuedForkInFlight(queuedMessage.id, true);
    const started = await forkPromptDraft(
      queuedForkPointMessageId,
      queuedMessage.id,
      queuedMessage.prompt,
      preparedAttachments,
      { agentPrompt: queuedMessage.agentPrompt },
    );
    if (!started) {
      setQueuedForkInFlight(queuedMessage.id, false);
    }
  }, [activeSessionId, forkPromptDraft, prepareQueuedAttachmentsForDispatch, queuedForkPointMessageId, setGlobalError, setQueuedForkInFlight]);

  useEffect(() => {
    const handleAppendResult = (event: Event) => {
      const detail = (event as CustomEvent<PromptAppendResultDetail>).detail;
      if (!detail || !appendInFlightIdsRef.current.has(detail.requestId)) return;
      appendInFlightIdsRef.current.delete(detail.requestId);
      if (!detail.success) {
        setGlobalError(detail.error || "插入补充指令失败，消息已保留在待发送队列中。");
        return;
      }

      removeQueuedDraft(detail.requestId, detail.sessionId);
      onSendMessage?.();
      window.dispatchEvent(new CustomEvent(PROMPT_SENT_EVENT));
    };

    window.addEventListener(PROMPT_APPEND_RESULT_EVENT, handleAppendResult);
    return () => window.removeEventListener(PROMPT_APPEND_RESULT_EVENT, handleAppendResult);
  }, [onSendMessage, removeQueuedDraft, setGlobalError]);

  useEffect(() => {
    const handleForkResult = (event: Event) => {
      const detail = (event as CustomEvent<PromptForkResultDetail>).detail;
      if (!detail || !forkInFlightIdsRef.current.has(detail.requestId)) return;
      setQueuedForkInFlight(detail.requestId, false);
      if (!detail.success) {
        setGlobalError(detail.error || "Fork 执行失败，消息已保留在待发送队列中。");
        return;
      }

      removeQueuedDraft(detail.requestId, detail.sourceSessionId);
      onSendMessage?.();
      window.dispatchEvent(new CustomEvent(PROMPT_SENT_EVENT));
    };

    window.addEventListener(PROMPT_FORK_RESULT_EVENT, handleForkResult);
    return () => window.removeEventListener(PROMPT_FORK_RESULT_EVENT, handleForkResult);
  }, [onSendMessage, removeQueuedDraft, setGlobalError, setQueuedForkInFlight]);

  const editQueuedDraft = useCallback((queuedMessage: QueuedMessageDraft) => {
    const restoredImagePlugin = restoreImageGenerationPluginFromPrompt(queuedMessage.agentPrompt ?? queuedMessage.prompt);
    const editablePrompt = restoredImagePlugin?.prompt ?? queuedMessage.prompt;
    if (restoredImagePlugin) {
      setImageGenerationConfig(restoredImagePlugin.config);
    }
    setPromptDraft(editablePrompt, editablePrompt.length);
    setAttachments(queuedMessage.attachments);
    removeQueuedDraft(queuedMessage.id, activeSessionId);
    focusPromptEditor(editablePrompt.length);
  }, [activeSessionId, focusPromptEditor, removeQueuedDraft, setAttachments, setImageGenerationConfig, setPromptDraft]);

  const queueCurrentDraft = useCallback((promptOverride?: string) => {
    if (!activeSessionId) return false;
    const currentPrompt = formatComposerModePrompt(promptOverride ?? promptDraftRef.current, {
      goalModeEnabled,
      workflowForceEnabled,
    });
    const currentHasDraft = currentPrompt.trim().length > 0
      || attachments.length > 0
      || browserAnnotations.length > 0
      || codeReferences.length > 0
      || messageReferences.length > 0
      || fileReferences.length > 0;
    if (!currentHasDraft) return false;

    const promptWithAnnotations = mergePromptWithComposerContext(currentPrompt, {
      codeReferences,
      fileReferences,
      messageReferences,
      browserAnnotations,
    });
    const promptForDispatch = mergePromptWithImageGenerationConfig(promptWithAnnotations, imageGenerationConfig);
    const validationError = validatePromptDraft(promptForDispatch);
    if (validationError) {
      setGlobalError(validationError);
      return false;
    }

    const nextQueuedMessage: QueuedMessageDraft = {
      id: crypto.randomUUID(),
      prompt: getImageGenerationDisplayPrompt(promptWithAnnotations),
      agentPrompt: promptForDispatch,
      attachments,
      createdAt: Date.now(),
    };

    setQueuedMessagesBySession((current) => ({
      ...current,
      [activeSessionId]: [...(current[activeSessionId] ?? []), nextQueuedMessage],
    }));
    clearComposer();
    setGoalModeEnabled(false);
    setWorkflowForceEnabled(false);
    setGlobalError(null);
    window.dispatchEvent(new CustomEvent(PROMPT_SENT_EVENT));
    return true;
  }, [activeSessionId, attachments, browserAnnotations, clearComposer, codeReferences, fileReferences, goalModeEnabled, imageGenerationConfig, messageReferences, setGlobalError, validatePromptDraft, workflowForceEnabled]);

  const submitCurrentInput = useCallback(async () => {
    const promptSnapshot = getCurrentPromptDraft();
    const currentHasDraft = promptSnapshot.trim().length > 0
      || attachments.length > 0
      || browserAnnotations.length > 0
      || codeReferences.length > 0
      || messageReferences.length > 0
      || fileReferences.length > 0;
    if (!currentHasDraft) return false;
    if (submitInFlightRef.current) return false;

    submitInFlightRef.current = true;
    try {
      if (isRunning) {
        if (controller) {
          setGlobalError("当前侧聊仍在执行中，请等待完成或先停止。");
          return false;
        }
        const queued = queueCurrentDraft(promptSnapshot);
        if (queued) incrementModelUsage(selectedRuntimeModel);
        return queued;
      }

      const attachmentsSnapshot = attachments;
      const promptForMode = formatComposerModePrompt(promptSnapshot, {
        goalModeEnabled,
        workflowForceEnabled,
      });
      const promptWithAnnotations = mergePromptWithComposerContext(promptForMode, {
        codeReferences,
        fileReferences,
        messageReferences,
        browserAnnotations,
      });
      const promptForDispatch = mergePromptWithImageGenerationConfig(promptWithAnnotations, imageGenerationConfig);
      const displayPrompt = getImageGenerationDisplayPrompt(promptWithAnnotations);
      const validationError = validatePromptDraft(promptForDispatch);
      if (validationError) {
        setGlobalError(validationError);
        return false;
      }

      setSubmissionStatus("正在发送...");
      clearPromptDraftText();

      const sent = await sendPromptDraft(displayPrompt, attachmentsSnapshot, {
        agentPrompt: promptForDispatch,
        clearPrompt: false,
      });
      if (sent) {
        incrementModelUsage(selectedRuntimeModel);
        clearComposer();
        setGoalModeEnabled(false);
        setWorkflowForceEnabled(false);
        onSendMessage?.();
        window.dispatchEvent(new CustomEvent(PROMPT_SENT_EVENT));
      } else {
        setPromptDraft(promptSnapshot, promptSnapshot.length);
        setAttachments(attachmentsSnapshot);
      }
      return sent;
    } finally {
      setSubmissionStatus(null);
      submitInFlightRef.current = false;
    }
  }, [attachments, browserAnnotations, clearComposer, clearPromptDraftText, codeReferences, controller, fileReferences, getCurrentPromptDraft, goalModeEnabled, imageGenerationConfig, isRunning, messageReferences, onSendMessage, queueCurrentDraft, selectedRuntimeModel, sendPromptDraft, setAttachments, setGlobalError, setPromptDraft, validatePromptDraft, workflowForceEnabled]);

  const executePluginCommand = useCallback(async (command: PluginCommandRequest) => {
    if (disabled || submitInFlightRef.current) return;

    submitInFlightRef.current = true;
    setSubmissionStatus(`正在执行${command.title}...`);
    try {
      const workflow = await window.electron.pluginHost.invoke(
        command.pluginId,
        `command:${command.commandId}`,
      );
      if (!workflow.ok) throw new Error(workflow.error.message);
      const launch = parseDatasetConfigLaunch((workflow.value as { launch?: unknown }).launch);
      if (launch) {
        window.dispatchEvent(new CustomEvent(OPEN_BACKEND_DATASET_CONFIG_EVENT, {
          detail: { launch },
        }));
        return;
      }
      const pluginPrompt = (workflow.value as { prompt?: unknown }).prompt;
      if (typeof pluginPrompt !== "string" || !pluginPrompt.trim()) {
        throw new Error(`插件命令“${command.title}”没有返回可执行的启动指令。`);
      }
      const sent = await sendPromptDraft(pluginPrompt, [], { clearPrompt: false });
      if (!sent) return;
      incrementModelUsage(selectedRuntimeModel);
      onSendMessage?.();
      window.dispatchEvent(new CustomEvent(PROMPT_SENT_EVENT));
    } catch (error) {
      setGlobalError(`执行插件命令“${command.title}”失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setSubmissionStatus(null);
      submitInFlightRef.current = false;
    }
  }, [disabled, onSendMessage, selectedRuntimeModel, sendPromptDraft, setGlobalError]);

  useEffect(() => {
    const handlePromptSubmit = () => {
      if (disabled) return;
      void submitCurrentInput();
    };

    window.addEventListener(PROMPT_SUBMIT_EVENT, handlePromptSubmit);
    return () => window.removeEventListener(PROMPT_SUBMIT_EVENT, handlePromptSubmit);
  }, [disabled, submitCurrentInput]);

  const insertFileMention = useCallback((option: FileMentionOption) => {
    if (!fileMentionContext) return;
    const before = prompt.slice(0, fileMentionContext.start).replace(/[ \t]+$/g, "");
    const after = prompt.slice(fileMentionContext.end).replace(/^[ \t]+/g, "");
    const joiner = before && after ? " " : "";
    const nextPrompt = `${before}${joiner}${after}`;
    const nextCursor = before.length + joiner.length;

    addFileReference(activeSessionId, {
      kind: option.kind,
      path: option.path,
      name: option.name,
      label: option.label,
      workspaceRoot: effectiveCwd,
    });
    setPromptDraft(nextPrompt, nextCursor);
    setFileMentionActiveIndex(0);
    focusPromptEditor(nextCursor);
  }, [activeSessionId, addFileReference, effectiveCwd, fileMentionContext, focusPromptEditor, prompt, setPromptDraft]);

  const refreshFileMentionOptions = useCallback(() => {
    const workspaceRoot = effectiveCwd;
    if (!workspaceRoot) return;
    fileMentionCacheRef.current = null;
    setFileMentionLoading(true);
    void collectFileMentionOptions(workspaceRoot)
      .then((options) => {
        fileMentionCacheRef.current = { cwd: workspaceRoot, options };
        setFileMentionOptions(options);
      })
      .finally(() => setFileMentionLoading(false));
  }, [effectiveCwd]);

  const insertLarkMention = useCallback((option: LarkMentionOption) => {
    if (!larkMentionContext) return;
    const before = prompt.slice(0, larkMentionContext.start);
    const after = prompt.slice(larkMentionContext.end);
    const replacement = serializeLarkMention(option);
    const nextPrompt = `${before}${replacement}${after}`;
    const nextCursor = before.length + replacement.length;

    setPromptDraft(nextPrompt, nextCursor);
    setLarkMentionActiveIndex(0);
    focusPromptEditor(nextCursor);
  }, [focusPromptEditor, larkMentionContext, prompt, setPromptDraft]);

  const selectSlashCommand = useCallback((command: SlashCommandOption) => {
    const context = slashCommandContext;
    const before = context ? prompt.slice(0, context.start) : prompt.slice(0, cursorIndex || prompt.length);
    const after = context ? prompt.slice(context.end) : prompt.slice(cursorIndex || prompt.length);
    const replacement = serializeSlashCommandDraft(command.name, "");
    const nextPrompt = `${before}${replacement}${after.replace(/^\s+/u, "")}`;
    const nextCursor = before.length + replacement.length;
    setPromptDraft(nextPrompt, nextCursor);
    setDismissedSlashQuery(command.name.toLowerCase());
    setShowSlashBrowser(false);
    focusPromptEditor(nextCursor);
  }, [cursorIndex, focusPromptEditor, prompt, setPromptDraft, slashCommandContext]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const keyboardEvent = {
      key: e.key,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      ctrlKey: e.ctrlKey,
      nativeEvent: {
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.nativeEvent.keyCode,
        which: e.nativeEvent.which,
      },
    };
    if (e.key === "Enter") {
      if (isComposingRef.current) {
        return;
      }
      e.preventDefault();
    }
    if (shouldBlockPromptEnterAfterComposition(keyboardEvent, isComposingRef.current)) {
      compositionEnterPendingRef.current = true;
      return;
    }
    if (e.key !== "Enter" && !e.nativeEvent.isComposing && !isComposingRef.current) {
      clearCompositionEnterGuard();
    }
    if (showSlashPalette) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setSlashActiveIndex((current) => {
          const count = filteredSlashCommands.length;
          if (count === 0) return 0;
          return e.key === "ArrowDown"
            ? (current + 1) % count
            : (current - 1 + count) % count;
        });
        return;
      }
      if (((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") && filteredSlashCommands.length > 0) {
        e.preventDefault();
        const command = filteredSlashCommands[slashActiveIndex] ?? filteredSlashCommands[0];
        selectSlashCommand(command);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setShowSlashBrowser(false);
        setDismissedSlashQuery(slashQuery?.toLowerCase() ?? null);
        return;
      }
    }
    if (showLarkMentionPalette) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setLarkMentionActiveIndex((current) => {
          const count = larkMentionOptions.length;
          if (count === 0) return 0;
          return e.key === "ArrowDown"
            ? (current + 1) % count
            : (current - 1 + count) % count;
        });
        return;
      }
      if (((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") && larkMentionOptions.length > 0) {
        e.preventDefault();
        insertLarkMention(larkMentionOptions[larkMentionActiveIndex] ?? larkMentionOptions[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setLarkMentionOptions([]);
        return;
      }
    }
    if (showFileMentionPalette) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setFileMentionActiveIndex((current) => {
          const count = filteredFileMentionOptions.length;
          if (count === 0) return 0;
          return e.key === "ArrowDown"
            ? (current + 1) % count
            : (current - 1 + count) % count;
        });
        return;
      }
      if (((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") && filteredFileMentionOptions.length > 0) {
        e.preventDefault();
        insertFileMention(filteredFileMentionOptions[fileMentionActiveIndex] ?? filteredFileMentionOptions[0]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setFileMentionOptions([]);
        return;
      }
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      focusPromptEditor();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      clearCompositionEnterGuard();
      void submitCurrentInput();
      return;
    }
    if (shouldInsertPromptNewline(keyboardEvent)) {
      e.preventDefault();
      clearCompositionEnterGuard();
      const editor = promptRef.current;
      const currentPrompt = editor ? getPromptTextFromEditor(editor) : promptDraftRef.current;
      const fallbackCursor = cursorIndex || currentPrompt.length;
      const selection = editor ? getSelectionRangeInEditor(editor) : { start: fallbackCursor, end: fallbackCursor };
      const nextDraft = insertTextIntoPrompt(currentPrompt, "\n", selection.start, selection.end);
      setPromptDraft(nextDraft.prompt, nextDraft.cursorIndex);
      focusPromptEditor(nextDraft.cursorIndex);
      return;
    }
    if (shouldSubmitPromptOnEnter(keyboardEvent, isComposingRef.current)) {
      e.preventDefault();
      clearCompositionEnterGuard();
      void submitCurrentInput();
    }
  };

  const handleButtonClick = () => {
    if (disabled) return;
    if (!hasDraft && isRunning) {
      handleStop();
      return;
    }
    setComposerExpanded(false);
    void submitCurrentInput();
  };

  const handleToggleComposerExpand = useCallback(() => {
    if (disabled) return;
    setComposerExpanded((value) => {
      const next = !value;
      const editor = promptRef.current;
      if (editor) {
        if (next) {
          // 放大：直接把高度固定到 70vh，覆盖内容自适应的小高度
          editor.style.height = EXPANDED_MAX_HEIGHT;
          editor.style.overflowY = "auto";
        } else {
          // 收起：按内容重新计算高度，避免残留放大态的固定高度
          editor.style.height = "auto";
          const scrollHeight = editor.scrollHeight;
          if (scrollHeight > MAX_HEIGHT) {
            editor.style.height = `${MAX_HEIGHT}px`;
            editor.style.overflowY = "auto";
          } else {
            editor.style.height = `${scrollHeight}px`;
            editor.style.overflowY = "hidden";
          }
        }
      }
      return next;
    });
  }, [disabled]);

  const addFiles = useCallback(async (files: FileList | File[]) => {
    const fileArray = Array.from(files);
    if (fileArray.length === 0) return;

    try {
      const nextAttachments = await Promise.all(fileArray.map((file) => fileToAttachment(file)));
      setAttachments((current) => [...current, ...nextAttachments]);
      setGlobalError(null);
    } catch (error) {
      console.error(error);
      setGlobalError(error instanceof Error ? error.message : "读取附件失败。");
    }
  }, [setAttachments, setGlobalError]);

  const handlePaste = useCallback(async (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;

    const clipboardFiles = getClipboardFiles(event.clipboardData);
    if (shouldPreferClipboardImageFiles(event.clipboardData, clipboardFiles)) {
      event.preventDefault();
      await addFiles(clipboardFiles);
      return;
    }

    const plainText = getPlainTextFromClipboardData(event.clipboardData);
    const editor = promptRef.current ?? event.currentTarget;
    const pastePlainText = () => {
      if (!plainText) return false;
      const currentPrompt = getPromptTextFromEditor(editor);
      const fallbackCursor = cursorIndex || currentPrompt.length;
      const selection = getSelectionRangeInEditor(editor) ?? { start: fallbackCursor, end: fallbackCursor };
      const nextDraft = insertTextIntoPrompt(currentPrompt, plainText, selection.start, selection.end);
      setPromptDraft(nextDraft.prompt, nextDraft.cursorIndex);
      focusPromptEditor(nextDraft.cursorIndex);
      return true;
    };

    if (shouldReadNativeClipboardImage(event.clipboardData, clipboardFiles)) {
      event.preventDefault();
      try {
        const nativeClipboardImage = await window.electron.invoke<ClipboardImagePayload | null>("clipboard:read-image");
        if (nativeClipboardImage) {
          await addFiles([clipboardImagePayloadToFile(nativeClipboardImage)]);
          return;
        }
      } catch (error) {
        console.warn("Failed to read native clipboard image:", error);
      }
      pastePlainText();
      return;
    }

    if (plainText) {
      event.preventDefault();
      pastePlainText();
      return;
    }

    if (clipboardFiles.length > 0) {
      event.preventDefault();
      await addFiles(clipboardFiles);
      return;
    }
  }, [addFiles, cursorIndex, disabled, focusPromptEditor, setPromptDraft]);

  const handleFileInputChange = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      await addFiles(event.target.files);
    }
    event.target.value = "";
  }, [addFiles]);

  const handleSelectAttachmentClick = useCallback(() => {
    if (disabled) return;
    fileInputRef.current?.click();
  }, [disabled]);

  const handleComposerDragEnter = useCallback((event: React.DragEvent<HTMLElement>) => {
    if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFiles(true);
  }, [disabled]);

  const handleComposerDragOver = useCallback((event: React.DragEvent<HTMLElement>) => {
    if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "copy";
    setIsDraggingFiles(true);
  }, [disabled]);

  const handleComposerDragLeave = useCallback((event: React.DragEvent<HTMLElement>) => {
    if (!hasDraggedFiles(event.dataTransfer)) return;
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && event.currentTarget.contains(nextTarget)) return;
    setIsDraggingFiles(false);
  }, []);

  const handleComposerDrop = useCallback(async (event: React.DragEvent<HTMLElement>) => {
    if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFiles(false);

    if (event.dataTransfer.files.length > 0) {
      await addFiles(event.dataTransfer.files);
      focusPromptEditor();
    }
  }, [addFiles, disabled, focusPromptEditor]);

  useEffect(() => {
    const preventWindowFileNavigation = (event: DragEvent) => {
      if (disabled || !hasDraggedFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = "copy";
      }
    };

    window.addEventListener("dragover", preventWindowFileNavigation);
    window.addEventListener("drop", preventWindowFileNavigation);
    return () => {
      window.removeEventListener("dragover", preventWindowFileNavigation);
      window.removeEventListener("drop", preventWindowFileNavigation);
    };
  }, [disabled]);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    const nativeEvent = e.nativeEvent as InputEvent;
    const wasComposing = isComposingRef.current;
    const composingInputType = nativeEvent.inputType === "insertCompositionText" || nativeEvent.inputType === "deleteCompositionText";
    if (nativeEvent.isComposing || composingInputType) {
      isComposingRef.current = true;
    }
    const previousPrompt = promptDraftRef.current;
    const nextPrompt = getPromptTextFromEditor(target);
    if (
      previousPrompt.includes(IMAGE_GENERATION_PLUGIN_TOKEN)
      && !nextPrompt.includes(IMAGE_GENERATION_PLUGIN_TOKEN)
    ) {
      clearImageGenerationConfig();
    }
    const nextCursor = resolvePromptEditorInputCursor(previousPrompt, nextPrompt, getSelectionOffsetInEditor(target), {
      inputType: nativeEvent.inputType,
      isComposing: wasComposing || nativeEvent.isComposing || composingInputType,
      compositionRecentlyEnded: isCompositionSettling(),
    });
    promptDraftRef.current = nextPrompt;
    pendingCursorOffsetRef.current = nextCursor;
    // Avoid repainting native edits; replacing contenteditable children clears the browser undo stack.
    target.dataset.renderedPrompt = nextPrompt;
    setPrompt(nextPrompt);
    setCursorIndex(nextCursor);
    if (composerExpanded) {
      // 放大态：保持 70vh 固定高度，不随内容收缩
      target.style.height = EXPANDED_MAX_HEIGHT;
      target.style.overflowY = "auto";
      return;
    }
    target.style.height = "auto";
    const scrollHeight = target.scrollHeight;
    if (scrollHeight > MAX_HEIGHT) {
      target.style.height = `${MAX_HEIGHT}px`;
      target.style.overflowY = "auto";
    } else {
      target.style.height = `${scrollHeight}px`;
      target.style.overflowY = "hidden";
    }
  };

  const handleBeforeInput = useCallback((event: InputEvent) => {
    if (shouldSuppressPromptAutoReplacement({
      inputType: event.inputType,
      isComposing: event.isComposing,
      data: event.data,
    }, isComposingRef.current)) {
      event.preventDefault();
      return;
    }
    const action = getPromptParagraphInputAction(
      {
        inputType: event.inputType,
        isComposing: event.isComposing,
      },
      isComposingRef.current,
      showSlashPalette || showFileMentionPalette,
      compositionEnterPendingRef.current || isCompositionSettling(),
    );
    if (action === "allow") return;

    event.preventDefault();
    if (event.inputType === "insertParagraph") {
      clearCompositionEnterGuard();
    }
    if (action === "submit") {
      void submitCurrentInput();
    }
  }, [clearCompositionEnterGuard, isCompositionSettling, showFileMentionPalette, showSlashPalette, submitCurrentInput]);

  useEffect(() => {
    if (!promptRef.current) return;
    if (composerExpanded) {
      // 放大态：无视内容多少，直接固定到 70vh
      promptRef.current.style.height = EXPANDED_MAX_HEIGHT;
      promptRef.current.style.overflowY = "auto";
      return;
    }
    promptRef.current.style.height = "auto";
    const scrollHeight = promptRef.current.scrollHeight;
    if (scrollHeight > MAX_HEIGHT) {
      promptRef.current.style.height = `${MAX_HEIGHT}px`;
      promptRef.current.style.overflowY = "auto";
    } else {
      promptRef.current.style.height = `${scrollHeight}px`;
      promptRef.current.style.overflowY = "hidden";
    }
  }, [prompt, composerExpanded]);

  useEffect(() => {
    const editor = promptRef.current;
    if (!editor) return;
    const listener = (event: Event) => {
      handleBeforeInput(event as InputEvent);
    };
    editor.addEventListener("beforeinput", listener);
    return () => {
      editor.removeEventListener("beforeinput", listener);
    };
  }, [handleBeforeInput]);

  useLayoutEffect(() => {
    const editor = promptRef.current;
    if (!editor) return;

    const isActive = document.activeElement === editor;
    const cursorOffset = pendingCursorOffsetRef.current ?? (isActive ? getSelectionOffsetInEditor(editor) : null);
    if (editor.dataset.renderedPrompt !== prompt && !isComposingRef.current) {
      renderPromptEditorContent(
        editor,
        slashDisplayParts,
        () => setImageGenerationConfigOpen(true),
        () => setPromptDraft(readCurrentPromptDraft().replaceAll(IMAGE_GENERATION_PLUGIN_TOKEN, "")),
      );
      editor.dataset.renderedPrompt = prompt;
    }
    if (isActive && cursorOffset !== null && !isComposingRef.current) {
      restoreEditorSelection(editor, cursorOffset);
    }
    pendingCursorOffsetRef.current = null;
  }, [prompt, readCurrentPromptDraft, setPromptDraft, slashDisplayParts]);

  useEffect(() => {
    const handlePromptFocus = () => {
      focusPromptEditor();
    };

    window.addEventListener(PROMPT_FOCUS_EVENT, handlePromptFocus);
    return () => window.removeEventListener(PROMPT_FOCUS_EVENT, handlePromptFocus);
  }, [focusPromptEditor]);

  useEffect(() => {
    const handleAddPromptAttachment = (event: Event) => {
      const detail = (event as CustomEvent<AddPromptAttachmentDetail>).detail;
      if (!detail || detail.kind !== "image" || !detail.data) return;
      setAttachments((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          kind: "image",
          name: detail.name || `browser-screenshot-${Date.now()}.png`,
          mimeType: detail.mimeType || "image/png",
          data: detail.data,
          preview: detail.preview || detail.data,
          size: detail.size,
        },
      ]);
      setGlobalError(null);
    };

    window.addEventListener(ADD_PROMPT_ATTACHMENT_EVENT, handleAddPromptAttachment);
    return () => window.removeEventListener(ADD_PROMPT_ATTACHMENT_EVENT, handleAddPromptAttachment);
  }, [setAttachments, setGlobalError]);

  useEffect(() => {
    setFileMentionActiveIndex(0);
  }, [fileMentionContext?.query]);

  useEffect(() => {
    setLarkMentionActiveIndex(0);
  }, [larkMentionContext?.query]);

  useEffect(() => {
    if (!hasLarkMentionContext) setLarkMentionUnavailable(false);
  }, [hasLarkMentionContext]);

  useEffect(() => {
    if (!useLarkMentionSearch || !larkMentionContext) {
      setLarkMentionOptions([]);
      setLarkMentionLoading(false);
      return;
    }

    let cancelled = false;
    setLarkMentionLoading(true);
    void searchLarkMentionOptions(deferredLarkMentionQuery)
      .then((options) => {
        if (!cancelled) setLarkMentionOptions(options);
      })
      .catch((error) => {
        console.warn("[prompt-input] Lark contact search failed", error);
        if (!cancelled) {
          setLarkMentionOptions([]);
          setLarkMentionUnavailable(true);
          setGlobalError(formatLarkMentionSearchError(error));
        }
      })
      .finally(() => {
        if (!cancelled) setLarkMentionLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [deferredLarkMentionQuery, larkMentionContext, setGlobalError, useLarkMentionSearch]);

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [showSlashBrowser, slashQuery]);

  useEffect(() => {
    const handleGlobalShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        focusPromptEditor();
      }
    };

    window.addEventListener("keydown", handleGlobalShortcut);
    return () => window.removeEventListener("keydown", handleGlobalShortcut);
  }, [focusPromptEditor]);

  useEffect(() => {
    if (!fileMentionContext || disabled) return;
    const workspaceRoot = effectiveCwd;
    if (!workspaceRoot) return;

    const cached = fileMentionCacheRef.current;
    if (cached?.cwd === workspaceRoot) {
      setFileMentionOptions(cached.options);
      return;
    }

    let cancelled = false;
    setFileMentionLoading(true);
    void collectFileMentionOptions(workspaceRoot)
      .then((options) => {
        if (cancelled) return;
        fileMentionCacheRef.current = { cwd: workspaceRoot, options };
        setFileMentionOptions(options);
      })
      .catch((error) => {
        console.error(error);
        if (!cancelled) setFileMentionOptions([]);
      })
      .finally(() => {
        if (!cancelled) setFileMentionLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [disabled, effectiveCwd, fileMentionContext]);

  useEffect(() => {
    if (!activeSessionId || disabled || isRunning || currentSessionQueue.length === 0 || forkInFlightIds.size > 0) {
      autoDispatchRef.current = null;
      return;
    }

    const queuedSnapshot = currentSessionQueue.slice();
    const dispatchKey = `${activeSessionId}:${queuedSnapshot.map((item) => item.id).join(",")}`;
    if (autoDispatchRef.current === dispatchKey) {
      return;
    }

    autoDispatchRef.current = dispatchKey;

    void (async () => {
      const queuedIds = new Set(queuedSnapshot.map((item) => item.id));
      const sent = await sendPromptDraft(
        buildQueuedDisplayPrompt(queuedSnapshot),
        mergeQueuedAttachments(queuedSnapshot),
        { agentPrompt: buildQueuedPrompt(queuedSnapshot), clearPrompt: false },
      );
      if (sent) {
        setQueuedMessagesBySession((current) => {
          const remainingQueue = (current[activeSessionId] ?? []).filter((item) => !queuedIds.has(item.id));
          if (remainingQueue.length === 0) {
            const rest = { ...current };
            delete rest[activeSessionId];
            return rest;
          }
          return {
            ...current,
            [activeSessionId]: remainingQueue,
          };
        });
        onSendMessage?.();
        window.dispatchEvent(new CustomEvent(PROMPT_SENT_EVENT));
      }

      autoDispatchRef.current = null;
    })();
  }, [activeSessionId, currentSessionQueue, disabled, forkInFlightIds, isRunning, onSendMessage, sendPromptDraft]);

  useEffect(() => {
    if (controller) return;
    writeQueuedMessagesToStorage(queuedMessagesBySession);
  }, [controller, queuedMessagesBySession]);

  useEffect(() => {
    if (!activeGoal) return;
    setGoalNow(Date.now());
    const timer = window.setInterval(() => setGoalNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeGoal]);

  useEffect(() => {
    if (embedded) return;
    const composerElement = composerRef.current;
    if (!composerElement) return;

    const updateComposerOffset = () => {
      const rect = composerElement.getBoundingClientRect();
      document.documentElement.style.setProperty("--composer-bottom-offset", `${Math.ceil(rect.height)}px`);
    };

    const resizeObserver = new ResizeObserver(updateComposerOffset);
    resizeObserver.observe(composerElement);
    window.addEventListener("resize", updateComposerOffset);

    updateComposerOffset();

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateComposerOffset);
      document.documentElement.style.removeProperty("--composer-bottom-offset");
    };
  }, [embedded]);

  const composerSurfaceWidthClass = embedded
    ? "w-full min-w-0 max-w-none"
    : COMPOSER_SURFACE_WIDTH_CLASS;

  return (
    <section
      ref={composerRef}
      data-prompt-composer
      className={embedded
        ? "relative z-20 shrink-0 border-t border-black/6 bg-white/85 px-3 pb-3 pt-3"
        : "fixed bottom-0 left-0 right-0 z-40 bg-gradient-to-t from-white via-white/92 to-transparent px-3 pb-3 pt-5 lg:pb-4"}
      style={embedded ? undefined : {
        marginLeft: `${leftOffset}px`,
        marginRight: `${rightOffset}px`,
      }}
      onDragEnter={handleComposerDragEnter}
      onDragOver={handleComposerDragOver}
      onDragLeave={handleComposerDragLeave}
      onDrop={(event) => { void handleComposerDrop(event); }}
    >
      {submissionStatus && (
        <div className="mx-auto mb-3 flex w-fit max-w-[min(720px,calc(100vw-80px))] items-center gap-2 rounded-full border border-accent/20 bg-white/95 px-4 py-2 text-sm font-medium text-ink-800 shadow-[0_14px_36px_rgba(24,32,46,0.12)] backdrop-blur-xl">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-accent" />
          <span>{submissionStatus}</span>
        </div>
      )}
      {visibleGoal && (
        <div className={`prompt-composer-goal mx-auto mb-2 ${composerSurfaceWidthClass}`}>
          <div className="flex min-h-10 items-center gap-2 rounded-2xl border border-[#e3e7ee] bg-[#fbfcfe]/95 px-3 py-2 text-[13px] text-ink-700 shadow-[0_8px_24px_rgba(15,18,24,0.05)] backdrop-blur-xl">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${visibleGoal.status === "blocked" ? "bg-amber-500" : "bg-[#34c759]"}`}
              aria-hidden="true"
            />
            <span className="shrink-0 font-semibold text-ink-900">{goalStatusLabel(visibleGoal.status)}</span>
            <span className="min-w-0 flex-1 truncate text-muted" title={visibleGoal.objective}>
              {visibleGoal.objective}
            </span>
            <span className="shrink-0 text-muted">· {formatGoalAge(visibleGoal.updatedAt, goalNow)}</span>
            <button
              type="button"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-[#8b929c] transition hover:bg-[#edf1f5] hover:text-ink-900"
              onClick={dismissVisibleGoal}
              aria-label="隐藏当前目标"
              title="隐藏当前目标"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {showSlashPalette && (
        <SlashCommandPalette
          surfaceWidthClass={composerSurfaceWidthClass}
          filteredCommands={filteredSlashCommands}
          activeIndex={slashActiveIndex}
          onSelect={selectSlashCommand}
        />
      )}
      {showLarkMentionPalette && (
        <LarkMentionPalette
          surfaceWidthClass={composerSurfaceWidthClass}
          loading={larkMentionLoading}
          options={larkMentionOptions}
          activeIndex={larkMentionActiveIndex}
          onSelect={insertLarkMention}
        />
      )}
      {showFileMentionPalette && (
        <FileMentionPalette
          surfaceWidthClass={composerSurfaceWidthClass}
          loading={fileMentionLoading}
          fileMentionOptions={filteredFileMentionOptions}
          activeIndex={fileMentionActiveIndex}
          onRefresh={refreshFileMentionOptions}
          onSelect={insertFileMention}
        />
      )}
      {activeSessionPlan && (
        <div
          data-current-session-plan-surface
          className="relative z-30 mx-auto mb-2 flex h-8 w-full max-w-[min(520px,calc(100vw-32px))] items-end justify-center"
        >
          <CurrentSessionPlanDock
            sessionTitle={activeSessionPlanTitle}
            plan={activeSessionPlan}
          />
        </div>
      )}
      <div
        className={`prompt-composer-surface prompt-composer-card relative mx-auto ${composerSurfaceWidthClass} rounded-[16px] border bg-white px-4 pb-2.5 pt-3.5 shadow-[0_4px_18px_rgba(15,18,24,0.08)] transition-colors ${isDraggingFiles ? "border-accent/45 shadow-[0_8px_28px_rgba(30,38,52,0.10)]" : "border-[#d9dee6]"} ${composerExpanded ? "prompt-composer-card--expanded" : ""}`}
      >
        {isDraggingFiles && (
          <div className="pointer-events-none absolute inset-2 z-10 grid place-items-center rounded-[22px] border border-dashed border-accent/45 bg-white/75 text-sm font-semibold text-accent shadow-inner backdrop-blur-sm">
            松开添加附件
          </div>
        )}
        <div className="prompt-composer-body min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-1">
        <QueuedMessagesPanel
          queue={currentSessionQueue}
          isRunning={isRunning}
          canFork={Boolean(forkPromptDraft && queuedForkPointMessageId)}
          forkInFlightIds={forkInFlightIds}
          onClear={() => {
            if (!activeSessionId) return;
            setQueuedMessagesBySession((current) => {
              const next = { ...current };
              delete next[activeSessionId];
              return next;
            });
          }}
          onAppend={(queuedMessage) => { void appendQueuedDraft(queuedMessage); }}
          onFork={(queuedMessage) => { void forkQueuedDraft(queuedMessage); }}
          onEdit={editQueuedDraft}
          onRemove={removeQueuedDraft}
        />
        {permissionRequest && onPermissionResult && (
          <div className="mb-3">
            <DecisionPanel
              request={permissionRequest}
              compact
              onSubmit={(result) => onPermissionResult(permissionRequest.toolUseId, result)}
            />
          </div>
        )}
        <AttachmentChips
          attachments={attachments}
          onRemove={(attachmentId) => setAttachments((current) => current.filter((item) => item.id !== attachmentId))}
        />

        <MessageFileReferenceChips
          messageReferences={messageReferences}
          fileReferences={fileReferences}
          onRemoveMessage={(referenceId) => removeMessageReference(activeSessionId, referenceId)}
          onRemoveFile={(referenceId) => removeFileReference(activeSessionId, referenceId)}
          onClear={() => {
            clearMessageReferences(activeSessionId);
            clearFileReferences(activeSessionId);
          }}
        />

        <CodeReferenceChips
          codeReferences={codeReferences}
          editingId={editingCodeReferenceId}
          editingComment={editingCodeReferenceComment}
          onEditingCommentChange={setEditingCodeReferenceComment}
          onStartEdit={(reference) => {
            setEditingCodeReferenceId(reference.id);
            setEditingCodeReferenceComment(reference.comment ?? "");
          }}
          onSaveEdit={(referenceId, comment) => {
            updateCodeReference(activeSessionId, referenceId, {
              comment: comment.trim() || undefined,
            });
            setEditingCodeReferenceId(null);
            setEditingCodeReferenceComment("");
          }}
          onCancelEdit={() => {
            setEditingCodeReferenceId(null);
            setEditingCodeReferenceComment("");
          }}
          onRemove={(referenceId) => removeCodeReference(activeSessionId, referenceId)}
          onClear={() => clearCodeReferences(activeSessionId)}
        />

        <BrowserAnnotationChips
          annotations={browserAnnotations}
          onRemove={removeBrowserAnnotationDraft}
          onClear={clearBrowserAnnotationDrafts}
        />

        <div className="relative grid gap-2">
          {!prompt && !promptFocused && (
            <div className="pointer-events-none absolute inset-x-0 top-0 z-0 px-1 pb-2 pt-0 text-[15px] leading-6 text-[#9aa1ab]">
              {disabled
                ? "先创建或选择一个会话..."
                : attachments.length > 0
                    ? "可以继续补充文字说明，或直接发送附件..."
                    : isRunning
                    ? "当前仍在执行中，你可以继续输入，系统会自动排队续发..."
                      : "描述计划，@ 引用上下文，/ 使用命令"}
            </div>
          )}
          <PromptComposerTerminalStrip workspaceCwd={selectedWorkspaceCwd} />
          <div
            ref={promptRef}
            role="textbox"
            aria-multiline="true"
            aria-label="输入提示"
            aria-disabled={disabled}
            contentEditable={disabled ? false : "plaintext-only"}
            suppressContentEditableWarning
            tabIndex={disabled ? -1 : 0}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            className="prompt-composer-editor relative z-10 min-h-[72px] w-full overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words bg-transparent px-1 pb-2 pt-0 text-[15px] leading-6 text-ink-800 caret-ink-800 focus:outline-none aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
            style={{ maxHeight: composerExpanded ? EXPANDED_MAX_HEIGHT : MAX_HEIGHT }}
            onInput={handleInput}
            onSelect={syncPromptEditorState}
            onClick={syncPromptEditorState}
            onKeyUp={syncPromptEditorState}
            onKeyDown={handleKeyDown}
            onFocus={() => setPromptFocused(true)}
            onBlur={() => setPromptFocused(false)}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onPaste={(event) => { void handlePaste(event); }}
          />
        </div>
        </div>
        <PromptComposerFooter
          pluginMenu={<ImageGenerationPluginMenu
            disabled={disabled}
            onInsert={() => {
              const currentPrompt = getCurrentPromptDraft();
              if (currentPrompt.includes(IMAGE_GENERATION_PLUGIN_TOKEN)) {
                setImageGenerationConfigOpen(true);
                return;
              }
              const selection = promptRef.current
                ? getSelectionRangeInEditor(promptRef.current)
                : { start: currentPrompt.length, end: currentPrompt.length };
              const nextDraft = insertTextIntoPrompt(
                currentPrompt,
                IMAGE_GENERATION_PLUGIN_TOKEN,
                selection.start,
                selection.end,
              );
              setPromptDraft(nextDraft.prompt, nextDraft.cursorIndex);
              setImageGenerationConfigOpen(true);
              focusPromptEditor(nextDraft.cursorIndex);
            }}
            onInsertVisualization={() => {
              const currentPrompt = getCurrentPromptDraft();
              if (currentPrompt.includes(VISUALIZATION_PLUGIN_TOKEN.trim())) {
                focusPromptEditor(currentPrompt.length);
                return;
              }
              const selection = promptRef.current
                ? getSelectionRangeInEditor(promptRef.current)
                : { start: currentPrompt.length, end: currentPrompt.length };
              const nextDraft = insertTextIntoPrompt(
                currentPrompt,
                VISUALIZATION_PLUGIN_TOKEN,
                selection.start,
                selection.end,
              );
              setPromptDraft(nextDraft.prompt, nextDraft.cursorIndex);
              focusPromptEditor(nextDraft.cursorIndex);
            }}
            onExecutePluginCommand={(command) => { void executePluginCommand(command); }}
          />}
          modelValue={selectedRuntimeDeploymentKey}
          modelOptions={modelSelectOptions}
          reasoningMode={reasoningMode}
          modelDisabled={disabled || availableModels.length === 0}
          modelPlaceholder={availableModels.length === 0 ? "请先配置模型" : "选择模型"}
          onModelChange={handleRuntimeModelChange}
          onReasoningModeChange={setReasoningMode}
          disabled={disabled}
          slashBrowserOpen={showSlashBrowser}
          slashCommandDisabled={disabled || slashCommands.length === 0}
          onToggleSlashBrowser={() => setShowSlashBrowser((value) => !value)}
          optimizingPrompt={optimizingPrompt}
          onOptimizePrompt={() => { void handleOptimizePrompt(); }}
          onSelectAttachment={handleSelectAttachmentClick}
          workflowEnabled={workflowForceEnabled}
          onToggleWorkflow={() => setWorkflowForceEnabled((value) => !value)}
          goalEnabled={goalModeEnabled}
          onToggleGoal={() => setGoalModeEnabled((value) => !value)}
          expanded={composerExpanded}
          onToggleExpanded={handleToggleComposerExpand}
          hasDraft={hasDraft}
          isRunning={isRunning}
          onPrimaryAction={handleButtonClick}
        />
        {imageGenerationConfigOpen && (
          <ImageGenerationConfigDialog
            config={imageGenerationConfig}
            onCancel={() => setImageGenerationConfigOpen(false)}
            onSave={(nextConfig) => {
              setImageGenerationConfig(nextConfig);
              setImageGenerationConfigOpen(false);
              focusPromptEditor();
            }}
          />
        )}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          accept={PROMPT_ATTACHMENT_ACCEPT}
          onChange={(event) => { void handleFileInputChange(event); }}
        />
      </div>
    </section>
  );
}
