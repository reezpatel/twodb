import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { Decode, giveToDecode } from "../src/index.ts";
import { example, fakeHost, FakeWorker } from "./fake.ts";
import "./styles.css";

const divine = new FakeWorker({ id: "w1", name: "divine", commands: true });
const hub = new FakeWorker({ id: "w2", name: "hub", commands: false });
example(divine);
// ?installs: the worker has no editor yet.
if (location.search === "?installs") divine.editor = [56e6, 56e6, 56e6, 56e6, 224e6, 224e6, 224e6].map((got) => ({ ready: false, got, size: 224e6 }));
// ?none: somebody who has no worker yet, on a phone.
const none = location.search === "?none";
const host = fakeHost(none ? [] : [divine, hub]);
Object.assign(window, { divine, hubWorker: hub, host, giveToDecode });
const me = { user: "u1", name: "Reez", workspace: "ws", workspace_name: "Home", is_owner: true, super_admin: true } as never;
const spaces = [{ id: "sp1", name: "Work" }, { id: "sp2", name: "Home" }] as never;
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <BrowserRouter>
        <Decode host={host} me={me} spaces={spaces} phone={none} />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
