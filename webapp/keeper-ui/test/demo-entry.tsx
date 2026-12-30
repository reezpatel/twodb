import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { Keeper, createDemoData, type Host } from "@twodb/keeper-ui";
import "@twodb/blocks/styles.css";

const previewVideo = "data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAKHEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEzTbuMU6uEHFO7a1OsggJx7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDJXQYxMYXZmNjMuMS4xMDJEiYhAaQAAAAAAABZUrmvYrgEAAAAAAABP14EBc8WI6DTt+gkCteecgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QL68IA4JGwgfC6ggFAmoECVbCEVbmBAVXugQDsAQAAAAAAAAIAABJUw2f6c3OfY8CAZ8iZRaOHRU5DT0RFUkSHjExhdmY2My4xLjEwMnNz1WPAi2PFiOg07foJArXnZ8igRaOHRU5DT0RFUkSHk0xhdmM2My4xLjEwMiBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAwLjIwMDAwMDAwMAAfQ7Z1QLnngQCjQLOBAACAUBIAnQEq8ABAAQBHCIWFiIWEiAICAnTyOjq0vte3Nk5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9k5w9kUA/v64AH/kp/95X+u7cN1VT19+gBxTu2uRu4+zgQC3iveBAfGCAbLwgQM=";
const host = {
  canWorkOffline: false,
  call: async () => { throw new Error("The labelled demo never uses host RPCs."); },
  stream: async () => { throw new Error("The labelled demo never streams host RPCs."); },
  onChange: () => () => {},
  openFile: () => {}, readFile: async (url: string) => {
    if (url === "demo:video") return new Blob([Uint8Array.from(atob(previewVideo.split(",")[1]!), (char) => char.charCodeAt(0))], { type: "video/webm" });
    const svg = url.startsWith("demo:favicon:") ? "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='#2e3450'/><path d='M9 8h6v16H9zm9 0h6v16h-6z' fill='#ece8dd'/></svg>" : url.startsWith("demo:portrait:") ? "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 300 400'><rect width='300' height='400' fill='#84a59d'/><rect x='30' y='30' width='240' height='340' rx='16' fill='#ece8dd'/></svg>" : "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 800 600'><rect width='800' height='600' fill='#2e3450'/><rect x='64' y='64' width='260' height='472' rx='16' fill='#ece8dd'/><rect x='364' y='64' width='372' height='196' rx='16' fill='#d1b578'/><rect x='364' y='300' width='176' height='236' rx='16' fill='#84a59d'/><rect x='560' y='300' width='176' height='236' rx='16' fill='#bd877d'/></svg>";
    return new Blob([svg], { type: "image/svg+xml" });
  }, sendFile: async () => {}, openPage: (url: string) => window.open(url, "_blank", "noopener,noreferrer"),
} as unknown as Host;
const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const demoData = createDemoData();
const demoWindow = window as unknown as {
  lastOpenedPinAttachment?: string;
  failQuickAddUploads?: boolean;
  quickAddUploadAttempts?: number;
};
const data = {
  ...demoData,
  async pinAttachmentUrl(attachment: import("../src/types.ts").PinAttachmentRow) { return attachment.id === "attachment-portrait" ? "demo:portrait:attachment-portrait" : attachment.id === "attachment-video" ? "demo:video" : `demo:attachment:${attachment.id}`; },
  async asset(target: import("../src/types.ts").LinkTarget, kind: "favicon" | "og_image") {
    return { url: `demo:${kind}:${"Pin" in target ? target.Pin.id : target.Bookmark.id}`, content_hash: "demo", expires_at: Date.now() + 300000 };
  },
  async addPinAttachment(board: Parameters<typeof demoData.addPinAttachment>[0], pin: Parameters<typeof demoData.addPinAttachment>[1], id: Parameters<typeof demoData.addPinAttachment>[2], file: Blob, name: string, kind: string, progress: (part: number) => void) {
    demoWindow.quickAddUploadAttempts = (demoWindow.quickAddUploadAttempts ?? 0) + 1;
    if (demoWindow.failQuickAddUploads) throw new Error("Simulated upload interruption");
    await demoData.addPinAttachment(board, pin, id, file, name, kind, progress);
  },
  async openPinAttachment(attachment: import("../src/types.ts").PinAttachmentRow) {
    demoWindow.lastOpenedPinAttachment = attachment.name;
    await demoData.openPinAttachment(attachment);
  },
};
function RoutedDemo() {
  const route = new URLSearchParams(window.location.search).get("route") || "/";
  return <MemoryRouter initialEntries={[route]}><Keeper host={host} me={{ user: "user-demo", name: "Alex Morgan", workspace: "demo", workspace_name: "Labelled demo workspace" } as never} data={data} demo /></MemoryRouter>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={query}><RoutedDemo /></QueryClientProvider>,
);
