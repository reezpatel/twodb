import { useState } from "react";
import { ChartColumn, ChartPie, Inbox, LayoutDashboard, Plus, SearchX } from "lucide-react";
import { Alert, Button, Stack } from "@twodb/blocks/atoms";
import { Disclosure, EmptyState, Toaster, type ToastData } from "@twodb/blocks/elements";
import { AtomSection, AtomShowcase, AtomUsage } from "./AtomShowcase";

function DashboardIllustration() {
 return <div className="relative flex h-14 w-24 items-end justify-center">
  <div className="absolute bottom-1 left-1 flex size-10 -rotate-12 items-center justify-center rounded-xl border border-outline bg-elevation-6 shadow-sm"><ChartColumn className="size-4 typ-hint" /></div>
  <div className="absolute right-1 bottom-1 flex size-10 rotate-12 items-center justify-center rounded-xl border border-outline bg-elevation-6 shadow-sm"><ChartPie className="size-4 typ-hint" /></div>
  <div className="relative flex size-12 items-center justify-center rounded-xl border border-outline bg-elevation-6 shadow-md"><LayoutDashboard className="size-5" /></div>
 </div>;
}

export function EmptyStateExample() {
 const [created, setCreated] = useState(false);
 const [template, setTemplate] = useState(false);
 return <AtomShowcase category="elements" title="Empty state" description="A useful pause in the interface: explain what belongs here, then offer the clearest next step.">
  <AtomSection id="empty-illustrated" title="First-use illustration" description="Layered media and a filled surface give a new feature room to introduce itself. The illustration is decorative; the heading carries its meaning.">
   <div className="flex justify-center px-4 py-5 sm:px-6">
    <EmptyState filled className="max-w-md" media={<DashboardIllustration />} title={created ? "Your dashboard is ready" : "Build your first dashboard"} description={created ? "Pin charts from any report to make this space your team’s shared view." : "Pin charts from any report to track signups, revenue, and churn on one screen your whole team can open."} action={<Button onClick={() => setCreated(true)} disabled={created}>{created ? "Dashboard created" : "Create dashboard"}</Button>} secondaryAction={<Button variant="ghost" onClick={() => setTemplate((current) => !current)}>{template ? "Template selected" : "Start from a template"}</Button>} />
   </div>
  </AtomSection>
  <AtomSection id="empty-compact" title="Compact states" count={2} description="A single icon and one clear action are enough inside a panel, search result, or existing workflow.">
   <div className="grid gap-4 px-4 py-5 md:grid-cols-2">
    <div className="rounded-lg border border-outline bg-elevation-3"><EmptyState icon={<Inbox />} title="Nothing here yet" description="Create the first item to get started." action={<Button size="sm"><Plus /> Create item</Button>} /></div>
    <div className="rounded-lg border border-outline bg-elevation-3"><EmptyState size="sm" icon={<SearchX />} title="No matching results" description="Try another search or clear the filters." action={<Button size="sm" variant="outline">Clear filters</Button>} /></div>
   </div>
  </AtomSection>
  <AtomUsage label="EmptyState" code={`<EmptyState\n  filled\n  media={<DashboardIllustration />}\n  title="Build your first dashboard"\n  description="Pin charts from any report to track signups, revenue, and churn."\n  action={<Button onClick={createDashboard}>Create dashboard</Button>}\n  secondaryAction={<Button variant="ghost">Start from a template</Button>}\n/>`} />
 </AtomShowcase>;
}

export function FeedbackExample() {
 const [toasts, setToasts] = useState<ToastData[]>([]);
 return <AtomShowcase category="elements" title="Feedback" description="Timely alerts, small disclosures, and transient confirmations that do not interrupt the task.">
  <AtomSection id="feedback-alerts" title="Alerts"><div className="px-4 py-5"><Alert tone="info" title="A helpful update">Everything is up to date. Your workspace has the latest changes.</Alert></div></AtomSection>
  <AtomSection id="feedback-toast" title="Toast" description="Toasts acknowledge a completed action and disappear without demanding attention."><Stack gap="sm" className="px-4 py-5"><Button variant="outline" onClick={() => setToasts([{ id: Date.now(), message: "Changes saved", tone: "success" }])}>Show toast</Button><Toaster toasts={toasts} onDismiss={() => setToasts([])} /></Stack></AtomSection>
  <AtomSection id="feedback-disclosure" title="Disclosure"><div className="px-4 py-5"><Disclosure label="More details"><p className="typ-body-muted">Disclosure keeps secondary information out of the way until it is needed.</p></Disclosure></div></AtomSection>
  <AtomUsage label="Feedback" code={`<Alert tone="info" title="A helpful update">\n  Everything is up to date.\n</Alert>\n\n<Toaster toasts={toasts} onDismiss={dismiss} />`} />
 </AtomShowcase>;
}

