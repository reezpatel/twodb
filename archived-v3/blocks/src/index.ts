// UI primitives
export { ThemeCatalog } from "./theme/ThemeCatalog";
export { ColorCatalog } from "./theme/ColorCatalog";
export { TypographyCatalog } from "./theme/TypographyCatalog";
export { NEUTRAL_STEPS } from "./theme/tokens";
export { cn } from "./lib/utils";
export {
  XTerminal,
  terminalVariants,
  XTERMINAL_THEME,
  type XTerminalProps,
  type TerminalHandle,
  type Terminal,
  type ITheme,
  type ITerminalOptions,
} from "./components/ui/terminal/terminal";
export { Button, buttonVariants, type ButtonProps } from "./components/design-elements/atoms/button/button";
export { MenuButton, type MenuButtonProps, type MenuButtonItem, type MenuButtonAction } from "./components/design-elements/atoms/menu-button/menu-button";
export { ButtonGroup, buttonGroupVariants, type ButtonGroupProps } from "./components/design-elements/atoms/button-group/button-group";
export { CodeBlock, codeBlockVariants, type CodeBlockProps, type CodeLanguage } from "./components/design-elements/atoms/code-block/code-block";
export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "./components/ui/card/card";
export { Chip, chipVariants, CHIP_ZONES, CHIP_TONES, type ChipZone, type ChipTone } from "./components/design-elements/atoms/chip/chip";
export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogOverlay,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from "./components/ui/dialog/dialog";
export { Checkbox } from "./components/ui/form/checkbox";
export { SpacePicker, type SpaceOption, type SpacePickerProps } from "./components/ui/space-picker/space-picker";
export { Input } from "./components/design-elements/atoms/input/input";
export { Label } from "./components/ui/form/label";
export { RadioGroup, RadioGroupItem } from "./components/ui/form/radio-group";
export { Switch, switchVariants, type SwitchProps } from "./components/design-elements/atoms/switch/switch";
export { Textarea } from "./components/ui/form/textarea";
export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption } from "./components/ui/table/table";
export { Collapsible, CollapsibleTrigger, CollapsibleContent, CollapsibleChevron } from "./components/ui/collapsible/collapsible";
export { Badge, badgeVariants, type BadgeTone } from "./components/design-elements/atoms/badge/badge";
export { DraggableWidgetGrid, type WidgetItem, type WidgetSize } from "./components/ui/widget-grid/widget-grid";
export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuRadioGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "./components/ui/dropdown-menu/dropdown-menu";
export { PdfViewer, type PdfViewerProps } from "./components/ui/pdf-viewer/pdf-viewer";
export { Tabs, TabsList, TabsTrigger, TabsContent } from "./components/design-elements/atoms/tabs/tabs";

// App shell
export { InkeepBookmarkMobileList, type InkeepBookmarkDirectoryRow } from "./components/inkeep/bookmark-directory";
export { PluginSurface, AppShell, AppShellBody, AppShellMain, AppShellHeader, AppShellContent } from "./components/appshell/shell/shell";
export { useLargeViewport, isLargeViewport, LARGE_VIEWPORT_QUERY } from "./components/appshell/use-large-viewport";
export { IconRail, IconRailSpacer, IconRailItem } from "./components/appshell/nav/icon-rail";
export { BottomNav, bottomNavVariants, type BottomNavProps, type BottomNavItem } from "./components/appshell/nav/bottom-nav";
export { SidePanel, SidePanelHeader, SidePanelContent, SidePanelSection, type SidePanelProps } from "./components/compounds/panel";
export {
  Sidebar,
  SidebarActions,
  SidebarEmpty,
  SidebarHeader,
  SidebarHint,
  SidebarItemList,
  SidebarRow,
  SidebarSearch,
  SidebarSection,
  SidebarTabs,
  sidebarRowVariants,
  type SidebarAction,
  type SidebarDropPosition,
  type SidebarHeaderProps,
  type SidebarItem,
  type SidebarItemListProps,
  type SidebarItemVariant,
  type SidebarProps,
  type SidebarRowProps,
  type SidebarSearchConfig,
  type SidebarSectionData,
  type SidebarSectionProps,
  type SidebarStatusProps,
  type SidebarTab,
  type SidebarTabsProps,
} from "./components/compounds/sidebar";
export { StatusBar, StatusBarGroup, StatusBarItem, statusBarVariants } from "./components/appshell/status-bar/status-bar";
// Chrome-like tab strip (closable/reorderable) — aliased to avoid clashing with ui Tabs.
export { Tabs as TabStrip, type TabData, type TabsProps as TabStripProps } from "./components/appshell/tabs/tabs";

// AI code chat
export {
  AgentWorkflow,
  ThinkingState,
  NestedReasoningBlock,
  CodeBlock as AgentCodeBlock,
  TerminalCommand,
  FileDiff,
  StreamingText,
  Markdown,
  PixelDotsLoader,
  highlightCode,
  DEFAULT_TOOL_REGISTRY,
  copyTraceOpenState,
  forgetTraceOpenState,
} from "./components/ai-code/ai-agent-response";
export type { TraceNode, TraceNodeType, DetailLine, ToolDefinition, AgentPhase, DiffRow } from "./components/ai-code/ai-agent-response";
export { FolderTree, type FolderNode, type FolderTreeProps } from "./components/ai-code/folder-tree";
export { ThinkingBlock, type ThinkingBlockProps } from "./components/ai-code/thinking-block";
export { ChatThread, chatThreadVariants, ChatBubble, chatBubbleVariants, type ChatThreadProps, type ChatBubbleProps } from "./components/membrain/chat-thread";
export { ModelPicker, type ModelPickerProps, type ModelProvider, type ModelEntry } from "./components/ai-code/model-picker";
export { MessageQueue, type MessageQueueProps, type QueuedMessage } from "./components/ai-code/message-queue";
export {
  PromptInput,
  PromptInputTextarea,
  PromptInputToolbar,
  PromptInputActions,
  PromptInputAttach,
  PromptInputAttachments,
  PromptInputAttachment,
  PromptInputModelSelect,
  PromptInputSubmit,
  PromptInputHint,
  type PromptInputProps,
  type PromptAttachment,
  type PromptInputModel,
} from "./components/ai-code/prompt-input";

// Form / feedback primitives
export {
  Select,
  selectVariants,
  type SelectProps,
  type SelectOption,
  type SelectGroup,
  type SelectItems,
} from "./components/design-elements/atoms/select/select";
export { NativeSelect, nativeSelectVariants, type NativeSelectProps } from "./components/design-elements/atoms/select/native-select";
export { Field, fieldVariants, type FieldProps } from "./components/ui/field/field";
export { Alert, alertVariants, type AlertProps } from "./components/design-elements/atoms/alert/alert";

// Business: mail
export { MailLayout, type MailLayoutProps } from "./components/mail/mail-layout";
export { MailMessageList, type MailMessageListProps, type MailMessageSummary } from "./components/mail/mail-message-list";
export { MailMessageView, type MailMessageViewProps } from "./components/mail/mail-message-view";
export { SmsList, type SmsListProps, type SmsListItem } from "./components/mail/sms-list";
export {
  MailAccountForm,
  MailComposeForm,
  MailSettingsForm,
  type MailAccountFormProps,
  type MailAccountFormValue,
  type MailComposeFormProps,
  type MailComposeValue,
  type MailSettingsFormProps,
} from "./components/mail/mail-forms";

// Business: calendar
export type { CalendarSummary } from "./components/calendar/calendar-types";
export { CalendarLayout, type CalendarLayoutProps } from "./components/calendar/calendar-layout";
export { EventAgenda, type EventAgendaProps, type AgendaEvent } from "./components/calendar/event-agenda";
export { EventDetail, type EventDetailProps } from "./components/calendar/event-detail";
export { ContactList, type ContactListProps, type ContactSummary } from "./components/contacts/contact-list";
export { ContactEditor, type ContactEditorProps, type ContactDraft } from "./components/contacts/contact-editor";
export { EventEditor, type EventEditorProps, type EventDraft } from "./components/calendar/event-editor";

// Layout / typography / small primitives
export { Stack, stackVariants, Grid, gridVariants, Page, pageVariants, type StackProps, type GridProps, type PageProps } from "./components/ui/layout/layout";
export { Text, textVariants, type TextProps } from "./components/ui/text/text";
export { IconButton, iconButtonVariants, type IconButtonProps } from "./components/ui/icon-button/icon-button";
export { SegmentedControl, segmentedVariants, type SegmentedControlProps, type SegmentedOption } from "./components/ui/segmented-control/segmented-control";
export { EmptyState, emptyStateVariants, type EmptyStateProps } from "./components/ui/empty-state/empty-state";
export { Breadcrumb, breadcrumbVariants, type BreadcrumbProps, type BreadcrumbItem } from "./components/design-elements/atoms/breadcrumb/breadcrumb";
export { EmptyStateBlock, type EmptyStateBlockProps } from "./components/design-elements/compounds/empty-state/empty-state";
export { StatusCard, statusCardVariants, type StatusCardProps } from "./components/design-elements/compounds/status-card/status-card";
export {
  MobileAppShell,
  MobileAppFrame,
  MobileAppSplash,
  MobileAppLogin,
  MobileAppFab,
  type MobileAppFabProps,
  type MobileAppSplashProps,
  type MobileAppLoginProps,
  type MobileAppShellProps,
  type MobileAppFrameProps,
  type MobileAppNavItem,
  type MobileAppToast,
} from "./components/design-elements/compounds/mobile-app/shell";
export { Breadcrumbs, type BreadcrumbsProps, type Crumb } from "./components/ui/breadcrumbs/breadcrumbs";
export { PageHeader, type PageHeaderProps } from "./components/ui/page-header/page-header";
export { formatFileSize, formatDataRate, relativeTime } from "./lib/format";

// Business: drive
export * from "./components/drive/drive-types";
export { FileGlyph, type FileGlyphProps } from "./components/drive/file-glyph";
export type { DriveView } from "./components/drive/drive-types";
export { DriveFileList, type DriveFileListProps } from "./components/drive/drive-file-list";
export { DriveFileGrid, type DriveFileGridProps } from "./components/drive/drive-file-grid";
export { DriveRecentFiles } from "./components/drive/drive-recent-files";
export { DriveToolbar, type DriveToolbarProps, type DriveViewMode } from "./components/drive/drive-toolbar";
export {
  DriveBackendCard,
  DriveDefaultStorageCard,
  DriveOverridesCard,
  DriveAccessKeysCard,
  type DriveBackendCardProps,
  type DriveDefaultStorageCardProps,
  type DriveOverridesCardProps,
  type DriveAccessKeysCardProps,
  type DriveAccessKey,
  type DriveAppOverride,
} from "./components/drive/drive-settings";
export { DriveConsoleStorageDialog, type DriveConsoleStorageDialogProps } from "./components/drive/drive-console-storage-dialog";

// Popover + JSON
export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent, popoverContentVariants, type PopoverContentProps } from "./components/ui/popover/popover";
export { JsonEditor, JsonView, type JsonEditorProps } from "./components/ui/json/json-editor";
export { inputVariants, type InputProps } from "./components/design-elements/atoms/input/input";
export { textareaVariants, type TextareaProps } from "./components/ui/form/textarea";

// Business: workflow
export * from "./components/workflow/workflow-types";
export { RunStatusBadge, WorkflowStateBadge } from "./components/workflow/workflow-status";
export { WorkflowNodeCard, type WorkflowNodeData } from "./components/workflow/workflow-node-card";
export { VariablePicker, type VariablePickerProps } from "./components/workflow/variable-picker";
export { WorkflowList, type WorkflowListItem, type WorkflowListProps } from "./components/workflow/workflow-list";
export {
  WorkflowEditorToolbar,
  WorkflowStepPalette,
  STEP_DRAG_TYPE,
  WorkflowSidePanel,
  WorkflowErrorBar,
  type WorkflowEditorToolbarProps,
} from "./components/workflow/workflow-editor-chrome";
export { SchemaDesigner, type SchemaDesignerProps, type SchemaNode } from "./components/workflow/schema-designer";
export { AgentToolsPicker, type AgentToolsPickerProps, type AgentToolOption } from "./components/workflow/agent-tools-picker";
export { ConnectorParamsForm, type ConnectorParamsFormProps, type ConnectorParamSpec } from "./components/workflow/connector-params-form";
export {
  ExecutionToolbar,
  NodeRunDetail,
  ExecutionSummary,
  type ExecutionToolbarProps,
  type NodeRunDetailProps,
  type NodeRunTab,
  type ExecutionSummaryProps,
  ExecutionList,
  type ExecutionListItem,
  type ExecutionListProps,
} from "./components/workflow/execution-panels";
export { WorkflowCanvasLayout, type WorkflowCanvasLayoutProps } from "./components/workflow/workflow-editor-layout";
export { NodeConfigPanel, InfoCard, type NodeConfigPanelProps } from "./components/workflow/node-config-panel";

// Form: checkbox list
export { CheckboxList, type CheckboxListProps, type CheckboxListOption } from "./components/ui/form/checkbox-list";

// Business: analytics + router
export { StatWidget, BigNumber, Delta, StatusDot, StatRow, Swatch } from "./components/analytics/stat-widget";
export { QuotaBlocks, QuotaBar, QuotaPercentLabel, quotaTone, type QuotaTone } from "./components/analytics/quota-meter";
export {
  QuotaConnectionEntry,
  QuotaDetailList,
  quotaRatio,
  untilTime,
  formatQuotaValue,
  type QuotaWindow,
  type QuotaConnectionEntryProps,
} from "./components/analytics/quota-list";
export { ActivityHeatmap, summarizeCalls, type DailyCalls, type ActivityHeatmapProps } from "./components/analytics/activity-heatmap";
export {
  TokensWidget,
  CostWidget,
  SuccessRateWidget,
  LatencyWidget,
  ModelShareWidget,
  ErrorsWidget,
  ToolCallsWidget,
  CallsWidget,
  type UsageRow,
  type ModelPrice,
  type ToolUsage,
} from "./components/analytics/analytics-widgets";
export { ProviderLogo } from "./components/router/provider-logo";
export { ModelList, type ModelListItem, type ModelListProps } from "./components/router/model-list";
export { DetailRow, DetailSection, DetailNote, DetailFooter, type DetailSectionProps } from "./components/router/detail-panel";
export { ProviderQuotaBoard, type ProviderQuotaBoardProps, type QuotaBoardConnection } from "./components/router/provider-quota-board";

// Data tables, chips, lists, form dialog
export {
  TableCard,
  TableEmpty,
  DataTable,
  DataRow,
  DataCell,
  type DataTableProps,
  type DataTableColumn,
  type DataRowProps,
  type DataCellProps,
} from "./components/design-elements/atoms/data-table/data-table";
export {
  ToggleChip,
  ToggleChipGroup,
  toggleChipVariants,
  type ToggleChipProps,
  type ToggleChipGroupProps,
  type ToggleChipGroupOption,
} from "./components/ui/toggle-chip/toggle-chip";
export { ItemList, ListItem, ExpandableItem, listItemVariants, type ExpandableItemProps } from "./components/ui/list/list";
export { FormDialog, type FormDialogProps } from "./components/ui/form-dialog/form-dialog";

// Business: toolkit
export * from "./components/toolkit/toolkit-types";
export { ScopePicker, AgentAccessPicker, type ScopePickerProps, type AgentAccessPickerProps } from "./components/toolkit/scope-pickers";
export { ScopeBar, type ScopeBarProps, type ScopeBarOption } from "./components/toolkit/scope-bar";
export { ToolGroup, type ToolGroupProps, type ToolGroupTool } from "./components/toolkit/tool-group";
export {
  InstancesTable,
  TemplatesTable,
  McpTable,
  type InstanceRowData,
  type InstancesTableProps,
  type TemplateRowData,
  type McpRowData,
} from "./components/toolkit/connector-tables";
export {
  InstanceToolsList,
  BroadcastsFeed,
  QueuesPanel,
  InstanceSettingsForm,
  type InstanceToolsListProps,
  type InvocableTool,
  type ToolParamSpec,
  type BroadcastItem,
  type QueueItem,
  type QueuesPanelProps,
  type InstanceSettingsFormProps,
} from "./components/toolkit/instance-sections";
export { InstancePageHeader, type InstancePageHeaderProps, type InstanceSectionTab } from "./components/toolkit/instance-page-chrome";
export { BrowserSpaces, type BrowserSpacesProps, type BrowserSpaceRow } from "./components/toolkit/browser-spaces";
export { RemoteDesktop, remoteDesktopVariants, type RemoteDesktopProps } from "./components/ui/remote-desktop/remote-desktop";
export { McpDetail, type McpDetailProps } from "./components/toolkit/mcp-detail";
export { AppHeaderTitle, type AppHeaderTitleProps } from "./components/appshell/header/app-header-title";

// Business: dispatch / ops
export { CommandBlock } from "./components/dispatch/command-block";
export { TerminalLog, ExecOutput, type TerminalLine, type TerminalLogProps } from "./components/dispatch/terminal-log";
export { RunnersTable, RunnersPage, type RunnerRowData, type RunnersTableProps, type RunnersPageProps } from "./components/dispatch/runners";
export { RunnerDetail, type RunnerDetailData, type RunnerDetailProps, type RunnerJobRow, type RunnerSystemStats } from "./components/dispatch/runner-detail";
export {
  HeroCard,
  SummaryCard,
  Sparkline,
  DispatchPanel,
  RecentList,
  RunnerHealth,
  QuickActions,
  CapacityNote,
  type SummaryCardProps,
  type RecentItem,
  type RunnerHealthItem,
  type QuickAction,
} from "./components/dispatch/overview";

// Inkeep-derived primitives + business
export { TagInput, type TagInputProps } from "./components/ui/tag-input/tag-input";
export { FilterChipBar, type FilterChipBarProps, type FilterChipOption } from "./components/ui/filter-chips/filter-chips";
export { FileDropzone, type FileDropzoneProps } from "./components/ui/file-dropzone/file-dropzone";
export { MediaCarousel, carouselVariants, type MediaCarouselProps, type MediaCarouselItem } from "./components/ui/media-carousel/media-carousel";
export { FileTile, fileExt, fileIcon, type FileTileProps, type FileTileData } from "./components/ui/file-tile/file-tile";
export { DescriptionList, type DescriptionItem } from "./components/ui/description-list/description-list";
export { PageToolbar, type PageToolbarProps } from "./components/ui/page-toolbar/page-toolbar";
export { PinCard, PinGrid, type PinCardData, type PinCardProps, type PinGridProps, type PinMedia } from "./components/inkeep/pin-card";
export {
  PinListItem,
  PinWorkspace,
  MobilePinDetailScreen,
  type PinListItemProps,
  type PinWorkspaceProps,
  type MobilePinDetailScreenProps,
} from "./components/inkeep/pin-workspace";
export { BookmarkRow, type BookmarkRowData } from "./components/inkeep/bookmark-row";
export { PinDetail, LinkPreview, type PinDetailData, type LinkPreviewProps } from "./components/inkeep/pin-detail";
export {
  FolderTreePanel,
  type FolderTreePanelProps,
  type FolderTreeNode,
  type FolderSelection,
  type FolderTreeDnd,
  type DropZone,
} from "./components/inkeep/folder-tree";
// Controlled Inkeep product views, ready for incremental adoption by each client.
export * from "./components/inkeep/console";
export * from "./components/inkeep/site-label";
export * from "./components/inkeep/extension";

// Tactick-derived

// Toodle-derived

// Decode-derived

// Layer-derived

export {
  SessionMarkerBadge,
  SessionStatusBadge,
  SESSION_MARKERS,
  type SessionMarkerId,
  type SessionRunStatus,
  type SessionMarkerDef,
} from "./components/decode/session-badges";

// Twodoo-derived
export { PriorityFlag, TaskCheck, TaskRow, type TaskPriority, type TaskRowData, type TaskRowProps, type TaskCheckProps } from "./components/twodoo/task-parts";
export { QuickAddInput, type QuickAddInputProps, type QuickAddChip } from "./components/twodoo/quick-add";
export { KanbanBoard, type KanbanBoardProps, type KanbanColumnData, type KanbanCardData } from "./components/twodoo/kanban";
export { TaskMonthGrid, DayTaskList, type TaskMonthGridProps, type MonthCell, type MonthCellItem, type DayTaskItem } from "./components/twodoo/task-month";
export { HabitCard, type HabitCardProps, type HabitCardData, type HeatCell } from "./components/twodoo/habit-card";
export { ListCard, type ListCardProps } from "./components/twodoo/list-card";
export { TaskDetailShell, TaskMetaRow, PriorityPicker, ChecklistEditor, type ChecklistEditorProps, type ChecklistEntry } from "./components/twodoo/task-detail";

// Toodle-derived
export { ChatListTabs, ChannelAvatar, DirectAvatar, PresenceDot, type ChatListTab, type PresenceStatus } from "./components/toodle/chat-navigation-parts";
export { ReplyPreview, AttachmentChip, ReactionChip, NotificationItem, PickerField, type ChatNotificationData } from "./components/toodle/chat-parts";

// Layer-derived
export { ToolButton, toolButtonVariants, type ToolButtonProps } from "./components/ui/tool-button/tool-button";
export { PaletteTile, paletteTileVariants, type PaletteTileProps } from "./components/ui/palette-tile/palette-tile";
export { SearchInput, type SearchInputProps } from "./components/ui/search-input/search-input";
export { ChoiceCard, choiceCardVariants, type ChoiceCardProps } from "./components/ui/choice-card/choice-card";
export { SectionToggle, type SectionToggleProps } from "./components/ui/section-toggle/section-toggle";
export { FloatingPanel, floatingPanelVariants, type FloatingPanelProps } from "./components/ui/floating-panel/floating-panel";
export { ColorSwatches, DEFAULT_SWATCHES, type ColorSwatchesProps } from "./components/layer/color-swatches";
export { ZoomControls, type ZoomControlsProps } from "./components/layer/zoom-controls";

// Tactick-derived
export { Picker, PopoverBox, PickerTrigger, type PickerOption, type PickerProps } from "./components/tactick/picker";
export {
  TimelineBar,
  TimelineMilestone,
  TimelineRowLabel,
  type TimelineBarProps,
  type TimelineMilestoneProps,
  type TimelineRowLabelProps,
} from "./components/tactick/timeline";
export { ColorInput, type ColorInputProps } from "./components/ui/form/color-input";
export { ProgressBar, type ProgressBarProps } from "./components/ui/progress/progress";

// Repack-derived

// Fincal-derived
export {
  FincalPageBody,
  FincalPageHeader,
  FincalLoading,
  SectionCard,
  StatCard,
  MeterBar,
  ColorDot,
  AmountText,
  signTone,
  ColorPalette,
  ColorDotInput,
  MonthNav,
  FincalPillNav,
  ActivityList,
  type FincalPageHeaderProps,
  type SectionCardProps,
  type StatCardProps,
  type MeterBarProps,
  type FincalPillNavProps,
  type ActivityRowData,

  // Fincal-derived
} from "./components/fincal/fincal-parts";

// Keypad-derived
export { MenuItem, MenuToggle, MenuSeparator, MenuLabel, menuItemVariants, type MenuItemProps } from "./components/ui/menu/menu";
export { PopoverMenu, type PopoverMenuProps } from "./components/ui/popover/popover-menu";
export { PopoverSearch } from "./components/ui/popover/popover-search";
export { EmojiPicker, randomEmoji } from "./components/keypad/emoji-picker";

// Repack-derived
export { Toaster, type ToasterProps, type ToastData, type ToastTone } from "./components/ui/toaster/toaster";
export {
  RepackPage,
  RepackSpinner,
  HeaderCrumbs,
  RepackSectionCard,
  FormGroup,
  FormRow,
  CodeChip,
  QtyStepper,
  type HeaderCrumb,
  type QtyStepperProps,
} from "./components/repack/repack";

// Decode-derived
export { DecodeFileDiff, type DecodeFileDiffProps, type DiffLine, type DiffHunk } from "./components/decode/file-diff";
export { FileTree, type FileTreeItem, type FileTreeProps } from "./components/decode/file-tree";
export { AgentTrace, formatMs, type AgentTraceProps, type SpanKind, type SpanStatus, type TraceSpan } from "./components/decode/agent-trace";
export { PlanList, PlanCount, PlanProgress, type PlanListProps, type PlanStep, type PlanStepStatus } from "./components/decode/plan-list";
export {
  Orb,
  mountOrb,
  VARIANTS as ORB_VARIANTS,
  type OrbLook,
  type OrbState,
  type OrbVariant,
  type OrbOptions,
} from "./components/design-elements/atoms/thinking-orb/thinking-orb";
export { InlineEdit } from "./components/decode/inline-edit";
export { FolderPicker, type FolderEntry } from "./components/decode/folder-picker";
export {
  AgentConfigForm,
  SpaceChips,
  RunnerDirectoryDialog,
  type AgentConfigFormProps,
  type AgentConfigValue,
  type AgentConfigModel,
  type AgentConfigTool,
  type AgentConfigRunner,
  type AgentConfigSpace,
} from "./components/decode/agent-config-form";

// Marketing / landing-site primitives
export * from "./components/marketing";

// Mermaid diagrams (flowchart / sequenceDiagram, parsed and drawn in-house — no mermaid bundle)
export { Mermaid, type MermaidProps } from "./components/ui/mermaid/mermaid";
export { parseMermaid, unwrapFence, MERMAID_FENCES, type MermaidDiagram, type Flowchart, type SequenceDiagram } from "./components/ui/mermaid/mermaid-parse";

// Avatar + Engage (mail / calendar / contacts / SMS) design set
export { Avatar, avatarVariants, initialsOf, type AvatarProps } from "./components/ui/avatar/avatar";
export * from "./components/engage";
