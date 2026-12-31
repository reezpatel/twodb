import type { Contact, MailThread, SmsThread } from "./types";

export const colors = { personal: "#5672a9", work: "#9a6a40", team: "#547d68", family: "#a75b77", travel: "#7467a4" };

export const threads: MailThread[] = [
  { id: "launch", people: "Maya Chen", subject: "Re: Launch plan — final details", snippet: "The updated timeline looks good. I added the last two items we discussed, and the team is ready for Thursday.", time: "09:42", unread: true, starred: true, count: 4, labels: [{ name: "Product", color: colors.team }], files: true, account: "Work" },
  { id: "design", people: "Theo Martin, Priya Shah", subject: "A calmer inbox for busy mornings", snippet: "Here are the revised screens. The reading view now gives the message much more room, while the actions stay close.", time: "08:18", unread: true, count: 2, labels: [{ name: "Design", color: colors.travel }], files: true, account: "Work" },
  { id: "invoice", people: "North Studio", subject: "Invoice NS-2048 for December", snippet: "Thank you! Your invoice for the December design retainer is attached. Payment is due on 15 January.", time: "Yesterday", labels: [{ name: "Invoices", color: colors.work }], files: true, account: "Work" },
  { id: "weekend", people: "Elena Rossi", subject: "Weekend at the lake", snippet: "I booked the little house near the water. Arrival is after three, and there are bikes we can use.", time: "Yesterday", starred: true, labels: [{ name: "Personal", color: colors.family }], account: "Personal" },
  { id: "notes", people: "Jonas Weber", subject: "Research notes and reading list", snippet: "These are the papers I mentioned. The third one has a particularly useful summary of the trade-offs.", time: "Tue", count: 3, account: "Personal" },
  { id: "flight", people: "Aster Airlines", subject: "Your trip to Copenhagen", snippet: "Check-in opens in 24 hours. Your booking reference is CP7H2K. Terminal 2 · Gate B18.", time: "Mon", snoozed: true, labels: [{ name: "Travel", color: colors.travel }], account: "Personal" },
  { id: "welcome", people: "Field Notes", subject: "A slower way to start the year", snippet: "A small collection of essays about attention, good tools, and making space for the work that matters.", time: "Sun", account: "Personal" },
  { id: "receipt", people: "Paper & Post", subject: "Receipt for your order", snippet: "Your order has arrived. We hope you enjoy the new notebooks. Receipt #PP-10928 is attached.", time: "Fri", files: true, account: "Personal" },
];

export const drafts = [
  { id: "reply-launch", title: "Re: Launch plan — final details", to: "Maya Chen", snippet: "Thanks Maya — Thursday works well for us. I’ll send the calendar hold…", time: "09:36", state: "Saved just now" },
  { id: "hello-elena", title: "Re: Weekend at the lake", to: "Elena Rossi", snippet: "That sounds perfect. Should we bring anything for dinner on Saturday?", time: "Yesterday", state: "Not saved" },
  { id: "new-note", title: "No subject", to: "", snippet: "A few thoughts for our next conversation…", time: "Mon", state: "Saved" },
];

export const contacts: Contact[] = [
  { id: "maya", name: "Maya Chen", email: "maya@northstudio.example", phone: "+45 31 84 20 16", company: "North Studio", role: "Product lead", starred: true, group: "Work", note: "Prefers a short written summary after meetings." },
  { id: "theo", name: "Theo Martin", email: "theo@northstudio.example", phone: "+33 6 24 18 40 12", company: "North Studio", role: "Designer", starred: true, group: "Work" },
  { id: "elena", name: "Elena Rossi", email: "elena@post.example", phone: "+39 333 814 2091", group: "Friends", starred: true, note: "Lakes, long dinners, and film photography." },
  { id: "priya", name: "Priya Shah", email: "priya@northstudio.example", phone: "+44 7700 900184", company: "North Studio", role: "Engineer", group: "Work" },
  { id: "jonas", name: "Jonas Weber", email: "jonas@mailbox.example", phone: "+49 151 2840 1732", group: "Friends", source: "Phone" },
  { id: "sofia", name: "Sofia Alvarez", email: "sofia@studio.example", phone: "+34 612 480 913", company: "Studio Sur", role: "Photographer", group: "Friends" },
  { id: "noah", name: "Noah Williams", email: "noah@example.com", phone: "+1 202 555 0148", group: "Family", source: "Phone" },
];

export const smsThreads: SmsThread[] = [
  { id: "elena", name: "Elena Rossi", labels: ["Personal", "Friends"], snippet: "Perfect, see you at the station at 10!", time: "09:34", unread: true, sim: "Personal" },
  { id: "bank", name: "Aster Bank", labels: ["Work", "Codes"], snippet: "Your verification code is 482 913. It expires in 10 minutes.", time: "09:12", unread: true, sim: "Work", code: "482913" },
  { id: "jonas", name: "Jonas Weber", labels: ["Personal", "Friends"], snippet: "I left the book with Sarah. You can pick it up whenever suits you.", time: "Yesterday", sim: "Personal" },
  { id: "delivery", name: "PostNord", labels: ["Personal", "Deliveries"], snippet: "Your parcel will arrive today between 14:00 and 16:00.", time: "Yesterday", sim: "Work" },
  { id: "maya", name: "Maya Chen", labels: ["Work", "Studio"], snippet: "Could you send the link when you have a moment?", time: "Tue", sim: "Work" },
];

export const week = [
  { id: "2027-01-04", name: "Monday, 4 January", weekday: "Mon", number: "4" },
  { id: "2027-01-05", name: "Tuesday, 5 January", weekday: "Tue", number: "5" },
  { id: "2027-01-06", name: "Wednesday, 6 January", weekday: "Wed", number: "6" },
  { id: "2027-01-07", name: "Thursday, 7 January", weekday: "Thu", number: "7", today: true },
  { id: "2027-01-08", name: "Friday, 8 January", weekday: "Fri", number: "8" },
  { id: "2027-01-09", name: "Saturday, 9 January", weekday: "Sat", number: "9" },
  { id: "2027-01-10", name: "Sunday, 10 January", weekday: "Sun", number: "10" },
];

export const timedEvents = [
  { id: "standup", title: "Team stand-up", color: colors.team, day: 0, start: 9 * 60, end: 9 * 60 + 30, time: "09:00 – 09:30", place: "North Studio" },
  { id: "research", title: "Research review", color: colors.team, day: 0, start: 13 * 60, end: 14 * 60, time: "13:00 – 14:00", place: "Video call" },
  { id: "focus", title: "Quiet work", color: colors.personal, day: 1, start: 9 * 60 + 30, end: 11 * 60 + 30, time: "09:30 – 11:30" },
  { id: "coffee", title: "Coffee with Elena", color: colors.family, day: 1, start: 15 * 60, end: 16 * 60, time: "15:00 – 16:00", place: "Café Kaya" },
  { id: "design-review", title: "Design review", color: colors.team, day: 2, start: 10 * 60, end: 11 * 60 + 30, time: "10:00 – 11:30", place: "Studio 2" },
  { id: "dentist", title: "Dentist", color: colors.personal, day: 2, start: 14 * 60 + 30, end: 15 * 60 + 15, time: "14:30 – 15:15", place: "Harbour Clinic" },
  { id: "launch-call", title: "Launch readiness", color: colors.team, day: 3, start: 9 * 60 + 30, end: 10 * 60 + 15, time: "09:30 – 10:15", place: "Video call", look: "tentative" as const },
  { id: "one-one", title: "Maya / 1:1", color: colors.team, day: 3, start: 11 * 60, end: 11 * 60 + 30, time: "11:00 – 11:30", place: "Small meeting room" },
  { id: "dinner", title: "Dinner with Jonas", color: colors.family, day: 3, start: 18 * 60 + 30, end: 20 * 60 + 30, time: "18:30 – 20:30", place: "Osteria Luca" },
  { id: "weekly", title: "Weekly review", color: colors.personal, day: 4, start: 9 * 60, end: 9 * 60 + 45, time: "09:00 – 09:45" },
  { id: "handover", title: "Launch handover", color: colors.team, day: 4, start: 14 * 60, end: 15 * 60 + 30, time: "14:00 – 15:30", place: "North Studio" },
  { id: "market", title: "Farmers’ market", color: colors.family, day: 5, start: 10 * 60, end: 11 * 60 + 30, time: "10:00 – 11:30", place: "Torvehallerne" },
];

export const wholeEvents = [
  { id: "offsite", title: "Studio offsite", color: colors.team, from: 0, to: 1 },
  { id: "holiday", title: "Maya away", color: colors.travel, from: 4, to: 6, look: "tentative" as const },
];

export const labels = [
  { id: "product", name: "Product", color: colors.team, description: "Planning, releases and product conversations", count: 24 },
  { id: "design", name: "Design", color: colors.travel, description: "Research, interface design and reviews", count: 13 },
  { id: "invoices", name: "Invoices", color: colors.work, description: "Receipts and incoming invoices", count: 8 },
  { id: "personal", name: "Personal", color: colors.family, description: "Friends, family and everything outside work", count: 31 },
  { id: "travel", name: "Travel", color: colors.travel, description: "Bookings, tickets and travel documents", count: 6 },
];

export const accounts = [
  { id: "work", name: "North Studio", address: "alex@northstudio.example", provider: "Gmail", color: colors.work, state: "Connected", detail: "Mail, calendar and contacts · refreshed 2 min ago" },
  { id: "personal", name: "Personal", address: "alex@mailbox.example", provider: "IMAP", color: colors.personal, state: "Connected", detail: "Mail only · refreshed 4 min ago" },
];

export const rules = [
  { id: "receipts", name: "Keep receipts together", description: "If the subject has “receipt” or “invoice”, add Invoices and archive the conversation.", active: true },
  { id: "newsletters", name: "Quiet newsletters", description: "If the sender is news@fieldnotes.example, mark as read and archive.", active: true },
  { id: "studio", name: "Studio project", description: "If the recipient is studio@northstudio.example, add Product and star the conversation.", active: false },
];

