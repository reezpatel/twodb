import type { ComponentType } from "react";
import { useState } from "react";
import { Badge, Button, Input, Select, Stack, Textarea } from "@twodb/blocks/atoms";
import { Text } from "@twodb/blocks/photons";
import {
 Field, Sidebar,
 Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@twodb/blocks/elements";
import { Dashboard, DataGrid, Figure, Figures, Meter, PinsList, type GridColumn, type GridLine, type PinListItem } from "@twodb/blocks/compound";
import { FileText, Globe, Inbox, Settings, Sparkles } from "lucide-react";
import { TypographyExample } from "./Typography";
import { ColorsExample } from "./Colors";
import { ButtonsExample } from "./Buttons";
import { FabExample } from "./Fab";
import { FloatingToolbarExample } from "./FloatingToolbar";
import { MobileBottomNavExample } from "./MobileBottomNav";
import { AttachmentsExample } from "./Attachments";
import { CellColumnTrendExample } from "./CellColumnTrend";
import { AccordionExample, ChipsExample, BreadcrumbExample, InputExample, TextareaExample, CheckboxExample, SwitchExample, SelectExample } from "./AtomControls";
import { BadgesExample } from "./Badges";
import { CollapsibleExample, DrawerExample } from "./AdditionalAtoms";
import { KbdExample, ProgressExample, RadioGroupExample, TabsExample, SeparatorExample, SkeletonExample, SliderExample, ScrubberExample, SpinnerExample, ToggleGroupExample } from "./ControlAtoms";
import { InteractionsExample } from "./Interactions";
import { CommandPaletteExample } from "./CommandPalette";
import { AiComposerExample } from "./AiComposer";
import { PlanExample } from "./Plan";
import { SimpleMarkdownEditorExample } from "./SimpleMarkdownEditor";
import { ContextMeterExample } from "./ContextMeter";
import { DragNumberExample } from "./DragNumber";
import { NumPadExample } from "./NumPad";
import { ReceiptPrinterExample } from "./ReceiptPrinter";
import { SloshGaugeExample } from "./SloshGauge";
import { ActivityHeatmapExample } from "./ActivityHeatmap";
import { DailyAgendaExample } from "./DailyAgenda";
import { TimeZonePlannerExample } from "./TimeZonePlanner";
import { BuildPipelineExample } from "./BuildPipeline";
import { StorageOverviewExample } from "./StorageOverview";
import { AllocationSliderExample } from "./AllocationSlider";
import { CalendarAgendaExample } from "./CalendarAgenda";
import { PRListExample } from "./PRList";
import { RackBuilderExample } from "./RackBuilder";
import { TaskBoardExample } from "./TaskBoard";
import { ToastExample } from "./Toast";
import { EmptyStateExample, FeedbackExample } from "./Feedback";
import { FileTreeExample } from "./FileTree";
import { PaginationExample } from "./Pagination";
import { ActivityListExample, CommentThreadExample } from "./Activity";
import { ChatSurfaceExample, ChatThreadExample } from "./ChatSurface";
import { AvatarsExample } from "./Avatars";
import { DialogExample } from "./Dialogs";
import { PopoverExample } from "./Popover";
import { MenuExample } from "./Menu";
import { MultiSelectExample } from "./MultiSelect";
import { CardsExample } from "./Cards";
import { AlertDialogExample, ConfirmDialogShowcase, DatePickerExample, DateRangePickerExample, TimePickerExample, DateTimePickerExample, CalendarExample } from "./Pickers";
import { FactsExample, GaugeExample, ItemCardExample, TileExample } from "./Items";
import { SidebarShellExample } from "./SidebarShell";
import { RibbonShellExample } from "./RibbonShell";
import { BrandIconExample } from "./BrandIcons";
import { ModelPickerExample } from "./ModelPicker";
import type { ExampleId, ParticleId } from "./catalog";

function FieldsExample() {
 const [error, setError] = useState(false);
 return <Stack gap="lg" className="max-w-lg"><Field label="Workspace name" hint="This appears in navigation and invitations."><Input defaultValue="Design system" /></Field><Field label="Visibility"><Select options={[{ value: "private", label: "Private" }, { value: "shared", label: "Shared" }]} defaultValue="shared" /></Field><Field label="Description" error={error ? "Add a little more detail before saving." : undefined}><Textarea aria-invalid={error} defaultValue="Shared components for TwoDB." /></Field><Button variant={error ? "secondary" : "outline"} onClick={() => setError(!error)}>{error ? "Clear validation" : "Show validation example"}</Button></Stack>;
}

const sidebarItems = [{ id: "inbox", label: "Inbox", icon: <Inbox /> }, { id: "design", label: "Design system", icon: <Sparkles /> }, { id: "settings", label: "Settings", icon: <Settings /> }];
function SidebarExample() {
 const [active, setActive] = useState("inbox");
 return <div className="h-80 max-w-sm overflow-hidden rounded-lg border border-outline"><Sidebar title="Workspace" items={sidebarItems} activeId={active} onSelect={(item) => setActive(item.id)} search={{ value: "", onChange: () => undefined, placeholder: "Search…" }} /></div>;
}

function TableExample() {
 return <Table><TableHeader><TableRow><TableHead>Component</TableHead><TableHead>Category</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>{[["Button", "Atoms"], ["Field", "Elements"], ["PinsList", "Compound"]].map(([name, category]) => <TableRow key={name}><TableCell>{name}</TableCell><TableCell>{category}</TableCell><TableCell><Badge tone="success" size="sm">Stable</Badge></TableCell></TableRow>)}</TableBody></Table>;
}

const initialPins: PinListItem[] = [{ id: "docs", title: "Blocks documentation", url: "https://app.twodb.io", kind: "link" }, { id: "note", title: "Design principles", note: "Use shared roles and purposeful variants.", kind: "note" }];
function PinsListExample() {
 const [pins, setPins] = useState(initialPins);
 const [selected, setSelected] = useState<string>();
 function move(pin: PinListItem, direction: -1 | 1) { const from = pins.indexOf(pin); const to = from + direction; if (to < 0 || to >= pins.length) return; const next = [...pins]; next.splice(from, 1); next.splice(to, 0, pin); setPins(next); }
 return <PinsList label="Reading list" pins={pins} selectedId={selected} onOpen={(pin) => setSelected(pin.id)} onMove={move} />;
}

const activity = [{ id: "mon", label: "Mon", title: "Monday: 5", value: 5 }, { id: "tue", label: "Tue", title: "Tuesday: 9", value: 9 }, { id: "wed", label: "Wed", title: "Wednesday: 7", value: 7 }, { id: "thu", label: "Thu", title: "Thursday: 12", value: 12 }, { id: "fri", label: "Fri", title: "Friday: 10", value: 10 }];
function DashboardExample() {
 return <Dashboard title="Workspace overview" description="A live overview composed entirely from Blocks." metrics={[{ id: "components", label: "Components", value: "120+", hint: "Across four categories" }, { id: "atoms", label: "Atoms", value: "18", hint: "Basic controls" }, { id: "elements", label: "Elements", value: "22", hint: "Composite patterns" }, { id: "coverage", label: "Coverage", value: "94%", hint: "+4% this week" }]} activity={{ label: "Weekly component activity", bars: activity }} meters={[{ label: "Documentation", part: 0.82, value: "82%", tone: "success" }, { label: "Review capacity", part: 0.64, value: "64%" }, { label: "Open issues", part: 0.28, value: "28%", tone: "warning" }]} />;
}

function FiguresExample() {
 return <Stack gap="lg"><Figures><Figure label="Components" value="62" hint="Across four categories" /><Figure label="Themes" value="7" hint="Light and dark" /><Figure label="Coverage" value="94%" hint="Ready for release" /><Figure label="Open issues" value="3" hint="Down from 8" /></Figures><div className="grid gap-4 sm:grid-cols-2"><Meter label="Documentation" part={0.82} value="82%" tone="success" /><Meter label="Review capacity" part={0.64} value="64%" /></div></Stack>;
}

interface LibraryRow { id: string; name: string; category: string; status: string }
const libraryRows: LibraryRow[] = [{ id: "button", name: "Button", category: "Atoms", status: "Stable" }, { id: "input", name: "Input", category: "Atoms", status: "Stable" }, { id: "sidebar", name: "Sidebar", category: "Elements", status: "Stable" }, { id: "pins", name: "PinsList", category: "Compound", status: "New" }, { id: "dashboard", name: "Dashboard", category: "Compound", status: "New" }];
const gridColumns: GridColumn[] = [{ id: "name", name: "Component", width: 200 }, { id: "category", name: "Category", width: 150 }, { id: "status", name: "Status", width: 120 }];
const gridLines: GridLine<LibraryRow>[] = libraryRows.map((row) => ({ kind: "row", key: row.id, row }));
function DataGridExample() {
 return <Stack gap="sm"><Text variant="caption">The grid owns keyboard navigation and virtualization. Rows, cells, editing, and persistence belong to the caller.</Text><div className="h-80 overflow-hidden rounded-lg border border-outline"><DataGrid label="Component inventory" columns={gridColumns} lines={gridLines} total={libraryRows.length} nameOf={(row) => row.name} cell={(row, column) => column === "status" ? <Badge size="sm" tone={row.status === "New" ? "info" : "success"}>{row.status}</Badge> : row[column as "name" | "category"]} textOf={(row, column) => row[column as keyof LibraryRow]} /></div></Stack>;
}

export const examples: Record<Exclude<ExampleId, "theme-preview" | ParticleId>, ComponentType> = {
 "model-picker": ModelPickerExample,
 "brand-icon": BrandIconExample,
 "sidebar-shell": SidebarShellExample,
 "ribbon-shell": RibbonShellExample,
 gauge: GaugeExample, tile: TileExample, "item-card": ItemCardExample, facts: FactsExample,
 accordion: AccordionExample, avatars: AvatarsExample, badges: BadgesExample, breadcrumb: BreadcrumbExample,
 buttons: ButtonsExample, fab: FabExample, "floating-toolbar": FloatingToolbarExample, "mobile-bottom-nav": MobileBottomNavExample, attachments: AttachmentsExample, "cell-column-trend": CellColumnTrendExample, card: CardsExample, checkbox: CheckboxExample, chips: ChipsExample,
 collapsible: CollapsibleExample, drawer: DrawerExample,
 kbd: KbdExample, progress: ProgressExample, "radio-group": RadioGroupExample, tabs: TabsExample,
 separator: SeparatorExample, skeleton: SkeletonExample, slider: SliderExample, spinner: SpinnerExample, scrubber: ScrubberExample, "toggle-group": ToggleGroupExample,
 dialog: DialogExample, input: InputExample, popover: PopoverExample, menu: MenuExample,
 select: SelectExample, switch: SwitchExample, textarea: TextareaExample, colors: ColorsExample, typography: TypographyExample,
 "alert-dialog": AlertDialogExample, "multi-select": MultiSelectExample, calendar: CalendarExample, "confirm-dialog": ConfirmDialogShowcase,
 "date-picker": DatePickerExample, "date-range-picker": DateRangePickerExample,
 "date-time-picker": DateTimePickerExample, "time-picker": TimePickerExample,
 interactions: InteractionsExample, "command-palette": CommandPaletteExample,
 fields: FieldsExample, sidebar: SidebarExample, sidenav: SidebarExample, table: TableExample, pagination: PaginationExample, "comment-thread": CommentThreadExample, "activity-list": ActivityListExample, feedback: FeedbackExample,
 "pins-list": PinsListExample, dashboard: DashboardExample, figures: FiguresExample, "data-grid": DataGridExample,
 "data-table": DataGridExample, "markdown-editor": SimpleMarkdownEditorExample, plan: PlanExample, "empty-state": EmptyStateExample, "toast": ToastExample, "file-tree": FileTreeExample, "activity-heatmap": ActivityHeatmapExample, "daily-agenda": DailyAgendaExample, "time-zone-planner": TimeZonePlannerExample, "build-pipeline": BuildPipelineExample, "storage-overview": StorageOverviewExample, "allocation-slider": AllocationSliderExample, "calendar-agenda": CalendarAgendaExample, "pr-list": PRListExample, "rack-builder": RackBuilderExample, "task-board": TaskBoardExample, "drag-number": DragNumberExample, "num-pad": NumPadExample, "receipt-printer": ReceiptPrinterExample, "slosh-gauge": SloshGaugeExample, "context-meter": ContextMeterExample, "ai-composer": AiComposerExample, "chat-surface": ChatSurfaceExample, "chat-thread": ChatThreadExample,
};
export const previewIcons = { FileText, Globe };
