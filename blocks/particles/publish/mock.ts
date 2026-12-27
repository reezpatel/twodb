import type { Channel, Domain, Release, ReleaseFile, Site } from "./types";

export const spaces = [
  { id: "studio", name: "Studio" },
  { id: "products", name: "Products" },
  { id: "labs", name: "Labs" },
];

export const sites: Site[] = [
  { id: "acme", name: "Acme Studio", slug: "acme-studio", space: "studio", state: "active", host: "acme-studio.sites.twodb.io", domain: "acme.studio", live: 24, releases: 24, storage: 384_200_000, bandwidth: 18_400_000_000, lastDeploy: "18 minutes ago" },
  { id: "northstar", name: "Northstar Docs", slug: "northstar-docs", space: "products", state: "active", host: "northstar-docs.sites.twodb.io", domain: "docs.northstar.dev", live: 108, releases: 108, storage: 1_280_000_000, bandwidth: 46_900_000_000, lastDeploy: "2 hours ago" },
  { id: "fieldnotes", name: "Field Notes", slug: "field-notes", space: "studio", state: "active", host: "field-notes.sites.twodb.io", live: 8, releases: 9, storage: 86_400_000, bandwidth: 624_000_000, lastDeploy: "Yesterday" },
  { id: "orbit", name: "Orbit Launch", slug: "orbit-launch", space: "labs", state: "active", host: "orbit-launch.sites.twodb.io", domain: "orbit.rocks", domainProblem: true, live: 12, releases: 13, storage: 240_000_000, bandwidth: 3_100_000_000, lastDeploy: "3 days ago" },
  { id: "archive", name: "Archive 2025", slug: "archive-2025", space: "studio", state: "disabled", host: "archive-2025.sites.twodb.io", live: 4, releases: 4, storage: 712_000_000, bandwidth: 0, lastDeploy: "2 months ago" },
  { id: "playground", name: "Component Playground", slug: "component-playground", space: "labs", state: "active", host: "component-playground.sites.twodb.io", live: null, releases: 0, storage: 0, bandwidth: 0, lastDeploy: "Never deployed" },
];

export const releases: Release[] = [
  { id: "r24", number: 24, state: "ready", source: "folder", message: "New work, refined typography", author: "Maya Chen", created: "Today, 14:32", files: 184, size: 12_840_000, channels: ["Live", "launch"] },
  { id: "r23", number: 23, state: "ready", source: "api", message: "Update case studies", author: "CI · production", created: "Yesterday, 18:06", files: 181, size: 12_620_000, channels: [], kept: true },
  { id: "r22", number: 22, state: "failed", source: "zip", message: "Homepage experiment", author: "Jon Bell", created: "Yesterday, 16:41", files: 179, size: 12_480_000, channels: [], error: "The manifest refers to a file that was not uploaded. No public channel changed." },
  { id: "r21", number: 21, state: "ready", source: "config", message: "Redirect the old journal", author: "Maya Chen", created: "Monday, 11:20", files: 177, size: 12_210_000, channels: ["archive"] },
  { id: "r20", number: 20, state: "ready", source: "folder", message: "Winter studio update", author: "Alex Kim", created: "12 Feb, 09:14", files: 177, size: 12_210_000, channels: [] },
];

export const preparing: Release = { id: "r25", number: 25, state: "preparing", source: "folder", message: "Fresh from the design studio", author: "Maya Chen", created: "Just now", files: 186, size: 13_100_000, channels: [], progress: 0.68 };

export const channels: Channel[] = [
  { id: "live", name: "Live", kind: "live", release: 24, host: "acme-studio.sites.twodb.io", updated: "18 minutes ago" },
  { id: "launch", name: "launch", kind: "preview", release: 24, host: "launch--acme-studio.sites.twodb.io", expires: "6 days", updated: "18 minutes ago" },
  { id: "type-study", name: "type-study", kind: "preview", release: 20, host: "type-study--acme-studio.sites.twodb.io", expires: "2 days", updated: "4 days ago" },
  { id: "archive", name: "archive", kind: "preview", release: 21, host: "archive--acme-studio.sites.twodb.io", expires: "Expired yesterday", updated: "8 days ago" },
];

export const domains: Domain[] = [
  { id: "www", hostname: "www.acme.studio", state: "active", certificate: "active", checked: "2 minutes ago" },
  { id: "root", hostname: "acme.studio", state: "active", certificate: "active", checked: "2 minutes ago" },
  { id: "studio", hostname: "studio.acme.site", state: "failed", certificate: "failed", checked: "12 minutes ago", error: "The CNAME does not point to this site. Certificate issuance has not started." },
];

export const files: ReleaseFile[] = [
  { path: "/index.html", kind: "text/html", size: 18_420, compressed: 4_812 },
  { path: "/work/index.html", kind: "text/html", size: 24_120, compressed: 6_442 },
  { path: "/assets/index-Bf32s1.css", kind: "text/css", size: 84_220, compressed: 14_820 },
  { path: "/assets/index-D8k2m0.js", kind: "text/javascript", size: 428_100, compressed: 136_200 },
  { path: "/assets/studio-hero.avif", kind: "image/avif", size: 842_000, compressed: 840_200 },
  { path: "/404.html", kind: "text/html", size: 8_210, compressed: 2_412 },
];

export const deployFiles: ReleaseFile[] = [
  ...files,
  { path: "/about/index.html", kind: "text/html", size: 16_200, compressed: 4_202 },
  { path: "/assets/portrait-nora.avif", kind: "image/avif", size: 622_400, compressed: 620_800 },
];

export const traffic = [32, 46, 38, 58, 52, 74, 61, 82, 66, 91, 78, 104, 86, 98, 112, 88, 121, 109, 128, 116, 142, 132, 126, 149, 138, 156, 146, 164, 151, 172].map((value, index) => ({ label: `${index + 1} Feb`, value, title: `${index + 1} Feb: ${value * 1200} requests` }));
