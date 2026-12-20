import type {
  ContactDuplicate, EngageAccount, EngageCalendar, EngageContact, EngageEvent, EngageMember, MailMessage, MailThread, OutboxItem, SmsConversation, SmsMessage,
} from "./engage-types";

export const MEMBERS: EngageMember[] = [
  { id: "u1", name: "Asha Verma", email: "asha@twodb.io", role: "owner" },
  { id: "u2", name: "Ravi Menon", email: "ravi@twodb.io", role: "send" },
  { id: "u3", name: "Mira Kapoor", email: "mira@twodb.io", role: "read" },
];

export const ACCOUNTS: EngageAccount[] = [
  { id: "a1", label: "Work", address: "asha@twodb.io", provider: "gmail", tone: "ion", sync: "synced", lastSyncAt: "2025-05-03T10:28:00", unread: 12, role: "owner", sharedWith: MEMBERS.slice(1) },
  { id: "a2", label: "Personal", address: "asha.verma@gmail.com", provider: "gmail", tone: "tritium", sync: "syncing", lastSyncAt: "2025-05-03T10:12:00", unread: 4, role: "owner" },
  { id: "a3", label: "Proton", address: "asha@proton.me", provider: "proton", tone: "transmute", sync: "error", lastSyncAt: "2025-05-02T22:40:00", unread: 0, role: "owner", error: "Proton Bridge refused the login. Re-enter the bridge password." },
  { id: "a4", label: "Support", address: "support@twodb.io", provider: "imap", tone: "materials", sync: "synced", lastSyncAt: "2025-05-03T10:25:00", unread: 7, role: "send" },
];

export const THREADS: MailThread[] = [
  { id: "t1", accountId: "a1", subject: "Q2 roadmap review — agenda attached", snippet: "Hi team, attaching the agenda for Thursday. Please add your items before Wednesday noon so we can…", participants: [{ name: "Ravi Menon", address: "ravi@twodb.io" }, { name: "Mira Kapoor", address: "mira@twodb.io" }], at: "2025-05-03T09:41:00", unread: true, starred: true, attachments: 2, messageCount: 4, labels: ["Planning"] },
  { id: "t2", accountId: "a1", subject: "Invitation: Design sync @ Mon May 5, 2025 11:00", snippet: "Mira Kapoor has invited you to Design sync. Join with Google Meet…", participants: [{ name: "Mira Kapoor", address: "mira@twodb.io" }], at: "2025-05-03T08:15:00", unread: true, starred: false, attachments: 1, messageCount: 1, labels: ["Invites"] },
  { id: "t3", accountId: "a2", subject: "Your flight to Bengaluru is confirmed", snippet: "Booking reference 8KQ2LM. Check in opens 48 hours before departure. Your itinerary is attached.", participants: [{ name: "IndiGo", address: "no-reply@goindigo.in" }], at: "2025-05-02T19:02:00", unread: false, starred: true, attachments: 1, messageCount: 1, labels: ["Travel"] },
  { id: "t4", accountId: "a4", subject: "Re: Cannot connect my Proton account", snippet: "Thanks for the quick fix! It works now. One more question about calendar sharing though…", participants: [{ name: "Dev Patel", address: "dev@acme.co" }, { name: "Asha Verma", address: "asha@twodb.io" }], at: "2025-05-02T16:20:00", unread: true, starred: false, attachments: 0, messageCount: 6, outbox: "sending" },
  { id: "t5", accountId: "a1", subject: "Invoice #2043 for April", snippet: "Please find your invoice attached. Payment is due within 15 days of the invoice date.", participants: [{ name: "Cloudkit Billing", address: "billing@cloudkit.dev" }], at: "2025-05-01T07:00:00", unread: false, starred: false, attachments: 1, messageCount: 1 },
  { id: "t6", accountId: "a2", subject: "Weekend hike — who is in?", snippet: "Thinking Nandi Hills on Saturday, leaving at 5:30. Let me know and I will book the cab.", participants: [{ name: "Kabir", address: "kabir@gmail.com" }, { name: "Nisha", address: "nisha@gmail.com" }, { name: "Asha Verma", address: "asha.verma@gmail.com" }], at: "2025-04-30T21:12:00", unread: false, starred: false, attachments: 0, messageCount: 9 },
  { id: "t7", accountId: "a4", subject: "Webhook retries failing since 04:00 UTC", snippet: "We are seeing 502s from your endpoint on every retry. Attaching the last 20 delivery logs.", participants: [{ name: "Priya (Acme)", address: "priya@acme.co" }], at: "2025-04-29T04:31:00", unread: true, starred: false, attachments: 3, messageCount: 2, labels: ["Urgent"], outbox: "failed" },
  { id: "t8", accountId: "a1", subject: "Welcome to the team, Asha", snippet: "Here is everything you need for your first week: accounts, tools, and who to ask for what.", participants: [{ name: "People Ops", address: "people@twodb.io" }], at: "2024-11-12T10:00:00", unread: false, starred: false, attachments: 0, messageCount: 1 },
];

export const MESSAGES: MailMessage[] = [
  { id: "m1", from: { name: "Ravi Menon", address: "ravi@twodb.io" }, to: [{ name: "Asha Verma", address: "asha@twodb.io" }, { name: "Mira Kapoor", address: "mira@twodb.io" }], at: "2025-05-02T17:05:00", body: "Hi team,\n\nI would like to run the Q2 roadmap review on Thursday. Please add your items to the doc before Wednesday noon.\n\nThanks,\nRavi", attachments: [] },
  { id: "m2", from: { name: "Mira Kapoor", address: "mira@twodb.io" }, to: [{ name: "Ravi Menon", address: "ravi@twodb.io" }], cc: [{ name: "Asha Verma", address: "asha@twodb.io" }], at: "2025-05-02T18:20:00", body: "Added design items. One question: do we include the Android release in this review or keep it for the next one?", attachments: [{ id: "f1", name: "design-items.pdf", size: 482_000, mime: "application/pdf" }] },
  { id: "m3", from: { name: "Ravi Menon", address: "ravi@twodb.io" }, to: [{ name: "Asha Verma", address: "asha@twodb.io" }, { name: "Mira Kapoor", address: "mira@twodb.io" }], at: "2025-05-03T09:41:00", body: "Include it. Agenda is attached.\n\n1. Android release status\n2. Hub sync load test\n3. Engage server ingest\n4. Hiring\n\nSee you Thursday.", attachments: [{ id: "f2", name: "q2-agenda.docx", size: 91_300, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }, { id: "f3", name: "roadmap.xlsx", size: 1_240_000, mime: "application/vnd.ms-excel" }] },
];

export const OUTBOX: OutboxItem[] = [
  { id: "o1", accountId: "a4", subject: "Re: Cannot connect my Proton account", to: [{ name: "Dev Patel", address: "dev@acme.co" }], state: "sending", attempts: 1, at: "2025-05-03T10:29:00" },
  { id: "o2", accountId: "a4", subject: "Re: Webhook retries failing since 04:00 UTC", to: [{ name: "Priya (Acme)", address: "priya@acme.co" }], state: "failed", attempts: 3, at: "2025-05-03T09:50:00", error: "SMTP 550: recipient mailbox unavailable" },
  { id: "o3", accountId: "a1", subject: "Notes from the design sync", to: [{ address: "mira@twodb.io" }, { address: "ravi@twodb.io" }], state: "queued", attempts: 0, at: "2025-05-03T10:31:00" },
  { id: "o4", accountId: "a2", subject: "Re: Weekend hike — who is in?", to: [{ name: "Kabir", address: "kabir@gmail.com" }], state: "sent", attempts: 1, at: "2025-05-03T08:02:00" },
];

export const CALENDARS: EngageCalendar[] = [
  { id: "c1", name: "Work", tone: "ion", visible: true, owned: false, accountId: "a1" },
  { id: "c2", name: "Personal", tone: "tritium", visible: true, owned: false, accountId: "a2" },
  { id: "c3", name: "Engage", tone: "materials", visible: true, owned: true },
  { id: "c4", name: "Birthdays", tone: "transmute", visible: false, owned: true },
];

export const EVENTS: EngageEvent[] = [
  { id: "e1", calendarId: "c1", title: "Stand-up", start: "2025-05-03T09:30", end: "2025-05-03T09:45", allDay: false, location: "Meet" },
  { id: "e2", calendarId: "c1", title: "Hub sync load test", start: "2025-05-03T11:00", end: "2025-05-03T12:30", allDay: false, location: "Room 4", description: "Run 200 simulated devices through the hub proxy.", attendees: [{ name: "Ravi Menon", address: "ravi@twodb.io", response: "accepted" }, { name: "Mira Kapoor", address: "mira@twodb.io", response: "tentative" }] },
  { id: "e3", calendarId: "c3", title: "Focus: Engage schema", start: "2025-05-03T14:00", end: "2025-05-03T16:00", allDay: false },
  { id: "e4", calendarId: "c2", title: "Flight to Bengaluru", start: "2025-05-04T06:15", end: "2025-05-04T08:45", allDay: false, location: "BLR" },
  { id: "e5", calendarId: "c1", title: "Design sync", start: "2025-05-05T11:00", end: "2025-05-05T11:45", allDay: false, organizer: "mira@twodb.io", attendees: [{ name: "Mira Kapoor", address: "mira@twodb.io", response: "accepted" }, { name: "Asha Verma", address: "asha@twodb.io", response: "needs-action" }], invite: { response: "needs-action", fromThreadId: "t2" } },
  { id: "e6", calendarId: "c1", title: "Q2 roadmap review", start: "2025-05-08T15:00", end: "2025-05-08T16:30", allDay: false, location: "Main hall" },
  { id: "e7", calendarId: "c2", title: "Nandi Hills hike", start: "2025-05-10", end: "2025-05-10", allDay: true },
  { id: "e8", calendarId: "c3", title: "Offsite", start: "2025-05-12", end: "2025-05-14", allDay: true },
  { id: "e9", calendarId: "c1", title: "1:1 with Ravi", start: "2025-05-06T10:00", end: "2025-05-06T10:30", allDay: false },
  { id: "e10", calendarId: "c3", title: "Review PRs", start: "2025-05-06T16:00", end: "2025-05-06T17:00", allDay: false },
  { id: "e11", calendarId: "c2", title: "Dentist", start: "2025-05-07T08:30", end: "2025-05-07T09:15", allDay: false },
];

export const CONTACTS: EngageContact[] = [
  { id: "p1", name: "Ravi Menon", emails: ["ravi@twodb.io"], phones: ["+91 98450 11122"], org: "TwoDB", title: "Engineering", tone: "ion", source: "Work", starred: true },
  { id: "p2", name: "Mira Kapoor", emails: ["mira@twodb.io", "mira.k@gmail.com"], phones: ["+91 98860 33445"], org: "TwoDB", title: "Design", tone: "tritium", source: "Work" },
  { id: "p3", name: "Dev Patel", emails: ["dev@acme.co"], phones: [], org: "Acme", title: "CTO", tone: "materials", source: "Support" },
  { id: "p4", name: "Kabir Rao", emails: ["kabir@gmail.com"], phones: ["+91 99000 56789"], tone: "transmute", source: "Personal", notes: "Hiking buddy. Prefers WhatsApp." },
  { id: "p5", name: "Nisha Iyer", emails: ["nisha@gmail.com"], phones: ["+91 97400 22110"], tone: "tritium" },
  { id: "p6", name: "Priya Shah", emails: ["priya@acme.co"], phones: ["+1 415 555 0134"], org: "Acme", title: "Support lead", tone: "ion", source: "Support" },
  { id: "p7", name: "Aarav Nair", emails: ["aarav@proton.me"], phones: [], tone: "materials", source: "Proton" },
];

export const DUPLICATES: ContactDuplicate[] = [
  { id: "d1", reason: "Same email address", contacts: [CONTACTS[1]!, { id: "p2b", name: "Mira K.", emails: ["mira.k@gmail.com"], phones: [], tone: "neutral", source: "Personal" }] },
  { id: "d2", reason: "Same phone number", contacts: [CONTACTS[3]!, { id: "p4b", name: "Kabir", emails: [], phones: ["+91 99000 56789"], tone: "neutral" }] },
];

export const SMS_CONVERSATIONS: SmsConversation[] = [
  { id: "s1", sender: "HDFCBK", preview: "482913 is your OTP for login. Do not share it with anyone. Valid for 5 minutes.", at: "2025-05-03T10:27:00", unread: 1, otp: "482913", spam: false, sim: "SIM 1" },
  { id: "s2", sender: "+91 98450 11122", preview: "Running 10 minutes late, start without me", at: "2025-05-03T09:58:00", unread: 2, spam: false, sim: "SIM 1" },
  { id: "s3", sender: "G-", preview: "G-204518 is your Google verification code.", at: "2025-05-02T21:03:00", unread: 0, otp: "204518", spam: false, sim: "SIM 2" },
  { id: "s4", sender: "AMZNIN", preview: "Your package will be delivered today between 2 PM and 6 PM.", at: "2025-05-02T08:40:00", unread: 0, spam: false, sim: "SIM 1" },
  { id: "s5", sender: "VK-OFFERS", preview: "WIN a FREE iPhone! Click http://bit.ly/x9z now to claim your prize!!!", at: "2025-05-01T13:12:00", unread: 0, spam: true, sim: "SIM 1" },
  { id: "s6", sender: "+91 99000 56789", preview: "Booked the cab for 5:30. Be at the gate on time!", at: "2025-04-30T22:00:00", unread: 0, spam: false, sim: "SIM 1" },
];

export const SMS_THREAD: SmsMessage[] = [
  { id: "x1", body: "Where are you?", at: "2025-05-03T09:41:00" },
  { id: "x2", body: "Running 10 minutes late, start without me", at: "2025-05-03T09:58:00" },
];
