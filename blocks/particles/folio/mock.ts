import type { PageBlock } from "../../src";

export const root = "/folio";

export interface PageItem {
  id: string;
  title: string;
  icon: string;
  kind?: "page" | "database";
  children?: PageItem[];
  template?: boolean;
}

export const pages: PageItem[] = [
  {
    id: "product", title: "Product", icon: "🧭", children: [
      { id: "launch-brief", title: "Spring launch brief", icon: "🌱" },
      { id: "research", title: "Research repository", icon: "🔎", kind: "database" },
      { id: "meeting-notes", title: "Meeting notes", icon: "📝" },
    ],
  },
  {
    id: "projects", title: "Projects", icon: "🗂️", kind: "database", children: [
      { id: "row-atlas", title: "Atlas mobile", icon: "📱" },
      { id: "row-onboarding", title: "Onboarding refresh", icon: "✨" },
    ],
  },
  {
    id: "company", title: "Company", icon: "🏔️", children: [
      { id: "handbook", title: "Team handbook", icon: "📖" },
      { id: "weekly", title: "Weekly update · {{today}}", icon: "🗓️", template: true },
    ],
  },
];

export const personalPages: PageItem[] = [
  { id: "launch-brief", title: "Reading notes", icon: "📚", children: [
    { id: "meeting-notes", title: "Ideas to revisit", icon: "💭" },
    { id: "weekly", title: "Weekly reflection · {{today}}", icon: "🗓️", template: true },
  ] },
  { id: "projects", title: "Personal projects", icon: "🌿", kind: "database" },
  { id: "company", title: "Travel", icon: "🚆" },
];

export interface Project {
  id: string;
  title: string;
  icon: string;
  status: "Planned" | "In progress" | "Review" | "Complete";
  area: "Product" | "Design" | "Engineering";
  owner: string;
  due: string;
  priority: "High" | "Medium" | "Low";
  progress: number;
  budget: number;
  description: string;
  updated: string;
}

export const projects: Project[] = [
  { id: "atlas", title: "Atlas mobile", icon: "📱", status: "In progress", area: "Product", owner: "Maya Chen", due: "2027-03-12", priority: "High", progress: 72, budget: 48000, description: "Bring the core capture, review and sharing flows to mobile without losing the calm of the desktop experience.", updated: "12 min ago" },
  { id: "onboarding", title: "Onboarding refresh", icon: "✨", status: "Review", area: "Design", owner: "Jon Bell", due: "2027-03-16", priority: "High", progress: 88, budget: 18500, description: "A shorter first-run journey built around one useful outcome and a small, inviting sample workspace.", updated: "Yesterday" },
  { id: "search", title: "Universal search", icon: "🔎", status: "In progress", area: "Engineering", owner: "Priya Nair", due: "2027-03-19", priority: "Medium", progress: 46, budget: 32000, description: "One fast place to find pages, database records and the text inside attached documents.", updated: "2 days ago" },
  { id: "templates", title: "Template gallery", icon: "🧩", status: "Planned", area: "Design", owner: "Maya Chen", due: "2027-03-24", priority: "Low", progress: 18, budget: 12000, description: "A carefully edited collection of starting points for projects, meetings, research and personal planning.", updated: "3 days ago" },
  { id: "billing", title: "Usage-based billing", icon: "💳", status: "Planned", area: "Engineering", owner: "Noah Williams", due: "2027-03-26", priority: "Medium", progress: 8, budget: 27500, description: "Transparent usage, predictable invoices and a clear path between individual and team plans.", updated: "4 days ago" },
  { id: "accessibility", title: "Accessibility audit", icon: "♿", status: "Complete", area: "Product", owner: "Jon Bell", due: "2027-03-02", priority: "High", progress: 100, budget: 9500, description: "Keyboard, screen reader, contrast and reduced-motion review across the primary workspace journeys.", updated: "1 week ago" },
  { id: "api", title: "Public API", icon: "🔌", status: "Review", area: "Engineering", owner: "Priya Nair", due: "2027-03-09", priority: "Medium", progress: 93, budget: 22000, description: "Stable endpoints, focused scopes and practical examples for connecting everyday tools.", updated: "1 week ago" },
];

export const statusColor: Record<Project["status"], string> = {
  Planned: "#78716c", "In progress": "#4f63ad", Review: "#a16207", Complete: "#277a55",
};
export const areaColor: Record<Project["area"], string> = {
  Product: "#7c3aed", Design: "#c2417b", Engineering: "#277a55",
};

export const line = (id: string, text: string, kind = "text"): PageBlock => ({
  id, kind, depth: 0, content: { text: text ? [{ text }] : [] },
});
export const heading = (id: string, text: string, level = 2): PageBlock => ({ id, kind: "heading", depth: 0, content: { level, text: [{ text }] } });

export const launchBlocks: PageBlock[] = [
  line("intro", "A shared foundation for the spring release. This brief connects our product goals, customer evidence and the work already underway."),
  { id: "note", kind: "callout", depth: 0, content: { icon: "🌱", text: [{ text: "Launch principle: " }, { text: "make the first useful moment feel effortless", marks: ["bold"] }, { text: ". Everything else can wait." }] } },
  heading("outcomes", "Outcomes"),
  line("outcome-intro", "We will know the launch worked when new teams can move from a blank workspace to a shared, useful system without a guided tour."),
  { id: "measure-1", kind: "todo", depth: 0, content: { done: true, text: [{ text: "Agree on activation and retention measures with the whole team" }] } },
  { id: "measure-2", kind: "todo", depth: 0, content: { done: true, text: [{ text: "Test the revised onboarding with eight new workspaces" }] } },
  { id: "measure-3", kind: "todo", depth: 0, content: { done: false, text: [{ text: "Publish the launch narrative and customer-facing guide" }] } },
  heading("scope", "In this release"),
  { id: "scope-1", kind: "bullet", depth: 0, content: { text: [{ text: "A focused mobile experience for capture and review" }] } },
  { id: "scope-2", kind: "bullet", depth: 0, content: { text: [{ text: "Search across pages, records and attachments" }] } },
  { id: "scope-3", kind: "bullet", depth: 0, content: { text: [{ text: "A small library of well-crafted workspace templates" }] } },
  line("scope-detail", "The release should feel coherent rather than comprehensive. We will defer settings and secondary workflows that do not strengthen this story."),
  heading("evidence", "What customers told us"),
  { id: "quote", kind: "quote", depth: 0, content: { text: [{ text: "I do not need another place to put information. I need a quicker way to see what matters and bring my team along." }] } },
  line("quote-by", "— Operations lead, research interview 14"),
  { id: "research-link", kind: "page", depth: 0, content: { page: "research" } },
  heading("work", "The work"),
  line("work-copy", "Delivery is tracked in Projects. Each record has its own page for decisions, notes and files, so the plan and its context stay together."),
  { id: "projects-inline", kind: "database", depth: 0, content: { database: "projects", view: "table" } },
  { id: "file", kind: "file", depth: 0, content: { name: "Spring launch · narrative.pdf" } },
  { id: "end", kind: "text", depth: 0, content: { text: [] } },
];

export const meetingBlocks: PageBlock[] = [
  line("meeting-lead", "A lightweight record of our weekly product review. Decisions and owners are captured before the meeting ends."),
  heading("agenda", "Agenda"),
  { id: "agenda-1", kind: "number", depth: 0, content: { text: [{ text: "Progress against this week’s outcomes" }] } },
  { id: "agenda-2", kind: "number", depth: 0, content: { text: [{ text: "Risks, decisions and dependencies" }] } },
  { id: "agenda-3", kind: "number", depth: 0, content: { text: [{ text: "One thing we should stop doing" }] } },
  heading("notes", "Notes"),
  line("notes-hint", "Write here. Use / to add a list, a linked page, a database or a query."),
];

export function blocksFor(id: string): PageBlock[] {
  if (id === "launch-brief") return launchBlocks;
  if (id === "meeting-notes") return meetingBlocks;
  return [
    line(`${id}-intro`, id === "handbook" ? "How we work, make decisions and help one another do our best work." : "A little structure, with room to make this page your own."),
    heading(`${id}-start`, "Start here"),
    line(`${id}-copy`, "Use the editor to write, organise and connect what your team knows. Everything on this page can be changed."),
  ];
}

export interface Result {
  id: string;
  title: string;
  icon: string;
  path: string;
  excerpt: string;
  edited: string;
  kind: "Page" | "Database" | "Record";
}
export const results: Result[] = [
  { id: "launch-brief", title: "Spring launch brief", icon: "🌱", path: "Product", excerpt: "A shared foundation for the spring release. Product goals, customer evidence and the work already underway.", edited: "12 min ago", kind: "Page" },
  { id: "atlas", title: "Atlas mobile", icon: "📱", path: "Projects", excerpt: "Bring the core capture, review and sharing flows to mobile without losing the calm of the desktop experience.", edited: "12 min ago", kind: "Record" },
  { id: "research", title: "Research repository", icon: "🔎", path: "Product", excerpt: "Customer interviews, usability sessions and the evidence behind our product decisions.", edited: "Yesterday", kind: "Database" },
  { id: "onboarding", title: "Onboarding refresh", icon: "✨", path: "Projects", excerpt: "A shorter first-run journey built around one useful outcome and a small, inviting sample workspace.", edited: "Yesterday", kind: "Record" },
  { id: "meeting-notes", title: "Meeting notes", icon: "📝", path: "Product", excerpt: "A lightweight record of our weekly product review, including decisions and owners.", edited: "3 days ago", kind: "Page" },
];

export const deleted = [
  { id: "old-pricing", title: "Pricing workshop", icon: "💬", from: "Company", by: "Maya Chen", when: "Today, 09:42", left: "29 days" },
  { id: "old-roadmap", title: "Roadmap · winter", icon: "🗺️", from: "Product", by: "Jon Bell", when: "Yesterday, 16:18", left: "28 days" },
  { id: "old-competitors", title: "Competitor notes", icon: "📎", from: "Product / Research", by: "Priya Nair", when: "24 February, 11:06", left: "22 days" },
];

