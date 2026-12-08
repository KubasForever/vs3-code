import {
  DEFAULT_UNIFIED_SETTINGS,
  type ChatWidth,
  type EffortDisplay,
  type HtmlPreviewWidth,
} from "@t3tools/contracts/settings";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";

const CHAT_WIDTH_LABELS: Record<ChatWidth, string | Msg> = {
  comfortable: msg("Comfortable"),
  wide: msg("Wide"),
  full: msg("Full width"),
};
const HTML_PREVIEW_WIDTH_LABELS: Record<HtmlPreviewWidth, string | Msg> = {
  chat: msg("Match chat"),
  wide: CHAT_WIDTH_LABELS.wide,
  full: CHAT_WIDTH_LABELS.full,
};
const EFFORT_DISPLAY_LABELS: Record<EffortDisplay, string | Msg> = {
  label: msg("Word"),
  bars: msg("Bars"),
};
import { Switch } from "../ui/switch";
import { SidebarRowLayoutRow } from "./SidebarRowLayoutRow";
import { ThreadDetailsItemsRow } from "./ThreadDetailsItemsRow";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

export function Vs3ChatPresentationSection() {
  const gt = useGT();
  const m = useMessages();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  return (
    <SettingsSection id="chat-presentation" title={gt`Presentation`}>
      <SettingsRow
        {...setting("composer-context")}
        description={gt`Keep the branch and worktree strip below the composer visible in active threads.`}
        resetAction={
          settings.persistComposerContextStrip !==
          DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip ? (
            <SettingResetButton
              ariaLabel={gt`Reset composer context strip to default`}
              onClick={() =>
                updateSettings({
                  persistComposerContextStrip: DEFAULT_UNIFIED_SETTINGS.persistComposerContextStrip,
                })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.persistComposerContextStrip}
            onCheckedChange={(checked) =>
              updateSettings({ persistComposerContextStrip: Boolean(checked) })
            }
            aria-label={gt`Composer context`}
          />
        }
      />
      <SettingsRow
        {...setting("math-rendering")}
        description={gt`Typeset LaTeX math, such as $x^2$ or \\[x^2\\], in messages and Markdown previews.`}
        resetAction={
          settings.mathRenderingEnabled !== DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled ? (
            <SettingResetButton
              ariaLabel={gt`Reset math rendering to default`}
              onClick={() =>
                updateSettings({
                  mathRenderingEnabled: DEFAULT_UNIFIED_SETTINGS.mathRenderingEnabled,
                })
              }
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.mathRenderingEnabled}
            onCheckedChange={(checked) =>
              updateSettings({ mathRenderingEnabled: Boolean(checked) })
            }
            aria-label={gt`Render math`}
          />
        }
      />
      <SettingsRow
        {...setting("word-wrap")}
        description={gt`Wrap long lines in code blocks, diffs, and file previews.`}
        resetAction={
          settings.wordWrap !== DEFAULT_UNIFIED_SETTINGS.wordWrap ? (
            <SettingResetButton
              ariaLabel={gt`Reset word wrap to default`}
              onClick={() => updateSettings({ wordWrap: DEFAULT_UNIFIED_SETTINGS.wordWrap })}
            />
          ) : null
        }
        control={
          <Switch
            checked={settings.wordWrap}
            onCheckedChange={(checked) => updateSettings({ wordWrap: Boolean(checked) })}
            aria-label={gt`Word wrap`}
          />
        }
      />
      <SettingsRow
        {...setting("effort-display")}
        description={gt`Show reasoning effort in the composer as its name, such as High, or as bars.`}
        resetAction={
          settings.effortDisplay !== DEFAULT_UNIFIED_SETTINGS.effortDisplay ? (
            <SettingResetButton
              ariaLabel={gt`Reset effort display to default`}
              onClick={() =>
                updateSettings({ effortDisplay: DEFAULT_UNIFIED_SETTINGS.effortDisplay })
              }
            />
          ) : null
        }
        control={
          <div className="w-full sm:w-40">
            <Select
              value={settings.effortDisplay}
              onValueChange={(value) => {
                if (value === "bars" || value === "label") updateSettings({ effortDisplay: value });
              }}
            >
              <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Effort display`}>
                <SelectValue>{m(EFFORT_DISPLAY_LABELS[settings.effortDisplay])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="label">{gt`Word (default)`}</SelectItem>
                <SelectItem value="bars">{m(EFFORT_DISPLAY_LABELS.bars)}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
        }
      />
      <SettingsRow
        {...setting("chat-width")}
        description={gt`Set how wide messages and the composer can grow on large screens.`}
        resetAction={
          settings.chatWidth !== DEFAULT_UNIFIED_SETTINGS.chatWidth ? (
            <SettingResetButton
              ariaLabel={gt`Reset chat width to default`}
              onClick={() => updateSettings({ chatWidth: DEFAULT_UNIFIED_SETTINGS.chatWidth })}
            />
          ) : null
        }
        control={
          <div className="w-full sm:w-40">
            <Select
              value={settings.chatWidth}
              onValueChange={(value) => {
                if (value === "comfortable" || value === "wide" || value === "full") {
                  updateSettings({ chatWidth: value });
                }
              }}
            >
              <SelectTrigger size="sm" className="w-full min-w-0" aria-label={gt`Chat width`}>
                <SelectValue>{m(CHAT_WIDTH_LABELS[settings.chatWidth])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="comfortable">{gt`Comfortable (default)`}</SelectItem>
                <SelectItem value="wide">{m(CHAT_WIDTH_LABELS.wide)}</SelectItem>
                <SelectItem value="full">{m(CHAT_WIDTH_LABELS.full)}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
        }
      />
      <SettingsRow
        {...setting("html-preview-width")}
        description={gt`Let HTML previews in a chat grow wider than its messages, which stay centered.`}
        resetAction={
          settings.htmlPreviewWidth !== DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth ? (
            <SettingResetButton
              ariaLabel={gt`Reset HTML preview width to default`}
              onClick={() =>
                updateSettings({ htmlPreviewWidth: DEFAULT_UNIFIED_SETTINGS.htmlPreviewWidth })
              }
            />
          ) : null
        }
        control={
          <div className="w-full sm:w-40">
            <Select
              value={settings.htmlPreviewWidth}
              onValueChange={(value) => {
                if (value === "chat" || value === "wide" || value === "full") {
                  updateSettings({ htmlPreviewWidth: value });
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full min-w-0"
                aria-label={gt`HTML preview width`}
              >
                <SelectValue>{m(HTML_PREVIEW_WIDTH_LABELS[settings.htmlPreviewWidth])}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem value="chat">{gt`Match chat (default)`}</SelectItem>
                <SelectItem value="wide">{m(HTML_PREVIEW_WIDTH_LABELS.wide)}</SelectItem>
                <SelectItem value="full">{m(HTML_PREVIEW_WIDTH_LABELS.full)}</SelectItem>
              </SelectPopup>
            </Select>
          </div>
        }
      />
    </SettingsSection>
  );
}

export function Vs3ThreadsPresentationSection() {
  const gt = useGT();
  return (
    <SettingsSection id="thread-presentation" title={gt`Thread presentation`}>
      <ThreadDetailsItemsRow />
      <SidebarRowLayoutRow />
    </SettingsSection>
  );
}
