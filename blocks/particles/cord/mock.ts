import type { Attachment, Chat, PastCall, Person } from "./types";

export const root = "/cord";
export const ME = "maya";
export const WORKSPACE = "North Studio";

export const people: Person[] = [
  { id: "maya", name: "Maya Lindqvist", about: "Design lead. Usually here from 8 to 16.", online: true },
  { id: "sofia", name: "Sofia Marchetti", about: "Product, and too much coffee", online: true, seen: "online" },
  { id: "jonas", name: "Jonas Weber", about: "Backend", online: true, seen: "online" },
  { id: "priya", name: "Priya Nair", about: "On holiday until Monday", seen: "last seen yesterday" },
  { id: "leo", name: "Leo Santos", about: "Brand and motion", online: true, seen: "online" },
  { id: "hanna", name: "Hanna Virtanen", about: "Customer support", seen: "last seen 12 min ago" },
  { id: "omar", name: "Omar Haddad" },
  { id: "noah", name: "Noah Becker", left: true },
  { id: "nora", name: "Nora", about: "Summaries and reminders", agent: true },
];

/** The text of a message knows people by an id of 26 characters. */
const long = (id: string) => id.padEnd(26, "0");
export const at = (id: string) => (id === "all" ? "<@all>" : `<@${long(id)}>`);
export const personOf = (id: string) => people.find((p) => p.id === id || long(p.id) === id);

const svg = (inside: string, width = 960, height = 640) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${inside}</svg>`)}`;
const scene = (sky: string, sun: string, back: string, front: string, water: string) =>
  svg(`<rect width="960" height="640" fill="${sky}"/><circle cx="690" cy="210" r="84" fill="${sun}"/><path d="M0 400 210 210l150 130 170-190 220 220 210-120v390H0z" fill="${back}"/><path d="M0 480 180 380l200 90 240-110 340 130v150H0z" fill="${front}"/><path d="M0 540q120-24 240 0t240 0 240 0 240 0v100H0z" fill="${water}"/>`);
const picture = (id: string, name: string, src: string, width = 960, height = 640): Attachment => ({ id, name, kind: "image/svg+xml", size: 1_840_000 + id.length * 90_000, src, width, height });

export const pictures = {
  dawn: picture("dawn", "harbour-dawn.jpg", scene("#f6c9a8", "#fff1d6", "#b4798a", "#5a4a6b", "#38476a")),
  noon: picture("noon", "harbour-noon.jpg", scene("#a9d5ea", "#fff7c9", "#6fa3a8", "#2f6f73", "#1f5b78")),
  dusk: picture("dusk", "harbour-dusk.jpg", scene("#59457c", "#f49b78", "#3d3565", "#251f45", "#1b2142")),
  night: picture("night", "harbour-night.jpg", scene("#17233f", "#e8ecf5", "#22355a", "#101a31", "#0b1326")),
  mist: picture("mist", "harbour-mist.jpg", scene("#d7dcdb", "#f7f5ee", "#a9b6b4", "#788a88", "#5f7678")),
  poster: picture("poster", "poster-v3.png", svg(`<rect width="640" height="800" fill="#f1e6d2"/><circle cx="320" cy="310" r="190" fill="#d9573b"/><path d="M60 460q130-60 260 0t260 0v280H60z" fill="#1f4e5f"/><path d="M60 560q130-60 260 0t260 0v180H60z" fill="#163a47"/><rect x="60" y="60" width="220" height="26" fill="#1f4e5f"/><rect x="60" y="100" width="130" height="14" fill="#1f4e5f"/>`, 640, 800), 640, 800),
};
export const facePicture = svg(`<rect width="960" height="640" fill="#c9b8a8"/><rect x="620" y="60" width="240" height="300" fill="#e7f0f2"/><rect x="60" y="120" width="180" height="16" fill="#8c705c"/><path d="M250 640q10-190 230-190t230 190z" fill="#33586b"/><rect x="430" y="380" width="100" height="110" fill="#c58d6e"/><ellipse cx="480" cy="290" rx="112" ry="138" fill="#d9a384"/><path d="M356 300q-14-190 124-190t124 190q-30-110-124-110t-124 110z" fill="#4a3127"/>`);
export const ownPicture = svg(`<rect width="640" height="480" fill="#93a69b"/><path d="M150 480q10-150 170-150t170 150z" fill="#d9573b"/><rect x="284" y="270" width="72" height="90" fill="#dba98d"/><ellipse cx="320" cy="205" rx="82" ry="102" fill="#ebbd9f"/><path d="M230 240q-14-150 90-150t90 150q0-90-90-96-90 6-90 96z" fill="#d8b26a"/>`, 640, 480);

const brief: Attachment = { id: "brief", name: "Launch brief.pdf", kind: "application/pdf", size: 2_410_000 };
const numbers: Attachment = { id: "numbers", name: "Beta numbers.csv", kind: "text/csv", size: 48_200 };

export const chats: Chat[] = [
  {
    id: "launch", kind: "group", title: "Harbour launch", about: "Everything for the launch on the 14th.", pinned: true, unread: 3, mentioned: true, newFrom: "l12",
    members: ["maya", "sofia", "jonas", "leo", "hanna", "nora"], admins: ["maya", "sofia"], threadNews: { l5: 2 },
    messages: [
      { id: "l1", by: "sofia", day: "Yesterday", time: "09:12", kind: "notice", text: "Sofia Marchetti added Hanna Virtanen" },
      { id: "l2", by: "sofia", day: "Yesterday", time: "09:14", text: "Welcome Hanna! 👋 The brief is here, everything else is in the threads.", files: [brief], pinned: true, reactions: [{ emoji: "👋", by: ["hanna", "leo", "maya"] }] },
      { id: "l3", by: "hanna", day: "Yesterday", time: "09:20", text: "Thanks! I will read it before the call." },
      { id: "l4", by: "leo", day: "Yesterday", time: "14:02", text: "The harbour from morning to night. Which of them do we want on the site?", files: [pictures.dawn, pictures.noon, pictures.dusk, pictures.night, pictures.mist], reactions: [{ emoji: "😍", by: ["sofia", "maya", "hanna"] }, { emoji: "🔥", by: ["jonas"] }] },
      { id: "l5", by: "leo", day: "Yesterday", time: "14:05", text: "And which one goes at the top of the page?" },
      { id: "t1", by: "sofia", day: "Yesterday", time: "14:11", text: "Dawn. It leaves room for the headline.", thread: "l5" },
      { id: "t2", by: "maya", day: "Yesterday", time: "14:16", text: "Agreed, and **dusk** for the dark theme.", thread: "l5", state: "read", reactions: [{ emoji: "👍", by: ["leo", "sofia"] }] },
      { id: "t3", by: "jonas", day: "Today", time: "08:40", text: "Can we have both at 2400 px? The current ones are soft on a large screen.", thread: "l5" },
      { id: "t4", by: "leo", day: "Today", time: "08:52", text: "Exporting them now.", thread: "l5" },
      { id: "l6", by: "maya", day: "Yesterday", time: "15:30", text: "I moved the sign-up button to the top. Please try it on a phone.", state: "read", reactions: [{ emoji: "👍", by: ["sofia"] }] },
      { id: "l7", by: "jonas", day: "Today", time: "08:31", text: "The beta ran well over night:\n\n- 1,204 sign-ups\n- slowest page `640 ms`\n- no errors since 23:00", files: [numbers], starred: true },
      { id: "l8", by: "maya", day: "Today", time: "08:36", text: "That is better than I hoped. Thank you!", quote: "l7", state: "read", reactions: [{ emoji: "❤️", by: ["jonas"] }] },
      { id: "l9", by: "maya", day: "Today", time: "08:37", text: "Poster, third version:", files: [pictures.poster], state: "arrived", edited: true },
      { id: "l10", by: "hanna", day: "Today", time: "08:49", deleted: true },
      { id: "l11", by: "nora", day: "Today", time: "09:00", text: "Three things are open before the 14th: the large pictures, the help page, and the text of the mail." },
      { id: "l12", by: "sofia", day: "Today", time: "09:18", text: `${at("maya")} could you look at the mail before noon?` },
      { id: "l13", by: "sofia", day: "Today", time: "09:18", text: "It is short, I promise." },
      { id: "l14", by: "hanna", day: "Today", time: "09:24", text: "The help page is ready: https://north.studio/help" },
    ],
  },
  {
    id: "sofia", kind: "direct", title: "Sofia Marchetti", members: ["maya", "sofia"], admins: [],
    messages: [
      { id: "s1", by: "sofia", day: "Monday", time: "16:42", text: "Are you coming to the harbour on Thursday?" },
      { id: "s2", by: "maya", day: "Monday", time: "16:50", text: "Yes! Leo brings the camera.", state: "read" },
      { id: "s3", by: "sofia", day: "Yesterday", time: "11:05", kind: "voice", millis: 14_000 },
      { id: "s4", by: "maya", day: "Yesterday", time: "11:12", text: "Good idea, let us ask Hanna.", quote: "s3", state: "read" },
      { id: "s5", by: "sofia", day: "Yesterday", time: "17:30", kind: "call", call: { video: true, state: "ended", lasted: "12 minutes" } },
      { id: "s6", by: "sofia", day: "Today", time: "08:58", text: "I found the café from the photo ☕", files: [pictures.mist] },
      { id: "s7", by: "maya", day: "Today", time: "09:03", text: "Then breakfast is there. 9:30?", state: "read" },
      { id: "s8", by: "sofia", day: "Today", time: "09:04", text: "Perfect", reactions: [{ emoji: "❤️", by: ["maya"] }] },
      { id: "s9", by: "maya", day: "Today", time: "09:05", text: "🎉", state: "arrived" },
    ],
  },
  {
    id: "jonas", kind: "direct", title: "Jonas Weber", members: ["maya", "jonas"], admins: [], unread: 2, newFrom: "j3",
    messages: [
      { id: "j1", by: "maya", day: "Yesterday", time: "18:01", text: "Is the preview up?", state: "read" },
      { id: "j2", by: "jonas", day: "Yesterday", time: "18:20", text: "In ten minutes." },
      { id: "j3", by: "jonas", day: "Today", time: "08:15", text: "It is there now. Sorry, it got late yesterday." },
      { id: "j4", by: "jonas", day: "Today", time: "08:16", text: "Tell me if the fonts look right on your side." },
    ],
  },
  {
    id: "climbing", kind: "group", title: "Climbing on Wednesdays", muted: "Muted", unread: 2, newFrom: "c2", typing: ["leo"], members: ["maya", "leo", "omar", "priya"], admins: ["omar"],
    messages: [
      { id: "c1", by: "omar", day: "Yesterday", time: "20:10", text: "Hall at 18:00, as always?" },
      { id: "c2", by: "leo", day: "Today", time: "07:44", text: "I am in. Who has the long rope?" },
      { id: "c3", by: "omar", day: "Today", time: "07:50", text: "Me 🧗" },
    ],
  },
  {
    id: "news", kind: "group", title: "Announcements", about: "News for everybody in North Studio.", onlyAdminsWrite: true, members: ["maya", "sofia", "jonas", "priya", "leo", "hanna", "omar"], admins: ["sofia"],
    messages: [{ id: "n1", by: "sofia", day: "Monday", time: "10:00", text: `${at("all")} The office is closed on Friday. Enjoy the long weekend!`, reactions: [{ emoji: "🎉", by: ["maya", "leo", "jonas", "hanna"] }] }],
  },
  {
    id: "priya", kind: "direct", title: "Priya Nair", members: ["maya", "priya"], admins: [], marked: true,
    messages: [
      { id: "p1", by: "maya", day: "Friday", time: "15:20", text: "Have a good trip!", state: "arrived" },
      { id: "p2", by: "priya", day: "Yesterday", time: "19:46", kind: "call", call: { video: false, state: "missed" } },
    ],
  },
  { id: "notes", kind: "group", title: "Notes to myself", members: ["maya"], admins: ["maya"], messages: [{ id: "o1", by: "maya", day: "Tuesday", time: "12:08", text: "Ask the printer about recycled paper", state: "sent", starred: true }] },
  { id: "omar", kind: "direct", title: "Omar Haddad", members: ["maya", "omar"], admins: [], messages: [] },
  { id: "noah", kind: "direct", title: "Noah Becker", members: ["maya", "noah"], admins: [], messages: [{ id: "b1", by: "noah", day: "2 December", time: "16:00", text: "It was great to work with you. Stay in touch!" }] },
  { id: "party", kind: "group", title: "Summer party", archived: true, members: ["maya", "leo", "hanna"], admins: ["hanna"], messages: [{ id: "a1", by: "hanna", day: "24 August", time: "11:00", text: "Thank you all, it was lovely." }] },
];

export const calls: PastCall[] = [
  { id: "k1", chat: "priya", mine: false, time: "Yesterday", call: { video: false, state: "missed" } },
  { id: "k2", chat: "sofia", mine: false, time: "Yesterday", call: { video: true, state: "ended", lasted: "12 minutes" } },
  { id: "k3", chat: "jonas", mine: true, time: "Tuesday", call: { video: false, state: "ended", lasted: "4 minutes" } },
  { id: "k4", chat: "omar", mine: true, time: "Monday", call: { video: false, state: "missed" } },
  { id: "k5", chat: "jonas", mine: false, time: "Monday", call: { video: true, state: "missed" } },
];

/** How loud a recording is, for its bars. */
export const loudness = Array.from({ length: 40 }, (_, i) => 0.18 + 0.75 * Math.abs(Math.sin(i * 0.72) * Math.cos(i * 0.21)));

/** A quiet tone that stands for a recording, so that the player really plays. */
export async function recording(millis: number): Promise<string> {
  const rate = 8000;
  const count = Math.round((rate * millis) / 1000);
  const bytes = new Uint8Array(44 + count);
  const view = new DataView(bytes.buffer);
  const word = (place: number, text: string) => [...text].forEach((c, i) => view.setUint8(place + i, c.charCodeAt(0)));
  word(0, "RIFF");
  view.setUint32(4, 36 + count, true);
  word(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  word(36, "data");
  view.setUint32(40, count, true);
  for (let i = 0; i < count; i++) bytes[44 + i] = 128 + Math.round(9 * loudness[Math.floor((i / count) * 40)]! * Math.sin((i / rate) * 2 * Math.PI * 220));
  return URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
}

