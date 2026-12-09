/* oxlint-disable t3code/no-untranslated-copy -- VS3 Code-only webview header; keep upstream i18n catalogs untouched */
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  ArchiveIcon,
  BarChart3Icon,
  CopyIcon,
  HistoryIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  WorkflowIcon,
} from "lucide-react";
import { memo, useEffect, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";

import { useThreadActions } from "../../hooks/useThreadActions";
import { useQuietThreadShell } from "../../state/entities";
import {
  vs3GetOrchestrationSnapshot,
  vs3OpenSettings,
  vs3OpenUsage,
  vs3SetOrchestrationMode,
  vs3SubscribeOrchestration,
} from "../../vs3CodeBridge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { MiddleTruncate } from "../ui/middle-truncate";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useSidebar } from "../ui/sidebar";
import { toastManager } from "../ui/toast";

interface Vs3SidebarHeaderProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly isServerThread: boolean;
  readonly canOperate: boolean;
  readonly onRenameCommit: (nextTitle: string) => void;
  readonly onNewConversation: () => void;
  readonly onFindInThread?: ((threadRef: ScopedThreadRef) => void) | undefined;
}

export const Vs3SidebarHeader = memo(function Vs3SidebarHeader({
  environmentId,
  threadId,
  title,
  isServerThread,
  canOperate,
  onRenameCommit,
  onNewConversation,
  onFindInThread,
}: Vs3SidebarHeaderProps) {
  const { toggleSidebar } = useSidebar();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const thread = useQuietThreadShell(isServerThread ? threadRef : null);
  const { pinThread, confirmAndUnpinThread, archiveThread } = useThreadActions();

  const [renamingValue, setRenamingValue] = useState<string | null>(null);
  const [orchestrationMode, setOrchestrationMode] = useState(
    () => vs3GetOrchestrationSnapshot().mode,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs header toggle with host orchestration mode
  useEffect(() => vs3SubscribeOrchestration((snapshot) => setOrchestrationMode(snapshot.mode)), []);
  const isPinned = thread?.pinnedAt != null;

  const commitRename = (value: string) => {
    setRenamingValue(null);
    const trimmed = value.trim();
    if (trimmed.length > 0 && trimmed !== title) {
      onRenameCommit(trimmed);
    }
  };

  const handleRenameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setRenamingValue(null);
    }
  };

  const handleCopy = () => {
    const text = isServerThread ? `${title} (${threadId})` : title;
    void navigator.clipboard
      ?.writeText(text)
      .then(() => {
        toastManager.add({ title: "Copied conversation reference", type: "info" });
      })
      .catch(() => undefined);
  };

  return (
    <div data-vs3-sidebar-header="" className="flex h-8 w-full min-w-0 items-center gap-0.5 px-1">
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Conversation history"
            data-vs3-action="history"
            onClick={() => toggleSidebar()}
          />
        }
        label="Conversation history"
      >
        <HistoryIcon className="size-3.5" />
      </SharedTooltipTrigger>

      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Search conversations"
            data-vs3-action="search"
            onClick={() => {
              if (isServerThread && onFindInThread) {
                onFindInThread(threadRef);
              } else {
                toggleSidebar();
              }
            }}
          />
        }
        label={isServerThread && onFindInThread ? "Find in conversation" : "Search history"}
      >
        <SearchIcon className="size-3.5" />
      </SharedTooltipTrigger>

      <div className="min-w-0 flex-1 px-0.5">
        {renamingValue !== null ? (
          <input
            autoFocus
            aria-label="Conversation title"
            className="w-full min-w-0 rounded-sm bg-transparent px-1 text-xs font-medium text-foreground outline-none ring-1 ring-inset ring-ring"
            defaultValue={renamingValue}
            onBlur={(event) => commitRename(event.currentTarget.value)}
            onFocus={(event) => event.currentTarget.select()}
            onKeyDown={handleRenameKeyDown}
          />
        ) : (
          <h2
            aria-label={title}
            data-vs3-thread-title=""
            className="truncate text-xs font-medium text-foreground"
          >
            <MiddleTruncate value={title} />
          </h2>
        )}
      </div>

      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant={orchestrationMode === "orchestrator" ? "secondary" : "ghost"}
            aria-label={
              orchestrationMode === "orchestrator"
                ? "Switch to Single Agent mode"
                : "Switch to Orchestrator mode"
            }
            aria-pressed={orchestrationMode === "orchestrator"}
            data-vs3-action="orchestrator-mode"
            onClick={() =>
              vs3SetOrchestrationMode(
                orchestrationMode === "orchestrator" ? "single" : "orchestrator",
              )
            }
          />
        }
        label={orchestrationMode === "orchestrator" ? "Orchestrator mode" : "Single Agent mode"}
      >
        <WorkflowIcon className="size-3.5" />
      </SharedTooltipTrigger>

      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="More conversation actions"
              data-vs3-action="overflow-menu"
            />
          }
        >
          <MoreHorizontalIcon className="size-3.5" />
        </MenuTrigger>
        <MenuPopup align="end" sideOffset={4} data-vs3-overflow-popup="">
          {isServerThread && canOperate ? (
            <>
              <MenuItem onClick={() => setRenamingValue(title)}>
                <PencilIcon className="size-3.5" />
                Rename
              </MenuItem>
              <MenuItem
                onClick={() => {
                  void (isPinned ? confirmAndUnpinThread(threadRef) : pinThread(threadRef));
                }}
              >
                {isPinned ? <PinOffIcon className="size-3.5" /> : <PinIcon className="size-3.5" />}
                {isPinned ? "Unpin" : "Pin"}
              </MenuItem>
              <MenuItem
                onClick={() => {
                  void archiveThread(threadRef);
                }}
              >
                <ArchiveIcon className="size-3.5" />
                Archive
              </MenuItem>
              <MenuSeparator />
              <MenuItem onClick={handleCopy}>
                <CopyIcon className="size-3.5" />
                Copy
              </MenuItem>
              <MenuSeparator />
            </>
          ) : null}
          <MenuItem data-vs3-menu-item="usage" onClick={() => vs3OpenUsage()}>
            <BarChart3Icon className="size-3.5" />
            Provider Usage
          </MenuItem>
          <MenuItem data-vs3-menu-item="settings" onClick={() => vs3OpenSettings("general")}>
            <SettingsIcon className="size-3.5" />
            Settings
          </MenuItem>
        </MenuPopup>
      </Menu>

      <SharedTooltipTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="New conversation"
            data-vs3-action="new-conversation"
            onClick={onNewConversation}
          />
        }
        label="New conversation"
      >
        <PlusIcon className="size-3.5" />
      </SharedTooltipTrigger>
    </div>
  );
});
