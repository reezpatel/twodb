import { particles } from "@twodb/blocks/particles";

export type CategoryId = "photons" | "atoms" | "elements" | "compound" | "particles";
/** A particle has the id of its plugin. */
export type ParticleId = "tworouter" | "decode" | "publish" | "keeper" | "unpack" | "fincal" | "layers" | "tacktick" | "hub" | "folio" | "engage" | "kinetic" | "twodrive" | "cord" | "membrain";
export type ExampleId = ParticleId | "plan" | "context-meter" | "drag-number" | "slosh-gauge" | "activity-heatmap" | "daily-agenda" | "calendar-agenda" | "pr-list" | "task-board" | "toast" | "empty-state" | "file-tree" | "model-picker" | "brand-icon" | "sidebar-shell" | "ribbon-shell" | "gauge" | "tile" | "item-card" | "facts"
  | "buttons" | "avatars" | "badges" | "colors" | "theme-preview" | "dialog" | "typography"
  | "accordion" | "chips" | "breadcrumb" | "card" | "checkbox" | "switch" | "input" | "textarea" | "select"
  | "fields" | "confirm-dialog" | "sidebar" | "table" | "feedback"
  | "alert-dialog" | "multi-select" | "calendar" | "date-picker" | "date-range-picker" | "time-picker" | "date-time-picker"
  | "pins-list" | "dashboard" | "figures" | "data-grid" | "chat-surface" | "chat-thread"
  | "collapsible" | "drawer" | "kbd" | "progress" | "radio-group" | "tabs" | "separator" | "skeleton" | "slider" | "scrubber" | "spinner" | "toggle-group" | "popover" | "menu" | "interactions" | "command-palette" | "ai-composer" | "sidenav" | "data-table"
  | "fab" | "floating-toolbar" | "mobile-bottom-nav" | "rack-builder" | "attachments" | "cell-column-trend" | "pagination" | "comment-thread" | "activity-list" | "num-pad" | "receipt-printer" | "time-zone-planner" | "build-pipeline" | "storage-overview" | "allocation-slider" | "markdown-editor";

export interface CatalogItem {
  id: ExampleId;
  name: string;
  description: string;
  imports: string;
  keywords: string;
  code: string;
}

export interface CatalogCategory {
  id: CategoryId;
  title: string;
  description: string;
  items: CatalogItem[];
}

export const catalog: CatalogCategory[] = [
  {
    id: "photons",
    title: "Photons",
    description: "The foundational visual language: color tokens, themes, typefaces, semantic text roles, and typographic hierarchy.",
    items: [
      { id: "typography", name: "Typography", description: "Typefaces, text hierarchy, weights, and inline code.", imports: "Text, type TextRole", keywords: "text font heading body caption mono typography outfit jetbrains", code: `<h1 className="typ-heading-1">Page title</h1>\n<p className="typ-body">Body text</p>\n<p className="typ-hint">Supporting detail</p>\n<Text type="body-bold">Emphasized text</Text>` },
      { id: "colors", name: "Colors", description: "Every Tailwind color variable, resolved value, and utility name.", imports: "ColorPicker, ColorDot, PALETTE", keywords: "color colors tokens tailwind variables palette css swatches", code: `// All component colors come from the Tailwind @theme block.\nimport "@twodb/blocks/styles.css";\n\n<div className="bg-paper text-ink border-outline">\n  <Button variant="primary">Themed action</Button>\n</div>` },
      { id: "theme-preview", name: "Theme preview", description: "An interactive app shell, all Blocks and Layers palettes, and every active color in context.", imports: "AppShell, Sidebar, Dialog, Popover, Input, Text", keywords: "theme themes layers palette shell app preview dialog popover colors", code: `import { useState } from "react";\nimport { AppShell, Sidebar, Dialog } from "@twodb/blocks";\n\n// The docs theme switcher changes the custom properties used by every Block.\n<AppShell>\n  <Sidebar title="Workspace" items={items} />\n</AppShell>` },
    ],
  },
  {
    id: "atoms",
    title: "Atoms",
    description: "The basic UI vocabulary. Accessible, themeable controls with purposeful variants and no product knowledge.",
    items: [
      { id: "gauge", name: "Gauge", description: "How much of something is used, as a half circle.", imports: "Gauge", keywords: "gauge meter semicircle usage quota limit percent", code: '<Gauge label="Week" part={0.78} caption="used" tone="warning" />' },
      { id: "tile", name: "Tile", description: "Stands for a thing such as a service, with an icon or its first letters.", imports: "Tile", keywords: "tile logo service provider icon", code: '<Tile name="Kilo Code" />' },
      { id: "accordion", name: "Accordion", description: "Expandable sections for progressive disclosure.", imports: "Accordion", keywords: "accordion disclosure collapse expand", code: '<Accordion items={items} />' },
      { id: "avatars", name: "Avatars", description: "Identity markers with sizes, shapes, tones, and presence.", imports: "Avatar", keywords: "identity avatar person presence", code: '<Avatar name="Ada Lovelace" status="online" />' },
      { id: "badges", name: "Badges", description: "Small labels for status and metadata.", imports: "Badge", keywords: "badge label metadata", code: '<Badge tone="success">Active</Badge>' },
      { id: "brand-icon", name: "Brand icon", description: "Logos of common providers of AI models.", imports: "BrandIcon", keywords: "brand logo icon ai provider claude openai gemini", code: '<BrandIcon brand="claude" colored />' },
      { id: "breadcrumb", name: "Breadcrumb", description: "Links that show where the current page belongs.", imports: "Breadcrumb", keywords: "breadcrumb navigation path", code: '<Breadcrumb items={items} />' },
      { id: "buttons", name: "Buttons", description: "Actions, icon actions, sizes, states, and segmented groups.", imports: "Button, IconButton, ButtonGroup", keywords: "action icon segmented loading", code: '<Button>Save changes</Button>' },
      { id: "fab", name: "FAB", description: "A floating action for the one primary creation action of an app or screen.", imports: "Fab", keywords: "fab floating action button create add", code: '<Fab label="Add transaction" icon={<Plus />} onClick={add} />' },
      { id: "floating-toolbar", name: "Floating toolbar", description: "Contextual actions that float above selected content without changing its layout.", imports: "FloatingToolbar", keywords: "floating toolbar selection actions bulk edit", code: '<FloatingToolbar label="One item selected" summary="1 selected" placement="container">Actions</FloatingToolbar>' },
      { id: "mobile-bottom-nav", name: "Mobile bottom nav", description: "Compact, icon-only mobile bottom navigation with a gliding active indicator, docked and floating variants, and badges.", imports: "MobileBottomNav, type MobileBottomNavItem", keywords: "mobile bottom nav navigation bar tab bar phone dock floating pill compact icon", code: '<MobileBottomNav label="Primary navigation" value={tab} onValueChange={setTab} items={items} />' },
      { id: "activity-list", name: "Activity list", description: "Chronological activity grouped by day, with actors, actions, and undo.", imports: "ActivityList", keywords: "activity history timeline audit changes undo", code: '<ActivityList label="Recent changes" groups={groups} />' },
      { id: "pagination", name: "Pagination", description: "What is shown in a list, and the way to its other pages.", imports: "Pagination", keywords: "pagination pages table list navigation", code: '<Pagination page={page} pageSize={10} total={total} onPageChange={setPage} />' },
      { id: "comment-thread", name: "Comment thread", description: "A conversation with replies, reactions, and a composer.", imports: "CommentThread", keywords: "comments replies discussion conversation", code: '<CommentThread comments={comments} onReply={reply} />' },
      { id: "card", name: "Card", description: "A shared surface for grouping content and actions.", imports: "Card, CardHeader, CardTitle, CardContent", keywords: "card surface group", code: '<Card><CardContent>Content</CardContent></Card>' },
      { id: "checkbox", name: "Checkbox", description: "Independent selections and binary options.", imports: "Checkbox", keywords: "checkbox selection checked", code: '<Checkbox aria-label="Remember me" />' },
      { id: "chips", name: "Chips", description: "Compact selectable and removable tokens.", imports: "Chip", keywords: "chip token filter remove", code: '<Chip selected>Design</Chip>' },
      { id: "dialog", name: "Dialog", description: "Accessible modal primitives for composed workflows.", imports: "Dialog, DialogContent, DialogTrigger", keywords: "dialog modal overlay", code: '<Dialog><DialogContent>Content</DialogContent></Dialog>' },
      { id: "input", name: "Input", description: "Single-line text entry with icons, sizes, and states.", imports: "Input", keywords: "input text field", code: '<Input placeholder="you@example.com" />' },
      { id: "collapsible", name: "Collapsible", description: "Show or hide one region of content.", imports: "Collapsible", keywords: "collapse disclosure", code: '<Collapsible><CollapsibleContent>Content</CollapsibleContent></Collapsible>' },
      { id: "drawer", name: "Drawer", description: "An overlay drawer or an attached push panel for AppShell layouts.", imports: "Drawer", keywords: "drawer sheet side mobile attached push appshell docked", code: '<Drawer mode="push" open={open} onOpenChange={setOpen} title="Details">Content</Drawer>' },
      { id: "kbd", name: "Kbd", description: "Keyboard keys for shortcuts and instructions.", imports: "Kbd", keywords: "kbd keyboard shortcut key", code: '<Kbd>⌘</Kbd>' },
      { id: "progress", name: "Progress", description: "Determinate and indeterminate progress tracks.", imports: "Progress", keywords: "progress loading percentage", code: '<Progress label="Upload" value={64} />' },
      { id: "radio-group", name: "Radio group", description: "Choose exactly one option from a related set.", imports: "RadioGroup", keywords: "radio group options choice", code: '<RadioGroup label="Schedule" options={options} />' },
      { id: "tabs", name: "Tabs", description: "Switch between related views with animated indicators, keyboard navigation, and scrollable overflow.", imports: "Tabs, TabsList, TabsTrigger, TabsContent", keywords: "tabs underline pills outline", code: '<Tabs label="Views" items={items} />' },
      { id: "separator", name: "Separator", description: "Horizontal and vertical content divisions.", imports: "Separator", keywords: "separator divider rule", code: '<Separator />' },
      { id: "skeleton", name: "Skeleton", description: "Loading placeholders shaped like upcoming content.", imports: "Skeleton", keywords: "skeleton loading placeholder", code: '<Skeleton className="h-4 w-48" />' },
      { id: "slider", name: "Slider", description: "Select a numeric value along a range.", imports: "Slider", keywords: "slider range numeric input", code: '<Slider label="Opacity" value={value} />' },
      { id: "scrubber", name: "Scrubber", description: "A compact draggable value field with ticks and keyboard adjustments.", imports: "Scrubber", keywords: "scrubber slider drag value range number ticks", code: '<Scrubber label="Opacity" value={value} onValueChange={setValue} min={0} max={1} step={0.01} />' },
      { id: "spinner", name: "Spinner", description: "A compact indicator for ongoing work.", imports: "Spinner", keywords: "spinner loading indicator", code: '<Spinner label="Loading" />' },
      { id: "toggle-group", name: "Toggle group", description: "Single or multiple selections in a compact control.", imports: "ToggleGroup", keywords: "toggle group selection formatting", code: '<ToggleGroup label="Style" value={value} options={options} />' },
      { id: "popover", name: "Popover", description: "Trigger-relative content with 12 placements and viewport collision handling.", imports: "Popover, PopoverContent, PopoverTrigger", keywords: "popover anchored floating placement align collision", code: '<Popover><PopoverTrigger asChild><Button>Open</Button></PopoverTrigger><PopoverContent placement="top-center">Content</PopoverContent></Popover>' },
      { id: "select", name: "Select", description: "Choose one option from an accessible popover list.", imports: "Select", keywords: "select option dropdown", code: '<Select options={options} />' },
      { id: "switch", name: "Switch", description: "An immediate on/off setting.", imports: "Switch", keywords: "switch toggle setting", code: '<Switch aria-label="Notifications" />' },
      { id: "textarea", name: "Textarea", description: "Multi-line writing for notes and descriptions.", imports: "Textarea", keywords: "textarea writing notes", code: '<Textarea placeholder="Write a note…" />' },
    ],
  },
  {
    id: "elements",
    title: "Elements",
    description: "Composite interface patterns built from atoms. They solve a shared interaction without owning application state.",
    items: [
      { id: "activity-heatmap", name: "Activity heatmap", description: "A responsive year of daily activity with themed levels, a tooltip, and keyboard exploration.", imports: "ActivityHeatmap, type HeatmapDay", keywords: "activity heatmap chart contribution github calendar days weeks events deploys year", code: '<ActivityHeatmap data={data} weeks={53} label="Deployment activity" />' },
      { id: "attachments", name: "Attachments", description: "File tiles with previews, upload progress, failure recovery, and removal.", imports: "Attachments, type AttachmentItem", keywords: "attachments files upload image pdf progress download", code: '<Attachments items={items} onRemove={remove} onDownload={download} />' },
      { id: "num-pad", name: "NumPad", description: "Localized numeric entry with decimal and calculation-friendly behavior.", imports: "NumPad", keywords: "number numpad keypad numeric amount currency", code: '<NumPad value={amount} onChange={setAmount} label="Amount" />' },
      { id: "receipt-printer", name: "Receipt Printer", description: "A formatted receipt with totals and a print-friendly presentation.", imports: "ReceiptPrinter", keywords: "receipt print invoice totals payment", code: '<ReceiptPrinter receipt={receipt} />' },
      { id: "drag-number", name: "Drag number", description: "A draggable and flickable numeric tape with filled ticks and keyboard stepping.", imports: "DragNumber, type DragNumberProps", keywords: "drag number numeric input tape ruler flick slider value ticks inertia percentage", code: '<DragNumber label="Percentage" value={value} onValueChange={setValue} min={0} max={30} labels={[15, 18, 20]} />' },
      { id: "slosh-gauge", name: "Slosh gauge", description: "A liquid level meter or vertical slider with spring-driven waves and a non-WebGL fallback.", imports: "SloshGauge, type SloshGaugeProps", keywords: "slosh gauge liquid wave water tank level volume meter slider webgl", code: '<SloshGauge value={level} onChange={setLevel} interactive ariaLabel="Volume" />' },
      { id: "context-meter", name: "Context meter", description: "Context-window usage as a compact ring, with warning thresholds and a token breakdown.", imports: "ContextMeter, type ContextBreakdownItem", keywords: "context meter ai agent token tokens usage limit ring warning danger breakdown", code: '<ContextMeter used={39800} limit={100000} breakdown={breakdown} />' },
      { id: "plan", name: "Plan", description: "An agent’s ordered tasks, active progress, and a collapsible record of completed work.", imports: "Plan, type PlanTask, type PlanStatus", keywords: "plan todo todos tasks agent progress checklist active done", code: '<Plan title="Build the experience" todos={tasks} onStatusChange={updateTask} />' },
      { id: "item-card", name: "Item card", description: "One of many things in a grid, which opens. Buttons in it work by themselves.", imports: "ItemCard, ItemCardAction", keywords: "card item grid open tile list", code: '<Grid columns="cards">\n  <ItemCard title="kilo" href="/connections/kilo" media={<Tile name="Kilo Code" />} />\n</Grid>' },
      { id: "facts", name: "Facts", description: "What is known about one thing, for a narrow column.", imports: "Facts, Fact", keywords: "facts details definition list metadata", code: '<Facts label="Details">\n  <Fact name="Command" font="mono">pnpm dev</Fact>\n</Facts>' },
      { id: "alert-dialog", name: "Alert dialog", description: "A blocking alert that requires an explicit response.", imports: "AlertDialog, AlertDialogContent, AlertDialogTrigger", keywords: "alert dialog confirm modal destructive", code: '<AlertDialog><AlertDialogContent>...</AlertDialogContent></AlertDialog>' },
      { id: "multi-select", name: "Multi select", description: "Select multiple options with removable chips, search, and keyboard navigation.", imports: "MultiSelect, type MultiSelectProps", keywords: "multi select multiple tags chips combobox", code: '<MultiSelect label="Members" options={options} values={values} onToggle={onToggle} />' },
      { id: "interactions", name: "Combobox & context menus", description: "Combobox, menu button, nested context menu, preview card, loaders, fieldset, and tooltip.", imports: "Combobox, MenuButton, ContextMenu, PreviewCard, ProgressLoader, Tooltip", keywords: "combobox context menu preview card fieldset tooltip progress", code: '<Combobox options={options} value={value} />' },
      { id: "file-tree", name: "File tree", description: "A keyboard-navigable file hierarchy with selection, expansion, and nested indentation.", imports: "FileTree, FileTreeFolder, FileTreeFile", keywords: "file tree folder files hierarchy explorer nested keyboard", code: '<FileTree value={selected} onValueChange={setSelected}><FileTreeFolder value="src" name="src"><FileTreeFile value="app" name="App.tsx" /></FileTreeFolder></FileTree>' },
      { id: "toast", name: "Toast", description: "Global and controlled notifications with variants, actions, undo, and promise progress.", imports: "toast, useToast, ToastProvider, Toaster", keywords: "toast notification success error warning info loading promise undo provider", code: 'toast.success("Changes saved")' },
      { id: "empty-state", name: "Empty state", description: "Helpful placeholders with optional layered illustrations and clear next actions.", imports: "EmptyState", keywords: "empty state placeholder first use illustration no results create", code: '<EmptyState filled media={<Illustration />} title="Build your first dashboard" action={<Button>Create dashboard</Button>} />' },
      { id: "feedback", name: "Feedback", description: "Alerts, disclosures, and transient toast messages.", imports: "Alert, Disclosure, Toaster", keywords: "alert toast feedback disclosure", code: '<Alert tone="info" title="A helpful update">Everything is up to date.</Alert>' },
      { id: "table", name: "Table & toolbar", description: "Semantic tables and grouped toolbar actions.", imports: "Table, Toolbar", keywords: "table toolbar rows", code: '<Table><TableBody>Rows</TableBody></Table>' },
      { id: "fields", name: "Fields", description: "Label, control, hint, and validation as one form row.", imports: "Field", keywords: "form input validation", code: '<Field label="Email"><Input /></Field>' },
    ],
  },
  {
    id: "compound",
    title: "Compound",
    description: "Complex components for complete product scenes. Data and actions are supplied by the app, not fetched by Blocks.",
    items: [
      { id: "task-board", name: "Task board", description: "A searchable Kanban with draggable task cards, priorities, labels, assignees, and keyboard movement.", imports: "TaskBoard, TaskCard, TaskCardPriority, type TaskBoardColumn", keywords: "task tasks list kanban board project cards drag drop priority assignee labels ticket todo", code: '<TaskBoard columns={columns} onColumnsChange={setColumns} onAddTask={addTask} />' },
      { id: "rack-builder", name: "Rack builder", description: "Mobile-first isometric hairline rack configurator with on-canvas sliders, row partitions, drawers, and stable-ID JSON export.", imports: "RackBuilder, createRackSpec, extractRackPartitions, type RackSpec, type RackPartitionEntry", keywords: "rack builder shelf shelves storage isometric drawer partition cabinet mobile json", code: '<RackBuilder title="Workshop rack" defaultValue={savedSpec} onSave={saveRack} />' },
      { id: "cell-column-trend", name: "Cell column trend", description: "A multi-metric stacked-cell chart with time ranges and keyboard inspection.", imports: "CellColumnTrend, type TrendMetric, type TrendPeriod", keywords: "cell column trend chart metrics reporting time series", code: '<CellColumnTrend metrics={metrics} labels={labels} title="Automation health" />' },
      { id: "time-zone-planner", name: "Time Zone Planner", description: "Find a meeting across working hours and timezones with a draggable 24-hour dial.", imports: "TimeZonePlanner, type TimeZoneSlot", keywords: "timezone meeting schedule world clock planner", code: '<TimeZonePlanner people={people} date={date} defaultStart={810} onChange={schedule} />' },
      { id: "build-pipeline", name: "Build Pipeline", description: "A responsive deployment history with stages, inspectable logs, and run actions.", imports: "BuildPipeline, type PipelineRun, type PipelineStage", keywords: "build pipeline deployment stages logs rerun cancel", code: '<BuildPipeline runs={runs} onStageSelect={inspect} onRerun={rerun} onCancel={cancel} />' },
      { id: "storage-overview", name: "Storage Overview", description: "Usage by file kind, a segmented allowance meter, and actions on the largest files.", imports: "StorageOverview, type StorageFile, type StorageKind", keywords: "storage usage quota files download delete", code: '<StorageOverview limit={limit} breakdown={breakdown} largestFiles={files} onDelete={remove} />' },
      { id: "allocation-slider", name: "Allocation Slider", description: "Split 100% across colored segments with minimum shares, locks, and keyboard controls.", imports: "AllocationSlider, type AllocationSegment", keywords: "allocation slider budget percentage shares locks", code: '<AllocationSlider segments={segments} value={shares} onValueChange={setShares} />' },
      { id: "markdown-editor", name: "Simple Markdown Editor", description: "A simple writing surface with formatting controls and a Markdown value.", imports: "SimpleMarkdownEditor", keywords: "markdown editor tiptap rich text writing", code: '<SimpleMarkdownEditor label="Release notes" value={markdown} onValueChange={setMarkdown} />' },
      { id: "pr-list", name: "PR list", description: "Pull requests with external links, approvals, check details, and merge actions.", imports: "PRList, type PRListItem, type PRCheck", keywords: "pull request pr github merge checks approvals branches review", code: '<PRList pullRequests={pullRequests} onMerge={merge} />' },
      { id: "calendar-agenda", name: "Calendar agenda", description: "Filterable events across a day or work week, with navigation and quick event actions.", imports: "CalendarAgenda, type CalendarAgendaEvent", keywords: "calendar agenda events schedule week day filters menubar", code: '<CalendarAgenda weekStart="2025-09-29" events={events} calendars={calendars} onAddEvent={addEvent} />' },
      { id: "daily-agenda", name: "Daily agenda", description: "A day’s meetings with a current-time divider, guests, live calls, and invitations.", imports: "DailyAgenda, type DailyAgendaDay, type DailyAgendaEvent", keywords: "daily agenda calendar schedule meetings events rsvp invite join guests today", code: '<DailyAgenda days={days} responses={responses} onResponse={respond} onJoin={join} />' },
      { id: "chat-thread", name: "Chat thread", description: "A single conversation with grouped messages, replies, reactions, attachments, and a composer.", imports: "ChatThread", keywords: "chat thread conversation messages messenger replies reactions attachments composer", code: '<ChatThread conversation={conversation} viewerId="you" onSend={send} onReaction={react} />' },
      { id: "chat-surface", name: "Chat surface", description: "A complete chat workspace with conversations, replies, reactions, attachments, and a composer.", imports: "ChatSurface", keywords: "chat surface conversation messages messenger replies reactions attachments composer", code: '<ChatSurface conversations={conversations} activeId={activeId} viewerId="you" onSelect={setActiveId} onSend={send} />' },
      { id: "model-picker", name: "Model picker", description: "Chooses one of many models of several providers, and how much it thinks.", imports: "ModelPicker", keywords: "model picker ai provider thinking effort search select", code: '<ModelPicker groups={groups} value={model} onChange={setModel} />' },
      { id: "ribbon-shell", name: "Ribbon shell", description: "A frame around several apps, with a thin ribbon of their icons.", imports: "RibbonShell, RibbonButton", keywords: "shell apps ribbon rail icons plugins launcher layout", code: '<RibbonShell label="Apps" items={apps}>App</RibbonShell>' },
      { id: "sidebar-shell", name: "Sidebar shell", description: "An app with a menu, a header, and a button that shows and hides the menu.", imports: "SidebarShell", keywords: "shell app sidebar header toggle collapse menu layout", code: '<SidebarShell sidebar={sidebar} way={way}>Page</SidebarShell>' },
      { id: "ai-composer", name: "AI composer", description: "An agent composer with @ sources, uploads, model selection, token limits, and cancellable runs.", imports: "AIComposer, Composer, type ComposerMessage, type ComposerSource", keywords: "ai composer agent message context mentions upload model token stop send", code: '<AIComposer sources={sources} models={models} onSubmit={send} />' },
      { id: "command-palette", name: "Command palette", description: "A searchable command surface for keyboard-first workflows.", imports: "CommandPalette", keywords: "command palette keyboard search", code: '<CommandPalette open={open} onOpenChange={setOpen} items={commands} />' },
      { id: "data-table", name: "Data table", description: "Virtualized, editable, keyboard-accessible data rows.", imports: "DataGrid", keywords: "data table grid editing", code: '<DataGrid columns={columns} lines={rows} />' },
      { id: "menu", name: "Menu", description: "A composed action menu with labels, separators, and keyboard navigation.", imports: "DropdownMenu, DropdownMenuContent, DropdownMenuTrigger", keywords: "dropdown menu actions compound", code: '<DropdownMenu><DropdownMenuTrigger asChild><Button>Actions</Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>Action</DropdownMenuItem></DropdownMenuContent></DropdownMenu>' },
      { id: "sidenav", name: "Sidenav", description: "Product navigation with search and responsive sections.", imports: "Sidebar", keywords: "sidenav sidebar navigation", code: '<Sidebar title="Workspace" items={items} />' },
    ],
  },
  {
    id: "particles",
    title: "Particles",
    description: "Whole plugins as mock screens, one particle for each. They are for reviewing and refining how a plugin looks before the plugin itself is changed.",
    items: particles.map((particle) => ({
      id: particle.id as ParticleId,
      name: particle.name,
      description: `${particle.screens.length} screens and states with made-up data.`,
      imports: "particles",
      keywords: `particle plugin screens mock ${particle.screens.map((screen) => `${screen.group} ${screen.label}`).join(" ")}`,
      code: "",
    })),
  },
];
