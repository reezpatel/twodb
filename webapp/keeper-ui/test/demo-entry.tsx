import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { Keeper, createDemoData, type Host } from "@twodb/keeper-ui";
import "@twodb/blocks/styles.css";

const host = {
  canWorkOffline: false,
  call: async () => { throw new Error("The labelled demo never uses host RPCs."); },
  stream: async () => { throw new Error("The labelled demo never streams host RPCs."); },
  onChange: () => () => {},
  openFile: () => {}, readFile: async () => new Blob(), sendFile: async () => {}, openPage: (url: string) => window.open(url, "_blank", "noopener,noreferrer"),
} as unknown as Host;
const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function RoutedDemo() {
  const route = new URLSearchParams(window.location.search).get("route") || "/";
  return <MemoryRouter initialEntries={[route]}><Keeper host={host} me={{ user: "user-demo", name: "Alex Morgan", workspace: "demo", workspace_name: "Labelled demo workspace" } as never} data={createDemoData()} demo /></MemoryRouter>;
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={query}><RoutedDemo /></QueryClientProvider>,
);
