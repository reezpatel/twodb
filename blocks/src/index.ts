// UI primitives
export { cn } from "./lib/utils";
export { Button, buttonVariants, type ButtonProps } from "./components/ui/button/button";
export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter } from "./components/ui/card/card";
export { Chip, chipVariants, CHIP_ZONES, CHIP_TONES, type ChipZone, type ChipTone } from "./components/ui/chip/chip";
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
export { Input } from "./components/ui/form/input";
export { Label } from "./components/ui/form/label";
export { RadioGroup, RadioGroupItem } from "./components/ui/form/radio-group";
export { Switch } from "./components/ui/form/switch";
export { Textarea } from "./components/ui/form/textarea";
export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption } from "./components/ui/table/table";
export { Collapsible, CollapsibleTrigger, CollapsibleContent, CollapsibleChevron } from "./components/ui/collapsible/collapsible";
export { Badge, badgeVariants, type BadgeTone } from "./components/ui/badge/badge";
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
export { Tabs, TabsList, TabsTrigger, TabsContent } from "./components/ui/tabs/tabs";

// App shell
export { AppShell, AppShellBody, AppShellMain, AppShellHeader, AppShellContent } from "./components/appshell/shell/shell";
export { useLargeViewport, isLargeViewport, LARGE_VIEWPORT_QUERY } from "./components/appshell/use-large-viewport";
export { IconRail, IconRailSpacer, IconRailItem } from "./components/appshell/nav/icon-rail";
export { NavItem, NavSection, type NavGroupData, type NavItemData } from "./components/appshell/nav/nav-item";
export { NavSidebar } from "./components/appshell/nav/nav-sidebar";
export { NavSidebarToggle } from "./components/appshell/nav/nav-sidebar-toggle";
export { WorkspaceSwitcher } from "./components/appshell/nav/workspace-switcher";
export { Sidebar, SidebarHeader, SidebarContent, SidebarSection } from "./components/appshell/sidebar/sidebar";
export { StatusBar, StatusBarGroup, StatusBarItem, statusBarVariants } from "./components/appshell/status-bar/status-bar";
// Chrome-like tab strip (closable/reorderable) — aliased to avoid clashing with ui Tabs.
export { Tabs as TabStrip, type TabData, type TabsProps as TabStripProps } from "./components/appshell/tabs/tabs";

// AI code chat
export {
  AgentWorkflow,
  ThinkingState,
  NestedReasoningBlock,
  CodeBlock,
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
export { CanvasSidebar, type CanvasSidebarProps } from "./components/ai-code/canvas-sidebar";
export { ThinkingBlock, type ThinkingBlockProps } from "./components/ai-code/thinking-block";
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
export { Select, selectVariants, type SelectProps } from "./components/ui/select/select";
export { Field, fieldVariants, type FieldProps } from "./components/ui/field/field";
export { Alert, alertVariants, type AlertProps } from "./components/ui/alert/alert";

// Business: mail
export { MailSidebar, type MailSidebarProps, type MailAccountOption, type MailFolderOption } from "./components/mail/mail-sidebar";
export { MailLayout, type MailLayoutProps } from "./components/mail/mail-layout";
export { MailMessageList, type MailMessageListProps, type MailMessageSummary } from "./components/mail/mail-message-list";
export { MailMessageView, type MailMessageViewProps } from "./components/mail/mail-message-view";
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
export { CalendarSidebar, type CalendarSidebarProps, type CalendarSummary } from "./components/calendar/calendar-sidebar";
export { CalendarLayout, type CalendarLayoutProps } from "./components/calendar/calendar-layout";
export { EventAgenda, type EventAgendaProps, type AgendaEvent } from "./components/calendar/event-agenda";
export { EventEditor, type EventEditorProps, type EventDraft } from "./components/calendar/event-editor";

// Layout / typography / small primitives
export { Stack, stackVariants, Grid, gridVariants, Page, pageVariants, type StackProps, type GridProps, type PageProps } from "./components/ui/layout/layout";
export { Text, textVariants, type TextProps } from "./components/ui/text/text";
export { IconButton, iconButtonVariants, type IconButtonProps } from "./components/ui/icon-button/icon-button";
export { SegmentedControl, segmentedVariants, type SegmentedControlProps, type SegmentedOption } from "./components/ui/segmented-control/segmented-control";
export { EmptyState, emptyStateVariants, type EmptyStateProps } from "./components/ui/empty-state/empty-state";
export { Breadcrumbs, type BreadcrumbsProps, type Crumb } from "./components/ui/breadcrumbs/breadcrumbs";
export { PageHeader, type PageHeaderProps } from "./components/ui/page-header/page-header";
export { formatFileSize, relativeTime } from "./lib/format";

// Business: drive
export * from "./components/drive/drive-types";
export { FileGlyph, type FileGlyphProps } from "./components/drive/file-glyph";
export { DriveSidebar, type DriveSidebarProps, type DriveView } from "./components/drive/drive-sidebar";
export { DriveFileList, type DriveFileListProps } from "./components/drive/drive-file-list";
export { DriveFileGrid, type DriveFileGridProps } from "./components/drive/drive-file-grid";
export { DriveRecentFiles } from "./components/drive/drive-recent-files";
export { DriveToolbar, type DriveToolbarProps, type DriveViewMode } from "./components/drive/drive-toolbar";
export {
  DriveBackendCard,
  DriveDefaultStorageCard,
  DriveOverridesCard,
  DriveAccessKeysCard,
  DriveBackendDialog,
  DriveStorageDialog,
  EMPTY_BACKEND_FORM,
  type DriveBackendCardProps,
  type DriveDefaultStorageCardProps,
  type DriveOverridesCardProps,
  type DriveAccessKeysCardProps,
  type DriveAccessKey,
  type DriveAppOverride,
  type DriveBackendFormValue,
  type DriveBackendDialogProps,
  type DriveStorageFormValue,
  type DriveStorageDialogProps,
} from "./components/drive/drive-settings";

// Popover + JSON
export { Popover, PopoverTrigger, PopoverAnchor, PopoverContent, popoverContentVariants, type PopoverContentProps } from "./components/ui/popover/popover";
export { JsonEditor, JsonView, type JsonEditorProps } from "./components/ui/json/json-editor";
export { inputVariants, type InputProps } from "./components/ui/form/input";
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
  WorkflowSidePanel,
  WorkflowErrorBar,
  type WorkflowEditorToolbarProps,
} from "./components/workflow/workflow-editor-chrome";
export { SchemaDesigner, type SchemaDesignerProps, type SchemaNode } from "./components/workflow/schema-designer";
export { AgentToolsPicker, type AgentToolsPickerProps, type AgentToolOption } from "./components/workflow/agent-tools-picker";
export { ConnectorParamsForm, type ConnectorParamsFormProps, type ConnectorParamSpec } from "./components/workflow/connector-params-form";
export { ExecutionToolbar, NodeRunDetail, ExecutionSummary, type ExecutionToolbarProps, type NodeRunDetailProps, type NodeRunTab, type ExecutionSummaryProps } from "./components/workflow/execution-panels";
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
export { TableCard, TableEmpty, DataTable, DataRow, DataCell, type DataTableProps, type DataTableColumn, type DataRowProps, type DataCellProps } from "./components/ui/data-table/data-table";
export { ToggleChip, ToggleChipGroup, toggleChipVariants, type ToggleChipProps, type ToggleChipGroupProps, type ToggleChipGroupOption } from "./components/ui/toggle-chip/toggle-chip";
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
export { McpDetail, type McpDetailProps } from "./components/toolkit/mcp-detail";
export { AppHeaderTitle, type AppHeaderTitleProps } from "./components/appshell/header/app-header-title";

// Business: dispatch / ops
export { CommandBlock } from "./components/dispatch/command-block";
export { TerminalLog, ExecOutput, type TerminalLine, type TerminalLogProps } from "./components/dispatch/terminal-log";
export { HeroCard, SummaryCard, Panel, RecentList, QuickActions, CapacityNote, type SummaryCardProps, type RecentItem, type QuickAction } from "./components/dispatch/overview";

// Inkeep-derived primitives + business
export { TagInput, type TagInputProps } from "./components/ui/tag-input/tag-input";
export { FilterChipBar, type FilterChipBarProps, type FilterChipOption } from "./components/ui/filter-chips/filter-chips";
export { FileDropzone, type FileDropzoneProps } from "./components/ui/file-dropzone/file-dropzone";
export { DescriptionList, type DescriptionItem } from "./components/ui/description-list/description-list";
export { SidebarPanel, SidebarRow, sidebarRowVariants, type SidebarRowProps } from "./components/ui/sidebar-panel/sidebar-panel";
export { PageToolbar, type PageToolbarProps } from "./components/ui/page-toolbar/page-toolbar";
export { PinCard, PinGrid, type PinCardData, type PinCardProps, type PinGridProps, type PinHero } from "./components/inkeep/pin-card";
export { BookmarkRow, type BookmarkRowData } from "./components/inkeep/bookmark-row";
export { PinDetail, LinkPreview, type PinDetailData, type PinMedia, type LinkPreviewProps } from "./components/inkeep/pin-detail";
export { FolderTreePanel, type FolderTreePanelProps, type FolderTreeNode, type FolderSelection, type FolderTreeDnd, type DropZone } from "./components/inkeep/folder-tree";
