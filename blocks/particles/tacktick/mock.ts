import type { Board, Habit, Notice, Ticket } from "./types";

export const TODAY = "2026-12-28";
export const people = [
  { id: "you", name: "Asha Rao" },
  { id: "dev", name: "Dev Mehta" },
  { id: "mira", name: "Mira Sen" },
  { id: "leo", name: "Leo Martin" },
  { id: "sam", name: "Sam Kim" },
];
export const person = (id: string) => people.find((p) => p.id === id)?.name ?? "Unassigned";

export const boards: Board[] = [
  { id: "product", name: "Product launch", prefix: "PRD", color: "#6684c4", mode: "task", description: "Design, build, and ship the new Blocks experience." },
  { id: "home", name: "Home", prefix: "HOME", color: "#67a37c", mode: "todo", description: "Shared household tasks and recurring chores." },
  { id: "studio", name: "Studio", prefix: "STD", color: "#bd7f4b", mode: "task", description: "Client work and the studio’s weekly operations." },
  { id: "archive", name: "Website refresh", prefix: "WEB", color: "#777782", mode: "task", description: "The old marketing website. Kept for reference.", archived: true },
];

export const statuses = [
  { id: "backlog", name: "Backlog", color: "#8b8b95" },
  { id: "todo", name: "To do", color: "#6684c4" },
  { id: "doing", name: "In progress", color: "#c39040" },
  { id: "review", name: "In review", color: "#a575b6" },
  { id: "done", name: "Done", color: "#67a37c" },
];
export const status = (id: string) => statuses.find((s) => s.id === id) ?? statuses[0]!;
export const board = (id: string) => boards.find((b) => b.id === id) ?? boards[0]!;
export const labelColors: Record<string, string> = { Design: "#a575b6", Research: "#6684c4", Frontend: "#67a37c", Urgent: "#c45e61", Errand: "#c39040", Family: "#bd7f4b", Client: "#6684c4" };

const make = (id: string, number: number, title: string, values: Partial<Ticket>): Ticket => ({
  id, board: "product", number, title, status: "todo", type: "Task", labels: [], priority: null, assignee: "you", estimate: "", start: null, due: null, done: false,
  description: "", subtasks: 0, subtasksDone: 0, checklist: 0, checklistDone: 0, comments: 0, attachments: 0, ...values,
});

export const initialTickets: Ticket[] = [
  make("t-checkout", 128, "Refine checkout accessibility", { status: "doing", type: "Bug", labels: ["Frontend", "Urgent"], priority: "urgent", estimate: "5 pts", start: "2026-12-24", due: "2026-12-27", time: "17:00", blocked: "PRD-131", comments: 8, checklist: 5, checklistDone: 3, attachments: 2, description: "The complete purchase flow must work with a keyboard and a screen reader.\n\n**Focus**\n- Restore focus after the payment sheet closes.\n- Announce validation errors once.\n- Check the flow at 200% zoom." }),
  make("t-empty", 131, "Approve empty-state illustrations", { status: "review", type: "Design", labels: ["Design"], priority: "high", estimate: "3 pts", assignee: "mira", start: "2026-12-22", due: "2026-12-28", comments: 4, attachments: 6, description: "Review the light and dark versions of the five empty-state illustrations before they are exported." }),
  make("t-mobile", 134, "Polish mobile navigation", { status: "doing", type: "Task", labels: ["Design", "Frontend"], priority: "high", estimate: "8 pts", start: "2026-12-26", due: "2026-12-29", subtasks: 4, subtasksDone: 2, checklist: 3, checklistDone: 1, comments: 3, description: "Make the app comfortable at 390 pixels without hiding the important actions." }),
  make("t-research", 121, "Synthesize onboarding research", { status: "done", type: "Research", labels: ["Research"], priority: "medium", estimate: "5 pts", assignee: "dev", start: "2026-12-17", due: "2026-12-28", time: "12:00", done: true, comments: 12, attachments: 3, description: "Turn the eight interviews into concrete recommendations for the first-run experience." }),
  make("t-tokens", 136, "Document semantic color tokens", { status: "todo", type: "Task", labels: ["Design", "Frontend"], priority: "medium", estimate: "3 pts", assignee: "you", start: "2026-12-29", due: "2026-12-30", comments: 2, checklist: 4, checklistDone: 0, description: "Write down when to use each surface, border, foreground, and feedback color." }),
  make("t-api", 119, "Publish plugin API examples", { status: "backlog", type: "Documentation", labels: ["Frontend"], priority: "low", estimate: "2 pts", assignee: "dev", start: "2026-12-28", due: "2027-01-05", description: "Small, copyable examples for the most common server and client calls." }),
  make("t-test", 137, "Test offline conflict recovery", { status: "todo", type: "Task", labels: ["Urgent"], priority: "urgent", estimate: "8 pts", assignee: "leo", start: "2027-01-02", due: "2027-01-08", subtasks: 3, subtasksDone: 0, description: "Verify edits from two devices, including repeats completed while offline." }),
  make("t-release", 138, "Prepare release notes", { status: "backlog", type: "Task", labels: [], priority: null, estimate: "2 pts", assignee: "mira", due: "2027-01-12", repeating: "Every 2 weeks", description: "Summarize changes in plain language, with screenshots for visible improvements." }),
  make("t-copy", 129, "Review first-run copy", { status: "review", type: "Task", labels: ["Research"], priority: "medium", estimate: "1 pt", assignee: "you", start: "2026-12-26", due: "2026-12-29", comments: 1, description: "A shorter introduction that explains the workspace without technical jargon." }),
  make("t-library", 122, "Migrate icon library", { status: "done", type: "Task", labels: ["Frontend"], estimate: "5 pts", assignee: "dev", start: "2026-12-14", due: "2026-12-24", done: true, description: "Replace old icons and confirm that every icon-only button has an accessible name." }),
  make("t-payments", 141, "Map payment provider states", { status: "backlog", type: "Research", labels: ["Research"], priority: "high", estimate: "3 pts", assignee: "sam", start: "2027-01-06", due: "2027-01-15", description: "Include pending, refunded, partially refunded, and failed payments." }),
  make("t-groceries", 48, "Buy groceries for the week", { board: "home", status: "todo", type: "Todo", labels: ["Errand"], priority: "medium", assignee: "you", due: "2026-12-28", time: "18:30", checklist: 6, checklistDone: 2, description: "Vegetables, fruit, breakfast, and pantry staples." }),
  make("t-rent", 42, "Pay apartment rent", { board: "home", status: "todo", type: "Todo", labels: ["Family"], priority: "high", assignee: "you", due: "2026-12-28", done: true, repeating: "Monthly, from the due day", comments: 1, description: "The next occurrence is created automatically when this one is completed." }),
  make("t-plants", 45, "Water the balcony plants", { board: "home", status: "todo", type: "Todo", labels: ["Family"], assignee: "mira", due: "2026-12-29", time: "08:00", repeating: "Every Monday, Wednesday, Friday", description: "Use less water for the two succulents." }),
  make("t-insurance", 51, "Renew health insurance", { board: "home", status: "todo", type: "Todo", labels: ["Urgent"], priority: "high", assignee: "you", due: "2027-01-06", attachments: 1, description: "Compare the updated coverage before renewing." }),
  make("t-brand", 67, "Send brand concepts to Northstar", { board: "studio", status: "doing", type: "Design", labels: ["Client", "Design"], priority: "high", estimate: "L", assignee: "mira", start: "2026-12-21", due: "2026-12-28", comments: 5, attachments: 4, description: "Two distinct directions, each with a concise rationale and real application examples." }),
  make("t-invoice", 72, "Invoice December retainer", { board: "studio", status: "todo", type: "Task", labels: ["Client"], priority: "medium", estimate: "S", assignee: "you", due: "2026-12-31", repeating: "Monthly", description: "Include the additional workshop approved on 18 December." }),
];

export const habits: Habit[] = [
  { id: "water", name: "Drink water", owner: "you", schedule: "Every day", color: "#6684c4", count: 5, target: 8, checked: 278, streak: 12, best: 31, goal: 30, reminder: "20:00" },
  { id: "read", name: "Read for 30 minutes", owner: "you", schedule: "Every day", color: "#a575b6", count: 1, target: 1, checked: 264, streak: 24, best: 46, goal: 60, reminder: "21:30" },
  { id: "move", name: "Move for 20 minutes", owner: "you", schedule: "Monday, Wednesday, Friday", color: "#67a37c", count: 0, target: 1, checked: 114, streak: 4, best: 12, goal: 21 },
  { id: "journal", name: "Weekly reflection", owner: "you", schedule: "Once a week", color: "#bd7f4b", count: 0, target: 1, checked: 41, streak: 7, best: 9, goal: 12, paused: true },
  { id: "walk", name: "Morning walk", owner: "mira", schedule: "Every day", color: "#67a37c", count: 1, target: 1, checked: 122, streak: 16, best: 22, goal: 30 },
];

export const notices: Notice[] = [
  { id: "n1", text: "Mira mentioned you in PRD-128", detail: "“@Asha the focus order is fixed. Could you check the last screen?”", time: "09:42", person: "mira", kind: "mention", unread: true, ticket: "t-checkout" },
  { id: "n2", text: "Dev assigned PRD-137 to you", detail: "Test offline conflict recovery · Due 8 January", time: "08:15", person: "dev", kind: "assigned", unread: true, ticket: "t-test" },
  { id: "n3", text: "Your morning plan is ready", detail: "4 tickets due today · 1 overdue", time: "08:00", kind: "due", unread: false },
  { id: "n4", text: "Time for Read for 30 minutes", detail: "24-day streak · Goal: 60 days", time: "Yesterday", kind: "habit", unread: false, habit: "read" },
  { id: "n5", text: "Leo commented on PRD-136", detail: "“I added examples for the semantic surface colors.”", time: "Yesterday", person: "leo", kind: "mention", unread: false, ticket: "t-tokens" },
];

export const lists = [
  { id: "today", name: "Today", count: 5 },
  { id: "tomorrow", name: "Tomorrow", count: 3 },
  { id: "week", name: "This week", count: 8 },
  { id: "month", name: "This month", count: 11 },
  { id: "open", name: "All open", count: 15 },
];

export const ticketsOn = (day: string, source = initialTickets) => source.filter((t) => t.due === day || (t.start && t.due && t.start <= day && t.due >= day));
