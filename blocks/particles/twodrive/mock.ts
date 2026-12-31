import type { Drive, Fixture, Node } from "./types";

export const drives: Drive[] = [
  { id: "personal", name: "My Files", kind: "personal", description: "Your private files, until you choose to share them.", access: "owner" },
  { id: "atlas", name: "Atlas launch", kind: "shared", description: "Everything the team needs for the Atlas launch.", access: "edit" },
  { id: "research", name: "Research library", kind: "shared", description: "A shared home for papers, notes and source material.", access: "view" },
  { id: "media", name: "Media archive", kind: "mount", description: "Read-only files from the workspace media server.", access: "view", readOnly: true, state: "active" },
];

export const nodes: Node[] = [
  { id: "projects", drive: "personal", parent: null, name: "Projects", kind: "folder", size: 0, modified: 1782818400000, mime: "", children: 4 },
  { id: "photos", drive: "personal", parent: null, name: "Photos", kind: "folder", size: 0, modified: 1782732000000, mime: "", children: 3, starred: true },
  { id: "documents", drive: "personal", parent: null, name: "Documents", kind: "folder", size: 0, modified: 1782472800000, mime: "", children: 3 },
  { id: "archive", drive: "personal", parent: null, name: "Archive", kind: "folder", size: 0, modified: 1766591200000, mime: "", children: 2 },
  { id: "brief", drive: "personal", parent: null, name: "Atlas product brief.pdf", kind: "file", size: 4_800_000, modified: 1782818400000, mime: "application/pdf", shared: true },
  { id: "budget", drive: "personal", parent: null, name: "Budget 2027.xlsx", kind: "file", size: 284_000, modified: 1782807600000, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
  { id: "notes", drive: "personal", parent: null, name: "Meeting notes.md", kind: "file", size: 18_400, modified: 1782796800000, mime: "text/markdown", starred: true },
  { id: "backups", drive: "personal", parent: null, name: "Website backup.zip", kind: "file", size: 1_840_000_000, modified: 1782136800000, mime: "application/zip" },
  { id: "atlas-brand", drive: "personal", parent: "projects", name: "Atlas", kind: "folder", size: 0, modified: 1782818400000, mime: "", children: 5, shared: true },
  { id: "launch-plan", drive: "personal", parent: "projects", name: "Launch plan.pdf", kind: "file", size: 2_400_000, modified: 1782811200000, mime: "application/pdf" },
  { id: "research-notes", drive: "personal", parent: "projects", name: "Research notes.md", kind: "file", size: 36_000, modified: 1782712800000, mime: "text/markdown" },
  { id: "hero", drive: "personal", parent: "atlas-brand", name: "Hero illustration.png", kind: "file", size: 8_600_000, modified: 1782814800000, mime: "image/png" },
  { id: "readme", drive: "personal", parent: "atlas-brand", name: "README.md", kind: "file", size: 6400, modified: 1782804000000, mime: "text/markdown" },
  { id: "prototype", drive: "personal", parent: "atlas-brand", name: "Prototype walkthrough.mp4", kind: "file", size: 148_000_000, modified: 1782732000000, mime: "video/mp4" },
  { id: "cover", drive: "personal", parent: "photos", name: "Team offsite.jpg", kind: "file", size: 5_200_000, modified: 1782732000000, mime: "image/jpeg", starred: true },
  { id: "workspace", drive: "personal", parent: "photos", name: "Studio workspace.jpg", kind: "file", size: 3_700_000, modified: 1782122400000, mime: "image/jpeg" },
  { id: "family", drive: "personal", parent: "photos", name: "Family", kind: "folder", size: 0, modified: 1767578400000, mime: "", children: 12 },
  { id: "resume", drive: "personal", parent: "documents", name: "Resume.pdf", kind: "file", size: 328_000, modified: 1782472800000, mime: "application/pdf" },
  { id: "receipts", drive: "personal", parent: "documents", name: "Receipts", kind: "folder", size: 0, modified: 1779895200000, mime: "", children: 7 },
  { id: "reading", drive: "personal", parent: "documents", name: "Reading list.md", kind: "file", size: 12_000, modified: 1781522400000, mime: "text/markdown" },
  { id: "campaign", drive: "atlas", parent: null, name: "Campaign", kind: "folder", size: 0, modified: 1782831600000, mime: "", children: 3 },
  { id: "press", drive: "atlas", parent: null, name: "Press kit", kind: "folder", size: 0, modified: 1782820800000, mime: "", children: 4, shared: true },
  { id: "roadmap", drive: "atlas", parent: null, name: "Launch roadmap.xlsx", kind: "file", size: 728_000, modified: 1782814800000, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", starred: true },
  { id: "announcement", drive: "atlas", parent: null, name: "Announcement.md", kind: "file", size: 21_000, modified: 1782800400000, mime: "text/markdown" },
  { id: "launch-video", drive: "atlas", parent: null, name: "Atlas launch film.mp4", kind: "file", size: 784_000_000, modified: 1782716400000, mime: "video/mp4", shared: true },
  { id: "landscape", drive: "media", parent: null, name: "Landscape masters", kind: "folder", size: 0, modified: 1782386400000, mime: "", children: 24 },
  { id: "mountain", drive: "media", parent: null, name: "Dolomites panorama.tif", kind: "file", size: 982_000_000, modified: 1782386400000, mime: "image/tiff" },
  { id: "interview", drive: "media", parent: null, name: "Founder interview.wav", kind: "file", size: 428_000_000, modified: 1782296400000, mime: "audio/wav" },
];

const shared = (node: Node, access: "edit" | "view", driveName: string): Node => ({ ...node, access, driveName, shared: true });
export const sharedWithMe: Node[] = [shared(nodes.find((n) => n.id === "press")!, "view", "Atlas launch"), shared(nodes.find((n) => n.id === "brief")!, "edit", "My Files"), shared(nodes.find((n) => n.id === "roadmap")!, "view", "Atlas launch")];
export const recent = ["launch-plan", "hero", "roadmap", "notes", "mountain"].map((id) => nodes.find((n) => n.id === id)!).filter(Boolean);

export const initialFixture: Fixture = {
  nodes,
  members: [
    { id: "maya", name: "Maya Chen", email: "maya@example.com", access: "Editor" },
    { id: "jon", name: "Jon Bell", email: "jon@example.com", access: "Viewer" },
    { id: "atlas", name: "Everyone in Atlas launch", email: "Inherited from the parent folder", access: "Viewer", inherited: true },
  ],
  links: [{ id: "public-atlas", created: "Dec 18, 2026", expires: "Jan 17, 2027", state: "Active" }],
};

export const trash: Node[] = [
  { ...nodes.find((n) => n.id === "notes")!, id: "trash-notes", name: "Old meeting notes.md", deletedAt: 1782633600000, starred: false },
  { ...nodes.find((n) => n.id === "budget")!, id: "trash-budget", name: "Budget draft.xlsx", deletedAt: 1782201600000 },
  { ...nodes.find((n) => n.id === "archive")!, id: "trash-archive", name: "Unused exports", deletedAt: 1779984000000 },
];

export const textPreview = `# Atlas product brief

Atlas brings calm, focused collaboration to creative teams.

## The idea
A single place for the story, the source material and every launch asset.
The team can find what matters without losing the context around it.

## Principles
- Keep the canvas quiet and the content clear.
- Make every action reversible where the medium allows it.
- Let people share precisely: one file, one folder, or the whole story.

## Next steps
1. Approve the launch narrative.
2. Prepare the press kit.
3. Publish the walkthrough with the final brand assets.
`;

export const uploads = [
  { id: "upload-1", name: "Brand guidelines.pdf", size: 24_800_000, progress: 0.72, state: "Uploading" },
  { id: "upload-2", name: "Launch assets / Social / Story.png", size: 6_200_000, progress: 1, state: "Complete" },
  { id: "upload-3", name: "Product tour.mov", size: 482_000_000, progress: 0.31, state: "Uploading" },
  { id: "upload-4", name: "Old brief.pdf", size: 1_800_000, progress: 0, state: "Failed" },
];
