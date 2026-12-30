import { drawings } from "./drawings";
import type { Board, Change, Comment, Diagram, Part } from "./types";

export const me = "Asha Rao";
export const boards: Board[] = [
  { id: "shop", name: "Shop platform", diagrams: 3, by: "Layers agent", when: "2 min ago", shared: true, comments: 2 },
  { id: "editorial", name: "How an article gets published", diagrams: 2, by: "Ben Mehta", when: "1 h ago", comments: 1 },
  { id: "roadmap", name: "Roadmap 2027", diagrams: 4, by: "Claude Code", when: "yesterday", shared: true },
  { id: "payments", name: "Payments: what calls what when a card is declined and the customer tries again", diagrams: 1, by: "Mira Sen", when: "3 days ago" },
  { id: "hiring", name: "Hiring", diagrams: 2, by: "Asha Rao", when: "last week" },
  { id: "b1", name: "Checkout flow", diagrams: 1, by: "Ben Mehta", when: "last week" },
  { id: "b2", name: "Warehouse picking", diagrams: 4, by: "Mira Sen", when: "last week" },
  { id: "b3", name: "Customer support escalation", diagrams: 2, by: "Asha Rao", when: "last week", shared: true },
  { id: "b4", name: "Data platform", diagrams: 5, by: "Claude Code", when: "last week" },
  { id: "b5", name: "Mobile app releases", diagrams: 3, by: "Layers agent", when: "2 weeks ago", comments: 2 },
  { id: "b6", name: "Office network", diagrams: 1, by: "Ben Mehta", when: "2 weeks ago" },
  { id: "b7", name: "Onboarding a new colleague", diagrams: 4, by: "Mira Sen", when: "2 weeks ago" },
  { id: "b8", name: "Invoice approval", diagrams: 2, by: "Asha Rao", when: "2 weeks ago" },
  { id: "b9", name: "Search service", diagrams: 5, by: "Claude Code", when: "2 weeks ago" },
  { id: "b10", name: "Incident response", diagrams: 3, by: "Layers agent", when: "3 weeks ago", shared: true },
  { id: "b11", name: "Holiday requests", diagrams: 1, by: "Ben Mehta", when: "3 weeks ago" },
  { id: "b12", name: "Marketing funnel", diagrams: 4, by: "Mira Sen", when: "3 weeks ago" },
  { id: "b13", name: "Database tables of the shop", diagrams: 2, by: "Asha Rao", when: "3 weeks ago" },
  { id: "b14", name: "Single sign-on", diagrams: 5, by: "Claude Code", when: "November", comments: 2 },
  { id: "b15", name: "Partner integrations", diagrams: 3, by: "Layers agent", when: "November" },
  { id: "b16", name: "Returns and refunds", diagrams: 1, by: "Ben Mehta", when: "November" },
  { id: "b17", name: "Content calendar", diagrams: 4, by: "Mira Sen", when: "November", shared: true },
  { id: "b18", name: "Backup and restore", diagrams: 2, by: "Asha Rao", when: "November" },
  { id: "b19", name: "Team structure", diagrams: 5, by: "Claude Code", when: "November" },
  { id: "b20", name: "Pricing experiments", diagrams: 3, by: "Layers agent", when: "October" },
  { id: "b21", name: "Event pipeline", diagrams: 1, by: "Ben Mehta", when: "October" },
  { id: "b22", name: "Design system", diagrams: 4, by: "Mira Sen", when: "October" },
  { id: "b23", name: "Security review", diagrams: 2, by: "Asha Rao", when: "October", comments: 2 },
  { id: "b24", name: "Newsletter delivery", diagrams: 5, by: "Claude Code", when: "October", shared: true },
  { id: "b25", name: "Feature flags", diagrams: 3, by: "Layers agent", when: "October" },
  { id: "b26", name: "Cloud costs", diagrams: 1, by: "Ben Mehta", when: "September" },
  { id: "b27", name: "Order states", diagrams: 4, by: "Mira Sen", when: "September" },
  { id: "b28", name: "Kitchen renovation", diagrams: 2, by: "Asha Rao", when: "September" },
  { id: "b29", name: "Test environments", diagrams: 5, by: "Claude Code", when: "September" },
  { id: "old-shop", name: "Shop before the move", diagrams: 2, by: "Mira Sen", when: "February", archived: true },
  { id: "fair", name: "Trade fair 2025", diagrams: 1, by: "Asha Rao", when: "January", archived: true },
  { id: "old-site", name: "Old website", diagrams: 5, by: "Ben Mehta", when: "March", archived: true },
];

const parts = (names: Record<string, string>): Part[] => Object.entries(names).map(([key, name]) => ({ key, name }));
const diagram = (id: keyof typeof drawings, title: string, x: number, y: number, named: Record<string, string>, text: string, by = "Layers agent, 2 min ago"): Diagram => {
  const d = drawings[id];
  return { id, title, x, y, width: d.width, height: d.height, svg: d.svg, parts: parts(named), text, by };
};

export const diagrams: Diagram[] = [
  diagram("architecture", "How a page reaches the reader", 0, 0, { reader: "Reader", cloudflare: "Cloudflare", astro: "Astro", mdx: "MDX files", cms: "CMS" }, "## What happens\n\nA request goes to **Cloudflare** first. Only what is not cached reaches **Astro**, which reads the article from MDX or from the CMS.\n\n- Most pages are served from the cache.\n- A new article clears it."),
  diagram("sequence", "Signing in", 1080, 0, { client: "Client", api: "API", auth: "Auth" }, "A token is good for one hour. When it has run out, the client asks once for a new one and **tries again**."),
  diagram("swimlane", "Who does what for a release", 0, 720, { author: "Author", reviewer: "Reviewer", editor: "Editor", ci: "CI", draft: "Draft", review: "Review", deploy: "Deploy" }, "", "Claude Code, yesterday"),
];

export const comments: Comment[] = [
  { id: "c1", by: "Ben Mehta", when: "10 min ago", text: "Please add a cache between Astro and the CMS.", about: { diagram: "architecture", part: "cms" } },
  { id: "c2", by: "Mira Sen", when: "1 h ago", text: "What happens if the refresh fails too? Show it.", about: { diagram: "sequence" }, answers: [{ by: "Asha Rao", when: "50 min ago", text: "Then they sign in again." }] },
  { id: "c3", by: "Asha Rao", when: "yesterday", text: "Name the lanes by role, not by person.", about: { diagram: "swimlane" }, done: true, answers: [{ by: "Layers agent", agent: true, when: "yesterday", text: "Done: the lanes are Author, Reviewer, Editor and CI." }] },
];

export const changes: Change[] = [
  { id: "h1", by: "Asha Rao", agent: "Layers agent", day: "Today", when: "2 min ago", did: "added a cache in front of Astro", what: [{ diagram: "architecture", title: "How a page reaches the reader", kind: "changed", note: "1 new part, 2 changed" }, { diagram: "sequence", title: "Signing in", kind: "changed", note: "new title" }] },
  { id: "h2", by: "Ben Mehta", agent: "Claude Code", day: "Today", when: "1 h ago", did: "drew a first draft of signing in", what: [{ diagram: "sequence", title: "Signing in", kind: "added" }] },
  { id: "h3", by: "Mira Sen", day: "Yesterday", when: "16:20", did: "deleted the old flow", what: [{ diagram: "old", title: "Old flow", kind: "deleted" }], undone: true },
  { id: "h4", by: "Ben Mehta", agent: "Layers agent", day: "Earlier", when: "Monday", did: "renamed the lanes by role", what: [{ diagram: "swimlane", title: "Who does what for a release", kind: "changed", note: "4 lanes renamed" }] },
];

export const models = [
  { id: "claude", label: "claude", models: [{ id: "claude/claude-sonnet-5", name: "Claude Sonnet 5", efforts: ["low", "medium", "high"] }, { id: "claude/claude-opus-5", name: "Claude Opus 5", efforts: ["low", "medium", "high", "max"] }] },
  { id: "kilo", label: "kilo", models: [{ id: "kilo/glm-5", name: "GLM 5", efforts: [] }] },
];
export const choices = {
  skills: [["house-style", "Names, colors and tone of our diagrams"], ["c4", "How to draw the levels of the C4 model"], ["plain-words", "Writes short and plain texts"]],
  servers: [["github", "Reads repositories and pull requests"], ["linear", "Reads tickets"]],
  tools: [["guide", "Types of diagrams and their rules"], ["search icons", "Finds icons"], ["describe", "Reads the board"], ["picture", "Looks at it"], ["put diagram", "Draws and changes"], ["delete diagram", "Takes one off"], ["undo and redo", "Takes changes back"], ["comments", "Reads, writes and finishes them"]],
} satisfies Record<string, [string, string][]>;

export const links = [
  { id: "l1", name: "For the client", by: "Asha Rao", ends: "Ends in 23 days" },
  { id: "l2", name: "Conference talk", by: "Ben Mehta", ends: "No end" },
];
