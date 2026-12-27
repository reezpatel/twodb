import { useState } from "react";
import {
 Avatar, Badge, Button, Checkbox, Dialog, DialogContent, DialogDescription,
 DialogHeader, DialogTitle, IconButton, Input, Label, Popover, PopoverContent,
 PopoverTrigger, Select, Stack, Switch, Textarea,
} from "@twodb/blocks/atoms";
import { Text } from "@twodb/blocks/photons";
import {
 AppShell, AppShellBody, AppShellContent, AppShellHeader, AppShellMain,
 Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Sidebar,
} from "@twodb/blocks/elements";
import { Figure, Figures } from "@twodb/blocks/compound";
import {
 ArrowRight, Bell, Blocks, Check, ChevronRight, Circle, FileText,
 Folder, Inbox, LayoutDashboard, MessageSquare, Plus,
 Settings, Sparkles,
} from "lucide-react";

const previewProjects = [
 { id: "design-system", label: "Design system", icon: <Sparkles />, badge: "4" },
 { id: "mobile-app", label: "Mobile app", icon: <Folder /> },
 { id: "documentation", label: "Documentation", icon: <FileText /> },
];

export function ShellPreview() {
 const [active, setActive] = useState("design-system");
 const [query, setQuery] = useState("");
 const [project, setProject] = useState("design-system");
 const [notifications, setNotifications] = useState(true);
 const [dialogOpen, setDialogOpen] = useState(false);
 const [workspaceDialogOpen, setWorkspaceDialogOpen] = useState(false);
 const [created, setCreated] = useState(false);
 const [labels, setLabels] = useState(false);
 return (
  <Stack gap="lg">
   <div data-slot="shell-preview" className="relative isolate h-[46rem] overflow-hidden rounded-xl border border-outline-strong bg-paper shadow-xl sm:h-[48rem]">
    <AppShell>
     <AppShellBody>
      <Sidebar
       title="Acme workspace"
       logo={<span aria-hidden="true" className="typ-inverse grid size-7 place-items-center rounded-lg bg-primary"><Blocks className="size-4" /></span>}
       search={{ value: query, onChange: setQuery, placeholder: "Search workspace…", label: "Search this preview" }}
       items={[{ id: "overview", label: "Overview", icon: <LayoutDashboard /> }, { id: "inbox", label: "Inbox", icon: <Inbox />, badge: <Badge size="sm" tone="info">3</Badge> }]}
       sections={[{ id: "projects", label: "Projects", items: previewProjects.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())) }]}
       activeId={active}
       onSelect={(item) => setActive(item.id)}
       footer={<Stack direction="row" gap="sm" align="center"><Avatar name="Ada Lovelace" size="sm" tone="ion" status="online" /><Stack gap="none" className="min-w-0 flex-1"><Text as="span" variant="caption" >Ada Lovelace</Text><Text variant="tiny">Product designer</Text></Stack><IconButton label="Workspace settings" size="sm"><Settings /></IconButton></Stack>}
       resizable={false}
       defaultWidth={216}
       minWidth={180}
       className="hidden md:flex"
      />
      <AppShellMain>
       <AppShellHeader bordered size="lg" inset="default" weight="normal">
        <Stack direction="row" align="center" gap="xs" className="min-w-0 flex-1"><Text variant="tiny">Projects</Text><ChevronRight className="size-3 " /><Text as="span" variant="heading" truncate>Design system</Text></Stack>
        <Badge size="sm" tone="success" icon={<Circle className="fill-current" />}>Live</Badge>
        <Popover>
         <PopoverTrigger asChild><IconButton label="Preview notifications"><Bell /></IconButton></PopoverTrigger>
         <PopoverContent align="end" size="sm" padding="md">
          <Stack gap="sm"><Stack direction="row" align="center" justify="between"><Text variant="heading">Notifications</Text><Badge size="sm" tone="info">2 new</Badge></Stack><Text variant="caption">Grace approved the new color tokens.</Text><Text variant="caption">Alan left a comment on Buttons.</Text><Button variant="ghost" size="sm" align="start">Open notification center <ArrowRight /></Button></Stack>
         </PopoverContent>
        </Popover>
        <Avatar name="Ada Lovelace" size="sm" tone="ion" />
       </AppShellHeader>
       <AppShellContent className="gap-5 p-4 sm:p-5">
        <Stack direction="row" align="start" justify="between" gap="md">
         <Stack gap="xs"><Text as="h3" variant="title">Good morning, Ada</Text><Text variant="caption">Here’s what’s happening across your workspace.</Text></Stack>
         <Popover>
          <PopoverTrigger asChild><Button size="sm" variant="secondary"><Settings /> Options</Button></PopoverTrigger>
          <PopoverContent align="end" size="md" padding="md"><Stack gap="sm"><Text variant="heading">Workspace options</Text><Text variant="caption">Popover surfaces use <code>--color-popover</code> and <code>--color-outline</code>.</Text><Stack direction="row" align="center" justify="between"><Label htmlFor="preview-labels">Show labels</Label><Switch id="preview-labels" checked={labels} onCheckedChange={setLabels} /></Stack><Button variant="outline" size="sm" onClick={() => setWorkspaceDialogOpen(true)}>Workspace details <ArrowRight /></Button></Stack></PopoverContent>
         </Popover>
        </Stack>
        <Figures><Figure label="Components" value="62" hint="+4 this week" /><Figure label="In review" value="8" hint="Across 3 projects" /><Figure label="Contributors" value="12" hint="4 online now" /><Figure label="Coverage" value="94%" hint="Ready for release" /></Figures>
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(15rem,1fr)]">
         <Card>
          <CardHeader><Stack direction="row" justify="between" align="center"><Stack gap="xs"><CardTitle >Project activity</CardTitle><CardDescription >Recent work in your design system</CardDescription></Stack><Badge size="sm">This week</Badge></Stack></CardHeader>
          <CardContent>
           <Stack gap="md">
            <PreviewActivity icon={<Sparkles />} title="New color tokens added" detail="Typography, surfaces, and semantic aliases" badge={<Badge size="sm" tone="info" icon={<Circle />}>Info</Badge>} />
            <PreviewActivity icon={<Check />} title="Button variants approved" detail="Primary, secondary, ghost, and status" badge={<Badge size="sm" tone="success">Success</Badge>} />
            <PreviewActivity icon={<MessageSquare />} title="Review requested for forms" detail="Inputs, fields, and validation states" badge={<Badge size="sm" tone="warning">Warning</Badge>} />
            <Button variant="ghost" size="sm" align="start">View all activity <ArrowRight /></Button>
           </Stack>
          </CardContent>
         </Card>
         <Card>
          <CardHeader><CardTitle >Quick settings</CardTitle><CardDescription >Try the live controls</CardDescription></CardHeader>
          <CardContent>
           <Stack gap="sm">
            <Field label="Project"><Select value={project} onValueChange={setProject} options={previewProjects.map((item) => ({ value: item.id, label: item.label, icon: item.icon }))} /></Field>
            <Field label="Workspace name"><Input defaultValue="Acme workspace" /></Field>
            <Stack direction="row" align="center" justify="between"><Label htmlFor="preview-notifications">Notifications</Label><Switch id="preview-notifications" checked={notifications} onCheckedChange={setNotifications} /></Stack>
            <Stack direction="row" align="center" gap="sm"><Checkbox id="preview-public" /><Label htmlFor="preview-public">Visible to members</Label></Stack>
           </Stack>
          </CardContent>
         </Card>
        </div>
        <div className="flex items-center gap-2 rounded-lg border border-dashed border-outline bg-surface-muted px-3 py-2"><Text variant="tiny">Muted surface</Text><Badge size="sm" tone="danger">Danger</Badge><Badge size="sm" tone="solid">Solid</Badge>{labels ? <Badge size="sm" tone="info">Labels on</Badge> : null}</div>
       </AppShellContent>
      </AppShellMain>
     </AppShellBody>
    </AppShell>
    <div className="absolute right-4 bottom-4 z-20 flex items-center gap-2">
     {created ? <Badge tone="success" icon={<Check />}>Project created</Badge> : null}
     <Button size="lg" onClick={() => setDialogOpen(true)} aria-label="Create a project"><Plus /> <span className="typ-body-bold hidden sm:inline">New project</span></Button>
    </div>
    <Dialog open={workspaceDialogOpen} onOpenChange={setWorkspaceDialogOpen}>
     <DialogContent position="container" size="sm" scroll="body" className="max-w-[calc(100%-2rem)] shadow-2xl">
      <DialogHeader><DialogTitle>Workspace details</DialogTitle><DialogDescription>A dialog opened from the workspace options popover.</DialogDescription></DialogHeader>
      <Stack gap="md">
       <Stack gap="xs"><Text variant="heading">Acme workspace</Text><Text variant="caption">12 contributors · 3 active projects</Text></Stack>
       <Stack direction="row" gap="sm" wrap><Badge tone="success">Live</Badge><Badge tone="info">Design system</Badge></Stack>
       <Button onClick={() => setWorkspaceDialogOpen(false)}>Done</Button>
      </Stack>
     </DialogContent>
    </Dialog>
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
     <DialogContent position="container" size="sm" scroll="body" className="max-w-[calc(100%-2rem)] shadow-2xl">
      <DialogHeader><DialogTitle>Create a project</DialogTitle><DialogDescription>A bottom-right dialog inside the preview.</DialogDescription></DialogHeader>
      <form onSubmit={(event) => { event.preventDefault(); setDialogOpen(false); setCreated(true); }}>
       <Stack gap="md">
        <Field label="Project name"><Input placeholder="Untitled project" autoFocus /></Field>
        <Field label="Project type"><Select defaultValue="product" options={[{ value: "product", label: "Product" }, { value: "research", label: "Research" }]} /></Field>
        <Field label="Description"><Textarea placeholder="What is this project for?" /></Field>
        <Stack direction="row" justify="between" align="center"><Stack direction="row" gap="sm"><Badge size="sm" tone="info">New</Badge><Badge size="sm" tone="success">Ready</Badge></Stack><Button type="submit" variant="info">Create project <ArrowRight /></Button></Stack>
       </Stack>
      </form>
     </DialogContent>
    </Dialog>
   </div>
  </Stack>
 );
}

function PreviewActivity({ icon, title, detail, badge }: { icon: React.ReactNode; title: string; detail: string; badge: React.ReactNode }) {
 return <Stack direction="row" align="center" gap="sm"><span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg border border-outline bg-stone [&_svg]:size-4">{icon}</span><Stack gap="none" className="min-w-0 flex-1"><Text as="span" variant="body-bold">{title}</Text><Text variant="tiny" truncate>{detail}</Text></Stack>{badge}</Stack>;
}

